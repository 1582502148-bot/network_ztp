import React, { useCallback, useEffect, useState } from 'react';
import { Copy } from 'lucide-react';
import { Sidebar, NAV_TITLES } from './components/Sidebar.tsx';
import { TopBar } from './components/TopBar.tsx';
import { DashboardPage } from './pages/DashboardPage.tsx';
import { TftpPage } from './pages/TftpPage.tsx';
import { DhcpPage } from './pages/DhcpPage.tsx';
import { MonitorPage } from './pages/MonitorPage.tsx';
import { ModelsPage } from './pages/ModelsPage.tsx';
import { DevicesPage } from './pages/DevicesPage.tsx';
import { ScriptPage } from './pages/ScriptPage.tsx';
import { RecallPage } from './pages/RecallPage.tsx';
import { NetconfPage } from './pages/NetconfPage.tsx';
import { HistoryPage } from './pages/HistoryPage.tsx';
import { apiJson } from './api.ts';
import { CHANGELOG } from './changelog.ts';
import type {
  AppState,
  DhcpLeaseEntry,
  NavKey,
  SystemLogEntry,
  TransferRecord,
} from './types.ts';

export function App() {
  const [activeNav, setActiveNav] = useState<NavKey>('dashboard');
  const [state, setState] = useState<AppState | null>(null);
  const [error, setError] = useState<string>('');
  const [wsConnected, setWsConnected] = useState(false);
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    if (typeof window === 'undefined') return 'light';
    const saved = window.localStorage.getItem('ztp_theme');
    return saved === 'light' || saved === 'dark' ? saved : 'light';
  });
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.localStorage.getItem('ztp_sidebar_collapsed') === '1';
  });
  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' | 'info' } | null>(null);
  const [workDirModalOpen, setWorkDirModalOpen] = useState(false);
  const [changelogOpen, setChangelogOpen] = useState(false);
  const [updateModal, setUpdateModal] = useState<{
    open: boolean;
    loading: boolean;
    current: string;
    latest: string | null;
    message?: string;
    url?: string;
  }>({ open: false, loading: false, current: '1.0.5', latest: null });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    window.localStorage.setItem('ztp_theme', theme);
  }, [theme]);

  useEffect(() => {
    window.localStorage.setItem('ztp_sidebar_collapsed', sidebarCollapsed ? '1' : '0');
  }, [sidebarCollapsed]);

  const notify = useCallback((msg: string, type: 'success' | 'error' | 'info' = 'info') => {
    setToast({ msg, type });
    setTimeout(() => {
      setToast((prev) => (prev?.msg === msg ? null : prev));
    }, 3200);
  }, []);

  const refreshState = useCallback(async () => {
    try {
      const next = await apiJson<AppState>('/api/state');
      setState(next);
      setError('');
    } catch (err) {
      setError(String(err));
    }
  }, []);

  useEffect(() => {
    refreshState();
  }, [refreshState]);

  // WebSocket live bus with auto-reconnect
  useEffect(() => {
    let ws: WebSocket | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let closed = false;

    const connect = () => {
      if (closed) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      ws = new WebSocket(`${proto}//${window.location.host}/ws`);
      ws.onopen = () => setWsConnected(true);
      ws.onclose = () => {
        setWsConnected(false);
        if (!closed) {
          timer = setTimeout(connect, 2500);
        }
      };
      ws.onerror = () => {
        ws?.close();
      };
      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data) as { type: string; payload: unknown };
          if (msg.type === 'state:sync') {
            setState(msg.payload as AppState);
          } else if (msg.type === 'log:append') {
            const entry = msg.payload as SystemLogEntry;
            setState((prev) =>
              prev ? { ...prev, logs: [entry, ...prev.logs].slice(0, 500) } : prev
            );
          } else if (msg.type === 'dhcp:packet') {
            const pkt = msg.payload as DhcpLeaseEntry;
            setState((prev) =>
              prev
                ? {
                    ...prev,
                    dhcpLeases: [pkt, ...prev.dhcpLeases.filter((x) => x.id !== pkt.id)].slice(0, 100),
                  }
                : prev
            );
          } else if (msg.type === 'transfer:event') {
            const tr = msg.payload as TransferRecord;
            setState((prev) => {
              if (!prev) return prev;
              const nextTransfers = [tr, ...prev.transfers.filter((x) => x.id !== tr.id)].slice(0, 1000);
              return {
                ...prev,
                transfers: nextTransfers,
                recentTransfers: nextTransfers.slice(0, 8),
              };
            });
          }
        } catch {
          // ignore malformed ws frame
        }
      };
    };

    connect();
    return () => {
      closed = true;
      if (timer) clearTimeout(timer);
      ws?.close();
    };
  }, []);

  const handleToggleTftp = async () => {
    try {
      const next = await apiJson<AppState>('/api/services/tftp/toggle', { method: 'POST', body: '{}' });
      setState(next);
      notify(next.services.tftpRunning ? 'TFTP 文件服务已启动' : 'TFTP 文件服务已停止', 'success');
    } catch (e) {
      notify(String(e), 'error');
    }
  };

  const handleToggleDhcp = async () => {
    try {
      const next = await apiJson<AppState>('/api/services/dhcp/toggle', { method: 'POST', body: '{}' });
      setState(next);
      notify(next.services.dhcpRunning ? 'DHCP 服务已启动' : 'DHCP 服务已停止', 'success');
    } catch (e) {
      notify(String(e), 'error');
    }
  };

  const handleSyncNicIp = async (ip: string) => {
    try {
      const next = await apiJson<AppState>('/api/services/sync-nic-ip', {
        method: 'POST',
        body: JSON.stringify({ ip }),
      });
      setState(next);
      notify(`已将本机网卡 IP 同步为 ${ip}`, 'success');
    } catch (e) {
      notify(String(e), 'error');
    }
  };

  const handleImportConfig = async (file: File) => {
    try {
      const txt = await file.text();
      const parsed = JSON.parse(txt);
      const next = await apiJson<AppState>('/api/config/import', {
        method: 'POST',
        body: JSON.stringify(parsed),
      });
      setState(next);
      notify(`已导入配置文件 ${file.name}`, 'success');
    } catch (e) {
      notify(`导入配置失败: ${String(e)}`, 'error');
    }
  };

  const handleExportConfig = () => {
    if (!state) return;
    const blob = new Blob([JSON.stringify(state.config, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'ztp_config.json';
    a.click();
    URL.revokeObjectURL(url);
    notify('已导出 ztp_config.json', 'success');
  };

  const handleCheckUpdate = async () => {
    setUpdateModal({
      open: true,
      loading: true,
      current: state?.appVersion || '1.0.5',
      latest: null,
    });
    try {
      const res = await apiJson<{
        current: string;
        latest: string | null;
        message?: string;
        url?: string;
      }>('/api/version/check');
      setUpdateModal({
        open: true,
        loading: false,
        current: res.current,
        latest: res.latest,
        message: res.message,
        url: res.url,
      });
    } catch {
      setUpdateModal((p) => ({
        ...p,
        loading: false,
        message: '检查更新失败，请稍后重试',
      }));
    }
  };

  if (!state) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F4F6F9] dark:bg-[#0B0F14] text-[#6B7280] dark:text-[#94A3B8] text-[14px]">
        {error ? `加载失败: ${error}` : '正在加载 ZTP 一体化开局工具...'}
      </div>
    );
  }

  return (
    <div className="min-h-screen flex bg-[#F4F6F9] dark:bg-[#0B0F14] text-[#111827] dark:text-[#E5E7EB]">
      <Sidebar
        activeNav={activeNav}
        onSelect={setActiveNav}
        appVersion={state.appVersion}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
        onCheckUpdate={handleCheckUpdate}
        onShowChangelog={() => setChangelogOpen(true)}
      />

      <div className="flex-1 min-w-0 flex flex-col h-screen overflow-hidden">
        <TopBar
          title={NAV_TITLES[activeNav]}
          state={state}
          wsConnected={wsConnected}
          theme={theme}
          onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
          onToggleTftp={handleToggleTftp}
          onToggleDhcp={handleToggleDhcp}
          onSyncNicIp={handleSyncNicIp}
          onImportConfig={handleImportConfig}
          onExportConfig={handleExportConfig}
          onOpenWorkDir={() => setWorkDirModalOpen(true)}
          onCheckUpdate={handleCheckUpdate}
          onNavigate={setActiveNav}
        />

        <main className="flex-1 min-h-0 p-5 overflow-y-auto">
          {activeNav === 'dashboard' && (
            <DashboardPage
              state={state}
              theme={theme}
              onStateChange={setState}
              onRefresh={refreshState}
              onNavigate={setActiveNav}
              notify={notify}
            />
          )}
          {activeNav === 'tftp' && (
            <TftpPage
              state={state}
              theme={theme}
              onStateChange={setState}
              onNavigate={setActiveNav}
              notify={notify}
            />
          )}
          {activeNav === 'services' && (
            <DhcpPage state={state} onStateChange={setState} notify={notify} />
          )}
          {activeNav === 'monitor' && (
            <MonitorPage
              state={state}
              onStateChange={setState}
              onRefresh={refreshState}
              onNavigate={setActiveNav}
              notify={notify}
            />
          )}
          {activeNav === 'model' && (
            <ModelsPage state={state} onStateChange={setState} notify={notify} />
          )}
          {activeNav === 'device' && (
            <DevicesPage
              state={state}
              theme={theme}
              onStateChange={setState}
              notify={notify}
            />
          )}
          {activeNav === 'script' && (
            <ScriptPage
              state={state}
              theme={theme}
              onStateChange={setState}
              notify={notify}
            />
          )}
          {activeNav === 'recall' && (
            <RecallPage
              state={state}
              theme={theme}
              onStateChange={setState}
              notify={notify}
            />
          )}
          {activeNav === 'netconf' && (
            <NetconfPage state={state} theme={theme} notify={notify} />
          )}
          {activeNav === 'history' && (
            <HistoryPage state={state} onStateChange={setState} notify={notify} />
          )}
        </main>
      </div>

      {/* Toast */}
      {toast && (
        <div
          className={`fixed bottom-5 right-5 px-4 py-2.5 rounded-xl shadow-xl text-[13px] font-medium z-50 border ${
            toast.type === 'error'
              ? 'bg-[#FEF2F2] dark:bg-[#331618] text-[#DC2626] dark:text-[#FCA5A5] border-[#FECACA] dark:border-[#7F1D1D]'
              : toast.type === 'success'
                ? 'bg-[#ECFDF5] dark:bg-[#0F2E22] text-[#15803D] dark:text-[#4ADE80] border-[#BBF7D0] dark:border-[#166534]'
                : 'bg-white dark:bg-[#1E293B] text-[#111827] dark:text-[#F1F5F9] border-[#E5E7EB] dark:border-[#334155]'
          }`}
        >
          {toast.msg}
        </div>
      )}

      {/* WorkDir Info Modal */}
      {workDirModalOpen && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50">
          <div className="bg-white dark:bg-[#161D26] border border-[#E5E7EB] dark:border-[#263140] rounded-xl w-full max-w-lg p-5 space-y-4 shadow-2xl">
            <h3 className="text-[15px] font-bold text-[#111827] dark:text-[#F1F5F9]">
              工作目录与文件结构
            </h3>
            <div className="space-y-2 text-[12.5px]">
              <div className="p-3 rounded-lg bg-[#F8FAFC] dark:bg-[#0F141B] border border-[#E2E8F0] dark:border-[#263140] flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[#6B7280] dark:text-[#94A3B8] text-[11px]">根目录</div>
                  <div className="font-mono text-[#111827] dark:text-[#E5E7EB] truncate">
                    {state.paths.workDir}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(state.paths.workDir);
                    notify('已复制工作目录路径', 'success');
                  }}
                  className="p-1.5 rounded hover:bg-[#E2E8F0] dark:hover:bg-[#1E293B] cursor-pointer"
                  title="复制路径"
                >
                  <Copy className="w-4 h-4 text-[#6B7280] dark:text-[#94A3B8]" />
                </button>
              </div>
              <div className="grid grid-cols-3 gap-2 font-mono text-[12px]">
                <div className="p-2.5 rounded-lg bg-[#F8FAFC] dark:bg-[#0F141B] border border-[#E2E8F0] dark:border-[#263140]">
                  <div className="text-[#6B7280] dark:text-[#94A3B8]">scripts/</div>
                  <div className="font-bold mt-0.5">{state.files.scripts.length} 文件</div>
                </div>
                <div className="p-2.5 rounded-lg bg-[#F8FAFC] dark:bg-[#0F141B] border border-[#E2E8F0] dark:border-[#263140]">
                  <div className="text-[#6B7280] dark:text-[#94A3B8]">configuration/</div>
                  <div className="font-bold mt-0.5">{state.files.configuration.length} 文件</div>
                </div>
                <div className="p-2.5 rounded-lg bg-[#F8FAFC] dark:bg-[#0F141B] border border-[#E2E8F0] dark:border-[#263140]">
                  <div className="text-[#6B7280] dark:text-[#94A3B8]">version/</div>
                  <div className="font-bold mt-0.5">{state.files.version.length} 文件</div>
                </div>
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setWorkDirModalOpen(false)}
                className="px-4 py-1.5 rounded-lg text-[13px] bg-[#E8832A] text-white hover:bg-[#C2410C] cursor-pointer"
              >
                关闭
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Version / Update Modal */}
      {updateModal.open && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50">
          <div className="bg-white dark:bg-[#161D26] border border-[#E5E7EB] dark:border-[#263140] rounded-xl w-full max-w-md p-5 space-y-3 shadow-2xl">
            <h3 className="text-[15px] font-bold text-[#111827] dark:text-[#F1F5F9]">
              版本与更新检查
            </h3>
            <div className="text-[13px] text-[#374151] dark:text-[#CBD5E1] space-y-1.5">
              <div>当前版本：v{updateModal.current}</div>
              {updateModal.loading ? (
                <div className="text-[#6B7280] dark:text-[#94A3B8]">
                  正在查询 GitHub Releases ({state.appRepo})...
                </div>
              ) : updateModal.latest ? (
                <div>
                  最新 Release：v{updateModal.latest}{' '}
                  {updateModal.url && (
                    <a
                      href={updateModal.url}
                      target="_blank"
                      rel="noreferrer"
                      className="text-[#E8832A] hover:underline ml-2"
                    >
                      查看发布页
                    </a>
                  )}
                </div>
              ) : (
                <div className="text-[#6B7280] dark:text-[#94A3B8]">{updateModal.message}</div>
              )}
            </div>
            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setUpdateModal((p) => ({ ...p, open: false }))}
                className="px-4 py-1.5 rounded-lg text-[13px] bg-[#E8832A] text-white hover:bg-[#C2410C] cursor-pointer"
              >
                关闭
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Changelog Modal */}
      {changelogOpen && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50">
          <div className="bg-white dark:bg-[#161D26] border border-[#E5E7EB] dark:border-[#263140] rounded-xl w-full max-w-2xl max-h-[82vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-5 py-3.5 border-b border-[#E5E7EB] dark:border-[#263140]">
              <h3 className="text-[15px] font-bold text-[#111827] dark:text-[#F1F5F9]">
                版本迭代
              </h3>
              <p className="text-[12px] text-[#6B7280] dark:text-[#94A3B8] mt-0.5">
                当前运行版本 v{state.appVersion}，以下为历次版本更新内容
              </p>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3">
              {CHANGELOG.map((entry) => {
                const isCurrent = entry.version === state.appVersion;
                return (
                  <div
                    key={entry.version}
                    className={`rounded-xl border p-3.5 ${
                      isCurrent
                        ? 'border-[#E8832A] bg-[#FFF7ED] dark:bg-[#2F1E10]'
                        : 'border-[#E5E7EB] dark:border-[#263140] bg-[#F8FAFC] dark:bg-[#0F141B]'
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-[14px] font-bold text-[#111827] dark:text-[#F1F5F9]">
                        v{entry.version}
                      </span>
                      <span className="text-[11.5px] text-[#6B7280] dark:text-[#94A3B8] font-mono">
                        {entry.date}
                      </span>
                      {isCurrent && (
                        <span className="px-1.5 py-0.5 rounded bg-[#E8832A] text-white text-[10.5px] font-semibold">
                          当前版本
                        </span>
                      )}
                    </div>
                    <div className="mt-1 text-[13px] font-semibold text-[#111827] dark:text-[#E5E7EB]">
                      {entry.title}
                    </div>
                    <ul className="mt-1.5 space-y-1 text-[12.5px] text-[#374151] dark:text-[#CBD5E1]">
                      {entry.items.map((item) => (
                        <li key={item} className="flex gap-1.5">
                          <span className="text-[#E8832A] shrink-0">·</span>
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>
            <div className="px-5 py-3 border-t border-[#E5E7EB] dark:border-[#263140] flex justify-end">
              <button
                type="button"
                onClick={() => setChangelogOpen(false)}
                className="px-4 py-1.5 rounded-lg text-[13px] bg-[#E8832A] text-white hover:bg-[#C2410C] cursor-pointer"
              >
                关闭
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
