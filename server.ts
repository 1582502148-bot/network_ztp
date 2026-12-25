import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import {
  APP_REPO,
  APP_VERSION,
  DEFAULT_MODELS,
  getLocalIps,
  getNetworkInterfaces,
  probeUdpPort,
  ROOT_DIR,
  TRANSFER_LOG_FILE,
  ZtpStore,
} from './server/store.ts';
import { buildPreflightReport, buildSwitchDhcpTemplate, PREFLIGHT_BOOTFILE } from './server/preflight.ts';
import { createUnifiedScriptContent, createZtpScriptContent } from './server/ztpScriptGen.ts';
import { compareConfigs, extractConfigAccess, findConfigBlock, splitCommandOutputs } from './server/ztpRecall.ts';
import { buildNetconfRpc, ERROR_TAG_CN, getDeviceEnableNetconfCli } from './server/netconfBuilder.ts';
import { archiveDownloadedConfig, TftpServer } from './server/tftpServer.ts';
import type { DeviceEntry, DeviceModel, PortCheckInfo, ZtpConfig } from './server/types.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const isProd = process.env.NODE_ENV === 'production';

const store = new ZtpStore();
let cachedPorts: PortCheckInfo[] = [];

async function refreshPorts(): Promise<PortCheckInfo[]> {
  const [p67, p69] = await Promise.all([
    probeUdpPort(67, 'DHCP', store.dhcpRunning),
    probeUdpPort(store.config.tftp.port || 69, 'TFTP', store.tftpRunning),
  ]);
  cachedPorts = [p67, p69];
  return cachedPorts;
}

function buildStatePayload() {
  const cfgFiles = store.listDirFiles('configuration');
  const verFiles = store.listDirFiles('version');
  const scriptFiles = store.listDirFiles('scripts');
  const resolvedIp = store.getResolvedServerIp();
  const localIps = getLocalIps();
  const scriptMeta = store.getScriptMeta();
  const scriptExists = scriptFiles.some((f) => f.name.toLowerCase() === 'ztp_script.py');

  const preflight = buildPreflightReport({
    config: store.config,
    tftpRunning: store.tftpRunning,
    dhcpRunning: store.dhcpRunning,
    scriptExists,
    scriptMetaServerIp: scriptMeta.server_ip,
    resolvedServerIp: resolvedIp,
    localIps,
    configFiles: cfgFiles.map((f) => f.name),
    versionFiles: verFiles.map((f) => f.name),
  });

  const dispatchBoard = store.getDispatchBoard();
  const pendingConfigCount = cfgFiles.filter(
    (f) => !f.isEndArchive && (f.name.toLowerCase().endsWith('.cfg') || f.name.toLowerCase().endsWith('.txt'))
  ).length;
  const validVersionCount = verFiles.filter((f) =>
    ['.ipe', '.bin', '.pat'].some((ext) => f.name.toLowerCase().endsWith(ext))
  ).length;

  return {
    appVersion: APP_VERSION,
    appRepo: APP_REPO,
    paths: {
      workDir: ROOT_DIR,
      transferLogPath: TRANSFER_LOG_FILE,
    },
    config: store.config,
    recallConfig: store.recallConfig,
    recallResults: store.recallResults,
    services: {
      tftpRunning: store.tftpRunning,
      dhcpRunning: store.dhcpRunning,
      autoRecallRunning: store.autoRecallRunning,
      recallRunning: store.recallRunning,
      autoRecallCounts: store.autoRecallCounts,
      resolvedServerIp: resolvedIp,
      localIps,
      nics: getNetworkInterfaces(),
      ports: cachedPorts,
    },
    metrics: {
      deviceCount: Object.keys(store.config.devices || {}).length,
      pendingDeployCount: dispatchBoard.filter((d) => d.status === '待开局').length,
      deployedCount: dispatchBoard.filter((d) => d.status === '已下发').length,
      missingConfigCount: dispatchBoard.filter((d) => d.missingConfig).length,
      todayDownloads: store.getTodayTransferCount(),
      versionFiles: validVersionCount,
      configFiles: pendingConfigCount,
      healthPct: store.getRecentHealth(100),
    },
    files: {
      scripts: scriptFiles,
      configuration: cfgFiles,
      version: verFiles,
    },
    preflight,
    recentTransfers: store.transfers.slice(0, 8),
    transfers: store.transfers,
    dhcpLeases: store.dhcpLeases,
    dispatchBoard,
    logs: store.logs,
    netconfErrorTags: ERROR_TAG_CN,
  };
}

async function startServer() {
  await refreshPorts();

  const app = express();
  app.use(express.json({ limit: '25mb' }));
  app.use(express.text({ limit: '25mb' }));

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  const broadcast = (type: string, payload: unknown) => {
    const msg = JSON.stringify({ type, payload });
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(msg);
      }
    }
  };

  store.onEvent = (type, payload) => {
    broadcast(type, payload);
  };

  wss.on('connection', (ws) => {
    ws.send(JSON.stringify({ type: 'state:sync', payload: buildStatePayload() }));
  });

  const broadcastState = () => broadcast('state:sync', buildStatePayload());
  const deviceForFilename = (filename: string): Pick<DeviceEntry, 'device_name' | 'sn'> | undefined => {
    const requested = path
      .basename(filename)
      .toLowerCase()
      .replace(/^end_/, '');
    for (const dev of Object.values(store.config.devices)) {
      const sn = (dev.sn || '').toLowerCase();
      const configured = path
        .basename(dev.config_file || '')
        .toLowerCase()
        .replace(/^end_/, '');
      if ((sn && requested.includes(sn)) || (configured && requested === configured)) {
        return { device_name: dev.device_name, sn: dev.sn };
      }
    }
    return undefined;
  };
  const transferSpeed = (bytes: number, elapsedMs: number): string => {
    const bytesPerSecond = Math.round((bytes * 1000) / Math.max(1, elapsedMs));
    if (bytesPerSecond >= 1024 * 1024) return `${(bytesPerSecond / 1024 / 1024).toFixed(2)} MB/s`;
    return `${(bytesPerSecond / 1024).toFixed(1)} KB/s`;
  };

  const tftpServer = new TftpServer({
    rootDir: ROOT_DIR,
    onRunningChange: (running, error) => {
      store.tftpRunning = running;
      if (error) store.addLog('error', `TFTP 服务异常停止: ${error.message}`);
      void refreshPorts().then(broadcastState);
    },
    onRequest: (info) => {
      store.addLog(
        'info',
        `TFTP RRQ ${info.filename} <- ${info.client}:${info.clientPort} (blksize=${info.blksize}, size=${info.total} B)`
      );
    },
    onSuccess: (info) => {
      let archived: string | null = null;
      try {
        archived = archiveDownloadedConfig(ROOT_DIR, info.filename);
      } catch (error) {
        store.addLog(
          'error',
          `配置下载后留档失败: ${info.filename}: ${error instanceof Error ? error.message : String(error)}`
        );
      }
      store.recordTransfer({
        client: info.client,
        filename: info.filename,
        blksize: info.blksize,
        transferred: info.transferred,
        total: info.total,
        progress: '100%',
        speed: transferSpeed(info.transferred, info.elapsedMs),
        status: '传输完成',
        ...deviceForFilename(info.filename),
      });
      store.addLog(
        'success',
        `设备拉取文件成功: ${info.filename} <- ${info.client} (${info.transferred} B)`
      );
      if (archived) store.addLog('info', `配置已下发并留档为 ${archived}，防止重复开局`);
      broadcastState();
    },
    onFailure: (info) => {
      const progress = info.total > 0 ? Math.min(100, Math.round((info.transferred / info.total) * 100)) : 0;
      store.recordTransfer({
        client: info.client,
        filename: info.filename,
        blksize: info.blksize,
        transferred: info.transferred,
        total: info.total,
        progress: `${progress}%`,
        speed: transferSpeed(info.transferred, info.elapsedMs),
        status: `失败 (${info.error})`,
        ...deviceForFilename(info.filename),
      });
      store.addLog('error', `TFTP 传输失败: ${info.filename} <- ${info.client}: ${info.error}`);
      broadcastState();
    },
  });

  const sendState = async (res: express.Response) => {
    await refreshPorts();
    const payload = buildStatePayload();
    broadcast('state:sync', payload);
    res.json(payload);
  };

  // HTTP /tftp/* file serving + transfer log
  app.get('/tftp/:folder/:filename', (req, res) => {
    const folder = req.params.folder;
    if (folder !== 'scripts' && folder !== 'configuration' && folder !== 'version') {
      res.status(404).send('Not found');
      return;
    }
    const safeName = path.basename(req.params.filename);
    const fullPath = path.join(store.getSubdirPath(folder), safeName);
    if (!fs.existsSync(fullPath)) {
      store.recordTransfer({
        client: req.ip || '127.0.0.1',
        filename: `${folder}/${safeName}`,
        blksize: store.config.tftp.blksize || 1468,
        transferred: 0,
        total: 0,
        progress: '0%',
        speed: '0 KB/s',
        status: '失败 (404 文件不存在)',
      });
      store.addLog('warn', `HTTP/TFTP 请求文件不存在: ${folder}/${safeName}`);
      broadcast('state:sync', buildStatePayload());
      res.status(404).send('File not found');
      return;
    }
    const st = fs.statSync(fullPath);
    store.recordTransfer({
      client: req.ip || '127.0.0.1',
      filename: `${folder}/${safeName}`,
      blksize: store.config.tftp.blksize || 1468,
      transferred: st.size,
      total: st.size,
      progress: '100%',
      speed: '12.4 MB/s',
      status: '传输完成',
    });
    store.addLog('success', `设备拉取文件成功: ${folder}/${safeName} (${st.size} B)`);
    broadcast('state:sync', buildStatePayload());
    res.sendFile(fullPath);
  });

  app.get('/api/state', async (_req, res) => {
    await sendState(res);
  });

  app.post('/api/config/save', async (_req, res) => {
    store.persistConfig(store.config);
    store.addLog('success', '已保存配置到 ztp_config.json');
    await sendState(res);
  });

  app.post('/api/config/import', async (req, res) => {
    const incoming = req.body as Partial<ZtpConfig>;
    if (!incoming || typeof incoming !== 'object') {
      res.status(400).json({ error: '无效的 JSON 配置' });
      return;
    }
    store.persistConfig({
      ...store.config,
      ...incoming,
      devices: incoming.devices || store.config.devices,
      device_models: incoming.device_models || store.config.device_models,
      dhcp: { ...store.config.dhcp, ...(incoming.dhcp || {}) },
      tftp: { ...store.config.tftp, ...(incoming.tftp || {}) },
    });
    store.addLog('success', '已导入 ztp_config.json 配置文件');
    await sendState(res);
  });

  // Services: TFTP & DHCP
  app.put('/api/services/config', async (req, res) => {
    const { dhcp, tftp } = req.body || {};
    if (dhcp) store.config.dhcp = { ...store.config.dhcp, ...dhcp };
    if (tftp) store.config.tftp = { ...store.config.tftp, ...tftp };
    store.persistConfig();
    store.addLog('info', '已更新 DHCP / TFTP 服务配置');
    await sendState(res);
  });

  app.post('/api/services/tftp/toggle', async (req, res) => {
    const force = req.body?.running;
    const shouldRun = typeof force === 'boolean' ? force : !tftpServer.isRunning();
    if (shouldRun) {
      const serverIp = store.getResolvedServerIp();
      const localIps = getLocalIps();
      if (!localIps.includes(serverIp)) {
        const message = `TFTP 服务器 IP ${serverIp || '未配置'} 不属于本机网卡（当前：${localIps.join('、') || '无可用 IPv4'}），请先同步本机网卡 IP`;
        store.addLog('error', message);
        res.status(400).json({ error: message });
        return;
      }
    }

    try {
      if (shouldRun) await tftpServer.start(store.config.tftp.port || 69);
      else await tftpServer.stop();
      store.tftpRunning = tftpServer.isRunning();
      store.addLog(
        store.tftpRunning ? 'success' : 'info',
        store.tftpRunning
          ? `TFTP 已启动并监听 UDP ${store.config.tftp.port}（HTTP /tftp/* 为备用通道）`
          : 'TFTP 服务已停止'
      );
      await sendState(res);
    } catch (error) {
      store.tftpRunning = tftpServer.isRunning();
      const err = error as NodeJS.ErrnoException;
      const reason =
        err.code === 'EADDRINUSE'
          ? `UDP ${store.config.tftp.port} 已被其他进程占用`
          : err.code === 'EACCES'
            ? `UDP ${store.config.tftp.port} 权限不足，请以管理员权限运行`
            : err.message || String(error);
      store.addLog('error', `TFTP 启动失败: ${reason}`);
      await refreshPorts();
      broadcastState();
      res.status(500).json({ error: `TFTP 启动失败：${reason}` });
    }
  });

  app.post('/api/services/dhcp/toggle', async (req, res) => {
    const force = req.body?.running;
    store.dhcpRunning = typeof force === 'boolean' ? force : !store.dhcpRunning;
    store.addLog(
      store.dhcpRunning ? 'success' : 'info',
      store.dhcpRunning
        ? `内置 DHCP 服务状态已开启（地址池 ${store.config.dhcp.pool_start}~${store.config.dhcp.pool_end}）`
        : '内置 DHCP 服务已停止'
    );
    await sendState(res);
  });

  app.post('/api/services/sync-nic-ip', async (req, res) => {
    const localIps = getLocalIps();
    const requestedIp = String(req.body?.ip || '').trim();
    const ip = requestedIp || localIps[0] || '';
    if (!ip || !localIps.includes(ip)) {
      const message = `不能同步非本机网卡 IP ${requestedIp || '（空）'}；当前可用：${localIps.join('、') || '无可用 IPv4'}`;
      store.addLog('error', message);
      res.status(400).json({ error: message });
      return;
    }
    store.config.dhcp.server_ip = ip;
    store.config.dhcp.tftp = ip;
    const parts = ip.split('.');
    if (parts.length === 4) {
      const prefix = parts.slice(0, 3).join('.');
      store.config.dhcp.gateway = `${prefix}.1`;
      store.config.dhcp.pool_start = `${prefix}.100`;
      store.config.dhcp.pool_end = `${prefix}.200`;
    }
    store.persistConfig();
    store.addLog('success', `已同步本机网卡 IP 到 option66 与 DHCP 配置: ${ip}`);
    await sendState(res);
  });

  app.post('/api/services/switch-template', (req, res) => {
    const { pcIp, gatewayIp, subnetMask, networkIp, bootfile, poolName, vlanId } = req.body || {};
    const template = buildSwitchDhcpTemplate({
      pcIp: pcIp || store.getResolvedServerIp(),
      gatewayIp: gatewayIp || store.config.dhcp.gateway,
      subnetMask: subnetMask || store.config.dhcp.subnet,
      networkIp: networkIp || '192.168.253.0',
      bootfile: bootfile || store.config.dhcp.bootfile || PREFLIGHT_BOOTFILE,
      poolName,
      vlanId,
    });
    res.json({ template });
  });

  // DHCP Live Lease & Packet Simulation
  app.post('/api/dhcp/simulate-packet', async (req, res) => {
    const mac =
      req.body?.mac ||
      `00:0f:e2:${Math.floor(Math.random() * 90 + 10)}:${Math.floor(Math.random() * 90 + 10)}:${Math.floor(Math.random() * 90 + 10)}`;
    const basePrefix = (store.config.dhcp.pool_start || '192.168.253.100').split('.').slice(0, 3).join('.');
    const lastOctet = 100 + (store.dhcpLeases.length % 100);
    const assignedIp = req.body?.ip || `${basePrefix}.${lastOctet}`;
    const hostname = req.body?.hostname || `H3C-SW-${lastOctet}`;
    const leaseSeconds = Number(store.config.dhcp.lease || 120);

    const stages: Array<'DISCOVER' | 'OFFER' | 'REQUEST' | 'ACK'> = ['DISCOVER', 'OFFER', 'REQUEST', 'ACK'];
    for (const stage of stages) {
      store.addDhcpLeaseEvent({
        mac,
        ip: stage === 'DISCOVER' ? '0.0.0.0' : assignedIp,
        hostname,
        stage,
        leaseSeconds,
      });
    }
    store.addLog('info', `DHCP 租约分配完成: ${mac} -> ${assignedIp} (option66=${store.getResolvedServerIp()})`);
    await sendState(res);
  });

  app.delete('/api/dhcp/leases', async (_req, res) => {
    store.dhcpLeases = [];
    store.addLog('info', '已清空 DHCP 租约表');
    await sendState(res);
  });

  // Simulate TFTP device pull
  app.post('/api/tftp/simulate-pull', async (req, res) => {
    const { deviceName } = req.body || {};
    const dev = store.config.devices[deviceName];
    if (!dev) {
      res.status(404).json({ error: '未找到该设备' });
      return;
    }
    const clientIp = store.recallConfig.ips[dev.device_name] || '192.168.253.101';
    const scriptPath = path.join(store.getSubdirPath('scripts'), 'ztp_script.py');
    const scriptSize = fs.existsSync(scriptPath) ? fs.statSync(scriptPath).size : 14820;

    store.recordTransfer({
      client: clientIp,
      filename: 'scripts/ztp_script.py',
      blksize: store.config.tftp.blksize || 1468,
      transferred: scriptSize,
      total: scriptSize,
      progress: '100%',
      speed: '1.8 MB/s',
      status: '传输完成',
      device_name: dev.device_name,
      sn: dev.sn,
    });

    const resolvedCfg = store.resolveDeviceConfigFile(dev.sn, dev.config_file);
    if (resolvedCfg) {
      const st = fs.statSync(resolvedCfg.path);
      store.recordTransfer({
        client: clientIp,
        filename: `configuration/${resolvedCfg.name}`,
        blksize: store.config.tftp.blksize || 1468,
        transferred: st.size,
        total: st.size,
        progress: '100%',
        speed: '2.4 MB/s',
        status: '传输完成',
        device_name: dev.device_name,
        sn: dev.sn,
      });
      if (!resolvedCfg.name.toLowerCase().startsWith('end_')) {
        const endPath = path.join(store.getSubdirPath('configuration'), `end_${resolvedCfg.name}`);
        fs.renameSync(resolvedCfg.path, endPath);
      }
      store.addLog('success', `设备 ${dev.device_name} (${dev.sn}) 已拉取脚本与配置并留存 end_${resolvedCfg.name}`);
    } else {
      store.recordTransfer({
        client: clientIp,
        filename: `configuration/${dev.config_file || dev.sn + '.cfg'}`,
        blksize: store.config.tftp.blksize || 1468,
        transferred: 0,
        total: 0,
        progress: '0%',
        speed: '0 KB/s',
        status: '失败 (配置文件缺失)',
        device_name: dev.device_name,
        sn: dev.sn,
      });
      store.addLog('error', `设备 ${dev.device_name} 拉取配置失败：configuration/ 下未找到文件`);
    }

    await sendState(res);
  });

  // Device Models CRUD
  app.post('/api/models', async (req, res) => {
    const { originalName, modelName, modelData } = req.body as {
      originalName?: string;
      modelName: string;
      modelData: DeviceModel;
    };
    const name = (modelName || '').trim();
    if (!name) {
      res.status(400).json({ error: '型号名称不能为空' });
      return;
    }
    if (originalName && originalName !== name) {
      delete store.config.device_models[originalName];
    }
    store.config.device_models[name] = modelData;
    store.persistConfig();
    store.addLog('info', `${originalName ? '更新' : '添加'}设备型号: ${name}`);
    await sendState(res);
  });

  app.delete('/api/models/:name', async (req, res) => {
    const name = decodeURIComponent(req.params.name);
    delete store.config.device_models[name];
    store.persistConfig();
    store.addLog('info', `已删除型号: ${name}`);
    await sendState(res);
  });

  app.post('/api/models/batch-delete', async (req, res) => {
    const names: string[] = req.body?.names || [];
    for (const n of names) {
      delete store.config.device_models[n];
    }
    store.persistConfig();
    store.addLog('info', `批量删除型号 ${names.length} 项`);
    await sendState(res);
  });

  app.post('/api/models/reset-defaults', async (_req, res) => {
    store.config.device_models = { ...DEFAULT_MODELS, ...store.config.device_models };
    store.persistConfig();
    store.addLog('info', '已恢复/合并默认 H3C 型号模板');
    await sendState(res);
  });

  // CSV Helper
  const parseCsvRows = (rawText: string): string[][] => {
    const text = String(rawText || '').replace(/^\uFEFF/, '');
    const rows: string[][] = [];
    let row: string[] = [];
    let cell = '';
    let inQuotes = false;

    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (inQuotes) {
        if (ch === '"') {
          if (text[i + 1] === '"') {
            cell += '"';
            i += 1;
          } else {
            inQuotes = false;
          }
        } else {
          cell += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(cell.trim());
        cell = '';
      } else if (ch === '\r') {
        // ignore CR
      } else if (ch === '\n') {
        row.push(cell.trim());
        if (row.some((c) => c !== '')) rows.push(row);
        row = [];
        cell = '';
      } else {
        cell += ch;
      }
    }
    row.push(cell.trim());
    if (row.some((c) => c !== '')) rows.push(row);
    return rows;
  };

  const MODELS_CSV_TEMPLATE =
    '\uFEFF' +
    [
      'model_name,series,default_version,default_patch,upgrade_command,upgrade_with_patch_command,patch_command,reboot_command,commit_command',
      '"H3C S5130","H3C","s5130-cmw710-boot-r3507p09.bin","s5130-cmw710-system-patch-r3507p09hs01.bin","boot-loader file flash:/{ipe} main","boot-loader file flash:/{ipe} patch flash:/{patch} main","install activate patch flash:/{patch} all main","reboot force","install commit"',
      '"H3C S6800G","H3C","S6800G-CMW710-R8307P60.ipe","s6800g-cmw710-system-patch-r8307p60hs01.bin","boot-loader file flash:/{ipe} all main","boot-loader file flash:/{ipe} patch flash:/{patch} all main","install activate patch flash:/{patch} all main","reboot force","install commit"',
    ].join('\r\n') +
    '\r\n';

  const DEVICES_CSV_TEMPLATE =
    '\uFEFF' +
    [
      'device_name,sn,model,version_file,config_file,patch_file',
      '"SW-ACC-01","210235A3J6H208000040","H3C S5130","s5130-cmw710-boot-r3507p09.bin","210235A3J6H208000040.cfg",""',
      '"SW-CORE-01","210235A1B2C309000118","H3C S6800G","S6800G-CMW710-R8307P60.ipe","210235A1B2C309000118.cfg","s6800g-cmw710-system-patch-r8307p60hs01.bin"',
    ].join('\r\n') +
    '\r\n';

  app.get('/api/models/csv-template', (_req, res) => {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="ztp_models_template.csv"');
    res.send(Buffer.from(MODELS_CSV_TEMPLATE, 'utf-8'));
  });

  app.post('/api/models/import-csv', async (req, res) => {
    const csvText = String(req.body?.csvText || '');
    const rows = parseCsvRows(csvText);
    if (rows.length < 2) {
      res.status(400).json({ error: 'CSV 内容为空或缺少数据行' });
      return;
    }

    const headers = rows[0].map((h) => h.toLowerCase().trim());
    const idxOf = (aliases: string[]) => headers.findIndex((h) => aliases.includes(h));

    const nameIdx = idxOf(['model_name', 'model', 'name', '型号名称', '型号']);
    if (nameIdx === -1) {
      res.status(400).json({ error: 'CSV 缺少必填列：model_name（或 型号名称）' });
      return;
    }
    const seriesIdx = idxOf(['series', '系列']);
    const verIdx = idxOf(['default_version', 'version', '默认版本']);
    const patchIdx = idxOf(['default_patch', 'patch', '默认补丁']);
    const upgIdx = idxOf(['upgrade_command', '主升级命令', '升级命令']);
    const upgPatchIdx = idxOf(['upgrade_with_patch_command', '带补丁升级命令']);
    const patchCmdIdx = idxOf(['patch_command', '补丁激活命令', '补丁命令']);
    const rebootIdx = idxOf(['reboot_command', '重启命令']);
    const commitIdx = idxOf(['commit_command', '提交补丁命令']);

    let imported = 0;
    let skipped = 0;

    for (const cols of rows.slice(1)) {
      const modelName = (cols[nameIdx] || '').trim();
      if (!modelName) {
        skipped += 1;
        continue;
      }
      const existing = store.config.device_models[modelName];
      store.config.device_models[modelName] = {
        series: (seriesIdx >= 0 ? cols[seriesIdx] : '') || existing?.series || 'H3C',
        default_version: (verIdx >= 0 ? cols[verIdx] : existing?.default_version) || '',
        default_patch: (patchIdx >= 0 ? cols[patchIdx] : existing?.default_patch) || '',
        upgrade_command:
          (upgIdx >= 0 && cols[upgIdx] ? cols[upgIdx] : existing?.upgrade_command) ||
          'boot-loader file flash:/{ipe} all main',
        upgrade_with_patch_command:
          (upgPatchIdx >= 0 && cols[upgPatchIdx]
            ? cols[upgPatchIdx]
            : existing?.upgrade_with_patch_command) ||
          'boot-loader file ipe flash:/{ipe} patch flash:/{patch} all main',
        patch_command:
          (patchCmdIdx >= 0 && cols[patchCmdIdx] ? cols[patchCmdIdx] : existing?.patch_command) ||
          'install activate patch flash:/{patch} all',
        reboot_command:
          (rebootIdx >= 0 && cols[rebootIdx] ? cols[rebootIdx] : existing?.reboot_command) ||
          'reboot force',
        commit_command:
          (commitIdx >= 0 && cols[commitIdx] ? cols[commitIdx] : existing?.commit_command) ||
          'install commit',
      };
      imported += 1;
    }

    store.persistConfig();
    store.addLog('success', `通过 CSV 导入设备型号 ${imported} 条（跳过 ${skipped} 条）`);
    await refreshPorts();
    const statePayload = buildStatePayload();
    broadcast('state:sync', statePayload);
    res.json({ imported, skipped, state: statePayload });
  });

  app.get('/api/devices/csv-template', (_req, res) => {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="ztp_devices_template.csv"');
    res.send(Buffer.from(DEVICES_CSV_TEMPLATE, 'utf-8'));
  });

  app.post('/api/devices/import-csv', async (req, res) => {
    const csvText = String(req.body?.csvText || '');
    const rows = parseCsvRows(csvText);
    if (rows.length < 2) {
      res.status(400).json({ error: 'CSV 内容为空或缺少数据行' });
      return;
    }

    const headers = rows[0].map((h) => h.toLowerCase().trim());
    const idxOf = (aliases: string[]) => headers.findIndex((h) => aliases.includes(h));

    const nameIdx = idxOf(['device_name', 'name', '设备名称', '设备名']);
    const snIdx = idxOf(['sn', 'serial', '序列号']);
    if (nameIdx === -1 || snIdx === -1) {
      res.status(400).json({ error: 'CSV 缺少必填列：device_name（设备名称）与 sn（序列号）' });
      return;
    }
    const modelIdx = idxOf(['model', 'device_model', '设备型号', '型号', '关联型号']);
    const verIdx = idxOf(['version_file', 'version', '版本文件', '版本固件']);
    const cfgIdx = idxOf(['config_file', 'config', '配置文件']);
    const patchIdx = idxOf(['patch_file', 'patch', '补丁文件']);

    const defaultModel = Object.keys(store.config.device_models)[0] || '';
    let imported = 0;
    let skipped = 0;

    for (const cols of rows.slice(1)) {
      const deviceName = (cols[nameIdx] || '').trim();
      const sn = (cols[snIdx] || '').trim();
      if (!deviceName || !sn) {
        skipped += 1;
        continue;
      }
      const model = (modelIdx >= 0 ? cols[modelIdx] : '').trim() || defaultModel;
      const modelMeta = store.config.device_models[model];
      const versionFile = (verIdx >= 0 ? cols[verIdx] : '').trim() || modelMeta?.default_version || '';
      const configFile = (cfgIdx >= 0 ? cols[cfgIdx] : '').trim() || `${sn}.cfg`;
      const patchFile = (patchIdx >= 0 ? cols[patchIdx] : '').trim() || modelMeta?.default_patch || '';

      store.config.devices[deviceName] = {
        device_name: deviceName,
        sn,
        model,
        version_file: versionFile,
        config_file: configFile,
        patch_file: patchFile,
      };
      imported += 1;
    }

    store.persistConfig();
    store.addLog('success', `通过 CSV 导入设备 ${imported} 台（跳过 ${skipped} 行）`);
    await refreshPorts();
    const statePayload = buildStatePayload();
    broadcast('state:sync', statePayload);
    res.json({ imported, skipped, state: statePayload });
  });

  // Devices CRUD
  app.post('/api/devices', async (req, res) => {
    const { originalName, device } = req.body as {
      originalName?: string;
      device: DeviceEntry;
    };
    const name = (device?.device_name || '').trim();
    if (!name) {
      res.status(400).json({ error: '设备名称不能为空' });
      return;
    }
    if (originalName && originalName !== name) {
      delete store.config.devices[originalName];
    }
    store.config.devices[name] = {
      ...device,
      device_name: name,
      sn: (device.sn || '').trim(),
      config_file: (device.config_file || '').trim() || (device.sn ? `${device.sn.trim()}.cfg` : ''),
    };
    store.persistConfig();
    store.addLog('info', `${originalName ? '更新' : '添加'}设备: ${name} (SN: ${device.sn})`);
    await sendState(res);
  });

  app.delete('/api/devices/:name', async (req, res) => {
    const name = decodeURIComponent(req.params.name);
    const dev = store.config.devices[name];
    if (dev?.sn) {
      store.archiveTransfersForSns([dev.sn]);
      store.restoreEndCfgForSn(dev.sn);
    }
    delete store.config.devices[name];
    store.persistConfig();
    store.addLog('info', `已删除设备: ${name}`);
    await sendState(res);
  });

  app.post('/api/devices/batch-delete', async (req, res) => {
    const names: string[] = req.body?.names || [];
    const sns: string[] = [];
    for (const name of names) {
      const dev = store.config.devices[name];
      if (dev?.sn) {
        sns.push(dev.sn);
        store.restoreEndCfgForSn(dev.sn);
      }
      delete store.config.devices[name];
    }
    if (sns.length) store.archiveTransfersForSns(sns);
    store.persistConfig();
    store.addLog('info', `批量删除设备 ${names.length} 台`);
    await sendState(res);
  });

  app.post('/api/devices/paste-sn', async (req, res) => {
    const { text, model, version_file, patch_file } = req.body || {};
    const lines = String(text || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    let added = 0;
    for (const line of lines) {
      const parts = line.split(/[,\t;\s]+/).filter(Boolean);
      const sn = parts.length >= 2 ? parts[1] : parts[0];
      const name = parts.length >= 2 ? parts[0] : `SW-${sn.slice(-6)}`;
      if (!sn) continue;
      store.config.devices[name] = {
        device_name: name,
        sn,
        model: model || Object.keys(store.config.device_models)[0] || 'H3C S5560',
        version_file: version_file || '',
        config_file: `${sn}.cfg`,
        patch_file: patch_file || '',
      };
      added += 1;
    }
    store.persistConfig();
    store.addLog('success', `通过 SN 批量创建设备 ${added} 台`);
    await sendState(res);
  });

  // Scan configuration/*.cfg into device records (SN and config filename both come from the .cfg stem)
  app.post('/api/devices/scan-config', async (req, res) => {
    const { model, dryRun } = (req.body || {}) as { model?: string; dryRun?: boolean };
    const modelName = typeof model === 'string' ? model.trim() : '';
    const modelMeta = modelName ? store.config.device_models[modelName] : undefined;

    const existingBySn = new Map<string, string>();
    for (const dev of Object.values(store.config.devices)) {
      if (dev.sn) existingBySn.set(dev.sn.trim().toLowerCase(), dev.device_name);
    }
    const usedNames = new Set(Object.keys(store.config.devices));
    const candidates: Array<{
      sn: string;
      device_name: string;
      config_file: string;
      exists: boolean;
    }> = [];

    for (const file of store.listDirFiles('configuration')) {
      const lower = file.name.toLowerCase();
      if (!lower.endsWith('.cfg') || lower.startsWith('end_')) continue;
      const sn = file.name.slice(0, -4).trim();
      if (!sn) continue;

      const existName = existingBySn.get(sn.toLowerCase());
      if (existName) {
        candidates.push({ sn, device_name: existName, config_file: `${sn}.cfg`, exists: true });
        continue;
      }

      const base = sn.slice(-6);
      let name = base;
      let seq = 2;
      while (usedNames.has(name)) {
        name = `${base}-${seq}`;
        seq += 1;
      }
      usedNames.add(name);
      existingBySn.set(sn.toLowerCase(), name);
      candidates.push({ sn, device_name: name, config_file: `${sn}.cfg`, exists: false });
    }

    const pending = candidates.filter((c) => !c.exists);
    if (dryRun) {
      res.json({ candidates, total: candidates.length, pending: pending.length });
      return;
    }

    for (const c of pending) {
      store.config.devices[c.device_name] = {
        device_name: c.device_name,
        sn: c.sn,
        model: modelName,
        version_file: modelMeta?.default_version || '',
        config_file: c.config_file,
        patch_file: modelMeta?.default_patch || '',
      };
    }
    store.persistConfig();
    store.addLog(
      'success',
      `扫描配置目录新增设备 ${pending.length} 台${modelName ? `（型号 ${modelName}）` : '（不升级）'}，跳过已存在 ${candidates.length - pending.length} 台`
    );
    await sendState(res);
  });

  app.post('/api/devices/load-templates', async (_req, res) => {
    const samples: DeviceEntry[] = [
      {
        device_name: 'SW-ACC-01',
        sn: '210235A3J6H208000040',
        model: 'H3C S5130',
        version_file: 's5130-cmw710-boot-r3507p09.bin',
        config_file: '210235A3J6H208000040.cfg',
        patch_file: '',
      },
      {
        device_name: 'SW-CORE-01',
        sn: '210235A1B2C309000118',
        model: 'H3C S6800G',
        version_file: 'S6800G-CMW710-R8307P60.ipe',
        config_file: '210235A1B2C309000118.cfg',
        patch_file: 's6800g-cmw710-system-patch-r8307p60hs01.bin',
      },
    ];
    for (const dev of samples) {
      store.config.devices[dev.device_name] = dev;
      const cfgPath = store.getConfigFilePath(dev.config_file);
      if (!fs.existsSync(cfgPath)) {
        const sampleCfg = `#
sysname ${dev.device_name}
#
vlan 10
 description MGMT
#
interface Vlan-interface10
 ip address ${dev.device_name === 'SW-ACC-01' ? '192.168.253.101' : '192.168.253.102'} 255.255.255.0
#
interface GigabitEthernet1/0/1
 port link-mode bridge
 port access vlan 10
#
line vty 0 63
 authentication-mode scheme
 protocol inbound ssh
#
local-user admin class manage
 password simple Admin@2026
 service-type ssh terminal
 authorization-attribute user-role network-admin
#
ssh server enable
`;
        fs.writeFileSync(cfgPath, sampleCfg, 'utf-8');
      }
    }
    store.persistConfig();
    store.addLog('success', '已加载示例设备模板与对应 .cfg 配置文件到 configuration/');
    await sendState(res);
  });

  app.post('/api/devices/clear-end', async (_req, res) => {
    const count = store.clearAllEndMarkers();
    store.addLog('info', `已清空已下发标记（回滚 ${count} 个 end_ 文件为待下发）`);
    await sendState(res);
  });

  // File management
  app.get('/api/files/config/:filename', (req, res) => {
    const fp = store.getConfigFilePath(req.params.filename);
    if (!fs.existsSync(fp)) {
      res.status(404).json({ error: '文件不存在' });
      return;
    }
    res.json({ filename: path.basename(fp), content: fs.readFileSync(fp, 'utf-8') });
  });

  app.post('/api/files/config', async (req, res) => {
    const { filename, content } = req.body || {};
    if (!filename) {
      res.status(400).json({ error: '文件名不能为空' });
      return;
    }
    const fp = store.getConfigFilePath(filename);
    fs.writeFileSync(fp, String(content || ''), 'utf-8');
    store.addLog('success', `已保存配置文件 configuration/${path.basename(fp)}`);
    await sendState(res);
  });

  app.post('/api/files/version', async (req, res) => {
    const { filename, contentBase64 } = req.body || {};
    if (!filename) {
      res.status(400).json({ error: '文件名不能为空' });
      return;
    }
    const safe = path.basename(filename);
    const fp = path.join(store.getSubdirPath('version'), safe);
    const buf = contentBase64 ? Buffer.from(contentBase64, 'base64') : Buffer.from('H3C-FIRMWARE-PLACEHOLDER');
    fs.writeFileSync(fp, buf);
    store.addLog('success', `已登记版本文件 version/${safe} (${buf.length} B)`);
    await sendState(res);
  });

  app.delete('/api/files/:folder/:filename', async (req, res) => {
    const folder = req.params.folder;
    if (folder !== 'scripts' && folder !== 'configuration' && folder !== 'version') {
      res.status(400).json({ error: '无效目录' });
      return;
    }
    const fp = path.join(store.getSubdirPath(folder), path.basename(req.params.filename));
    if (fs.existsSync(fp)) fs.unlinkSync(fp);
    store.addLog('info', `已删除文件 ${folder}/${path.basename(fp)}`);
    await sendState(res);
  });

  // Script Generation
  app.post('/api/scripts/generate', async (req, res) => {
    const { mode, deviceName, selectedDevices, saveToDisk } = req.body || {};
    const serverIp = store.getResolvedServerIp();
    let content = '';
    let filename = 'ztp_script.py';

    if (mode === 'single') {
      const dev = store.config.devices[deviceName];
      if (!dev) {
        res.status(400).json({ error: '请先选择一台有效设备' });
        return;
      }
      const mi = store.config.device_models[dev.model] || {};
      content = createZtpScriptContent(dev, mi, serverIp, 'configuration');
      filename = dev.sn ? `ztp_${dev.sn}.py` : 'ztp_script.py';
    } else {
      content = createUnifiedScriptContent(store.config, serverIp, 'configuration', selectedDevices);
      filename = 'ztp_script.py';
    }

    if (saveToDisk) {
      store.saveScriptFile(filename, content, serverIp);
      store.addLog('success', `已生成并保存脚本 scripts/${filename}（FILE_SERVER_IP=${serverIp}）`);
    }

    await refreshPorts();
    const statePayload = buildStatePayload();
    broadcast('state:sync', statePayload);

    res.json({
      filename,
      content,
      serverIp,
      state: statePayload,
    });
  });

  app.post('/api/scripts/save', async (req, res) => {
    const { filename, content } = req.body || {};
    const serverIp = store.getResolvedServerIp();
    store.saveScriptFile(filename || 'ztp_script.py', String(content || ''), serverIp);
    store.addLog('success', `已保存脚本 scripts/${path.basename(filename || 'ztp_script.py')}`);
    await sendState(res);
  });

  // Recall
  app.post('/api/recall/extract', async (_req, res) => {
    const extracted: Record<string, ReturnType<typeof extractConfigAccess>> = {};
    let matchedDevices = 0;

    for (const dev of Object.values(store.config.devices || {})) {
      const resolved = store.resolveDeviceConfigFile(dev.sn, dev.config_file);
      if (!resolved) continue;
      const text = fs.readFileSync(resolved.path, 'utf-8');
      const info = extractConfigAccess(text);
      extracted[dev.device_name] = info;
      matchedDevices += 1;

      if (info.ip_candidates.length > 0 && !store.recallConfig.ips[dev.device_name]) {
        const preferred =
          info.ip_candidates.find((c) => !c.iface.toLowerCase().startsWith('loopback')) ||
          info.ip_candidates[0];
        store.recallConfig.ips[dev.device_name] = preferred.ip;
      }
      const plainAcct = info.accounts.find((a) => !a.cipher && a.pwd);
      if (plainAcct && plainAcct.pwd) {
        store.recallConfig.creds[dev.device_name] = {
          user: plainAcct.user,
          pwd: plainAcct.pwd,
        };
      }
    }
    store.persistRecallConfig();
    store.addLog('success', `已从下发配置提取 ${matchedDevices} 台设备的管理 IP 与凭据`);
    await refreshPorts();
    const statePayload = buildStatePayload();
    broadcast('state:sync', statePayload);
    res.json({ extracted, state: statePayload });
  });

  app.put('/api/recall/config', async (req, res) => {
    store.persistRecallConfig({ ...store.recallConfig, ...(req.body || {}) });
    store.addLog('info', '已保存配置回采设置与管理 IP 映射');
    await sendState(res);
  });

  app.post('/api/recall/auto/toggle', async (_req, res) => {
    store.autoRecallRunning = !store.autoRecallRunning;
    store.addLog(
      store.autoRecallRunning ? 'success' : 'info',
      store.autoRecallRunning ? '自动回采监听已开启' : '自动回采监听已停止'
    );
    await sendState(res);
  });

  app.post('/api/recall/compare', async (req, res) => {
    const { deviceName, runningText, rawSessionOutput } = req.body || {};
    const dev = store.config.devices[deviceName];
    let issuedText = req.body?.issuedText || '';
    if (!issuedText && dev) {
      const resolved = store.resolveDeviceConfigFile(dev.sn, dev.config_file);
      if (resolved) {
        issuedText = fs.readFileSync(resolved.path, 'utf-8');
      }
    }
    if (!issuedText) {
      res.status(400).json({ error: '未找到下发配置文件，请先上传或填写下发配置文本' });
      return;
    }

    let perCmd: Record<string, string> = {};
    let resolvedRunning = String(runningText || '');
    if (rawSessionOutput && String(rawSessionOutput).trim()) {
      perCmd = splitCommandOutputs(String(rawSessionOutput), store.recallConfig.cmds || ['dis cur']);
      resolvedRunning = findConfigBlock(perCmd) || String(rawSessionOutput);
    }

    const result = compareConfigs(issuedText, resolvedRunning, dev?.device_name || null);
    if (deviceName) {
      store.recallResults[deviceName] = {
        device_name: deviceName,
        issued_text: issuedText,
        running_text: resolvedRunning,
        per_cmd: perCmd,
        result,
        checked_at: new Date().toISOString().replace('T', ' ').slice(0, 19),
      };
    }

    store.addLog(
      result.missing.length === 0 ? 'success' : 'warn',
      `配置比对完成(${deviceName || '手工'}): 命中 ${result.matched_count}/${result.issued_count}，漏刷 ${result.missing.length} 条，多余 ${result.extra_real.length} 条`
    );

    const statePayload = buildStatePayload();
    broadcast('state:sync', statePayload);
    res.json({ result, perCmd, resolvedRunning, issuedText, state: statePayload });
  });

  // NETCONF RPC builder
  app.post('/api/netconf/build-rpc', (req, res) => {
    const xml = buildNetconfRpc(req.body || {});
    res.json({ xml });
  });

  app.get('/api/netconf/device-cli', (req, res) => {
    const user = String(req.query.user || 'netconf');
    const pwd = String(req.query.pwd || 'YourPassword@123');
    res.json({ cli: getDeviceEnableNetconfCli(user, pwd) });
  });

  // Logs & Transfers
  app.delete('/api/logs', async (_req, res) => {
    store.clearLogs();
    await sendState(res);
  });

  app.delete('/api/transfers', async (_req, res) => {
    store.clearTransfers();
    await sendState(res);
  });

  app.get('/api/version/check', async (_req, res) => {
    try {
      const resp = await fetch(`https://api.github.com/repos/${APP_REPO}/releases/latest`, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'ZTP-Integrated-Tool-Web' },
        signal: AbortSignal.timeout(6000),
      });
      if (!resp.ok) {
        res.json({ current: APP_VERSION, latest: null, message: `GitHub 返回状态 ${resp.status}（暂无公开发布或网络受限）` });
        return;
      }
      const data = (await resp.json()) as { tag_name?: string; name?: string; html_url?: string; body?: string };
      res.json({
        current: APP_VERSION,
        latest: (data.tag_name || data.name || '').replace(/^v/i, ''),
        url: data.html_url || '',
        notes: data.body || '',
      });
    } catch {
      res.json({ current: APP_VERSION, latest: null, message: '无法连接 GitHub Releases，当前本地版本 v' + APP_VERSION });
    }
  });

  // Vite dev middleware or production static serving
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`ZTP Integrated Tool Web (HTTP + WS) running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
