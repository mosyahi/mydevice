import React, { useEffect, useRef, useState } from "react";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import {
  Bell,
  CheckCheck,
  Download,
  Feather,
  Flame,
  Globe,
  Loader2,
  Minus,
  Search,
  ShieldAlert,
  ShieldCheck,
  Square,
  Trash2,
  X,
  Zap,
  Copy,
} from "lucide-react";
import type { AlertHistoryItem, AppLanguage } from "../types";
import { t } from "../utils/i18n";

interface TitlebarProps {
  language: AppLanguage;
  onToggleLanguage: () => void;
  focusMode: boolean;
  onToggleFocusMode: () => void;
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
  onTriggerUpdate?: () => void;
  onOpenCommandPalette: () => void;
}

export const Titlebar: React.FC<TitlebarProps> = React.memo(
  ({
    language,
    onToggleLanguage,
    focusMode,
    onToggleFocusMode,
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
        className="h-9 shrink-0 bg-slate-900 border-b border-slate-800 flex items-center justify-between px-3 select-none relative z-40"
      >
        {/* Left: App Brand */}
        <div data-tauri-drag-region className="flex items-center gap-2 min-w-0">
          <img
            src="/logo.png"
            alt="MyDevice"
            className="w-4.5 h-4.5 object-contain pointer-events-none"
          />
          <span
            data-tauri-drag-region
            className="text-xs font-semibold text-slate-200 tracking-tight truncate"
          >
            MyDevice
          </span>
          {watchdogEnabled && (
            <button
              type="button"
              onClick={() => onOpenActiveShield?.()}
              title={
                en
                  ? "Open Active Shield (real-time local protection)"
                  : "Buka Active Shield (proteksi lokal real-time)"
              }
              className="hidden sm:inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/25 text-[10px] font-medium text-emerald-400 cursor-pointer transition"
            >
              <ShieldCheck className="w-3 h-3" />
              Active Shield
            </button>
          )}
          {activeBoostApp && (
            <span
              title={
                en
                  ? `Auto-Booster active for ${activeBoostApp}`
                  : `Auto-Booster aktif otomatis untuk ${activeBoostApp}`
              }
              className="hidden sm:inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/35 text-[10px] font-semibold text-amber-300"
            >
              <Zap className="w-3 h-3" />
              Boost: {activeBoostApp}
            </span>
          )}
        </div>

        {/* Center: Command Palette Trigger */}
        <button
          onClick={onOpenCommandPalette}
          className="hidden md:flex items-center gap-2 px-3 py-1 rounded-md bg-slate-950 hover:bg-slate-800 border border-slate-800 text-[11px] text-slate-400 hover:text-slate-200 transition cursor-pointer w-72 justify-between"
        >
          <span className="flex items-center gap-1.5 truncate">
            <Search className="w-3 h-3 shrink-0" />
            <span className="truncate">{t(language, "searchPlaceholder")}</span>
          </span>
          <kbd className="px-1.5 py-0.2 rounded bg-slate-900 border border-slate-700 font-mono text-[10px] text-slate-400 shrink-0">
            Ctrl+K
          </kbd>
        </button>

        {/* Right: Restart to Update, Alert Center, Focus Mode, Language & Native Window Controls */}
        <div className="flex items-center gap-1">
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
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/45 text-emerald-300 disabled:opacity-80 transition cursor-pointer"
            >
              {updateStage === "downloading" ? (
                <>
                  <Loader2 className="w-3 h-3 animate-spin" />
                  <span>{updateProgressPct}%</span>
                </>
              ) : updateStage === "installing" ? (
                <>
                  <Loader2 className="w-3 h-3 animate-spin" />
                  <span>{en ? "Restarting..." : "Memulai ulang..."}</span>
                </>
              ) : (
                <>
                  <Download className="w-3 h-3" />
                  <span className="hidden lg:inline">
                    {en
                      ? `Restart to Update (v${updateAvailableVersion})`
                      : `Restart untuk Update (v${updateAvailableVersion})`}
                  </span>
                  <span className="lg:hidden">Update v{updateAvailableVersion}</span>
                </>
              )}
            </button>
          )}
          <div className="relative" ref={popoverRef}>
            <button
              type="button"
              onClick={() => setAlertsOpen((v) => !v)}
              title={en ? "Alert History" : "Riwayat Peringatan"}
              className={`relative flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium border transition cursor-pointer ${
                alertsOpen
                  ? "bg-slate-800 text-slate-100 border-slate-600"
                  : "bg-slate-950 hover:bg-slate-800 text-slate-400 hover:text-slate-200 border-slate-800"
              }`}
            >
              <Bell className="w-3 h-3" />
              <span className="hidden sm:inline">Alert</span>
              {unreadAlertCount > 0 && (
                <span className="ml-0.5 min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-white text-[9px] font-bold flex items-center justify-center leading-none">
                  {unreadAlertCount > 99 ? "99+" : unreadAlertCount}
                </span>
              )}
            </button>

            {alertsOpen && (
              <div className="absolute right-0 mt-1.5 w-80 sm:w-96 rounded-xl bg-slate-900 border border-slate-700 shadow-2xl overflow-hidden z-50">
                <div className="px-3.5 py-2.5 border-b border-slate-800 flex items-center justify-between gap-2">
                  <div className="text-xs font-bold text-slate-100 flex items-center gap-1.5">
                    <Bell className="w-3.5 h-3.5 text-cyan-400" />
                    {en ? "Alert Center" : "Pusat Peringatan"}
                    {alertHistory.length > 0 && (
                      <span className="text-[10px] font-semibold text-slate-400">
                        ({alertHistory.length})
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1">
                    {unreadAlertCount > 0 && (
                      <button
                        type="button"
                        onClick={() => onMarkAlertsRead?.()}
                        title={en ? "Mark all read" : "Tandai semua dibaca"}
                        className="px-1.5 py-1 rounded hover:bg-slate-800 text-[10px] text-slate-300 flex items-center gap-1 cursor-pointer"
                      >
                        <CheckCheck className="w-3 h-3" />
                        {en ? "Read" : "Dibaca"}
                      </button>
                    )}
                    {alertHistory.length > 0 && (
                      <button
                        type="button"
                        onClick={() => onClearAlerts?.()}
                        title={en ? "Clear history" : "Bersihkan riwayat"}
                        className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-rose-400 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="max-h-72 overflow-y-auto divide-y divide-slate-800/80">
                  {alertHistory.length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-400 space-y-1">
                      <ShieldCheck className="w-6 h-6 text-emerald-400 mx-auto" />
                      <div className="font-semibold text-slate-200">
                        {en ? "No recent alerts" : "Belum ada peringatan"}
                      </div>
                      <p className="text-[10.5px]">
                        {en
                          ? "Active Shield and system alerts will be logged here."
                          : "Peringatan Active Shield & sistem akan dicatat di sini."}
                      </p>
                    </div>
                  ) : (
                    alertHistory.slice(0, 20).map((item) => (
                      <div
                        key={item.id}
                        className={`px-3.5 py-2.5 text-xs ${
                          !item.read ? "bg-slate-800/40" : ""
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            {item.severity === "high" ? (
                              <ShieldAlert className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                            ) : item.severity === "warning" ? (
                              <ShieldAlert className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                            ) : (
                              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                            )}
                            <span className="font-semibold text-slate-100 truncate">
                              {item.title}
                            </span>
                          </div>
                          <span className="text-[10px] font-mono text-slate-500 shrink-0">
                            {item.time}
                          </span>
                        </div>
                        <p className="text-[10.5px] text-slate-400 mt-1 break-words leading-snug">
                          {item.detail}
                        </p>
                      </div>
                    ))
                  )}
                </div>

                <div className="px-3.5 py-2 border-t border-slate-800 bg-slate-950/60 flex items-center justify-between">
                  <span className="text-[10px] text-slate-500">
                    {watchdogEnabled
                      ? en
                        ? "Active Shield monitoring"
                        : "Active Shield memantau"
                      : en
                      ? "Active Shield paused"
                      : "Active Shield dijeda"}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setAlertsOpen(false);
                      onOpenActiveShield?.();
                    }}
                    className="text-[11px] font-semibold text-cyan-400 hover:text-cyan-300 cursor-pointer"
                  >
                    {en ? "Open Active Shield →" : "Buka Active Shield →"}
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
              className={`flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium border transition cursor-pointer ${
                liteMode
                  ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/40"
                  : "bg-slate-950 hover:bg-slate-800 text-slate-400 hover:text-slate-200 border-slate-800"
              }`}
            >
              <Feather className="w-3 h-3" />
              <span className="hidden lg:inline">Lite</span>
            </button>
          )}

          <button
            onClick={onToggleFocusMode}
            title={
              en
                ? "Focus / Gaming Mode: Best Performance + Mini HUD + mute non-critical alerts"
                : "Focus / Gaming Mode: Performa Maks + Mini HUD + senyapkan alert non-kritis"
            }
            className={`flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium border transition cursor-pointer ${
              focusMode
                ? "bg-amber-500/15 text-amber-400 border-amber-500/40"
                : "bg-slate-950 hover:bg-slate-800 text-slate-400 hover:text-slate-200 border-slate-800"
            }`}
          >
            <Flame className="w-3 h-3" />
            <span className="hidden sm:inline">
              {focusMode ? t(language, "focusOn") : t(language, "focusMode")}
            </span>
          </button>

          <button
            onClick={onToggleLanguage}
            title="Ganti Bahasa / Switch Language (ID / EN)"
            className="flex items-center gap-1 px-2 py-1 rounded-md bg-slate-950 hover:bg-slate-800 border border-slate-800 text-[10px] font-bold text-slate-300 cursor-pointer mr-1"
          >
            <Globe className="w-3 h-3 text-slate-400" />
            {language.toUpperCase()}
          </button>

          <button
            onClick={handleMinimize}
            aria-label="Minimize"
            className="w-8 h-7 flex items-center justify-center rounded hover:bg-slate-800 text-slate-400 hover:text-slate-100 transition cursor-pointer"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={handleMaximize}
            aria-label="Maximize"
            className="w-8 h-7 flex items-center justify-center rounded hover:bg-slate-800 text-slate-400 hover:text-slate-100 transition cursor-pointer"
          >
            {maximized ? <Copy className="w-3 h-3" /> : <Square className="w-3 h-3" />}
          </button>
          <button
            onClick={handleClose}
            aria-label="Close"
            className="w-8 h-7 flex items-center justify-center rounded hover:bg-rose-600 text-slate-400 hover:text-white transition cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>
    );
  }
);
