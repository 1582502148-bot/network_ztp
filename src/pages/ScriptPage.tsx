import React, { useEffect, useState } from 'react';
import { Code2, Save, Download, Play } from 'lucide-react';
import { apiJson } from '../api.ts';
import { MonacoCodeEditor } from '../components/MonacoCode.tsx';
import type { AppState } from '../types.ts';

interface ScriptPageProps {
  state: AppState;
  theme: 'light' | 'dark';
  onStateChange: (next: AppState) => void;
  notify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const ScriptPage: React.FC<ScriptPageProps> = ({
  state,
  theme,
  onStateChange,
  notify,
}) => {
  const [mode, setMode] = useState<'unified' | 'single'>('unified');
  const devices = Object.values(state.config.devices || {});
  const [selectedDevice, setSelectedDevice] = useState(devices[0]?.device_name || '');
  const [selectedDevices, setSelectedDevices] = useState<string[]>(
    devices.map((d) => d.device_name)
  );
  const [filename, setFilename] = useState('ztp_script.py');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);

  const serverIp = state.services.resolvedServerIp || state.config.dhcp.server_ip || '192.168.253.251';

  const generate = async (saveToDisk = false) => {
    setBusy(true);
    try {
      const res = await apiJson<{
        filename: string;
        content: string;
        serverIp: string;
        state: AppState;
      }>('/api/scripts/generate', {
        method: 'POST',
        body: JSON.stringify({
          mode,
          deviceName: selectedDevice,
          selectedDevices: mode === 'unified' ? selectedDevices : undefined,
          saveToDisk,
        }),
      });
      setFilename(res.filename);
      setCode(res.content);
      onStateChange(res.state);
      if (saveToDisk) {
        notify(`已生成并写入 scripts/${res.filename}`, 'success');
      }
    } catch (e) {
      notify(String(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (mode === 'unified' || selectedDevice) {
      generate(false).catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, selectedDevice]);

  const handleSaveManual = async () => {
    setBusy(true);
    try {
      const next = await apiJson<AppState>('/api/scripts/save', {
        method: 'POST',
        body: JSON.stringify({ filename, content: code }),
      });
      onStateChange(next);
      notify(`已保存 scripts/${filename}`, 'success');
    } catch (e) {
      notify(String(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleDownload = () => {
    const blob = new Blob([code], { type: 'text/x-python;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const coveredCount =
    mode === 'unified' ? selectedDevices.length : selectedDevice ? 1 : 0;

  return (
    <div className="space-y-3 h-[calc(100vh-110px)] flex flex-col min-h-[540px]">
      {/* Tab Switcher + Synced Primary Action */}
      <div className="bg-white dark:bg-[#161D26] border border-[#E5E7EB] dark:border-[#263140] rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 bg-[#F3F4F6] dark:bg-[#0F141B] p-1 rounded-lg text-[13px]">
            <button
              type="button"
              onClick={() => setMode('unified')}
              className={`px-3.5 py-1.5 rounded-md cursor-pointer transition-colors ${
                mode === 'unified'
                  ? 'bg-white dark:bg-[#1E293B] text-[#111827] dark:text-[#F1F5F9] font-semibold shadow-sm'
                  : 'text-[#6B7280] dark:text-[#94A3B8]'
              }`}
            >
              多型号统一脚本
            </button>
            <button
              type="button"
              onClick={() => setMode('single')}
              className={`px-3.5 py-1.5 rounded-md cursor-pointer transition-colors ${
                mode === 'single'
                  ? 'bg-white dark:bg-[#1E293B] text-[#111827] dark:text-[#F1F5F9] font-semibold shadow-sm'
                  : 'text-[#6B7280] dark:text-[#94A3B8]'
              }`}
            >
              单设备脚本
            </button>
          </div>

          {mode === 'single' ? (
            <select
              value={selectedDevice}
              onChange={(e) => setSelectedDevice(e.target.value)}
              className="px-3 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B] text-[13px]"
            >
              {devices.length === 0 ? (
                <option value="">暂无设备</option>
              ) : (
                devices.map((d) => (
                  <option key={d.device_name} value={d.device_name}>
                    {d.device_name} ({d.sn})
                  </option>
                ))
              )}
            </select>
          ) : (
            <div className="flex items-center gap-2 text-[12px] text-[#6B7280] dark:text-[#94A3B8]">
              <span>包含设备：</span>
              <button
                type="button"
                onClick={() => setSelectedDevices(devices.map((d) => d.device_name))}
                className="text-[#E8832A] hover:underline cursor-pointer"
              >
                全选 ({devices.length})
              </button>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => generate(true)}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-[13px] font-medium bg-[#E8832A] text-white hover:bg-[#C2410C] cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" />
            <span>
              {mode === 'unified' ? '生成并保存统一脚本' : '生成并保存单设备脚本'}
            </span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={handleSaveManual}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12.5px] border border-[#D1D5DB] dark:border-[#334155] hover:bg-[#F3F4F6] dark:hover:bg-[#1E293B] cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            <span>保存当前编辑</span>
          </button>
          <button
            type="button"
            onClick={handleDownload}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12.5px] border border-[#D1D5DB] dark:border-[#334155] hover:bg-[#F3F4F6] dark:hover:bg-[#1E293B] cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>下载 .py</span>
          </button>
        </div>
      </div>

      {/* Compact Variable Validation Strip */}
      <div className="bg-[#F8FAFC] dark:bg-[#161D26] border border-[#E5E7EB] dark:border-[#263140] rounded-xl px-4 py-2.5 flex flex-wrap items-center gap-x-6 gap-y-1 text-[12.5px] shrink-0">
        <div className="flex items-center gap-1.5">
          <Code2 className="w-4 h-4 text-[#E8832A]" />
          <span className="text-[#6B7280] dark:text-[#94A3B8]">FILE_SERVER_IP:</span>
          <span className="font-mono font-semibold text-[#111827] dark:text-[#F1F5F9]">
            {serverIp}
          </span>
        </div>
        <div>
          <span className="text-[#6B7280] dark:text-[#94A3B8]">覆盖设备数：</span>
          <span className="font-mono font-semibold tabular-nums">{coveredCount} 台</span>
        </div>
        <div>
          <span className="text-[#6B7280] dark:text-[#94A3B8]">输出路径：</span>
          <span className="font-mono text-[#E8832A]">scripts/{filename}</span>
        </div>
        <span className="text-[11.5px] text-[#94A3B8] ml-auto">
          提示：编辑器内支持 Ctrl+F 查找关键字
        </span>
      </div>

      {/* Monaco Python Editor */}
      <div className="flex-1 min-h-0">
        <MonacoCodeEditor
          value={code}
          onChange={setCode}
          language="python"
          height="100%"
          theme={theme}
          minimap
        />
      </div>
    </div>
  );
};
