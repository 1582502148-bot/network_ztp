import type { DeviceEntry, DeviceModel, ZtpConfig } from './types.ts';

function normalizeField(value: unknown): string {
  if (value === null || value === undefined) return '';
  const s = String(value).trim();
  if (['nan', 'none', 'null', ''].includes(s.toLowerCase())) return '';
  return s;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function templatize(cmd: string, ipe: string, patch: string): string {
  let c = cmd || '';
  if (ipe && c.includes(ipe)) {
    c = c.split(ipe).join('{ipe}');
  }
  if (patch) {
    c = c.replace(new RegExp(escapeRegExp(patch), 'gi'), '{patch}');
  }
  return c;
}

function deriveCombinedCommand(upgradeCmd: string): string {
  const m = upgradeCmd.match(/([A-Za-z0-9_]+:\/)\{ipe\}/);
  const media = m ? m[1] : 'flash:/';
  const patchSeg = `patch ${media}{patch}`;
  let derived = upgradeCmd.replace('{ipe} all main', `{ipe} ${patchSeg} all main`);
  if (derived === upgradeCmd) {
    derived = upgradeCmd.replace('{ipe} main', `{ipe} ${patchSeg} main`);
  }
  return derived;
}

function buildHelpersSource(): string {
  return `def log_message(message):
    """简单的日志函数，将信息输出到标准输出"""
    print("{}{}".format(LOG_PREFIX, message))

def execute_command(command):
    """执行Comware系统命令并返回输出"""
    log_message("执行Comware命令: {}".format(command))
    try:
        cli_obj = comware.CLI(command=command, do_print=False)
        output_lines = cli_obj.get_output()
        output = "\\n".join(output_lines)
        log_message("命令标准输出:\\n{}".format(output))

        error_keywords = ["Error:", "Invalid parameter", "% Unrecognized command", "% Incomplete command"]
        for keyword in error_keywords:
            if keyword in output:
                log_message("命令执行在输出中指示错误: {}".format(keyword))
                return None

        if "Failed" in output:
            if not any(x in output for x in ["DEVICE_NAME", "DEVICE_SERIAL_NUMBER", "MAC_ADDRESS"]):
                log_message("命令执行在输出中指示错误: Failed")
                return None

        return output
    except Exception as e:
        log_message("Comware命令执行期间发生意外错误: {}".format(e))
        return None

def get_device_sn():
    """获取设备序列号"""
    log_message("尝试获取设备SN...")
    output = execute_command("display device manuinfo")
    if output:
        match = re.search(r"DEVICE_SERIAL_NUMBER\\s*:\\s*(\\S+)", output)
        if match:
            sn = match.group(1)
            log_message("成功提取SN: {}".format(sn))
            return sn

        sn_patterns = [
            r"(?:Serial Number|序列号|SN)\\s*[:#]\\s*(\\S+)",
            r"\\b([A-Z0-9]{15,})\\b",
            r"\\b(\\d{6}[A-Z]\\d[A-Z]\\d{5}[A-Z])\\b"
        ]
        for pattern in sn_patterns:
            match = re.search(pattern, output)
            if match:
                sn = match.group(1)
                log_message("使用备选模式成功提取SN: {}".format(sn))
                return sn
    return None

def extract_version_token(name):
    """从文件名或版本字符串提取版本号主标记，用于归一化比较。"""
    if not name:
        return ""
    m = re.search(r"(?i)R(\\d+[A-Z0-9]*)", name)
    if m:
        return m.group(1).upper()
    m2 = re.search(r"(\\d+[A-Za-z0-9]*)", name)
    return m2.group(1).upper() if m2 else (name or "").upper()

def get_current_version_info():
    """获取当前设备版本和补丁信息"""
    current_system_version = None
    current_patch_version = None
    version_output = execute_command("display version")
    if version_output:
        slot_release_match = re.search(r"Slot \\d+:\\s*(?:\\n.*?)*Release Version\\s*:\\s*\\S+-(\\w+)", version_output, re.MULTILINE)
        if slot_release_match:
            current_system_version = slot_release_match.group(1)
        else:
            comware_release_match = re.search(r"H3C Comware Software, Version \\S+, Release (\\S+)", version_output)
            if comware_release_match:
                current_system_version = comware_release_match.group(1)

        slot_patch_match = re.search(r"Slot \\d+:\\s*(?:\\n.*?)*Patch Version\\s*:\\s*(\\S+)", version_output, re.MULTILINE)
        if slot_patch_match:
            current_patch_version = slot_patch_match.group(1)
        else:
            patch_image_list_match = re.search(r"Patch image\\(s\\) list:(?:\\n.*?)\\s*flash:/\\S+patch\\S+\\.bin,\\s*version:\\s*(\\S+)", version_output, re.MULTILINE | re.IGNORECASE)
            if patch_image_list_match:
                current_patch_version = patch_image_list_match.group(1)
    return current_system_version, current_patch_version

def cli_raw(command, quiet=False):
    """下发命令串并返回输出文本(不做错误判定)。"""
    try:
        cli_obj = comware.CLI(command=command, do_print=False)
        output_lines = cli_obj.get_output()
        if output_lines is None:
            return ""
        if isinstance(output_lines, (list, tuple)):
            return "\\n".join(output_lines)
        return "{}".format(output_lines)
    except Exception as e:
        if not quiet:
            log_message("命令返回 NULL 或空输出(通常为正常表象): {}".format(e))
        return ""

CONFIRM_ANSWER_TIMES = 6
BOOT_SUCCESS_MARKERS = [
    "decompression completed",
    "passed all examinations",
    "will be used as the main startup",
    "add images to slot",
]

def verify_file_downloaded(local_filename):
    """校验文件是否真实落到 flash"""
    if local_filename.startswith("flash:/"):
        check_name = local_filename[7:]
    elif local_filename.startswith("flash:"):
        check_name = local_filename[6:]
    else:
        check_name = local_filename
    try:
        if check_name in os.listdir("flash:/"):
            return True
    except Exception:
        pass
    try:
        if os.path.isfile("flash:/" + check_name):
            return True
    except Exception:
        pass
    output = cli_raw("dir flash:/{}".format(check_name), quiet=True)
    if output:
        lower_output = output.lower()
        if check_name.lower() in lower_output and not any(
            err in lower_output for err in ["no such file", "doesn't exist", "does not exist", "not found", "找不到"]
        ):
            return True
    return False

def download_file(remote_filename, local_filename):
    """下载文件并校验是否真实落盘；失败时重试，并可选 fallback 到 HTTP"""
    protocols_to_try = [FILE_SERVER_PROTOCOL]
    if FILE_SERVER_PROTOCOL != "http":
        protocols_to_try.append("http")
    for protocol in protocols_to_try:
        for retry in range(3):
            log_message("[尝试 {}/3] 使用 {} 下载 {}".format(retry + 1, protocol, remote_filename))
            try:
                transfer = comware.Transfer(protocol, FILE_SERVER_IP, remote_filename, local_filename)
                transfer_result = transfer.transfer() if hasattr(transfer, "transfer") else True
                try:
                    del transfer
                except Exception:
                    pass
                if transfer_result and verify_file_downloaded(local_filename):
                    return True
            except Exception as e:
                log_message("下载失败: {}".format(e))
            if retry < 2:
                time.sleep(2)
    return False

def answer_confirmations(times=CONFIRM_ANSWER_TIMES):
    collected = []
    for _index in range(times):
        out = cli_raw("Y", quiet=True)
        if out:
            collected.append(out)
    return "\\n".join(collected)

def output_indicates_boot_success(output):
    if not output:
        return False
    lower_output = output.lower()
    return any(marker in lower_output for marker in BOOT_SUCCESS_MARKERS)

def _normalize_boot_output(text):
    return re.sub(r"\\s+", " ", text).strip() if text else ""

def verify_boot_loader_set(ipe_filename, before_output="", ipe_was_present=False):
    output = execute_command("display boot-loader")
    if not output:
        return False
    base = ipe_filename[:-4] if ipe_filename.lower().endswith(".ipe") else ipe_filename
    if base.lower() in output.lower():
        return True
    if ipe_was_present and not verify_file_downloaded("flash:/" + ipe_filename):
        return True
    if before_output and _normalize_boot_output(output) != _normalize_boot_output(before_output):
        return True
    return False

def run_boot_loader(boot_cmd, ipe_filename, reboot_needed):
    before_output = execute_command("display boot-loader") or ""
    ipe_was_present = verify_file_downloaded("flash:/" + ipe_filename)
    variants = [boot_cmd]
    if " all main" in boot_cmd:
        variants.append(boot_cmd.replace(" all main", " slot 1 main"))
    for index, cmd in enumerate(variants):
        if index > 0 and ipe_was_present and not verify_file_downloaded("flash:/" + ipe_filename):
            break
        output = cli_raw(cmd) + "\\n" + answer_confirmations()
        if output_indicates_boot_success(output) or verify_boot_loader_set(ipe_filename, before_output, ipe_was_present):
            if reboot_needed:
                cli_raw(REBOOT_CMD_TEMPLATE)
                answer_confirmations(2)
                sys.exit(0)
            return True
    return verify_boot_loader_set(ipe_filename, before_output, ipe_was_present)

def install_patch(patch_cmd_template, commit_cmd, patch_filename, reboot_needed):
    patch_command = patch_cmd_template.format(patch=patch_filename)
    result = cli_raw(patch_command) + "\\n" + answer_confirmations()
    lower_result = result.lower()
    if "error" in lower_result or "invalid" in lower_result or "failed" in lower_result:
        return False
    cli_raw(commit_cmd)
    answer_confirmations()
    if reboot_needed:
        cli_raw(REBOOT_CMD_TEMPLATE)
        answer_confirmations(2)
        sys.exit(0)
    return True

def download_and_apply_config():
    config_remote_path = CONFIG_DIR + "/" + CONFIG_FILENAME
    config_local_path = "flash:/" + CONFIG_FILENAME
    if not download_file(config_remote_path, config_local_path):
        return False
    cli_raw("startup saved-configuration flash:/" + CONFIG_FILENAME + " main")
    startup_output = cli_raw("display startup", quiet=True)
    return bool(startup_output and CONFIG_FILENAME.lower() in startup_output.lower())

`;
}

export function createZtpScriptContent(
  deviceInfo: Partial<DeviceEntry>,
  modelInfo: Partial<DeviceModel>,
  serverIp = '192.168.1.10',
  configDir = 'configuration'
): string {
  const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
  const deviceSn = normalizeField(deviceInfo.sn);
  const deviceModel = normalizeField(deviceInfo.model);
  const versionFile = normalizeField(deviceInfo.version_file);
  const patchFile = normalizeField(deviceInfo.patch_file);
  const explicitCfg = normalizeField(deviceInfo.config_file);
  const configFile = explicitCfg
    ? explicitCfg.toLowerCase().endsWith('.cfg') || explicitCfg.toLowerCase().endsWith('.txt')
      ? explicitCfg
      : `${explicitCfg}.cfg`
    : deviceSn
      ? `${deviceSn}.cfg`
      : 'default.cfg';

  const upgradeIpeFilename = versionFile;
  const targetSystemVersion = upgradeIpeFilename ? normalizeField(modelInfo.default_version) : '';
  const upgradePatchFilename = patchFile;

  const upgradeCmd = templatize(
    modelInfo.upgrade_command || 'boot-loader file flash:/{ipe} all main',
    upgradeIpeFilename,
    upgradePatchFilename
  );
  const patchCmd = templatize(
    modelInfo.patch_command || 'install activate patch flash:/{patch} all main',
    upgradeIpeFilename,
    upgradePatchFilename
  );
  const rawCombined = modelInfo.upgrade_with_patch_command || '';
  const upgradeWithPatchCmd = rawCombined
    ? templatize(rawCombined, upgradeIpeFilename, upgradePatchFilename)
    : deriveCombinedCommand(upgradeCmd);
  const commitCmd = modelInfo.commit_command || 'install commit';
  const rebootCmd = modelInfo.reboot_command || 'reboot force';

  return `#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
ZTP (Zero Touch Provisioning) 自动化脚本
设备: ${normalizeField(deviceInfo.device_name) || 'Unknown'}
型号: ${deviceModel}
SN: ${deviceSn}
生成时间: ${now}
"""

import os
import re
import sys
import time
import comware

LOG_PREFIX = "ZTP_脚本_PYTHON: "

# --- 设备配置信息 ---
DEVICE_SN = ${JSON.stringify(deviceSn)}
DEVICE_MODEL = ${JSON.stringify(deviceModel)}
TARGET_SYSTEM_VERSION = ${JSON.stringify(targetSystemVersion)}
UPGRADE_IPE_FILENAME = ${JSON.stringify(upgradeIpeFilename)}
UPGRADE_PATCH_FILENAME = ${JSON.stringify(upgradePatchFilename)}
CONFIG_FILENAME = ${JSON.stringify(configFile)}

# 型号管理中的命令模板(运行时按 {ipe}/{patch} 占位符填充)
UPGRADE_CMD_TEMPLATE = ${JSON.stringify(upgradeCmd)}
UPGRADE_WITH_PATCH_CMD_TEMPLATE = ${JSON.stringify(upgradeWithPatchCmd)}
PATCH_CMD_TEMPLATE = ${JSON.stringify(patchCmd)}
COMMIT_CMD_TEMPLATE = ${JSON.stringify(commitCmd)}
REBOOT_CMD_TEMPLATE = ${JSON.stringify(rebootCmd)}

# 服务器配置
FILE_SERVER_IP = os.getenv("ZTP_FILE_SERVER_IP", ${JSON.stringify(serverIp)})
FILE_SERVER_PROTOCOL = "tftp"
CONFIG_DIR = ${JSON.stringify(configDir)}
# ------------------------------

${buildHelpersSource()}def main():
    """主函数"""
    log_message("ZTP Python脚本已启动.")
    log_message("目标设备SN: {}".format(DEVICE_SN))
    log_message("设备型号: {}".format(DEVICE_MODEL))

    need_reboot = False
    current_sn = get_device_sn()
    if current_sn and current_sn != DEVICE_SN:
        log_message("警告: 当前设备SN ({}) 与目标SN ({}) 不匹配".format(current_sn, DEVICE_SN))

    current_system_version, current_patch_version = get_current_version_info()
    target_sys_token = extract_version_token(TARGET_SYSTEM_VERSION)
    cur_sys_token = extract_version_token(current_system_version)
    version_mismatch = bool(UPGRADE_IPE_FILENAME) and bool(cur_sys_token) and cur_sys_token != target_sys_token

    cur_patch_token = extract_version_token(current_patch_version) if current_patch_version else ""
    tgt_patch_token = extract_version_token(UPGRADE_PATCH_FILENAME)
    patch_mismatch = bool(UPGRADE_PATCH_FILENAME) and cur_patch_token != tgt_patch_token

    if version_mismatch:
        log_message("需要升级系统版本: {} -> {}".format(cur_sys_token, target_sys_token))
        if download_file("version/" + UPGRADE_IPE_FILENAME, "flash:/" + UPGRADE_IPE_FILENAME):
            boot_cmd = UPGRADE_CMD_TEMPLATE.format(ipe=UPGRADE_IPE_FILENAME)
            if patch_mismatch and download_file("version/" + UPGRADE_PATCH_FILENAME, "flash:/" + UPGRADE_PATCH_FILENAME):
                boot_cmd = UPGRADE_WITH_PATCH_CMD_TEMPLATE.format(ipe=UPGRADE_IPE_FILENAME, patch=UPGRADE_PATCH_FILENAME)
            if run_boot_loader(boot_cmd, UPGRADE_IPE_FILENAME, False):
                need_reboot = True
    elif patch_mismatch:
        if download_file("version/" + UPGRADE_PATCH_FILENAME, "flash:/" + UPGRADE_PATCH_FILENAME):
            if install_patch(PATCH_CMD_TEMPLATE, COMMIT_CMD_TEMPLATE, UPGRADE_PATCH_FILENAME, False):
                need_reboot = True
    else:
        log_message("系统版本与补丁均为最新，跳过升级")

    if CONFIG_FILENAME:
        if download_and_apply_config():
            need_reboot = True

    if need_reboot:
        execute_command(REBOOT_CMD_TEMPLATE)
        sys.exit(0)

    log_message("无需变更，ZTP脚本执行完成，设备不重启")

if __name__ == "__main__":
    main()
`;
}

export function createUnifiedScriptContent(
  cfg: ZtpConfig,
  serverIp = '192.168.253.251',
  configDir = 'configuration',
  selectedNames?: string[]
): string {
  const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
  const devices = cfg.devices || {};
  const deviceModels = cfg.device_models || {};

  const targetEntries = Object.entries(devices).filter(([name]) =>
    !selectedNames || selectedNames.length === 0 ? true : selectedNames.includes(name)
  );

  const dictEntries: string[] = [];
  for (const [, dev] of targetEntries) {
    const sn = normalizeField(dev.sn);
    if (!sn) continue;
    const model = normalizeField(dev.model);
    const ipe = normalizeField(dev.version_file);
    const patch = normalizeField(dev.patch_file);
    const mi = deviceModels[model] || ({} as Partial<DeviceModel>);
    const targetVersion = ipe ? normalizeField(mi.default_version) : '';

    let configFile = normalizeField(dev.config_file);
    if (!configFile) {
      configFile = `${sn}.cfg`;
    } else if (!configFile.toLowerCase().endsWith('.cfg') && !configFile.toLowerCase().endsWith('.txt')) {
      configFile = `${configFile}.cfg`;
    }

    const upgradeCmd = templatize(mi.upgrade_command || 'boot-loader file flash:/{ipe} all main', ipe, patch);
    const patchCmd = templatize(mi.patch_command || 'install activate patch flash:/{patch} all main', ipe, patch);
    const upgradeWithPatchCmd = mi.upgrade_with_patch_command
      ? templatize(mi.upgrade_with_patch_command, ipe, patch)
      : deriveCombinedCommand(upgradeCmd);
    const commitCmd = mi.commit_command || 'install commit';
    const rebootCmd = mi.reboot_command || 'reboot force';

    dictEntries.push(`    ${JSON.stringify(sn)}: {
        "sn": ${JSON.stringify(sn)},
        "model": ${JSON.stringify(model)},
        "target_version": ${JSON.stringify(targetVersion)},
        "ipe": ${JSON.stringify(ipe)},
        "patch": ${JSON.stringify(patch)},
        "config_file": ${JSON.stringify(configFile)},
        "upgrade_cmd": ${JSON.stringify(upgradeCmd)},
        "upgrade_with_patch_cmd": ${JSON.stringify(upgradeWithPatchCmd)},
        "patch_cmd": ${JSON.stringify(patchCmd)},
        "commit_cmd": ${JSON.stringify(commitCmd)},
        "reboot_cmd": ${JSON.stringify(rebootCmd)}
    }`);
  }

  return `# -*- coding: utf-8 -*-
"""
ZTP 单文件多设备脚本 (SN 字典分发)
生成时间: ${now}
说明: 所有设备共用同一份 scripts/ztp_script.py。运行时读取本机 SN，
      查 DEVICE_CONFIG 字典，下载各自 configuration/<config_file> 并应用，
      同时按决策矩阵处理版本/补丁升级。
"""
import os
import re
import sys
import time
import comware

LOG_PREFIX = "ZTP_统一脚本_PYTHON: "

# --- SN -> 设备配置 字典 ---
DEVICE_CONFIG = {
${dictEntries.join(',\n')}
}

# 服务器配置(由 DHCP option66 决定)
FILE_SERVER_IP = os.getenv("ZTP_FILE_SERVER_IP", ${JSON.stringify(serverIp)})
FILE_SERVER_PROTOCOL = "tftp"
CONFIG_DIR = ${JSON.stringify(configDir)}

DEVICE_SN = ""
DEVICE_MODEL = ""
TARGET_SYSTEM_VERSION = ""
UPGRADE_IPE_FILENAME = ""
UPGRADE_PATCH_FILENAME = ""
CONFIG_FILENAME = ""
UPGRADE_CMD_TEMPLATE = ""
UPGRADE_WITH_PATCH_CMD_TEMPLATE = ""
PATCH_CMD_TEMPLATE = ""
COMMIT_CMD_TEMPLATE = ""
REBOOT_CMD_TEMPLATE = ""
# ------------------------------

${buildHelpersSource()}def get_device_model_identifier():
    """获取设备型号标识符(用于 SN 未命中时的型号兜底匹配)"""
    out = execute_command("display version")
    if out:
        m = re.search(r"^\\s*BOARD TYPE\\s*:\\s*(.+?)(?=\\s*$)", out, re.MULTILINE | re.IGNORECASE)
        if m:
            return m.group(1).strip()
        m = re.search(r"^\\s*Product Type\\s*:\\s*(.+?)(?=\\s*$)", out, re.MULTILINE | re.IGNORECASE)
        if m:
            return m.group(1).strip()
    out2 = execute_command("display device manuinfo")
    if out2:
        m = re.search(r"^\\s*DEVICE_NAME\\s*:\\s*(.+?)(?=\\s*$)", out2, re.MULTILINE | re.IGNORECASE)
        if m:
            return m.group(1).strip()
    return None

def _normalize_cfg(value):
    if value is None:
        return ""
    s = str(value).strip()
    if s.lower() in ("nan", "none", "null"):
        return ""
    return s

def apply_device_config(cfg):
    global DEVICE_SN, DEVICE_MODEL, TARGET_SYSTEM_VERSION, UPGRADE_IPE_FILENAME, UPGRADE_PATCH_FILENAME, CONFIG_FILENAME, UPGRADE_CMD_TEMPLATE, UPGRADE_WITH_PATCH_CMD_TEMPLATE, PATCH_CMD_TEMPLATE, COMMIT_CMD_TEMPLATE, REBOOT_CMD_TEMPLATE
    DEVICE_SN = _normalize_cfg(cfg.get("sn") or cfg.get("device_name"))
    DEVICE_MODEL = _normalize_cfg(cfg.get("model"))
    TARGET_SYSTEM_VERSION = _normalize_cfg(cfg.get("target_version"))
    UPGRADE_IPE_FILENAME = _normalize_cfg(cfg.get("ipe"))
    UPGRADE_PATCH_FILENAME = _normalize_cfg(cfg.get("patch"))
    CONFIG_FILENAME = _normalize_cfg(cfg.get("config_file"))
    UPGRADE_CMD_TEMPLATE = cfg.get("upgrade_cmd", "boot-loader file flash:/{ipe} all main")
    UPGRADE_WITH_PATCH_CMD_TEMPLATE = cfg.get("upgrade_with_patch_cmd", "")
    PATCH_CMD_TEMPLATE = cfg.get("patch_cmd", "install activate patch flash:/{patch} all main")
    COMMIT_CMD_TEMPLATE = cfg.get("commit_cmd", "install commit")
    REBOOT_CMD_TEMPLATE = cfg.get("reboot_cmd", "reboot force")
    log_message("已加载设备配置: model=%s, ipe=%s, patch=%s, config=%s" % (DEVICE_MODEL, UPGRADE_IPE_FILENAME, UPGRADE_PATCH_FILENAME, CONFIG_FILENAME))

def resolve_device_config():
    sn = get_device_sn()
    if not sn:
        log_message("无法获取本机 SN，终止脚本(不应用配置，不重启)")
        return None
    log_message("本机 SN: " + sn)
    cfg = DEVICE_CONFIG.get(sn)
    if cfg is None:
        model = get_device_model_identifier()
        if model:
            for _k, _v in DEVICE_CONFIG.items():
                if _v.get("model", "").lower() == model.lower():
                    log_message("SN 未命中，按型号匹配: %s" % model)
                    cfg = _v
                    break
    if cfg is None:
        log_message("未找到 SN=%s 对应的设备配置，终止脚本(请在设备管理新增该设备)" % sn)
        return None
    return cfg

def main():
    log_message("ZTP 统一脚本已启动.")
    cfg = resolve_device_config()
    if cfg is None:
        return
    apply_device_config(cfg)

    need_reboot = False
    current_system_version, current_patch_version = get_current_version_info()
    target_sys_token = extract_version_token(TARGET_SYSTEM_VERSION)
    cur_sys_token = extract_version_token(current_system_version)
    version_mismatch = bool(UPGRADE_IPE_FILENAME) and bool(cur_sys_token) and cur_sys_token != target_sys_token

    cur_patch_token = extract_version_token(current_patch_version) if current_patch_version else ""
    tgt_patch_token = extract_version_token(UPGRADE_PATCH_FILENAME)
    patch_mismatch = bool(UPGRADE_PATCH_FILENAME) and cur_patch_token != tgt_patch_token

    if version_mismatch:
        if download_file("version/" + UPGRADE_IPE_FILENAME, "flash:/" + UPGRADE_IPE_FILENAME):
            boot_cmd = UPGRADE_CMD_TEMPLATE.format(ipe=UPGRADE_IPE_FILENAME)
            if patch_mismatch and download_file("version/" + UPGRADE_PATCH_FILENAME, "flash:/" + UPGRADE_PATCH_FILENAME):
                boot_cmd = UPGRADE_WITH_PATCH_CMD_TEMPLATE.format(ipe=UPGRADE_IPE_FILENAME, patch=UPGRADE_PATCH_FILENAME)
            if run_boot_loader(boot_cmd, UPGRADE_IPE_FILENAME, False):
                need_reboot = True
    elif patch_mismatch:
        if download_file("version/" + UPGRADE_PATCH_FILENAME, "flash:/" + UPGRADE_PATCH_FILENAME):
            if install_patch(PATCH_CMD_TEMPLATE, COMMIT_CMD_TEMPLATE, UPGRADE_PATCH_FILENAME, False):
                need_reboot = True

    if CONFIG_FILENAME:
        if download_and_apply_config():
            need_reboot = True

    if need_reboot:
        execute_command(REBOOT_CMD_TEMPLATE)
        sys.exit(0)

    log_message("无需变更，ZTP脚本执行完成，设备不重启")

if __name__ == "__main__":
    main()
`;
}
