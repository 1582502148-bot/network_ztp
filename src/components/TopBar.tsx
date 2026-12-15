import React, { useEffect, useRef, useState } from 'react';
import {
  Sun,
  Moon,
  MoreVertical,
  Upload,
  Download,
  FolderOpen,
  RefreshCw,
  Power,
  ChevronDown,
  Wifi,
} from 'lucide-react';
import type { AppState, NavKey } from '../types.ts';

interface TopBarProps {
  title: string;
  state: AppState;
  wsConnected: boolean;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onToggleTftp: () => Promise<void>;
  onToggleDhcp: () => Promise<void>;
  onSyncNicIp: (ip: string) => Promise<void>;
  onImportConfig: (file: File) => Promise<void>;
  onExportConfig: () => void;
  onOpenWorkDir: () => void;
  onCheckUpdate: () => void;
  onNavigate: (key: NavKey) => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  title,
  state,
  wsConnected,
  theme,
  onToggleTheme,
  onToggleTftp,
  onToggleDhcp,
  onSyncNicIp,
  onImportConfig,
  onExportConfig,
  onOpenWorkDir,
  onCheckUpdate,
  onNavigate,
}) => {
  const [openPopover, setOpenPopover] = useState<'dhcp' | 'tftp' | 'menu' | null>(null);
  const [selectedIp, setSelectedIp] = useState(
    state.services.resolvedServerIp || state.config.dhcp.server_ip || ''
  );
  const [busy, setBusy] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setSelectedIp(state.services.resolvedServerIp || state.config.dhcp.server_ip || '');
  }, [state.services.resolvedServerIp, state.config.dhcp.server_ip]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpenPopover(null);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const dhcpRunning = state.services.dhcpRunning;
  const tftpRunning = state.services.tftpRunning;
  const tftpPort = state.config.tftp.port || 69;
  const boundIp = state.services.resolvedServerIp || state.config.dhcp.server_ip || '未绑定';
  const nicOptions = state.services.nics?.length
    ? state.services.nics
    : state.services.localIps.map((ip, i) => ({ name: `NIC-${i + 1}`, ip, netmask: '', mac: '' }));

  return (
    <header
      ref={containerRef}
      className="bg-white dark:bg-[#161D26] border-b border-[#E5E7EB] dark:border-[#263140] px-5 py-2.5 flex items-center justify-between shrink-0 z-10"
    >
      <div className="flex items-center gap-3 min-w-0">
        <h1 className="text-[17px] font-bold text-[#111827] dark:text-[#F1F5F9] truncate">
          {title}
        </h1>
        <span
          title={wsConnected ? 'WebSocket 实时事件通道已连接' : 'WebSocket 正在重连'}
          className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-medium border ${
            wsConnected
              ? 'bg-[#ECFDF5] dark:bg-[#0F2E22] text-[#15803D] dark:text-[#4ADE80] border-[#BBF7D0] dark:border-[#166534]'
              : 'bg-[#FFF7ED] dark:bg-[#2F1E10] text-[#C2410C] dark:text-[#FDBA74] border-[#FED7AA] dark:border-[#7C2D12]'
          }`}
        >
          <Wifi className="w-3 h-3" />
          <span>{wsConnected ? '实时同步' : '重连中'}</span>
        </span>
      </div>

      <div className="flex items-center gap-2 relative">
        {/* DHCP Interactive Capsule */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setOpenPopover((p) => (p === 'dhcp' ? null : 'dhcp'))}
            className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-[12px] font-medium border transition-colors cursor-pointer ${
              dhcpRunning
                ? 'bg-[#ECFDF5] dark:bg-[#0F2E22] text-[#15803D] dark:text-[#4ADE80] border-[#BBF7D0] dark:border-[#166534]'
                : 'bg-[#F8FAFC] dark:bg-[#111720] text-[#475569] dark:text-[#94A3B8] border-[#E2E8F0] dark:border-[#263140] hover:border-[#CBD5E1] dark:hover:border-[#334155]'
            }`}
          >
            <span className="relative flex h-2 w-2">
              {dhcpRunning && (
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#10B981] opacity-75" />
              )}
              <span
                className={`relative inline-flex rounded-full h-2 w-2 ${
                  dhcpRunning ? 'bg-[#10B981]' : 'bg-[#94A3B8]'
                }`}
              />
            </span>
            <span>{dhcpRunning ? 'DHCP 运行中' : 'DHCP 未启动'}</span>
            <span className="text-[11px] font-mono hidden sm:inline">
              {boundIp}
            </span>
            <ChevronDown className="w-3.5 h-3.5" />
          </button>

          {openPopover === 'dhcp' && (
            <div className="absolute right-0 mt-2 w-72 bg-white dark:bg-[#161D26] border border-[#E5E7EB] dark:border-[#263140] rounded-xl shadow-xl p-3.5 space-y-3 z-40">
              <div className="flex items-center justify-between">
                <span className="text-[13px] font-bold text-[#111827] dark:text-[#F1F5F9]">
                  DHCP 快速控制
                </span>
                <span className="text-[11px] font-mono text-[#6B7280] dark:text-[#94A3B8]">
                  UDP 67
                </span>
              </div>

              <div>
                <label className="block text-[11px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                  绑定本机网卡 IP
                </label>
                <div className="flex gap-1.5">
                  <select
                    value={selectedIp}
                    onChange={(e) => setSelectedIp(e.target.value)}
                    className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B] text-[12px] font-mono text-[#111827] dark:text-[#E5E7EB]"
                  >
                    {nicOptions.map((n) => (
                      <option key={`${n.name}-${n.ip}`} value={n.ip}>
                        {n.ip} ({n.name})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={busy || !selectedIp}
                    onClick={async () => {
                      setBusy(true);
                      try {
                        await onSyncNicIp(selectedIp);
                      } finally {
                        setBusy(false);
                      }
                    }}
                    className="px-2.5 py-1.5 rounded-lg text-[12px] bg-[#F3F4F6] dark:bg-[#1E293B] text-[#111827] dark:text-[#E5E7EB] hover:bg-[#E5E7EB] dark:hover:bg-[#334155] cursor-pointer shrink-0"
                  >
                    应用
                  </button>
                </div>
              </div>

              <div className="text-[11px] text-[#6B7280] dark:text-[#94A3B8] font-mono bg-[#F8FAFC] dark:bg-[#0F141B] rounded-lg px-2.5 py-2 space-y-0.5">
                <div>
                  地址池：{state.config.dhcp.pool_start} ~ {state.config.dhcp.pool_end}
                </div>
                <div>Option66：{state.config.dhcp.tftp || boundIp}</div>
              </div>

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await onToggleDhcp();
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className={`flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-[12px] font-medium cursor-pointer ${
                    dhcpRunning
                      ? 'bg-[#FEE2E2] dark:bg-[#331618] text-[#DC2626] dark:text-[#FCA5A5]'
                      : 'bg-[#E8832A] text-white hover:bg-[#C2410C]'
                  }`}
                >
                  <Power className="w-3.5 h-3.5" />
                  <span>{dhcpRunning ? '停止 DHCP' : '启动 DHCP'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOpenPopover(null);
                    onNavigate('services');
                  }}
                  className="px-3 py-1.5 rounded-lg text-[12px] border border-[#D1D5DB] dark:border-[#334155] text-[#374151] dark:text-[#CBD5E1] hover:bg-[#F3F4F6] dark:hover:bg-[#1E293B] cursor-pointer"
                >
                  详情
                </button>
              </div>
            </div>
          )}
        </div>

        {/* TFTP Interactive Capsule */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setOpenPopover((p) => (p === 'tftp' ? null : 'tftp'))}
            className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-[12px] font-medium border transition-colors cursor-pointer ${
              tftpRunning
                ? 'bg-[#ECFDF5] dark:bg-[#0F2E22] text-[#15803D] dark:text-[#4ADE80] border-[#BBF7D0] dark:border-[#166534]'
                : 'bg-[#F8FAFC] dark:bg-[#111720] text-[#475569] dark:text-[#94A3B8] border-[#E2E8F0] dark:border-[#263140] hover:border-[#CBD5E1] dark:hover:border-[#334155]'
            }`}
          >
            <span className="relative flex h-2 w-2">
              {tftpRunning && (
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#10B981] opacity-75" />
              )}
              <span
                className={`relative inline-flex rounded-full h-2 w-2 ${
                  tftpRunning ? 'bg-[#10B981]' : 'bg-[#94A3B8]'
                }`}
              />
            </span>
            <span className="tabular-nums">
              {tftpRunning ? `TFTP 运行中 (:${tftpPort})` : 'TFTP 未启动'}
            </span>
            <ChevronDown className="w-3.5 h-3.5" />
          </button>

          {openPopover === 'tftp' && (
            <div className="absolute right-0 mt-2 w-68 bg-white dark:bg-[#161D26] border border-[#E5E7EB] dark:border-[#263140] rounded-xl shadow-xl p-3.5 space-y-3 z-40">
              <div className="flex items-center justify-between">
                <span className="text-[13px] font-bold text-[#111827] dark:text-[#F1F5F9]">
                  TFTP 文件服务控制
                </span>
                <span className="text-[11px] font-mono text-[#6B7280] dark:text-[#94A3B8]">
                  UDP {tftpPort}
                </span>
              </div>

              <div className="text-[11px] text-[#6B7280] dark:text-[#94A3B8] font-mono bg-[#F8FAFC] dark:bg-[#0F141B] rounded-lg px-2.5 py-2 space-y-0.5">
                <div>服务 IP：{boundIp}</div>
                <div>块大小：{state.config.tftp.blksize || 1468} B</div>
                <div>HTTP 镜像：/tftp/*</div>
              </div>

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await onToggleTftp();
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className={`flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-[12px] font-medium cursor-pointer ${
                    tftpRunning
                      ? 'bg-[#FEE2E2] dark:bg-[#331618] text-[#DC2626] dark:text-[#FCA5A5]'
                      : 'bg-[#E8832A] text-white hover:bg-[#C2410C]'
                  }`}
                >
                  <Power className="w-3.5 h-3.5" />
                  <span>{tftpRunning ? '停止 TFTP' : '启动 TFTP'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOpenPopover(null);
                    onNavigate('tftp');
                  }}
                  className="px-3 py-1.5 rounded-lg text-[12px] border border-[#D1D5DB] dark:border-[#334155] text-[#374151] dark:text-[#CBD5E1] hover:bg-[#F3F4F6] dark:hover:bg-[#1E293B] cursor-pointer"
                >
                  详情
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Quick Theme Toggle */}
        <button
          type="button"
          onClick={onToggleTheme}
          title={theme === 'dark' ? '切换浅色模式' : '切换深色模式'}
          className="p-2 rounded-lg border border-[#E5E7EB] dark:border-[#263140] bg-[#F8FAFC] dark:bg-[#0F141B] text-[#475569] dark:text-[#CBD5E1] hover:bg-[#F1F5F9] dark:hover:bg-[#1E293B] cursor-pointer transition-colors"
        >
          {theme === 'dark' ? <Sun className="w-4 h-4 text-[#FBBF24]" /> : <Moon className="w-4 h-4" />}
        </button>

        {/* Top-right Utility Menu */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setOpenPopover((p) => (p === 'menu' ? null : 'menu'))}
            title="工具菜单"
            className="p-2 rounded-lg border border-[#E5E7EB] dark:border-[#263140] bg-[#F8FAFC] dark:bg-[#0F141B] text-[#475569] dark:text-[#CBD5E1] hover:bg-[#F1F5F9] dark:hover:bg-[#1E293B] cursor-pointer transition-colors"
          >
            <MoreVertical className="w-4 h-4" />
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept=".json"
            className="hidden"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (file) {
                await onImportConfig(file);
                e.target.value = '';
              }
            }}
          />

          {openPopover === 'menu' && (
            <div className="absolute right-0 mt-2 w-56 bg-white dark:bg-[#161D26] border border-[#E5E7EB] dark:border-[#263140] rounded-xl shadow-xl py-1.5 z-40 text-[13px]">
              <button
                type="button"
                onClick={() => {
                  setOpenPopover(null);
                  fileInputRef.current?.click();
                }}
                className="w-full px-3.5 py-2 flex items-center gap-2.5 text-left text-[#111827] dark:text-[#E5E7EB] hover:bg-[#F3F4F6] dark:hover:bg-[#1E293B] cursor-pointer"
              >
                <Upload className="w-4 h-4 text-[#6B7280] dark:text-[#94A3B8]" />
                <span>导入 ztp_config.json</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setOpenPopover(null);
                  onExportConfig();
                }}
                className="w-full px-3.5 py-2 flex items-center gap-2.5 text-left text-[#111827] dark:text-[#E5E7EB] hover:bg-[#F3F4F6] dark:hover:bg-[#1E293B] cursor-pointer"
              >
                <Download className="w-4 h-4 text-[#6B7280] dark:text-[#94A3B8]" />
                <span>导出 ztp_config.json</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setOpenPopover(null);
                  onOpenWorkDir();
                }}
                className="w-full px-3.5 py-2 flex items-center gap-2.5 text-left text-[#111827] dark:text-[#E5E7EB] hover:bg-[#F3F4F6] dark:hover:bg-[#1E293B] cursor-pointer"
              >
                <FolderOpen className="w-4 h-4 text-[#6B7280] dark:text-[#94A3B8]" />
                <span>查看工作目录</span>
              </button>
              <div className="my-1 border-t border-[#E5E7EB] dark:border-[#263140]" />
              <button
                type="button"
                onClick={() => {
                  setOpenPopover(null);
                  onToggleTheme();
                }}
                className="w-full px-3.5 py-2 flex items-center gap-2.5 text-left text-[#111827] dark:text-[#E5E7EB] hover:bg-[#F3F4F6] dark:hover:bg-[#1E293B] cursor-pointer"
              >
                {theme === 'dark' ? (
                  <Sun className="w-4 h-4 text-[#FBBF24]" />
                ) : (
                  <Moon className="w-4 h-4 text-[#6B7280]" />
                )}
                <span>{theme === 'dark' ? '切换浅色主题' : '切换深色主题'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setOpenPopover(null);
                  onCheckUpdate();
                }}
                className="w-full px-3.5 py-2 flex items-center gap-2.5 text-left text-[#111827] dark:text-[#E5E7EB] hover:bg-[#F3F4F6] dark:hover:bg-[#1E293B] cursor-pointer"
              >
                <RefreshCw className="w-4 h-4 text-[#6B7280] dark:text-[#94A3B8]" />
                <span>检查更新</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
