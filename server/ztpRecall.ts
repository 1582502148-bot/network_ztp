import type { RecallAccessInfo, RecallCompareResult } from './types.ts';

const SESSION_NOISE: RegExp[] = [
  /^\s*#/,
  /^\s*!/,
  /^\s*\/\//,
  /^\s*$/,
  /^\s*<[^>]*>\s*$/,
  /----\s*more\s*----/i,
  /^\s*display\s+current-configuration/i,
  /^\s*screen-length\s+disable/i,
  /^\s*undo\s+terminal\s+monitor/i,
  /^\s*system-view\s*$/i,
  /^\s*return\s*$/i,
  /^\s*header\s+/i,
  /^\s*save\s/i,
];

const DEFAULT_RUNNING_ONLY: RegExp[] = [
  /^\s*clock\s+/i,
  /^\s*stp\s+/i,
  /^\s*info-center\s+/i,
  /^\s*snmp-agent\s+/i,
  /^\s*local-user\s+/i,
  /^\s*user-interface\s+/i,
  /^\s*password-control\s+/i,
  /^\s*protocol\s+/i,
  /^\s*undo\s+ip\s+https\s+enable/i,
  /^\s*ssh\s+/i,
  /^\s*ntp-service\s+/i,
  /^\s*domain\s+/i,
  /^\s*line\s+(vty|aux|class)\b/i,
  /^\s*telnet\s+server\b/i,
  /^\s*undo\s+telnet\s+server\b/i,
  /^\s*lldp\s+global\s+enable\b/i,
  /^\s*ftp\s+server\b/i,
  /^\s*undo\s+ftp\s+server\b/i,
  /^\s*public-key\b/i,
  /^\s*pki\b/i,
  /^\s*authentication-mode\b/i,
  /^\s*user-role\b/i,
];

const PROMPT_RE = /^[^\S\n]*[<\[][^>\]]*[>\]]/;

function normalizeLine(line: string): string {
  return line.trim().replace(/\r$/, '').replace(/\s+/g, ' ').toLowerCase();
}

function isSessionNoise(line: string): boolean {
  const s = line.trim();
  return SESSION_NOISE.some((pat) => pat.test(s));
}

function isDefaultRunningOnly(line: string): boolean {
  const s = line.trim();
  return DEFAULT_RUNNING_ONLY.some((pat) => pat.test(s));
}

export function normalizeConfigText(text: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of (text || '').split(/\r?\n/)) {
    if (isSessionNoise(raw)) continue;
    const norm = normalizeLine(raw);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    out.push(norm);
  }
  return out;
}

export function extractSysname(text: string): string | null {
  for (const line of (text || '').split(/\r?\n/)) {
    const m = line.match(/^\s*sysname\s+(\S+)/i);
    if (m) return m[1];
  }
  return null;
}

const INTERFACE_RE = /^\s*interface\s+(\S+(?:\s\S+)?)\s*$/;
const UNDO_INTERFACE_RE = /^\s*undo\s+interface\b/;
const IPADDR_RE = /^\s*ip\s+address\s+(\d{1,3}(?:\.\d{1,3}){3})\s+(\d{1,3}(?:\.\d{1,3}){3}|\d{1,2})\s*$/;
const LOCALUSER_RE = /^\s*local-user\s+(\S+)(?:\s+class\s+\S+)?/;
const PASSWORD_RE = /^\s*password\s+(simple|plain|hash|cipher)\s+(\S+)/i;
const SETAUTH_RE = /^\s*set\s+authentication\s+password\s+(simple|cipher)\s+(\S+)/i;
const VTY_RE = /^\s*line\s+vty\b/;
const AUTHMODE_RE = /^\s*authentication-mode\s+(scheme|password|none)/;

export function extractConfigAccess(text: string): RecallAccessInfo {
  const result: RecallAccessInfo = {
    sysname: null,
    ip_candidates: [],
    accounts: [],
    vty_mode: null,
    console_pwd: null,
  };

  let curIface: string | null = null;
  let curUser: string | null = null;
  let inVty = false;

  for (const raw of (text || '').split(/\r?\n/)) {
    const line = raw;
    if (result.sysname === null) {
      const m = line.match(/^\s*sysname\s+(\S+)/i);
      if (m) {
        result.sysname = m[1];
        continue;
      }
    }
    if (UNDO_INTERFACE_RE.test(line)) {
      curIface = null;
      continue;
    }
    const mi = line.match(INTERFACE_RE);
    if (mi) {
      curIface = mi[1];
      continue;
    }
    if (curIface !== null) {
      const mip = line.match(IPADDR_RE);
      if (mip) {
        result.ip_candidates.push({ iface: curIface, ip: mip[1], mask: mip[2] });
        continue;
      }
    }
    const mu = line.match(LOCALUSER_RE);
    if (mu) {
      curUser = mu[1];
      const mp = line.match(PASSWORD_RE);
      if (mp) {
        const kind = mp[1].toLowerCase();
        const isPlain = kind === 'simple' || kind === 'plain';
        result.accounts.push({
          user: curUser,
          pwd: isPlain ? mp[2] : null,
          cipher: !isPlain,
          source: 'local-user',
        });
        curUser = null;
      }
      continue;
    }
    if (curUser !== null) {
      const mp = line.match(PASSWORD_RE);
      if (mp) {
        const kind = mp[1].toLowerCase();
        const isPlain = kind === 'simple' || kind === 'plain';
        result.accounts.push({
          user: curUser,
          pwd: isPlain ? mp[2] : null,
          cipher: !isPlain,
          source: 'local-user',
        });
        curUser = null;
        continue;
      }
    }
    if (VTY_RE.test(line)) {
      inVty = true;
      continue;
    }
    if (inVty) {
      const ma = line.match(AUTHMODE_RE);
      if (ma) {
        result.vty_mode = ma[1];
        inVty = false;
      } else if (line.trim().startsWith('#') || INTERFACE_RE.test(line) || LOCALUSER_RE.test(line)) {
        inVty = false;
      }
    }
    const ms = line.match(SETAUTH_RE);
    if (ms) {
      const isSimple = ms[1].toLowerCase() === 'simple';
      result.console_pwd = {
        pwd: isSimple ? ms[2] : null,
        cipher: !isSimple,
      };
    }
  }
  return result;
}

function cmdMatch(cmd: string, label: string): boolean {
  const a = cmd.trim().toLowerCase();
  const b = label.trim().toLowerCase();
  if (!a || !b) return false;
  return a === b || a.startsWith(b) || b.startsWith(a);
}

export function splitCommandOutputs(
  raw: string,
  commands: string[],
  terminator = '#9999',
  ignoreLabels: string[] = ['screen-length disable', 'undo terminal monitor']
): Record<string, string> {
  const ignore = new Set(ignoreLabels.map((x) => x.trim().toLowerCase()));
  const lines = (raw || '').split(/\r?\n/);
  const bounds: Array<[number, string]> = [];

  lines.forEach((line, idx) => {
    const m = line.match(PROMPT_RE);
    if (m) {
      const label = line.slice(m[0].length).trim();
      if (label && !ignore.has(label.toLowerCase())) {
        bounds.push([idx, label]);
      }
    }
  });

  if (bounds.length === 0) {
    return commands.length > 0 ? { [commands[0]]: (raw || '').trim() } : {};
  }

  const blocks: Record<string, string> = {};
  const order: string[] = [];
  for (let i = 0; i < bounds.length; i++) {
    const [idx, label] = bounds[i];
    if (label === terminator) continue;
    const start = idx + 1;
    const end = i + 1 < bounds.length ? bounds[i + 1][0] : lines.length;
    const text = lines.slice(start, end).join('\n').trim();
    if (!(label in blocks)) {
      blocks[label] = text;
    }
    order.push(label);
  }

  const perCmd: Record<string, string> = {};
  for (const label of order) {
    if (label in perCmd) continue;
    let key = label;
    for (const c of commands) {
      if (cmdMatch(c, label)) {
        key = c;
        break;
      }
    }
    perCmd[key] = blocks[label];
  }
  return perCmd;
}

const CONFIG_HINTS: RegExp[] = [
  /^\s*sysname\s/i,
  /^\s*interface\s/i,
  /^\s*vlan\s/i,
  /^\s*ip\s/i,
  /^\s*route\s/i,
  /^\s*(?:ospf|bgp|isis|rip)\b/i,
  /^\s*acl\s/i,
  /^\s*local-user\s/i,
  /^\s*port\s+link-mode\s/i,
  /^\s*loopback\s/i,
  /^\s*description\s/i,
  /^\s*stp\s/i,
  /^\s*user-interface\s/i,
];

function configScore(text: string): number {
  let score = 0;
  for (const line of (text || '').split(/\r?\n/)) {
    if (CONFIG_HINTS.some((p) => p.test(line))) score += 1;
  }
  return score;
}

export function findConfigBlock(perCmd: Record<string, string>): string {
  for (const [cmd, text] of Object.entries(perCmd)) {
    if (
      text.trim() &&
      (/display\s+current-configuration/i.test(cmd) || /(?:\bdis\b|\bdisplay\b)\s+cur/i.test(cmd))
    ) {
      return text;
    }
  }
  let best = '';
  let bestScore = -1;
  for (const text of Object.values(perCmd)) {
    if (!text.trim()) continue;
    const s = configScore(text);
    if (s > bestScore) {
      best = text;
      bestScore = s;
    }
  }
  if (bestScore > 0) return best;
  for (const text of Object.values(perCmd)) {
    if (text.trim()) return text;
  }
  return '';
}

export function compareConfigs(
  issuedText: string,
  runningText: string,
  expectedSysname: string | null = null
): RecallCompareResult {
  const issued = normalizeConfigText(issuedText);
  const running = normalizeConfigText(runningText);
  const issuedSet = new Set(issued);
  const runningSet = new Set(running);

  const missing = Array.from(issuedSet)
    .filter((x) => !runningSet.has(x))
    .sort();
  const runningOnly = Array.from(runningSet)
    .filter((x) => !issuedSet.has(x))
    .sort();

  const extra_interference = runningOnly.filter((x) => isDefaultRunningOnly(x));
  const extra_real = runningOnly.filter((x) => !isDefaultRunningOnly(x));

  const matched_count = Array.from(issuedSet).filter((x) => runningSet.has(x)).length;
  const running_sysname = extractSysname(runningText);
  const resolvedExpected = expectedSysname || extractSysname(issuedText);

  let identity_ok: boolean | null = null;
  if (resolvedExpected && running_sysname) {
    identity_ok = resolvedExpected.toLowerCase() === running_sysname.toLowerCase();
  }

  return {
    issued_count: issued.length,
    running_count: running.length,
    matched_count,
    missing,
    extra_interference,
    extra_real,
    running_sysname,
    identity_ok,
    expected_sysname: resolvedExpected,
  };
}
