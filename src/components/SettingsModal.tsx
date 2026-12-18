import React, { useEffect, useState } from "react";
import { X, Palette, Bell, Gauge, Keyboard, Sun, Moon, ShieldCheck, Globe, Sparkles, Thermometer } from "lucide-react";
import { api } from "../api";
import type { AccentTheme, AppSettings } from "../types";
import { formatBytes } from "../utils/format";
import { IS_LINUX } from "../utils/platform";

interface SettingsModalProps {
  settings: AppSettings;
  onChange: (next: AppSettings) => void;
  onRunAutoCleanNow: () => void;
  onClose: () => void;
  onToast: (type: "success" | "error" | "info", text: string) => void;
}

const ACCENTS: { id: AccentTheme; label: string; dot: string }[] = [
  { id: "cyan", label: "Steel Blue", dot: "bg-blue-500" },
  { id: "emerald", label: "Emerald", dot: "bg-emerald-500" },
  { id: "amber", label: "Amber", dot: "bg-amber-500" },
  { id: "violet", label: "Indigo", dot: "bg-indigo-500" },
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  settings,
  onChange,
  onRunAutoCleanNow,
  onClose,
  onToast,
}) => {
  const en = settings.language === "en";
  const [ramDraft, setRamDraft] = useState(String(settings.ramAlertThreshold));
  const [cpuDraft, setCpuDraft] = useState(String(settings.cpuAlertThreshold));
  const [diskDraft, setDiskDraft] = useState(String(settings.diskLowGbThreshold));
  const [autoCleanDiskDraft, setAutoCleanDiskDraft] = useState(
    String(settings.autoCleanLowDiskGb)
  );

  useEffect(() => {
    setRamDraft(String(settings.ramAlertThreshold));
    setCpuDraft(String(settings.cpuAlertThreshold));
    setDiskDraft(String(settings.diskLowGbThreshold));
    setAutoCleanDiskDraft(String(settings.autoCleanLowDiskGb));
  }, [
    settings.ramAlertThreshold,
    settings.cpuAlertThreshold,
    settings.diskLowGbThreshold,
    settings.autoCleanLowDiskGb,
  ]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const commitClamped = (
    raw: string,
    min: number,
    max: number,
    fallback: number,
    field: "ramAlertThreshold" | "cpuAlertThreshold" | "diskLowGbThreshold" | "autoCleanLowDiskGb",
    setDraft: (v: string) => void
  ) => {
    const parsed = Math.round(Number(raw));
    const safe = Number.isFinite(parsed) && raw.trim() !== ""
      ? Math.min(max, Math.max(min, parsed))
      : fallback;
    setDraft(String(safe));
    if (settings[field] !== safe) {
      onChange({ ...settings, [field]: safe });
    }
  };
  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-xl bg-slate-900 border border-slate-800 p-5 shadow-2xl space-y-4 max-h-[88vh] overflow-y-auto"
      >
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <h3 className="text-sm font-bold text-slate-50">
            {en ? "Application Settings" : "Pengaturan Aplikasi"}
          </h3>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Accent Theme & Light/Dark */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-2 text-xs font-semibold text-slate-200">
              <Palette className="w-4 h-4 text-cyan-400" />{" "}
              {en ? "Appearance & Accent Color" : "Tampilan & Warna Aksen"}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                onClick={() =>
                  onChange({ ...settings, language: settings.language === "id" ? "en" : "id" })
                }
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-800 text-xs font-medium text-slate-200 cursor-pointer"
              >
                <Globe className="w-3.5 h-3.5 text-slate-400" />
                {settings.language === "id" ? "Indonesia" : "English"}
              </button>
              <button
                onClick={() => onChange({ ...settings, lightMode: !settings.lightMode })}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-800 text-xs font-medium text-slate-200 cursor-pointer"
              >
                {settings.lightMode ? (
                  <Sun className="w-3.5 h-3.5 text-amber-500" />
                ) : (
                  <Moon className="w-3.5 h-3.5 text-cyan-400" />
                )}
                {settings.lightMode ? "Light" : "Dark"}
              </button>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {ACCENTS.map((a) => (
              <button
                key={a.id}
                onClick={() => onChange({ ...settings, theme: a.id })}
                className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-xs font-medium cursor-pointer transition ${
                  settings.theme === a.id
                    ? "bg-slate-800 border-cyan-500/60 text-slate-50 font-semibold"
                    : "bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200"
                }`}
              >
                <span className={`w-2.5 h-2.5 rounded-full ${a.dot}`} />
                {a.label}
              </button>
            ))}
          </div>
        </div>

        {/* Polling Interval */}
        <div className="space-y-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
            <Gauge className="w-4 h-4 text-cyan-400" />{" "}
            {en ? "Sensor Refresh Interval" : "Interval Pembaruan Sensor"}
          </div>
          <div className="grid grid-cols-3 gap-2">
            {[
              { ms: 1000, label: en ? "Fast (1s)" : "Cepat (1s)" },
              { ms: 1500, label: "Normal (1.5s)" },
              { ms: 3000, label: en ? "Eco (3s)" : "Hemat (3s)" },
            ].map((opt) => (
              <button
                key={opt.ms}
                onClick={() => onChange({ ...settings, pollIntervalMs: opt.ms })}
                className={`py-2 rounded-lg border text-xs font-medium cursor-pointer ${
                  settings.pollIntervalMs === opt.ms
                    ? "bg-slate-800 border-cyan-500/60 text-slate-50 font-semibold"
                    : "bg-slate-950 border-slate-800 text-slate-400"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Live Taskbar Temperature Icon (Core Temp Mode) */}
        <div className="rounded-lg bg-slate-950 border border-slate-800 p-3 flex items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <Thermometer className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
            <div>
              <div className="text-xs font-semibold text-slate-100">
                {IS_LINUX
                  ? en
                    ? "Live System Tray Temperature Icon (Core Temp Mode)"
                    : "Live Temperature di System Tray (Mode Core Temp)"
                  : en
                  ? "Live Taskbar Temperature Icon (Core Temp Mode)"
                  : "Live Temperature di Taskbar (Mode Core Temp)"}
              </div>
              <div className="text-[11px] text-slate-400">
                {IS_LINUX
                  ? en
                    ? "Show real-time temperature directly in the system tray (AppIndicator), even when minimized."
                    : "Tampilkan angka suhu real-time langsung di system tray (AppIndicator), tetap aktif saat minimize ke tray."
                  : en
                  ? 'Show real-time temperature directly in the Windows System Tray, even when minimized. Tip: drag the icon out of the "^" tray chevron to pin it permanently.'
                  : 'Tampilkan angka suhu real-time langsung di ikon System Tray Windows, tetap aktif saat minimize ke tray. Tip: seret ikon dari panah "^" ke taskbar agar selalu terlihat.'}
              </div>
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.trayTempIcon}
            onChange={(e) => onChange({ ...settings, trayTempIcon: e.target.checked })}
            className="accent-blue-500 w-4 h-4 cursor-pointer shrink-0"
          />
        </div>

        {/* Security Watchdog Toggle */}
        <div className="rounded-lg bg-slate-950 border border-slate-800 p-3 flex items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <div>
              <div className="text-xs font-semibold text-slate-100">
                Live Security &amp; Privacy Watchdog
              </div>
              <div className="text-[11px] text-slate-400">
                {en
                  ? "Send instant notifications when a new app activates Camera/Microphone or adds a Startup entry."
                  : "Beri notifikasi otomatis jika ada aplikasi baru mengakses Kamera/Mikrofon atau menambah item Startup."}
              </div>
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.watchdogEnabled}
            onChange={(e) => onChange({ ...settings, watchdogEnabled: e.target.checked })}
            className="accent-blue-500 w-4 h-4 cursor-pointer shrink-0"
          />
        </div>

        {/* Smart Alerts */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-2 text-xs font-semibold text-slate-200">
              <Bell className="w-4 h-4 text-cyan-400" />{" "}
              {IS_LINUX
                ? en
                  ? "Smart Alerts (Desktop Notifications)"
                  : "Smart Alerts (Notifikasi Desktop)"
                : en
                ? "Smart Alerts (Windows Notifications)"
                : "Smart Alerts (Notifikasi Windows)"}
            </span>
            <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.alertsEnabled}
                onChange={(e) => onChange({ ...settings, alertsEnabled: e.target.checked })}
                className="accent-blue-500"
              />
              {en ? "Enabled" : "Aktif"}
            </label>
          </div>
          <div className="grid grid-cols-3 gap-2 text-xs">
            <label className="rounded-lg bg-slate-950 border border-slate-800 p-2.5">
              <span className="text-[10px] text-slate-400 block">RAM &gt; (%)</span>
              <input
                type="number"
                min={50}
                max={99}
                value={ramDraft}
                onChange={(e) => setRamDraft(e.target.value)}
                onBlur={() =>
                  commitClamped(ramDraft, 50, 99, 90, "ramAlertThreshold", setRamDraft)
                }
                className="w-full mt-1 bg-transparent font-mono font-bold text-slate-100 focus:outline-none"
              />
            </label>
            <label className="rounded-lg bg-slate-950 border border-slate-800 p-2.5">
              <span className="text-[10px] text-slate-400 block">CPU &gt; (%)</span>
              <input
                type="number"
                min={50}
                max={100}
                value={cpuDraft}
                onChange={(e) => setCpuDraft(e.target.value)}
                onBlur={() =>
                  commitClamped(cpuDraft, 50, 100, 95, "cpuAlertThreshold", setCpuDraft)
                }
                className="w-full mt-1 bg-transparent font-mono font-bold text-slate-100 focus:outline-none"
              />
            </label>
            <label className="rounded-lg bg-slate-950 border border-slate-800 p-2.5">
              <span className="text-[10px] text-slate-400 block">
                {IS_LINUX ? "Disk / < (GB)" : "Disk C: < (GB)"}
              </span>
              <input
                type="number"
                min={1}
                max={100}
                value={diskDraft}
                onChange={(e) => setDiskDraft(e.target.value)}
                onBlur={() =>
                  commitClamped(diskDraft, 1, 100, 15, "diskLowGbThreshold", setDiskDraft)
                }
                className="w-full mt-1 bg-transparent font-mono font-bold text-slate-100 focus:outline-none"
              />
            </label>
          </div>
          <button
            onClick={() =>
              api
                .sendNotification(
                  "MyDevice",
                  en
                    ? "Smart Alerts desktop notifications are working normally."
                    : "Notifikasi Smart Alerts berjalan normal."
                )
                .then(() =>
                  onToast(
                    "success",
                    IS_LINUX
                      ? en
                        ? "Test notification sent."
                        : "Tes notifikasi dikirim."
                      : en
                      ? "Test Windows notification sent."
                      : "Tes notifikasi Windows dikirim."
                  )
                )
                .catch((e) => onToast("error", String(e)))
            }
            className="text-[11px] font-medium text-cyan-400 hover:underline cursor-pointer"
          >
            {en ? "Send Test Desktop Notification →" : "Kirim Tes Notifikasi Desktop →"}
          </button>
        </div>

        {/* Scheduled Auto-Clean */}
        <div className="rounded-lg bg-slate-950 border border-slate-800 p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <Sparkles className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
              <div>
                <div className="text-xs font-semibold text-slate-100">
                  {IS_LINUX
                    ? en
                      ? "Scheduled Safe Auto-Clean (/tmp & Cache)"
                      : "Auto-Clean Terjadwal (/tmp & Cache)"
                    : en
                    ? "Scheduled Safe Auto-Clean (%TEMP%)"
                    : "Auto-Clean Terjadwal (%TEMP%)"}
                </div>
                <div className="text-[11px] text-slate-400">
                  {IS_LINUX
                    ? en
                      ? "Automatically clean safe user temp & browser cache on schedule or when root (/) space gets low."
                      : "Bersihkan file sementara (/tmp) & cache browser secara otomatis sesuai jadwal atau saat ruang partisi / menipis."
                    : en
                    ? "Automatically clean safe user temp & browser cache on schedule or when Drive C: gets low."
                    : "Bersihkan file sementara (%TEMP%) & cache browser secara otomatis sesuai jadwal atau saat Drive C: menipis."}
                </div>
              </div>
            </div>
            <input
              type="checkbox"
              checked={settings.autoCleanEnabled}
              onChange={(e) => onChange({ ...settings, autoCleanEnabled: e.target.checked })}
              className="accent-blue-500 w-4 h-4 cursor-pointer shrink-0"
            />
          </div>

          <div className="grid grid-cols-2 gap-2 text-xs">
            <label className="rounded-lg bg-slate-900 border border-slate-800 p-2">
              <span className="text-[10px] text-slate-400 block">
                {en ? "Interval (days)" : "Interval (hari)"}
              </span>
              <select
                value={settings.autoCleanIntervalDays}
                onChange={(e) =>
                  onChange({ ...settings, autoCleanIntervalDays: Number(e.target.value) || 7 })
                }
                className="w-full mt-1 bg-slate-900 font-mono font-bold text-slate-100 focus:outline-none"
              >
                <option value={3}>{en ? "Every 3 days" : "Tiap 3 hari"}</option>
                <option value={7}>{en ? "Weekly (7 days)" : "Mingguan (7 hari)"}</option>
                <option value={14}>{en ? "Bi-weekly (14 days)" : "Tiap 14 hari"}</option>
              </select>
            </label>
            <label className="rounded-lg bg-slate-900 border border-slate-800 p-2">
              <span className="text-[10px] text-slate-400 block">
                {IS_LINUX
                  ? en
                    ? "Also clean if / free < (GB)"
                    : "Bersihkan jika / kosong < (GB)"
                  : en
                  ? "Also clean if C: free < (GB)"
                  : "Bersihkan jika C: kosong < (GB)"}
              </span>
              <input
                type="number"
                min={5}
                max={200}
                value={autoCleanDiskDraft}
                onChange={(e) => setAutoCleanDiskDraft(e.target.value)}
                onBlur={() =>
                  commitClamped(
                    autoCleanDiskDraft,
                    5,
                    200,
                    20,
                    "autoCleanLowDiskGb",
                    setAutoCleanDiskDraft
                  )
                }
                className="w-full mt-1 bg-transparent font-mono font-bold text-slate-100 focus:outline-none"
              />
            </label>
          </div>

          <div className="flex items-center justify-between text-[11px] text-slate-400 pt-0.5">
            <span>
              {settings.lastAutoCleanAt
                ? `${en ? "Last run" : "Terakhir"}: ${new Date(settings.lastAutoCleanAt).toLocaleDateString(en ? "en-US" : "id-ID")} (${formatBytes(settings.lastAutoCleanFreed)})`
                : en
                ? "Never run automatically yet"
                : "Belum pernah dijalankan otomatis"}
            </span>
            <button
              onClick={onRunAutoCleanNow}
              className="font-semibold text-cyan-400 hover:underline cursor-pointer"
            >
              {en ? "Run Safe Clean Now →" : "Jalankan Sekarang →"}
            </button>
          </div>
        </div>

        {/* Shortcuts */}
        <div className="rounded-lg bg-slate-950 border border-slate-800 p-3 flex items-center justify-between text-xs">
          <span className="flex items-center gap-2 text-slate-300">
            <Keyboard className="w-4 h-4 text-slate-400" />
            Command Palette &amp; Toggle Global
          </span>
          <div className="flex items-center gap-1.5">
            <kbd className="px-2 py-0.5 rounded bg-slate-800 border border-slate-700 font-mono text-[10px] text-slate-200">
              Ctrl+K
            </kbd>
            <kbd className="px-2 py-0.5 rounded bg-slate-800 border border-slate-700 font-mono text-[10px] text-slate-200">
              Ctrl+Shift+M
            </kbd>
          </div>
        </div>
      </div>
    </div>
  );
};
