import React, { useEffect, useState } from 'react';
import { RefreshCw, Play, Square, Save, Radio, Trash2 } from 'lucide-react';
import { apiJson } from '../api.ts';
import type { AppState, DhcpConfig } from '../types.ts';

interface DhcpPageProps {
  state: AppState;
  onStateChange: (next: AppState) => void;
  notify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const DhcpPage: React.FC<DhcpPageProps> = ({ state, onStateChange, notify }) => {
  const [form, setForm] = useState<DhcpConfig>(state.config.dhcp);
  const [busy, setBusy] = useState(false);
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));

  useEffect(() => {
    setForm(state.config.dhcp);
  }, [state.config.dhcp]);

  // 1s timer for lease countdown display
  useEffect(() => {
    const id = setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(id);
  }, []);

  const refreshNics = async () => {
    try {
      const next = await apiJson<AppState>('/api/state');
      onStateChange(next);
      notify(`已刷新网卡列表，发现 ${next.services.nics.length} 个 IPv4 接口`, 'success');
    } catch (e) {
      notify(String(e), 'error');
    }
  };

  const applyConfig = async () => {
    setBusy(true);
    try {
      const next = await apiJson<AppState>('/api/services/config', {
        method: 'PUT',
        body: JSON.stringify({ dhcp: form }),
      });
      onStateChange(next);
      notify('DHCP 配置已保存', 'success');
    } catch (e) {
      notify(String(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  const toggleDhcp = async () => {
    setBusy(true);
    try {
      await apiJson<AppState>('/api/services/config', {
        method: 'PUT',
        body: JSON.stringify({ dhcp: form }),
      });
      const next = await apiJson<AppState>('/api/services/dhcp/toggle', {
        method: 'POST',
        body: '{}',
      });
      onStateChange(next);
      notify(next.services.dhcpRunning ? 'DHCP 服务已开启' : 'DHCP 服务已停止', 'success');
    } catch (e) {
      notify(String(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  const simulateHandshake = async () => {
    setBusy(true);
    try {
      const next = await apiJson<AppState>('/api/dhcp/simulate-packet', {
        method: 'POST',
        body: '{}',
      });
      onStateChange(next);
      notify('已触发模拟 DHCP DISCOVER → ACK 报文流', 'info');
    } catch (e) {
      notify(String(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  const clearLeases = async () => {
    try {
      const next = await apiJson<AppState>('/api/dhcp/leases', { method: 'DELETE' });
      onStateChange(next);
      notify('已清空租约与报文监控表', 'info');
    } catch (e) {
      notify(String(e), 'error');
    }
  };

  const calcRemaining = (updatedAt: string, leaseSec: number) => {
    const ts = Date.parse(updatedAt.replace(' ', 'T'));
    if (Number.isNaN(ts)) return leaseSec;
    const elapsed = Math.max(0, nowSec - Math.floor(ts / 1000));
    return Math.max(0, leaseSec - elapsed);
  };

  const dhcpRunning = state.services.dhcpRunning;
  const nicList = state.services.nics.length
    ? state.services.nics
    : state.services.localIps.map((ip, i) => ({ name: `NIC-${i + 1}`, ip, netmask: '', mac: '' }));

  const stageBadge = (stage: string) => {
    if (stage === 'ACK')
      return 'bg-[#ECFDF5] dark:bg-[#0F2E22] text-[#15803D] dark:text-[#4ADE80]';
    if (stage === 'REQUEST')
      return 'bg-[#EFF6FF] dark:bg-[#13263E] text-[#1D4ED8] dark:text-[#93C5FD]';
    if (stage === 'OFFER')
      return 'bg-[#FFF7ED] dark:bg-[#2F1E10] text-[#C2410C] dark:text-[#FDBA74]';
    return 'bg-[#F3F4F6] dark:bg-[#1E293B] text-[#475569] dark:text-[#CBD5E1]';
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
      {/* Left 10/24 -> 5/12 Aligned Form */}
      <section className="lg:col-span-5 bg-white dark:bg-[#161D26] border border-[#E5E7EB] dark:border-[#263140] rounded-xl p-4 space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-[#E5E7EB] dark:border-[#263140]">
          <h2 className="text-[15px] font-bold text-[#111827] dark:text-[#F1F5F9]">
            DHCP 地址池与 Option 66/67 参数
          </h2>
          <span
            className={`px-2.5 py-0.5 rounded-md text-[11.5px] font-semibold ${
              dhcpRunning
                ? 'bg-[#ECFDF5] dark:bg-[#0F2E22] text-[#15803D] dark:text-[#4ADE80]'
                : 'bg-[#F3F4F6] dark:bg-[#1E293B] text-[#6B7280] dark:text-[#94A3B8]'
            }`}
          >
            {dhcpRunning ? '运行中' : '已停止'}
          </span>
        </div>

        <div className="space-y-3 text-[13px]">
          <div className="grid grid-cols-12 items-center gap-2">
            <label className="col-span-4 text-[#4B5563] dark:text-[#94A3B8]">
              服务器 IP (本机)
            </label>
            <div className="col-span-8 flex gap-1.5">
              <select
                value={form.server_ip}
                onChange={(e) => {
                  const ip = e.target.value;
                  const prefix = ip.split('.').slice(0, 3).join('.');
                  setForm((f) => ({
                    ...f,
                    server_ip: ip,
                    tftp: ip,
                    gateway: prefix ? `${prefix}.1` : f.gateway,
                    pool_start: prefix ? `${prefix}.100` : f.pool_start,
                    pool_end: prefix ? `${prefix}.200` : f.pool_end,
                  }));
                }}
                className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B] font-mono text-[12.5px]"
              >
                {nicList.map((n) => (
                  <option key={`${n.name}-${n.ip}`} value={n.ip}>
                    {n.ip} ({n.name})
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={refreshNics}
                title="刷新网卡"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] text-[12px] hover:bg-[#F3F4F6] dark:hover:bg-[#1E293B] cursor-pointer shrink-0"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>刷新网卡</span>
              </button>
            </div>
          </div>

          {(
            [
              ['起始 IP', 'pool_start'],
              ['结束 IP', 'pool_end'],
              ['子网掩码', 'subnet'],
              ['默认网关', 'gateway'],
              ['TFTP 服务器 (Opt 66)', 'tftp'],
              ['引导文件 (Opt 67)', 'bootfile'],
            ] as const
          ).map(([label, key]) => (
            <div key={key} className="grid grid-cols-12 items-center gap-2">
              <label className="col-span-4 text-[#4B5563] dark:text-[#94A3B8]">{label}</label>
              <input
                value={form[key]}
                onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))}
                className="col-span-8 px-2.5 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B] font-mono text-[12.5px]"
              />
            </div>
          ))}

          <div className="grid grid-cols-12 items-center gap-2">
            <label className="col-span-4 text-[#4B5563] dark:text-[#94A3B8]">租期 (秒)</label>
            <input
              type="number"
              value={form.lease}
              onChange={(e) => setForm((f) => ({ ...f, lease: Number(e.target.value) || 120 }))}
              className="col-span-8 px-2.5 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B] font-mono text-[12.5px]"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#E5E7EB] dark:border-[#263140]">
          <button
            type="button"
            disabled={busy}
            onClick={toggleDhcp}
            className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-[13px] font-medium cursor-pointer ${
              dhcpRunning
                ? 'bg-[#DC2626] text-white hover:bg-[#B91C1C]'
                : 'bg-[#E8832A] text-white hover:bg-[#C2410C]'
            }`}
          >
            {dhcpRunning ? <Square className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            <span>{dhcpRunning ? '停止 DHCP' : '启动 DHCP'}</span>
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={applyConfig}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-[13px] font-medium border border-[#D1D5DB] dark:border-[#334155] hover:bg-[#F3F4F6] dark:hover:bg-[#1E293B] cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            <span>仅保存参数</span>
          </button>
        </div>
      </section>

      {/* Right 14/24 -> 7/12 Live Lease & Packet Monitor */}
      <section className="lg:col-span-7 bg-white dark:bg-[#161D26] border border-[#E5E7EB] dark:border-[#263140] rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E5E7EB] dark:border-[#263140]">
          <div className="flex items-center gap-2">
            <Radio className="w-4 h-4 text-[#E8832A]" />
            <h2 className="text-[15px] font-bold text-[#111827] dark:text-[#F1F5F9]">
              实时租约与报文监控表
            </h2>
            <span className="text-[12px] text-[#6B7280] dark:text-[#94A3B8] tabular-nums">
              ({state.dhcpLeases.length} 条记录)
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={simulateHandshake}
              className="px-3 py-1.5 rounded-lg text-[12px] font-medium bg-[#FFF7ED] dark:bg-[#2F1E10] text-[#C2410C] dark:text-[#FDBA74] border border-[#FED7AA] dark:border-[#7C2D12] hover:bg-[#FFEDD5] dark:hover:bg-[#432A14] cursor-pointer"
            >
              模拟 DHCP 握手
            </button>
            <button
              type="button"
              onClick={clearLeases}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[12px] border border-[#D1D5DB] dark:border-[#334155] hover:bg-[#F3F4F6] dark:hover:bg-[#1E293B] cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>清空</span>
            </button>
          </div>
        </div>

        <div className="border border-[#E5E7EB] dark:border-[#263140] rounded-lg overflow-hidden">
          <table className="w-full text-[12.5px]">
            <thead className="bg-[#F8FAFC] dark:bg-[#0F141B] text-[#6B7280] dark:text-[#94A3B8]">
              <tr>
                <th className="text-left px-3 py-2 font-medium">阶段</th>
                <th className="text-left px-3 py-2 font-medium">设备 MAC</th>
                <th className="text-left px-3 py-2 font-medium">分配 IP</th>
                <th className="text-left px-3 py-2 font-medium">主机名</th>
                <th className="text-left px-3 py-2 font-medium">租期倒计时</th>
                <th className="text-left px-3 py-2 font-medium">更新时间</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9] dark:divide-[#1E293B]">
              {state.dhcpLeases.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-12 text-center text-[#94A3B8]">
                    等待交换机发送 DHCP DISCOVER 广播报文，或点击右上角「模拟 DHCP 握手」测试实时推送。
                  </td>
                </tr>
              ) : (
                state.dhcpLeases.map((lease) => {
                  const remain = calcRemaining(lease.updatedAt, lease.leaseSeconds);
                  return (
                    <tr key={lease.id} className="hover:bg-[#F8FAFC] dark:hover:bg-[#1E293B]">
                      <td className="px-3 py-2">
                        <span
                          className={`inline-flex px-2 py-0.5 rounded font-mono text-[11px] font-semibold ${stageBadge(lease.stage)}`}
                        >
                          {lease.stage}
                        </span>
                      </td>
                      <td className="px-3 py-2 font-mono">{lease.mac}</td>
                      <td className="px-3 py-2 font-mono font-semibold text-[#E8832A]">
                        {lease.ip}
                      </td>
                      <td className="px-3 py-2">{lease.hostname}</td>
                      <td className="px-3 py-2 font-mono tabular-nums">
                        {lease.stage === 'DISCOVER' ? '--' : `${remain}s`}
                      </td>
                      <td className="px-3 py-2 font-mono text-[#6B7280] dark:text-[#94A3B8]">
                        {lease.updatedAt.slice(11)}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
