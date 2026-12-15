import React, { useMemo } from 'react';
import Editor, { DiffEditor, loader } from '@monaco-editor/react';
import * as monaco from 'monaco-editor';
import editorWorker from 'monaco-editor/editor/editor.worker.js?worker';
import jsonWorker from 'monaco-editor/language/json/json.worker.js?worker';
import { X, Columns2, Rows2 } from 'lucide-react';
import type { RecallCompareResult } from '../types.ts';

if (typeof window !== 'undefined') {
  const win = window as unknown as {
    MonacoEnvironment?: { getWorker: (_moduleId: string, label: string) => Worker };
  };
  if (!win.MonacoEnvironment) {
    win.MonacoEnvironment = {
      getWorker(_moduleId: string, label: string) {
        if (label === 'json') {
          return new jsonWorker();
        }
        return new editorWorker();
      },
    };
  }
  loader.config({ monaco });
}

export interface MonacoCodeEditorProps {
  value: string;
  onChange?: (val: string) => void;
  language?: 'python' | 'xml' | 'ini' | 'json' | 'plaintext';
  readOnly?: boolean;
  height?: string | number;
  theme?: 'light' | 'dark';
  minimap?: boolean;
  wordWrap?: 'on' | 'off';
}

export const MonacoCodeEditor: React.FC<MonacoCodeEditorProps> = ({
  value,
  onChange,
  language = 'plaintext',
  readOnly = false,
  height = '420px',
  theme = 'light',
  minimap = false,
  wordWrap = 'off',
}) => {
  const options = useMemo<monaco.editor.IStandaloneEditorConstructionOptions>(
    () => ({
      readOnly,
      minimap: { enabled: minimap },
      fontSize: 13,
      lineHeight: 20,
      fontFamily: '"JetBrains Mono", "Consolas", monospace',
      scrollBeyondLastLine: false,
      automaticLayout: true,
      wordWrap,
      tabSize: 2,
      renderLineHighlight: readOnly ? 'none' : 'line',
      padding: { top: 10, bottom: 10 },
      smoothScrolling: true,
    }),
    [readOnly, minimap, wordWrap]
  );

  return (
    <div className="w-full h-full overflow-hidden rounded-lg border border-[#E5E7EB] dark:border-[#263140] bg-white dark:bg-[#1E1E1E]">
      <Editor
        height={height}
        language={language}
        theme={theme === 'dark' ? 'vs-dark' : 'vs'}
        value={value}
        onChange={(v) => onChange?.(v ?? '')}
        options={options}
        loading={
          <div className="p-4 text-[12px] text-[#6B7280] dark:text-[#94A3B8] font-mono">
            正在加载编辑器内核...
          </div>
        }
      />
    </div>
  );
};

export interface MonacoDiffModalProps {
  open: boolean;
  title: string;
  subtitle?: string;
  originalTitle?: string;
  modifiedTitle?: string;
  original: string;
  modified: string;
  theme?: 'light' | 'dark';
  compareResult?: RecallCompareResult | null;
  onClose: () => void;
}

export const MonacoDiffModal: React.FC<MonacoDiffModalProps> = ({
  open,
  title,
  subtitle,
  originalTitle = '下发基准配置 (configuration/<SN>.cfg)',
  modifiedTitle = '设备回采运行配置 (dis cur)',
  original,
  modified,
  theme = 'light',
  compareResult,
  onClose,
}) => {
  const [renderSideBySide, setRenderSideBySide] = React.useState(true);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-[#0B0F14] flex items-center justify-center p-4">
      <div className="w-full max-w-6xl h-[86vh] bg-white dark:bg-[#161D26] border border-[#E5E7EB] dark:border-[#263140] rounded-xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[#E5E7EB] dark:border-[#263140] flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2.5">
              <h3 className="text-[15px] font-bold text-[#111827] dark:text-[#F1F5F9]">{title}</h3>
              {compareResult && (
                <div className="flex items-center gap-1.5 text-[12px] tabular-nums">
                  <span className="px-2 py-0.5 rounded bg-[#ECFDF5] dark:bg-[#0F2E22] text-[#15803D] dark:text-[#4ADE80] font-medium">
                    命中 {compareResult.matched_count}/{compareResult.issued_count}
                  </span>
                  {compareResult.missing.length > 0 && (
                    <span className="px-2 py-0.5 rounded bg-[#FEF2F2] dark:bg-[#331618] text-[#DC2626] dark:text-[#FCA5A5] font-medium">
                      漏刷 {compareResult.missing.length} 条
                    </span>
                  )}
                  {compareResult.extra_real.length > 0 && (
                    <span className="px-2 py-0.5 rounded bg-[#FFF7ED] dark:bg-[#2F1E10] text-[#C2410C] dark:text-[#FDBA74] font-medium">
                      多余 {compareResult.extra_real.length} 条
                    </span>
                  )}
                </div>
              )}
            </div>
            {subtitle && (
              <p className="text-[12px] text-[#6B7280] dark:text-[#94A3B8] mt-0.5 font-mono">
                {subtitle}
              </p>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setRenderSideBySide((s) => !s)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium border border-[#D1D5DB] dark:border-[#334155] text-[#374151] dark:text-[#CBD5E1] hover:bg-[#F3F4F6] dark:hover:bg-[#1E293B] cursor-pointer"
            >
              {renderSideBySide ? (
                <>
                  <Rows2 className="w-3.5 h-3.5" />
                  <span>切换内联 Diff</span>
                </>
              ) : (
                <>
                  <Columns2 className="w-3.5 h-3.5" />
                  <span>切换双栏 Diff</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-[#6B7280] dark:text-[#94A3B8] hover:bg-[#F3F4F6] dark:hover:bg-[#1E293B] cursor-pointer"
              aria-label="关闭 Diff 弹窗"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Column Titles */}
        {renderSideBySide && (
          <div className="grid grid-cols-2 border-b border-[#E5E7EB] dark:border-[#263140] bg-[#F8FAFC] dark:bg-[#0F141B] text-[12px] font-medium text-[#475569] dark:text-[#94A3B8]">
            <div className="px-4 py-1.5 border-r border-[#E5E7EB] dark:border-[#263140] font-mono truncate">
              {originalTitle}
            </div>
            <div className="px-4 py-1.5 font-mono truncate">{modifiedTitle}</div>
          </div>
        )}

        {/* DiffEditor */}
        <div className="flex-1 min-h-0">
          <DiffEditor
            height="100%"
            language="ini"
            theme={theme === 'dark' ? 'vs-dark' : 'vs'}
            original={original}
            modified={modified}
            options={{
              readOnly: true,
              renderSideBySide,
              minimap: { enabled: false },
              fontSize: 13,
              lineHeight: 20,
              fontFamily: '"JetBrains Mono", "Consolas", monospace',
              scrollBeyondLastLine: false,
              automaticLayout: true,
              ignoreTrimWhitespace: true,
            }}
          />
        </div>
      </div>
    </div>
  );
};
