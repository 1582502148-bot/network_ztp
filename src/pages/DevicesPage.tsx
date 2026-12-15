import React, { useMemo, useRef, useState } from 'react';
import {
  Search,
  Plus,
  Trash2,
  ClipboardPaste,
  Sparkles,
  Download,
  Upload,
  FileSpreadsheet,
  RotateCcw,
  Save,
  FileCode2,
  Edit3,
  X,
  FolderSearch,
} from 'lucide-react';
import { apiJson } from '../api.ts';
import { MonacoCodeEditor } from '../components/MonacoCode.tsx';
import type { AppState, DeviceEntry } from '../types.ts';

interface DevicesPageProps {
  state: AppState;
  theme: 'light' | 'dark';
  onStateChange: (next: AppState) => void;
  notify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const EMPTY_DEV: DeviceEntry = {
  device_name: '',
  sn: '',
  model: '',
  version_file: '',
  config_file: '',
  patch_file: '',
};

interface ScanCandidate {
  sn: string;
  device_name: string;
  config_file: string;
  exists: boolean;
}

interface ScanResult {
  candidates: ScanCandidate[];
  total: number;
  pending: number;
}

export const DevicesPage: React.FC<DevicesPageProps> = ({
  state,
  theme,
  onStateChange,
  notify,
}) => {
  const [search, setSearch] = useState('');
  const [assetFilter, setAssetFilter] = useState<'all' | 'missing'>('all');
  const [selected, setSelected] = useState<string[]>([]);
  const [dirty, setDirty] = useState(false);
  const [importingCsv, setImportingCsv] = useState(false);
  const csvInputRef = useRef<HTMLInputElement | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [originalName, setOriginalName] = useState<string | undefined>(undefined);
  const [form, setForm] = useState<DeviceEntry>(EMPTY_DEV);

  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [pasteModel, setPasteModel] = useState(Object.keys(state.config.device_models)[0] || '');

  const [scanOpen, setScanOpen] = useState(false);
  const [scanLoading, setScanLoading] = useState(false);
  const [scanModel, setScanModel] = useState('');
  const [scanResult, setScanResult] = useState<ScanResult | null>(null);

  const [cfgModal, setCfgModal] = useState<{ open: boolean; filename: string; content: string }>({
    open: false,
    filename: '',
    content: '',
  });

  const modelNames = useMemo(() => Object.keys(state.config.device_models), [state.config.device_models]);

  const dispatchMap = useMemo(() => {
    const map = new Map<string, { missingConfig: boolean; missingVersion: boolean; status: string }>();
    for (const row of state.dispatchBoard) {
      map.set(row.device_name, {
        missingConfig: row.missingConfig,
        missingVersion: row.missingVersion,
        status: row.status,
      });
    }
    return map;
  }, [state.dispatchBoard]);

  const rows = useMemo(() => {
    const kw = search.trim().toLowerCase();
    return Object.values(state.config.devices).filter((dev) => {
      const check = dispatchMap.get(dev.device_name);
      if (assetFilter === 'missing' && !check?.missingConfig && !check?.missingVersion) return false;
      if (!kw) return true;
      return (
        dev.device_name.toLowerCase().includes(kw) ||
        dev.sn.toLowerCase().includes(kw) ||
        dev.model.toLowerCase().includes(kw) ||
        dev.config_file.toLowerCase().includes(kw)
      );
    });
  }, [state.config.devices, dispatchMap, search, assetFilter]);

  const openAdd = () => {
    const firstModel = modelNames[0] || '';
    const modelData = state.config.device_models[firstModel];
    setOriginalName(undefined);
    setForm({
      ...EMPTY_DEV,
      model: firstModel,
      version_file: modelData?.default_version || '',
      patch_file: modelData?.default_patch || '',
    });
    setModalOpen(true);
  };

  const openEdit = (dev: DeviceEntry) => {
    setOriginalName(dev.device_name);
    setForm({ ...dev });
    setModalOpen(true);
  };

  const saveDevice = async () => {
    if (!form.device_name.trim() || !form.sn.trim()) {
      notify('设备名称与序列号(SN)不能为空', 'error');
      return;
    }
    try {
      const next = await apiJson<AppState>('/api/devices', {
        method: 'POST',
        body: JSON.stringify({
          originalName,
          device: {
            ...form,
            config_file: form.config_file.trim() || `${form.sn.trim()}.cfg`,
          },
        }),
      });
      onStateChange(next);
      setModalOpen(false);
      setDirty(true);
      notify(`已更新设备 ${form.device_name}`, 'success');
    } catch (e) {
      notify(String(e), 'error');
    }
  };

  const saveAllConfig = async () => {
    try {
      const next = await apiJson<AppState>('/api/config/save', { method: 'POST', body: '{}' });
      onStateChange(next);
      setDirty(false);
      notify('已写入 ztp_config.json', 'success');
    } catch (e) {
      notify(String(e), 'error');
    }
  };

  const batchDelete = async () => {
    if (selected.length === 0) return;
    try {
      const next = await apiJson<AppState>('/api/devices/batch-delete', {
        method: 'POST',
        body: JSON.stringify({ names: selected }),
      });
      onStateChange(next);
      setSelected([]);
      setDirty(true);
      notify(`已批量删除 ${selected.length} 台设备`, 'info');
    } catch (e) {
      notify(String(e), 'error');
    }
  };

  const handlePasteSn = async () => {
    try {
      const m = state.config.device_models[pasteModel];
      const next = await apiJson<AppState>('/api/devices/paste-sn', {
        method: 'POST',
        body: JSON.stringify({
          text: pasteText,
          model: pasteModel,
          version_file: m?.default_version || '',
          patch_file: m?.default_patch || '',
        }),
      });
      onStateChange(next);
      setPasteOpen(false);
      setPasteText('');
      setDirty(true);
      notify('批量创建设备成功', 'success');
    } catch (e) {
      notify(String(e), 'error');
    }
  };

  const openScan = async () => {
    setScanOpen(true);
    setScanModel('');
    setScanResult(null);
    setScanLoading(true);
    try {
      const res = await apiJson<ScanResult>('/api/devices/scan-config', {
        method: 'POST',
        body: JSON.stringify({ dryRun: true }),
      });
      setScanResult(res);
    } catch (e) {
      notify(String(e), 'error');
      setScanOpen(false);
    } finally {
      setScanLoading(false);
    }
  };

  const importScanned = async () => {
    setScanLoading(true);
    try {
      const next = await apiJson<AppState>('/api/devices/scan-config', {
        method: 'POST',
        body: JSON.stringify({ model: scanModel }),
      });
      onStateChange(next);
      setDirty(true);
      setScanOpen(false);
      notify(`已从配置目录新增 ${scanResult?.pending ?? 0} 台设备`, 'success');
    } catch (e) {
      notify(String(e), 'error');
    } finally {
      setScanLoading(false);
    }
  };

  const loadTemplates = async () => {
    try {
      const next = await apiJson<AppState>('/api/devices/load-templates', {
        method: 'POST',
        body: '{}',
      });
      onStateChange(next);
      notify('已加载示例设备与配置文件', 'success');
    } catch (e) {
      notify(String(e), 'error');
    }
  };

  const clearEndMarkers = async () => {
    try {
      const next = await apiJson<AppState>('/api/devices/clear-end', {
        method: 'POST',
        body: '{}',
      });
      onStateChange(next);
      notify('已将已下发归档文件还原为待下发状态', 'info');
    } catch (e) {
      notify(String(e), 'error');
    }
  };

  const exportCsv = () => {
    const header = 'device_name,sn,model,version_file,config_file,patch_file';
    const lines = rows.map((d) =>
      [d.device_name, d.sn, d.model, d.version_file, d.config_file, d.patch_file]
        .map((v) => `"${String(v || '').replace(/"/g, '""')}"`)
        .join(',')
    );
    const blob = new Blob(['\uFEFF' + [header, ...lines].join('\r\n')], {
      type: 'text/csv;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'ztp_devices.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const DEVICE_TEMPLATE_FALLBACK =
    '\uFEFF' +
    [
      'device_name,sn,model,version_file,config_file,patch_file',
      '"SW-ACC-01","210235A3J6H208000040","H3C S5130","s5130-cmw710-boot-r3507p09.bin","210235A3J6H208000040.cfg",""',
      '"SW-CORE-01","210235A1B2C309000118","H3C S6800G","S6800G-CMW710-R8307P60.ipe","210235A1B2C309000118.cfg","s6800g-cmw710-system-patch-r8307p60hs01.bin"',
    ].join('\r\n') +
    '\r\n';

  const downloadCsvTemplate = async () => {
    let csvText = DEVICE_TEMPLATE_FALLBACK;
    try {
      const resp = await fetch('/api/devices/csv-template');
      if (resp.ok) {
        const text = await resp.text();
        const stripped = text.replace(/^\uFEFF/, '').trimStart();
        if (stripped.startsWith('device_name,')) {
          csvText = text;
        }
      }
    } catch {
      // use built-in CSV template fallback
    }
    const withBom = csvText.startsWith('\uFEFF') ? csvText : '\uFEFF' + csvText;
    const blob = new Blob([withBom], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'ztp_devices_template.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    notify('已下载设备 CSV 导入模板', 'success');
  };

  const handleImportCsv = async (file: File) => {
    setImportingCsv(true);
    try {
      const csvText = await file.text();
      const res = await apiJson<{ imported: number; skipped: number; state: AppState }>(
        '/api/devices/import-csv',
        {
          method: 'POST',
          body: JSON.stringify({ csvText }),
        }
      );
      onStateChange(res.state);
      setDirty(false);
      notify(`已导入 ${res.imported} 台设备（跳过 ${res.skipped} 行）`, 'success');
    } catch (e) {
      notify(String(e), 'error');
    } finally {
      setImportingCsv(false);
      if (csvInputRef.current) {
        csvInputRef.current.value = '';
      }
    }
  };

  const openCfgEditor = async (dev: DeviceEntry) => {
    const filename = dev.config_file || `${dev.sn}.cfg`;
    try {
      const res = await apiJson<{ filename: string; content: string }>(
        `/api/files/config/${encodeURIComponent(filename)}`
      );
      setCfgModal({ open: true, filename: res.filename, content: res.content });
    } catch {
      setCfgModal({
        open: true,
        filename,
        content: `#\nsysname ${dev.device_name}\n#\nreturn\n`,
      });
    }
  };

  const saveCfgFile = async () => {
    try {
      const next = await apiJson<AppState>('/api/files/config', {
        method: 'POST',
        body: JSON.stringify({ filename: cfgModal.filename, content: cfgModal.content }),
      });
      onStateChange(next);
      setCfgModal((p) => ({ ...p, open: false }));
      notify(`已保存 configuration/${cfgModal.filename}`, 'success');
    } catch (e) {
      notify(String(e), 'error');
    }
  };

  const allChecked = rows.length > 0 && rows.every((d) => selected.includes(d.device_name));

  return (
    <div className="space-y-4">
      {/* Top Toolbar */}
      <div className="bg-white dark:bg-[#161D26] border border-[#E5E7EB] dark:border-[#263140] rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-4 h-4 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索设备名 / SN / 型号..."
              className="pl-9 pr-3 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B] text-[13px] w-60"
            />
          </div>
          <select
            value={assetFilter}
            onChange={(e) => setAssetFilter(e.target.value as 'all' | 'missing')}
            className="px-2.5 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B] text-[12.5px]"
          >
            <option value="all">全部资产状态 ({Object.keys(state.config.devices).length})</option>
            <option value="missing">仅看缺配置 / 缺版本</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={openAdd}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12.5px] font-medium bg-[#E8832A] text-white hover:bg-[#C2410C] cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>添加设备</span>
          </button>
          <button
            type="button"
            onClick={() => setPasteOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12.5px] border border-[#D1D5DB] dark:border-[#334155] hover:bg-[#F3F4F6] dark:hover:bg-[#1E293B] cursor-pointer"
          >
            <ClipboardPaste className="w-3.5 h-3.5" />
            <span>粘贴 SN 批量建</span>
          </button>
          <button
            type="button"
            onClick={() => void openScan()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12.5px] border border-[#D1D5DB] dark:border-[#334155] hover:bg-[#F3F4F6] dark:hover:bg-[#1E293B] cursor-pointer"
          >
            <FolderSearch className="w-3.5 h-3.5" />
            <span>扫描配置目录</span>
          </button>
          <button
            type="button"
            onClick={loadTemplates}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12.5px] border border-[#D1D5DB] dark:border-[#334155] hover:bg-[#F3F4F6] dark:hover:bg-[#1E293B] cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#E8832A]" />
            <span>加载示例</span>
          </button>
          <button
            type="button"
            onClick={downloadCsvTemplate}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12.5px] border border-[#D1D5DB] dark:border-[#334155] hover:bg-[#F3F4F6] dark:hover:bg-[#1E293B] cursor-pointer whitespace-nowrap"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-[#15803D] dark:text-[#4ADE80]" />
            <span>CSV 模板</span>
          </button>
          <button
            type="button"
            disabled={importingCsv}
            onClick={() => csvInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12.5px] border border-[#D1D5DB] dark:border-[#334155] hover:bg-[#F3F4F6] dark:hover:bg-[#1E293B] disabled:opacity-50 cursor-pointer whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5 text-[#E8832A]" />
            <span>{importingCsv ? '导入中...' : '导入 CSV'}</span>
          </button>
          <input
            ref={csvInputRef}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) {
                void handleImportCsv(file);
              }
            }}
          />
          <button
            type="button"
            onClick={exportCsv}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12.5px] border border-[#D1D5DB] dark:border-[#334155] hover:bg-[#F3F4F6] dark:hover:bg-[#1E293B] cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>导出 CSV</span>
          </button>
          <button
            type="button"
            disabled={selected.length === 0}
            onClick={batchDelete}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12.5px] border border-[#D1D5DB] dark:border-[#334155] text-[#DC2626] dark:text-[#F87171] disabled:opacity-40 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>批量删除 ({selected.length})</span>
          </button>
          <button
            type="button"
            onClick={clearEndMarkers}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12.5px] border border-[#D1D5DB] dark:border-[#334155] hover:bg-[#F3F4F6] dark:hover:bg-[#1E293B] cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>重置已下发</span>
          </button>
          <button
            type="button"
            onClick={saveAllConfig}
            className="relative inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12.5px] font-medium bg-[#1E293B] text-white hover:bg-[#334155] cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            <span>保存配置</span>
            {dirty && (
              <span className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-[#EF4444] ring-2 ring-white dark:ring-[#161D26]" />
            )}
          </button>
        </div>
      </div>

      {/* Devices Table with Disk Validation Tags */}
      <div className="bg-white dark:bg-[#161D26] border border-[#E5E7EB] dark:border-[#263140] rounded-xl overflow-x-auto">
        <table className="w-full text-[13px]">
          <thead className="bg-[#F8FAFC] dark:bg-[#0F141B] text-[#6B7280] dark:text-[#94A3B8] border-b border-[#E5E7EB] dark:border-[#263140]">
            <tr>
              <th className="w-10 px-3 py-2.5 text-center">
                <input
                  type="checkbox"
                  checked={allChecked}
                  onChange={(e) =>
                    setSelected(e.target.checked ? rows.map((d) => d.device_name) : [])
                  }
                  className="accent-[#E8832A]"
                />
              </th>
              <th className="text-left px-3 py-2.5 font-medium">设备名称</th>
              <th className="text-left px-3 py-2.5 font-medium">序列号 (SN)</th>
              <th className="text-left px-3 py-2.5 font-medium">关联型号</th>
              <th className="text-left px-3 py-2.5 font-medium">版本文件</th>
              <th className="text-left px-3 py-2.5 font-medium">配置文件 / 磁盘校验</th>
              <th className="text-right px-4 py-2.5 font-medium">操作</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#F1F5F9] dark:divide-[#1E293B]">
            {rows.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-10 text-center text-[#94A3B8]">
                  暂无设备，可点击「添加设备」或「加载示例」快速初始化。
                </td>
              </tr>
            ) : (
              rows.map((dev) => {
                const check = dispatchMap.get(dev.device_name);
                const modelMatched = Boolean(state.config.device_models[dev.model]);
                return (
                  <tr
                    key={dev.device_name}
                    className="hover:bg-[#F8FAFC] dark:hover:bg-[#1E293B]"
                  >
                    <td className="px-3 py-2.5 text-center">
                      <input
                        type="checkbox"
                        checked={selected.includes(dev.device_name)}
                        onChange={(e) =>
                          setSelected((prev) =>
                            e.target.checked
                              ? [...prev, dev.device_name]
                              : prev.filter((x) => x !== dev.device_name)
                          )
                        }
                        className="accent-[#E8832A]"
                      />
                    </td>
                    <td className="px-3 py-2.5 font-semibold">{dev.device_name}</td>
                    <td className="px-3 py-2.5 font-mono text-[12px]">{dev.sn}</td>
                    <td className="px-3 py-2.5">
                      <span className="font-mono text-[12px]">{dev.model || '--'}</span>
                      {!dev.model ? (
                        <span className="ml-1.5 px-1.5 py-0.5 rounded bg-[#F3F4F6] dark:bg-[#1E293B] text-[#6B7280] dark:text-[#94A3B8] text-[10.5px]">
                          不升级
                        </span>
                      ) : (
                        !modelMatched && (
                          <span className="ml-1.5 px-1.5 py-0.5 rounded bg-[#FFF7ED] dark:bg-[#2F1E10] text-[#C2410C] dark:text-[#FDBA74] text-[10.5px]">
                            未关联型号表
                          </span>
                        )
                      )}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[12px]">
                      <span>{dev.version_file || '--'}</span>
                      {check?.missingVersion && (
                        <span className="ml-1.5 px-1.5 py-0.5 rounded bg-[#FEF2F2] dark:bg-[#331618] text-[#DC2626] dark:text-[#FCA5A5] text-[10.5px]">
                          缺失版本
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[12px]">
                      <span>{dev.config_file || `${dev.sn}.cfg`}</span>
                      {check?.missingConfig ? (
                        <span className="ml-1.5 px-1.5 py-0.5 rounded bg-[#FEF2F2] dark:bg-[#331618] text-[#DC2626] dark:text-[#FCA5A5] text-[10.5px] font-sans font-semibold">
                          缺失配置
                        </span>
                      ) : (
                        <span className="ml-1.5 px-1.5 py-0.5 rounded bg-[#ECFDF5] dark:bg-[#0F2E22] text-[#15803D] dark:text-[#4ADE80] text-[10.5px] font-sans">
                          磁盘就绪
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right space-x-1.5 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => openCfgEditor(dev)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded text-[12px] text-[#3B82F6] hover:bg-[#EFF6FF] dark:hover:bg-[#13263E] cursor-pointer"
                      >
                        <FileCode2 className="w-3.5 h-3.5" />
                        <span>配置</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => openEdit(dev)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded text-[12px] text-[#E8832A] hover:bg-[#FFF7ED] dark:hover:bg-[#2F1E10] cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>编辑</span>
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Add/Edit Device Modal (Strict Model Dropdown) */}
      {modalOpen && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50">
          <div className="bg-white dark:bg-[#161D26] border border-[#E5E7EB] dark:border-[#263140] rounded-xl w-full max-w-lg p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-[15px] font-bold">
                {originalName ? `编辑设备：${originalName}` : '添加设备'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1 rounded hover:bg-[#F3F4F6] dark:hover:bg-[#1E293B] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3 text-[13px]">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                    设备名称 *
                  </label>
                  <input
                    value={form.device_name}
                    onChange={(e) => setForm((f) => ({ ...f, device_name: e.target.value }))}
                    className="w-full px-3 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B]"
                  />
                </div>
                <div>
                  <label className="block text-[12px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                    序列号 (SN) *
                  </label>
                  <input
                    value={form.sn}
                    onChange={(e) => setForm((f) => ({ ...f, sn: e.target.value }))}
                    className="w-full px-3 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B] font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[12px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                  设备型号 (严格关联型号表)
                </label>
                <select
                  value={form.model}
                  onChange={(e) => {
                    const m = e.target.value;
                    if (!m) {
                      setForm((f) => ({ ...f, model: '', version_file: '', patch_file: '' }));
                      return;
                    }
                    const md = state.config.device_models[m];
                    setForm((f) => ({
                      ...f,
                      model: m,
                      version_file: f.version_file || md?.default_version || '',
                      patch_file: f.patch_file || md?.default_patch || '',
                    }));
                  }}
                  className="w-full px-3 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B]"
                >
                  <option value="">不升级（不指定型号）</option>
                  {!modelNames.includes(form.model) && form.model && (
                    <option value={form.model}>{form.model} (未登记型号)</option>
                  )}
                  {modelNames.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[12px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                  配置文件 (默认 &lt;SN&gt;.cfg)
                </label>
                <input
                  value={form.config_file}
                  onChange={(e) => setForm((f) => ({ ...f, config_file: e.target.value }))}
                  placeholder={form.sn ? `${form.sn}.cfg` : '210235xxx.cfg'}
                  className="w-full px-3 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B] font-mono"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                    版本固件
                  </label>
                  <input
                    value={form.version_file}
                    onChange={(e) => setForm((f) => ({ ...f, version_file: e.target.value }))}
                    className="w-full px-3 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B] font-mono text-[12px]"
                  />
                </div>
                <div>
                  <label className="block text-[12px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                    补丁文件
                  </label>
                  <input
                    value={form.patch_file}
                    onChange={(e) => setForm((f) => ({ ...f, patch_file: e.target.value }))}
                    className="w-full px-3 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B] font-mono text-[12px]"
                  />
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="px-4 py-1.5 rounded-lg text-[13px] border border-[#D1D5DB] dark:border-[#334155] cursor-pointer"
              >
                取消
              </button>
              <button
                type="button"
                onClick={saveDevice}
                className="px-4 py-1.5 rounded-lg text-[13px] bg-[#E8832A] text-white hover:bg-[#C2410C] cursor-pointer"
              >
                保存设备
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Scan configuration/ Modal */}
      {scanOpen && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50">
          <div className="bg-white dark:bg-[#161D26] border border-[#E5E7EB] dark:border-[#263140] rounded-xl w-full max-w-2xl p-5 space-y-3 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-[15px] font-bold">扫描 configuration 目录</h3>
              <button
                type="button"
                onClick={() => setScanOpen(false)}
                className="p-1 rounded hover:bg-[#F3F4F6] dark:hover:bg-[#1E293B] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-[12px] text-[#6B7280] dark:text-[#94A3B8]">
              只识别 <span className="font-mono">.cfg</span> 文件（跳过 <span className="font-mono">end_</span>{' '}
              归档）：SN 取文件名去掉后缀，设备名取 SN 后 6 位，配置文件为{' '}
              <span className="font-mono">&lt;SN&gt;.cfg</span>。
            </p>
            <div>
              <label className="block text-[12px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                设备型号（可选，不选则不升级）
              </label>
              <select
                value={scanModel}
                onChange={(e) => setScanModel(e.target.value)}
                className="w-full px-3 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B] text-[13px]"
              >
                <option value="">不升级（不指定型号）</option>
                {modelNames.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
              {scanModel && (
                <p className="mt-1 text-[11.5px] text-[#6B7280] dark:text-[#94A3B8]">
                  将套用型号默认版本{' '}
                  <span className="font-mono">
                    {state.config.device_models[scanModel]?.default_version || '--'}
                  </span>
                  ，并按型号执行升级流程。
                </p>
              )}
            </div>

            <div className="border border-[#E5E7EB] dark:border-[#263140] rounded-lg overflow-hidden">
              <div className="max-h-64 overflow-y-auto">
                <table className="w-full text-[12.5px]">
                  <thead className="bg-[#F8FAFC] dark:bg-[#0F141B] text-[#6B7280] dark:text-[#94A3B8] sticky top-0">
                    <tr>
                      <th className="text-left px-3 py-2 font-medium">设备名称</th>
                      <th className="text-left px-3 py-2 font-medium">SN</th>
                      <th className="text-left px-3 py-2 font-medium">配置文件</th>
                      <th className="text-right px-3 py-2 font-medium">状态</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9] dark:divide-[#1E293B]">
                    {scanLoading ? (
                      <tr>
                        <td colSpan={4} className="px-3 py-8 text-center text-[#94A3B8]">
                          正在扫描 configuration/...
                        </td>
                      </tr>
                    ) : !scanResult || scanResult.candidates.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="px-3 py-8 text-center text-[#94A3B8]">
                          未发现可导入的 .cfg 配置文件
                        </td>
                      </tr>
                    ) : (
                      scanResult.candidates.map((c) => (
                        <tr key={c.sn}>
                          <td className="px-3 py-2 font-semibold">{c.device_name}</td>
                          <td className="px-3 py-2 font-mono">{c.sn}</td>
                          <td className="px-3 py-2 font-mono">{c.config_file}</td>
                          <td className="px-3 py-2 text-right">
                            {c.exists ? (
                              <span className="px-1.5 py-0.5 rounded bg-[#F3F4F6] dark:bg-[#1E293B] text-[#6B7280] dark:text-[#94A3B8] text-[10.5px]">
                                已存在，跳过
                              </span>
                            ) : (
                              <span className="px-1.5 py-0.5 rounded bg-[#ECFDF5] dark:bg-[#0F2E22] text-[#15803D] dark:text-[#4ADE80] text-[10.5px]">
                                待新增
                              </span>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <span className="text-[12px] text-[#6B7280] dark:text-[#94A3B8]">
                {scanResult
                  ? `共 ${scanResult.total} 个配置，可新增 ${scanResult.pending} 台，跳过 ${scanResult.total - scanResult.pending} 台`
                  : '--'}
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setScanOpen(false)}
                  className="px-4 py-1.5 rounded-lg text-[13px] border border-[#D1D5DB] dark:border-[#334155] cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={scanLoading || !scanResult || scanResult.pending === 0}
                  onClick={() => void importScanned()}
                  className="px-4 py-1.5 rounded-lg text-[13px] bg-[#E8832A] text-white hover:bg-[#C2410C] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                >
                  导入 {scanResult?.pending ?? 0} 台
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Paste SN Modal */}
      {pasteOpen && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50">
          <div className="bg-white dark:bg-[#161D26] border border-[#E5E7EB] dark:border-[#263140] rounded-xl w-full max-w-lg p-5 space-y-3 shadow-2xl">
            <h3 className="text-[15px] font-bold">粘贴 SN 批量创建设备</h3>
            <p className="text-[12px] text-[#6B7280] dark:text-[#94A3B8]">
              每行一条，支持「设备名 SN」或纯「SN」格式。
            </p>
            <div>
              <label className="block text-[12px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                统一关联型号
              </label>
              <select
                value={pasteModel}
                onChange={(e) => setPasteModel(e.target.value)}
                className="w-full px-3 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B] text-[13px]"
              >
                {modelNames.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
            <textarea
              rows={6}
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              placeholder={'SW-ACC-02 210235A3J6H208000041\n210235A3J6H208000042'}
              className="w-full px-3 py-2 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B] font-mono text-[12.5px]"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPasteOpen(false)}
                className="px-4 py-1.5 rounded-lg text-[13px] border border-[#D1D5DB] dark:border-[#334155] cursor-pointer"
              >
                取消
              </button>
              <button
                type="button"
                onClick={handlePasteSn}
                className="px-4 py-1.5 rounded-lg text-[13px] bg-[#E8832A] text-white hover:bg-[#C2410C] cursor-pointer"
              >
                批量导入
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Inline Monaco .cfg Editor Modal */}
      {cfgModal.open && (
        <div className="fixed inset-0 bg-black/55 flex items-center justify-center p-4 z-50">
          <div className="bg-white dark:bg-[#161D26] border border-[#E5E7EB] dark:border-[#263140] rounded-xl w-full max-w-4xl h-[80vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-5 py-3 border-b border-[#E5E7EB] dark:border-[#263140] flex items-center justify-between">
              <span className="font-mono text-[14px] font-bold">
                configuration/{cfgModal.filename}
              </span>
              <button
                type="button"
                onClick={() => setCfgModal((p) => ({ ...p, open: false }))}
                className="p-1 rounded hover:bg-[#F3F4F6] dark:hover:bg-[#1E293B] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 min-h-0 p-3">
              <MonacoCodeEditor
                value={cfgModal.content}
                onChange={(val) => setCfgModal((p) => ({ ...p, content: val }))}
                language="ini"
                height="100%"
                theme={theme}
              />
            </div>
            <div className="px-5 py-3 border-t border-[#E5E7EB] dark:border-[#263140] flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCfgModal((p) => ({ ...p, open: false }))}
                className="px-4 py-1.5 rounded-lg text-[13px] border border-[#D1D5DB] dark:border-[#334155] cursor-pointer"
              >
                关闭
              </button>
              <button
                type="button"
                onClick={saveCfgFile}
                className="px-4 py-1.5 rounded-lg text-[13px] bg-[#E8832A] text-white hover:bg-[#C2410C] cursor-pointer"
              >
                保存到磁盘
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
