import React from "react";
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

    const ledColor = shieldScanning
      ? "var(--accent-hex)"
      : watchdogEnabled
      ? "var(--ind-ok)"
      : "var(--ind-warn)";

    const shieldText = shieldScanning
      ? en
        ? "SCANNING"
        : "MEMINDAI"
      : watchdogEnabled
      ? en
        ? "SHIELD ACTIVE"
        : "SHIELD AKTIF"
      : en
      ? "SHIELD PAUSED"
      : "SHIELD JEDA";

    return (
      <footer className="h-[30px] shrink-0 bg-[var(--ind-rail)] border-t border-[var(--ind-line)] px-4 flex items-center justify-between gap-3 ind-mono text-[10.5px] font-semibold tracking-[0.07em] text-[var(--ind-muted)] select-none z-30">
        {/* Left Cluster */}
        <div className="flex items-center gap-3.5 min-w-0">
          <button
            type="button"
            onClick={onOpenActiveShield}
            title={
              en
                ? "Open Active Shield real-time protection"
                : "Buka proteksi real-time Active Shield"
            }
            className="inline-flex items-center gap-1.5 text-[var(--ind-ink)] hover:opacity-85 transition cursor-pointer shrink-0"
          >
            <span
              className={`w-[7px] h-[7px] rounded-[1.5px] shrink-0 ${
                shieldScanning ? "animate-pulse" : ""
              }`}
              style={{ backgroundColor: ledColor }}
            />
            <span>{shieldText}</span>
            {watchdogCount > 0 && (
              <span
                className="px-1 py-[1px] rounded-[2px] text-white text-[9px] font-bold leading-none"
                style={{ backgroundColor: "var(--ind-bad)" }}
              >
                {watchdogCount > 99 ? "99+" : watchdogCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={onToggleLiteMode}
            title={
              en
                ? "Low-RAM Lite Mode: polling ≥ 3.5s, simplified effects, and trims WebView2 memory"
                : "Mode Hemat RAM (Lite): polling ≥ 3,5 dtk, efek visual diringankan & pangkas memori WebView2"
            }
            className="hover:text-[var(--ind-ink)] transition cursor-pointer shrink-0"
            style={liteMode ? { color: "var(--ind-ok)" } : undefined}
          >
            LITE: {liteMode ? "ON" : "OFF"}
          </button>

          {snapshot?.hostname && (
            <span className="hidden md:inline truncate uppercase">
              {snapshot.hostname}
            </span>
          )}

          {activeBoostApp ? (
            <span
              className="hidden lg:inline truncate max-w-[160px]"
              style={{ color: "var(--accent-hex)" }}
            >
              BOOST: {activeBoostApp}
            </span>
          ) : (
            focusMode && (
              <span className="hidden lg:inline" style={{ color: "var(--accent-hex)" }}>
                FOCUS: ON
              </span>
            )
          )}
        </div>

        {/* Right Cluster */}
        <div className="flex items-center gap-4 shrink-0">
          {primaryTemp != null && (
            <button
              type="button"
              onClick={onOpenHealth}
              title={en ? "Open Thermal & GPU Health" : "Buka Kesehatan Thermal & GPU"}
              className="hover:text-[var(--ind-ink)] transition cursor-pointer"
            >
              TEMP {formatTemp(primaryTemp, tempUnit)}
            </button>
          )}

          {snapshot != null && freeRamBytes != null && (
            <button
              type="button"
              onClick={onOpenProcesses}
              title={en ? "Open Processes & Memory" : "Buka Proses & Memori"}
              className="hidden sm:inline hover:text-[var(--ind-ink)] transition cursor-pointer"
            >
              FREE {formatBytes(freeRamBytes, 1).toUpperCase()}
            </button>
          )}

          {snapshot != null && (
            <button
              type="button"
              onClick={onOpenProcesses}
              className="hidden md:inline hover:text-[var(--ind-ink)] transition cursor-pointer"
            >
              CPU {snapshot.cpuUsage.toFixed(0)}%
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
            >
              {snapshot.battery.isCharging ? "AC" : "BAT"} {snapshot.battery.percent}%
            </span>
          )}

          <span style={{ color: "var(--accent-hex)" }}>v{appVersion}</span>
        </div>
      </footer>
    );
  }
);
