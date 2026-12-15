import dgram from 'node:dgram';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  DeviceModel,
  DhcpLeaseEntry,
  DispatchBoardRow,
  FileEntry,
  NicInterfaceInfo,
  PortCheckInfo,
  RecallConfig,
  RecallDeviceRecord,
  SystemLogEntry,
  TransferRecord,
  ZtpConfig,
} from './types.ts';

export const APP_VERSION = '1.0.3';
export const APP_REPO = '1582502148-bot/network_ztp';

export const ROOT_DIR = process.cwd();
const CONFIG_FILE = path.join(ROOT_DIR, 'ztp_config.json');
const RECALL_CONFIG_FILE = path.join(ROOT_DIR, 'recall_config.json');
const SCRIPTS_DIR = path.join(ROOT_DIR, 'scripts');
const CONFIGURATION_DIR = path.join(ROOT_DIR, 'configuration');
const VERSION_DIR = path.join(ROOT_DIR, 'version');
const LOGS_DIR = path.join(ROOT_DIR, 'logs');
const SCRIPT_META_FILE = path.join(SCRIPTS_DIR, '.script_meta.json');
export const TRANSFER_LOG_FILE = path.join(LOGS_DIR, 'tftp_transfers.jsonl');
const ARCHIVE_LOG_FILE = path.join(LOGS_DIR, 'tftp_transfers_archive.jsonl');

export const DEFAULT_MODELS: Record<string, DeviceModel> = {
  'H3C S5560': {
    series: 'H3C',
    default_version: 's5560-cmw710-boot-r6555p01.bin',
    upgrade_command: 'boot-loader file flash:/{ipe} main',
    upgrade_with_patch_command: 'boot-loader file flash:/{ipe} patch flash:/{patch} main',
    reboot_command: 'reboot force',
    default_patch: 's5560-cmw710-system-patch-r6555p01hs01.bin',
    patch_command: 'install activate patch flash:/{patch} all main',
    commit_command: 'install commit',
  },
  'H3C S5130': {
    series: 'H3C',
    default_version: 's5130-cmw710-boot-r3507p09.bin',
    upgrade_command: 'boot-loader file flash:/{ipe} main',
    upgrade_with_patch_command: 'boot-loader file flash:/{ipe} patch flash:/{patch} main',
    reboot_command: 'reboot force',
    default_patch: 's5130-cmw710-system-patch-r3507p09hs01.bin',
    patch_command: 'install activate patch flash:/{patch} all main',
    commit_command: 'install commit',
  },
  'H3C S6800G': {
    series: 'H3C',
    default_version: 'S6800G-CMW710-R8307P60.ipe',
    upgrade_command: 'boot-loader file flash:/{ipe} all main',
    upgrade_with_patch_command: 'boot-loader file flash:/{ipe} patch flash:/{patch} all main',
    reboot_command: 'reboot force',
    default_patch: 's6800g-cmw710-system-patch-r8307p60hs01.bin',
    patch_command: 'install activate patch flash:/{patch} all main',
    commit_command: 'install commit',
  },
  'H3C F5000': {
    series: 'H3C',
    default_version: 'F5000-CMW710-R9333P21.ipe',
    upgrade_command: 'boot-loader file cfa0:/{ipe} all main',
    upgrade_with_patch_command: 'boot-loader file cfa0:/{ipe} patch cfa0:/{patch} all main',
    reboot_command: 'reboot force',
    default_patch: '',
    patch_command: 'install activate patch cfa0:/{patch} all main',
    commit_command: 'install commit',
  },
};

export const DEFAULT_RECALL_CMDS = [
  'dis cur',
  'dis version',
  'dis dev man',
  'dis ll ne l',
];

function ensureDirs() {
  for (const dir of [SCRIPTS_DIR, CONFIGURATION_DIR, VERSION_DIR, LOGS_DIR]) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
}

export function getNetworkInterfaces(): NicInterfaceInfo[] {
  const list: NicInterfaceInfo[] = [];
  const ifaces = os.networkInterfaces();
  for (const [name, entries] of Object.entries(ifaces)) {
    if (!entries) continue;
    for (const item of entries) {
      if (item.family === 'IPv4' && !item.internal) {
        list.push({
          name,
          ip: item.address,
          netmask: item.netmask || '255.255.255.0',
          mac: item.mac || '00:00:00:00:00:00',
        });
      }
    }
  }
  return list;
}

export function getLocalIps(): string[] {
  const ips = getNetworkInterfaces().map((n) => n.ip);
  if (!ips.includes('192.168.253.251')) {
    ips.push('192.168.253.251');
  }
  return Array.from(new Set(ips));
}

export async function probeUdpPort(
  port: number,
  serviceName: string,
  isRunning: boolean
): Promise<PortCheckInfo> {
  if (isRunning) {
    return {
      port,
      protocol: 'UDP',
      service: serviceName,
      status: 'running',
      detail: `${serviceName} 服务运行中（端口 ${port}）`,
    };
  }
  return new Promise((resolve) => {
    const sock = dgram.createSocket('udp4');
    let settled = false;
    const finish = (info: PortCheckInfo) => {
      if (settled) return;
      settled = true;
      try {
        sock.close();
      } catch {
        // ignore
      }
      resolve(info);
    };
    sock.once('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'EACCES') {
        finish({
          port,
          protocol: 'UDP',
          service: serviceName,
          status: 'privileged',
          detail: `端口 ${port} 需要特权权限绑定（当前非 root 容器，HTTP 通道已接管）`,
        });
      } else if (err.code === 'EADDRINUSE') {
        finish({
          port,
          protocol: 'UDP',
          service: serviceName,
          status: 'in_use',
          detail: `端口 ${port} 已被其他进程占用`,
        });
      } else {
        finish({
          port,
          protocol: 'UDP',
          service: serviceName,
          status: 'free',
          detail: `端口 ${port} 可用`,
        });
      }
    });
    sock.bind(port, '0.0.0.0', () => {
      finish({
        port,
        protocol: 'UDP',
        service: serviceName,
        status: 'free',
        detail: `端口 ${port} 空闲可绑定`,
      });
    });
  });
}

function classifyFileType(filename: string): TransferRecord['file_type'] {
  const low = filename.toLowerCase();
  if (low.startsWith('scripts/') || low.endsWith('.py')) return 'script';
  if (low.startsWith('configuration/') || low.endsWith('.cfg') || low.endsWith('.txt')) return 'config';
  if (low.startsWith('version/') || low.endsWith('.ipe') || low.endsWith('.bin') || low.endsWith('.pat')) {
    return 'version';
  }
  return 'other';
}

export class ZtpStore {
  config: ZtpConfig;
  recallConfig: RecallConfig;
  tftpRunning = false;
  dhcpRunning = false;
  autoRecallRunning = false;
  recallRunning = false;
  logs: SystemLogEntry[] = [];
  transfers: TransferRecord[] = [];
  dhcpLeases: DhcpLeaseEntry[] = [];
  recallResults: Record<string, RecallDeviceRecord> = {};
  autoRecallCounts = { probing: 0, pending: 0, done: 0, failed: 0 };
  onEvent?: (event: string, payload: unknown) => void;

  constructor() {
    ensureDirs();
    this.config = this.loadConfig();
    this.recallConfig = this.loadRecallConfig();
    this.transfers = this.loadTransfers();
    this.addLog('info', 'ZTP 一体化开局工具已就绪（WebSocket 实时事件通道已开启）');
  }

  private emit(event: string, payload: unknown) {
    if (this.onEvent) {
      this.onEvent(event, payload);
    }
  }

  private defaultConfig(): ZtpConfig {
    return {
      devices: {},
      device_models: structuredClone(DEFAULT_MODELS),
      version_dir: 'version',
      config_dir: 'configuration',
      dhcp: {
        server_ip: '192.168.253.251',
        pool_start: '192.168.253.2',
        pool_end: '192.168.253.250',
        subnet: '255.255.255.0',
        gateway: '192.168.253.1',
        lease: 120,
        tftp: '192.168.253.251',
        bootfile: 'scripts/ztp_script.py',
      },
      tftp: {
        root_dir: '.',
        port: 69,
        blksize: 1468,
      },
    };
  }

  private loadConfig(): ZtpConfig {
    try {
      if (fs.existsSync(CONFIG_FILE)) {
        const raw = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf-8'));
        const def = this.defaultConfig();
        return {
          ...def,
          ...raw,
          devices: raw.devices || {},
          device_models:
            raw.device_models && Object.keys(raw.device_models).length > 0
              ? raw.device_models
              : def.device_models,
          dhcp: { ...def.dhcp, ...(raw.dhcp || {}) },
          tftp: { ...def.tftp, ...(raw.tftp || {}) },
        };
      }
    } catch {
      // fall through
    }
    const cfg = this.defaultConfig();
    this.persistConfig(cfg);
    return cfg;
  }

  persistConfig(cfg: ZtpConfig = this.config) {
    this.config = cfg;
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2), 'utf-8');
  }

  private defaultRecallConfig(): RecallConfig {
    return {
      ips: {},
      creds: {},
      cmds: [...DEFAULT_RECALL_CMDS],
      default_user: 'admin',
      default_pwd: '',
      default_ip: '',
      port: 22,
      total_timeout: 120,
      read_timeout: 8,
      concurrency: 10,
    };
  }

  private loadRecallConfig(): RecallConfig {
    try {
      if (fs.existsSync(RECALL_CONFIG_FILE)) {
        const raw = JSON.parse(fs.readFileSync(RECALL_CONFIG_FILE, 'utf-8'));
        const def = this.defaultRecallConfig();
        const cmds =
          Array.isArray(raw.cmds) && raw.cmds.length > 0
            ? raw.cmds.filter((c: string) => c.trim().toLowerCase() !== 'scr dis')
            : def.cmds;
        return { ...def, ...raw, cmds };
      }
    } catch {
      // ignore
    }
    return this.defaultRecallConfig();
  }

  persistRecallConfig(rc: RecallConfig = this.recallConfig) {
    this.recallConfig = rc;
    fs.writeFileSync(RECALL_CONFIG_FILE, JSON.stringify(rc, null, 2), 'utf-8');
  }

  private loadTransfers(): TransferRecord[] {
    try {
      if (!fs.existsSync(TRANSFER_LOG_FILE)) return [];
      const lines = fs.readFileSync(TRANSFER_LOG_FILE, 'utf-8').split(/\r?\n/).filter(Boolean);
      const out: TransferRecord[] = [];
      for (const line of lines) {
        try {
          const parsed = JSON.parse(line);
          if (!parsed.file_type) parsed.file_type = classifyFileType(parsed.filename || '');
          out.push(parsed);
        } catch {
          // skip
        }
      }
      return out.reverse();
    } catch {
      return [];
    }
  }

  recordTransfer(rec: Omit<TransferRecord, 'id' | 'timestamp' | 'file_type'>): TransferRecord {
    const entry: TransferRecord = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString().replace('T', ' ').slice(0, 19),
      file_type: classifyFileType(rec.filename),
      ...rec,
    };
    this.transfers.unshift(entry);
    if (this.transfers.length > 500) this.transfers.length = 500;
    try {
      fs.appendFileSync(TRANSFER_LOG_FILE, JSON.stringify(entry) + '\n', 'utf-8');
    } catch {
      // ignore
    }
    this.emit('transfer:event', entry);
    return entry;
  }

  clearTransfers() {
    this.transfers = [];
    try {
      if (fs.existsSync(TRANSFER_LOG_FILE)) fs.writeFileSync(TRANSFER_LOG_FILE, '', 'utf-8');
    } catch {
      // ignore
    }
  }

  archiveTransfersForSns(sns: string[]) {
    const normSet = new Set(sns.map((s) => this.normSn(s)).filter(Boolean));
    if (normSet.size === 0) return;
    const kept: TransferRecord[] = [];
    const archived: TransferRecord[] = [];
    for (const r of this.transfers) {
      const fnNorm = this.normSn(r.filename);
      const hit = Array.from(normSet).some((sn) => fnNorm.includes(sn));
      if (hit) archived.push(r);
      else kept.push(r);
    }
    this.transfers = kept;
    try {
      fs.writeFileSync(
        TRANSFER_LOG_FILE,
        kept.slice().reverse().map((x) => JSON.stringify(x)).join('\n') + (kept.length ? '\n' : ''),
        'utf-8'
      );
      if (archived.length) {
        fs.appendFileSync(
          ARCHIVE_LOG_FILE,
          archived.map((x) => JSON.stringify(x)).join('\n') + '\n',
          'utf-8'
        );
      }
    } catch {
      // ignore
    }
  }

  addDhcpLeaseEvent(lease: Omit<DhcpLeaseEntry, 'id' | 'updatedAt'>): DhcpLeaseEntry {
    const existingIdx = this.dhcpLeases.findIndex((l) => l.mac === lease.mac);
    const entry: DhcpLeaseEntry = {
      id: existingIdx >= 0 ? this.dhcpLeases[existingIdx].id : `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      updatedAt: new Date().toISOString().replace('T', ' ').slice(0, 19),
      ...lease,
    };
    if (existingIdx >= 0) {
      this.dhcpLeases[existingIdx] = entry;
    } else {
      this.dhcpLeases.unshift(entry);
    }
    if (this.dhcpLeases.length > 100) this.dhcpLeases.length = 100;
    this.emit('dhcp:packet', entry);
    return entry;
  }

  addLog(level: SystemLogEntry['level'], message: string) {
    const entry: SystemLogEntry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString().replace('T', ' ').slice(0, 19),
      level,
      message,
    };
    this.logs.unshift(entry);
    if (this.logs.length > 500) this.logs.length = 500;
    this.emit('log:append', entry);
  }

  clearLogs() {
    this.logs = [];
  }

  normSn(sn: string): string {
    return String(sn || '').toUpperCase().replace(/[:\-]/g, '');
  }

  listDirFiles(kind: 'scripts' | 'configuration' | 'version'): FileEntry[] {
    const dir =
      kind === 'scripts' ? SCRIPTS_DIR : kind === 'configuration' ? CONFIGURATION_DIR : VERSION_DIR;
    if (!fs.existsSync(dir)) return [];
    const files = fs.readdirSync(dir);
    const result: FileEntry[] = [];
    for (const f of files) {
      if (f.startsWith('.')) continue;
      const fp = path.join(dir, f);
      try {
        const st = fs.statSync(fp);
        if (st.isFile()) {
          result.push({
            name: f,
            size: st.size,
            mtime: st.mtime.toISOString().replace('T', ' ').slice(0, 19),
            isEndArchive: f.toLowerCase().startsWith('end_'),
          });
        }
      } catch {
        // ignore
      }
    }
    return result.sort((a, b) => a.name.localeCompare(b.name));
  }

  getConfigFilePath(filename: string): string {
    return path.join(CONFIGURATION_DIR, path.basename(filename));
  }

  resolveDeviceConfigFile(sn: string, explicitConfigFile?: string): { path: string; name: string } | null {
    const files = fs.existsSync(CONFIGURATION_DIR) ? fs.readdirSync(CONFIGURATION_DIR) : [];
    const candidates: string[] = [];
    if (explicitConfigFile) {
      const base = path.basename(explicitConfigFile);
      const stem = base.includes('.') ? base.slice(0, base.lastIndexOf('.')) : base;
      candidates.push(`end_${base}`, `end_${stem}.cfg`, base);
    }
    if (sn) {
      candidates.push(`end_${sn}.cfg`, `${sn}.cfg`, `end_${sn}.txt`, `${sn}.txt`);
    }
    for (const cand of candidates) {
      const match = files.find((f) => f.toLowerCase() === cand.toLowerCase());
      if (match) {
        return { path: path.join(CONFIGURATION_DIR, match), name: match };
      }
    }
    return null;
  }

  restoreEndCfgForSn(sn: string) {
    const clean = path.basename(sn);
    if (!clean) return;
    for (const ext of ['.cfg', '.txt']) {
      const endPath = path.join(CONFIGURATION_DIR, `end_${clean}${ext}`);
      const origPath = path.join(CONFIGURATION_DIR, `${clean}${ext}`);
      if (fs.existsSync(endPath)) {
        if (!fs.existsSync(origPath)) fs.renameSync(endPath, origPath);
        else fs.unlinkSync(endPath);
      }
    }
  }

  clearAllEndMarkers(): number {
    if (!fs.existsSync(CONFIGURATION_DIR)) return 0;
    let count = 0;
    for (const f of fs.readdirSync(CONFIGURATION_DIR)) {
      if (f.toLowerCase().startsWith('end_')) {
        const endPath = path.join(CONFIGURATION_DIR, f);
        const origPath = path.join(CONFIGURATION_DIR, f.slice(4));
        if (!fs.existsSync(origPath)) fs.renameSync(endPath, origPath);
        else fs.unlinkSync(endPath);
        count += 1;
      }
    }
    return count;
  }

  getScriptMeta(): { server_ip: string; updated_at: string } {
    try {
      if (fs.existsSync(SCRIPT_META_FILE)) {
        return JSON.parse(fs.readFileSync(SCRIPT_META_FILE, 'utf-8'));
      }
    } catch {
      // ignore
    }
    return { server_ip: '', updated_at: '' };
  }

  saveScriptFile(filename: string, content: string, serverIp: string) {
    ensureDirs();
    const safe = path.basename(filename) || 'ztp_script.py';
    fs.writeFileSync(path.join(SCRIPTS_DIR, safe), content, 'utf-8');
    if (safe === 'ztp_script.py') {
      fs.writeFileSync(
        SCRIPT_META_FILE,
        JSON.stringify({ server_ip: serverIp, updated_at: new Date().toISOString() }),
        'utf-8'
      );
    }
  }

  getResolvedServerIp(): string {
    const t66 = (this.config.dhcp?.tftp || '').trim();
    if (t66) return t66;
    const srv = (this.config.dhcp?.server_ip || '').trim();
    if (srv) return srv;
    return getLocalIps()[0] || '192.168.1.10';
  }

  getTodayTransferCount(): number {
    const today = new Date().toISOString().slice(0, 10);
    return this.transfers.filter((r) => String(r.timestamp || '').startsWith(today)).length;
  }

  getRecentHealth(limit = 100): number | null {
    if (this.transfers.length === 0) return null;
    const sample = this.transfers.slice(0, limit);
    const ok = sample.filter((r) => String(r.status || '').includes('完成')).length;
    return Math.round((ok * 100) / sample.length);
  }

  getDispatchBoard(): DispatchBoardRow[] {
    const cfgFiles = this.listDirFiles('configuration');
    const verFiles = this.listDirFiles('version');
    const cfgLow = new Set(cfgFiles.map((f) => f.name.toLowerCase()));
    const verLow = new Set(verFiles.map((f) => f.name.toLowerCase()));
    const rows: DispatchBoardRow[] = [];

    for (const dev of Object.values(this.config.devices || {})) {
      const sn = dev.sn || '';
      const snNorm = this.normSn(sn);
      const rawCfg = (dev.config_file || '').trim();
      const baseCfg = rawCfg ? path.basename(rawCfg) : '';
      const stem = baseCfg.includes('.') ? baseCfg.slice(0, baseCfg.lastIndexOf('.')) : baseCfg;

      const hasEnd = Boolean(
        (baseCfg && cfgLow.has(`end_${baseCfg.toLowerCase()}`)) ||
          (stem && cfgLow.has(`end_${stem.toLowerCase()}.cfg`)) ||
          (sn && cfgLow.has(`end_${sn.toLowerCase()}.cfg`))
      );

      const hasOrig = Boolean(
        (baseCfg && cfgLow.has(baseCfg.toLowerCase())) ||
          (sn && cfgLow.has(`${sn.toLowerCase()}.cfg`))
      );

      const missingConfig = !rawCfg || (!hasEnd && !hasOrig);
      const vf = (dev.version_file || '').trim();
      const missingVersion = Boolean(vf && !verLow.has(path.basename(vf).toLowerCase()));

      const devTransfers = this.transfers.filter((t) => {
        const fn = t.filename.toLowerCase();
        return (
          (sn && fn.includes(sn.toLowerCase())) ||
          (snNorm && this.normSn(fn).includes(snNorm)) ||
          (baseCfg && fn.includes(baseCfg.toLowerCase()))
        );
      });

      const last = devTransfers[0];
      let status: DispatchBoardRow['status'] = '待开局';
      let progressPct = 0;

      if (hasEnd) {
        status = '已下发';
        progressPct = 100;
      } else if (last) {
        if (last.status.includes('失败') || last.status.includes('错误')) {
          status = '失败';
          progressPct = 0;
        } else if (last.filename.toLowerCase().includes('.ipe') || last.filename.toLowerCase().includes('.bin')) {
          status = '升级中';
          progressPct = 65;
        } else if (last.status.includes('完成')) {
          status = '已拉取';
          progressPct = 40;
        }
      }

      rows.push({
        device_name: dev.device_name,
        sn,
        mgmt_ip: this.recallConfig.ips[dev.device_name] || last?.client || '—',
        status,
        progressPct,
        config_file: rawCfg,
        last_time: last?.timestamp || '—',
        missingConfig,
        missingVersion,
      });
    }
    return rows;
  }

  getSubdirPath(kind: 'scripts' | 'configuration' | 'version'): string {
    return kind === 'scripts' ? SCRIPTS_DIR : kind === 'configuration' ? CONFIGURATION_DIR : VERSION_DIR;
  }
}
