import React, { useMemo, useState } from 'react';
import { Search, RotateCcw, Trash2, FileText, Copy, X } from 'lucide-react';
import { apiJson } from '../api.ts';
import type { AppState } from '../types.ts';

interface HistoryPageProps {
  state: AppState;
  onStateChange: (next: AppState) => void;
  notify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const HistoryPage: React.FC<HistoryPageProps> = ({
  state,
  onStateChange,
  notify,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'ok' | 'fail'>('all');
  const [typeFilter, setTypeFilter] = useState<'all' | 'script' | 'config' | 'version' | 'other'>('all');
  const [previewOpen, setPreviewOpen] = useState(false);

  const filtered = useMemo(() => {
    const kw = search.trim().toLowerCase();
    return state.transfers.filter((tr) => {
      const isOk = tr.status.includes('完成');
      if (statusFilter === 'ok' && !isOk) return false;
      if (statusFilter === 'fail' && isOk) return false;
      const ftype = tr.file_type || 'other';
      if (typeFilter !== 'all' && ftype !== typeFilter) return false;
      if (!kw) return true;
      return (
        tr.client.toLowerCase().includes(kw) ||
        tr.filename.toLowerCase().includes(kw) ||
        (tr.device_name || '').toLowerCase().includes(kw) ||
        (tr.sn || '').toLowerCase().includes(kw)
      );
    });
  }, [state.transfers, search, statusFilter, typeFilter]);

  const resetFilters = () => {
    setSearch('');
    setStatusFilter('all');
    setTypeFilter('all');
  };

  const clearHistory = async () => {
    try {
      const next = await apiJson<AppState>('/api/transfers', { method: 'DELETE' });
      onStateChange(next);
      notify('已清空连接与传输历史记录', 'info');
    } catch (e) {
      notify(String(e), 'error');
    }
  };

  return (
    <div className="space-y-4">
      {/* Left-to-Right Standard Filter Bar */}
      <div className="bg-white dark:bg-[#161D26] border border-[#E5E7EB] dark:border-[#263140] rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-4 h-4 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索 IP / SN / 设备名 / 文件名..."
              className="pl-9 pr-3 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B] text-[13px] w-72"
            />
          </div>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
            className="px-2.5 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B] text-[12.5px]"
          >
            <option value="all">状态：全部</option>
            <option value="ok">传输完成</option>
            <option value="fail">传输失败</option>
          </select>

          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as typeof typeFilter)}
            className="px-2.5 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B] text-[12.5px]"
          >
            <option value="all">类型：全部</option>
            <option value="script">ZTP 脚本</option>
            <option value="config">配置文件</option>
            <option value="version">系统固件</option>
            <option value="other">其他</option>
          </select>

          <button
            type="button"
            onClick={resetFilters}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[12.5px] border border-[#D1D5DB] dark:border-[#334155] hover:bg-[#F3F4F6] dark:hover:bg-[#1E293B] cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>重置</span>
          </button>
        </div>

        <button
          type="button"
          onClick={clearHistory}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12.5px] border border-[#D1D5DB] dark:border-[#334155] text-[#DC2626] dark:text-[#FCA5A5] hover:bg-[#FEF2F2] dark:hover:bg-[#331618] cursor-pointer"
        >
          <Trash2 className="w-3.5 h-3.5" />
          <span>清空历史</span>
        </button>
      </div>

      {/* Transfers Table */}
      <div className="bg-white dark:bg-[#161D26] border border-[#E5E7EB] dark:border-[#263140] rounded-xl overflow-x-auto">
        <table className="w-full text-[12.5px]">
          <thead className="bg-[#F8FAFC] dark:bg-[#0F141B] text-[#6B7280] dark:text-[#94A3B8] border-b border-[#E5E7EB] dark:border-[#263140]">
            <tr>
              <th className="text-left px-3 py-2.5 font-medium">时间</th>
              <th className="text-left px-3 py-2.5 font-medium">客户端 IP</th>
              <th className="text-left px-3 py-2.5 font-medium">设备 / SN</th>
              <th className="text-left px-3 py-2.5 font-medium">请求文件</th>
              <th className="text-left px-3 py-2.5 font-medium">大小 / Blksize</th>
              <th className="text-left px-3 py-2.5 font-medium">速率</th>
              <th className="text-left px-3 py-2.5 font-medium">状态</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#F1F5F9] dark:divide-[#1E293B]">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-10 text-center text-[#94A3B8]">
                  暂无匹配的传输与连接记录
                </td>
              </tr>
            ) : (
              filtered.map((tr) => {
                const isOk = tr.status.includes('完成');
                return (
                  <tr key={tr.id} className="hover:bg-[#F8FAFC] dark:hover:bg-[#1E293B]">
                    <td className="px-3 py-2 font-mono text-[#6B7280] dark:text-[#94A3B8] whitespace-nowrap">
                      {tr.timestamp}
                    </td>
                    <td className="px-3 py-2 font-mono">{tr.client}</td>
                    <td className="px-3 py-2 font-mono">
                      {tr.device_name || '--'} {tr.sn ? `(${tr.sn})` : ''}
                    </td>
                    <td className="px-3 py-2 font-mono text-[#E8832A]">{tr.filename}</td>
                    <td className="px-3 py-2 font-mono text-[#6B7280] dark:text-[#94A3B8] tabular-nums">
                      {tr.total} B / {tr.blksize}
                    </td>
                    <td className="px-3 py-2 font-mono tabular-nums">{tr.speed}</td>
                    <td className="px-3 py-2">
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

      {/* Clickable Log Path Footer */}
      <div className="bg-white dark:bg-[#161D26] border border-[#E5E7EB] dark:border-[#263140] rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[12px]">
        <div className="flex items-center gap-2 min-w-0">
          <FileText className="w-4 h-4 text-[#E8832A] shrink-0" />
          <span className="text-[#6B7280] dark:text-[#94A3B8] shrink-0">持久化日志文件：</span>
          <button
            type="button"
            onClick={() => setPreviewOpen(true)}
            className="font-mono text-[#E8832A] hover:underline truncate cursor-pointer text-left"
          >
            {state.paths.transferLogPath}
          </button>
        </div>
        <button
          type="button"
          onClick={() => {
            navigator.clipboard?.writeText(state.paths.transferLogPath);
            notify('已复制日志文件路径', 'success');
          }}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[#D1D5DB] dark:border-[#334155] hover:bg-[#F3F4F6] dark:hover:bg-[#1E293B] cursor-pointer"
        >
          <Copy className="w-3.5 h-3.5" />
          <span>复制路径</span>
        </button>
      </div>

      {/* Log File JSONL Preview Modal */}
      {previewOpen && (
        <div className="fixed inset-0 bg-black/55 flex items-center justify-center p-4 z-50">
          <div className="bg-white dark:bg-[#161D26] border border-[#E5E7EB] dark:border-[#263140] rounded-xl w-full max-w-4xl max-h-[80vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-5 py-3 border-b border-[#E5E7EB] dark:border-[#263140] flex items-center justify-between">
              <span className="font-mono text-[13px] font-bold truncate">
                {state.paths.transferLogPath}
              </span>
              <button
                type="button"
                onClick={() => setPreviewOpen(false)}
                className="p-1 rounded hover:bg-[#F3F4F6] dark:hover:bg-[#1E293B] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <pre className="flex-1 overflow-auto p-4 bg-[#0F141B] text-[#E2E8F0] font-mono text-[12px] leading-relaxed">
              {state.transfers.length === 0
                ? '日志文件当前为空'
                : state.transfers.map((tr) => JSON.stringify(tr)).join('\n')}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
};
