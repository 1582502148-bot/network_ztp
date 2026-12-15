export type NavKey =
  | 'dashboard'
  | 'tftp'
  | 'services'
  | 'monitor'
  | 'model'
  | 'device'
  | 'script'
  | 'netconf'
  | 'history'
  | 'recall';

export interface DeviceModel {
  series: string;
  default_version: string;
  upgrade_command: string;
  upgrade_with_patch_command: string;
  reboot_command: string;
  default_patch: string;
  patch_command: string;
  commit_command: string;
}

export interface DeviceEntry {
  device_name: string;
  sn: string;
  model: string;
  version_file: string;
  config_file: string;
  patch_file: string;
}

export interface DhcpConfig {
  server_ip: string;
  pool_start: string;
  pool_end: string;
  subnet: string;
  gateway: string;
  lease: number;
  tftp: string;
  bootfile: string;
}

export interface TftpConfig {
  root_dir: string;
  port: number;
  blksize: number;
}

export interface ZtpConfig {
  devices: Record<string, DeviceEntry>;
  device_models: Record<string, DeviceModel>;
  version_dir: string;
  config_dir: string;
  dhcp: DhcpConfig;
  tftp: TftpConfig;
}

export interface TransferRecord {
  id: string;
  timestamp: string;
  client: string;
  filename: string;
  blksize: number;
  transferred: number;
  total: number;
  progress: string;
  speed: string;
  status: string;
  device_name?: string;
  sn?: string;
  file_type?: 'script' | 'config' | 'version' | 'other';
}

export interface SystemLogEntry {
  id: string;
  timestamp: string;
  level: 'info' | 'warn' | 'error' | 'success';
  message: string;
}

export interface PreflightItem {
  level: 'ok' | 'warn' | 'error' | 'idle';
  text: string;
  actionKey?: 'start_tftp' | 'goto_devices' | 'sync_ip' | 'goto_script' | 'goto_tftp' | 'stop_dhcp';
  actionLabel?: string;
}

export interface PreflightResult {
  summary: string;
  items: PreflightItem[];
  checked_at: string;
}

export interface NicInterfaceInfo {
  name: string;
  ip: string;
  netmask: string;
  mac: string;
}

export interface PortCheckInfo {
  port: number;
  protocol: 'UDP';
  service: string;
  status: 'running' | 'free' | 'in_use' | 'privileged';
  detail: string;
}

export interface DhcpLeaseEntry {
  id: string;
  mac: string;
  ip: string;
  hostname: string;
  stage: 'DISCOVER' | 'OFFER' | 'REQUEST' | 'ACK';
  leaseSeconds: number;
  updatedAt: string;
}

export interface DispatchBoardRow {
  device_name: string;
  sn: string;
  mgmt_ip: string;
  status: '已下发' | '升级中' | '已拉取' | '失败' | '待开局';
  progressPct: number;
  config_file: string;
  last_time: string;
  missingConfig: boolean;
  missingVersion: boolean;
}

export interface FileEntry {
  name: string;
  size: number;
  mtime: string;
  isEndArchive?: boolean;
}

export interface RecallConfig {
  ips: Record<string, string>;
  creds: Record<string, { user: string; pwd: string }>;
  cmds: string[];
  default_user: string;
  default_pwd: string;
  default_ip: string;
  port: number;
  total_timeout: number;
  read_timeout: number;
  concurrency: number;
}

export interface RecallCompareResult {
  issued_count: number;
  running_count: number;
  matched_count: number;
  missing: string[];
  extra_interference: string[];
  extra_real: string[];
  running_sysname: string | null;
  identity_ok: boolean | null;
  expected_sysname: string | null;
}

export interface RecallDeviceRecord {
  device_name: string;
  issued_text: string;
  running_text: string;
  per_cmd: Record<string, string>;
  result: RecallCompareResult;
  checked_at: string;
}

export interface AppState {
  appVersion: string;
  appRepo: string;
  paths: {
    workDir: string;
    transferLogPath: string;
  };
  config: ZtpConfig;
  recallConfig: RecallConfig;
  recallResults: Record<string, RecallDeviceRecord>;
  services: {
    tftpRunning: boolean;
    dhcpRunning: boolean;
    autoRecallRunning: boolean;
    recallRunning: boolean;
    autoRecallCounts: { probing: number; pending: number; done: number; failed: number };
    resolvedServerIp: string;
    localIps: string[];
    nics: NicInterfaceInfo[];
    ports: PortCheckInfo[];
  };
  metrics: {
    deviceCount: number;
    pendingDeployCount: number;
    deployedCount: number;
    missingConfigCount: number;
    todayDownloads: number;
    versionFiles: number;
    configFiles: number;
    healthPct: number | null;
  };
  files: {
    scripts: FileEntry[];
    configuration: FileEntry[];
    version: FileEntry[];
  };
  preflight: PreflightResult;
  recentTransfers: TransferRecord[];
  transfers: TransferRecord[];
  dhcpLeases: DhcpLeaseEntry[];
  dispatchBoard: DispatchBoardRow[];
  logs: SystemLogEntry[];
  netconfErrorTags: Record<string, string>;
}
