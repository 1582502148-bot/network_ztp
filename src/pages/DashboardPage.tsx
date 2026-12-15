import React, { useMemo, useState } from 'react';
import {
  Server,
  DownloadCloud,
  Package,
  FileText,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Circle,
  ArrowRight,
  Network,
  Activity,
} from 'lucide-react';
import { apiJson } from '../api.ts';
import { EChartsBox } from '../components/EChartsBox.tsx';
import type { AppState, NavKey, PreflightItem } from '../types.ts';
import type { EChartsOption } from 'echarts';

interface DashboardPageProps {
  state: AppState;
  theme: 'light' | 'dark';
  onStateChange: (next: AppState) => void;
  onRefresh: () => Promise<void>;
  onNavigate: (nav: NavKey) => void;
  notify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const DashboardPage: React.FC<DashboardPageProps> = ({
  state,
  theme,
  onStateChange,
  onRefresh,
  onNavigate,
  notify,
}) => {
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const { metrics, preflight, recentTransfers, services, dispatchBoard } = state;

  const statusCounts = useMemo(() => {
    const counts = {
      deployed: 0,
      upgrading: 0,
      pulled: 0,
      failed: 0,
      pending: 0,
    };
    for (const row of dispatchBoard) {
      if (row.status === '已下发') counts.deployed += 1;
      else if (row.status === '升级中') counts.upgrading += 1;
      else if (row.status === '已拉取') counts.pulled += 1;
      else if (row.status === '失败') counts.failed += 1;
      else counts.pending += 1;
    }
    return counts;
  }, [dispatchBoard]);

  const chartOption = useMemo<EChartsOption>(() => {
    const isDark = theme === 'dark';
    return {
      tooltip: { trigger: 'item' },
      grid: { left: 10, right: 10, top: 20, bottom: 10, containLabel: true },
      xAxis: {
        type: 'category',
        data: ['已下发', '升级中', '已拉取', '待开局', '失败'],
        axisLabel: { color: isDark ? '#94A3B8' : '#64748B', fontSize: 11 },
        axisLine: { lineStyle: { color: isDark ? '#334155' : '#E2E8F0' } },
      },
      yAxis: {
        type: 'value',
        minInterval: 1,
        axisLabel: { color: isDark ? '#94A3B8' : '#64748B', fontSize: 11 },
        splitLine: { lineStyle: { color: isDark ? '#1E293B' : '#F1F5F9' } },
      },
      series: [
        {
          name: '设备数',
          type: 'bar',
          barWidth: '42%',
          data: [
            { value: statusCounts.deployed, itemStyle: { color: '#10B981', borderRadius: [4, 4, 0, 0] } },
            { value: statusCounts.upgrading, itemStyle: { color: '#3B82F6', borderRadius: [4, 4, 0, 0] } },
            { value: statusCounts.pulled, itemStyle: { color: '#F59E0B', borderRadius: [4, 4, 0, 0] } },
            { value: statusCounts.pending, itemStyle: { color: '#64748B', borderRadius: [4, 4, 0, 0] } },
            { value: statusCounts.failed, itemStyle: { color: '#EF4444', borderRadius: [4, 4, 0, 0] } },
          ],
        },
      ],
    };
  }, [statusCounts, theme]);

  const handlePreflightAction = async (item: PreflightItem) => {
    if (!item.actionKey) return;
    setBusyAction(item.actionKey);
    try {
      if (item.actionKey === 'start_tftp') {
        const next = await apiJson<AppState>('/api/services/tftp/toggle', {
          method: 'POST',
          body: JSON.stringify({ running: true }),
        });
        onStateChange(next);
        notify('TFTP 服务已启动', 'success');
      } else if (item.actionKey === 'stop_dhcp') {
        const next = await apiJson<AppState>('/api/services/dhcp/toggle', {
          method: 'POST',
          body: JSON.stringify({ running: false }),
        });
        onStateChange(next);
        notify('已关闭内置 DHCP 服务', 'info');
      } else if (item.actionKey === 'sync_ip') {
        const ip = services.resolvedServerIp || services.localIps[0];
        const next = await apiJson<AppState>('/api/services/sync-nic-ip', {
          method: 'POST',
          body: JSON.stringify({ ip }),
        });
        onStateChange(next);
        notify(`已同步本机网卡 IP: ${ip}`, 'success');
      } else if (item.actionKey === 'goto_devices') {
        onNavigate('device');
      } else if (item.actionKey === 'goto_script') {
        onNavigate('script');
      } else if (item.actionKey === 'goto_tftp') {
        onNavigate('tftp');
      }
    } catch (e) {
      notify(String(e), 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const kpis: Array<{
    title: string;
    value: number;
    sub: string;
    target: NavKey;
    Icon: React.ComponentType<{ className?: string }>;
    accent: string;
  }> = [
    {
      title: '设备总数',
      value: metrics.deviceCount,
      sub: `待开局 ${metrics.pendingDeployCount} · 缺配置 ${metrics.missingConfigCount}`,
      target: 'device',
      Icon: Server,
      accent: 'text-[#C2410C] dark:text-[#FDBA74] bg-[#FFF7ED] dark:bg-[#2F1E10]',
    },
    {
      title: '今日下发',
      value: metrics.todayDownloads,
      sub: `已完成 ${metrics.deployedCount} 台 · 健康度 ${metrics.healthPct === null ? '--' : `${metrics.healthPct}%`}`,
      target: 'monitor',
      Icon: DownloadCloud,
      accent: 'text-[#15803D] dark:text-[#4ADE80] bg-[#ECFDF5] dark:bg-[#0F2E22]',
    },
    {
      title: '版本库',
      value: metrics.versionFiles,
      sub: '.ipe / .bin / .pat 固件镜像',
      target: 'tftp',
      Icon: Package,
      accent: 'text-[#1D4ED8] dark:text-[#93C5FD] bg-[#EFF6FF] dark:bg-[#13263E]',
    },
    {
      title: '配置库',
      value: metrics.configFiles,
      sub: `待下发 .cfg · 留存 ${state.files.configuration.filter((f) => f.isEndArchive).length} 份`,
      target: 'tftp',
      Icon: FileText,
      accent: 'text-[#7C3AED] dark:text-[#C4B5FD] bg-[#F5F3FF] dark:bg-[#231B38]',
    },
  ];

  const renderLevelIcon = (level: PreflightItem['level']) => {
    if (level === 'ok') return <CheckCircle2 className="w-4 h-4 text-[#10B981] shrink-0" />;
    if (level === 'warn') return <AlertTriangle className="w-4 h-4 text-[#F59E0B] shrink-0" />;
    if (level === 'error') return <XCircle className="w-4 h-4 text-[#EF4444] shrink-0" />;
    return <Circle className="w-4 h-4 text-[#94A3B8] shrink-0" />;
  };

  return (
    <div className="space-y-4">
      {/* Top 4 Compact KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        {kpis.map(({ title, value, sub, target, Icon, accent }) => (
          <button
            key={title}
            type="button"
            onClick={() => onNavigate(target)}
            className="text-left bg-white dark:bg-[#161D26] border border-[#E5E7EB] dark:border-[#263140] hover:border-[#E8832A] rounded-xl p-4 transition-colors cursor-pointer group"
          >
            <div className="flex items-start justify-between">
              <div>
                <div className="text-[12px] font-medium text-[#6B7280] dark:text-[#94A3B8]">
                  {title}
                </div>
                <div className="text-[28px] font-bold text-[#111827] dark:text-[#F8FAFC] tabular-nums mt-0.5 leading-tight">
                  {value}
                </div>
              </div>
              <div className={`p-2 rounded-lg ${accent}`}>
                <Icon className="w-5 h-5" />
              </div>
            </div>
            <div className="mt-2.5 flex items-center justify-between text-[11.5px] text-[#6B7280] dark:text-[#94A3B8] tabular-nums">
              <span className="truncate">{sub}</span>
              <ArrowRight className="w-3.5 h-3.5 opacity-0 group-hover:opacity-100 text-[#E8832A] transition-opacity shrink-0" />
            </div>
          </button>
        ))}
      </div>

      {/* Clickable Deploy Preflight Wizard */}
      <section className="bg-white dark:bg-[#161D26] border border-[#E5E7EB] dark:border-[#263140] rounded-xl p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E5E7EB] dark:border-[#263140]">
          <div className="flex items-center gap-2.5">
            <h2 className="text-[14px] font-bold text-[#111827] dark:text-[#F1F5F9]">
              部署预检向导
            </h2>
            <span className="text-[12px] px-2 py-0.5 rounded-md bg-[#F3F4F6] dark:bg-[#0F141B] text-[#475569] dark:text-[#94A3B8] font-medium">
              {preflight.summary}
            </span>
          </div>
          <button
            type="button"
            onClick={onRefresh}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium border border-[#D1D5DB] dark:border-[#334155] text-[#374151] dark:text-[#CBD5E1] hover:bg-[#F3F4F6] dark:hover:bg-[#1E293B] cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>重新检测</span>
          </button>
        </div>

        <div className="divide-y divide-[#F1F5F9] dark:divide-[#1E293B]">
          {preflight.items.map((item, idx) => (
            <div
              key={`${item.text}-${idx}`}
              className="py-2.5 flex flex-wrap items-center justify-between gap-3"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                {renderLevelIcon(item.level)}
                <span className="text-[13px] text-[#1F2937] dark:text-[#E2E8F0]">
                  {item.text}
                </span>
              </div>
              {item.actionKey && item.actionLabel && (
                <button
                  type="button"
                  disabled={busyAction === item.actionKey}
                  onClick={() => handlePreflightAction(item)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[12px] font-medium bg-[#FFF7ED] dark:bg-[#2F1E10] text-[#C2410C] dark:text-[#FDBA74] border border-[#FED7AA] dark:border-[#7C2D12] hover:bg-[#FFEDD5] dark:hover:bg-[#432A14] cursor-pointer shrink-0"
                >
                  <span>{busyAction === item.actionKey ? '执行中...' : item.actionLabel}</span>
                  <ArrowRight className="w-3 h-3" />
                </button>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* Bottom Split: Left NIC/Port Health + Chart | Right Recent Transfer Stream */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <section className="xl:col-span-5 bg-white dark:bg-[#161D26] border border-[#E5E7EB] dark:border-[#263140] rounded-xl p-4 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Network className="w-4 h-4 text-[#E8832A]" />
              <h2 className="text-[14px] font-bold text-[#111827] dark:text-[#F1F5F9]">
                本地网卡与 67/69 端口体检
              </h2>
            </div>
            <button
              type="button"
              onClick={onRefresh}
              className="text-[12px] text-[#E8832A] hover:underline cursor-pointer"
            >
              刷新体检
            </button>
          </div>

          {/* UDP 67 / 69 Port Cards */}
          <div className="grid grid-cols-2 gap-2.5">
            {services.ports.map((p) => (
              <div
                key={p.port}
                className="p-3 rounded-lg bg-[#F8FAFC] dark:bg-[#0F141B] border border-[#E2E8F0] dark:border-[#263140]"
              >
                <div className="flex items-center justify-between">
                  <span className="text-[12px] font-bold font-mono text-[#111827] dark:text-[#F1F5F9]">
                    {p.protocol} {p.port} · {p.service}
                  </span>
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10.5px] font-semibold ${
                      p.status === 'running'
                        ? 'bg-[#ECFDF5] dark:bg-[#0F2E22] text-[#15803D] dark:text-[#4ADE80]'
                        : p.status === 'free'
                          ? 'bg-[#EFF6FF] dark:bg-[#13263E] text-[#1D4ED8] dark:text-[#93C5FD]'
                          : 'bg-[#FEF2F2] dark:bg-[#331618] text-[#DC2626] dark:text-[#FCA5A5]'
                    }`}
                  >
                    {p.status === 'running'
                      ? '服务监听'
                      : p.status === 'free'
                        ? '可用'
                        : p.status === 'privileged'
                          ? '需权限/代理'
                          : '端口占用'}
                  </span>
                </div>
                <div className="text-[11px] text-[#6B7280] dark:text-[#94A3B8] mt-1 truncate">
                  {p.detail}
                </div>
              </div>
            ))}
          </div>

          {/* NIC Table */}
          <div className="border border-[#E5E7EB] dark:border-[#263140] rounded-lg overflow-hidden">
            <table className="w-full text-[12px]">
              <thead className="bg-[#F8FAFC] dark:bg-[#0F141B] text-[#6B7280] dark:text-[#94A3B8]">
                <tr>
                  <th className="text-left px-3 py-2 font-medium">网卡</th>
                  <th className="text-left px-3 py-2 font-medium">IPv4 地址</th>
                  <th className="text-left px-3 py-2 font-medium">MAC</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F5F9] dark:divide-[#1E293B] font-mono">
                {services.nics.slice(0, 4).map((nic) => (
                  <tr key={`${nic.name}-${nic.ip}`}>
                    <td className="px-3 py-2 text-[#111827] dark:text-[#E2E8F0]">{nic.name}</td>
                    <td className="px-3 py-2 text-[#E8832A] font-medium">{nic.ip}</td>
                    <td className="px-3 py-2 text-[#6B7280] dark:text-[#94A3B8]">{nic.mac || '--'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* ECharts Dispatch Distribution */}
          <div className="pt-1">
            <div className="text-[12px] font-semibold text-[#6B7280] dark:text-[#94A3B8] mb-1">
              设备开局状态分布
            </div>
            <EChartsBox option={chartOption} theme={theme} height={150} />
          </div>
        </section>

        <section className="xl:col-span-7 bg-white dark:bg-[#161D26] border border-[#E5E7EB] dark:border-[#263140] rounded-xl p-4 flex flex-col">
          <div className="flex items-center justify-between pb-3 border-b border-[#E5E7EB] dark:border-[#263140]">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-[#E8832A]" />
              <h2 className="text-[14px] font-bold text-[#111827] dark:text-[#F1F5F9]">
                最近传输事件流
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('history')}
              className="text-[12px] text-[#E8832A] hover:underline cursor-pointer"
            >
              查看完整连接记录
            </button>
          </div>

          <div className="flex-1 overflow-x-auto mt-2">
            <table className="w-full text-[12.5px]">
              <thead className="bg-[#F8FAFC] dark:bg-[#0F141B] text-[#6B7280] dark:text-[#94A3B8]">
                <tr>
                  <th className="text-left px-3 py-2 font-medium">时间</th>
                  <th className="text-left px-3 py-2 font-medium">客户端 IP</th>
                  <th className="text-left px-3 py-2 font-medium">请求文件</th>
                  <th className="text-left px-3 py-2 font-medium">进度 / 速率</th>
                  <th className="text-left px-3 py-2 font-medium">状态</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F5F9] dark:divide-[#1E293B]">
                {recentTransfers.length === 0 ? (
                  <tr>
                    <td
                      colSpan={5}
                      className="px-3 py-10 text-center text-[#94A3B8] text-[13px]"
                    >
                      暂无 TFTP/HTTP 文件拉取记录，可在 TFTP 页面执行「模拟拉取」测试。
                    </td>
                  </tr>
                ) : (
                  recentTransfers.map((tr) => {
                    const isOk = tr.status.includes('完成');
                    return (
                      <tr key={tr.id} className="hover:bg-[#F8FAFC] dark:hover:bg-[#1E293B]">
                        <td className="px-3 py-2 font-mono text-[#6B7280] dark:text-[#94A3B8] whitespace-nowrap">
                          {tr.timestamp.slice(11)}
                        </td>
                        <td className="px-3 py-2 font-mono text-[#111827] dark:text-[#E2E8F0]">
                          {tr.client}
                        </td>
                        <td className="px-3 py-2 font-mono text-[#111827] dark:text-[#E2E8F0] truncate max-w-[200px]">
                          {tr.filename}
                        </td>
                        <td className="px-3 py-2 font-mono text-[#6B7280] dark:text-[#94A3B8] whitespace-nowrap">
                          {tr.progress} · {tr.speed}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          <span
                            className={`inline-flex px-2 py-0.5 rounded text-[11px] font-medium ${
                              isOk
                                ? 'bg-[#ECFDF5] dark:bg-[#0F2E22] text-[#15803D] dark:text-[#4ADE80]'
                                : 'bg-[#FEF2F2] dark:bg-[#331618] text-[#DC2626] dark:text-[#FCA5A5]'
                            }`}
                          >
                            {tr.status}
                          </span>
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
    </div>
  );
};
