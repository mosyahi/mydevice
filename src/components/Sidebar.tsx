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
  icon: React.ComponentType<{ className?: string; style?: React.CSSProperties }>;
}[] = [
  { id: "dashboard", label: "Overview", icon: Activity },
  { id: "processes", label: "Processes", icon: Cpu },
  { id: "storage", label: "Storage & Clean", icon: HardDrive },
  { id: "security", label: "Security", icon: ShieldCheck },
  { id: "tools", label: "System Tools", icon: Wrench },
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
    <aside className="w-58 shrink-0 bg-slate-900 border-r border-slate-800 flex flex-col justify-between select-none">
      <div>
        {/* Brand Header */}
        <div className="px-4 py-4 border-b border-slate-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src="/logo.png"
              alt="MyDevice"
              className="w-8 h-8 object-contain shrink-0"
            />
            <div className="min-w-0">
              <div className="text-sm font-bold tracking-tight text-slate-50 leading-tight">
                MyDevice
              </div>
              <div className="text-[11px] text-slate-500 font-mono truncate">
                v2.0.0
              </div>
            </div>
          </div>
          <button
            onClick={onOpenSettings}
            title="Pengaturan & Tema"
            className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-slate-100 border border-transparent hover:border-slate-700 transition cursor-pointer"
          >
            <Settings className="w-4 h-4" />
          </button>
        </div>

        {/* Navigation */}
        <nav className="p-2.5 space-y-0.5">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => onSelect(item.id)}
                className={`relative w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-left text-[13px] font-medium transition cursor-pointer ${
                  active
                    ? "bg-slate-800/80 text-slate-50 font-semibold"
                    : "text-slate-400 hover:text-slate-100 hover:bg-slate-800/40"
                }`}
              >
                {active && (
                  <span
                    className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r-full"
                    style={{ backgroundColor: "var(--accent-hex)" }}
                  />
                )}
                <Icon
                  className="w-4 h-4 shrink-0"
                  style={active ? { color: "var(--accent-hex)" } : undefined}
                />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* Bottom Device Info & Controls */}
      <div className="p-3 border-t border-slate-800 space-y-2">
        <div className="rounded-lg bg-slate-950 border border-slate-800 px-3 py-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-100 truncate">
              {hostname || "Memuat..."}
            </span>
            <span
              className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border ${
                isAdmin
                  ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
                  : "bg-slate-800 text-slate-400 border-slate-700"
              }`}
            >
              {isAdmin ? "Admin" : "User"}
            </span>
          </div>
          <p className="text-[11px] text-slate-500 mt-0.5 truncate">{username || "-"}</p>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <button
            onClick={onToggleWidget}
            title="Buka/Tutup Mini HUD Widget"
            className="flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-slate-950 hover:bg-slate-800 text-slate-200 border border-slate-800 transition cursor-pointer"
          >
            <PictureInPicture2 className="w-3.5 h-3.5 text-slate-400" />
            Widget
          </button>
          <button
            onClick={onHideToTray}
            title="Sembunyikan ke System Tray (Ctrl+Shift+M)"
            className="flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-slate-950 hover:bg-slate-800 text-slate-200 border border-slate-800 transition cursor-pointer"
          >
            <Minimize2 className="w-3.5 h-3.5 text-slate-400" />
            Ke Tray
          </button>
        </div>

        {!isAdmin && (
          <button
            onClick={onRestartAdmin}
            className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-medium bg-amber-500/10 hover:bg-amber-500/20 text-amber-400 border border-amber-500/30 transition cursor-pointer"
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            Jalankan sebagai Admin
          </button>
        )}
      </div>
    </aside>
  );
};
