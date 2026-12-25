import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { archiveDownloadedConfig, TftpServer } from './tftpServer.ts';

let rootDir = '';

before(() => {
  rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ztp-tftp-test-'));
  for (const dir of ['scripts', 'configuration', 'version']) {
    fs.mkdirSync(path.join(rootDir, dir));
  }
});

after(() => {
  fs.rmSync(rootDir, { recursive: true, force: true });
});

function writeFixture(relativeName: string, content: Buffer | string): Buffer {
  const data = Buffer.isBuffer(content) ? content : Buffer.from(content);
  fs.writeFileSync(path.join(rootDir, relativeName), data);
  return data;
}

function makeRrq(filename: string, options: Record<string, string> = {}): Buffer {
  const header = Buffer.alloc(2);
  header.writeUInt16BE(1, 0);
  const parts = [Buffer.from(`${filename}\0octet\0`, 'utf8')];
  for (const [key, value] of Object.entries(options)) {
    parts.push(Buffer.from(`${key}\0${value}\0`, 'ascii'));
  }
  return Buffer.concat([header, ...parts]);
}

function ackPacket(block: number): Buffer {
  const packet = Buffer.alloc(4);
  packet.writeUInt16BE(4, 0);
  packet.writeUInt16BE(block, 2);
  return packet;
}

function parseOack(packet: Buffer): Record<string, string> {
  const parts = packet.subarray(2).toString('ascii').split('\0');
  const options: Record<string, string> = {};
  for (let i = 0; i + 1 < parts.length; i += 2) options[parts[i]] = parts[i + 1];
  return options;
}

interface DownloadResult {
  data: Buffer;
  oack: Record<string, string>;
}

async function download(
  port: number,
  filename: string,
  options: Record<string, string> = {}
): Promise<DownloadResult> {
  const socket = dgram.createSocket('udp4');
  return new Promise<DownloadResult>((resolve, reject) => {
    let settled = false;
    let blockSize = 512;
    let oack: Record<string, string> = {};
    const chunks: Buffer[] = [];
    const receivedBlocks = new Set<number>();
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      try {
        socket.close();
      } catch {
        // 已完成 socket 清理
      }
      if (error) reject(error);
      else resolve({ data: Buffer.concat(chunks), oack });
    };
    const timeout = setTimeout(() => finish(new Error('TFTP 测试客户端等待响应超时')), 4000);

    socket.on('error', (error) => finish(error));
    socket.on('message', (packet, rinfo) => {
      if (packet.length < 2) return;
      const opcode = packet.readUInt16BE(0);
      if (opcode === 5) {
        const error = new Error(packet.subarray(4).toString('utf8').replace(/\0.*$/s, '')) as Error & {
          code?: number;
        };
        error.code = packet.length >= 4 ? packet.readUInt16BE(2) : undefined;
        finish(error);
        return;
      }
      if (opcode === 6) {
        oack = parseOack(packet);
        if (oack.blksize) blockSize = Number(oack.blksize);
        socket.send(ackPacket(0), rinfo.port, rinfo.address);
        return;
      }
      if (opcode !== 3 || packet.length < 4) return;
      const block = packet.readUInt16BE(2);
      const chunk = packet.subarray(4);
      if (!receivedBlocks.has(block)) {
        receivedBlocks.add(block);
        chunks.push(chunk);
      }
      const isLast = chunk.length < blockSize;
      socket.send(ackPacket(block), rinfo.port, rinfo.address, (error) => {
        if (error) finish(error);
        else if (isLast) finish();
      });
    });
    socket.bind(0, '127.0.0.1', () => {
      const address = socket.address();
      const target = { port, address: '127.0.0.1' };
      socket.send(makeRrq(filename, options), target.port, target.address, (error) => {
        if (error) finish(error);
      });
      if (typeof address !== 'object') finish(new Error('测试客户端未绑定端口'));
    });
  });
}

test('无选项 RRQ 使用 512 字节块完整传输多块文件', async (t) => {
  const expected = writeFixture('scripts/multi-block.py', Buffer.alloc(1300, 0x5a));
  const server = new TftpServer({ rootDir });
  await server.start(0);
  t.after(() => server.stop());

  const result = await download(server.getPort()!, 'scripts/multi-block.py');
  assert.deepEqual(result.data, expected);
  assert.deepEqual(result.oack, {});
});

test('blksize、tsize、timeout 协商正确，内容保持一致', async (t) => {
  const expected = writeFixture('version/firmware.bin', Buffer.alloc(4000, 0x33));
  const server = new TftpServer({ rootDir });
  await server.start(0);
  t.after(() => server.stop());

  const result = await download(server.getPort()!, 'version/firmware.bin', {
    blksize: '1468',
    tsize: '0',
    timeout: '1',
  });
  assert.equal(result.oack.blksize, '1468');
  assert.equal(result.oack.tsize, String(expected.length));
  assert.equal(result.oack.timeout, '1');
  assert.deepEqual(result.data, expected);
});

test('块大小整数倍文件与空文件均以零长度 DATA 正确结束', async (t) => {
  const exact = writeFixture('scripts/exact.py', Buffer.alloc(1024, 0x41));
  const empty = writeFixture('scripts/empty.py', Buffer.alloc(0));
  const server = new TftpServer({ rootDir });
  await server.start(0);
  t.after(() => server.stop());

  assert.deepEqual((await download(server.getPort()!, 'scripts/exact.py')).data, exact);
  assert.deepEqual((await download(server.getPort()!, 'scripts/empty.py')).data, empty);
});

test('不存在、路径越界和非白名单路径返回正确 ERROR', async (t) => {
  writeFixture('scripts/outside-marker.py', 'safe');
  fs.writeFileSync(path.join(rootDir, 'secret.txt'), 'must-not-read');
  const server = new TftpServer({ rootDir });
  await server.start(0);
  t.after(() => server.stop());

  await assert.rejects(download(server.getPort()!, 'scripts/not-found.py'), (error: Error & { code?: number }) => {
    assert.equal(error.code, 1);
    return true;
  });
  await assert.rejects(download(server.getPort()!, 'scripts/../secret.txt'), (error: Error & { code?: number }) => {
    assert.equal(error.code, 2);
    return true;
  });
  await assert.rejects(download(server.getPort()!, 'secret.txt'), (error: Error & { code?: number }) => {
    assert.equal(error.code, 2);
    return true;
  });
});

test('端口占用不会误报运行中，重复启停可正确清理资源', async (t) => {
  const blocker = dgram.createSocket('udp4');
  await new Promise<void>((resolve) => blocker.bind(0, '0.0.0.0', resolve));
  t.after(() => {
    try {
      blocker.close();
    } catch {
      // 已关闭
    }
  });
  const blockerAddress = blocker.address();
  const occupiedPort = typeof blockerAddress === 'object' ? blockerAddress.port : 0;

  const server = new TftpServer({ rootDir });
  t.after(() => server.stop());
  await assert.rejects(server.start(occupiedPort), (error: NodeJS.ErrnoException) => {
    assert.equal(error.code, 'EADDRINUSE');
    return true;
  });
  assert.equal(server.isRunning(), false);

  await server.start(0);
  await server.start(0);
  assert.equal(server.isRunning(), true);
  assert.ok(server.getPort()! > 0);
  await server.stop();
  await server.stop();
  assert.equal(server.isRunning(), false);
});

test('配置下载完成后留档 end_，失败下载不产生留档', async (t) => {
  const expected = writeFixture('configuration/SN-SUCCESS.cfg', 'sysname SW-SUCCESS');
  let archiveSuccess!: (name: string | null) => void;
  const archived = new Promise<string | null>((resolve) => {
    archiveSuccess = resolve;
  });
  const server = new TftpServer({
    rootDir,
    onSuccess: (info) => archiveSuccess(archiveDownloadedConfig(rootDir, info.filename)),
  });
  await server.start(0);
  t.after(() => server.stop());

  const result = await download(server.getPort()!, 'configuration/SN-SUCCESS.cfg');
  assert.deepEqual(result.data, expected);
  assert.equal(await archived, 'end_SN-SUCCESS.cfg');
  assert.equal(fs.existsSync(path.join(rootDir, 'configuration/SN-SUCCESS.cfg')), false);
  assert.equal(fs.readFileSync(path.join(rootDir, 'configuration/end_SN-SUCCESS.cfg'), 'utf8'), 'sysname SW-SUCCESS');

  await assert.rejects(download(server.getPort()!, 'configuration/SN-FAIL.cfg'));
  assert.equal(fs.existsSync(path.join(rootDir, 'configuration/end_SN-FAIL.cfg')), false);
});
