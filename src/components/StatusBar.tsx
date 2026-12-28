import React from "react";
import {
  Battery,
  BatteryCharging,
  Cpu,
  Feather,
  Flame,
  MemoryStick,
  Thermometer,
  Zap,
} from "lucide-react";
import type { AppLanguage, SystemSnapshot, TempUnit } from "../types";
import { formatBytes, formatTemp } from "../utils/format";

interface StatusBarProps {
  language: AppLanguage;
  snapshot: SystemSnapshot | null;
  tempUnit: TempUnit;
  watchdogEnabled: boolean;
  shieldScanning: boolean;
  watchdogCount: number;
  liteMode: boolean;
  focusMode: boolean;
  activeBoostApp?: string | null;
  appVersion: string;
  onOpenActiveShield: () => void;
  onToggleLiteMode: () => void;
  onOpenHealth: () => void;
  onOpenProcesses: () => void;
}

export const StatusBar: React.FC<StatusBarProps> = React.memo(
  ({
    language,
    snapshot,
    tempUnit,
    watchdogEnabled,
    shieldScanning,
    watchdogCount,
    liteMode,
    focusMode,
    activeBoostApp,
    appVersion,
    onOpenActiveShield,
    onToggleLiteMode,
    onOpenHealth,
    onOpenProcesses,
  }) => {
    const en = language === "en";
    const primaryTemp = snapshot?.temperatures?.[0]?.celsius ?? null;
    const freeRamBytes = snapshot
      ? Math.max(0, snapshot.memoryTotal - snapshot.memoryUsed)
      : null;

    const shieldDotClass = shieldScanning
      ? "bg-cyan-400 animate-pulse"
      : watchdogEnabled
      ? "bg-emerald-400"
      : "bg-amber-400";

    const shieldText = shieldScanning
      ? en
        ? "Scanning..."
        : "Memindai..."
      : watchdogEnabled
      ? en
        ? "Active"
        : "Aktif"
      : en
      ? "Paused"
      : "Dijeda";

    return (
      <footer className="h-7 shrink-0 bg-slate-900 border-t border-slate-800 px-3 flex items-center justify-between gap-3 text-[11px] text-slate-400 select-none z-30">
        {/* Left Cluster: Shield status, Lite Mode toggle, Active Focus/Boost indicator */}
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onOpenActiveShield}
            title={
              en
                ? "Open Active Shield real-time protection"
                : "Buka proteksi real-time Active Shield"
            }
            className="inline-flex items-center gap-1.5 hover:text-slate-200 transition cursor-pointer shrink-0"
          >
            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${shieldDotClass}`} />
            <span className="hidden sm:inline text-slate-500">Active Shield:</span>
            <span
              className={
                watchdogEnabled
                  ? "text-emerald-400 font-medium"
                  : "text-amber-400 font-medium"
              }
            >
              {shieldText}
            </span>
            {watchdogCount > 0 && (
              <span className="px-1.5 py-0.2 rounded-full bg-rose-500/20 border border-rose-500/35 text-rose-400 text-[9.5px] font-bold leading-tight">
                {watchdogCount > 99 ? "99+" : watchdogCount}
              </span>
            )}
          </button>

          <span className="h-3 w-px bg-slate-800 shrink-0" />

          <button
            type="button"
            onClick={onToggleLiteMode}
            title={
              en
                ? "Low-RAM Lite Mode: polling ≥ 3.5s, simplified effects, and trims WebView2 memory"
                : "Mode Hemat RAM (Lite): polling ≥ 3,5 dtk, efek visual diringankan & pangkas memori WebView2"
            }
            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10.5px] font-medium transition cursor-pointer shrink-0 ${
              liteMode
                ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/35 hover:bg-emerald-500/25"
                : "bg-transparent border-transparent text-slate-400 hover:text-slate-200 hover:bg-slate-800/70"
            }`}
          >
            <Feather className="w-3 h-3 shrink-0" />
            <span>{liteMode ? "Lite: ON" : "Lite: OFF"}</span>
          </button>

          {activeBoostApp ? (
            <span
              title={
                en
                  ? `Auto-Booster active for ${activeBoostApp}`
                  : `Auto-Booster aktif untuk ${activeBoostApp}`
              }
              className="hidden md:inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-[10px] font-semibold text-amber-400 truncate max-w-[160px]"
            >
              <Zap className="w-2.5 h-2.5 shrink-0" />
              <span className="truncate">Boost: {activeBoostApp}</span>
            </span>
          ) : (
            focusMode && (
              <span className="hidden md:inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-[10px] font-semibold text-amber-400 shrink-0">
                <Flame className="w-2.5 h-2.5 shrink-0" />
                Focus
              </span>
            )
          )}
        </div>

        {/* Right Cluster: Live Temp, Free RAM, CPU, Battery, Version */}
        <div className="flex items-center gap-3 shrink-0">
          {primaryTemp != null && (
            <button
              type="button"
              onClick={onOpenHealth}
              title={en ? "Open Thermal & GPU Health" : "Buka Kesehatan Thermal & GPU"}
              className="inline-flex items-center gap-1 hover:text-slate-200 transition cursor-pointer font-mono text-[10.5px]"
            >
              <Thermometer className="w-3 h-3 text-amber-400 shrink-0" />
              <span>{formatTemp(primaryTemp, tempUnit)}</span>
            </button>
          )}

          {snapshot != null && freeRamBytes != null && (
            <button
              type="button"
              onClick={onOpenProcesses}
              title={en ? "Open Processes & Memory" : "Buka Proses & Memori"}
              className="inline-flex items-center gap-2.5 hover:text-slate-200 transition cursor-pointer font-mono text-[10.5px]"
            >
              <span className="hidden sm:inline-flex items-center gap-1">
                <MemoryStick className="w-3 h-3 text-cyan-400 shrink-0" />
                <span>
                  {en ? "RAM Free:" : "RAM Bebas:"} {formatBytes(freeRamBytes, 1)}
                </span>
              </span>
              <span className="hidden md:inline-flex items-center gap-1">
                <Cpu className="w-3 h-3 text-slate-400 shrink-0" />
                <span>CPU {snapshot.cpuUsage.toFixed(0)}%</span>
              </span>
            </button>
          )}

          {snapshot?.battery != null && (
            <span
              title={
                snapshot.battery.isCharging
                  ? en
                    ? "Charging / AC Power"
                    : "Mengisi Daya / AC"
                  : en
                  ? "On Battery"
                  : "Daya Baterai"
              }
              className="inline-flex items-center gap-1 font-mono text-[10.5px]"
            >
              {snapshot.battery.isCharging ? (
                <BatteryCharging className="w-3 h-3 text-emerald-400 shrink-0" />
              ) : (
                <Battery className="w-3 h-3 text-slate-400 shrink-0" />
              )}
              <span>{snapshot.battery.percent}%</span>
            </span>
          )}

          <span className="h-3 w-px bg-slate-800 shrink-0" />

          <span className="font-mono text-[10px] text-slate-500">v{appVersion}</span>
        </div>
      </footer>
    );
  }
);
