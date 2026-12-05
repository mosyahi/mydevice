import React from "react";
import {
  Activity,
  Cpu,
  HardDrive,
  ShieldCheck,
  Wrench,
  ShieldAlert,
  Minimize2,
  PictureInPicture2,
  Settings,
} from "lucide-react";
import type { NavTab } from "../types";

interface SidebarProps {
  activeTab: NavTab;
  onSelect: (tab: NavTab) => void;
  hostname?: string;
  username?: string;
  isAdmin?: boolean;
  onRestartAdmin: () => void;
  onHideToTray: () => void;
  onToggleWidget: () => void;
  onOpenSettings: () => void;
}

const NAV_ITEMS: {
  id: NavTab;
  label: string;
  desc: string;
  icon: React.ComponentType<{ className?: string; style?: React.CSSProperties }>;
}[] = [
  { id: "dashboard", label: "Dashboard", desc: "CPU, RAM, GPU & Disk I/O", icon: Activity },
  { id: "processes", label: "Processes", desc: "Grup app & task killer", icon: Cpu },
  { id: "storage", label: "Storage & Clean", desc: "Treemap, Dev & Apps", icon: HardDrive },
  { id: "security", label: "Security Center", desc: "Audit, Privasi & Log", icon: ShieldCheck },
  { id: "tools", label: "System Tools", desc: "SSD, Power & Report", icon: Wrench },
];

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  onSelect,
  hostname,
  username,
  isAdmin,
  onRestartAdmin,
  onHideToTray,
  onToggleWidget,
  onOpenSettings,
}) => {
  return (
    <aside className="w-64 shrink-0 bg-slate-900/80 border-r border-slate-800/80 flex flex-col justify-between select-none">
      <div>
        {/* Brand */}
        <div className="px-5 py-4 border-b border-slate-800/80 flex items-center justify-between gap-2">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src="/logo.png"
              alt="MyDevice Logo"
              className="w-10 h-10 object-contain drop-shadow-md shrink-0"
            />
            <div className="min-w-0">
              <h1 className="text-base font-bold tracking-tight text-slate-50 leading-tight">
                MyDevice <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 align-middle">PRO</span>
              </h1>
              <p className="text-[11px] text-slate-400 font-medium truncate">
                Ctrl+Shift+M
              </p>
            </div>
          </div>
          <button
            onClick={onOpenSettings}
            title="Tema, Alerts & Pengaturan"
            className="p-2 rounded-xl bg-slate-800/70 hover:bg-slate-800 text-slate-300 hover:text-white border border-slate-700/60 transition cursor-pointer"
          >
            <Settings className="w-4 h-4" />
          </button>
        </div>

        {/* Navigation */}
        <nav className="p-3 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => onSelect(item.id)}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-left transition-all cursor-pointer ${
                  active
                    ? "bg-slate-800/90 text-slate-50 border border-cyan-500/35 shadow-sm"
                    : "text-slate-400 hover:text-slate-100 hover:bg-slate-800/50 border border-transparent"
                }`}
              >
                <Icon
                  className="w-4.5 h-4.5 shrink-0"
                  style={active ? { color: "var(--accent-hex)" } : undefined}
                />
                <div className="min-w-0">
                  <div className="text-sm font-semibold leading-tight">{item.label}</div>
                  <div className="text-[11px] text-slate-500 truncate">{item.desc}</div>
                </div>
              </button>
            );
          })}
        </nav>
      </div>

      {/* Bottom Controls */}
      <div className="p-3.5 border-t border-slate-800/80 space-y-2">
        <div className="rounded-xl bg-slate-950/70 border border-slate-800/80 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-200 truncate">
              {hostname || "Memuat..."}
            </span>
            <span
              className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                isAdmin
                  ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30"
                  : "bg-amber-500/15 text-amber-400 border border-amber-500/30"
              }`}
            >
              {isAdmin ? "ADMIN" : "USER"}
            </span>
          </div>
          <p className="text-[11px] text-slate-500 mt-0.5 truncate">
            User: {username || "-"}
          </p>
        </div>

        <button
          onClick={onToggleWidget}
          className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 transition cursor-pointer"
        >
          <PictureInPicture2 className="w-3.5 h-3.5" />
          Mini HUD Widget
        </button>

        {!isAdmin && (
          <button
            onClick={onRestartAdmin}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 border border-amber-500/30 transition cursor-pointer"
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            Restart sebagai Admin
          </button>
        )}

        <button
          onClick={onHideToTray}
          className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl text-xs font-medium bg-slate-800/70 hover:bg-slate-800 text-slate-300 border border-slate-700/60 transition cursor-pointer"
        >
          <Minimize2 className="w-3.5 h-3.5" />
          Sembunyikan ke Tray
        </button>
      </div>
    </aside>
  );
};
