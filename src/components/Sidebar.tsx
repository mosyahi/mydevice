import React from "react";
import {
  Cpu,
  HardDrive,
  HelpCircle,
  LayoutGrid,
  Activity,
  ShieldCheck,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import type { AppLanguage, NavTab } from "../types";
import { t } from "../utils/i18n";

interface SidebarProps {
  activeTab: NavTab;
  onSelect: (tab: NavTab) => void;
  language: AppLanguage;
  hostname?: string;
  username?: string;
  isAdmin?: boolean;
  watchdogCount: number;
  appVersion?: string;
  toggleWindowShortcut?: string;
  onRestartAdmin: () => void;
  onHideToTray: () => void;
  onToggleWidget: () => void;
  onOpenSettings: () => void;
  compact?: boolean;
}

export const Sidebar: React.FC<SidebarProps> = React.memo(
  ({
    activeTab,
    onSelect,
    language,
    hostname,
    username,
    isAdmin,
    watchdogCount,
    appVersion = "3.5.1",
    toggleWindowShortcut,
    onRestartAdmin,
    onHideToTray,
    onToggleWidget,
    onOpenSettings,
    compact = false,
  }) => {
    const en = language === "en";
    const navItems: {
      id: NavTab;
      shortLabel: string;
      fullLabel: string;
      icon: LucideIcon;
      badge?: number;
    }[] = [
      {
        id: "dashboard",
        shortLabel: t(language, "railOverview"),
        fullLabel: t(language, "navOverview"),
        icon: LayoutGrid,
      },
      {
        id: "processes",
        shortLabel: t(language, "railProcesses"),
        fullLabel: t(language, "navProcesses"),
        icon: Activity,
      },
      {
        id: "health",
        shortLabel: t(language, "railHardware"),
        fullLabel: t(language, "navHardwareHealth"),
        icon: Cpu,
      },
      {
        id: "storage",
        shortLabel: t(language, "railStorage"),
        fullLabel: t(language, "navStorage"),
        icon: HardDrive,
      },
      {
        id: "security",
        shortLabel: t(language, "railSecurity"),
        fullLabel: t(language, "navSecurity"),
        icon: ShieldCheck,
        badge: watchdogCount > 0 ? watchdogCount : undefined,
      },
      {
        id: "tools",
        shortLabel: t(language, "railTools"),
        fullLabel: t(language, "navTools"),
        icon: Wrench,
      },
      {
        id: "help",
        shortLabel: t(language, "railHelp"),
        fullLabel: t(language, "navHelp"),
        icon: HelpCircle,
      },
    ];

    const hostTooltip = `${hostname || "MyDevice"} · ${username || "-"} · ${
      isAdmin ? "Admin" : "User"
    }`;

    return (
      <aside
        className={`${
          compact ? "w-[60px]" : "w-[104px]"
        } shrink-0 bg-[var(--ind-rail)] border-r border-[var(--ind-line)] flex flex-col justify-between py-3 select-none transition-[width] duration-150`}
      >
        <nav className="flex flex-col gap-0.5">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelect(item.id)}
                title={item.fullLabel}
                className={`relative w-full flex flex-col items-center justify-center ${
                  compact ? "py-2.5 px-1" : "gap-1.5 py-3 px-1.5"
                } text-[9.5px] font-bold uppercase tracking-[0.09em] transition cursor-pointer ${
                  active
                    ? "bg-[var(--ind-mod)] text-[var(--ind-ink)]"
                    : "text-[var(--ind-muted)] hover:text-[var(--ind-ink-2)] hover:bg-[var(--ind-mod)]/60"
                }`}
              >
                {active && (
                  <span
                    className="absolute left-0 top-2 bottom-2 w-[3.5px]"
                    style={{ backgroundColor: "var(--accent-hex)" }}
                  />
                )}
                <Icon
                  className="w-[19px] h-[19px] shrink-0"
                  strokeWidth={active ? 2 : 1.75}
                  style={active ? { color: "var(--accent-hex)" } : undefined}
                />
                {!compact && <span className="truncate max-w-full">{item.shortLabel}</span>}
                {item.badge && (
                  <span
                    className={`absolute ${
                      compact ? "top-1 right-1.5" : "top-2 right-3"
                    } min-w-[16px] h-4 px-1 rounded-[3px] text-[9px] font-bold text-white flex items-center justify-center leading-none ind-mono`}
                    style={{ backgroundColor: "var(--ind-bad)" }}
                  >
                    {item.badge > 99 ? "99+" : item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Rail Footer Hardware Chips */}
        <div
          className={`border-t border-[var(--ind-line)] pt-2.5 ${
            compact ? "px-1.5" : "px-2.5"
          } flex flex-col gap-1.5 items-center`}
          title={hostTooltip}
        >
          <button
            type="button"
            onClick={onToggleWidget}
            title={en ? "Toggle Mini HUD Widget" : "Tampilkan / Sembunyikan Mini HUD Widget"}
            className="w-full py-[5px] rounded-[4px] border border-[var(--ind-line)] bg-[var(--ind-mod)] hover:bg-[var(--ind-mod-2)] hover:border-[var(--ind-line-strong)] ind-mono text-[9.5px] font-bold tracking-[0.08em] text-[var(--ind-ink-2)] transition cursor-pointer"
          >
            HUD
          </button>
          <button
            type="button"
            onClick={onHideToTray}
            title={
              toggleWindowShortcut ||
              (en ? "Minimize to System Tray" : "Sembunyikan ke System Tray")
            }
            className="w-full py-[5px] rounded-[4px] border border-[var(--ind-line)] bg-[var(--ind-mod)] hover:bg-[var(--ind-mod-2)] hover:border-[var(--ind-line-strong)] ind-mono text-[9.5px] font-bold tracking-[0.08em] text-[var(--ind-ink-2)] transition cursor-pointer"
          >
            {compact ? "TRY" : en ? "TO TRAY" : "KE TRAY"}
          </button>
          <button
            type="button"
            onClick={onOpenSettings}
            title={t(language, "settingsTitle")}
            className="w-full py-[5px] rounded-[4px] border ind-mono text-[9.5px] font-bold tracking-[0.08em] transition cursor-pointer"
            style={
              activeTab === "settings"
                ? {
                    borderColor: "var(--accent-hex)",
                    backgroundColor: "var(--accent-soft)",
                    color: "var(--accent-hex)",
                  }
                : {
                    borderColor: "var(--ind-line)",
                    backgroundColor: "var(--ind-mod)",
                    color: "var(--ind-ink-2)",
                  }
            }
          >
            {compact ? "CFG" : "CONFIG"}
          </button>
          {!isAdmin && (
            <button
              type="button"
              onClick={onRestartAdmin}
              title={t(language, "runAdmin")}
              className="w-full py-[5px] rounded-[4px] border ind-mono text-[9.5px] font-bold tracking-[0.08em] transition cursor-pointer"
              style={{
                borderColor: "rgba(245, 158, 11, 0.45)",
                backgroundColor: "rgba(245, 158, 11, 0.12)",
                color: "var(--ind-warn)",
              }}
            >
              {compact ? "ADM" : "ADMIN"}
            </button>
          )}
          <div className="ind-mono text-[9px] text-[var(--ind-muted)] tracking-[0.08em] mt-1">
            {compact ? appVersion : `REV ${appVersion}`}
          </div>
        </div>
      </aside>
    );
  }
);
