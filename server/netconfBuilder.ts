export const BASE_NS = 'urn:ietf:params:xml:ns:netconf:base:1.0';
export const H3C_BASE_NS = 'http://www.h3c.com/netconf/base:1.0';
export const H3C_DATA_NS = 'http://www.h3c.com/netconf/data:1.0';
export const H3C_CONFIG_NS = 'http://www.h3c.com/netconf/config:1.0';
export const H3C_ACTION_NS = 'http://www.h3c.com/netconf/action:1.0';

export const ERROR_TAG_CN: Record<string, string> = {
  'in-use': '锁被占用（目标配置数据库已被锁定）',
  'invalid-value': '取值非法（配置对象不存在或参数越界）',
  'too-big': '报文过大，设备拒绝处理',
  'missing-attribute': '缺少必需的属性',
  'bad-attribute': '属性值非法或属性不被支持',
  'unknown-attribute': '未知属性（本设备不支持）',
  'missing-element': '缺少必需的元素',
  'bad-element': '元素值非法或元素不被支持',
  'unknown-element': '未知元素（模块/表/列名有误，或命名空间不对）',
  'unknown-namespace': '未知命名空间（多半是用了 IETF YANG 而非 H3C 私有命名空间）',
  'access-denied': '权限不足（用户角色不够，需 network-admin）',
  'lock-denied': '加锁失败，锁已被其他会话持有',
  'resource-denied': '资源不足，设备拒绝执行',
  'rollback-failed': '回滚失败',
  'data-exist': '配置对象已存在（create 操作遇已存在对象）',
  'data-missing': '配置对象不存在（delete/merge 操作遇缺失对象）',
  'operation-not-supported': '本设备不支持该操作',
  'operation-failed': '操作执行失败',
  'partial-operation': '部分配置下发失败',
  'malformed-message': '报文格式错误',
};

function escXml(val: string): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export interface BuildRpcInput {
  op:
    | 'get-config'
    | 'get-bulk-config'
    | 'get'
    | 'get-bulk'
    | 'edit-config'
    | 'cli-exec'
    | 'cli-config'
    | 'save-point-create'
    | 'save-point-rollback'
    | 'get-sessions'
    | 'list-schemas';
  source?: 'running' | 'candidate';
  target?: 'running' | 'candidate';
  defaultOp?: 'merge' | 'replace' | 'none';
  errorOpt?: 'rollback-on-error' | 'stop-on-error' | 'continue-on-error';
  testOption?: 'test-then-set' | 'set' | 'test-only';
  namespaceMode?: 'shared' | 'specific';
  moduleName?: string;
  tableName?: string;
  columns?: string;
  count?: string;
  editXml?: string;
  cliCommands?: string;
  savePointId?: string;
  messageId?: number;
}

export function buildNetconfRpc(input: BuildRpcInput): string {
  const msgId = input.messageId || 101;
  const nsMode = input.namespaceMode || 'shared';
  const mod = (input.moduleName || '').trim();
  const tbl = (input.tableName || '').trim();
  const cols = (input.columns || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const buildFilterInner = (baseNs: string): string => {
    if (!mod) return '';
    const countAttr = input.count ? ` h3c:count="${escXml(input.count)}"` : '';
    const modNs = nsMode === 'specific' ? `${baseNs}-${mod}` : '';
    const colXml = cols.map((c) => `          <${escXml(c)}/>`).join('\n');
    const tblXml = tbl
      ? `        <${escXml(tbl)}${countAttr}>\n${colXml ? colXml + '\n' : ''}        </${escXml(tbl)}>`
      : '';
    if (nsMode === 'specific') {
      return `      <${escXml(mod)} xmlns="${modNs}">\n${tblXml ? tblXml + '\n' : ''}      </${escXml(mod)}>`;
    }
    return `      <top xmlns="${baseNs}">\n        <${escXml(mod)}>\n${tblXml ? tblXml + '\n' : ''}        </${escXml(mod)}>\n      </top>`;
  };

  let body = '';
  switch (input.op) {
    case 'get-config':
    case 'get-bulk-config': {
      const inner = buildFilterInner(H3C_CONFIG_NS);
      const filterBlock = inner ? `\n    <filter type="subtree">\n${inner}\n    </filter>` : '';
      body = `  <${input.op}>\n    <source><${input.source || 'running'}/></source>${filterBlock}\n  </${input.op}>`;
      break;
    }
    case 'get':
    case 'get-bulk': {
      const inner = buildFilterInner(H3C_DATA_NS);
      const filterBlock = inner ? `\n    <filter type="subtree">\n${inner}\n    </filter>` : '';
      body = `  <${input.op}>${filterBlock}\n  </${input.op}>`;
      break;
    }
    case 'edit-config': {
      const xmlContent =
        (input.editXml || '').trim() ||
        `<top xmlns="${H3C_CONFIG_NS}">\n  <Ifmgr>\n    <Interfaces>\n      <Interface nc:operation="merge">\n        <IfIndex>1</IfIndex>\n        <Description>Managed-by-ZTP</Description>\n      </Interface>\n    </Interfaces>\n  </Ifmgr>\n</top>`;
      body = `  <edit-config>
    <target><${input.target || 'running'}/></target>
    <default-operation>${input.defaultOp || 'merge'}</default-operation>
    <test-option>${input.testOption || 'test-then-set'}</test-option>
    <error-option>${input.errorOpt || 'rollback-on-error'}</error-option>
    <config>
${xmlContent
  .split('\n')
  .map((l) => '      ' + l)
  .join('\n')}
    </config>
  </edit-config>`;
      break;
    }
    case 'cli-exec': {
      const cmds = (input.cliCommands || 'display version').trim();
      body = `  <CLI xmlns="${H3C_ACTION_NS}">
    <Execution>${escXml(cmds)}</Execution>
  </CLI>`;
      break;
    }
    case 'cli-config': {
      const cmds = (input.cliCommands || 'system-view\nsysname SW-CORE-01').trim();
      body = `  <CLI xmlns="${H3C_ACTION_NS}">
    <Configuration>${escXml(cmds)}</Configuration>
  </CLI>`;
      break;
    }
    case 'save-point-create': {
      body = `  <save-point xmlns="${H3C_ACTION_NS}">
    <create/>
  </save-point>`;
      break;
    }
    case 'save-point-rollback': {
      const spId = (input.savePointId || '1').trim();
      body = `  <rollback xmlns="${H3C_ACTION_NS}">
    <save-point>${escXml(spId)}</save-point>
  </rollback>`;
      break;
    }
    case 'get-sessions': {
      body = `  <get>
    <filter type="subtree">
      <netconf-state xmlns="urn:ietf:params:xml:ns:yang:ietf-netconf-monitoring">
        <sessions/>
      </netconf-state>
    </filter>
  </get>`;
      break;
    }
    case 'list-schemas': {
      body = `  <get>
    <filter type="subtree">
      <netconf-state xmlns="urn:ietf:params:xml:ns:yang:ietf-netconf-monitoring">
        <schemas/>
      </netconf-state>
    </filter>
  </get>`;
      break;
    }
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<rpc message-id="${msgId}" xmlns="${BASE_NS}" xmlns:nc="${BASE_NS}" xmlns:h3c="${H3C_BASE_NS}">
${body}
</rpc>
]]>]]>`;
}

export function getDeviceEnableNetconfCli(username = 'netconf', password = 'YourPassword@123'): string {
  return `# H3C Comware V7 开启 NETCONF over SSH 设备侧参考配置
system-view
# 1. 开启 SSH 与 NETCONF 服务（默认端口 830）
ssh server enable
netconf ssh server enable
# 2. 创建拥有 network-admin 权限的 NETCONF 管理账号
local-user ${username} class manage
 password simple ${password}
 service-type ssh
 authorization-attribute user-role network-admin
quit
# 3. VTY 认证方式设为 scheme
line vty 0 63
 authentication-mode scheme
 protocol inbound ssh
quit
save force`;
}
