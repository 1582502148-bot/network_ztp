import React, { useMemo, useRef, useState } from 'react';
import {
  Search,
  Plus,
  Trash2,
  RotateCcw,
  Download,
  Upload,
  FileSpreadsheet,
  Edit3,
  X,
  Save,
} from 'lucide-react';
import { apiJson } from '../api.ts';
import type { AppState, DeviceModel } from '../types.ts';

interface ModelsPageProps {
  state: AppState;
  onStateChange: (next: AppState) => void;
  notify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const EMPTY_MODEL: DeviceModel = {
  series: 'H3C',
  default_version: '',
  upgrade_command: 'boot-loader file flash:/{ipe} all main',
  upgrade_with_patch_command: 'boot-loader file ipe flash:/{ipe} patch flash:/{patch} all main',
  reboot_command: 'reboot force',
  default_patch: '',
  patch_command: 'install activate patch flash:/{patch} all',
  commit_command: 'install commit',
};

export const ModelsPage: React.FC<ModelsPageProps> = ({ state, onStateChange, notify }) => {
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [originalName, setOriginalName] = useState<string | undefined>(undefined);
  const [modelName, setModelName] = useState('');
  const [form, setForm] = useState<DeviceModel>(EMPTY_MODEL);
  const [busy, setBusy] = useState(false);
  const [importingCsv, setImportingCsv] = useState(false);
  const csvInputRef = useRef<HTMLInputElement | null>(null);

  const rows = useMemo(() => {
    const kw = search.trim().toLowerCase();
    return Object.entries(state.config.device_models).filter(([name, m]) => {
      if (!kw) return true;
      return (
        name.toLowerCase().includes(kw) ||
        (m.series || '').toLowerCase().includes(kw) ||
        (m.default_version || '').toLowerCase().includes(kw)
      );
    });
  }, [state.config.device_models, search]);

  const openAdd = () => {
    setOriginalName(undefined);
    setModelName('');
    setForm({ ...EMPTY_MODEL });
    setDrawerOpen(true);
  };

  const openEdit = (name: string, model: DeviceModel) => {
    setOriginalName(name);
    setModelName(name);
    setForm({ ...EMPTY_MODEL, ...model });
    setDrawerOpen(true);
  };

  const saveModel = async () => {
    if (!modelName.trim()) {
      notify('型号名称不能为空', 'error');
      return;
    }
    setBusy(true);
    try {
      const next = await apiJson<AppState>('/api/models', {
        method: 'POST',
        body: JSON.stringify({
          originalName,
          modelName: modelName.trim(),
          modelData: form,
        }),
      });
      onStateChange(next);
      setDrawerOpen(false);
      notify(`已保存型号 ${modelName.trim()}`, 'success');
    } catch (e) {
      notify(String(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  const deleteModel = async (name: string) => {
    try {
      const next = await apiJson<AppState>(`/api/models/${encodeURIComponent(name)}`, {
        method: 'DELETE',
      });
      onStateChange(next);
      setSelected((s) => s.filter((x) => x !== name));
      notify(`已删除型号 ${name}`, 'info');
    } catch (e) {
      notify(String(e), 'error');
    }
  };

  const batchDelete = async () => {
    if (selected.length === 0) return;
    try {
      const next = await apiJson<AppState>('/api/models/batch-delete', {
        method: 'POST',
        body: JSON.stringify({ names: selected }),
      });
      onStateChange(next);
      setSelected([]);
      notify(`已批量删除 ${selected.length} 个型号`, 'info');
    } catch (e) {
      notify(String(e), 'error');
    }
  };

  const resetDefaults = async () => {
    try {
      const next = await apiJson<AppState>('/api/models/reset-defaults', {
        method: 'POST',
        body: '{}',
      });
      onStateChange(next);
      notify('已恢复并合并默认 H3C 型号模板', 'success');
    } catch (e) {
      notify(String(e), 'error');
    }
  };

  const MODEL_TEMPLATE_FALLBACK =
    '\uFEFF' +
    [
      'model_name,series,default_version,default_patch,upgrade_command,upgrade_with_patch_command,patch_command,reboot_command,commit_command',
      '"H3C S5130","H3C","s5130-cmw710-boot-r3507p09.bin","s5130-cmw710-system-patch-r3507p09hs01.bin","boot-loader file flash:/{ipe} main","boot-loader file flash:/{ipe} patch flash:/{patch} main","install activate patch flash:/{patch} all main","reboot force","install commit"',
      '"H3C S6800G","H3C","S6800G-CMW710-R8307P60.ipe","s6800g-cmw710-system-patch-r8307p60hs01.bin","boot-loader file flash:/{ipe} all main","boot-loader file flash:/{ipe} patch flash:/{patch} all main","install activate patch flash:/{patch} all main","reboot force","install commit"',
    ].join('\r\n') +
    '\r\n';

  const triggerCsvDownload = (csvContent: string, filename: string) => {
    const withBom = csvContent.startsWith('\uFEFF') ? csvContent : '\uFEFF' + csvContent;
    const blob = new Blob([withBom], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const exportModelsCsv = () => {
    const header =
      'model_name,series,default_version,default_patch,upgrade_command,upgrade_with_patch_command,patch_command,reboot_command,commit_command';
    const lines = rows.map(([name, m]) =>
      [
        name,
        m.series,
        m.default_version,
        m.default_patch,
        m.upgrade_command,
        m.upgrade_with_patch_command,
        m.patch_command,
        m.reboot_command,
        m.commit_command,
      ]
        .map((v) => `"${String(v || '').replace(/"/g, '""')}"`)
        .join(',')
    );
    triggerCsvDownload([header, ...lines].join('\r\n') + '\r\n', 'ztp_models.csv');
    notify('已导出型号列表 ztp_models.csv', 'success');
  };

  const downloadCsvTemplate = async () => {
    let csvText = MODEL_TEMPLATE_FALLBACK;
    try {
      const resp = await fetch('/api/models/csv-template');
      if (resp.ok) {
        const text = await resp.text();
        const stripped = text.replace(/^\uFEFF/, '').trimStart();
        if (stripped.startsWith('model_name,')) {
          csvText = text;
        }
      }
    } catch {
      // use built-in CSV template fallback
    }
    triggerCsvDownload(csvText, 'ztp_models_template.csv');
    notify('已下载型号 CSV 导入模板', 'success');
  };

  const handleImportCsv = async (file: File) => {
    setImportingCsv(true);
    try {
      const csvText = await file.text();
      const res = await apiJson<{ imported: number; skipped: number; state: AppState }>(
        '/api/models/import-csv',
        {
          method: 'POST',
          body: JSON.stringify({ csvText }),
        }
      );
      onStateChange(res.state);
      notify(`已导入 ${res.imported} 个型号（跳过 ${res.skipped} 行）`, 'success');
    } catch (e) {
      notify(String(e), 'error');
    } finally {
      setImportingCsv(false);
      if (csvInputRef.current) {
        csvInputRef.current.value = '';
      }
    }
  };

  const insertPlaceholder = (
    field: 'upgrade_command' | 'upgrade_with_patch_command' | 'patch_command',
    token: '{ipe}' | '{patch}'
  ) => {
    setForm((prev) => ({
      ...prev,
      [field]: `${prev[field]}${prev[field] && !prev[field].endsWith('/') && !prev[field].endsWith(' ') ? ' ' : ''}${token}`,
    }));
  };

  const allChecked = rows.length > 0 && rows.every(([name]) => selected.includes(name));

  return (
    <div className="space-y-4">
      {/* Top Toolbar: Search left | Actions right */}
      <div className="bg-white dark:bg-[#161D26] border border-[#E5E7EB] dark:border-[#263140] rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="w-4 h-4 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索型号名称 / 系列 / 默认版本..."
              className="pl-9 pr-3 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B] text-[13px] w-64"
            />
          </div>
          <span className="text-[12px] text-[#6B7280] dark:text-[#94A3B8] tabular-nums">
            共 {rows.length} 个型号
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={openAdd}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12.5px] font-medium bg-[#E8832A] text-white hover:bg-[#C2410C] cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>添加型号</span>
          </button>
          <button
            type="button"
            disabled={selected.length === 0}
            onClick={batchDelete}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12.5px] border border-[#D1D5DB] dark:border-[#334155] text-[#DC2626] dark:text-[#FCA5A5] disabled:opacity-40 hover:bg-[#FEF2F2] dark:hover:bg-[#331618] cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>批量删除 ({selected.length})</span>
          </button>
          <button
            type="button"
            onClick={resetDefaults}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12.5px] border border-[#D1D5DB] dark:border-[#334155] hover:bg-[#F3F4F6] dark:hover:bg-[#1E293B] cursor-pointer whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>恢复默认</span>
          </button>
          <button
            type="button"
            onClick={downloadCsvTemplate}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12.5px] border border-[#D1D5DB] dark:border-[#334155] hover:bg-[#F3F4F6] dark:hover:bg-[#1E293B] cursor-pointer whitespace-nowrap"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-[#15803D] dark:text-[#4ADE80]" />
            <span>下载模板</span>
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
            onClick={exportModelsCsv}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12.5px] border border-[#D1D5DB] dark:border-[#334155] hover:bg-[#F3F4F6] dark:hover:bg-[#1E293B] cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>导出 CSV</span>
          </button>
        </div>
      </div>

      {/* 6-Column Core Table (No Horizontal Truncation) */}
      <div className="bg-white dark:bg-[#161D26] border border-[#E5E7EB] dark:border-[#263140] rounded-xl overflow-hidden">
        <table className="w-full text-[13px]">
          <thead className="bg-[#F8FAFC] dark:bg-[#0F141B] text-[#6B7280] dark:text-[#94A3B8] border-b border-[#E5E7EB] dark:border-[#263140]">
            <tr>
              <th className="w-10 px-3 py-2.5 text-center">
                <input
                  type="checkbox"
                  checked={allChecked}
                  onChange={(e) =>
                    setSelected(e.target.checked ? rows.map(([n]) => n) : [])
                  }
                  className="accent-[#E8832A]"
                />
              </th>
              <th className="text-left px-3 py-2.5 font-medium">型号名称</th>
              <th className="text-left px-3 py-2.5 font-medium">系列</th>
              <th className="text-left px-3 py-2.5 font-medium">默认版本</th>
              <th className="text-left px-3 py-2.5 font-medium">默认补丁</th>
              <th className="text-right px-4 py-2.5 font-medium">操作</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#F1F5F9] dark:divide-[#1E293B]">
            {rows.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-[#94A3B8]">
                  未找到匹配的设备型号
                </td>
              </tr>
            ) : (
              rows.map(([name, m]) => {
                const checked = selected.includes(name);
                return (
                  <tr
                    key={name}
                    onDoubleClick={() => openEdit(name, m)}
                    className="hover:bg-[#F8FAFC] dark:hover:bg-[#1E293B] transition-colors cursor-pointer"
                  >
                    <td
                      className="px-3 py-2.5 text-center"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          setSelected((prev) =>
                            e.target.checked
                              ? [...prev, name]
                              : prev.filter((x) => x !== name)
                          )
                        }
                        className="accent-[#E8832A]"
                      />
                    </td>
                    <td className="px-3 py-2.5 font-semibold text-[#111827] dark:text-[#F1F5F9]">
                      {name}
                    </td>
                    <td className="px-3 py-2.5">
                      <span className="px-2 py-0.5 rounded bg-[#F1F5F9] dark:bg-[#0F141B] text-[#475569] dark:text-[#CBD5E1] text-[11.5px] font-mono">
                        {m.series || 'H3C'}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[12px] text-[#475569] dark:text-[#94A3B8]">
                      {m.default_version || '--'}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[12px] text-[#475569] dark:text-[#94A3B8]">
                      {m.default_patch || '--'}
                    </td>
                    <td
                      className="px-4 py-2.5 text-right space-x-2"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => openEdit(name, m)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[12px] text-[#E8832A] hover:bg-[#FFF7ED] dark:hover:bg-[#2F1E10] cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>编辑</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteModel(name)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[12px] text-[#DC2626] dark:text-[#FCA5A5] hover:bg-[#FEF2F2] dark:hover:bg-[#331618] cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>删除</span>
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* 480px Right Slide-Over Drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/45 backdrop-blur-[1px]">
          <div className="w-full max-w-[480px] h-full bg-white dark:bg-[#161D26] border-l border-[#E5E7EB] dark:border-[#263140] shadow-2xl flex flex-col">
            <div className="px-5 py-4 border-b border-[#E5E7EB] dark:border-[#263140] flex items-center justify-between">
              <div>
                <h3 className="text-[15px] font-bold text-[#111827] dark:text-[#F1F5F9]">
                  {originalName ? `编辑型号：${originalName}` : '添加设备型号'}
                </h3>
                <p className="text-[12px] text-[#6B7280] dark:text-[#94A3B8] mt-0.5">
                  配置固件升级命令与占位符模板
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="p-1.5 rounded-lg hover:bg-[#F3F4F6] dark:hover:bg-[#1E293B] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4 text-[13px]">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                    型号名称 *
                  </label>
                  <input
                    value={modelName}
                    onChange={(e) => setModelName(e.target.value)}
                    placeholder="如 H3C S6800G"
                    className="w-full px-3 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B]"
                  />
                </div>
                <div>
                  <label className="block text-[12px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                    系列
                  </label>
                  <input
                    value={form.series}
                    onChange={(e) => setForm((f) => ({ ...f, series: e.target.value }))}
                    className="w-full px-3 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[12px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                  默认版本文件
                </label>
                <input
                  value={form.default_version}
                  onChange={(e) => setForm((f) => ({ ...f, default_version: e.target.value }))}
                  placeholder="如 S6800G-CMW710-R8307P60.ipe"
                  className="w-full px-3 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B] font-mono text-[12.5px]"
                />
              </div>

              <div>
                <label className="block text-[12px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                  默认补丁文件
                </label>
                <input
                  value={form.default_patch}
                  onChange={(e) => setForm((f) => ({ ...f, default_patch: e.target.value }))}
                  placeholder="可选，如 s6800g-patch.bin"
                  className="w-full px-3 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B] font-mono text-[12.5px]"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[12px] text-[#6B7280] dark:text-[#94A3B8]">
                    主升级命令
                  </label>
                  <button
                    type="button"
                    onClick={() => insertPlaceholder('upgrade_command', '{ipe}')}
                    className="px-2 py-0.5 rounded bg-[#FFF7ED] dark:bg-[#2F1E10] text-[#C2410C] dark:text-[#FDBA74] text-[11px] font-mono cursor-pointer"
                  >
                    + 插入 {'{ipe}'}
                  </button>
                </div>
                <textarea
                  rows={2}
                  value={form.upgrade_command}
                  onChange={(e) => setForm((f) => ({ ...f, upgrade_command: e.target.value }))}
                  className="w-full px-3 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B] font-mono text-[12.5px]"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[12px] text-[#6B7280] dark:text-[#94A3B8]">
                    带补丁升级命令
                  </label>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => insertPlaceholder('upgrade_with_patch_command', '{ipe}')}
                      className="px-2 py-0.5 rounded bg-[#FFF7ED] dark:bg-[#2F1E10] text-[#C2410C] dark:text-[#FDBA74] text-[11px] font-mono cursor-pointer"
                    >
                      + {'{ipe}'}
                    </button>
                    <button
                      type="button"
                      onClick={() => insertPlaceholder('upgrade_with_patch_command', '{patch}')}
                      className="px-2 py-0.5 rounded bg-[#EFF6FF] dark:bg-[#13263E] text-[#1D4ED8] dark:text-[#93C5FD] text-[11px] font-mono cursor-pointer"
                    >
                      + {'{patch}'}
                    </button>
                  </div>
                </div>
                <textarea
                  rows={2}
                  value={form.upgrade_with_patch_command}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, upgrade_with_patch_command: e.target.value }))
                  }
                  className="w-full px-3 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B] font-mono text-[12.5px]"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[12px] text-[#6B7280] dark:text-[#94A3B8]">
                    补丁激活命令
                  </label>
                  <button
                    type="button"
                    onClick={() => insertPlaceholder('patch_command', '{patch}')}
                    className="px-2 py-0.5 rounded bg-[#EFF6FF] dark:bg-[#13263E] text-[#1D4ED8] dark:text-[#93C5FD] text-[11px] font-mono cursor-pointer"
                  >
                    + 插入 {'{patch}'}
                  </button>
                </div>
                <input
                  value={form.patch_command}
                  onChange={(e) => setForm((f) => ({ ...f, patch_command: e.target.value }))}
                  className="w-full px-3 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B] font-mono text-[12.5px]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                    重启命令
                  </label>
                  <input
                    value={form.reboot_command}
                    onChange={(e) => setForm((f) => ({ ...f, reboot_command: e.target.value }))}
                    className="w-full px-3 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B] font-mono text-[12.5px]"
                  />
                </div>
                <div>
                  <label className="block text-[12px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                    提交补丁命令
                  </label>
                  <input
                    value={form.commit_command}
                    onChange={(e) => setForm((f) => ({ ...f, commit_command: e.target.value }))}
                    className="w-full px-3 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B] font-mono text-[12.5px]"
                  />
                </div>
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-[#E5E7EB] dark:border-[#263140] flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="px-4 py-1.5 rounded-lg text-[13px] border border-[#D1D5DB] dark:border-[#334155] cursor-pointer"
              >
                取消
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={saveModel}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-[13px] font-medium bg-[#E8832A] text-white hover:bg-[#C2410C] cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>保存型号</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
