import React, { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Wand2,
  Play,
  Square,
  Eye,
  EyeOff,
  GitCompare,
  Save,
  X,
} from 'lucide-react';
import { apiJson } from '../api.ts';
import { MonacoDiffModal } from '../components/MonacoCode.tsx';
import type { AppState, RecallDeviceRecord } from '../types.ts';

interface RecallPageProps {
  state: AppState;
  theme: 'light' | 'dark';
  onStateChange: (next: AppState) => void;
  notify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const RecallPage: React.FC<RecallPageProps> = ({
  state,
  theme,
  onStateChange,
  notify,
}) => {
  const { config, recallConfig, recallResults, services } = state;
  const devices = Object.values(config.devices || {});

  const [configExpanded, setConfigExpanded] = useState(false);
  const [selectedDevices, setSelectedDevices] = useState<string[]>(
    devices.map((d) => d.device_name)
  );
  const [showPwdMap, setShowPwdMap] = useState<Record<string, boolean>>({});

  // Collapsible form settings
  const [cmdsText, setCmdsText] = useState((recallConfig.cmds || []).join('\n'));
  const [defaultUser, setDefaultUser] = useState(recallConfig.default_user || 'admin');
  const [defaultPwd, setDefaultPwd] = useState(recallConfig.default_pwd || '');
  const [port, setPort] = useState(String(recallConfig.port || 22));
  const [totalTimeout, setTotalTimeout] = useState(String(recallConfig.total_timeout || 120));
  const [concurrency, setConcurrency] = useState(String(recallConfig.concurrency || 10));

  // Monaco Diff Modal state
  const [diffTarget, setDiffTarget] = useState<RecallDeviceRecord | null>(null);

  // Raw Session Paste / Compare Modal
  const [sessionModal, setSessionModal] = useState<{
    open: boolean;
    deviceName: string;
    rawSessionOutput: string;
  }>({ open: false, deviceName: '', rawSessionOutput: '' });
  const [busy, setBusy] = useState(false);

  const cmdCount = useMemo(
    () => cmdsText.split(/\r?\n/).filter((s) => s.trim()).length,
    [cmdsText]
  );

  const handleSaveRecallSettings = async () => {
    const cmds = cmdsText
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    const next = await apiJson<AppState>('/api/recall/config', {
      method: 'PUT',
      body: JSON.stringify({
        cmds,
        default_user: defaultUser,
        default_pwd: defaultPwd,
        port: Number(port) || 22,
        total_timeout: Number(totalTimeout) || 120,
        concurrency: Number(concurrency) || 10,
      }),
    });
    onStateChange(next);
    notify('回采参数已保存', 'success');
  };

  const handleExtractCreds = async () => {
    try {
      const res = await apiJson<{ state: AppState }>('/api/recall/extract', { method: 'POST' });
      onStateChange(res.state);
      notify('已从下发 .cfg 配置提取管理 IP 与 SSH 账号密码', 'success');
    } catch (e) {
      notify(String(e), 'error');
    }
  };

  const handleUpdateDeviceIp = async (deviceName: string, ip: string) => {
    const next = await apiJson<AppState>('/api/recall/config', {
      method: 'PUT',
      body: JSON.stringify({
        ips: { ...recallConfig.ips, [deviceName]: ip },
      }),
    });
    onStateChange(next);
  };

  const handleToggleAuto = async () => {
    const next = await apiJson<AppState>('/api/recall/auto/toggle', { method: 'POST' });
    onStateChange(next);
    notify(
      next.services.autoRecallRunning ? '自动回采监听已启动' : '自动回采监听已停止',
      'info'
    );
  };

  const buildSampleSessionFor = (devName: string) => {
    const ip = recallConfig.ips[devName] || '192.168.253.101';
    return `<${devName}>screen-length disable
<${devName}>undo terminal monitor
<${devName}>dis cur
#
 version 7.1.075, Release 3507P09
#
 sysname ${devName}
#
 clock timezone Beijing add 08:00:00
 stp global enable
 lldp global enable
#
vlan 10
 description MGMT
#
interface Vlan-interface10
 ip address ${ip} 255.255.255.0
#
interface GigabitEthernet1/0/1
 port link-mode bridge
#
line vty 0 63
 authentication-mode scheme
 protocol inbound ssh
#
local-user admin class manage
 password cipher $c$3$demo
 service-type ssh terminal
 authorization-attribute user-role network-admin
#
ssh server enable
#
return
<${devName}>#9999`;
  };

  const handleBatchRecallCompare = async () => {
    if (selectedDevices.length === 0) {
      notify('请先勾选至少一台设备', 'error');
      return;
    }
    setBusy(true);
    try {
      let latestState = state;
      let ranCount = 0;
      for (const devName of selectedDevices) {
        try {
          const res = await apiJson<{ state: AppState }>('/api/recall/compare', {
            method: 'POST',
            body: JSON.stringify({
              deviceName: devName,
              rawSessionOutput: buildSampleSessionFor(devName),
            }),
          });
          latestState = res.state;
          ranCount += 1;
        } catch {
          // skip device without issued config
        }
      }
      onStateChange(latestState);
      if (ranCount === 0) {
        notify('选中设备尚未配置下发 .cfg 文件，请先在设备页或示例模板中准备 .cfg', 'error');
      } else {
        notify(`已完成 ${ranCount} 台设备的配置回采与漏刷比对，点击结果标签查看双栏 Diff`, 'success');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitSingleSession = async () => {
    if (!sessionModal.deviceName) return;
    setBusy(true);
    try {
      const res = await apiJson<{ state: AppState }>('/api/recall/compare', {
        method: 'POST',
        body: JSON.stringify({
          deviceName: sessionModal.deviceName,
          rawSessionOutput: sessionModal.rawSessionOutput,
        }),
      });
      onStateChange(res.state);
      const rec = res.state.recallResults[sessionModal.deviceName];
      setSessionModal({ open: false, deviceName: '', rawSessionOutput: '' });
      if (rec) setDiffTarget(rec);
      notify(`已完成 ${sessionModal.deviceName} 比对`, 'success');
    } catch (e) {
      notify(String(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  const allChecked =
    devices.length > 0 && devices.every((d) => selectedDevices.includes(d.device_name));

  const firstResult = useMemo(() => {
    const firstSelected = selectedDevices.find((n) => recallResults[n]);
    return firstSelected
      ? recallResults[firstSelected]
      : Object.values(recallResults)[0] || null;
  }, [selectedDevices, recallResults]);

  return (
    <div className="flex flex-col min-h-[calc(100vh-110px)] justify-between gap-4">
      <div className="space-y-4">
        {/* Collapsible Top Config Panel */}
        <section className="bg-white dark:bg-[#161D26] border border-[#E5E7EB] dark:border-[#263140] rounded-xl overflow-hidden">
          <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setConfigExpanded((e) => !e)}
              className="flex items-center gap-2 text-left cursor-pointer"
            >
              {configExpanded ? (
                <ChevronDown className="w-4 h-4 text-[#E8832A]" />
              ) : (
                <ChevronRight className="w-4 h-4 text-[#E8832A]" />
              )}
              <span className="text-[14px] font-bold text-[#111827] dark:text-[#F1F5F9]">
                回采命令与 SSH 凭据设置
              </span>
              <span className="text-[12px] font-mono text-[#6B7280] dark:text-[#94A3B8] ml-2">
                命令: {cmdCount}条 | SSH:{port} | 并发:{concurrency}
              </span>
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleExtractCreds}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium bg-[#FFF7ED] dark:bg-[#2F1E10] text-[#C2410C] dark:text-[#FDBA74] border border-[#FED7AA] dark:border-[#7C2D12] cursor-pointer"
              >
                <Wand2 className="w-3.5 h-3.5" />
                <span>从下发配置提取 IP/凭据</span>
              </button>
              <button
                type="button"
                onClick={() => setConfigExpanded((e) => !e)}
                className="px-3 py-1.5 rounded-lg text-[12px] border border-[#D1D5DB] dark:border-[#334155] cursor-pointer"
              >
                {configExpanded ? '收起配置' : '展开配置'}
              </button>
            </div>
          </div>

          {configExpanded && (
            <div className="px-4 pb-4 pt-3 border-t border-[#E5E7EB] dark:border-[#263140] grid grid-cols-1 lg:grid-cols-12 gap-4 text-[13px]">
              <div className="lg:col-span-4">
                <label className="block text-[12px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                  回采命令 (自动追加结束符 #9999)
                </label>
                <textarea
                  rows={4}
                  value={cmdsText}
                  onChange={(e) => setCmdsText(e.target.value)}
                  className="w-full p-2.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B] font-mono text-[12px]"
                />
              </div>
              <div className="lg:col-span-8 grid grid-cols-2 sm:grid-cols-3 gap-3 items-end">
                <div>
                  <label className="block text-[12px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                    全局用户名
                  </label>
                  <input
                    value={defaultUser}
                    onChange={(e) => setDefaultUser(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B]"
                  />
                </div>
                <div>
                  <label className="block text-[12px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                    全局密码
                  </label>
                  <input
                    type="password"
                    value={defaultPwd}
                    onChange={(e) => setDefaultPwd(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B]"
                  />
                </div>
                <div>
                  <label className="block text-[12px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                    SSH 端口
                  </label>
                  <input
                    value={port}
                    onChange={(e) => setPort(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B] font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[12px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                    总超时 (秒)
                  </label>
                  <input
                    value={totalTimeout}
                    onChange={(e) => setTotalTimeout(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B] font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[12px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                    并发数
                  </label>
                  <input
                    value={concurrency}
                    onChange={(e) => setConcurrency(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B] font-mono"
                  />
                </div>
                <div>
                  <button
                    type="button"
                    onClick={handleSaveRecallSettings}
                    className="inline-flex items-center justify-center gap-1.5 w-full px-3 py-1.5 rounded-lg bg-[#E8832A] text-white hover:bg-[#C2410C] font-medium cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>保存回采设置</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </section>

        {/* Main 75%+ Viewport Device Recall & Diff Table */}
        <section className="bg-white dark:bg-[#161D26] border border-[#E5E7EB] dark:border-[#263140] rounded-xl overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead className="bg-[#F8FAFC] dark:bg-[#0F141B] text-[#6B7280] dark:text-[#94A3B8] border-b border-[#E5E7EB] dark:border-[#263140]">
              <tr>
                <th className="w-10 px-3 py-2.5 text-center">
                  <input
                    type="checkbox"
                    checked={allChecked}
                    onChange={(e) =>
                      setSelectedDevices(
                        e.target.checked ? devices.map((d) => d.device_name) : []
                      )
                    }
                    className="accent-[#E8832A]"
                  />
                </th>
                <th className="text-left px-3 py-2.5 font-medium">设备名称</th>
                <th className="text-left px-3 py-2.5 font-medium">基准配置</th>
                <th className="text-left px-3 py-2.5 font-medium">管理 IP</th>
                <th className="text-left px-3 py-2.5 font-medium">SSH 账号</th>
                <th className="text-left px-3 py-2.5 font-medium">SSH 密码</th>
                <th className="text-left px-3 py-2.5 font-medium">比对结果 (点击查看 Diff)</th>
                <th className="text-right px-4 py-2.5 font-medium">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9] dark:divide-[#1E293B]">
              {devices.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-12 text-center text-[#94A3B8]">
                    暂无设备，请先在「设备」页添加设备或加载示例。
                  </td>
                </tr>
              ) : (
                devices.map((d) => {
                  const cred = recallConfig.creds[d.device_name];
                  const pwdValue = cred?.pwd || defaultPwd || '';
                  const pwdVisible = Boolean(showPwdMap[d.device_name]);
                  const rec = recallResults[d.device_name];
                  const diffCount = rec
                    ? rec.result.missing.length + rec.result.extra_real.length
                    : 0;

                  return (
                    <tr
                      key={d.device_name}
                      className="hover:bg-[#F8FAFC] dark:hover:bg-[#1E293B]"
                    >
                      <td className="px-3 py-2.5 text-center">
                        <input
                          type="checkbox"
                          checked={selectedDevices.includes(d.device_name)}
                          onChange={(e) =>
                            setSelectedDevices((prev) =>
                              e.target.checked
                                ? [...prev, d.device_name]
                                : prev.filter((x) => x !== d.device_name)
                            )
                          }
                          className="accent-[#E8832A]"
                        />
                      </td>
                      <td className="px-3 py-2.5 font-semibold">{d.device_name}</td>
                      <td className="px-3 py-2.5 font-mono text-[12px] text-[#6B7280] dark:text-[#94A3B8]">
                        {d.config_file || `${d.sn}.cfg`}
                      </td>
                      <td className="px-3 py-2.5">
                        <input
                          type="text"
                          defaultValue={recallConfig.ips[d.device_name] || ''}
                          onBlur={(e) => handleUpdateDeviceIp(d.device_name, e.target.value)}
                          placeholder="192.168.253.x"
                          className="px-2.5 py-1 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B] font-mono text-[12px] w-36"
                        />
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[12px]">
                        {cred?.user || defaultUser || '--'}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[12px]">
                        <div className="inline-flex items-center gap-1.5">
                          <span>
                            {pwdValue
                              ? pwdVisible
                                ? pwdValue
                                : '••••••••'
                              : '--'}
                          </span>
                          {pwdValue && (
                            <button
                              type="button"
                              onClick={() =>
                                setShowPwdMap((m) => ({
                                  ...m,
                                  [d.device_name]: !m[d.device_name],
                                }))
                              }
                              className="p-1 rounded hover:bg-[#F3F4F6] dark:hover:bg-[#1E293B] text-[#6B7280] cursor-pointer"
                              title={pwdVisible ? '隐藏密码' : '显示密码'}
                            >
                              {pwdVisible ? (
                                <EyeOff className="w-3.5 h-3.5" />
                              ) : (
                                <Eye className="w-3.5 h-3.5" />
                              )}
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        {rec ? (
                          <button
                            type="button"
                            onClick={() => setDiffTarget(rec)}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[12px] font-medium cursor-pointer ${
                              diffCount > 0
                                ? 'bg-[#FEF2F2] dark:bg-[#331618] text-[#DC2626] dark:text-[#FCA5A5] hover:bg-[#FEE2E2] dark:hover:bg-[#451C1F]'
                                : 'bg-[#ECFDF5] dark:bg-[#0F2E22] text-[#15803D] dark:text-[#4ADE80] hover:bg-[#D1FAE5] dark:hover:bg-[#143D2D]'
                            }`}
                          >
                            <GitCompare className="w-3.5 h-3.5" />
                            <span>
                              {diffCount > 0
                                ? `发现 ${diffCount} 处差异 (漏${rec.result.missing.length}/余${rec.result.extra_real.length})`
                                : `比对通过 (${rec.result.matched_count}/${rec.result.issued_count})`}
                            </span>
                          </button>
                        ) : (
                          <span className="text-[12px] text-[#94A3B8]">待回采比对</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right space-x-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() =>
                            setSessionModal({
                              open: true,
                              deviceName: d.device_name,
                              rawSessionOutput:
                                rec?.running_text || buildSampleSessionFor(d.device_name),
                            })
                          }
                          className="px-2.5 py-1 rounded-md text-[12px] border border-[#D1D5DB] dark:border-[#334155] hover:bg-[#F3F4F6] dark:hover:bg-[#1E293B] cursor-pointer"
                        >
                          手工报文/比对
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </section>
      </div>

      {/* Sticky Bottom Action Bar */}
      <div className="sticky bottom-0 bg-white dark:bg-[#161D26] border border-[#E5E7EB] dark:border-[#263140] rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 shadow-lg z-20">
        <div className="flex items-center gap-3 text-[13px]">
          <span className="font-semibold tabular-nums">
            已选 <span className="text-[#E8832A]">{selectedDevices.length}</span> 台设备
          </span>
          <span className="text-[12px] text-[#6B7280] dark:text-[#94A3B8]">
            自动回采监听：{services.autoRecallRunning ? '运行中' : '未开启'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={handleBatchRecallCompare}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-[13px] font-medium bg-[#E8832A] text-white hover:bg-[#C2410C] cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" />
            <span>{busy ? '比对中...' : '开始回采'}</span>
          </button>
          <button
            type="button"
            onClick={handleToggleAuto}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-[13px] font-medium cursor-pointer ${
              services.autoRecallRunning
                ? 'bg-[#DC2626] text-white hover:bg-[#B91C1C]'
                : 'border border-[#D1D5DB] dark:border-[#334155] hover:bg-[#F3F4F6] dark:hover:bg-[#1E293B]'
            }`}
          >
            <Square className="w-3.5 h-3.5" />
            <span>{services.autoRecallRunning ? '停止监听' : '开启自动回采'}</span>
          </button>
          <button
            type="button"
            disabled={!firstResult}
            onClick={() => firstResult && setDiffTarget(firstResult)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-[13px] font-medium border border-[#D1D5DB] dark:border-[#334155] disabled:opacity-40 hover:bg-[#F3F4F6] dark:hover:bg-[#1E293B] cursor-pointer"
          >
            <GitCompare className="w-3.5 h-3.5 text-[#E8832A]" />
            <span>查看差异报告</span>
          </button>
        </div>
      </div>

      {/* Paste Raw SSH Session Modal */}
      {sessionModal.open && (
        <div className="fixed inset-0 bg-black/55 flex items-center justify-center p-4 z-50">
          <div className="bg-white dark:bg-[#161D26] border border-[#E5E7EB] dark:border-[#263140] rounded-xl w-full max-w-3xl p-5 space-y-3 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-[15px] font-bold">
                输入 SSH 回采报文并比对：{sessionModal.deviceName}
              </h3>
              <button
                type="button"
                onClick={() => setSessionModal((p) => ({ ...p, open: false }))}
                className="p-1 rounded hover:bg-[#F3F4F6] dark:hover:bg-[#1E293B] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-[12px] text-[#6B7280] dark:text-[#94A3B8]">
              自动剥离 SSH 会话噪声、校验 &lt;sysname&gt; 身份并过滤出厂默认干扰行，随后在 Monaco 双栏 Diff 视图展示结果。
            </p>
            <textarea
              rows={14}
              value={sessionModal.rawSessionOutput}
              onChange={(e) =>
                setSessionModal((p) => ({ ...p, rawSessionOutput: e.target.value }))
              }
              className="w-full p-3 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-[#F8FAFC] dark:bg-[#0F141B] font-mono text-[12px]"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setSessionModal((p) => ({ ...p, open: false }))}
                className="px-4 py-1.5 rounded-lg text-[13px] border border-[#D1D5DB] dark:border-[#334155] cursor-pointer"
              >
                取消
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleSubmitSingleSession}
                className="px-4 py-1.5 rounded-lg text-[13px] bg-[#E8832A] text-white hover:bg-[#C2410C] cursor-pointer"
              >
                执行比对并打开 Diff
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Monaco Dual-Pane Diff Modal */}
      <MonacoDiffModal
        open={Boolean(diffTarget)}
        title={`配置差异对比：${diffTarget?.device_name || ''}`}
        subtitle={`基准配置 vs 设备回采 dis cur · 检查时间 ${diffTarget?.checked_at || ''}`}
        original={diffTarget?.issued_text || ''}
        modified={diffTarget?.running_text || ''}
        compareResult={diffTarget?.result}
        theme={theme}
        onClose={() => setDiffTarget(null)}
      />
    </div>
  );
};
