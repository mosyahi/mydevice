import React from "react";
import { X, Palette, Bell, Gauge, Keyboard, Sun, Moon } from "lucide-react";
import { api } from "../api";
import type { AccentTheme, AppSettings } from "../types";

interface SettingsModalProps {
  settings: AppSettings;
  onChange: (next: AppSettings) => void;
  onClose: () => void;
  onToast: (type: "success" | "error" | "info", text: string) => void;
}

const ACCENTS: { id: AccentTheme; label: string; dot: string }[] = [
  { id: "cyan", label: "Cyber Cyan", dot: "bg-cyan-400" },
  { id: "emerald", label: "Emerald Matrix", dot: "bg-emerald-400" },
  { id: "amber", label: "Amber Tactical", dot: "bg-amber-400" },
  { id: "violet", label: "Midnight Violet", dot: "bg-violet-400" },
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  settings,
  onChange,
  onClose,
  onToast,
}) => {
  return (
    <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-2xl bg-slate-900 border border-slate-700 p-5 shadow-2xl space-y-5">
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <h3 className="text-base font-bold text-slate-50">Pengaturan &amp; Personalisasi</h3>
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
              <Palette className="w-4 h-4 text-cyan-400" /> Tema Aksen &amp; Mode
            </span>
            <button
              onClick={() => onChange({ ...settings, lightMode: !settings.lightMode })}
              className="flex items-center gap-1.5 px-3 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 cursor-pointer"
            >
              {settings.lightMode ? <Sun className="w-3.5 h-3.5 text-amber-300" /> : <Moon className="w-3.5 h-3.5 text-cyan-300" />}
              {settings.lightMode ? "Light Mode" : "Dark Mode"}
            </button>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {ACCENTS.map((a) => (
              <button
                key={a.id}
                onClick={() => onChange({ ...settings, theme: a.id })}
                className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-xs font-medium cursor-pointer transition ${
                  settings.theme === a.id
                    ? "bg-slate-800 border-cyan-500/60 text-white"
                    : "bg-slate-950/60 border-slate-800 text-slate-400 hover:text-slate-200"
                }`}
              >
                <span className={`w-3 h-3 rounded-full ${a.dot}`} />
                {a.label}
              </button>
            ))}
          </div>
        </div>

        {/* Polling Interval */}
        <div className="space-y-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
            <Gauge className="w-4 h-4 text-emerald-400" /> Kecepatan Update Sensor
          </div>
          <div className="grid grid-cols-3 gap-2">
            {[
              { ms: 1000, label: "Cepat (1s)" },
              { ms: 1500, label: "Normal (1.5s)" },
              { ms: 3000, label: "Hemat (3s)" },
            ].map((opt) => (
              <button
                key={opt.ms}
                onClick={() => onChange({ ...settings, pollIntervalMs: opt.ms })}
                className={`py-2 rounded-xl border text-xs font-semibold cursor-pointer ${
                  settings.pollIntervalMs === opt.ms
                    ? "bg-cyan-500/20 border-cyan-500/50 text-cyan-300"
                    : "bg-slate-950/60 border-slate-800 text-slate-400"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Smart Alerts */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-2 text-xs font-semibold text-slate-200">
              <Bell className="w-4 h-4 text-amber-400" /> Smart Alerts (Notifikasi Windows)
            </span>
            <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.alertsEnabled}
                onChange={(e) => onChange({ ...settings, alertsEnabled: e.target.checked })}
                className="accent-cyan-500"
              />
              Aktif
            </label>
          </div>
          <div className="grid grid-cols-3 gap-2 text-xs">
            <label className="rounded-xl bg-slate-950/70 border border-slate-800 p-2.5">
              <span className="text-[10px] text-slate-400 block">RAM &gt; (%)</span>
              <input
                type="number"
                min={50}
                max={99}
                value={settings.ramAlertThreshold}
                onChange={(e) =>
                  onChange({ ...settings, ramAlertThreshold: Number(e.target.value) || 90 })
                }
                className="w-full mt-1 bg-transparent font-mono font-bold text-slate-100 focus:outline-none"
              />
            </label>
            <label className="rounded-xl bg-slate-950/70 border border-slate-800 p-2.5">
              <span className="text-[10px] text-slate-400 block">CPU &gt; (%)</span>
              <input
                type="number"
                min={50}
                max={100}
                value={settings.cpuAlertThreshold}
                onChange={(e) =>
                  onChange({ ...settings, cpuAlertThreshold: Number(e.target.value) || 95 })
                }
                className="w-full mt-1 bg-transparent font-mono font-bold text-slate-100 focus:outline-none"
              />
            </label>
            <label className="rounded-xl bg-slate-950/70 border border-slate-800 p-2.5">
              <span className="text-[10px] text-slate-400 block">Disk C: &lt; (GB)</span>
              <input
                type="number"
                min={1}
                max={100}
                value={settings.diskLowGbThreshold}
                onChange={(e) =>
                  onChange({ ...settings, diskLowGbThreshold: Number(e.target.value) || 15 })
                }
                className="w-full mt-1 bg-transparent font-mono font-bold text-slate-100 focus:outline-none"
              />
            </label>
          </div>
          <button
            onClick={() =>
              api
                .sendNotification("MyDevice Pro", "Notifikasi Smart Alerts berjalan dengan normal!")
                .then(() => onToast("success", "Tes notifikasi Windows dikirim."))
                .catch((e) => onToast("error", String(e)))
            }
            className="text-[11px] font-semibold text-cyan-400 hover:text-cyan-300 cursor-pointer"
          >
            Kirim Tes Notifikasi Desktop &rarr;
          </button>
        </div>

        {/* Global Hotkey Info */}
        <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3 flex items-center justify-between text-xs">
          <span className="flex items-center gap-2 text-slate-300">
            <Keyboard className="w-4 h-4 text-slate-400" />
            Shortcut Global Tampilkan / Sembunyikan
          </span>
          <kbd className="px-2 py-1 rounded bg-slate-800 border border-slate-700 font-mono text-[11px] text-cyan-300">
            Ctrl + Shift + M
          </kbd>
        </div>
      </div>
    </div>
  );
};
