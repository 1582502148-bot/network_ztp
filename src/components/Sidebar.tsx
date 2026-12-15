import React from 'react';
import {
  LayoutDashboard,
  RefreshCw,
  Globe,
  Activity,
  FileCode2,
  Server,
  Code2,
  Network,
  History,
  SearchCheck,
  PanelLeftClose,
  PanelLeftOpen,
} from 'lucide-react';
import type { NavKey } from '../types.ts';

interface SidebarProps {
  activeNav: NavKey;
  onSelect: (key: NavKey) => void;
  appVersion: string;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onCheckUpdate: () => void;
  onShowChangelog: () => void;
}

const NAV_GROUPS: Array<{
  group: string;
  items: Array<{ key: NavKey; label: string; Icon: React.ComponentType<{ className?: string }> }>;
}> = [
  {
    group: '概览',
    items: [{ key: 'dashboard', label: '工作台', Icon: LayoutDashboard }],
  },
  {
    group: '部署服务',
    items: [
      { key: 'tftp', label: 'TFTP', Icon: RefreshCw },
      { key: 'services', label: 'DHCP', Icon: Globe },
      { key: 'monitor', label: '下发监控', Icon: Activity },
    ],
  },
  {
    group: '设备资产',
    items: [
      { key: 'model', label: '型号', Icon: FileCode2 },
      { key: 'device', label: '设备', Icon: Server },
    ],
  },
  {
    group: '工具',
    items: [
      { key: 'script', label: '脚本生成', Icon: Code2 },
      { key: 'netconf', label: 'NETCONF', Icon: Network },
      { key: 'history', label: '连接记录', Icon: History },
      { key: 'recall', label: '配置回采', Icon: SearchCheck },
    ],
  },
];

export const NAV_TITLES: Record<NavKey, string> = {
  dashboard: '工作台',
  tftp: 'TFTP',
  services: 'DHCP',
  monitor: '下发监控',
  model: '型号',
  device: '设备',
  script: '脚本生成',
  netconf: 'NETCONF',
  history: '连接记录',
  recall: '配置回采',
};

export const Sidebar: React.FC<SidebarProps> = ({
  activeNav,
  onSelect,
  appVersion,
  collapsed,
  onToggleCollapse,
  onCheckUpdate,
  onShowChangelog,
}) => {
  return (
    <aside
      className={`${
        collapsed ? 'w-[68px]' : 'w-[216px]'
      } shrink-0 bg-[#FFFFFF] dark:bg-[#161D26] text-[#334155] dark:text-[#CBD5E1] border-r border-[#E5E7EB] dark:border-[#263140] flex flex-col select-none h-screen sticky top-0 transition-[width] duration-200 z-20`}
    >
      {/* Brand Header */}
      <div
        className={`flex items-center ${
          collapsed ? 'justify-center px-2' : 'justify-between px-4'
        } pt-4 pb-3.5 border-b border-[#E5E7EB] dark:border-[#263140]`}
      >
        <button
          type="button"
          onClick={() => onSelect('dashboard')}
          className="flex items-center gap-2.5 cursor-pointer min-w-0"
          title="ZTP 一体化开局工具"
        >
          <img
            src="/ztp_tiger.png"
            alt="ZTP"
            className="w-8 h-8 object-contain rounded shrink-0"
          />
          {!collapsed && (
            <span className="text-[20px] font-bold tracking-tight text-[#E8832A] truncate">
              ZTP
            </span>
          )}
        </button>

        {!collapsed && (
          <button
            type="button"
            onClick={onToggleCollapse}
            title="折叠侧边栏"
            className="p-1.5 rounded-lg text-[#64748B] dark:text-[#94A3B8] hover:text-[#111827] dark:hover:text-white hover:bg-[#F1F5F9] dark:hover:bg-[#1E293B] transition-colors cursor-pointer"
          >
            <PanelLeftClose className="w-4 h-4" />
          </button>
        )}
      </div>

      {collapsed && (
        <div className="flex justify-center py-2 border-b border-[#E5E7EB] dark:border-[#263140]">
          <button
            type="button"
            onClick={onToggleCollapse}
            title="展开侧边栏"
            className="p-1.5 rounded-lg text-[#64748B] dark:text-[#94A3B8] hover:text-[#111827] dark:hover:text-white hover:bg-[#F1F5F9] dark:hover:bg-[#1E293B] transition-colors cursor-pointer"
          >
            <PanelLeftOpen className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Grouped Navigation */}
      <nav className="flex-1 overflow-y-auto py-3 space-y-4">
        {NAV_GROUPS.map((grp) => (
          <div key={grp.group}>
            {!collapsed ? (
              <div className="px-4 mb-1.5 flex items-center gap-2">
                <div className="w-3 h-[2px] bg-[#E8832A] rounded-full" />
                <div className="text-[11px] font-semibold tracking-wider text-[#64748B] dark:text-[#94A3B8]">
                  {grp.group}
                </div>
              </div>
            ) : (
              <div className="mx-4 my-1.5 h-px bg-[#E5E7EB] dark:bg-[#263140]" />
            )}
            <div className="space-y-1 px-2">
              {grp.items.map(({ key, label, Icon }) => {
                const isActive = activeNav === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => onSelect(key)}
                    title={collapsed ? label : undefined}
                    className={`w-full flex items-center ${
                      collapsed ? 'justify-center px-0 py-2.5' : 'px-3 py-2 gap-2.5'
                    } rounded-lg text-left transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-[#E8832A] text-white font-semibold'
                        : 'bg-transparent text-[#334155] dark:text-[#CBD5E1] hover:bg-[#F1F5F9] dark:hover:bg-[#1E293B] hover:text-[#0F172A] dark:hover:text-white font-normal'
                    }`}
                  >
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        isActive ? 'text-white' : 'text-[#64748B] dark:text-[#94A3B8]'
                      }`}
                    />
                    {!collapsed && <span className="text-[13.5px] truncate">{label}</span>}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Bottom Version, Changelog & Update Check */}
      {collapsed ? (
        <div className="px-3 py-2.5 border-t border-[#E5E7EB] dark:border-[#263140] flex flex-col items-center gap-1.5 text-[11px]">
          <button
            type="button"
            onClick={onCheckUpdate}
            title="检查版本更新"
            className="text-[#64748B] dark:text-[#94A3B8] hover:text-[#111827] dark:hover:text-white transition-colors cursor-pointer font-mono"
          >
            v{appVersion}
          </button>
          <button
            type="button"
            onClick={onShowChangelog}
            title="版本迭代"
            className="p-1 rounded text-[#64748B] dark:text-[#94A3B8] hover:text-[#E8832A] hover:bg-[#F1F5F9] dark:hover:bg-[#1E293B] transition-colors cursor-pointer"
          >
            <History className="w-3.5 h-3.5" />
          </button>
        </div>
      ) : (
        <div className="px-3 py-2.5 border-t border-[#E5E7EB] dark:border-[#263140] space-y-1.5 text-[12px]">
          <button
            type="button"
            onClick={onCheckUpdate}
            title="检查版本更新"
            className="block text-left text-[#64748B] dark:text-[#94A3B8] hover:text-[#111827] dark:hover:text-white transition-colors cursor-pointer font-mono"
          >
            v{appVersion} · 小范
          </button>
          <div className="flex items-center justify-between text-[11.5px]">
            <button
              type="button"
              onClick={onShowChangelog}
              className="text-[#64748B] dark:text-[#94A3B8] hover:text-[#E8832A] transition-colors cursor-pointer"
            >
              版本迭代
            </button>
            <button
              type="button"
              onClick={onCheckUpdate}
              className="text-[#64748B] dark:text-[#94A3B8] hover:text-[#E8832A] transition-colors cursor-pointer"
            >
              检查更新
            </button>
          </div>
        </div>
      )}
    </aside>
  );
};
