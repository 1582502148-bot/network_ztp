import dgram from 'node:dgram';
import fs from 'node:fs';
import path from 'node:path';

const RRQ = 1;
const DATA = 3;
const ACK = 4;
const ERROR = 5;
const OACK = 6;
const DEFAULT_BLKSIZE = 512;
const MAX_BLKSIZE = 1468;
const DEFAULT_TIMEOUT = 5;
const MAX_ATTEMPTS = 5;
const ALLOWED_DIRS = new Set(['scripts', 'configuration', 'version']);

export interface TftpRequestInfo {
  filename: string;
  filePath: string;
  client: string;
  clientPort: number;
  total: number;
  blksize: number;
}

export interface TftpSuccessInfo extends TftpRequestInfo {
  transferred: number;
  elapsedMs: number;
}

export interface TftpFailureInfo {
  filename: string;
  filePath?: string;
  client: string;
  clientPort: number;
  total: number;
  transferred: number;
  blksize: number;
  elapsedMs: number;
  error: string;
}

interface TftpServerOptions {
  rootDir: string;
  onRequest?: (info: TftpRequestInfo) => void;
  onSuccess?: (info: TftpSuccessInfo) => void;
  onFailure?: (info: TftpFailureInfo) => void;
  onRunningChange?: (running: boolean, error?: Error) => void;
}

interface ParsedRrq {
  filename: string;
  mode: string;
  options: Record<string, string>;
}

class RequestError extends Error {
  constructor(
    public readonly code: number,
    message: string
  ) {
    super(message);
  }
}

function parseRrq(packet: Buffer): ParsedRrq {
  const segments = packet.subarray(2).toString('utf8').split('\0');
  const filename = segments[0] || '';
  const mode = (segments[1] || '').toLowerCase();
  if (!filename || mode !== 'octet') {
    throw new RequestError(4, '仅支持 octet 模式的 RRQ');
  }
  const options: Record<string, string> = {};
  for (let i = 2; i + 1 < segments.length; i += 2) {
    const key = segments[i].toLowerCase();
    if (key) options[key] = segments[i + 1];
  }
  return { filename, mode, options };
}

function resolveRequestFile(rootDir: string, filename: string): { filePath: string; total: number } {
  const normalized = filename.replace(/\\/g, '/');
  if (
    !normalized ||
    normalized.startsWith('/') ||
    /^[a-z]:\//i.test(normalized) ||
    normalized.split('/').some((part) => part === '..' || part === '.')
  ) {
    throw new RequestError(2, '非法文件路径');
  }
  const parts = normalized.split('/');
  if (parts.length !== 2 || !ALLOWED_DIRS.has(parts[0]) || !parts[1]) {
    throw new RequestError(2, '文件路径不在开放目录内');
  }
  const folderPath = path.resolve(rootDir, parts[0]);
  const filePath = path.resolve(folderPath, parts[1]);
  if (path.dirname(filePath) !== folderPath) {
    throw new RequestError(2, '非法文件路径');
  }
  let stat: fs.Stats;
  try {
    stat = fs.statSync(filePath);
  } catch {
    throw new RequestError(1, '文件不存在');
  }
  if (!stat.isFile()) throw new RequestError(1, '文件不存在');
  let realRoot: string;
  let realFolder: string;
  let realFile: string;
  try {
    realRoot = fs.realpathSync(rootDir);
    realFolder = fs.realpathSync(folderPath);
    realFile = fs.realpathSync(filePath);
  } catch {
    throw new RequestError(1, '文件不存在');
  }
  if (realFolder !== path.join(realRoot, parts[0]) || path.dirname(realFile) !== realFolder) {
    throw new RequestError(2, '文件路径超出开放目录');
  }
  return { filePath: realFile, total: stat.size };
}

function optionInteger(
  options: Record<string, string>,
  key: string,
  fallback: number,
  min: number,
  max: number
): number {
  if (!(key in options)) return fallback;
  const value = Number(options[key]);
  if (!Number.isInteger(value) || value < min || value > max) return fallback;
  return value;
}

function errorPacket(code: number, message: string): Buffer {
  const header = Buffer.alloc(4);
  header.writeUInt16BE(ERROR, 0);
  header.writeUInt16BE(code, 2);
  return Buffer.concat([header, Buffer.from(message, 'utf8'), Buffer.from([0])]);
}

function ackNumber(packet: Buffer): number | null {
  if (packet.length < 4 || packet.readUInt16BE(0) !== ACK) return null;
  return packet.readUInt16BE(2);
}

interface SessionCallbacks {
  onSuccess: (info: TftpSuccessInfo) => void;
  onFailure: (info: TftpFailureInfo) => void;
  onClose: (session: TransferSession) => void;
}

class TransferSession {
  private readonly socket = dgram.createSocket('udp4');
  private readonly startedAt = Date.now();
  private readonly fd: number;
  private readonly timeout: number;
  private readonly oack?: Buffer;
  private block = 1;
  private offset = 0;
  private transferred = 0;
  private awaitingAck = 0;
  private pendingPacket?: Buffer;
  private pendingDataLength = 0;
  private lastBlock = false;
  private attempts = 0;
  private timer?: NodeJS.Timeout;
  private finished = false;

  constructor(
    private readonly info: TftpRequestInfo,
    options: Record<string, string>,
    private readonly callbacks: SessionCallbacks
  ) {
    this.fd = fs.openSync(info.filePath, 'r');
    const requestedBlksize = optionInteger(options, 'blksize', DEFAULT_BLKSIZE, 8, 65464);
    this.info.blksize = 'blksize' in options ? Math.min(requestedBlksize, MAX_BLKSIZE) : DEFAULT_BLKSIZE;
    this.timeout = optionInteger(options, 'timeout', DEFAULT_TIMEOUT, 1, 255);

    const oackParts: Buffer[] = [];
    if ('blksize' in options) {
      oackParts.push(Buffer.from(`blksize\0${this.info.blksize}\0`, 'ascii'));
    }
    if ('tsize' in options) {
      oackParts.push(Buffer.from(`tsize\0${this.info.total}\0`, 'ascii'));
    }
    if ('timeout' in options) {
      oackParts.push(Buffer.from(`timeout\0${this.timeout}\0`, 'ascii'));
    }
    if (oackParts.length > 0) {
      const header = Buffer.alloc(2);
      header.writeUInt16BE(OACK, 0);
      this.oack = Buffer.concat([header, ...oackParts]);
      this.pendingPacket = this.oack;
      this.awaitingAck = 0;
    }
  }

  async start(): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error) => {
        this.socket.off('listening', onListening);
        reject(error);
      };
      const onListening = () => {
        this.socket.off('error', onError);
        resolve();
      };
      this.socket.once('error', onError);
      this.socket.once('listening', onListening);
      this.socket.bind(0, '0.0.0.0');
    });

    this.socket.on('message', (packet, rinfo) => this.onMessage(packet, rinfo));
    this.socket.on('error', (error) => this.fail(error.message));
    if (!this.oack) this.prepareNextDataBlock();
    this.attempts = 0;
    this.transmit();
  }

  stop(): void {
    this.finished = true;
    this.cleanup();
  }

  private onMessage(packet: Buffer, rinfo: dgram.RemoteInfo): void {
    if (
      this.finished ||
      rinfo.address !== this.info.client ||
      rinfo.port !== this.info.clientPort ||
      packet.length < 4
    ) {
      return;
    }
    const opcode = packet.readUInt16BE(0);
    if (opcode === ERROR) {
      this.fail(packet.subarray(4).toString('utf8').replace(/\0.*$/s, '') || '客户端返回 ERROR');
      return;
    }
    if (opcode !== ACK) return;
    const ack = ackNumber(packet);
    if (ack !== this.awaitingAck) return;

    if (this.timer) clearTimeout(this.timer);
    if (this.oack && this.awaitingAck === 0) {
      this.prepareNextDataBlock();
      this.attempts = 0;
      this.transmit();
      return;
    }

    this.transferred += this.pendingDataLength;
    if (this.lastBlock) {
      this.succeed();
      return;
    }
    this.block = this.block === 65535 ? 0 : this.block + 1;
    try {
      this.prepareNextDataBlock();
    } catch (error) {
      this.fail(error instanceof Error ? error.message : String(error));
      return;
    }
    this.attempts = 0;
    this.transmit();
  }

  private prepareNextDataBlock(): void {
    const chunk = Buffer.alloc(this.info.blksize);
    const bytesRead = fs.readSync(this.fd, chunk, 0, chunk.length, this.offset);
    this.offset += bytesRead;
    this.pendingDataLength = bytesRead;
    this.lastBlock = bytesRead < this.info.blksize;
    const header = Buffer.alloc(4);
    header.writeUInt16BE(DATA, 0);
    header.writeUInt16BE(this.block, 2);
    this.pendingPacket = Buffer.concat([header, chunk.subarray(0, bytesRead)]);
    this.awaitingAck = this.block;
  }

  private transmit(): void {
    if (this.finished || !this.pendingPacket) return;
    if (this.timer) clearTimeout(this.timer);
    if (this.attempts >= MAX_ATTEMPTS) {
      this.fail('等待 ACK 超时，已达最大重传次数');
      return;
    }
    this.attempts += 1;
    this.socket.send(this.pendingPacket, this.info.clientPort, this.info.client, (error) => {
      if (error) this.fail(error.message);
    });
    this.timer = setTimeout(() => this.transmit(), this.timeout * 1000);
  }

  private succeed(): void {
    if (this.finished) return;
    this.finished = true;
    const result: TftpSuccessInfo = {
      ...this.info,
      transferred: this.transferred,
      elapsedMs: Math.max(1, Date.now() - this.startedAt),
    };
    this.cleanup();
    this.callbacks.onSuccess(result);
  }

  private fail(message: string): void {
    if (this.finished) return;
    this.finished = true;
    const result: TftpFailureInfo = {
      ...this.info,
      transferred: this.transferred,
      elapsedMs: Math.max(1, Date.now() - this.startedAt),
      error: message,
    };
    this.cleanup();
    this.callbacks.onFailure(result);
  }

  private cleanup(): void {
    if (this.timer) clearTimeout(this.timer);
    try {
      fs.closeSync(this.fd);
    } catch {
      // 文件描述符可能已关闭
    }
    try {
      this.socket.close();
    } catch {
      // socket 可能已关闭
    }
    this.callbacks.onClose(this);
  }
}

export class TftpServer {
  private socket?: dgram.Socket;
  private running = false;
  private startPromise?: Promise<void>;
  private readonly sessions = new Set<TransferSession>();
  private readonly recentRequests = new Map<string, number>();

  constructor(private readonly options: TftpServerOptions) {}

  isRunning(): boolean {
    return this.running;
  }

  getPort(): number | null {
    if (!this.running || !this.socket) return null;
    const address = this.socket.address();
    return typeof address === 'object' ? address.port : null;
  }

  async start(port: number): Promise<void> {
    if (this.running) return;
    if (this.startPromise) return this.startPromise;
    if (!Number.isInteger(port) || port < 0 || port > 65535) {
      throw new Error(`无效的 TFTP 端口: ${port}`);
    }
    this.startPromise = this.bind(port);
    try {
      await this.startPromise;
    } finally {
      this.startPromise = undefined;
    }
  }

  private async bind(port: number): Promise<void> {
    const socket = dgram.createSocket('udp4');
    this.socket = socket;
    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error) => {
        socket.off('listening', onListening);
        try {
          socket.close();
        } catch {
          // 忽略绑定失败后的清理错误
        }
        reject(error);
      };
      const onListening = () => {
        socket.off('error', onError);
        resolve();
      };
      socket.once('error', onError);
      socket.once('listening', onListening);
      socket.bind(port, '0.0.0.0');
    });

    this.running = true;
    socket.on('message', (packet, rinfo) => {
      void this.onMessage(packet, rinfo);
    });
    socket.on('error', (error) => this.onRuntimeError(error));
    this.options.onRunningChange?.(true);
  }

  async stop(): Promise<void> {
    if (!this.socket && !this.running) return;
    this.running = false;
    for (const session of this.sessions) session.stop();
    this.sessions.clear();
    const socket = this.socket;
    this.socket = undefined;
    if (socket) {
      await new Promise<void>((resolve) => {
        try {
          socket.close(() => resolve());
        } catch {
          resolve();
        }
      });
    }
    this.options.onRunningChange?.(false);
  }

  private onRuntimeError(error: Error): void {
    this.running = false;
    for (const session of this.sessions) session.stop();
    this.sessions.clear();
    try {
      this.socket?.close();
    } catch {
      // 忽略运行中异常后的清理错误
    }
    this.socket = undefined;
    this.options.onRunningChange?.(false, error);
  }

  private async onMessage(packet: Buffer, rinfo: dgram.RemoteInfo): Promise<void> {
    if (!this.running || packet.length < 4) return;
    const opcode = packet.readUInt16BE(0);
    if (opcode !== RRQ) {
      this.sendError(rinfo, 4, '仅支持 RRQ 读取文件');
      return;
    }

    let parsed: ParsedRrq;
    try {
      parsed = parseRrq(packet);
    } catch (error) {
      const requestError = error instanceof RequestError ? error : new RequestError(4, '无效 RRQ');
      this.sendError(rinfo, requestError.code, requestError.message);
      return;
    }

    const requestKey = `${rinfo.address}:${rinfo.port}:${parsed.filename}`;
    const now = Date.now();
    const previous = this.recentRequests.get(requestKey) || 0;
    for (const [key, timestamp] of this.recentRequests) {
      if (now - timestamp > 5000) this.recentRequests.delete(key);
    }
    if (now - previous < 2000) return;
    this.recentRequests.set(requestKey, now);

    let resolved: { filePath: string; total: number };
    let blksize = DEFAULT_BLKSIZE;
    try {
      resolved = resolveRequestFile(this.options.rootDir, parsed.filename);
      const requested = optionInteger(parsed.options, 'blksize', DEFAULT_BLKSIZE, 8, 65464);
      blksize = 'blksize' in parsed.options ? Math.min(requested, MAX_BLKSIZE) : DEFAULT_BLKSIZE;
    } catch (error) {
      const requestError = error instanceof RequestError ? error : new RequestError(1, '文件不可读');
      this.sendError(rinfo, requestError.code, requestError.message);
      this.options.onFailure?.({
        filename: parsed.filename,
        client: rinfo.address,
        clientPort: rinfo.port,
        total: 0,
        transferred: 0,
        blksize,
        elapsedMs: 0,
        error: requestError.message,
      });
      return;
    }

    const info: TftpRequestInfo = {
      filename: parsed.filename,
      filePath: resolved.filePath,
      client: rinfo.address,
      clientPort: rinfo.port,
      total: resolved.total,
      blksize,
    };

    let session: TransferSession;
    try {
      session = new TransferSession(
        info,
        parsed.options,
        {
          onSuccess: (result) => this.options.onSuccess?.(result),
          onFailure: (result) => this.options.onFailure?.(result),
          onClose: (closed) => this.sessions.delete(closed),
        }
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.sendError(rinfo, 1, message);
      this.options.onFailure?.({
        ...info,
        transferred: 0,
        elapsedMs: 0,
        error: message,
      });
      return;
    }

    this.sessions.add(session);
    this.options.onRequest?.(info);
    try {
      await session.start();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      session.stop();
      this.options.onFailure?.({
        ...info,
        transferred: 0,
        elapsedMs: Math.max(1, Date.now() - now),
        error: message,
      });
    }
  }

  private sendError(rinfo: dgram.RemoteInfo, code: number, message: string): void {
    try {
      this.socket?.send(errorPacket(code, message), rinfo.port, rinfo.address);
    } catch {
      // 对端可能已离开，错误响应失败无需影响主服务
    }
  }
}

export function archiveDownloadedConfig(rootDir: string, filename: string): string | null {
  const parts = filename.replace(/\\/g, '/').split('/');
  if (parts.length !== 2 || parts[0] !== 'configuration') return null;
  const basename = parts[1];
  if (!basename.toLowerCase().endsWith('.cfg') || basename.toLowerCase().startsWith('end_')) {
    return null;
  }
  const source = path.join(rootDir, 'configuration', basename);
  const archiveName = `end_${basename}`;
  const target = path.join(rootDir, 'configuration', archiveName);
  if (!fs.existsSync(source) || fs.existsSync(target)) return null;
  fs.renameSync(source, target);
  return archiveName;
}
