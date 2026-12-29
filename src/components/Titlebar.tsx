import React, { useEffect, useRef, useState } from "react";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import {
  Bell,
  Copy,
  Download,
  Loader2,
  Minus,
  Moon,
  Search,
  Square,
  Sun,
  X,
  Zap,
} from "lucide-react";
import type { AlertHistoryItem, AppLanguage } from "../types";
import { t } from "../utils/i18n";

interface TitlebarProps {
  language: AppLanguage;
  onToggleLanguage: () => void;
  focusMode: boolean;
  onToggleFocusMode: () => void;
  lightMode?: boolean;
  onToggleLightMode?: () => void;
  liteMode?: boolean;
  onToggleLiteMode?: () => void;
  watchdogEnabled: boolean;
  activeBoostApp?: string | null;
  alertHistory?: AlertHistoryItem[];
  unreadAlertCount?: number;
  onMarkAlertsRead?: () => void;
  onClearAlerts?: () => void;
  onOpenActiveShield?: () => void;
  updateAvailableVersion?: string | null;
  updateStage?: "idle" | "available" | "downloading" | "installing";
  updateProgressPct?: number;
  commandPaletteShortcut?: string;
  onTriggerUpdate?: () => void;
  onOpenCommandPalette: () => void;
}

export const Titlebar: React.FC<TitlebarProps> = React.memo(
  ({
    language,
    onToggleLanguage,
    focusMode,
    onToggleFocusMode,
    lightMode = false,
    onToggleLightMode,
    liteMode = false,
    onToggleLiteMode,
    watchdogEnabled,
    activeBoostApp,
    alertHistory = [],
    unreadAlertCount = 0,
    onMarkAlertsRead,
    onClearAlerts,
    onOpenActiveShield,
    updateAvailableVersion,
    updateStage = "idle",
    updateProgressPct = 0,
    commandPaletteShortcut = "Ctrl+K",
    onTriggerUpdate,
    onOpenCommandPalette,
  }) => {
    const en = language === "en";
    const [maximized, setMaximized] = useState(false);
    const [alertsOpen, setAlertsOpen] = useState(false);
    const popoverRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
      const win = getCurrentWebviewWindow();
      win.isMaximized().then(setMaximized).catch(() => {});
      const unlistenPromise = win.onResized(async () => {
        try {
          setMaximized(await win.isMaximized());
        } catch {
          // ignore
        }
      });
      return () => {
        unlistenPromise.then((fn) => fn()).catch(() => {});
      };
    }, []);

    useEffect(() => {
      if (!alertsOpen) return;
      const onDown = (e: MouseEvent) => {
        if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
          setAlertsOpen(false);
        }
      };
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") setAlertsOpen(false);
      };
      window.addEventListener("mousedown", onDown);
      window.addEventListener("keydown", onKey);
      return () => {
        window.removeEventListener("mousedown", onDown);
        window.removeEventListener("keydown", onKey);
      };
    }, [alertsOpen]);

    const handleMinimize = () => getCurrentWebviewWindow().minimize().catch(() => {});
    const handleMaximize = async () => {
      const win = getCurrentWebviewWindow();
      await win.toggleMaximize().catch(() => {});
      setMaximized(await win.isMaximized().catch(() => false));
    };
    const handleClose = () => getCurrentWebviewWindow().close().catch(() => {});

    return (
      <header
        data-tauri-drag-region
        className="h-11 shrink-0 bg-[var(--ind-rail)] border-b border-[var(--ind-line)] flex items-center justify-between px-4 select-none relative z-40"
      >
        {/* Left: Brand & Shield LED Badge */}
        <div data-tauri-drag-region className="flex items-center gap-2.5 min-w-0">
          <img
            src="/logo.png"
            alt="MyDevice"
            className="w-5 h-5 rounded-[5px] object-contain pointer-events-none shrink-0"
          />
          <span
            data-tauri-drag-region
            className="text-xs font-bold text-[var(--ind-ink)] tracking-[0.08em] uppercase truncate"
          >
            MYDEVICE
          </span>
          <button
            type="button"
            onClick={() => onOpenActiveShield?.()}
            title={
              en
                ? "Open Active Shield (real-time local protection)"
                : "Buka Active Shield (proteksi lokal real-time)"
            }
            className="hidden sm:inline-flex items-center gap-1.5 px-2 py-[3px] rounded-[4px] border border-[var(--ind-line)] bg-[var(--ind-mod)] hover:bg-[var(--ind-mod-2)] ind-mono text-[10px] font-semibold tracking-[0.06em] text-[var(--ind-ink-2)] cursor-pointer transition"
          >
            <span
              className="w-[7px] h-[7px] rounded-[1.5px] shrink-0"
              style={{
                backgroundColor: watchdogEnabled ? "var(--ind-ok)" : "var(--ind-warn)",
              }}
            />
            {watchdogEnabled
              ? en
                ? "SHIELD ACTIVE"
                : "SHIELD AKTIF"
              : en
              ? "SHIELD PAUSED"
              : "SHIELD JEDA"}
          </button>
          {activeBoostApp && (
            <span
              title={
                en
                  ? `Auto-Booster active for ${activeBoostApp}`
                  : `Auto-Booster aktif otomatis untuk ${activeBoostApp}`
              }
              className="hidden md:inline-flex items-center gap-1 px-2 py-[3px] rounded-[4px] ind-mono text-[10px] font-bold tracking-[0.05em] border"
              style={{
                backgroundColor: "var(--accent-soft)",
                borderColor: "var(--accent-border)",
                color: "var(--accent-hex)",
              }}
            >
              <Zap className="w-3 h-3" />
              BOOST: {activeBoostApp}
            </span>
          )}
        </div>

        {/* Center: Command Palette Trigger */}
        <button
          type="button"
          onClick={onOpenCommandPalette}
          className="hidden md:flex items-center justify-between gap-2 w-80 lg:w-[400px] h-7 px-3 rounded-[5px] bg-[var(--ind-mod)] hover:bg-[var(--ind-mod-2)] border border-[var(--ind-line)] text-[11.5px] text-[var(--ind-muted)] hover:text-[var(--ind-ink-2)] transition cursor-pointer"
        >
          <span className="flex items-center gap-2 truncate">
            <Search className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{t(language, "searchPlaceholder")}</span>
          </span>
          {commandPaletteShortcut && (
            <kbd className="px-1.5 py-[1px] rounded-[3px] bg-[var(--ind-bg)] border border-[var(--ind-line-strong)] ind-mono text-[10px] text-[var(--ind-ink-2)] shrink-0">
              {commandPaletteShortcut}
            </kbd>
          )}
        </button>

        {/* Right: Instrument Pills & Window Controls */}
        <div className="flex items-center gap-1.5">
          {updateAvailableVersion && updateStage !== "idle" && (
            <button
              type="button"
              disabled={updateStage === "downloading" || updateStage === "installing"}
              onClick={() => onTriggerUpdate?.()}
              title={
                en
                  ? `Download verified MyDevice v${updateAvailableVersion} update and restart automatically`
                  : `Unduh update resmi MyDevice v${updateAvailableVersion} (terverifikasi Ed25519) lalu restart otomatis`
              }
              className="inline-flex items-center gap-1.5 h-[26px] px-2.5 rounded-[4px] ind-mono text-[10.5px] font-bold tracking-[0.04em] border bg-[var(--ind-mod)] hover:bg-[var(--ind-mod-2)] disabled:opacity-80 transition cursor-pointer"
              style={{
                borderColor: "var(--ind-ok)",
                color: "var(--ind-ok)",
              }}
            >
              {updateStage === "downloading" ? (
                <>
                  <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                  <span>{updateProgressPct}%</span>
                </>
              ) : updateStage === "installing" ? (
                <>
                  <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                  <span>{en ? "RESTARTING..." : "MEMULAI ULANG..."}</span>
                </>
              ) : (
                <>
                  <span
                    className="w-[6px] h-[6px] rounded-[1.5px] shrink-0"
                    style={{ backgroundColor: "var(--ind-ok)" }}
                  />
                  <Download className="w-3 h-3 shrink-0" />
                  <span className="hidden lg:inline">
                    {en
                      ? `RESTART TO UPDATE v${updateAvailableVersion}`
                      : `RESTART UPDATE v${updateAvailableVersion}`}
                  </span>
                  <span className="lg:hidden">v{updateAvailableVersion}</span>
                </>
              )}
            </button>
          )}

          {/* Alert Center */}
          <div className="relative" ref={popoverRef}>
            <button
              type="button"
              onClick={() => setAlertsOpen((v) => !v)}
              title={en ? "Alert History" : "Riwayat Peringatan"}
              aria-label={en ? "Alert History" : "Riwayat Peringatan"}
              className="relative inline-flex items-center justify-center gap-1 h-[26px] min-w-[26px] px-1.5 rounded-[4px] ind-mono text-[10.5px] font-semibold border transition cursor-pointer"
              style={
                alertsOpen
                  ? {
                      backgroundColor: "var(--ind-mod-2)",
                      borderColor: "var(--accent-hex)",
                      color: "var(--ind-ink)",
                    }
                  : unreadAlertCount > 0
                  ? {
                      backgroundColor: "var(--ind-mod)",
                      borderColor: "var(--ind-bad)",
                      color: "var(--ind-ink)",
                    }
                  : {
                      backgroundColor: "var(--ind-mod)",
                      borderColor: "var(--ind-line)",
                      color: "var(--ind-ink-2)",
                    }
              }
            >
              <Bell className="w-3.5 h-3.5 shrink-0" />
              {unreadAlertCount > 0 && (
                <span
                  className="min-w-[16px] h-4 px-1 rounded-[3px] text-white text-[9px] font-bold flex items-center justify-center leading-none"
                  style={{ backgroundColor: "var(--ind-bad)" }}
                >
                  {unreadAlertCount > 99 ? "99+" : unreadAlertCount}
                </span>
              )}
            </button>

            {alertsOpen && (
              <div className="absolute right-0 mt-1.5 w-[340px] sm:w-[400px] rounded-[8px] border border-[var(--ind-line-strong)] bg-[var(--ind-bg)] shadow-2xl overflow-hidden z-50">
                <div className="px-3.5 py-2.5 border-b border-[var(--ind-line)] bg-[var(--ind-rail)] flex items-center justify-between gap-2">
                  <div className="ind-mono text-[10.5px] font-bold tracking-[0.08em] uppercase text-[var(--ind-ink)] flex items-center gap-1.5">
                    <span>
                      ALERT<span style={{ color: "var(--accent-hex)" }} className="mx-1">/</span>
                      {en ? "CENTER" : "PUSAT"}
                    </span>
                    <span className="px-1.5 py-[1px] rounded-[3px] border border-[var(--ind-line)] bg-[var(--ind-mod)] text-[9.5px] text-[var(--ind-muted)]">
                      {alertHistory.length}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {unreadAlertCount > 0 && (
                      <button
                        type="button"
                        onClick={() => onMarkAlertsRead?.()}
                        title={en ? "Mark all read" : "Tandai semua dibaca"}
                        className="px-2 py-[3px] rounded-[4px] border border-[var(--ind-line-strong)] bg-[var(--ind-mod)] hover:bg-[var(--ind-mod-2)] ind-mono text-[9.5px] font-bold tracking-[0.06em] text-[var(--ind-ink-2)] cursor-pointer transition"
                      >
                        {en ? "READ" : "DIBACA"}
                      </button>
                    )}
                    {alertHistory.length > 0 && (
                      <button
                        type="button"
                        onClick={() => onClearAlerts?.()}
                        title={en ? "Clear history" : "Bersihkan riwayat"}
                        className="px-2 py-[3px] rounded-[4px] border border-[var(--ind-line-strong)] bg-[var(--ind-mod)] hover:border-[var(--ind-bad)] hover:text-[var(--ind-bad)] ind-mono text-[9.5px] font-bold tracking-[0.06em] text-[var(--ind-muted)] cursor-pointer transition"
                      >
                        {en ? "CLEAR" : "HAPUS"}
                      </button>
                    )}
                  </div>
                </div>

                <div className="p-2.5 max-h-80 overflow-y-auto space-y-2">
                  {alertHistory.length === 0 ? (
                    <div className="ind-mod p-4 text-center space-y-1.5">
                      <div className="inline-flex items-center gap-1.5 ind-mono text-[10.5px] font-bold tracking-[0.07em] text-[var(--ind-ok)]">
                        <span
                          className="w-[7px] h-[7px] rounded-[1.5px] shrink-0"
                          style={{ backgroundColor: "var(--ind-ok)" }}
                        />
                        {en ? "SYSTEM NOMINAL · 0 ALERTS" : "SISTEM NORMAL · 0 PERINGATAN"}
                      </div>
                      <p className="text-[11px] text-[var(--ind-muted)] leading-relaxed">
                        {en
                          ? "Active Shield and system alerts will be logged here."
                          : "Peringatan Active Shield & sistem akan dicatat di sini."}
                      </p>
                    </div>
                  ) : (
                    alertHistory.slice(0, 20).map((item) => {
                      const sevColor =
                        item.severity === "high"
                          ? "var(--ind-bad)"
                          : item.severity === "warning"
                          ? "var(--ind-warn)"
                          : "var(--ind-ok)";
                      const sevLabel =
                        item.severity === "high"
                          ? en
                            ? "HIGH"
                            : "TINGGI"
                          : item.severity === "warning"
                          ? en
                            ? "WARN"
                            : "SEDANG"
                          : "INFO";
                      return (
                        <div
                          key={item.id}
                          className="ind-mod px-3 py-2.5 space-y-1"
                          style={{
                            borderLeft: `3px solid ${sevColor}`,
                            backgroundColor: !item.read ? "var(--ind-mod-2)" : "var(--ind-mod)",
                          }}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className="inline-flex items-center gap-1.5 px-1.5 py-[1px] rounded-[3px] border ind-mono text-[9px] font-bold tracking-[0.07em]"
                              style={{
                                borderColor: sevColor,
                                color: sevColor,
                                backgroundColor: "var(--ind-rail)",
                              }}
                            >
                              <span
                                className="w-[5px] h-[5px] rounded-[1px]"
                                style={{ backgroundColor: sevColor }}
                              />
                              {sevLabel}
                            </span>
                            <span className="text-[10px] ind-mono text-[var(--ind-muted)] shrink-0">
                              {item.time}
                            </span>
                          </div>
                          <div className="text-[12px] font-bold text-[var(--ind-ink)] truncate">
                            {item.title}
                          </div>
                          <p className="text-[11px] text-[var(--ind-muted)] break-words leading-snug">
                            {item.detail}
                          </p>
                        </div>
                      );
                    })
                  )}
                </div>

                <div className="px-3.5 py-2 border-t border-[var(--ind-line)] bg-[var(--ind-rail)] flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 ind-mono text-[9.5px] font-bold tracking-[0.06em] text-[var(--ind-muted)]">
                    <span
                      className="w-[6px] h-[6px] rounded-[1.5px]"
                      style={{
                        backgroundColor: watchdogEnabled ? "var(--ind-ok)" : "var(--ind-warn)",
                      }}
                    />
                    {watchdogEnabled
                      ? en
                        ? "SHIELD ACTIVE"
                        : "SHIELD AKTIF"
                      : en
                      ? "SHIELD PAUSED"
                      : "SHIELD JEDA"}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setAlertsOpen(false);
                      onOpenActiveShield?.();
                    }}
                    className="ind-mono text-[10px] font-bold tracking-[0.06em] hover:opacity-80 cursor-pointer"
                    style={{ color: "var(--accent-hex)" }}
                  >
                    {en ? "OPEN ACTIVE SHIELD →" : "BUKA ACTIVE SHIELD →"}
                  </button>
                </div>
              </div>
            )}
          </div>

          {onToggleLiteMode && (
            <button
              type="button"
              onClick={onToggleLiteMode}
              title={
                en
                  ? "Low-RAM Lite Mode: polling ≥ 3.5s, simplified effects, and trims WebView2 memory"
                  : "Mode Hemat RAM (Lite): polling ≥ 3,5 dtk, efek visual diringankan & pangkas memori WebView2"
              }
              className="hidden sm:inline-flex items-center gap-1.5 h-[26px] px-2.5 rounded-[4px] ind-mono text-[10.5px] font-semibold tracking-[0.05em] border transition cursor-pointer"
              style={
                liteMode
                  ? {
                      backgroundColor: "var(--ind-mod)",
                      borderColor: "var(--ind-ok)",
                      color: "var(--ind-ok)",
                    }
                  : {
                      backgroundColor: "var(--ind-mod)",
                      borderColor: "var(--ind-line)",
                      color: "var(--ind-ink-2)",
                    }
              }
            >
              {liteMode && (
                <span
                  className="w-[5px] h-[5px] rounded-[1px] shrink-0"
                  style={{ backgroundColor: "var(--ind-ok)" }}
                />
              )}
              LITE
            </button>
          )}

          <button
            type="button"
            onClick={onToggleFocusMode}
            title={
              en
                ? "Focus / Gaming Mode: Best Performance + Mini HUD + mute non-critical alerts"
                : "Focus / Gaming Mode: Performa Maks + Mini HUD + senyapkan alert non-kritis"
            }
            className="hidden sm:inline-flex items-center justify-center h-[26px] px-2.5 rounded-[4px] ind-mono text-[10.5px] font-semibold tracking-[0.05em] border transition cursor-pointer"
            style={
              focusMode
                ? {
                    backgroundColor: "var(--accent-soft)",
                    borderColor: "var(--accent-border)",
                    color: "var(--accent-hex)",
                  }
                : {
                    backgroundColor: "var(--ind-mod)",
                    borderColor: "var(--ind-line)",
                    color: "var(--ind-ink-2)",
                  }
            }
          >
            {focusMode ? (en ? "FOCUS ON" : "FOCUS ON") : "FOCUS"}
          </button>

          {onToggleLightMode && (
            <button
              type="button"
              onClick={onToggleLightMode}
              title={
                lightMode
                  ? en
                    ? "Switch to Dark Mode (Matte Obsidian)"
                    : "Ganti ke Mode Gelap (Matte Obsidian)"
                  : en
                  ? "Switch to Light Mode (Pale Aluminum)"
                  : "Ganti ke Mode Terang (Pale Aluminum)"
              }
              aria-label={
                lightMode
                  ? en
                    ? "Switch to Dark Mode (Matte Obsidian)"
                    : "Ganti ke Mode Gelap (Matte Obsidian)"
                  : en
                  ? "Switch to Light Mode (Pale Aluminum)"
                  : "Ganti ke Mode Terang (Pale Aluminum)"
              }
              className="inline-flex items-center justify-center w-[26px] h-[26px] rounded-[4px] bg-[var(--ind-mod)] hover:bg-[var(--ind-mod-2)] border border-[var(--ind-line)] text-[var(--ind-ink-2)] hover:text-[var(--ind-ink)] transition cursor-pointer"
            >
              {lightMode ? (
                <Sun className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--accent-hex)" }} />
              ) : (
                <Moon className="w-3.5 h-3.5 shrink-0" />
              )}
            </button>
          )}

          <button
            type="button"
            onClick={onToggleLanguage}
            title="Ganti Bahasa / Switch Language (ID / EN)"
            className="inline-flex items-center justify-center h-[26px] px-2.5 rounded-[4px] bg-[var(--ind-mod)] hover:bg-[var(--ind-mod-2)] border border-[var(--ind-line)] ind-mono text-[10.5px] font-bold tracking-[0.05em] text-[var(--ind-ink-2)] cursor-pointer mr-1"
          >
            {language.toUpperCase()}
          </button>

          <button
            type="button"
            onClick={handleMinimize}
            aria-label="Minimize"
            className="w-8 h-7 flex items-center justify-center rounded-[4px] hover:bg-[var(--ind-mod-2)] text-[var(--ind-muted)] hover:text-[var(--ind-ink)] transition cursor-pointer"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleMaximize}
            aria-label="Maximize"
            className="w-8 h-7 flex items-center justify-center rounded-[4px] hover:bg-[var(--ind-mod-2)] text-[var(--ind-muted)] hover:text-[var(--ind-ink)] transition cursor-pointer"
          >
            {maximized ? <Copy className="w-3 h-3" /> : <Square className="w-3 h-3" />}
          </button>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close"
            className="w-8 h-7 flex items-center justify-center rounded-[4px] hover:bg-rose-600 text-[var(--ind-muted)] hover:text-white transition cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>
    );
  }
);
