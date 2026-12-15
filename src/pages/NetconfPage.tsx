import React, { useEffect, useState } from 'react';
import { Copy, Check, Send, Terminal } from 'lucide-react';
import { apiJson } from '../api.ts';
import { MonacoCodeEditor } from '../components/MonacoCode.tsx';
import { SplitPane } from '../components/SplitPane.tsx';
import type { AppState } from '../types.ts';

interface NetconfPageProps {
  state: AppState;
  theme: 'light' | 'dark';
  notify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

type LeftTab =
  | 'query'
  | 'edit'
  | 'cli'
  | 'savepoint'
  | 'transaction'
  | 'raw'
  | 'subscribe';

type RightTab = 'send' | 'reply' | 'hello' | 'history' | 'errors';

export const NetconfPage: React.FC<NetconfPageProps> = ({ state, theme, notify }) => {
  const [host, setHost] = useState('192.168.253.101');
  const [port, setPort] = useState('830');
  const [user, setUser] = useState('netconf');
  const [namespaceMode, setNamespaceMode] = useState<'shared' | 'specific'>('shared');

  const [leftTab, setLeftTab] = useState<LeftTab>('query');
  const [rightTab, setRightTab] = useState<RightTab>('send');

  // Query
  const [queryOp, setQueryOp] = useState<'get-config' | 'get-bulk-config' | 'get' | 'get-bulk'>('get-config');
  const [source, setSource] = useState<'running' | 'candidate'>('running');
  const [moduleName, setModuleName] = useState('Ifmgr');
  const [tableName, setTableName] = useState('Interfaces');
  const [columns, setColumns] = useState('IfIndex,Name');
  const [count, setCount] = useState('');

  // Edit
  const [target, setTarget] = useState<'running' | 'candidate'>('running');
  const [defaultOp, setDefaultOp] = useState<'merge' | 'replace' | 'none'>('merge');
  const [errorOpt, setErrorOpt] = useState<'rollback-on-error' | 'stop-on-error' | 'continue-on-error'>('rollback-on-error');
  const [editXml, setEditXml] = useState(
    `<top xmlns="http://www.h3c.com/netconf/config:1.0">\n  <Ifmgr>\n    <Interfaces>\n      <Interface nc:operation="merge">\n        <IfIndex>1</IfIndex>\n        <Description>ZTP-Managed-Port</Description>\n      </Interface>\n    </Interfaces>\n  </Ifmgr>\n</top>`
  );

  // CLI
  const [cliMode, setCliMode] = useState<'cli-exec' | 'cli-config'>('cli-exec');
  const [cliCommands, setCliCommands] = useState('display version\ndisplay device manuinfo');

  // Savepoint
  const [savePointId, setSavePointId] = useState('1');

  // Raw & Subscription
  const [rawBody, setRawBody] = useState(
    `<rpc message-id="108" xmlns="urn:ietf:params:xml:ns:netconf:base:1.0">\n  <get-sessions/>\n</rpc>\n]]>]]>`
  );
  const [xpathFilter, setXpathFilter] = useState('/Ifmgr/Interfaces');

  // Workspace buffers
  const [rpcXml, setRpcXml] = useState('');
  const [replyXml, setReplyXml] = useState(
    `<?xml version="1.0" encoding="UTF-8"?>\n<rpc-reply message-id="101" xmlns="urn:ietf:params:xml:ns:netconf:base:1.0">\n  <ok/>\n</rpc-reply>\n]]>]]>`
  );
  const [helloXml] = useState(
    `<?xml version="1.0" encoding="UTF-8"?>\n<hello xmlns="urn:ietf:params:xml:ns:netconf:base:1.0">\n  <capabilities>\n    <capability>urn:ietf:params:netconf:base:1.0</capability>\n    <capability>urn:ietf:params:netconf:capability:candidate:1.0</capability>\n    <capability>urn:ietf:params:netconf:capability:rollback-on-error:1.0</capability>\n    <capability>http://www.h3c.com/netconf/capability:1.0</capability>\n  </capabilities>\n</hello>\n]]>]]>`
  );
  const [historyLog, setHistoryLog] = useState<Array<{ time: string; op: string; target: string }>>([]);
  const [deviceCli, setDeviceCli] = useState('');
  const [copied, setCopied] = useState(false);

  const buildRpc = async (overrideOp?: string) => {
    const op =
      overrideOp ||
      (leftTab === 'query'
        ? queryOp
        : leftTab === 'edit'
          ? 'edit-config'
          : leftTab === 'cli'
            ? cliMode
            : leftTab === 'savepoint'
              ? 'save-point-create'
              : leftTab === 'transaction'
                ? 'commit'
                : 'get-sessions');

    if (leftTab === 'raw') {
      setRpcXml(rawBody);
      return;
    }
    if (leftTab === 'subscribe') {
      const subXml = `<rpc message-id="109" xmlns="urn:ietf:params:xml:ns:netconf:base:1.0">\n  <create-subscription xmlns="urn:ietf:params:xml:ns:netconf:notification:1.0">\n    <stream>NETCONF</stream>\n    <filter type="xpath" select="${xpathFilter}"/>\n  </create-subscription>\n</rpc>\n]]>]]>`;
      setRpcXml(subXml);
      return;
    }
    if (leftTab === 'transaction') {
      const txXml = `<rpc message-id="107" xmlns="urn:ietf:params:xml:ns:netconf:base:1.0">\n  <${op}/>\n</rpc>\n]]>]]>`;
      setRpcXml(txXml);
      return;
    }

    const res = await apiJson<{ xml: string }>('/api/netconf/build-rpc', {
      method: 'POST',
      body: JSON.stringify({
        op,
        source,
        target,
        defaultOp,
        errorOpt,
        namespaceMode,
        moduleName,
        tableName,
        columns,
        count,
        editXml,
        cliCommands,
        savePointId,
      }),
    });
    setRpcXml(res.xml);
  };

  useEffect(() => {
    buildRpc().catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leftTab, queryOp, source, moduleName, tableName, columns, count, namespaceMode, target, defaultOp, errorOpt, cliMode, xpathFilter]);

  const handleLoadDeviceCli = async () => {
    const res = await apiJson<{ cli: string }>(
      `/api/netconf/device-cli?user=${encodeURIComponent(user || 'netconf')}`
    );
    setDeviceCli(res.cli);
  };

  const handlePreviewReply = () => {
    const now = new Date().toISOString().replace('T', ' ').slice(11, 19);
    const previewReply =
      leftTab === 'query'
        ? `<?xml version="1.0" encoding="UTF-8"?>\n<rpc-reply message-id="101" xmlns="urn:ietf:params:xml:ns:netconf:base:1.0">\n  <data>\n    <top xmlns="http://www.h3c.com/netconf/data:1.0">\n      <${moduleName}>\n        <${tableName}>\n          <Interface>\n            <IfIndex>1</IfIndex>\n            <Name>GigabitEthernet1/0/1</Name>\n          </Interface>\n        </${tableName}>\n      </${moduleName}>\n    </top>\n  </data>\n</rpc-reply>\n]]>]]>`
        : `<?xml version="1.0" encoding="UTF-8"?>\n<rpc-reply message-id="101" xmlns="urn:ietf:params:xml:ns:netconf:base:1.0">\n  <ok/>\n</rpc-reply>\n]]>]]>`;
    setReplyXml(previewReply);
    setRightTab('reply');
    setHistoryLog((h) => [{ time: now, op: leftTab, target: `${host}:${port}` }, ...h].slice(0, 30));
    notify('已生成标准 H3C RPC 报文与示例回执', 'success');
  };

  const activeXmlValue =
    rightTab === 'send'
      ? rpcXml
      : rightTab === 'reply'
        ? replyXml
        : helloXml;

  const leftTabs: Array<{ key: LeftTab; label: string }> = [
    { key: 'query', label: '查询' },
    { key: 'edit', label: 'edit-config' },
    { key: 'cli', label: 'CLI' },
    { key: 'savepoint', label: '配置/回滚' },
    { key: 'transaction', label: '事务' },
    { key: 'raw', label: '原始 RPC' },
    { key: 'subscribe', label: '订阅' },
  ];

  return (
    <div className="h-[calc(100vh-110px)] flex flex-col gap-3 min-h-[560px]">
      {/* Compact Top Connection Bar */}
      <section className="bg-white dark:bg-[#161D26] border border-[#E5E7EB] dark:border-[#263140] rounded-xl p-3.5 shrink-0 space-y-2.5">
        <div className="flex flex-wrap items-center gap-2.5 text-[12.5px]">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#ECFDF5] dark:bg-[#0F2E22] text-[#15803D] dark:text-[#4ADE80] font-medium">
            <span className="w-2 h-2 rounded-full bg-[#10B981]" />
            RFC 6241 / Comware V7
          </span>

          <div className="flex items-center gap-1.5">
            <span className="text-[#6B7280] dark:text-[#94A3B8]">主机:</span>
            <input
              value={host}
              onChange={(e) => setHost(e.target.value)}
              className="w-36 px-2.5 py-1 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B] font-mono"
            />
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-[#6B7280] dark:text-[#94A3B8]">端口:</span>
            <input
              value={port}
              onChange={(e) => setPort(e.target.value)}
              className="w-16 px-2 py-1 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B] font-mono"
            />
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-[#6B7280] dark:text-[#94A3B8]">用户:</span>
            <input
              value={user}
              onChange={(e) => setUser(e.target.value)}
              className="w-24 px-2.5 py-1 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B] font-mono"
            />
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-[#6B7280] dark:text-[#94A3B8]">命名空间:</span>
            <select
              value={namespaceMode}
              onChange={(e) => setNamespaceMode(e.target.value as 'shared' | 'specific')}
              className="px-2 py-1 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B]"
            >
              <option value="shared">共用 (top)</option>
              <option value="specific">模块专用</option>
            </select>
          </div>

          <div className="ml-auto flex items-center gap-2">
            <button
              type="button"
              onClick={handleLoadDeviceCli}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#D1D5DB] dark:border-[#334155] hover:bg-[#F3F4F6] dark:hover:bg-[#1E293B] cursor-pointer"
            >
              <Terminal className="w-3.5 h-3.5" />
              <span>开启设备侧 CLI</span>
            </button>
            <button
              type="button"
              onClick={handlePreviewReply}
              className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-[#E8832A] text-white hover:bg-[#C2410C] font-medium cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              <span>生成并测试回执</span>
            </button>
          </div>
        </div>

        {deviceCli && (
          <pre className="bg-[#0F141B] text-[#E2E8F0] p-2.5 rounded-lg font-mono text-[11.5px] overflow-x-auto">
            {deviceCli}
          </pre>
        )}
      </section>

      {/* 45% / 55% Split IDE Layout */}
      <div className="flex-1 min-h-0">
        <SplitPane
          direction="horizontal"
          initialRatio={0.45}
          minRatio={0.32}
          maxRatio={0.62}
          first={
            <div className="bg-white dark:bg-[#161D26] border border-[#E5E7EB] dark:border-[#263140] rounded-xl flex flex-col h-full min-h-0 overflow-hidden">
              <div className="px-3 py-2 border-b border-[#E5E7EB] dark:border-[#263140] flex flex-wrap gap-1 shrink-0">
                {leftTabs.map((t) => (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => setLeftTab(t.key)}
                    className={`px-2.5 py-1 rounded-md text-[12px] cursor-pointer transition-colors ${
                      leftTab === t.key
                        ? 'bg-[#E8832A] text-white font-semibold'
                        : 'text-[#6B7280] dark:text-[#94A3B8] hover:bg-[#F3F4F6] dark:hover:bg-[#1E293B]'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto p-4 text-[13px] space-y-3">
                {leftTab === 'query' && (
                  <div className="space-y-3">
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[12px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                          操作类型
                        </label>
                        <select
                          value={queryOp}
                          onChange={(e) => setQueryOp(e.target.value as typeof queryOp)}
                          className="w-full px-2.5 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B]"
                        >
                          <option value="get-config">get-config</option>
                          <option value="get-bulk-config">get-bulk-config</option>
                          <option value="get">get</option>
                          <option value="get-bulk">get-bulk</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[12px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                          数据仓
                        </label>
                        <select
                          value={source}
                          onChange={(e) => setSource(e.target.value as 'running' | 'candidate')}
                          className="w-full px-2.5 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B]"
                        >
                          <option value="running">running</option>
                          <option value="candidate">candidate</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[12px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                          模块名 (Module)
                        </label>
                        <input
                          value={moduleName}
                          onChange={(e) => setModuleName(e.target.value)}
                          className="w-full px-2.5 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B] font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[12px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                          表名 (Table)
                        </label>
                        <input
                          value={tableName}
                          onChange={(e) => setTableName(e.target.value)}
                          className="w-full px-2.5 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B] font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[12px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                          列 (逗号分隔)
                        </label>
                        <input
                          value={columns}
                          onChange={(e) => setColumns(e.target.value)}
                          className="w-full px-2.5 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B] font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[12px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                          返回行数 (count)
                        </label>
                        <input
                          value={count}
                          onChange={(e) => setCount(e.target.value)}
                          placeholder="可选"
                          className="w-full px-2.5 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B] font-mono"
                        />
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => buildRpc('get-sessions')}
                        className="px-2.5 py-1 rounded-lg text-[12px] border border-[#D1D5DB] dark:border-[#334155] hover:bg-[#F3F4F6] dark:hover:bg-[#1E293B] cursor-pointer"
                      >
                        生成 get-sessions
                      </button>
                      <button
                        type="button"
                        onClick={() => buildRpc('list-schemas')}
                        className="px-2.5 py-1 rounded-lg text-[12px] border border-[#D1D5DB] dark:border-[#334155] hover:bg-[#F3F4F6] dark:hover:bg-[#1E293B] cursor-pointer"
                      >
                        查看设备 schemas
                      </button>
                    </div>
                  </div>
                )}

                {leftTab === 'edit' && (
                  <div className="space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <div>
                        <label className="block text-[12px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                          目标仓
                        </label>
                        <select
                          value={target}
                          onChange={(e) => setTarget(e.target.value as 'running' | 'candidate')}
                          className="w-full px-2 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B]"
                        >
                          <option value="running">running</option>
                          <option value="candidate">candidate</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[12px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                          缺省操作
                        </label>
                        <select
                          value={defaultOp}
                          onChange={(e) => setDefaultOp(e.target.value as typeof defaultOp)}
                          className="w-full px-2 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B]"
                        >
                          <option value="merge">merge</option>
                          <option value="replace">replace</option>
                          <option value="none">none</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[12px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                          错误策略
                        </label>
                        <select
                          value={errorOpt}
                          onChange={(e) => setErrorOpt(e.target.value as typeof errorOpt)}
                          className="w-full px-2 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B]"
                        >
                          <option value="rollback-on-error">rollback-on-error</option>
                          <option value="stop-on-error">stop-on-error</option>
                          <option value="continue-on-error">continue-on-error</option>
                        </select>
                      </div>
                    </div>
                    <textarea
                      rows={8}
                      value={editXml}
                      onChange={(e) => setEditXml(e.target.value)}
                      className="w-full p-2.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B] font-mono text-[12px]"
                    />
                    <button
                      type="button"
                      onClick={() => buildRpc('edit-config')}
                      className="px-3.5 py-1.5 rounded-lg text-[12.5px] bg-[#E8832A] text-white hover:bg-[#C2410C] cursor-pointer"
                    >
                      刷新 edit-config 报文
                    </button>
                  </div>
                )}

                {leftTab === 'cli' && (
                  <div className="space-y-3">
                    <div className="flex flex-wrap gap-4">
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="radio"
                          checked={cliMode === 'cli-exec'}
                          onChange={() => setCliMode('cli-exec')}
                          className="accent-[#E8832A]"
                        />
                        <span>Execution (视图查询)</span>
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="radio"
                          checked={cliMode === 'cli-config'}
                          onChange={() => setCliMode('cli-config')}
                          className="accent-[#E8832A]"
                        />
                        <span>Configuration (系统配置)</span>
                      </label>
                    </div>
                    <textarea
                      rows={6}
                      value={cliCommands}
                      onChange={(e) => setCliCommands(e.target.value)}
                      className="w-full p-2.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B] font-mono text-[12px]"
                    />
                    <button
                      type="button"
                      onClick={() => buildRpc(cliMode)}
                      className="px-3.5 py-1.5 rounded-lg text-[12.5px] bg-[#E8832A] text-white hover:bg-[#C2410C] cursor-pointer"
                    >
                      刷新 CLI RPC
                    </button>
                  </div>
                )}

                {leftTab === 'savepoint' && (
                  <div className="space-y-3">
                    <div>
                      <label className="block text-[12px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                        Save-Point ID
                      </label>
                      <input
                        value={savePointId}
                        onChange={(e) => setSavePointId(e.target.value)}
                        className="px-3 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B] font-mono w-32"
                      />
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => buildRpc('save-point-create')}
                        className="px-3 py-1.5 rounded-lg text-[12.5px] bg-[#E8832A] text-white hover:bg-[#C2410C] cursor-pointer"
                      >
                        创建配置回滚点
                      </button>
                      <button
                        type="button"
                        onClick={() => buildRpc('save-point-rollback')}
                        className="px-3 py-1.5 rounded-lg text-[12.5px] border border-[#D1D5DB] dark:border-[#334155] cursor-pointer"
                      >
                        回滚至指定点
                      </button>
                    </div>
                  </div>
                )}

                {leftTab === 'transaction' && (
                  <div className="space-y-3">
                    <p className="text-[12px] text-[#6B7280] dark:text-[#94A3B8]">
                      Candidate 事务锁定与提交控制（适用于带 candidate 能力集的 Comware 设备）。
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {(['lock', 'validate', 'commit', 'discard-changes', 'unlock'] as const).map(
                        (tx) => (
                          <button
                            key={tx}
                            type="button"
                            onClick={() => {
                              setRpcXml(
                                `<rpc message-id="107" xmlns="urn:ietf:params:xml:ns:netconf:base:1.0">\n  <${tx}/>\n</rpc>\n]]>]]>`
                              );
                            }}
                            className="px-3 py-1.5 rounded-lg text-[12px] font-mono border border-[#D1D5DB] dark:border-[#334155] hover:bg-[#F3F4F6] dark:hover:bg-[#1E293B] cursor-pointer"
                          >
                            &lt;{tx}/&gt;
                          </button>
                        )
                      )}
                    </div>
                  </div>
                )}

                {leftTab === 'raw' && (
                  <div className="space-y-3">
                    <label className="block text-[12px] text-[#6B7280] dark:text-[#94A3B8]">
                      自定义原始 NETCONF RPC XML
                    </label>
                    <textarea
                      rows={9}
                      value={rawBody}
                      onChange={(e) => {
                        setRawBody(e.target.value);
                        setRpcXml(e.target.value);
                      }}
                      className="w-full p-2.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B] font-mono text-[12px]"
                    />
                  </div>
                )}

                {leftTab === 'subscribe' && (
                  <div className="space-y-3">
                    <div>
                      <label className="block text-[12px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                        XPath 订阅过滤路径
                      </label>
                      <input
                        value={xpathFilter}
                        onChange={(e) => setXpathFilter(e.target.value)}
                        className="w-full px-3 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F141B] font-mono"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          }
          second={
            <div className="bg-white dark:bg-[#161D26] border border-[#E5E7EB] dark:border-[#263140] rounded-xl flex flex-col h-full min-h-0 overflow-hidden">
              <div className="px-3 py-2 border-b border-[#E5E7EB] dark:border-[#263140] flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div className="flex flex-wrap gap-1 text-[12px]">
                  {([
                    ['send', '发送 RPC'],
                    ['reply', '返回 XML'],
                    ['hello', '能力协商 <hello>'],
                    ['history', `历史流水 (${historyLog.length})`],
                    ['errors', 'error-tag 速查'],
                  ] as const).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setRightTab(key)}
                      className={`px-2.5 py-1 rounded-md cursor-pointer transition-colors ${
                        rightTab === key
                          ? 'bg-[#1E293B] text-white font-semibold'
                          : 'text-[#6B7280] dark:text-[#94A3B8] hover:bg-[#F3F4F6] dark:hover:bg-[#1E293B]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {(rightTab === 'send' || rightTab === 'reply' || rightTab === 'hello') && (
                  <button
                    type="button"
                    onClick={async () => {
                      await navigator.clipboard.writeText(activeXmlValue);
                      setCopied(true);
                      notify('XML 报文已复制', 'success');
                      setTimeout(() => setCopied(false), 1500);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[12px] bg-[#E8832A] text-white hover:bg-[#C2410C] cursor-pointer"
                  >
                    {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copied ? '已复制' : '复制 XML'}</span>
                  </button>
                )}
              </div>

              <div className="flex-1 min-h-0 p-2.5 overflow-auto">
                {rightTab === 'history' ? (
                  <div className="space-y-1.5 text-[12.5px] font-mono">
                    {historyLog.length === 0 ? (
                      <div className="text-center py-10 text-[#94A3B8]">
                        点击右上角「生成并测试回执」后将记录历史操作流水。
                      </div>
                    ) : (
                      historyLog.map((h, i) => (
                        <div
                          key={`${h.time}-${i}`}
                          className="px-3 py-2 rounded-lg bg-[#F8FAFC] dark:bg-[#0F141B] border border-[#E2E8F0] dark:border-[#263140] flex items-center justify-between"
                        >
                          <span className="text-[#E8832A] font-semibold">{h.op}</span>
                          <span className="text-[#6B7280] dark:text-[#94A3B8]">{h.target}</span>
                          <span className="text-[#94A3B8]">{h.time}</span>
                        </div>
                      ))
                    )}
                  </div>
                ) : rightTab === 'errors' ? (
                  <table className="w-full text-[12px]">
                    <thead className="bg-[#F8FAFC] dark:bg-[#0F141B] text-[#6B7280] dark:text-[#94A3B8]">
                      <tr>
                        <th className="py-2 px-3 text-left">error-tag</th>
                        <th className="py-2 px-3 text-left">H3C 故障原因解释</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F1F5F9] dark:divide-[#1E293B]">
                      {Object.entries(state.netconfErrorTags || {}).map(([tag, desc]) => (
                        <tr key={tag}>
                          <td className="py-2 px-3 font-mono font-semibold text-[#E8832A]">
                            {tag}
                          </td>
                          <td className="py-2 px-3">{desc}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <MonacoCodeEditor
                    value={activeXmlValue}
                    language="xml"
                    readOnly
                    height="100%"
                    theme={theme}
                    wordWrap="on"
                  />
                )}
              </div>
            </div>
          }
        />
      </div>
    </div>
  );
};
