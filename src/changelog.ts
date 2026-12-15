export interface ChangelogEntry {
  version: string;
  date: string;
  title: string;
  items: string[];
}

/**
 * 版本迭代记录：新增版本时在此文件顶部追加条目。
 */
export const CHANGELOG: ChangelogEntry[] = [
  {
    version: '1.0.4',
    date: '2026-12-15',
    title: '生产模式启动修复',
    items: [
      '修复生产模式启动崩溃：Express 5 不再接受 app.get("*") 通配写法，前端路由回退改为 app.get("/{*splat}")。',
      '解决拉取 v1.0.1 – v1.0.3 源码后服务无法启动、页面一直停留在「启动中」的问题。',
    ],
  },
  {
    version: '1.0.3',
    date: '2026-12-15',
    title: '版本迭代记录',
    items: [
      '侧边栏底部新增「版本迭代」入口，弹窗按版本倒序展示历次更新内容。',
      '当前运行版本会在列表中标记为「当前」，方便对照升级。',
    ],
  },
  {
    version: '1.0.2',
    date: '2026-12-15',
    title: '配置目录扫描与可选型号',
    items: [
      '设备页新增「扫描配置目录」：扫描 configuration/ 下 .cfg（跳过 end_* 归档）批量创建设备。',
      'SN 取文件名去掉 .cfg 后缀，设备名取 SN 后 6 位，配置文件为 <SN>.cfg。',
      '已存在同 SN 的设备自动跳过；设备名重复时自动追加 -2/-3 序号。',
      '设备型号改为可选：不选型号则不填版本与补丁，ZTP 脚本自动跳过升级，不影响开局。',
      '设备表空型号显示「不升级」；添加/编辑弹窗型号下拉新增「不升级（不指定型号）」。',
      '应用内检查更新地址调整为公开仓库 1582502148-bot/network_ztp。',
    ],
  },
  {
    version: '1.0.1',
    date: '2026-12-15',
    title: 'TFTP 文件库手动刷新',
    items: [
      'TFTP 根目录文件库新增「刷新文件」按钮，外部更新 scripts/、configuration/、version/ 后可手动重新读取。',
      '刷新后同步更新文件名、大小、修改时间与标签页文件计数。',
    ],
  },
  {
    version: '1.0.0',
    date: '2026-12-14',
    title: '首个版本',
    items: [
      '工作台：部署预检、服务状态、今日传输与健康度。',
      'TFTP / DHCP 服务配置与交换机侧开局模板。',
      '设备与型号资产管理，支持 CSV 导入导出。',
      'ZTP 脚本生成、配置回采漏刷比对、NETCONF RPC 构建。',
      '下发监控、连接记录与系统日志。',
    ],
  },
];
