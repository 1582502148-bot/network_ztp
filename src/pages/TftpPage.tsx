import React, { useEffect, useState } from 'react';
import {
  Info,
  Play,
  Square,
  Copy,
  Trash2,
  FilePlus2,
  Send,
  FolderOpen,
  RefreshCw,
} from 'lucide-react';
import { apiJson } from '../api.ts';
import { MonacoCodeEditor } from '../components/MonacoCode.tsx';
import type { AppState, NavKey } from '../types.ts';

interface TftpPageProps {
  state: AppState;
  theme: 'light' | 'dark';
  onStateChange: (next: AppState) => void;
  onNavigate: (nav: NavKey) => void;
  notify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const TftpPage: React.FC<TftpPageProps> = ({
  state,
  theme,
  onStateChange,
  notify,
}) => {
  const [port, setPort] = useState(String(state.config.tftp.port || 69));
  const [blksize, setBlksize] = useState(String(state.config.tftp.blksize || 1468));
  const [followDhcpNic, setFollowDhcpNic] = useState(true);
  const [pcIp, setPcIp] = useState(state.services.resolvedServerIp || '192.168.253.251');
  const [gatewayIp, setGatewayIp] = useState(state.config.dhcp.gateway || '192.168.253.1');
  const [subnetMask, setSubnetMask] = useState(state.config.dhcp.subnet || '255.255.255.0');
  const [networkIp, setNetworkIp] = useState('192.168.253.0');
  const [poolName, setPoolName] = useState('ztp');
  const [vlanId, setVlanId] = useState('1');
  const [bootfile, setBootfile] = useState(state.config.dhcp.bootfile || 'scripts/ztp_script.py');
  const [template, setTemplate] = useState('');

  const [folderTab, setFolderTab] = useState<'scripts' | 'configuration' | 'version'>('configuration');
  const [simDevice, setSimDevice] = useState(Object.keys(state.config.devices)[0] || '');
  const [newCfgName, setNewCfgName] = useState('');
  const [newCfgBody, setNewCfgBody] = useState('#\nsysname SW-NEW\n#\nreturn\n');
  const [newVerName, setNewVerName] = useState('');
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const dhcpServerIp = state.services.resolvedServerIp || state.config.dhcp.server_ip || '';

  useEffect(() => {
    if (followDhcpNic && dhcpServerIp) {
      setPcIp(dhcpServerIp);
      const parts = dhcpServerIp.split('.');
      if (parts.length === 4) {
        setNetworkIp(`${parts[0]}.${parts[1]}.${parts[2]}.0`);
        setGatewayIp(state.config.dhcp.gateway || `${parts[0]}.${parts[1]}.${parts[2]}.1`);
      }
    }
  }, [followDhcpNic, dhcpServerIp, state.config.dhcp.gateway]);

  const generateTemplate = async () => {
    const res = await apiJson<{ template: string }>('/api/services/switch-template', {
      method: 'POST',
      body: JSON.stringify({
        pcIp,
        gatewayIp,
        subnetMask,
        networkIp,
        bootfile,
        poolName,
        vlanId,
      }),
    });
    setTemplate(res.template);
  };

  useEffect(() => {
    generateTemplate().catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pcIp, gatewayIp, subnetMask, networkIp, bootfile, poolName, vlanId]);

  const toggleTftp = async () => {
    setBusy(true);
    try {
      await apiJson<AppState>('/api/services/config', {
        method: 'PUT',
        body: JSON.stringify({
          tftp: {
            ...state.config.tftp,
            port: Number(port) || 69,
            blksize: Number(blksize) || 1468,
          },
        }),
      });
      const next = await apiJson<AppState>('/api/services/tftp/toggle', {
        method: 'POST',
        body: '{}',
      });
      onStateChange(next);
      notify(next.services.tftpRunning ? 'TFTP 文件服务已启动' : 'TFTP 文件服务已停止', 'success');
    } catch (e) {
      notify(String(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  const simulatePull = async () => {
    if (!simDevice) {
      notify('请先在「设备」页面添加至少一台设备', 'error');
      return;
    }
    setBusy(true);
    try {
      const next = await apiJson<AppState>('/api/tftp/simulate-pull', {
        method: 'POST',
        body: JSON.stringify({ deviceName: simDevice }),
      });
      onStateChange(next);
      notify(`已完成 ${simDevice} 的 TFTP 拉取模拟`, 'success');
    } catch (e) {
      notify(String(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteFile = async (folder: string, filename: string) => {
    try {
      const next = await apiJson<AppState>(
        `/api/files/${folder}/${encodeURIComponent(filename)}`,
        { method: 'DELETE' }
      );
      onStateChange(next);
      notify(`已删除 ${folder}/${filename}`, 'info');
    } catch (e) {
      notify(String(e), 'error');
    }
  };

  const handleRefreshFiles = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      const next = await apiJson<AppState>('/api/state');
      onStateChange(next);
      notify('文件列表已刷新', 'success');
    } catch (e) {
      notify(String(e), 'error');
    } finally {
      setRefreshing(false);
    }
  };

  const handleSaveNewCfg = async () => {
    if (!newCfgName.trim()) {
      notify('请输入配置文件名（例如 210235xxx.cfg）', 'error');
      return;
    }
    try {
      const next = await apiJson<AppState>('/api/files/config', {
        method: 'POST',
        body: JSON.stringify({ filename: newCfgName.trim(), content: newCfgBody }),
      });
      onStateChange(next);
      setNewCfgName('');
      notify('配置文件已写入 configuration/', 'success');
    } catch (e) {
      notify(String(e), 'error');
    }
  };

  const handleAddVersion = async () => {
    if (!newVerName.trim()) {
      notify('请输入版本文件名（如 S6800G-CMW710-R8307P60.ipe）', 'error');
      return;
    }
    try {
      const next = await apiJson<AppState>('/api/files/version', {
        method: 'POST',
        body: JSON.stringify({ filename: newVerName.trim() }),
      });
      onStateChange(next);
      setNewVerName('');
      notify('版本镜像已登记到 version/', 'success');
    } catch (e) {
      notify(String(e), 'error');
    }
  };

  const tftpRunning = state.services.tftpRunning;
  const activeFiles = state.files[folderTab];

  return (
    <div className="space-y-4">
      {/* Left-aligned Top Alert Banner */}
      <div className="flex items-start gap-2.5 px-4 py-3 rounded-xl bg-[#EFF6FF] dark:bg-[#1E293B] border border-[#BFDBFE] dark:border-[#334155] text-[12.5px] text-[#1E40AF] dark:text-[#93C5FD]">
        <Info className="w-4 h-4 shrink-0 mt-0.5" />
        <div>
          TFTP 服务托管 <span className="font-mono font-semibold">scripts/</span>、
          <span className="font-mono font-semibold">configuration/</span>、
          <span className="font-mono font-semibold">version/</span> 三个根目录，同时开放 HTTP 通道{' '}
          <span className="font-mono font-semibold">/tftp/&lt;dir&gt;/&lt;file&gt;</span>。
        </div>
      </div>

      {/* TFTP Control Card (Status badge moved to header right) */}
      <section className="bg-white dark:bg-[#161D26] border border-[#E5E7EB] dark:border-[#263140] rounded-xl p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E5E7EB] dark:border-[#263140]">
          <div className="flex items-center gap-2.5">
            <h2 className="text-[15px] font-bold text-[#111827] dark:text-[#F1F5F9]">
              TFTP 文件服务参数
            </h2>
            <span className="text-[12px] text-[#6B7280] dark:text-[#94A3B8] font-mono">
              {pcIp}
            </span>
          </div>

          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[12px] font-semibold ${
              tftpRunning
                ? 'bg-[#ECFDF5] dark:bg-[#0F2E22] text-[#15803D] dark:text-[#4ADE80]'
                : 'bg-[#F3F4F6] dark:bg-[#1E293B] text-[#6B7280] dark:text-[#94A3B8]'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full ${tftpRunning ? 'bg-[#10B981]' : 'bg-[#94A3B8]'}`}
            />
            {tftpRunning ? `TFTP 运行中 (:${port})` : 'TFTP 未启动'}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
          <div className="md:col-span-2">
            <label className="block text-[12px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
              监听端口
            </label>
            <input
              value={port}
              onChange={(e) => setPort(e.target.value)}
              className="w-full px-3 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B] text-[13px] font-mono"
            />
          </div>
          <div className="md:col-span-2">
            <label className="block text-[12px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
              Blksize (字节)
            </label>
            <input
              value={blksize}
              onChange={(e) => setBlksize(e.target.value)}
              className="w-full px-3 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B] text-[13px] font-mono"
            />
          </div>
          <div className="md:col-span-4 flex gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={toggleTftp}
              className={`inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-[13px] font-medium cursor-pointer ${
                tftpRunning
                  ? 'bg-[#DC2626] text-white hover:bg-[#B91C1C]'
                  : 'bg-[#E8832A] text-white hover:bg-[#C2410C]'
              }`}
            >
              {tftpRunning ? <Square className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              <span>{tftpRunning ? '停止 TFTP' : '启动 TFTP'}</span>
            </button>
          </div>
          <div className="md:col-span-4 flex items-center gap-2 justify-end">
            <select
              value={simDevice}
              onChange={(e) => setSimDevice(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B] text-[12.5px] min-w-[140px]"
            >
              {Object.keys(state.config.devices).length === 0 ? (
                <option value="">暂无设备</option>
              ) : (
                Object.keys(state.config.devices).map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))
              )}
            </select>
            <button
              type="button"
              disabled={busy || !simDevice}
              onClick={simulatePull}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12.5px] font-medium border border-[#D1D5DB] dark:border-[#334155] hover:bg-[#F3F4F6] dark:hover:bg-[#1E293B] cursor-pointer shrink-0"
            >
              <Send className="w-3.5 h-3.5 text-[#E8832A]" />
              <span>模拟设备拉取</span>
            </button>
          </div>
        </div>
      </section>

      {/* Switch Config Template with Auto-Follow Toggle + Read-only Monaco */}
      <section className="bg-white dark:bg-[#161D26] border border-[#E5E7EB] dark:border-[#263140] rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <h2 className="text-[14px] font-bold text-[#111827] dark:text-[#F1F5F9]">
              交换机侧 DHCP 中继/开局配置模板
            </h2>
            <label className="inline-flex items-center gap-1.5 text-[12px] text-[#374151] dark:text-[#CBD5E1] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={followDhcpNic}
                onChange={(e) => setFollowDhcpNic(e.target.checked)}
                className="accent-[#E8832A]"
              />
              <span>自动跟随 DHCP 选定网卡 ({dhcpServerIp})</span>
            </label>
          </div>
          <button
            type="button"
            onClick={() => {
              navigator.clipboard?.writeText(template);
              notify('已复制交换机开局模板到剪贴板', 'success');
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium bg-[#E8832A] text-white hover:bg-[#C2410C] cursor-pointer"
          >
            <Copy className="w-3.5 h-3.5" />
            <span>复制配置</span>
          </button>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-6 gap-2.5 text-[12px]">
          <div>
            <label className="block text-[#6B7280] dark:text-[#94A3B8] mb-1">本机 IP (TFTP)</label>
            <input
              value={pcIp}
              disabled={followDhcpNic}
              onChange={(e) => setPcIp(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B] font-mono disabled:opacity-60"
            />
          </div>
          <div>
            <label className="block text-[#6B7280] dark:text-[#94A3B8] mb-1">网关 IP</label>
            <input
              value={gatewayIp}
              onChange={(e) => setGatewayIp(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B] font-mono"
            />
          </div>
          <div>
            <label className="block text-[#6B7280] dark:text-[#94A3B8] mb-1">子网掩码</label>
            <input
              value={subnetMask}
              onChange={(e) => setSubnetMask(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B] font-mono"
            />
          </div>
          <div>
            <label className="block text-[#6B7280] dark:text-[#94A3B8] mb-1">网段</label>
            <input
              value={networkIp}
              onChange={(e) => setNetworkIp(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B] font-mono"
            />
          </div>
          <div>
            <label className="block text-[#6B7280] dark:text-[#94A3B8] mb-1">地址池名 / VLAN</label>
            <div className="flex gap-1">
              <input
                value={poolName}
                onChange={(e) => setPoolName(e.target.value)}
                className="w-1/2 px-2 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B] font-mono"
              />
              <input
                value={vlanId}
                onChange={(e) => setVlanId(e.target.value)}
                className="w-1/2 px-2 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B] font-mono"
              />
            </div>
          </div>
          <div>
            <label className="block text-[#6B7280] dark:text-[#94A3B8] mb-1">Bootfile</label>
            <input
              value={bootfile}
              onChange={(e) => setBootfile(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B] font-mono"
            />
          </div>
        </div>

        <MonacoCodeEditor
          value={template}
          language="ini"
          readOnly
          height={230}
          theme={theme}
        />
      </section>

      {/* Workspace Directory File Browser */}
      <section className="bg-white dark:bg-[#161D26] border border-[#E5E7EB] dark:border-[#263140] rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FolderOpen className="w-4 h-4 text-[#E8832A]" />
            <h2 className="text-[14px] font-bold text-[#111827] dark:text-[#F1F5F9]">
              TFTP 根目录文件库
            </h2>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1 bg-[#F3F4F6] dark:bg-[#0F141B] p-1 rounded-lg text-[12px]">
              {(['configuration', 'version', 'scripts'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setFolderTab(tab)}
                  className={`px-3 py-1 rounded-md font-mono cursor-pointer transition-colors ${
                    folderTab === tab
                      ? 'bg-white dark:bg-[#1E293B] text-[#111827] dark:text-[#F1F5F9] font-semibold shadow-sm'
                      : 'text-[#6B7280] dark:text-[#94A3B8]'
                  }`}
                >
                  {tab}/ ({state.files[tab].length})
                </button>
              ))}
            </div>
            <button
              type="button"
              disabled={refreshing}
              onClick={handleRefreshFiles}
              title="重新读取根目录文件列表"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#161D26] hover:bg-[#F3F4F6] dark:hover:bg-[#1E293B] cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span>{refreshing ? '刷新中...' : '刷新文件'}</span>
            </button>
          </div>
        </div>

        {folderTab === 'configuration' && (
          <div className="grid grid-cols-1 md:grid-cols-12 gap-2 p-3 rounded-lg bg-[#F8FAFC] dark:bg-[#0F141B] border border-[#E2E8F0] dark:border-[#263140]">
            <input
              value={newCfgName}
              onChange={(e) => setNewCfgName(e.target.value)}
              placeholder="新建配置文件名，如 210235A3J6H208000040.cfg"
              className="md:col-span-4 px-2.5 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#161D26] text-[12.5px] font-mono"
            />
            <input
              value={newCfgBody}
              onChange={(e) => setNewCfgBody(e.target.value)}
              placeholder="配置内容..."
              className="md:col-span-6 px-2.5 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#161D26] text-[12.5px] font-mono"
            />
            <button
              type="button"
              onClick={handleSaveNewCfg}
              className="md:col-span-2 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-[12.5px] bg-[#E8832A] text-white hover:bg-[#C2410C] cursor-pointer"
            >
              <FilePlus2 className="w-3.5 h-3.5" />
              <span>创建配置</span>
            </button>
          </div>
        )}

        {folderTab === 'version' && (
          <div className="flex gap-2 p-3 rounded-lg bg-[#F8FAFC] dark:bg-[#0F141B] border border-[#E2E8F0] dark:border-[#263140]">
            <input
              value={newVerName}
              onChange={(e) => setNewVerName(e.target.value)}
              placeholder="登记固件文件名，如 S6800G-CMW710-R8307P60.ipe"
              className="flex-1 px-2.5 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#161D26] text-[12.5px] font-mono"
            />
            <button
              type="button"
              onClick={handleAddVersion}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12.5px] bg-[#E8832A] text-white hover:bg-[#C2410C] cursor-pointer"
            >
              <FilePlus2 className="w-3.5 h-3.5" />
              <span>登记固件</span>
            </button>
          </div>
        )}

        <div className="border border-[#E5E7EB] dark:border-[#263140] rounded-lg overflow-hidden">
          <table className="w-full text-[12.5px]">
            <thead className="bg-[#F8FAFC] dark:bg-[#0F141B] text-[#6B7280] dark:text-[#94A3B8]">
              <tr>
                <th className="text-left px-3 py-2 font-medium">文件名</th>
                <th className="text-left px-3 py-2 font-medium">大小</th>
                <th className="text-left px-3 py-2 font-medium">修改时间</th>
                <th className="text-right px-3 py-2 font-medium">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9] dark:divide-[#1E293B]">
              {activeFiles.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-3 py-6 text-center text-[#94A3B8]">
                    当前目录暂无文件
                  </td>
                </tr>
              ) : (
                activeFiles.map((f) => (
                  <tr key={f.name}>
                    <td className="px-3 py-2 font-mono">
                      <span>{f.name}</span>
                      {f.isEndArchive && (
                        <span className="ml-2 px-1.5 py-0.5 rounded bg-[#ECFDF5] dark:bg-[#0F2E22] text-[#15803D] dark:text-[#4ADE80] text-[10.5px]">
                          已下发归档
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 font-mono text-[#6B7280] dark:text-[#94A3B8]">
                      {f.size} B
                    </td>
                    <td className="px-3 py-2 font-mono text-[#6B7280] dark:text-[#94A3B8]">
                      {f.mtime}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <button
                        type="button"
                        onClick={() => handleDeleteFile(folderTab, f.name)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11.5px] text-[#DC2626] dark:text-[#FCA5A5] hover:bg-[#FEF2F2] dark:hover:bg-[#331618] cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>删除</span>
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
