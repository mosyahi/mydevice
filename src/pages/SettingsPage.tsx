import React, { useEffect, useState } from "react";
import {
  Bell,
  Cpu,
  Database,
  Download,
  EyeOff,
  Flame,
  Gauge,
  Keyboard,
  LayoutGrid,
  Loader2,
  Lock,
  Palette,
  PictureInPicture2,
  Power,
  RefreshCw,
  RotateCcw,
  Shield,
  Sparkles,
  Sun,
  Trash2,
  Zap,
} from "lucide-react";
import { api } from "../api";
import type {
  AccentTheme,
  AppSettings,
  StartupPageTab,
  SystemSnapshot,
  TempUnit,
  TrayIconMode,
  UpdateCheckResult,
  WidgetMetricsConfig,
  WidgetStyle,
} from "../types";
import { formatBytes, formatSpeed, formatTemp } from "../utils/format";

type SettingsTab = "general" | "startup" | "widget" | "alerts" | "data";

interface SettingsPageProps {
  settings: AppSettings;
  snapshot: SystemSnapshot | null;
  onChange: (updater: AppSettings | ((prev: AppSettings) => AppSettings)) => void;
  onResetDefaults: () => void;
  onRunAutoCleanNow: () => void;
  onToggleWidget: () => void;
  onToast: (type: "success" | "error" | "info", text: string) => void;
}

const ACCENT_OPTIONS: { id: AccentTheme; label: string; hex: string }[] = [
  { id: "cyan", label: "Ocean Blue", hex: "#3b82f6" },
  { id: "emerald", label: "Emerald", hex: "#10b981" },
  { id: "amber", label: "Amber", hex: "#f59e0b" },
  { id: "violet", label: "Violet", hex: "#8b5cf6" },
];

const WIDGET_STYLE_OPTIONS: {
  id: WidgetStyle;
  titleId: string;
  titleEn: string;
  descId: string;
  descEn: string;
  size: string;
}[] = [
  {
    id: "pill",
    titleId: "Compact Pill Bar",
    titleEn: "Compact Pill Bar",
    descId: "1 baris ramping seperti dynamic bar di tepi layar.",
    descEn: "Ultra-slim 1-line overlay bar along the screen edge.",
    size: "476×48",
  },
  {
    id: "classic",
    titleId: "Classic Telemetry Card",
    titleEn: "Classic Telemetry Card",
    descId: "Kartu 2×2 lengkap: CPU, RAM, GPU, Suhu + Net & Disk.",
    descEn: "Enhanced 2×2 card: CPU, RAM, GPU, Temp + Net & Disk.",
    size: "332×186",
  },
  {
    id: "gamer",
    titleId: "Gamer Performance HUD",
    titleEn: "Gamer Performance HUD",
    descId: "Grafik sparkline live, VRAM & tombol cepat Trim RAM.",
    descEn: "Live sparkline chart, VRAM & 1-click Trim RAM button.",
    size: "352×228",
  },
  {
    id: "power",
    titleId: "Power & Thermal Monitor",
    titleEn: "Power & Thermal Monitor",
    descId: "Fokus baterai %, Wattage/AC Bypass, Voltase & suhu.",
    descEn: "Focused on battery %, Wattage/AC Bypass, Voltage & temps.",
    size: "326×204",
  },
];

const METRIC_KEYS: { key: keyof WidgetMetricsConfig; label: string }[] = [
  { key: "cpu", label: "CPU" },
  { key: "ram", label: "RAM" },
  { key: "gpu", label: "GPU" },
  { key: "temp", label: "Temp" },
  { key: "net", label: "Net" },
  { key: "disk", label: "Disk" },
  { key: "bat", label: "Bat" },
];

export const SettingsPage: React.FC<SettingsPageProps> = ({
  settings,
  snapshot,
  onChange,
  onResetDefaults,
  onRunAutoCleanNow,
  onToggleWidget,
  onToast,
}) => {
  const en = settings.language === "en";
  const [activeTab, setActiveTab] = useState<SettingsTab>("general");
  const [autostart, setAutostart] = useState(false);
  const [savingAuto, setSavingAuto] = useState(false);
  const [widgetOpen, setWidgetOpen] = useState(false);
  const [clearingHistory, setClearingHistory] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  const [ramDraft, setRamDraft] = useState(String(settings.ramAlertThreshold));
  const [cpuDraft, setCpuDraft] = useState(String(settings.cpuAlertThreshold));
  const [diskDraft, setDiskDraft] = useState(String(settings.diskLowGbThreshold));
  const [tempDraft, setTempDraft] = useState(String(settings.tempAlertThreshold));
  const [batDraft, setBatDraft] = useState(String(settings.batteryLowAlertThreshold));
  const [autoCleanDiskDraft, setAutoCleanDiskDraft] = useState(
    String(settings.autoCleanLowDiskGb)
  );

  useEffect(() => {
    setRamDraft(String(settings.ramAlertThreshold));
    setCpuDraft(String(settings.cpuAlertThreshold));
    setDiskDraft(String(settings.diskLowGbThreshold));
    setTempDraft(String(settings.tempAlertThreshold));
    setBatDraft(String(settings.batteryLowAlertThreshold));
    setAutoCleanDiskDraft(String(settings.autoCleanLowDiskGb));
  }, [
    settings.ramAlertThreshold,
    settings.cpuAlertThreshold,
    settings.diskLowGbThreshold,
    settings.tempAlertThreshold,
    settings.batteryLowAlertThreshold,
    settings.autoCleanLowDiskGb,
  ]);

  useEffect(() => {
    api.getAutostart().then(setAutostart).catch(() => {});
    api.isWidgetVisible().then(setWidgetOpen).catch(() => {});
  }, []);

  const commitClamped = (
    raw: string,
    min: number,
    max: number,
    fallback: number,
    field:
      | "ramAlertThreshold"
      | "cpuAlertThreshold"
      | "diskLowGbThreshold"
      | "tempAlertThreshold"
      | "batteryLowAlertThreshold"
      | "autoCleanLowDiskGb",
    setDraft: (v: string) => void
  ) => {
    const parsed = parseInt(raw, 10);
    const clamped = Number.isNaN(parsed) ? fallback : Math.min(max, Math.max(min, parsed));
    setDraft(String(clamped));
    onChange((prev) => ({ ...prev, [field]: clamped }));
  };

  const handleToggleAutostart = async () => {
    if (savingAuto) return;
    setSavingAuto(true);
    try {
      const next = !autostart;
      const msg = await api.setAutostart(next);
      setAutostart(next);
      onToast("success", msg);
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setSavingAuto(false);
    }
  };

  const handleToggleMetric = (key: keyof WidgetMetricsConfig) => {
    onChange((prev) => ({
      ...prev,
      widgetMetrics: {
        ...prev.widgetMetrics,
        [key]: !prev.widgetMetrics[key],
      },
    }));
  };

  const handleToggleWidgetClick = () => {
    onToggleWidget();
    window.setTimeout(() => {
      api.isWidgetVisible().then(setWidgetOpen).catch(() => {});
    }, 350);
  };

  const handleExportJson = () => {
    try {
      const blob = new Blob([JSON.stringify(settings, null, 2)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `mydevice-settings-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      onToast(
        "success",
        en ? "Settings exported as JSON file." : "Pengaturan diekspor sebagai file JSON."
      );
    } catch (e) {
      onToast("error", String(e));
    }
  };

  const handleClearHistory = async () => {
    if (clearingHistory) return;
    setClearingHistory(true);
    try {
      const msg = await api.clearTelemetryHistory();
      onToast("success", msg);
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setClearingHistory(false);
    }
  };

  const handleCheckUpdates = async () => {
    if (checkingUpdate) return;
    setCheckingUpdate(true);
    try {
      const res = await api.checkGithubUpdates();
      setUpdateInfo(res);
      onToast(res.hasUpdate ? "info" : "success", res.message);
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setCheckingUpdate(false);
    }
  };

  const tabs: {
    id: SettingsTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }[] = [
    { id: "general", label: en ? "General & Appearance" : "Umum & Tampilan", icon: Palette },
    { id: "startup", label: en ? "Startup & Tray" : "Startup & Tray", icon: Power },
    { id: "widget", label: en ? "Widget & Mini HUD" : "Widget & Mini HUD", icon: PictureInPicture2 },
    { id: "alerts", label: en ? "Monitoring & Alerts" : "Pemantauan & Alert", icon: Bell },
    { id: "data", label: en ? "Auto-Clean & Data" : "Auto-Clean & Data", icon: Database },
  ];

  const ToggleSwitch: React.FC<{ checked: boolean; onToggle: () => void; disabled?: boolean }> = ({
    checked,
    onToggle,
    disabled,
  }) => (
    <button
      type="button"
      onClick={onToggle}
      disabled={disabled}
      role="switch"
      aria-checked={checked}
      className={`w-10 h-5.5 rounded-full transition relative shrink-0 cursor-pointer disabled:opacity-50 ${
        checked ? "" : "bg-slate-700"
      }`}
      style={checked ? { backgroundColor: "var(--accent-hex)" } : undefined}
    >
      <span
        className={`absolute top-0.5 w-4.5 h-4.5 rounded-full bg-white shadow transition-all ${
          checked ? "left-[19px]" : "left-0.5"
        }`}
      />
    </button>
  );

  // Live preview metrics for Widget Studio
  const pvCpu = snapshot ? `${snapshot.cpuUsage.toFixed(0)}%` : "24%";
  const pvRam = snapshot ? `${snapshot.memoryPercent.toFixed(0)}%` : "58%";
  const pvGpu =
    snapshot?.gpu?.utilizationPercent != null
      ? `${snapshot.gpu.utilizationPercent.toFixed(0)}%`
      : "18%";
  const pvTemp = formatTemp(snapshot?.temperatures?.[0]?.celsius ?? 52, settings.tempUnit);
  const pvBat = snapshot?.battery ? `${snapshot.battery.percent}%` : "100%";
  const pvNet = snapshot
    ? formatSpeed(snapshot.netRxBytesPerSec + snapshot.netTxBytesPerSec)
    : "1.2 MB/s";
  const pvDisk = snapshot
    ? formatSpeed(snapshot.diskReadBytesPerSec + snapshot.diskWriteBytesPerSec)
    : "4.5 MB/s";
  const m = settings.widgetMetrics;

  const renderWidgetPreview = () => {
    const bgAlpha = (settings.widgetOpacity / 100).toFixed(2);
    const panelStyle: React.CSSProperties = {
      backgroundColor: settings.lightMode
        ? `rgba(248, 250, 252, ${bgAlpha})`
        : `rgba(14, 18, 26, ${bgAlpha})`,
      borderColor: settings.lightMode ? "rgba(148, 163, 184, 0.55)" : "rgba(51, 65, 85, 0.9)",
    };

    if (settings.widgetStyle === "pill") {
      return (
        <div
          style={panelStyle}
          className="rounded-full border px-4 py-2 flex items-center gap-3.5 text-xs font-mono shadow-lg max-w-full overflow-hidden"
        >
          <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
          {m.cpu && (
            <span className="text-slate-200 whitespace-nowrap">
              <span className="text-cyan-400">CPU</span> {pvCpu}
            </span>
          )}
          {m.ram && (
            <span className="text-slate-200 whitespace-nowrap">
              <span className="text-emerald-400">RAM</span> {pvRam}
            </span>
          )}
          {m.gpu && (
            <span className="text-slate-200 whitespace-nowrap">
              <span className="text-violet-400">GPU</span> {pvGpu}
            </span>
          )}
          {m.temp && (
            <span className="text-slate-200 whitespace-nowrap">
              <span className="text-amber-400">{pvTemp}</span>
            </span>
          )}
          {m.bat && <span className="text-slate-300 whitespace-nowrap">{pvBat}</span>}
          {m.net && <span className="text-sky-400 whitespace-nowrap hidden sm:inline">{pvNet}</span>}
        </div>
      );
    }

    if (settings.widgetStyle === "gamer") {
      return (
        <div style={panelStyle} className="w-full max-w-[348px] rounded-xl border p-3.5 shadow-xl space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold tracking-wide text-cyan-300 flex items-center gap-1.5">
              <Flame className="w-3.5 h-3.5" /> GAMER HUD
            </span>
            <span className="text-[10px] font-mono text-emerald-400">● LIVE</span>
          </div>
          <div className="grid grid-cols-3 gap-2 text-center">
            {m.cpu && (
              <div className="rounded-lg bg-slate-950/60 border border-slate-800 py-1.5 px-2">
                <div className="text-[9px] text-slate-400">CPU</div>
                <div className="text-sm font-bold text-cyan-300 tabular-nums">{pvCpu}</div>
              </div>
            )}
            {m.gpu && (
              <div className="rounded-lg bg-slate-950/60 border border-slate-800 py-1.5 px-2">
                <div className="text-[9px] text-slate-400">GPU</div>
                <div className="text-sm font-bold text-violet-300 tabular-nums">{pvGpu}</div>
              </div>
            )}
            {m.ram && (
              <div className="rounded-lg bg-slate-950/60 border border-slate-800 py-1.5 px-2">
                <div className="text-[9px] text-slate-400">RAM</div>
                <div className="text-sm font-bold text-emerald-400 tabular-nums">{pvRam}</div>
              </div>
            )}
          </div>
          <svg viewBox="0 0 240 34" className="w-full h-8 rounded bg-slate-950/50">
            <polyline
              fill="none"
              stroke="#22d3ee"
              strokeWidth="2"
              points="0,26 24,22 48,25 72,18 96,19 120,13 144,16 168,12 192,14 216,10 240,12"
            />
            <polyline
              fill="none"
              stroke="#34d399"
              strokeWidth="1.5"
              strokeDasharray="3 3"
              points="0,18 30,17 60,18 90,15 120,16 150,15 180,14 210,15 240,14"
            />
          </svg>
          <div className="flex items-center justify-between text-[10px]">
            <span className="font-mono text-amber-300">
              {m.temp ? pvTemp : ""} {m.bat ? `· ${pvBat}` : ""}
            </span>
            <span
              className="px-2 py-0.5 rounded font-semibold text-white"
              style={{ backgroundColor: "var(--accent-hex)" }}
            >
              Trim RAM
            </span>
          </div>
        </div>
      );
    }

    if (settings.widgetStyle === "power") {
      return (
        <div style={panelStyle} className="w-full max-w-[320px] rounded-xl border p-3.5 shadow-xl space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-emerald-400 flex items-center gap-1.5">
              <Zap className="w-3.5 h-3.5" /> POWER &amp; THERMAL
            </span>
            <span className="text-[10px] font-mono text-slate-300">{pvBat}</span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-lg bg-slate-950/60 border border-slate-800 p-2">
              <div className="text-[9px] text-slate-400">{en ? "Power Draw" : "Daya Watt"}</div>
              <div className="text-sm font-bold text-amber-300 tabular-nums">12.4 W</div>
            </div>
            <div className="rounded-lg bg-slate-950/60 border border-slate-800 p-2">
              <div className="text-[9px] text-slate-400">{en ? "Primary Temp" : "Suhu Utama"}</div>
              <div className="text-sm font-bold text-cyan-300 tabular-nums">{pvTemp}</div>
            </div>
          </div>
          <div className="flex items-center justify-between text-[10px] text-slate-400 font-mono">
            <span>Balanced</span>
            <span>{m.cpu ? `CPU ${pvCpu}` : ""} {m.ram ? `· RAM ${pvRam}` : ""}</span>
          </div>
        </div>
      );
    }

    return (
      <div style={panelStyle} className="w-full max-w-[326px] rounded-xl border p-3.5 shadow-xl space-y-2.5">
        <div className="flex items-center justify-between text-[11px] font-semibold text-slate-200">
          <span className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-emerald-400" />
            {snapshot?.hostname || "MyDevice"}
          </span>
          {m.bat && <span className="font-mono text-[10px] text-emerald-400">{pvBat}</span>}
        </div>
        <div className="grid grid-cols-2 gap-2">
          {m.cpu && (
            <div className="rounded-lg bg-slate-950/60 border border-slate-800 px-2.5 py-1.5">
              <div className="text-[9px] text-slate-400">CPU</div>
              <div className="text-sm font-bold text-slate-100 tabular-nums">{pvCpu}</div>
            </div>
          )}
          {m.ram && (
            <div className="rounded-lg bg-slate-950/60 border border-slate-800 px-2.5 py-1.5">
              <div className="text-[9px] text-slate-400">RAM</div>
              <div className="text-sm font-bold text-slate-100 tabular-nums">{pvRam}</div>
            </div>
          )}
          {m.gpu && (
            <div className="rounded-lg bg-slate-950/60 border border-slate-800 px-2.5 py-1.5">
              <div className="text-[9px] text-slate-400">GPU</div>
              <div className="text-sm font-bold text-slate-100 tabular-nums">{pvGpu}</div>
            </div>
          )}
          {m.temp && (
            <div className="rounded-lg bg-slate-950/60 border border-slate-800 px-2.5 py-1.5">
              <div className="text-[9px] text-slate-400">Temp</div>
              <div className="text-sm font-bold text-amber-300 tabular-nums">{pvTemp}</div>
            </div>
          )}
        </div>
        {(m.net || m.disk) && (
          <div className="flex items-center justify-between text-[10px] font-mono text-slate-400">
            <span>{m.net ? `NET ${pvNet}` : ""}</span>
            <span>{m.disk ? `DISK ${pvDisk}` : ""}</span>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-5 pb-8">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-50">
            {en ? "Application Settings" : "Pengaturan Aplikasi"}
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            {en
              ? "Customize appearance, tray behavior, Mini HUD Widget Studio, alerts, and local data."
              : "Atur tampilan, perilaku tray, Mini HUD Widget Studio, notifikasi alert, dan data lokal."}
          </p>
        </div>
      </div>

      {/* Horizontal Tab Bar */}
      <div className="flex flex-wrap gap-1.5 border-b border-slate-800/80 pb-2">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition cursor-pointer ${
                active
                  ? "bg-slate-800 text-slate-50 border border-slate-700"
                  : "text-slate-400 hover:text-slate-100 hover:bg-slate-900 border border-transparent"
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: GENERAL & APPEARANCE */}
      {activeTab === "general" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-5 space-y-4">
            <h2 className="text-sm font-bold text-slate-100 flex items-center gap-2">
              <Sun className="w-4 h-4 text-amber-400" />
              {en ? "Theme & Accent Color" : "Tema & Warna Aksen"}
            </h2>
            <div className="flex items-center justify-between gap-3 rounded-xl bg-slate-950/70 border border-slate-800 p-3.5">
              <div>
                <p className="text-xs font-semibold text-slate-100">
                  {en ? "Light Mode" : "Mode Terang (Light Mode)"}
                </p>
                <p className="text-[11px] text-slate-400">
                  {en ? "Switch between dark and light workspace." : "Ganti antara tema gelap dan terang."}
                </p>
              </div>
              <ToggleSwitch
                checked={settings.lightMode}
                onToggle={() => onChange((prev) => ({ ...prev, lightMode: !prev.lightMode }))}
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              {ACCENT_OPTIONS.map((opt) => {
                const selected = settings.theme === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onChange((prev) => ({ ...prev, theme: opt.id }))}
                    className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl border text-xs font-semibold transition cursor-pointer ${
                      selected
                        ? "bg-slate-800 border-slate-500 text-slate-50"
                        : "bg-slate-950/70 border-slate-800 text-slate-300 hover:bg-slate-800/50"
                    }`}
                  >
                    <span
                      className="w-4 h-4 rounded-full shrink-0 border border-white/20"
                      style={{ backgroundColor: opt.hex }}
                    />
                    {opt.label}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-between gap-3 rounded-xl bg-slate-950/70 border border-slate-800 p-3.5">
              <div>
                <p className="text-xs font-semibold text-slate-100">
                  {en ? "Interface Language" : "Bahasa Antarmuka"}
                </p>
                <p className="text-[11px] text-slate-400">
                  {en ? "Applies to UI, tray menu, and backend messages." : "Berlaku untuk UI, menu tray, dan pesan sistem."}
                </p>
              </div>
              <div className="flex rounded-lg bg-slate-900 border border-slate-700 p-0.5 text-xs font-semibold">
                {(["id", "en"] as const).map((lng) => (
                  <button
                    key={lng}
                    type="button"
                    onClick={() => onChange((prev) => ({ ...prev, language: lng }))}
                    className={`px-3 py-1 rounded-md uppercase cursor-pointer transition ${
                      settings.language === lng
                        ? "bg-cyan-600 text-white"
                        : "text-slate-400 hover:text-slate-100"
                    }`}
                  >
                    {lng}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-5 space-y-4">
            <h2 className="text-sm font-bold text-slate-100 flex items-center gap-2">
              <LayoutGrid className="w-4 h-4 text-cyan-400" />
              {en ? "Display & Startup Preferences" : "Preferensi Tampilan & Awal"}
            </h2>

            <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3.5 space-y-1.5">
              <label className="text-xs font-semibold text-slate-100 block">
                {en ? "Default Startup Page" : "Halaman Awal Saat Dibuka"}
              </label>
              <select
                value={settings.defaultStartupPage}
                onChange={(e) =>
                  onChange((prev) => ({
                    ...prev,
                    defaultStartupPage: e.target.value as StartupPageTab,
                  }))
                }
                className="w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-slate-100 focus:outline-none"
              >
                <option value="dashboard">Overview (Dashboard)</option>
                <option value="processes">Processes</option>
                <option value="health">Hardware Health</option>
                <option value="storage">Storage &amp; Clean</option>
                <option value="security">Security</option>
                <option value="tools">System Tools</option>
              </select>
            </div>

            <div className="flex items-center justify-between gap-3 rounded-xl bg-slate-950/70 border border-slate-800 p-3.5">
              <div>
                <p className="text-xs font-semibold text-slate-100">
                  {en ? "Temperature Unit" : "Satuan Suhu"}
                </p>
                <p className="text-[11px] text-slate-400">
                  {en ? "Used on Dashboard, Health, and Widget." : "Dipakai di Dashboard, Health, dan Widget."}
                </p>
              </div>
              <div className="flex rounded-lg bg-slate-900 border border-slate-700 p-0.5 text-xs font-semibold">
                {(["C", "F"] as TempUnit[]).map((u) => (
                  <button
                    key={u}
                    type="button"
                    onClick={() => onChange((prev) => ({ ...prev, tempUnit: u }))}
                    className={`px-3 py-1 rounded-md cursor-pointer transition ${
                      settings.tempUnit === u
                        ? "bg-cyan-600 text-white"
                        : "text-slate-400 hover:text-slate-100"
                    }`}
                  >
                    °{u}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 rounded-xl bg-slate-950/70 border border-slate-800 p-3.5">
              <div>
                <p className="text-xs font-semibold text-slate-100">
                  {en ? "Compact Dashboard Mode" : "Mode Dashboard Ringkas"}
                </p>
                <p className="text-[11px] text-slate-400">
                  {en ? "Focus only on primary live metrics." : "Tampilkan kartu metrik inti agar lebih padat."}
                </p>
              </div>
              <ToggleSwitch
                checked={settings.compactMode}
                onToggle={() => onChange((prev) => ({ ...prev, compactMode: !prev.compactMode }))}
              />
            </div>

            <div className="flex items-center justify-between gap-3 rounded-xl bg-slate-950/70 border border-slate-800 p-3.5">
              <div className="flex items-start gap-2.5">
                <EyeOff className="w-4 h-4 text-amber-400 mt-0.5 shrink-0" />
                <div>
                  <p className="text-xs font-semibold text-slate-100">
                    {en ? "Default Privacy Mask (Specs)" : "Sensor Privasi Default (Spesifikasi)"}
                  </p>
                  <p className="text-[11px] text-slate-400">
                    {en
                      ? "Hide Serial Number, IPv4, and MAC automatically when opening Specs."
                      : "Otomatis sensor Serial Number, IPv4 & MAC saat membuka Spesifikasi."}
                  </p>
                </div>
              </div>
              <ToggleSwitch
                checked={settings.defaultPrivacyMask}
                onToggle={() =>
                  onChange((prev) => ({ ...prev, defaultPrivacyMask: !prev.defaultPrivacyMask }))
                }
              />
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: STARTUP & TRAY */}
      {activeTab === "startup" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-5 space-y-4">
            <h2 className="text-sm font-bold text-slate-100 flex items-center gap-2">
              <Power className="w-4 h-4 text-emerald-400" />
              {en ? "Startup & Window Behavior" : "Startup & Perilaku Jendela"}
            </h2>

            <div className="flex items-center justify-between gap-3 rounded-xl bg-slate-950/70 border border-slate-800 p-3.5">
              <div>
                <p className="text-xs font-semibold text-slate-100">
                  {en ? "Start with Windows" : "Jalankan Otomatis Saat Windows Menyala"}
                </p>
                <p className="text-[11px] text-slate-400">
                  {en
                    ? "Launches quietly in the background (--minimized)."
                    : "Berjalan ringan di latar belakang (--minimized)."}
                </p>
              </div>
              <ToggleSwitch checked={autostart} disabled={savingAuto} onToggle={handleToggleAutostart} />
            </div>

            <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3.5 space-y-2">
              <p className="text-xs font-semibold text-slate-100">
                {en ? "Close Button (X) Action" : "Aksi Tombol Tutup (X)"}
              </p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => onChange((prev) => ({ ...prev, closeToTray: true }))}
                  className={`px-3 py-2 rounded-xl border text-xs font-semibold cursor-pointer transition ${
                    settings.closeToTray
                      ? "bg-cyan-500/15 border-cyan-500/45 text-cyan-300"
                      : "bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200"
                  }`}
                >
                  {en ? "Minimize to Tray" : "Sembunyikan ke Tray"}
                </button>
                <button
                  type="button"
                  onClick={() => onChange((prev) => ({ ...prev, closeToTray: false }))}
                  className={`px-3 py-2 rounded-xl border text-xs font-semibold cursor-pointer transition ${
                    !settings.closeToTray
                      ? "bg-rose-500/15 border-rose-500/45 text-rose-300"
                      : "bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200"
                  }`}
                >
                  {en ? "Quit Application" : "Keluar Sepenuhnya"}
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 rounded-xl bg-slate-950/70 border border-slate-800 p-3.5">
              <div>
                <p className="text-xs font-semibold text-slate-100">
                  {en ? "Auto Eco Mode on Low Battery (<20%)" : "Otomatis Power Saver Saat Baterai <20%"}
                </p>
                <p className="text-[11px] text-slate-400">
                  {en
                    ? "Automatically switches to Power Saver when discharging below 20%."
                    : "Otomatis berpindah ke Power Saver saat tidak dicas dan di bawah 20%."}
                </p>
              </div>
              <ToggleSwitch
                checked={settings.autoEcoOnLowBattery}
                onToggle={() =>
                  onChange((prev) => ({ ...prev, autoEcoOnLowBattery: !prev.autoEcoOnLowBattery }))
                }
              />
            </div>
          </div>

          <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-5 space-y-4">
            <h2 className="text-sm font-bold text-slate-100 flex items-center gap-2">
              <Gauge className="w-4 h-4 text-cyan-400" />
              {en ? "System Tray Icon Mode" : "Mode Ikon System Tray"}
            </h2>
            <p className="text-xs text-slate-400">
              {en
                ? "Choose what MyDevice displays live on your Windows taskbar tray."
                : "Pilih indikator live yang ditampilkan di pojok taskbar Windows."}
            </p>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: "temp", label: en ? "Temp °C" : "Suhu °C" },
                  { id: "cpu", label: "CPU %" },
                  { id: "logo", label: "Logo" },
                ] as { id: TrayIconMode; label: string }[]
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() =>
                    onChange((prev) => ({
                      ...prev,
                      trayIconMode: opt.id,
                      trayTempIcon: opt.id !== "logo",
                    }))
                  }
                  className={`py-2.5 px-3 rounded-xl border text-xs font-semibold cursor-pointer transition ${
                    settings.trayIconMode === opt.id
                      ? "bg-cyan-500/15 border-cyan-500/45 text-cyan-300"
                      : "bg-slate-950/70 border-slate-800 text-slate-400 hover:text-slate-200"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-4 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-100">
                <Keyboard className="w-4 h-4 text-slate-400" />
                {en ? "Keyboard Shortcuts" : "Pintasan Keyboard"}
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-400">Command Palette</span>
                <kbd className="px-2 py-0.5 rounded bg-slate-800 border border-slate-700 font-mono text-[10px] text-slate-200">
                  Ctrl+K
                </kbd>
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-400">
                  {en ? "Show / Hide MyDevice" : "Tampilkan / Sembunyikan MyDevice"}
                </span>
                <kbd className="px-2 py-0.5 rounded bg-slate-800 border border-slate-700 font-mono text-[10px] text-slate-200">
                  Ctrl+Shift+M
                </kbd>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: WIDGET & MINI HUD STUDIO */}
      {activeTab === "widget" && (
        <div className="space-y-4">
          {/* Live Interactive Preview */}
          <div className="rounded-2xl bg-gradient-to-br from-slate-900 via-slate-950 to-slate-900 border border-slate-800/90 p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-slate-100">
                  {en ? "Live Widget Studio Preview" : "Pratinjau Langsung Widget Studio"}
                </h2>
                <p className="text-[11px] text-slate-400">
                  {en
                    ? "Preview reflects your current CPU/RAM/Temp, style, opacity, and metric toggles."
                    : "Pratinjau mengikuti data live, gaya, transparansi, dan metrik pilihanmu."}
                </p>
              </div>
              <button
                type="button"
                onClick={handleToggleWidgetClick}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-white cursor-pointer"
                style={{ backgroundColor: "var(--accent-hex)" }}
              >
                <PictureInPicture2 className="w-3.5 h-3.5" />
                {widgetOpen
                  ? en
                    ? "Hide Mini HUD"
                    : "Tutup Mini HUD"
                  : en
                  ? "Open Mini HUD"
                  : "Buka Mini HUD"}
              </button>
            </div>
            <div className="rounded-xl bg-[radial-gradient(circle_at_top,#1e293b_0%,#020617_75%)] border border-slate-800/80 min-h-[150px] p-5 flex items-center justify-center">
              {renderWidgetPreview()}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Style Preset Cards */}
            <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-5 space-y-3">
              <h3 className="text-sm font-bold text-slate-100">
                {en ? "HUD Style Preset" : "Pilih Gaya Widget HUD"}
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {WIDGET_STYLE_OPTIONS.map((opt) => {
                  const selected = settings.widgetStyle === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onChange((prev) => ({ ...prev, widgetStyle: opt.id }))}
                      className={`text-left rounded-xl border p-3 transition cursor-pointer ${
                        selected
                          ? "bg-cyan-500/12 border-cyan-500/50 text-slate-50"
                          : "bg-slate-950/70 border-slate-800 text-slate-300 hover:bg-slate-800/50"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold">
                          {en ? opt.titleEn : opt.titleId}
                        </span>
                        <span className="text-[9px] font-mono text-slate-500">{opt.size}</span>
                      </div>
                      <p className="text-[11px] text-slate-400 mt-1 leading-snug">
                        {en ? opt.descEn : opt.descId}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Opacity, Metrics & Behavior */}
            <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-5 space-y-4">
              <div className="space-y-1.5">
                <div className="flex justify-between text-xs">
                  <span className="font-semibold text-slate-100">
                    {en ? "Background Opacity" : "Transparansi Latar"}
                  </span>
                  <span className="font-mono font-bold text-cyan-300 tabular-nums">
                    {settings.widgetOpacity}%
                  </span>
                </div>
                <input
                  type="range"
                  min={70}
                  max={100}
                  step={1}
                  value={settings.widgetOpacity}
                  onChange={(e) =>
                    onChange((prev) => ({ ...prev, widgetOpacity: Number(e.target.value) }))
                  }
                  className="w-full accent-cyan-500 cursor-pointer"
                />
              </div>

              <div className="space-y-2">
                <span className="text-xs font-semibold text-slate-100 block">
                  {en ? "Visible Metrics" : "Metrik yang Ditampilkan"}
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {METRIC_KEYS.map(({ key, label }) => {
                    const active = settings.widgetMetrics[key];
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => handleToggleMetric(key)}
                        className={`px-2.5 py-1 rounded-lg border text-xs font-semibold cursor-pointer transition ${
                          active
                            ? "bg-cyan-500/15 border-cyan-500/45 text-cyan-300"
                            : "bg-slate-950/70 border-slate-800 text-slate-500 hover:text-slate-300"
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2 pt-1 border-t border-slate-800/70">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-200 font-medium">
                    {en ? "Always on Top" : "Selalu di Atas (Always on Top)"}
                  </span>
                  <ToggleSwitch
                    checked={settings.widgetAlwaysOnTop}
                    onToggle={() =>
                      onChange((prev) => ({ ...prev, widgetAlwaysOnTop: !prev.widgetAlwaysOnTop }))
                    }
                  />
                </div>
                <div className="flex items-center justify-between gap-3 text-xs">
                  <div>
                    <span className="text-slate-200 font-medium flex items-center gap-1.5">
                      <Lock className="w-3.5 h-3.5 text-amber-400" />
                      {en ? "Lock Position / Click-Through" : "Kunci Posisi / Tembus Klik"}
                    </span>
                    <p className="text-[10px] text-slate-400">
                      {en
                        ? "Mouse clicks pass through widget. Turn off here anytime to unlock."
                        : "Klik mouse menembus widget. Matikan di sini kapan saja untuk membuka kunci."}
                    </p>
                  </div>
                  <ToggleSwitch
                    checked={settings.widgetClickThrough}
                    onToggle={() =>
                      onChange((prev) => ({ ...prev, widgetClickThrough: !prev.widgetClickThrough }))
                    }
                  />
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-200 font-medium">
                    {en ? "Auto-show Widget on Startup" : "Tampilkan Widget Saat Aplikasi Dibuka"}
                  </span>
                  <ToggleSwitch
                    checked={settings.widgetAutoShow}
                    onToggle={() =>
                      onChange((prev) => ({ ...prev, widgetAutoShow: !prev.widgetAutoShow }))
                    }
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: MONITORING & ALERTS */}
      {activeTab === "alerts" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-5 space-y-4">
            <h2 className="text-sm font-bold text-slate-100 flex items-center gap-2">
              <Cpu className="w-4 h-4 text-cyan-400" />
              {en ? "Telemetry & Watchdog" : "Telemetri & Watchdog"}
            </h2>
            <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3.5 space-y-1.5">
              <label className="text-xs font-semibold text-slate-100 block">
                {en ? "Polling Interval" : "Interval Pembaruan Data"}
              </label>
              <select
                value={settings.pollIntervalMs}
                onChange={(e) =>
                  onChange((prev) => ({ ...prev, pollIntervalMs: Number(e.target.value) || 1500 }))
                }
                className="w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-slate-100 focus:outline-none"
              >
                <option value={1000}>1.0s ({en ? "Fast" : "Cepat"})</option>
                <option value={1500}>1.5s ({en ? "Recommended" : "Rekomendasi"})</option>
                <option value={2500}>2.5s ({en ? "Balanced" : "Hemat CPU"})</option>
                <option value={4000}>4.0s ({en ? "Eco" : "Sangat Hemat"})</option>
              </select>
            </div>

            <div className="flex items-center justify-between gap-3 rounded-xl bg-slate-950/70 border border-slate-800 p-3.5">
              <div>
                <p className="text-xs font-semibold text-slate-100">
                  {en ? "Smart Desktop Alerts" : "Notifikasi Smart Alerts"}
                </p>
                <p className="text-[11px] text-slate-400">
                  {en
                    ? "Notify when CPU, RAM, Temp, Disk C:, or Battery hits limit."
                    : "Beri tahu saat CPU, RAM, Suhu, Disk C:, atau Baterai melewati batas."}
                </p>
              </div>
              <ToggleSwitch
                checked={settings.alertsEnabled}
                onToggle={() => onChange((prev) => ({ ...prev, alertsEnabled: !prev.alertsEnabled }))}
              />
            </div>

            <div className="flex items-center justify-between gap-3 rounded-xl bg-slate-950/70 border border-slate-800 p-3.5">
              <div className="flex items-start gap-2.5">
                <Shield className="w-4 h-4 text-emerald-400 mt-0.5 shrink-0" />
                <div>
                  <p className="text-xs font-semibold text-slate-100">Security Watchdog</p>
                  <p className="text-[11px] text-slate-400">
                    {en
                      ? "Alert on new startup entries or active Camera/Mic usage."
                      : "Peringatkan jika ada startup baru atau Kamera/Mikrofon aktif."}
                  </p>
                </div>
              </div>
              <ToggleSwitch
                checked={settings.watchdogEnabled}
                onToggle={() =>
                  onChange((prev) => ({ ...prev, watchdogEnabled: !prev.watchdogEnabled }))
                }
              />
            </div>

            <button
              type="button"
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
                      en ? "Test Windows notification sent." : "Tes notifikasi Windows dikirim."
                    )
                  )
                  .catch((e) => onToast("error", String(e)))
              }
              className="text-xs font-semibold text-cyan-400 hover:underline cursor-pointer"
            >
              {en ? "Send Test Desktop Notification →" : "Kirim Tes Notifikasi Desktop →"}
            </button>
          </div>

          <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-5 space-y-4">
            <h2 className="text-sm font-bold text-slate-100 flex items-center gap-2">
              <Bell className="w-4 h-4 text-amber-400" />
              {en ? "Alert Thresholds" : "Batas Peringatan (Threshold)"}
            </h2>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
              <label className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
                <span className="text-[10px] text-slate-400 block">CPU &gt; (%)</span>
                <input
                  type="number"
                  min={50}
                  max={100}
                  value={cpuDraft}
                  onChange={(e) => setCpuDraft(e.target.value)}
                  onBlur={() => commitClamped(cpuDraft, 50, 100, 95, "cpuAlertThreshold", setCpuDraft)}
                  className="w-full mt-1 bg-transparent font-mono font-bold text-slate-100 focus:outline-none"
                />
              </label>
              <label className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
                <span className="text-[10px] text-slate-400 block">RAM &gt; (%)</span>
                <input
                  type="number"
                  min={50}
                  max={99}
                  value={ramDraft}
                  onChange={(e) => setRamDraft(e.target.value)}
                  onBlur={() => commitClamped(ramDraft, 50, 99, 90, "ramAlertThreshold", setRamDraft)}
                  className="w-full mt-1 bg-transparent font-mono font-bold text-slate-100 focus:outline-none"
                />
              </label>
              <label className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
                <span className="text-[10px] text-slate-400 block">Disk C: &lt; (GB)</span>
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
              <label className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
                <span className="text-[10px] text-slate-400 block">
                  {en ? "Temp > (°C)" : "Suhu > (°C)"}
                </span>
                <input
                  type="number"
                  min={60}
                  max={105}
                  value={tempDraft}
                  onChange={(e) => setTempDraft(e.target.value)}
                  onBlur={() =>
                    commitClamped(tempDraft, 60, 105, 85, "tempAlertThreshold", setTempDraft)
                  }
                  className="w-full mt-1 bg-transparent font-mono font-bold text-slate-100 focus:outline-none"
                />
                {settings.tempUnit === "F" && (
                  <span className="text-[9px] text-slate-500 font-mono">
                    ≈ {formatTemp(settings.tempAlertThreshold, "F")}
                  </span>
                )}
              </label>
              <label className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
                <span className="text-[10px] text-slate-400 block">
                  {en ? "Battery < (%)" : "Baterai < (%)"}
                </span>
                <input
                  type="number"
                  min={5}
                  max={50}
                  value={batDraft}
                  onChange={(e) => setBatDraft(e.target.value)}
                  onBlur={() =>
                    commitClamped(batDraft, 5, 50, 20, "batteryLowAlertThreshold", setBatDraft)
                  }
                  className="w-full mt-1 bg-transparent font-mono font-bold text-slate-100 focus:outline-none"
                />
              </label>
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: AUTO-CLEAN & DATA */}
      {activeTab === "data" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-5 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <Sparkles className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
                <div>
                  <h2 className="text-sm font-bold text-slate-100">
                    {en ? "Scheduled Safe Auto-Clean" : "Auto-Clean Terjadwal (%TEMP%)"}
                  </h2>
                  <p className="text-[11px] text-slate-400">
                    {en
                      ? "Cleans safe user temp & browser cache on schedule or low C: space."
                      : "Bersihkan %TEMP% & cache browser secara aman sesuai jadwal atau saat Drive C: menipis."}
                  </p>
                </div>
              </div>
              <ToggleSwitch
                checked={settings.autoCleanEnabled}
                onToggle={() =>
                  onChange((prev) => ({ ...prev, autoCleanEnabled: !prev.autoCleanEnabled }))
                }
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <label className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
                <span className="text-[10px] text-slate-400 block">
                  {en ? "Interval (days)" : "Interval (hari)"}
                </span>
                <select
                  value={settings.autoCleanIntervalDays}
                  onChange={(e) =>
                    onChange((prev) => ({
                      ...prev,
                      autoCleanIntervalDays: Number(e.target.value) || 7,
                    }))
                  }
                  className="w-full mt-1 bg-slate-950 font-mono font-bold text-slate-100 focus:outline-none"
                >
                  <option value={3}>{en ? "Every 3 days" : "Tiap 3 hari"}</option>
                  <option value={7}>{en ? "Weekly (7 days)" : "Mingguan (7 hari)"}</option>
                  <option value={14}>{en ? "Bi-weekly (14 days)" : "Tiap 14 hari"}</option>
                </select>
              </label>
              <label className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
                <span className="text-[10px] text-slate-400 block">
                  {en ? "If C: free < (GB)" : "Jika C: kosong < (GB)"}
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

            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>
                {settings.lastAutoCleanAt
                  ? `${en ? "Last run" : "Terakhir"}: ${new Date(settings.lastAutoCleanAt).toLocaleDateString(
                      en ? "en-US" : "id-ID"
                    )} (${formatBytes(settings.lastAutoCleanFreed)})`
                  : en
                  ? "Never run automatically yet"
                  : "Belum pernah dijalankan otomatis"}
              </span>
              <button
                type="button"
                onClick={onRunAutoCleanNow}
                className="font-semibold text-cyan-400 hover:underline cursor-pointer"
              >
                {en ? "Run Now →" : "Jalankan Sekarang →"}
              </button>
            </div>
          </div>

          <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-5 space-y-4">
            <h2 className="text-sm font-bold text-slate-100 flex items-center gap-2">
              <Database className="w-4 h-4 text-emerald-400" />
              {en ? "Data, Backup & Updates" : "Data, Cadangan & Pembaruan"}
            </h2>

            <div className="space-y-2">
              <button
                type="button"
                onClick={handleExportJson}
                className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-slate-950/70 hover:bg-slate-800 border border-slate-800 text-xs font-semibold text-slate-200 cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <Download className="w-4 h-4 text-cyan-400" />
                  {en ? "Export Settings (JSON)" : "Ekspor Pengaturan (JSON)"}
                </span>
                <span className="text-[10px] font-mono text-slate-500">.json</span>
              </button>

              <button
                type="button"
                onClick={handleClearHistory}
                disabled={clearingHistory}
                className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-slate-950/70 hover:bg-slate-800 disabled:opacity-50 border border-slate-800 text-xs font-semibold text-slate-200 cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  {clearingHistory ? (
                    <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
                  ) : (
                    <Trash2 className="w-4 h-4 text-amber-400" />
                  )}
                  {en ? "Clear 24h Telemetry History" : "Hapus Riwayat Telemetri 24 Jam"}
                </span>
                <span className="text-[10px] text-slate-500">telemetry_24h.json</span>
              </button>

              {confirmReset ? (
                <div className="rounded-xl bg-rose-500/10 border border-rose-500/35 p-3 flex items-center justify-between gap-2 text-xs">
                  <span className="text-rose-300 font-medium">
                    {en ? "Reset all settings to defaults?" : "Reset semua pengaturan ke bawaan?"}
                  </span>
                  <div className="flex gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setConfirmReset(false)}
                      className="px-2.5 py-1 rounded-lg bg-slate-800 text-slate-200 cursor-pointer"
                    >
                      {en ? "Cancel" : "Batal"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onResetDefaults();
                        setConfirmReset(false);
                      }}
                      className="px-2.5 py-1 rounded-lg bg-rose-600 text-white font-semibold cursor-pointer"
                    >
                      Reset
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmReset(true)}
                  className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-slate-950/70 hover:bg-rose-500/10 border border-slate-800 hover:border-rose-500/30 text-xs font-semibold text-rose-300 cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    <RotateCcw className="w-4 h-4" />
                    {en ? "Reset Default Settings" : "Kembalikan Pengaturan Bawaan"}
                  </span>
                </button>
              )}
            </div>

            <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-100">
                  {en ? "Check GitHub Updates" : "Cek Pembaruan GitHub"}
                </span>
                <button
                  type="button"
                  onClick={handleCheckUpdates}
                  disabled={checkingUpdate}
                  className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${checkingUpdate ? "animate-spin" : ""}`} />
                  {en ? "Check" : "Cek"}
                </button>
              </div>
              {updateInfo && (
                <div className="text-[11px] text-slate-400 space-y-1">
                  <p>{updateInfo.message}</p>
                  {updateInfo.hasUpdate && updateInfo.releaseUrl && (
                    <button
                      type="button"
                      onClick={() => api.openExternalUrl(updateInfo.releaseUrl).catch(() => {})}
                      className="text-cyan-400 font-semibold hover:underline cursor-pointer"
                    >
                      {en ? "Open Release Page →" : "Buka Halaman Rilis →"}
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
