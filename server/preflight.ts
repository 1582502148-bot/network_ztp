import type { PreflightItem, PreflightResult, ZtpConfig } from './types.ts';

export const PREFLIGHT_BOOTFILE = 'scripts/ztp_script.py';

export function buildPreflightReport(params: {
  config: ZtpConfig;
  tftpRunning: boolean;
  dhcpRunning: boolean;
  scriptExists: boolean;
  scriptMetaServerIp: string;
  resolvedServerIp: string;
  localIps: string[];
  configFiles: string[];
  versionFiles: string[];
}): PreflightResult {
  const {
    config,
    tftpRunning,
    dhcpRunning,
    scriptExists,
    scriptMetaServerIp,
    resolvedServerIp,
    localIps,
    configFiles,
    versionFiles,
  } = params;

  const items: PreflightItem[] = [];

  // 1. TFTP 服务与端口
  const tftpPort = config.tftp?.port || 69;
  if (tftpRunning) {
    items.push({
      level: 'ok',
      text: `TFTP/文件服务运行中（端口 ${tftpPort} / HTTP /tftp 通道就绪）——设备可拉取引导脚本与配置`,
    });
  } else {
    items.push({
      level: 'warn',
      text: `TFTP 服务未启动（配置端口 ${tftpPort}）——设备无法拉取文件，请立即启动`,
      actionKey: 'start_tftp',
      actionLabel: '立即启动',
    });
  }

  // 2. option66 / 脚本文件服务器 IP 一致性
  let metaNote = '';
  const hasMismatch = Boolean(
    scriptMetaServerIp && resolvedServerIp && scriptMetaServerIp !== resolvedServerIp
  );
  if (hasMismatch) {
    metaNote = `；注意 scripts/ 里已生成脚本烤的是 ${scriptMetaServerIp}，与当前 ${resolvedServerIp} 不一致`;
  }
  const t66 = (config.dhcp?.tftp || '').trim();
  if (t66) {
    items.push({
      level: hasMismatch ? 'warn' : 'ok',
      text: `option66 已显式填写：${t66}——FILE_SERVER_IP 与交换机 tftp-server 配置一致${metaNote}`,
      ...(hasMismatch
        ? { actionKey: 'goto_script' as const, actionLabel: '重生成脚本' }
        : {}),
    });
  } else if (resolvedServerIp && resolvedServerIp !== '192.168.1.10') {
    items.push({
      level: hasMismatch ? 'warn' : 'ok',
      text: `option66 留空，脚本回退取当前服务器 IP：${resolvedServerIp}${metaNote}`,
      actionKey: 'sync_ip',
      actionLabel: '同步本机网卡 IP',
    });
  } else {
    items.push({
      level: 'error',
      text: `option66 未填写且无法确定本机地址——脚本将烤成 192.168.1.10 导致 404${metaNote}`,
      actionKey: 'sync_ip',
      actionLabel: '同步本机网卡 IP',
    });
  }

  // 3. 服务器 IP 必须属于真实本机网卡
  const resolvedOnNic = Boolean(resolvedServerIp && localIps.includes(resolvedServerIp));
  const scriptOnNic = !scriptMetaServerIp || localIps.includes(scriptMetaServerIp);
  if (!resolvedOnNic || !scriptOnNic) {
    const invalid = [
      ...(!resolvedOnNic ? [`当前服务器 IP ${resolvedServerIp || '未配置'}`] : []),
      ...(!scriptOnNic ? [`已生成脚本 IP ${scriptMetaServerIp}`] : []),
    ].join('、');
    items.push({
      level: 'error',
      text: `${invalid} 不属于本机网卡（检测到：${localIps.join('、') || '无可用 IPv4'}）——请同步真实网卡 IP 并重新生成脚本`,
      actionKey: 'sync_ip',
      actionLabel: '同步本机网卡 IP',
    });
  }

  // 4. option67 bootfile
  const bf = (config.dhcp?.bootfile || '').trim();
  if (bf === PREFLIGHT_BOOTFILE) {
    items.push({
      level: 'ok',
      text: `启动文件 (option67) = ${PREFLIGHT_BOOTFILE}（正确）`,
    });
  } else {
    items.push({
      level: 'error',
      text: `启动文件 (option67) = ${bf || '空'}——必须与交换机 bootfile-name 一致（推荐 ${PREFLIGHT_BOOTFILE}）`,
      actionKey: 'goto_tftp',
      actionLabel: '去 TFTP/DHCP 核对',
    });
  }

  // 5. 引导脚本文件存在
  if (scriptExists) {
    items.push({
      level: 'ok',
      text: `引导脚本已生成：${PREFLIGHT_BOOTFILE}`,
    });
  } else {
    items.push({
      level: 'warn',
      text: `TFTP 根目录下没有 ${PREFLIGHT_BOOTFILE}——请先生成统一引导脚本`,
      actionKey: 'goto_script',
      actionLabel: '去脚本生成',
    });
  }

  // 6. 配置文件齐备
  const devices = Object.values(config.devices || {});
  const cfgLows = new Set(configFiles.map((n) => n.toLowerCase()));
  const missingCfg: string[] = [];
  let deployedN = 0;

  for (const dev of devices) {
    const cfg = (dev.config_file || '').trim();
    const name = dev.device_name || '?';
    if (!cfg) {
      missingCfg.push(name);
      continue;
    }
    const base = cfg.split(/[\\/]/).pop()!.toLowerCase();
    const stem = base.includes('.') ? base.slice(0, base.lastIndexOf('.')) : base;
    const hasOrig = cfgLows.has(base);
    const hasEnd =
      cfgLows.has(`end_${base}`) ||
      cfgLows.has(`end_${stem}.cfg`) ||
      cfgLows.has(`end_${stem}.txt`);
    if (hasEnd) deployedN += 1;
    if (!hasOrig && !hasEnd) {
      missingCfg.push(name);
    }
  }

  if (devices.length === 0) {
    items.push({
      level: 'idle',
      text: '设备表为空——请先添加待开局设备或加载示例模板',
      actionKey: 'goto_devices',
      actionLabel: '去设备页定位',
    });
  } else if (missingCfg.length === 0) {
    const extra = deployedN > 0 ? `（其中 ${deployedN} 台已开局留档 end_）` : '';
    items.push({
      level: 'ok',
      text: `配置文件齐备：${devices.length} 台设备的配置均在 configuration/ 下${extra}`,
    });
  } else {
    const shown =
      missingCfg.slice(0, 3).join('、') +
      (missingCfg.length > 3 ? ` 等 ${missingCfg.length} 台` : '');
    items.push({
      level: 'error',
      text: `缺失配置文件：${shown}——在 configuration/ 未找到对应 .cfg`,
      actionKey: 'goto_devices',
      actionLabel: '去设备页定位',
    });
  }

  // 7. 版本文件齐备
  const verLows = new Set(versionFiles.map((n) => n.toLowerCase()));
  const missingVer: string[] = [];
  for (const dev of devices) {
    const vf = (dev.version_file || '').trim();
    if (vf) {
      const base = vf.split(/[\\/]/).pop()!.toLowerCase();
      if (!verLows.has(base)) {
        missingVer.push(dev.device_name || '?');
      }
    }
  }
  if (missingVer.length > 0) {
    items.push({
      level: 'warn',
      text: `版本文件缺失：${missingVer.slice(0, 3).join('、')}——请上传 .ipe/.bin 到 version/ 或清空版本字段`,
      actionKey: 'goto_tftp',
      actionLabel: '前往版本库',
    });
  } else {
    items.push({
      level: 'ok',
      text: '版本文件齐备（目录 version/）',
    });
  }

  // 8. DHCP 方案提示
  if (dhcpRunning) {
    items.push({
      level: 'warn',
      text: '内置 DHCP 运行中——若采用汇聚交换机发地址（A 方案），请关闭内置 DHCP 防冲突',
      actionKey: 'stop_dhcp',
      actionLabel: '关闭内置 DHCP',
    });
  } else {
    items.push({
      level: 'idle',
      text: '内置 DHCP 未启动——交换机做 DHCP（A 方案）时正确；改用内置 DHCP 可在右上角直接启动',
    });
  }

  const nErr = items.filter((i) => i.level === 'error').length;
  const nWarn = items.filter((i) => i.level === 'warn').length;
  let summary = '全部通过，可以开局';
  if (nErr > 0) {
    summary = `发现 ${nErr} 项需处理` + (nWarn > 0 ? `，另有 ${nWarn} 项建议关注` : '');
  } else if (nWarn > 0) {
    summary = `基本就绪，${nWarn} 项建议关注`;
  }

  return {
    summary,
    items,
    checked_at: new Date().toISOString(),
  };
}

export function buildSwitchDhcpTemplate(params: {
  pcIp: string;
  gatewayIp: string;
  subnetMask: string;
  networkIp: string;
  bootfile: string;
  poolName?: string;
  vlanId?: string;
}): string {
  const pcIp = params.pcIp || '192.168.253.251';
  const gatewayIp = params.gatewayIp || '192.168.253.1';
  const subnetMask = params.subnetMask || '255.255.255.0';
  const networkIp = params.networkIp || '192.168.253.0';
  const bootfile = params.bootfile || PREFLIGHT_BOOTFILE;
  const poolName = params.poolName || 'ztp';
  const vlanId = params.vlanId || '1';

  return `# H3C Comware V7 汇聚交换机 DHCP 配置模板（A 方案：交换机发地址 + PC 文件服务器）
system-view
# 1. 下联新设备接口地址（默认 VLAN ${vlanId}）
interface Vlan-interface${vlanId}
 ip address ${gatewayIp} ${subnetMask}
quit

# 2. 开启 DHCP 服务
dhcp enable

# 3. ZTP 地址池（确保 option66 与 option67 与工具完全一致）
dhcp server ip-pool ${poolName}
 network ${networkIp} mask ${subnetMask}
 gateway-list ${gatewayIp}
 tftp-server ip-address ${pcIp}
 bootfile-name ${bootfile}
 dns-list 8.8.8.8
quit`;
}
