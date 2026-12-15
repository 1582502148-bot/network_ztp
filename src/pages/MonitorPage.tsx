import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  Pause,
  Play,
  Download,
  Trash2,
  Maximize2,
  X,
  RefreshCw,
  Send,
} from 'lucide-react';
import { apiJson } from '../api.ts';
import { SplitPane } from '../components/SplitPane.tsx';
import type { AppState, DispatchBoardRow, NavKey } from '../types.ts';

interface MonitorPageProps {
  state: AppState;
  onStateChange: (next: AppState) => void;
  onRefresh: () => Promise<void>;
  onNavigate: (nav: NavKey) => void;
  notify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

type StatusFilter = 'ALL' | DispatchBoardRow['status'];
type LogLevelFilter = 'ALL' | 'info' | 'warn' | 'error' | 'success';

export const MonitorPage: React.FC<MonitorPageProps> = ({
  state,
  onStateChange,
  onRefresh,
  notify,
}) => {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [levelFilter, setLevelFilter] = useState<LogLevelFilter>('ALL');
  const [keyword, setKeyword] = useState('');
  const [paused, setPaused] = useState(false);
  const [popoutOpen, setPopoutOpen] = useState(false);
  const [busyDevice, setBusyDevice] = useState<string | null>(null);
  const logBoxRef = useRef<HTMLDivElement | null>(null);

  const counts = useMemo(() => {
    const map = {
      ALL: state.dispatchBoard.length,
      已下发: 0,
      升级中: 0,
      已拉取: 0,
      失败: 0,
      待开局: 0,
    };
    for (const row of state.dispatchBoard) {
      map[row.status] += 1;
    }
    return map;
  }, [state.dispatchBoard]);

  const filteredRows = useMemo(() => {
    if (statusFilter === 'ALL') return state.dispatchBoard;
    return state.dispatchBoard.filter((r) => r.status === statusFilter);
  }, [state.dispatchBoard, statusFilter]);

  const filteredLogs = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    return state.logs.filter((l) => {
      if (levelFilter !== 'ALL' && l.level !== levelFilter) return false;
      if (kw && !l.message.toLowerCase().includes(kw) && !l.timestamp.includes(kw)) return false;
      return true;
    });
  }, [state.logs, levelFilter, keyword]);

  useEffect(() => {
    if (!paused && logBoxRef.current) {
      logBoxRef.current.scrollTop = 0;
    }
  }, [filteredLogs.length, paused]);

  const simulatePull = async (deviceName: string) => {
    setBusyDevice(deviceName);
    try {
      const next = await apiJson<AppState>('/api/tftp/simulate-pull', {
        method: 'POST',
        body: JSON.stringify({ deviceName }),
      });
      onStateChange(next);
      notify(`设备 ${deviceName} 模拟拉取完成`, 'success');
    } catch (e) {
      notify(String(e), 'error');
    } finally {
      setBusyDevice(null);
    }
  };

  const clearLogs = async () => {
    try {
      const next = await apiJson<AppState>('/api/logs', { method: 'DELETE' });
      onStateChange(next);
      notify('已清空系统日志', 'info');
    } catch (e) {
      notify(String(e), 'error');
    }
  };

  const exportLogs = () => {
    const text = filteredLogs
      .map((l) => `[${l.timestamp}] [${l.level.toUpperCase()}] ${l.message}`)
      .join('\n');
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ztp-logs-${new Date().toISOString().slice(0, 10)}.log`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const filterChips: Array<{ key: StatusFilter; label: string; color: string }> = [
    { key: 'ALL', label: '全部', color: 'border-[#CBD5E1] dark:border-[#334155]' },
    { key: '已下发', label: '已下发', color: 'border-[#BBF7D0] dark:border-[#166534] text-[#15803D] dark:text-[#4ADE80]' },
    { key: '升级中', label: '升级中', color: 'border-[#BFDBFE] dark:border-[#1E3A8A] text-[#1D4ED8] dark:text-[#93C5FD]' },
    { key: '已拉取', label: '已拉取', color: 'border-[#FED7AA] dark:border-[#7C2D12] text-[#C2410C] dark:text-[#FDBA74]' },
    { key: '失败', label: '失败', color: 'border-[#FECACA] dark:border-[#7F1D1D] text-[#DC2626] dark:text-[#FCA5A5]' },
    { key: '待开局', label: '待开局', color: 'border-[#CBD5E1] dark:border-[#334155] text-[#475569] dark:text-[#94A3B8]' },
  ];

  const renderLogPanel = (isPopout: boolean) => (
    <div className="bg-white dark:bg-[#161D26] border border-[#E5E7EB] dark:border-[#263140] rounded-xl flex flex-col h-full min-h-0 overflow-hidden">
      <div className="px-3.5 py-2.5 border-b border-[#E5E7EB] dark:border-[#263140] flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[13.5px] font-bold text-[#111827] dark:text-[#F1F5F9]">
            系统实时日志
          </span>
          <div className="flex items-center gap-1 text-[11.5px]">
            {(['ALL', 'info', 'warn', 'error', 'success'] as const).map((lvl) => (
              <button
                key={lvl}
                type="button"
                onClick={() => setLevelFilter(lvl)}
                className={`px-2 py-0.5 rounded font-mono uppercase cursor-pointer ${
                  levelFilter === lvl
                    ? 'bg-[#E8832A] text-white font-semibold'
                    : 'bg-[#F3F4F6] dark:bg-[#0F141B] text-[#6B7280] dark:text-[#94A3B8]'
                }`}
              >
                {lvl === 'ALL' ? '全部' : lvl}
              </button>
            ))}
          </div>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#94A3B8] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="关键词过滤..."
              className="pl-7 pr-2.5 py-1 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B] text-[12px] w-44"
            />
          </div>
        </div>

        <div className="flex items-center gap-1.5 text-[12px]">
          <button
            type="button"
            onClick={() => setPaused((p) => !p)}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border cursor-pointer ${
              paused
                ? 'border-[#FED7AA] dark:border-[#7C2D12] text-[#C2410C] dark:text-[#FDBA74] bg-[#FFF7ED] dark:bg-[#2F1E10]'
                : 'border-[#D1D5DB] dark:border-[#334155] text-[#374151] dark:text-[#CBD5E1]'
            }`}
          >
            {paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
            <span>{paused ? '恢复滚屏' : '暂停滚屏'}</span>
          </button>
          <button
            type="button"
            onClick={exportLogs}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#D1D5DB] dark:border-[#334155] text-[#374151] dark:text-[#CBD5E1] hover:bg-[#F3F4F6] dark:hover:bg-[#1E293B] cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>导出</span>
          </button>
          <button
            type="button"
            onClick={clearLogs}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#D1D5DB] dark:border-[#334155] text-[#DC2626] dark:text-[#FCA5A5] hover:bg-[#FEF2F2] dark:hover:bg-[#331618] cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>清空</span>
          </button>
          {!isPopout ? (
            <button
              type="button"
              onClick={() => setPopoutOpen(true)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#1E293B] text-white hover:bg-[#334155] cursor-pointer"
            >
              <Maximize2 className="w-3.5 h-3.5" />
              <span>独立窗口</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setPopoutOpen(false)}
              className="p-1 rounded-lg hover:bg-[#F3F4F6] dark:hover:bg-[#1E293B] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      <div
        ref={!isPopout ? logBoxRef : undefined}
        className="flex-1 min-h-0 overflow-y-auto bg-[#0F141B] text-[#E2E8F0] font-mono text-[12px] leading-[1.6] p-3 space-y-1"
      >
        {filteredLogs.length === 0 ? (
          <div className="text-[#64748B] py-6 text-center">暂无匹配的日志条目</div>
        ) : (
          filteredLogs.map((log) => (
            <div key={log.id} className="flex items-start gap-2.5 break-all">
              <span className="text-[#64748B] shrink-0">{log.timestamp}</span>
              <span
                className={`shrink-0 uppercase text-[10.5px] px-1.5 py-0.2 rounded font-semibold ${
                  log.level === 'error'
                    ? 'bg-[#331618] text-[#FCA5A5]'
                    : log.level === 'warn'
                      ? 'bg-[#2F1E10] text-[#FDBA74]'
                      : log.level === 'success'
                        ? 'bg-[#0F2E22] text-[#4ADE80]'
                        : 'bg-[#13263E] text-[#93C5FD]'
                }`}
              >
                {log.level}
              </span>
              <span className="text-[#E2E8F0]">{log.message}</span>
            </div>
          ))
        )}
      </div>
    </div>
  );

  return (
    <div className="h-[calc(100vh-110px)] flex flex-col gap-3 min-h-[540px]">
      {/* Clickable Status Filter Tags */}
      <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex flex-wrap items-center gap-1.5">
          {filterChips.map((chip) => {
            const active = statusFilter === chip.key;
            return (
              <button
                key={chip.key}
                type="button"
                onClick={() => setStatusFilter(chip.key)}
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-[12.5px] font-medium border transition-colors cursor-pointer tabular-nums ${
                  active
                    ? 'bg-[#E8832A] text-white border-[#E8832A]'
                    : `bg-white dark:bg-[#161D26] ${chip.color} hover:bg-[#F8FAFC] dark:hover:bg-[#1E293B]`
                }`}
              >
                <span>{chip.label}</span>
                <span className="font-mono font-bold">{counts[chip.key]}</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={onRefresh}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#161D26] hover:bg-[#F3F4F6] dark:hover:bg-[#1E293B] cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>刷新监控</span>
        </button>
      </div>

      {/* Draggable Vertical SplitPane */}
      <div className="flex-1 min-h-0">
        <SplitPane
          direction="vertical"
          initialRatio={0.52}
          minRatio={0.25}
          maxRatio={0.78}
          first={
            <div className="bg-white dark:bg-[#161D26] border border-[#E5E7EB] dark:border-[#263140] rounded-xl flex flex-col h-full min-h-0 overflow-hidden">
              <div className="px-4 py-2.5 border-b border-[#E5E7EB] dark:border-[#263140] flex items-center justify-between shrink-0">
                <h2 className="text-[14px] font-bold text-[#111827] dark:text-[#F1F5F9]">
                  设备下发状态与进度
                </h2>
                <span className="text-[12px] text-[#6B7280] dark:text-[#94A3B8] tabular-nums">
                  显示 {filteredRows.length} 台
                </span>
              </div>
              <div className="flex-1 min-h-0 overflow-auto">
                <table className="w-full text-[12.5px]">
                  <thead className="bg-[#F8FAFC] dark:bg-[#0F141B] text-[#6B7280] dark:text-[#94A3B8] sticky top-0 z-10">
                    <tr>
                      <th className="text-left px-3 py-2 font-medium">设备名</th>
                      <th className="text-left px-3 py-2 font-medium">序列号 (SN)</th>
                      <th className="text-left px-3 py-2 font-medium">管理 IP</th>
                      <th className="text-left px-3 py-2 font-medium">配置文件</th>
                      <th className="text-left px-3 py-2 font-medium w-44">下发进度</th>
                      <th className="text-left px-3 py-2 font-medium">状态</th>
                      <th className="text-left px-3 py-2 font-medium">最后活动</th>
                      <th className="text-right px-3 py-2 font-medium">操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9] dark:divide-[#1E293B]">
                    {filteredRows.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="px-3 py-10 text-center text-[#94A3B8]">
                          暂无匹配的设备状态记录
                        </td>
                      </tr>
                    ) : (
                      filteredRows.map((row) => (
                        <tr key={row.device_name} className="hover:bg-[#F8FAFC] dark:hover:bg-[#1E293B]">
                          <td className="px-3 py-2 font-semibold">{row.device_name}</td>
                          <td className="px-3 py-2 font-mono text-[#475569] dark:text-[#94A3B8]">
                            {row.sn}
                          </td>
                          <td className="px-3 py-2 font-mono">{row.mgmt_ip}</td>
                          <td className="px-3 py-2 font-mono">
                            <span>{row.config_file}</span>
                            {row.missingConfig && (
                              <span className="ml-1.5 px-1.5 py-0.5 rounded bg-[#FEF2F2] dark:bg-[#331618] text-[#DC2626] dark:text-[#FCA5A5] text-[10.5px]">
                                缺失配置
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2">
                            <div className="flex items-center gap-2">
                              <div className="flex-1 h-2 rounded-full bg-[#E2E8F0] dark:bg-[#0F141B] overflow-hidden">
                                <div
                                  style={{ width: `${row.progressPct}%` }}
                                  className={`h-full transition-all ${
                                    row.status === '失败'
                                      ? 'bg-[#EF4444]'
                                      : row.status === '已下发'
                                        ? 'bg-[#10B981]'
                                        : 'bg-[#E8832A]'
                                  }`}
                                />
                              </div>
                              <span className="font-mono text-[11px] tabular-nums w-9 text-right">
                                {row.progressPct}%
                              </span>
                            </div>
                          </td>
                          <td className="px-3 py-2">
                            <span
                              className={`inline-flex px-2 py-0.5 rounded text-[11px] font-medium ${
                                row.status === '已下发'
                                  ? 'bg-[#ECFDF5] dark:bg-[#0F2E22] text-[#15803D] dark:text-[#4ADE80]'
                                  : row.status === '失败'
                                    ? 'bg-[#FEF2F2] dark:bg-[#331618] text-[#DC2626] dark:text-[#FCA5A5]'
                                    : row.status === '已拉取' || row.status === '升级中'
                                      ? 'bg-[#EFF6FF] dark:bg-[#13263E] text-[#1D4ED8] dark:text-[#93C5FD]'
                                      : 'bg-[#F3F4F6] dark:bg-[#1E293B] text-[#475569] dark:text-[#94A3B8]'
                              }`}
                            >
                              {row.status}
                            </span>
                          </td>
                          <td className="px-3 py-2 font-mono text-[#6B7280] dark:text-[#94A3B8]">
                            {row.last_time}
                          </td>
                          <td className="px-3 py-2 text-right">
                            <button
                              type="button"
                              disabled={busyDevice === row.device_name}
                              onClick={() => simulatePull(row.device_name)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11.5px] text-[#E8832A] hover:bg-[#FFF7ED] dark:hover:bg-[#2F1E10] cursor-pointer"
                            >
                              <Send className="w-3 h-3" />
                              <span>{busyDevice === row.device_name ? '拉取中' : '模拟拉取'}</span>
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          }
          second={renderLogPanel(false)}
        />
      </div>

      {/* Popout Floating Log Window */}
      {popoutOpen && (
        <div className="fixed inset-0 z-50 bg-[#0B0F14] flex items-center justify-center p-4">
          <div className="w-full max-w-6xl h-[85vh] shadow-2xl rounded-xl overflow-hidden">
            {renderLogPanel(true)}
          </div>
        </div>
      )}
    </div>
  );
};
