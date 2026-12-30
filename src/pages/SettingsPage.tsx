import React, { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  ArrowUpToLine,
  Bell,
  Clock,
  Cpu,
  EyeOff,
  Feather,
  Flame,
  Gauge,
  Keyboard,
  Layers,
  LayoutGrid,
  Lock,
  Palette,
  PictureInPicture2,
  Pin,
  Power,
  RotateCcw,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Volume2,
  Wifi,
  Zap,
} from "lucide-react";
import { api } from "../api";
import type {
  AccentTheme,
  AppSettings,
  GlobalShortcutsConfig,
  StartupPageTab,
  SurfacePreset,
  SystemSnapshot,
  TempUnit,
  TrayIconMode,
  UiFontStyle,
  UiRadius,
  WidgetLayer,
  WidgetMetricsConfig,
  WidgetSnapCorner,
  WidgetStyle,
} from "../types";
import { ShortcutsSettings } from "../components/ShortcutsSettings";
import { formatBytes, formatSpeed, formatTemp } from "../utils/format";
import { playAlertChime } from "../utils/sound";

const LedDot: React.FC<{ color: string }> = ({ color }) => (
  <span
    className="w-1.5 h-1.5 rounded-[1px] shrink-0"
    style={{ backgroundColor: color }}
  />
);

type SettingsTab = "general" | "startup" | "shortcuts" | "widget" | "alerts" | "data";

interface SettingsPageProps {
  settings: AppSettings;
  snapshot: SystemSnapshot | null;
  initialTab?: SettingsTab;
  globalShortcutErrors?: Partial<Record<keyof GlobalShortcutsConfig, string>>;
  onChange: (updater: AppSettings | ((prev: AppSettings) => AppSettings)) => void;
  onResetDefaults: () => void;
  onRunAutoCleanNow: () => void;
  onToggleWidget: () => void;
  onToast: (type: "success" | "error" | "info", text: string) => void;
}

const ACCENT_OPTIONS: { id: AccentTheme; label: string; hex: string }[] = [
  { id: "cyan", label: "Cobalt Blue", hex: "#2563eb" },
  { id: "orange", label: "Signal Orange", hex: "#ea580c" },
  { id: "emerald", label: "Emerald", hex: "#10b981" },
  { id: "amber", label: "Amber", hex: "#f59e0b" },
  { id: "violet", label: "Violet", hex: "#6366f1" },
  { id: "rose", label: "Crimson Rose", hex: "#e11d48" },
  { id: "teal", label: "Industrial Teal", hex: "#0d9488" },
  { id: "lime", label: "Acid Lime", hex: "#84cc16" },
];

const WIDGET_STYLE_OPTIONS: {
  id: WidgetStyle;
  titleId: string;
  titleEn: string;
  descId: string;
  descEn: string;
  size: string;
  isNew?: boolean;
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
  {
    id: "clock",
    titleId: "Jam Desktop & Telemetri",
    titleEn: "Desktop Clock & Telemetry",
    descId: "Jam digital besar, tanggal, uptime & 4 metrik ringkas.",
    descEn: "Large digital clock, date, uptime & 4 compact metrics.",
    size: "320×156",
    isNew: true,
  },
  {
    id: "gauges",
    titleId: "Panel Instrumen Analog",
    titleEn: "Analog Instrument Cluster",
    descId: "3 gauge jarum SVG untuk CPU, RAM, dan GPU/Suhu.",
    descEn: "3 SVG arc gauges for CPU, RAM, and GPU/Temp.",
    size: "368×178",
    isNew: true,
  },
  {
    id: "net",
    titleId: "Radar Jaringan & Disk",
    titleEn: "Network & Disk Radar",
    descId: "Osiloskop RX/TX live + kapasitas & I/O disk utama.",
    descEn: "Live RX/TX oscilloscope + main disk usage & I/O.",
    size: "336×198",
    isNew: true,
  },
  {
    id: "vertical",
    titleId: "Dock Desktop Vertikal",
    titleEn: "Vertical Desktop Dock",
    descId: "Strip ramping vertikal di sisi layar + tombol Trim RAM.",
    descEn: "Slim vertical side-edge dock + 1-click Trim RAM.",
    size: "184×324",
    isNew: true,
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
  initialTab = "general",
  globalShortcutErrors,
  onChange,
  onResetDefaults,
  onRunAutoCleanNow,
  onToggleWidget,
  onToast,
}) => {
  const en = settings.language === "en";
  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);
  const [autostart, setAutostart] = useState(false);
  const [savingAuto, setSavingAuto] = useState(false);
  const [widgetOpen, setWidgetOpen] = useState(false);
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
    let disposed = false;
    let unlisten: (() => void) | null = null;
    listen<boolean>("mydevice://widget-visibility", (event) => {
      if (!disposed) setWidgetOpen(Boolean(event.payload));
    })
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      })
      .catch(() => {});
    return () => {
      disposed = true;
      if (unlisten) unlisten();
    };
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

  const tabs: {
    id: SettingsTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }[] = [
    { id: "general", label: en ? "General & Appearance" : "Umum & Tampilan", icon: Palette },
    { id: "startup", label: en ? "Startup & Tray" : "Startup & Tray", icon: Power },
    { id: "shortcuts", label: en ? "Keyboard Shortcuts" : "Pintasan Keyboard", icon: Keyboard },
    { id: "widget", label: en ? "Widget & Mini HUD" : "Widget & Mini HUD", icon: PictureInPicture2 },
    { id: "alerts", label: en ? "Monitoring & Alerts" : "Pemantauan & Alert", icon: Bell },
    { id: "data", label: en ? "Auto-Clean & Reset" : "Auto-Clean & Reset", icon: Sparkles },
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
      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-[4px] border transition cursor-pointer disabled:opacity-50 ${
        checked
          ? "border-transparent"
          : "bg-[var(--ind-rail)] border-[var(--ind-line-strong)]"
      }`}
      style={checked ? { backgroundColor: "var(--accent-hex)" } : undefined}
    >
      <span
        className={`inline-block h-3.5 w-3.5 transform rounded-[2px] transition-transform ${
          checked
            ? "translate-x-[18px] bg-white"
            : "translate-x-[2px] bg-[var(--ind-muted)]"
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
        ? `rgba(246, 247, 244, ${bgAlpha})`
        : `rgba(25, 27, 30, ${bgAlpha})`,
      borderColor: "var(--ind-line-strong)",
    };

    if (settings.widgetStyle === "pill") {
      return (
        <div
          style={{ ...panelStyle, borderLeftColor: "var(--accent-hex)" }}
          className="rounded-[6px] border border-l-[3px] px-4 py-2 flex items-center gap-3.5 text-[11.5px] ind-mono max-w-full overflow-hidden"
        >
          <LedDot color="var(--ind-ok)" />
          {m.cpu && (
            <span className="text-[var(--ind-ink)] whitespace-nowrap">
              <span className="font-bold" style={{ color: "var(--accent-hex)" }}>
                CPU
              </span>{" "}
              {pvCpu}
            </span>
          )}
          {m.ram && (
            <span className="text-[var(--ind-ink)] whitespace-nowrap">
              <span className="font-bold" style={{ color: "var(--ind-ok)" }}>
                RAM
              </span>{" "}
              {pvRam}
            </span>
          )}
          {m.gpu && (
            <span className="text-[var(--ind-ink)] whitespace-nowrap">
              <span className="font-bold text-[var(--ind-muted)]">GPU</span> {pvGpu}
            </span>
          )}
          {m.temp && (
            <span className="whitespace-nowrap font-bold" style={{ color: "var(--ind-warn)" }}>
              {pvTemp}
            </span>
          )}
          {m.bat && <span className="text-[var(--ind-ink-2)] whitespace-nowrap">{pvBat}</span>}
          {m.net && (
            <span className="text-[var(--ind-muted)] whitespace-nowrap hidden sm:inline">
              {pvNet}
            </span>
          )}
        </div>
      );
    }

    if (settings.widgetStyle === "gamer") {
      return (
        <div
          style={{ ...panelStyle, borderTopColor: "var(--accent-hex)" }}
          className="w-full max-w-[348px] rounded-[8px] border border-t-[2.5px] p-3.5 space-y-2.5"
        >
          <div className="flex items-center justify-between">
            <span className="ind-head text-[var(--ind-ink)] flex items-center gap-1.5">
              <Flame className="w-3.5 h-3.5" style={{ color: "var(--accent-hex)" }} /> GAMER HUD
            </span>
            <span className="ind-led-badge">
              <LedDot color="var(--ind-ok)" />
              LIVE
            </span>
          </div>
          <div className="grid grid-cols-3 gap-2 text-center">
            {m.cpu && (
              <div className="rounded-[5px] bg-[var(--ind-rail)] border border-[var(--ind-line)] py-1.5 px-2">
                <div className="ind-head text-[9px]">CPU</div>
                <div
                  className="ind-mono text-[13px] font-bold"
                  style={{ color: "var(--accent-hex)" }}
                >
                  {pvCpu}
                </div>
              </div>
            )}
            {m.gpu && (
              <div className="rounded-[5px] bg-[var(--ind-rail)] border border-[var(--ind-line)] py-1.5 px-2">
                <div className="ind-head text-[9px]">GPU</div>
                <div className="ind-mono text-[13px] font-bold text-[var(--ind-ink)]">
                  {pvGpu}
                </div>
              </div>
            )}
            {m.ram && (
              <div className="rounded-[5px] bg-[var(--ind-rail)] border border-[var(--ind-line)] py-1.5 px-2">
                <div className="ind-head text-[9px]">RAM</div>
                <div
                  className="ind-mono text-[13px] font-bold"
                  style={{ color: "var(--ind-ok)" }}
                >
                  {pvRam}
                </div>
              </div>
            )}
          </div>
          <svg
            viewBox="0 0 240 34"
            className="w-full h-8 rounded-[4px] bg-[var(--ind-rail)] border border-[var(--ind-line)] block"
          >
            <line x1={0} y1={11} x2={240} y2={11} stroke="var(--ind-line)" strokeWidth="1" opacity={0.6} />
            <line x1={0} y1={22} x2={240} y2={22} stroke="var(--ind-line)" strokeWidth="1" opacity={0.6} />
            <path
              d="M0,26 L24,22 L48,25 L72,18 L96,19 L120,13 L144,16 L168,12 L192,14 L216,10 L240,12 L240,34 L0,34 Z"
              fill="var(--accent-hex)"
              fillOpacity={0.14}
            />
            <polyline
              fill="none"
              stroke="var(--accent-hex)"
              strokeWidth="1.8"
              points="0,26 24,22 48,25 72,18 96,19 120,13 144,16 168,12 192,14 216,10 240,12"
            />
            <polyline
              fill="none"
              stroke="var(--ind-ok)"
              strokeWidth="1.4"
              strokeDasharray="3 2"
              points="0,18 30,17 60,18 90,15 120,16 150,15 180,14 210,15 240,14"
            />
          </svg>
          <div className="flex items-center justify-between text-[10.5px]">
            <span className="ind-mono" style={{ color: "var(--ind-warn)" }}>
              {m.temp ? pvTemp : ""} {m.bat ? `· ${pvBat}` : ""}
            </span>
            <span
              className="px-2 py-0.5 rounded-[4px] ind-mono font-semibold text-white"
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
        <div
          style={{ ...panelStyle, borderTopColor: "var(--ind-ok)" }}
          className="w-full max-w-[320px] rounded-[8px] border border-t-[2.5px] p-3.5 space-y-2.5"
        >
          <div className="flex items-center justify-between">
            <span className="ind-head text-[var(--ind-ink)] flex items-center gap-1.5">
              <Zap className="w-3.5 h-3.5" style={{ color: "var(--ind-ok)" }} /> POWER &amp; THERMAL
            </span>
            <span className="ind-mono text-[10.5px] text-[var(--ind-ink-2)]">{pvBat}</span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-[5px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-2">
              <div className="ind-head text-[9px]">{en ? "Power Draw" : "Daya Watt"}</div>
              <div
                className="ind-mono text-[13px] font-bold mt-0.5"
                style={{ color: "var(--accent-hex)" }}
              >
                12.4 W
              </div>
            </div>
            <div className="rounded-[5px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-2">
              <div className="ind-head text-[9px]">{en ? "Primary Temp" : "Suhu Utama"}</div>
              <div
                className="ind-mono text-[13px] font-bold mt-0.5"
                style={{ color: "var(--ind-warn)" }}
              >
                {pvTemp}
              </div>
            </div>
          </div>
          <div className="flex items-center justify-between text-[10px] text-[var(--ind-muted)] ind-mono">
            <span>Balanced</span>
            <span>
              {m.cpu ? `CPU ${pvCpu}` : ""} {m.ram ? `· RAM ${pvRam}` : ""}
            </span>
          </div>
        </div>
      );
    }

    if (settings.widgetStyle === "clock") {
      const now = new Date();
      const hh = String(now.getHours()).padStart(2, "0");
      const mm = String(now.getMinutes()).padStart(2, "0");
      const ss = String(now.getSeconds()).padStart(2, "0");
      return (
        <div
          style={{ ...panelStyle, borderTopColor: "var(--accent-hex)" }}
          className="w-full max-w-[320px] rounded-[8px] border border-t-[2.5px] p-3.5 space-y-2.5"
        >
          {settings.widgetShowHeader !== false && (
            <div className="flex items-center justify-between text-[10.5px] ind-head text-[var(--ind-ink)]">
              <span className="flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5" style={{ color: "var(--accent-hex)" }} />
                {en ? "DESKTOP CLOCK" : "JAM DESKTOP"}
              </span>
              <LedDot color="var(--ind-ok)" />
            </div>
          )}
          <div className="flex items-baseline justify-between gap-2">
            <div className="ind-mono text-[28px] font-bold text-[var(--ind-ink)] leading-none">
              {hh}
              <span style={{ color: "var(--accent-hex)" }}>:</span>
              {mm}
              <span className="text-[14px] text-[var(--ind-muted)] ml-1">{ss}</span>
            </div>
            <span className="ind-mono text-[10px] text-[var(--ind-muted)] uppercase">
              {now.toLocaleDateString(en ? "en-US" : "id-ID", {
                weekday: "short",
                day: "numeric",
                month: "short",
              })}
            </span>
          </div>
          <div className="grid grid-cols-4 gap-1.5 ind-mono text-[10px]">
            <div className="rounded-[4px] bg-[var(--ind-rail)] border border-[var(--ind-line)] px-2 py-1">
              <div className="text-[8.5px] text-[var(--ind-muted)]">CPU</div>
              <div className="font-bold" style={{ color: "var(--accent-hex)" }}>
                {pvCpu}
              </div>
            </div>
            <div className="rounded-[4px] bg-[var(--ind-rail)] border border-[var(--ind-line)] px-2 py-1">
              <div className="text-[8.5px] text-[var(--ind-muted)]">RAM</div>
              <div className="font-bold" style={{ color: "var(--ind-ok)" }}>
                {pvRam}
              </div>
            </div>
            <div className="rounded-[4px] bg-[var(--ind-rail)] border border-[var(--ind-line)] px-2 py-1">
              <div className="text-[8.5px] text-[var(--ind-muted)]">{en ? "TMP" : "SUH"}</div>
              <div className="font-bold" style={{ color: "var(--ind-warn)" }}>
                {pvTemp}
              </div>
            </div>
            <div className="rounded-[4px] bg-[var(--ind-rail)] border border-[var(--ind-line)] px-2 py-1">
              <div className="text-[8.5px] text-[var(--ind-muted)]">BAT</div>
              <div className="font-bold text-[var(--ind-ink)]">{pvBat}</div>
            </div>
          </div>
        </div>
      );
    }

    if (settings.widgetStyle === "gauges") {
      const miniGauge = (lbl: string, pct: number, color: string) => {
        const arc = Math.PI * 24;
        const off = arc * (1 - Math.min(100, Math.max(0, pct)) / 100);
        return (
          <div className="rounded-[5px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-2 flex flex-col items-center">
            <span className="ind-head text-[8.5px]">{lbl}</span>
            <svg viewBox="0 0 64 38" className="w-full h-9 block">
              <path
                d="M 8 34 A 24 24 0 0 1 56 34"
                fill="none"
                stroke="var(--ind-seg-off)"
                strokeWidth="5"
              />
              <path
                d="M 8 34 A 24 24 0 0 1 56 34"
                fill="none"
                stroke={color}
                strokeWidth="5"
                strokeDasharray={arc}
                strokeDashoffset={off}
              />
            </svg>
            <span className="ind-mono text-[11px] font-bold" style={{ color }}>
              {Math.round(pct)}%
            </span>
          </div>
        );
      };
      return (
        <div
          style={{ ...panelStyle, borderTopColor: "var(--accent-hex)" }}
          className="w-full max-w-[356px] rounded-[8px] border border-t-[2.5px] p-3.5 space-y-2.5"
        >
          {settings.widgetShowHeader !== false && (
            <div className="flex items-center justify-between ind-head text-[var(--ind-ink)]">
              <span className="flex items-center gap-1.5">
                <Gauge className="w-3.5 h-3.5" style={{ color: "var(--accent-hex)" }} />
                {en ? "INSTRUMENT GAUGES" : "PANEL INSTRUMEN"}
              </span>
              <LedDot color="var(--ind-ok)" />
            </div>
          )}
          <div className="grid grid-cols-3 gap-2">
            {miniGauge("CPU", snapshot?.cpuUsage ?? 24, "var(--accent-hex)")}
            {miniGauge("RAM", snapshot?.memoryPercent ?? 58, "var(--ind-ok)")}
            {miniGauge("GPU", snapshot?.gpu?.utilizationPercent ?? 18, "var(--ind-ink)")}
          </div>
          <div className="flex items-center justify-between text-[10px] ind-mono text-[var(--ind-muted)]">
            <span>NET {pvNet}</span>
            <span>DISK {pvDisk}</span>
          </div>
        </div>
      );
    }

    if (settings.widgetStyle === "net") {
      return (
        <div
          style={{ ...panelStyle, borderTopColor: "var(--accent-hex)" }}
          className="w-full max-w-[336px] rounded-[8px] border border-t-[2.5px] p-3.5 space-y-2.5"
        >
          {settings.widgetShowHeader !== false && (
            <div className="flex items-center justify-between ind-head text-[var(--ind-ink)]">
              <span className="flex items-center gap-1.5">
                <Wifi className="w-3.5 h-3.5" style={{ color: "var(--accent-hex)" }} />
                {en ? "NETWORK & DISK" : "JARINGAN & DISK"}
              </span>
              <LedDot color="var(--ind-ok)" />
            </div>
          )}
          <div className="grid grid-cols-2 gap-2 ind-mono">
            <div className="rounded-[5px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-2">
              <div className="text-[9px] text-[var(--ind-muted)]">↓ RX</div>
              <div className="text-[12px] font-bold" style={{ color: "var(--accent-hex)" }}>
                {snapshot ? formatSpeed(snapshot.netRxBytesPerSec) : "840 KB/s"}
              </div>
            </div>
            <div className="rounded-[5px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-2">
              <div className="text-[9px] text-[var(--ind-muted)]">↑ TX</div>
              <div className="text-[12px] font-bold" style={{ color: "var(--ind-ok)" }}>
                {snapshot ? formatSpeed(snapshot.netTxBytesPerSec) : "120 KB/s"}
              </div>
            </div>
          </div>
          <svg
            viewBox="0 0 240 34"
            className="w-full h-8 rounded-[4px] bg-[var(--ind-rail)] border border-[var(--ind-line)] block"
          >
            <path
              d="M0,28 L24,22 L48,26 L72,14 L96,20 L120,10 L144,18 L168,12 L192,19 L216,11 L240,16 L240,34 L0,34 Z"
              fill="var(--accent-hex)"
              fillOpacity={0.14}
            />
            <polyline
              fill="none"
              stroke="var(--accent-hex)"
              strokeWidth="1.6"
              points="0,28 24,22 48,26 72,14 96,20 120,10 144,18 168,12 192,19 216,11 240,16"
            />
            <polyline
              fill="none"
              stroke="var(--ind-ok)"
              strokeWidth="1.3"
              strokeDasharray="3 2"
              points="0,24 30,25 60,21 90,23 120,18 150,22 180,20 210,23 240,21"
            />
          </svg>
        </div>
      );
    }

    if (settings.widgetStyle === "vertical") {
      const now = new Date();
      return (
        <div
          style={{ ...panelStyle, borderLeftColor: "var(--accent-hex)" }}
          className="w-[176px] rounded-[8px] border border-l-[3px] p-3 space-y-2.5 ind-mono"
        >
          {settings.widgetShowHeader !== false && (
            <div className="flex items-center justify-between text-[10px] font-bold text-[var(--ind-ink)]">
              <span>DOCK</span>
              <LedDot color="var(--ind-ok)" />
            </div>
          )}
          <div className="text-center border-b border-[var(--ind-line)] pb-2">
            <div className="text-[20px] font-bold text-[var(--ind-ink)] leading-none">
              {String(now.getHours()).padStart(2, "0")}
              <span style={{ color: "var(--accent-hex)" }}>:</span>
              {String(now.getMinutes()).padStart(2, "0")}
            </div>
            <div className="text-[9.5px] text-[var(--ind-muted)] mt-1">
              {pvTemp} · {pvBat}
            </div>
          </div>
          <div className="space-y-1.5 text-[10px]">
            <div className="flex justify-between">
              <span className="text-[var(--ind-muted)]">CPU</span>
              <span className="font-bold" style={{ color: "var(--accent-hex)" }}>
                {pvCpu}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-[var(--ind-muted)]">RAM</span>
              <span className="font-bold" style={{ color: "var(--ind-ok)" }}>
                {pvRam}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-[var(--ind-muted)]">GPU</span>
              <span className="font-bold text-[var(--ind-ink)]">{pvGpu}</span>
            </div>
          </div>
          <div
            className="w-full py-1 rounded-[4px] text-center text-[9.5px] font-bold text-white"
            style={{ backgroundColor: "var(--accent-hex)" }}
          >
            TRIM RAM
          </div>
        </div>
      );
    }

    return (
      <div
        style={{ ...panelStyle, borderTopColor: "var(--accent-hex)" }}
        className="w-full max-w-[326px] rounded-[8px] border border-t-[2.5px] p-3.5 space-y-2.5"
      >
        <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--ind-ink)]">
          <span className="flex items-center gap-1.5">
            <LedDot color="var(--ind-ok)" />
            {snapshot?.hostname || "MyDevice"}
          </span>
          {m.bat && (
            <span className="ind-mono text-[10.5px]" style={{ color: "var(--ind-ok)" }}>
              {pvBat}
            </span>
          )}
        </div>
        <div className="grid grid-cols-2 gap-2">
          {m.cpu && (
            <div className="rounded-[5px] bg-[var(--ind-rail)] border border-[var(--ind-line)] px-2.5 py-1.5">
              <div className="ind-head text-[9px]">CPU</div>
              <div className="ind-mono text-[13px] font-bold text-[var(--ind-ink)]">{pvCpu}</div>
            </div>
          )}
          {m.ram && (
            <div className="rounded-[5px] bg-[var(--ind-rail)] border border-[var(--ind-line)] px-2.5 py-1.5">
              <div className="ind-head text-[9px]">RAM</div>
              <div className="ind-mono text-[13px] font-bold text-[var(--ind-ink)]">{pvRam}</div>
            </div>
          )}
          {m.gpu && (
            <div className="rounded-[5px] bg-[var(--ind-rail)] border border-[var(--ind-line)] px-2.5 py-1.5">
              <div className="ind-head text-[9px]">GPU</div>
              <div className="ind-mono text-[13px] font-bold text-[var(--ind-ink)]">{pvGpu}</div>
            </div>
          )}
          {m.temp && (
            <div className="rounded-[5px] bg-[var(--ind-rail)] border border-[var(--ind-line)] px-2.5 py-1.5">
              <div className="ind-head text-[9px]">Temp</div>
              <div
                className="ind-mono text-[13px] font-bold"
                style={{ color: "var(--ind-warn)" }}
              >
                {pvTemp}
              </div>
            </div>
          )}
        </div>
        {(m.net || m.disk) && (
          <div className="flex items-center justify-between text-[10px] ind-mono text-[var(--ind-muted)]">
            <span>{m.net ? `NET ${pvNet}` : ""}</span>
            <span>{m.disk ? `DISK ${pvDisk}` : ""}</span>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-4 pb-8">
      {/* Header */}
      <div className="space-y-3">
        <div>
          <div className="ind-mono text-[10px] font-bold tracking-[0.12em] uppercase text-[var(--ind-muted)]">
            MYDEVICE / APPLICATION SETTINGS
          </div>
          <h1 className="text-[20px] font-bold text-[var(--ind-ink)] tracking-tight mt-0.5">
            {en ? "Application Settings" : "Pengaturan Aplikasi"}
          </h1>
          <p className="text-[12px] text-[var(--ind-muted)] mt-0.5">
            {en
              ? "Customize appearance, tray behavior, Mini HUD Widget Studio, alerts, and local data."
              : "Atur tampilan, perilaku tray, Mini HUD Widget Studio, notifikasi alert, dan data lokal."}
          </p>
        </div>

        {/* Underline Tab Bar */}
        <div className="flex items-center gap-1 overflow-x-auto border-b border-[var(--ind-line)]">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`relative inline-flex items-center gap-1.5 px-3.5 py-2.5 text-[12px] whitespace-nowrap transition cursor-pointer ${
                  active
                    ? "font-semibold text-[var(--ind-ink)]"
                    : "font-medium text-[var(--ind-muted)] hover:text-[var(--ind-ink-2)]"
                }`}
              >
                <span style={active ? { color: "var(--accent-hex)" } : undefined}>
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                </span>
                {tab.label}
                {active && (
                  <span
                    className="absolute left-0 right-0 bottom-0 h-[2.5px]"
                    style={{ backgroundColor: "var(--accent-hex)" }}
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* TAB 1: GENERAL & APPEARANCE */}
      {activeTab === "general" && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="ind-mod p-4 space-y-3.5">
              <h2 className="ind-head text-[var(--ind-ink)] flex items-center gap-2">
                <Sun className="w-3.5 h-3.5" style={{ color: "var(--ind-warn)" }} />
                {en ? "Theme, Surface & Accent Color" : "Tema, Material & Warna Aksen"}
              </h2>
              <div className="flex items-center justify-between gap-3 rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-3.5">
                <div>
                  <p className="text-[12px] font-semibold text-[var(--ind-ink)]">
                    {en ? "Light Mode" : "Mode Terang (Light Mode)"}
                  </p>
                  <p className="text-[11px] text-[var(--ind-muted)]">
                    {en
                      ? "Switch between dark and light workspace."
                      : "Ganti antara tema gelap dan terang."}
                  </p>
                </div>
                <ToggleSwitch
                  checked={settings.lightMode}
                  onToggle={() => onChange((prev) => ({ ...prev, lightMode: !prev.lightMode }))}
                />
              </div>

              <div className="space-y-1.5">
                <span className="ind-head text-[9.5px] block">
                  {en ? "Surface Material" : "Material Permukaan"}
                </span>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: "default", label: settings.lightMode ? "Cool Aluminum" : "Cool Titanium" },
                      { id: "oled", label: settings.lightMode ? "Pure White" : "Carbon OLED" },
                      { id: "warm", label: settings.lightMode ? "Warm Paper" : "Warm Graphite" },
                    ] as { id: SurfacePreset; label: string }[]
                  ).map((opt) => {
                    const active = (settings.surfacePreset || "default") === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => onChange((prev) => ({ ...prev, surfacePreset: opt.id }))}
                        className={`py-2 px-2 rounded-[5px] border ind-mono text-[10.5px] font-semibold cursor-pointer transition ${
                          active
                            ? "bg-[var(--ind-mod-2)] border-[var(--ind-line-strong)] border-t-[2px] text-[var(--ind-ink)]"
                            : "bg-[var(--ind-rail)] border-[var(--ind-line)] text-[var(--ind-muted)] hover:text-[var(--ind-ink)]"
                        }`}
                        style={active ? { borderTopColor: "var(--accent-hex)" } : undefined}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                {ACCENT_OPTIONS.map((opt) => {
                  const selected = !settings.customAccentHex && settings.theme === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() =>
                        onChange((prev) => ({
                          ...prev,
                          theme: opt.id,
                          customAccentHex: null,
                        }))
                      }
                      className={`flex items-center gap-2.5 px-3 py-2 rounded-[6px] border text-[11.5px] font-semibold transition cursor-pointer ${
                        selected
                          ? "bg-[var(--ind-mod-2)] border-[var(--ind-line-strong)] border-l-[3px] text-[var(--ind-ink)]"
                          : "bg-[var(--ind-rail)] border-[var(--ind-line)] text-[var(--ind-ink-2)] hover:border-[var(--ind-line-strong)]"
                      }`}
                      style={selected ? { borderLeftColor: opt.hex } : undefined}
                    >
                      <span
                        className="w-3.5 h-3.5 rounded-[2px] shrink-0 border border-white/20"
                        style={{ backgroundColor: opt.hex }}
                      />
                      <span className="truncate">{opt.label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center justify-between gap-3 rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-3">
                <div>
                  <p className="text-[12px] font-semibold text-[var(--ind-ink)]">
                    {en ? "Custom Accent Color" : "Warna Aksen Kustom (Hex)"}
                  </p>
                  <p className="text-[10.5px] text-[var(--ind-muted)] ind-mono">
                    {settings.customAccentHex
                      ? settings.customAccentHex.toUpperCase()
                      : en
                      ? "Using preset palette"
                      : "Memakai warna preset"}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={
                      settings.customAccentHex ||
                      ACCENT_OPTIONS.find((a) => a.id === settings.theme)?.hex ||
                      "#ea580c"
                    }
                    onChange={(e) =>
                      onChange((prev) => ({ ...prev, customAccentHex: e.target.value }))
                    }
                    className="w-8 h-7 rounded-[4px] border border-[var(--ind-line-strong)] bg-transparent cursor-pointer"
                  />
                  {settings.customAccentHex && (
                    <button
                      type="button"
                      onClick={() => onChange((prev) => ({ ...prev, customAccentHex: null }))}
                      className="ind-act-btn px-2 py-1 rounded-[4px] ind-mono text-[10px] font-semibold cursor-pointer"
                    >
                      Reset
                    </button>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-3.5">
                <div>
                  <p className="text-[12px] font-semibold text-[var(--ind-ink)]">
                    {en ? "Interface Language" : "Bahasa Antarmuka"}
                  </p>
                  <p className="text-[11px] text-[var(--ind-muted)]">
                    {en
                      ? "Applies to UI, tray menu, and backend messages."
                      : "Berlaku untuk UI, menu tray, dan pesan sistem."}
                  </p>
                </div>
                <div className="flex rounded-[5px] bg-[var(--ind-mod)] border border-[var(--ind-line-strong)] p-0.5 ind-mono text-[11px] font-semibold">
                  {(["id", "en"] as const).map((lng) => (
                    <button
                      key={lng}
                      type="button"
                      onClick={() => onChange((prev) => ({ ...prev, language: lng }))}
                      className={`px-3 py-1 rounded-[3px] uppercase cursor-pointer transition ${
                        settings.language === lng
                          ? "text-white"
                          : "text-[var(--ind-muted)] hover:text-[var(--ind-ink)]"
                      }`}
                      style={
                        settings.language === lng
                          ? { backgroundColor: "var(--accent-hex)" }
                          : undefined
                      }
                    >
                      {lng}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="ind-mod p-4 space-y-3.5">
              <h2 className="ind-head text-[var(--ind-ink)] flex items-center gap-2">
                <LayoutGrid className="w-3.5 h-3.5" style={{ color: "var(--accent-hex)" }} />
                {en ? "Display & Startup Preferences" : "Preferensi Tampilan & Awal"}
              </h2>

              <div className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-3.5 space-y-1.5">
                <label className="text-[12px] font-semibold text-[var(--ind-ink)] block">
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
                  className="w-full rounded-[5px] bg-[var(--ind-mod)] border border-[var(--ind-line-strong)] px-3 py-2 text-[12px] text-[var(--ind-ink)] focus:outline-none focus:border-[var(--accent-hex)]"
                >
                  <option value="dashboard">Overview (Dashboard)</option>
                  <option value="processes">Processes</option>
                  <option value="health">Hardware Health</option>
                  <option value="storage">Storage &amp; Clean</option>
                  <option value="security">Security</option>
                  <option value="tools">System Tools</option>
                </select>
              </div>

              <div className="flex items-center justify-between gap-3 rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-3.5">
                <div>
                  <p className="text-[12px] font-semibold text-[var(--ind-ink)]">
                    {en ? "Temperature Unit" : "Satuan Suhu"}
                  </p>
                  <p className="text-[11px] text-[var(--ind-muted)]">
                    {en
                      ? "Used on Dashboard, Health, and Widget."
                      : "Dipakai di Dashboard, Health, dan Widget."}
                  </p>
                </div>
                <div className="flex rounded-[5px] bg-[var(--ind-mod)] border border-[var(--ind-line-strong)] p-0.5 ind-mono text-[11px] font-semibold">
                  {(["C", "F"] as TempUnit[]).map((u) => (
                    <button
                      key={u}
                      type="button"
                      onClick={() => onChange((prev) => ({ ...prev, tempUnit: u }))}
                      className={`px-3 py-1 rounded-[3px] cursor-pointer transition ${
                        settings.tempUnit === u
                          ? "text-white"
                          : "text-[var(--ind-muted)] hover:text-[var(--ind-ink)]"
                      }`}
                      style={
                        settings.tempUnit === u
                          ? { backgroundColor: "var(--accent-hex)" }
                          : undefined
                      }
                    >
                      °{u}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-3.5">
                <div>
                  <p className="text-[12px] font-semibold text-[var(--ind-ink)]">
                    {en ? "Compact Dashboard Mode" : "Mode Dashboard Ringkas"}
                  </p>
                  <p className="text-[11px] text-[var(--ind-muted)]">
                    {en
                      ? "Focus only on primary live metrics."
                      : "Tampilkan kartu metrik inti agar lebih padat."}
                  </p>
                </div>
                <ToggleSwitch
                  checked={settings.compactMode}
                  onToggle={() => onChange((prev) => ({ ...prev, compactMode: !prev.compactMode }))}
                />
              </div>

              <div className="flex items-center justify-between gap-3 rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-3.5">
                <div className="flex items-start gap-2.5">
                  <Feather className="w-4 h-4 mt-0.5 shrink-0" style={{ color: "var(--ind-ok)" }} />
                  <div>
                    <p className="text-[12px] font-semibold text-[var(--ind-ink)]">
                      {en ? "Low-RAM Mode (Lite Mode)" : "Mode Hemat RAM (Lite Mode)"}
                    </p>
                    <p className="text-[11px] text-[var(--ind-muted)]">
                      {en
                        ? "Polling ≥ 3.5s, disables blur/animations & trims WebView2 working set."
                        : "Polling ≥ 3,5 dtk, matikan blur/animasi & pangkas memori WebView2."}
                    </p>
                  </div>
                </div>
                <ToggleSwitch
                  checked={settings.liteMode}
                  onToggle={() => onChange((prev) => ({ ...prev, liteMode: !prev.liteMode }))}
                />
              </div>

              <div className="flex items-center justify-between gap-3 rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-3.5">
                <div className="flex items-start gap-2.5">
                  <EyeOff className="w-4 h-4 mt-0.5 shrink-0" style={{ color: "var(--ind-warn)" }} />
                  <div>
                    <p className="text-[12px] font-semibold text-[var(--ind-ink)]">
                      {en ? "Default Privacy Mask (Specs)" : "Sensor Privasi Default (Spesifikasi)"}
                    </p>
                    <p className="text-[11px] text-[var(--ind-muted)]">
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

          {/* Sophistication & Aesthetics Studio */}
          <div className="ind-mod p-4 space-y-4">
            <h2 className="ind-head text-[var(--ind-ink)] flex items-center gap-2">
              <SlidersHorizontal className="w-3.5 h-3.5" style={{ color: "var(--accent-hex)" }} />
              {en
                ? "Interface Aesthetics & Refinement"
                : "Kecantikan & Kecanggihan Antarmuka"}
            </h2>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-3 space-y-2">
                <span className="ind-head text-[9.5px] block">
                  {en ? "Corner Radius Style" : "Gaya Sudut Kartu"}
                </span>
                <div className="grid grid-cols-3 gap-1">
                  {(
                    [
                      { id: "sharp", label: en ? "Sharp" : "Tajam" },
                      { id: "standard", label: en ? "Standard" : "Standar" },
                      { id: "soft", label: en ? "Soft" : "Lembut" },
                    ] as { id: UiRadius; label: string }[]
                  ).map((opt) => {
                    const active = (settings.uiRadius || "standard") === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => onChange((prev) => ({ ...prev, uiRadius: opt.id }))}
                        className={`py-1.5 rounded-[4px] border ind-mono text-[10.5px] font-semibold cursor-pointer transition ${
                          active
                            ? "text-white border-transparent"
                            : "bg-[var(--ind-mod)] border-[var(--ind-line)] text-[var(--ind-muted)] hover:text-[var(--ind-ink)]"
                        }`}
                        style={active ? { backgroundColor: "var(--accent-hex)" } : undefined}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-3 space-y-2">
                <span className="ind-head text-[9.5px] block">
                  {en ? "Interface Scale" : "Skala Antarmuka"}
                </span>
                <div className="grid grid-cols-3 gap-1">
                  {([90, 100, 110] as const).map((sc) => {
                    const active = (settings.uiScale || 100) === sc;
                    return (
                      <button
                        key={sc}
                        type="button"
                        onClick={() => onChange((prev) => ({ ...prev, uiScale: sc }))}
                        className={`py-1.5 rounded-[4px] border ind-mono text-[10.5px] font-semibold cursor-pointer transition ${
                          active
                            ? "text-white border-transparent"
                            : "bg-[var(--ind-mod)] border-[var(--ind-line)] text-[var(--ind-muted)] hover:text-[var(--ind-ink)]"
                        }`}
                        style={active ? { backgroundColor: "var(--accent-hex)" } : undefined}
                      >
                        {sc}%
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-3 space-y-2">
                <span className="ind-head text-[9.5px] block">
                  {en ? "Typography Style" : "Gaya Tipografi"}
                </span>
                <div className="grid grid-cols-3 gap-1">
                  {(
                    [
                      { id: "default", label: en ? "Windows Native" : "Native Windows" },
                      { id: "mono", label: "Mono" },
                      { id: "clean", label: en ? "Clean Sans" : "Sans Bersih" },
                    ] as { id: UiFontStyle; label: string }[]
                  ).map((opt) => {
                    const active = (settings.uiFont || "default") === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => onChange((prev) => ({ ...prev, uiFont: opt.id }))}
                        className={`py-1.5 rounded-[4px] border ind-mono text-[10.5px] font-semibold cursor-pointer transition ${
                          active
                            ? "text-white border-transparent"
                            : "bg-[var(--ind-mod)] border-[var(--ind-line)] text-[var(--ind-muted)] hover:text-[var(--ind-ink)]"
                        }`}
                        style={active ? { backgroundColor: "var(--accent-hex)" } : undefined}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="flex items-center justify-between gap-3 rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-3">
                <div>
                  <p className="text-[12px] font-semibold text-[var(--ind-ink)]">
                    {en ? "Compact Sidebar Rail" : "Sidebar Mode Ringkas (Ikon Saja)"}
                  </p>
                  <p className="text-[10.5px] text-[var(--ind-muted)]">
                    {en
                      ? "Shrink left rail to icons for wider content space."
                      : "Perkecil panel kiri jadi ikon agar ruang konten lebih luas."}
                  </p>
                </div>
                <ToggleSwitch
                  checked={Boolean(settings.sidebarCompact)}
                  onToggle={() =>
                    onChange((prev) => ({ ...prev, sidebarCompact: !prev.sidebarCompact }))
                  }
                />
              </div>

              <div className="flex items-center justify-between gap-3 rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-3">
                <div>
                  <p className="text-[12px] font-semibold text-[var(--ind-ink)]">
                    {en ? "Instrument Ruler Ticks" : "Skala Penggaris Instrumen"}
                  </p>
                  <p className="text-[10.5px] text-[var(--ind-muted)]">
                    {en
                      ? "Show precision calibration ticks on Overview bezels."
                      : "Tampilkan garis kalibrasi halus di bezel kartu Overview."}
                  </p>
                </div>
                <ToggleSwitch
                  checked={settings.showInstrumentTicks !== false}
                  onToggle={() =>
                    onChange((prev) => ({
                      ...prev,
                      showInstrumentTicks: prev.showInstrumentTicks === false,
                    }))
                  }
                />
              </div>

              <div className="flex items-center justify-between gap-3 rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-3">
                <div>
                  <p className="text-[12px] font-semibold text-[var(--ind-ink)]">
                    {en ? "Bottom Live Status Bar" : "Tampilkan Live Status Bar Bawah"}
                  </p>
                  <p className="text-[10.5px] text-[var(--ind-muted)]">
                    {en
                      ? "Hide for an ultra-minimal borderless workspace."
                      : "Sembunyikan jika ingin tampilan lebih minimalis."}
                  </p>
                </div>
                <ToggleSwitch
                  checked={settings.showStatusBar !== false}
                  onToggle={() =>
                    onChange((prev) => ({
                      ...prev,
                      showStatusBar: prev.showStatusBar === false,
                    }))
                  }
                />
              </div>

              <div className="flex items-center justify-between gap-3 rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-3">
                <div>
                  <p className="text-[12px] font-semibold text-[var(--ind-ink)]">
                    {en ? "Reduced Motion" : "Kurangi Animasi UI"}
                  </p>
                  <p className="text-[10.5px] text-[var(--ind-muted)]">
                    {en
                      ? "Snappy zero-delay transitions for maximum responsiveness."
                      : "Transisi instan tanpa animasi agar terasa makin responsif."}
                  </p>
                </div>
                <ToggleSwitch
                  checked={Boolean(settings.reducedMotion)}
                  onToggle={() =>
                    onChange((prev) => ({ ...prev, reducedMotion: !prev.reducedMotion }))
                  }
                />
              </div>

              <div className="md:col-span-2 flex flex-wrap items-center justify-between gap-3 rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-3">
                <div className="flex items-start gap-2.5">
                  <Volume2 className="w-4 h-4 mt-0.5 shrink-0" style={{ color: "var(--accent-hex)" }} />
                  <div>
                    <p className="text-[12px] font-semibold text-[var(--ind-ink)]">
                      {en ? "Alert Audio Chime" : "Bunyi Notifikasi Alert (Chime)"}
                    </p>
                    <p className="text-[10.5px] text-[var(--ind-muted)]">
                      {en
                        ? "Play a subtle hardware tone on alerts (automatically muted in Focus Mode)."
                        : "Putar nada instrumen lembut saat ada alert (otomatis senyap di Focus Mode)."}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => playAlertChime("warning")}
                    className="ind-act-btn px-2.5 py-1 rounded-[4px] ind-mono text-[10.5px] font-semibold cursor-pointer"
                  >
                    {en ? "Test Sound" : "Tes Bunyi"}
                  </button>
                  <ToggleSwitch
                    checked={Boolean(settings.alertSoundEnabled)}
                    onToggle={() =>
                      onChange((prev) => ({
                        ...prev,
                        alertSoundEnabled: !prev.alertSoundEnabled,
                      }))
                    }
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: STARTUP & TRAY */}
      {activeTab === "startup" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="ind-mod p-4 space-y-3.5">
            <h2 className="ind-head text-[var(--ind-ink)] flex items-center gap-2">
              <Power className="w-3.5 h-3.5" style={{ color: "var(--ind-ok)" }} />
              {en ? "Startup & Window Behavior" : "Startup & Perilaku Jendela"}
            </h2>

            <div className="flex items-center justify-between gap-3 rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-3.5">
              <div>
                <p className="text-[12px] font-semibold text-[var(--ind-ink)]">
                  {en ? "Start with Windows" : "Jalankan Otomatis Saat Windows Menyala"}
                </p>
                <p className="text-[11px] text-[var(--ind-muted)]">
                  {en
                    ? "Launches quietly in the background (--minimized)."
                    : "Berjalan ringan di latar belakang (--minimized)."}
                </p>
              </div>
              <ToggleSwitch checked={autostart} disabled={savingAuto} onToggle={handleToggleAutostart} />
            </div>

            <div className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-3.5 space-y-2">
              <p className="text-[12px] font-semibold text-[var(--ind-ink)]">
                {en ? "Close Button (X) Action" : "Aksi Tombol Tutup (X)"}
              </p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => onChange((prev) => ({ ...prev, closeToTray: true }))}
                  className={`px-3 py-2 rounded-[5px] border text-[11.5px] font-semibold cursor-pointer transition ${
                    settings.closeToTray
                      ? "bg-[var(--ind-mod-2)] border-[var(--ind-line-strong)] border-t-[2.5px] text-[var(--ind-ink)]"
                      : "bg-[var(--ind-mod)] border-[var(--ind-line)] text-[var(--ind-muted)] hover:text-[var(--ind-ink)]"
                  }`}
                  style={settings.closeToTray ? { borderTopColor: "var(--accent-hex)" } : undefined}
                >
                  {en ? "Minimize to Tray" : "Sembunyikan ke Tray"}
                </button>
                <button
                  type="button"
                  onClick={() => onChange((prev) => ({ ...prev, closeToTray: false }))}
                  className={`px-3 py-2 rounded-[5px] border text-[11.5px] font-semibold cursor-pointer transition ${
                    !settings.closeToTray
                      ? "bg-[var(--ind-mod-2)] border-[var(--ind-line-strong)] border-t-[2.5px] text-[var(--ind-ink)]"
                      : "bg-[var(--ind-mod)] border-[var(--ind-line)] text-[var(--ind-muted)] hover:text-[var(--ind-ink)]"
                  }`}
                  style={!settings.closeToTray ? { borderTopColor: "var(--ind-bad)" } : undefined}
                >
                  {en ? "Quit Application" : "Keluar Sepenuhnya"}
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-3.5">
              <div>
                <p className="text-[12px] font-semibold text-[var(--ind-ink)]">
                  {en
                    ? "Auto Eco Mode on Low Battery (<20%)"
                    : "Otomatis Power Saver Saat Baterai <20%"}
                </p>
                <p className="text-[11px] text-[var(--ind-muted)]">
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

          <div className="ind-mod p-4 space-y-3.5">
            <h2 className="ind-head text-[var(--ind-ink)] flex items-center gap-2">
              <Gauge className="w-3.5 h-3.5" style={{ color: "var(--accent-hex)" }} />
              {en ? "System Tray Icon Mode" : "Mode Ikon System Tray"}
            </h2>
            <p className="text-[12px] text-[var(--ind-muted)]">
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
                  className={`py-2.5 px-3 rounded-[5px] border ind-mono text-[11.5px] font-semibold cursor-pointer transition ${
                    settings.trayIconMode === opt.id
                      ? "bg-[var(--ind-mod-2)] border-[var(--ind-line-strong)] border-t-[2.5px] text-[var(--ind-ink)]"
                      : "bg-[var(--ind-rail)] border-[var(--ind-line)] text-[var(--ind-muted)] hover:text-[var(--ind-ink)]"
                  }`}
                  style={
                    settings.trayIconMode === opt.id
                      ? { borderTopColor: "var(--accent-hex)" }
                      : undefined
                  }
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-[12px] font-semibold text-[var(--ind-ink)]">
                  <Keyboard className="w-4 h-4 text-[var(--ind-muted)]" />
                  {en ? "Keyboard Shortcuts" : "Pintasan Keyboard"}
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab("shortcuts")}
                  className="ind-act-btn px-2.5 py-1 rounded-[5px] ind-mono text-[10.5px] font-semibold cursor-pointer"
                >
                  {en ? "Customize →" : "Atur Pintasan →"}
                </button>
              </div>
              <div className="flex items-center justify-between text-[12px]">
                <span className="text-[var(--ind-muted)]">Command Palette</span>
                <kbd className="px-2 py-0.5 rounded-[4px] bg-[var(--ind-mod)] border border-[var(--ind-line-strong)] ind-mono text-[10.5px] text-[var(--ind-ink)]">
                  {settings.shortcuts.inApp.commandPalette || (en ? "Disabled" : "Nonaktif")}
                </kbd>
              </div>
              <div className="flex items-center justify-between text-[12px]">
                <span className="text-[var(--ind-muted)]">
                  {en ? "Show / Hide MyDevice" : "Tampilkan / Sembunyikan MyDevice"}
                </span>
                <kbd className="px-2 py-0.5 rounded-[4px] bg-[var(--ind-mod)] border border-[var(--ind-line-strong)] ind-mono text-[10.5px] text-[var(--ind-ink)]">
                  {settings.shortcuts.global.toggleWindow || (en ? "Disabled" : "Nonaktif")}
                </kbd>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB: KEYBOARD SHORTCUTS */}
      {activeTab === "shortcuts" && (
        <ShortcutsSettings
          shortcuts={settings.shortcuts}
          language={settings.language}
          globalShortcutErrors={globalShortcutErrors}
          onUpdate={(next) => onChange((prev) => ({ ...prev, shortcuts: next }))}
          onToast={onToast}
        />
      )}

      {/* TAB 3: WIDGET & MINI HUD STUDIO */}
      {activeTab === "widget" && (
        <div className="space-y-4">
          {/* Live Interactive Preview */}
          <div className="ind-mod p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="ind-head text-[var(--ind-ink)]">
                  {en ? "Live Widget Studio Preview" : "Pratinjau Langsung Widget Studio"}
                </h2>
                <p className="text-[11px] text-[var(--ind-muted)] mt-0.5">
                  {en
                    ? "Preview reflects your current CPU/RAM/Temp, style, opacity, and metric toggles."
                    : "Pratinjau mengikuti data live, gaya, transparansi, dan metrik pilihanmu."}
                </p>
              </div>
              <button
                type="button"
                onClick={handleToggleWidgetClick}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[6px] ind-mono text-[11px] font-semibold text-white hover:brightness-110 transition cursor-pointer"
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
            <div className="rounded-[6px] border border-[var(--ind-line)] bg-[var(--ind-rail)] min-h-[150px] p-5 flex items-center justify-center">
              {renderWidgetPreview()}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Style Preset Cards */}
            <div className="ind-mod p-4 space-y-3">
              <h3 className="ind-head text-[var(--ind-ink)]">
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
                      className={`text-left rounded-[6px] border p-3 transition cursor-pointer ${
                        selected
                          ? "bg-[var(--ind-mod-2)] border-[var(--ind-line-strong)] border-l-[3px] text-[var(--ind-ink)]"
                          : "bg-[var(--ind-rail)] border-[var(--ind-line)] text-[var(--ind-ink-2)] hover:border-[var(--ind-line-strong)]"
                      }`}
                      style={selected ? { borderLeftColor: "var(--accent-hex)" } : undefined}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[12px] font-bold flex items-center gap-1.5 min-w-0">
                          <span className="truncate">{en ? opt.titleEn : opt.titleId}</span>
                          {opt.isNew && (
                            <span
                              className="px-1 py-[1px] rounded-[2px] ind-mono text-[8.5px] font-bold text-white shrink-0"
                              style={{ backgroundColor: "var(--accent-hex)" }}
                            >
                              NEW
                            </span>
                          )}
                        </span>
                        <span className="text-[9.5px] ind-mono text-[var(--ind-muted)] shrink-0">
                          {opt.size}
                        </span>
                      </div>
                      <p className="text-[11px] text-[var(--ind-muted)] mt-1 leading-snug">
                        {en ? opt.descEn : opt.descId}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Layer, Snap, Opacity, Scale, Metrics & Behavior */}
            <div className="ind-mod p-4 space-y-4">
              {/* 3-Mode Desktop Layer Selector */}
              <div className="space-y-2">
                <div>
                  <span className="ind-head text-[var(--ind-ink)] block">
                    {en ? "Window Layer Mode" : "Posisi Lapisan Widget (Layer)"}
                  </span>
                  <p className="text-[10.5px] text-[var(--ind-muted)] mt-0.5">
                    {en
                      ? "Choose 'Desktop' so the widget stays behind apps like a desktop gadget."
                      : "Pilih 'Diam di Desktop' agar widget menempel di desktop & tidak menutupi aplikasi."}
                  </p>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      {
                        id: "desktop" as WidgetLayer,
                        label: en ? "Desktop" : "Diam di Desktop",
                        icon: Pin,
                      },
                      {
                        id: "normal" as WidgetLayer,
                        label: "Normal",
                        icon: Layers,
                      },
                      {
                        id: "top" as WidgetLayer,
                        label: en ? "On Top" : "Selalu di Atas",
                        icon: ArrowUpToLine,
                      },
                    ]
                  ).map((mode) => {
                    const MIcon = mode.icon;
                    const active = (settings.widgetLayer || "desktop") === mode.id;
                    return (
                      <button
                        key={mode.id}
                        type="button"
                        onClick={() =>
                          onChange((prev) => ({
                            ...prev,
                            widgetLayer: mode.id,
                            widgetAlwaysOnTop: mode.id === "top",
                          }))
                        }
                        className={`flex flex-col items-center gap-1 py-2 px-2 rounded-[5px] border ind-mono text-[10px] font-semibold cursor-pointer transition ${
                          active
                            ? "bg-[var(--ind-mod-2)] border-[var(--accent-hex)] text-[var(--ind-ink)]"
                            : "bg-[var(--ind-rail)] border-[var(--ind-line)] text-[var(--ind-muted)] hover:text-[var(--ind-ink)]"
                        }`}
                      >
                        <MIcon
                          className="w-3.5 h-3.5"
                          style={
                            active
                              ? {
                                  color:
                                    mode.id === "desktop"
                                      ? "var(--ind-ok)"
                                      : "var(--accent-hex)",
                                }
                              : undefined
                          }
                        />
                        <span className="truncate max-w-full">{mode.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 1-Click Corner Snap */}
              <div className="space-y-1.5">
                <span className="ind-head text-[var(--ind-ink)] block">
                  {en ? "Quick Snap Position" : "Snap Posisi ke Sudut Layar"}
                </span>
                <div className="grid grid-cols-5 gap-1">
                  {(
                    [
                      { id: "top-left" as WidgetSnapCorner, label: en ? "TL" : "K.Atas" },
                      { id: "top-right" as WidgetSnapCorner, label: en ? "TR" : "Ka.Atas" },
                      { id: "bottom-left" as WidgetSnapCorner, label: en ? "BL" : "K.Bawah" },
                      { id: "bottom-right" as WidgetSnapCorner, label: en ? "BR" : "Ka.Bawah" },
                      { id: "center" as WidgetSnapCorner, label: en ? "Mid" : "Tengah" },
                    ]
                  ).map((pos) => (
                    <button
                      key={pos.id}
                      type="button"
                      onClick={() => {
                        api
                          .snapWidgetPosition(pos.id)
                          .then(() => {
                            setWidgetOpen(true);
                          })
                          .catch((e) => onToast("error", String(e)));
                      }}
                      className="ind-act-btn py-1.5 rounded-[4px] ind-mono text-[9.5px] font-semibold cursor-pointer"
                    >
                      {pos.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Opacity & Scale */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <div className="flex justify-between text-[12px]">
                    <span className="font-semibold text-[var(--ind-ink)]">
                      {en ? "Opacity" : "Transparansi"}
                    </span>
                    <span className="ind-mono font-bold" style={{ color: "var(--accent-hex)" }}>
                      {settings.widgetOpacity}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={40}
                    max={100}
                    step={1}
                    value={settings.widgetOpacity}
                    onChange={(e) =>
                      onChange((prev) => ({ ...prev, widgetOpacity: Number(e.target.value) }))
                    }
                    className="w-full cursor-pointer"
                    style={{ accentColor: "var(--accent-hex)" }}
                  />
                </div>
                <div className="space-y-1.5">
                  <span className="font-semibold text-[12px] text-[var(--ind-ink)] block">
                    {en ? "Widget Scale" : "Skala Ukuran"}
                  </span>
                  <div className="grid grid-cols-3 gap-1">
                    {[85, 100, 115].map((sc) => {
                      const active = (settings.widgetScale || 100) === sc;
                      return (
                        <button
                          key={sc}
                          type="button"
                          onClick={() => onChange((prev) => ({ ...prev, widgetScale: sc }))}
                          className={`py-1 rounded-[4px] border ind-mono text-[10.5px] font-semibold cursor-pointer transition ${
                            active
                              ? "text-white border-transparent"
                              : "bg-[var(--ind-rail)] border-[var(--ind-line)] text-[var(--ind-muted)] hover:text-[var(--ind-ink)]"
                          }`}
                          style={active ? { backgroundColor: "var(--accent-hex)" } : undefined}
                        >
                          {sc}%
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <span className="ind-head text-[var(--ind-ink)] block">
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
                        className={`ind-led-badge cursor-pointer transition ${
                          active ? "text-[var(--ind-ink)]" : "opacity-60 hover:opacity-100"
                        }`}
                        style={active ? { borderColor: "var(--accent-hex)" } : undefined}
                      >
                        <LedDot color={active ? "var(--accent-hex)" : "var(--ind-muted)"} />
                        {label.toUpperCase()}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2.5 pt-2.5 border-t border-[var(--ind-line)]">
                <div className="flex items-center justify-between gap-3 text-[12px]">
                  <div>
                    <span className="text-[var(--ind-ink)] font-medium">
                      {en ? "Lock Position (Prevent Drag)" : "Kunci Posisi (Anti-Geser)"}
                    </span>
                    <p className="text-[10.5px] text-[var(--ind-muted)]">
                      {en
                        ? "Keep widget fixed in place while buttons remain clickable."
                        : "Cegah widget tergeser tak sengaja, tombol tetap bisa diklik."}
                    </p>
                  </div>
                  <ToggleSwitch
                    checked={Boolean(settings.widgetLockPosition)}
                    onToggle={() =>
                      onChange((prev) => ({
                        ...prev,
                        widgetLockPosition: !prev.widgetLockPosition,
                      }))
                    }
                  />
                </div>
                <div className="flex items-center justify-between gap-3 text-[12px]">
                  <div>
                    <span className="text-[var(--ind-ink)] font-medium flex items-center gap-1.5">
                      <Lock className="w-3.5 h-3.5" style={{ color: "var(--ind-warn)" }} />
                      {en ? "Click-Through Mode" : "Tembus Klik (Click-Through)"}
                    </span>
                    <p className="text-[10.5px] text-[var(--ind-muted)]">
                      {en
                        ? "Mouse clicks pass through widget. Turn off here anytime to unlock."
                        : "Klik mouse menembus widget. Matikan di sini kapan saja untuk membuka kunci."}
                    </p>
                  </div>
                  <ToggleSwitch
                    checked={settings.widgetClickThrough}
                    onToggle={() => {
                      const next = !settings.widgetClickThrough;
                      onChange((prev) => ({ ...prev, widgetClickThrough: next }));
                      if (next) {
                        onToast(
                          "info",
                          en
                            ? "Click-Through enabled — unlock anytime here or via System Tray right-click → Unlock Widget."
                            : "Mode Tembus Klik aktif — buka kunci kapan saja di sini atau klik kanan ikon Tray → Buka Kunci Widget."
                        );
                      }
                    }}
                  />
                </div>
                <div className="flex items-center justify-between text-[12px]">
                  <span className="text-[var(--ind-ink)] font-medium">
                    {en ? "Show Widget Header Bar" : "Tampilkan Header Widget"}
                  </span>
                  <ToggleSwitch
                    checked={settings.widgetShowHeader !== false}
                    onToggle={() =>
                      onChange((prev) => ({
                        ...prev,
                        widgetShowHeader: prev.widgetShowHeader === false,
                      }))
                    }
                  />
                </div>
                <div className="flex items-center justify-between text-[12px]">
                  <span className="text-[var(--ind-ink)] font-medium">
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
          <div className="ind-mod p-4 space-y-3.5">
            <h2 className="ind-head text-[var(--ind-ink)] flex items-center gap-2">
              <Cpu className="w-3.5 h-3.5" style={{ color: "var(--accent-hex)" }} />
              {en ? "Telemetry & Watchdog" : "Telemetri & Watchdog"}
            </h2>
            <div className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-3.5 space-y-1.5">
              <label className="text-[12px] font-semibold text-[var(--ind-ink)] block">
                {en ? "Polling Interval" : "Interval Pembaruan Data"}
              </label>
              <select
                value={settings.pollIntervalMs}
                onChange={(e) =>
                  onChange((prev) => ({ ...prev, pollIntervalMs: Number(e.target.value) || 1500 }))
                }
                className="w-full rounded-[5px] bg-[var(--ind-mod)] border border-[var(--ind-line-strong)] px-3 py-2 text-[12px] text-[var(--ind-ink)] focus:outline-none focus:border-[var(--accent-hex)]"
              >
                <option value={1000}>1.0s ({en ? "Fast" : "Cepat"})</option>
                <option value={1500}>1.5s ({en ? "Recommended" : "Rekomendasi"})</option>
                <option value={2500}>2.5s ({en ? "Balanced" : "Hemat CPU"})</option>
                <option value={4000}>4.0s ({en ? "Eco" : "Sangat Hemat"})</option>
              </select>
            </div>

            <div className="flex items-center justify-between gap-3 rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-3.5">
              <div>
                <p className="text-[12px] font-semibold text-[var(--ind-ink)]">
                  {en ? "Smart Desktop Alerts" : "Notifikasi Smart Alerts"}
                </p>
                <p className="text-[11px] text-[var(--ind-muted)]">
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

            <div className="flex items-center justify-between gap-3 rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-3.5">
              <div className="flex items-start gap-2.5">
                <Shield className="w-4 h-4 mt-0.5 shrink-0" style={{ color: "var(--ind-ok)" }} />
                <div>
                  <p className="text-[12px] font-semibold text-[var(--ind-ink)]">
                    Security Watchdog
                  </p>
                  <p className="text-[11px] text-[var(--ind-muted)]">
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
              className="ind-act-btn px-3 py-1.5 rounded-[6px] ind-mono text-[11px] font-semibold cursor-pointer"
            >
              {en ? "Send Test Desktop Notification →" : "Kirim Tes Notifikasi Desktop →"}
            </button>
          </div>

          <div className="ind-mod p-4 space-y-3.5">
            <h2 className="ind-head text-[var(--ind-ink)] flex items-center gap-2">
              <Bell className="w-3.5 h-3.5" style={{ color: "var(--ind-warn)" }} />
              {en ? "Alert Thresholds" : "Batas Peringatan (Threshold)"}
            </h2>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-[12px]">
              <label className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] focus-within:border-[var(--accent-hex)] p-3">
                <span className="ind-head text-[9.5px] block">CPU &gt; (%)</span>
                <input
                  type="number"
                  min={50}
                  max={100}
                  value={cpuDraft}
                  onChange={(e) => setCpuDraft(e.target.value)}
                  onBlur={() => commitClamped(cpuDraft, 50, 100, 95, "cpuAlertThreshold", setCpuDraft)}
                  className="w-full mt-1 bg-transparent ind-mono font-bold text-[15px] text-[var(--ind-ink)] focus:outline-none"
                />
              </label>
              <label className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] focus-within:border-[var(--accent-hex)] p-3">
                <span className="ind-head text-[9.5px] block">RAM &gt; (%)</span>
                <input
                  type="number"
                  min={50}
                  max={99}
                  value={ramDraft}
                  onChange={(e) => setRamDraft(e.target.value)}
                  onBlur={() => commitClamped(ramDraft, 50, 99, 90, "ramAlertThreshold", setRamDraft)}
                  className="w-full mt-1 bg-transparent ind-mono font-bold text-[15px] text-[var(--ind-ink)] focus:outline-none"
                />
              </label>
              <label className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] focus-within:border-[var(--accent-hex)] p-3">
                <span className="ind-head text-[9.5px] block">Disk C: &lt; (GB)</span>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={diskDraft}
                  onChange={(e) => setDiskDraft(e.target.value)}
                  onBlur={() =>
                    commitClamped(diskDraft, 1, 100, 15, "diskLowGbThreshold", setDiskDraft)
                  }
                  className="w-full mt-1 bg-transparent ind-mono font-bold text-[15px] text-[var(--ind-ink)] focus:outline-none"
                />
              </label>
              <label className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] focus-within:border-[var(--accent-hex)] p-3">
                <span className="ind-head text-[9.5px] block">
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
                  className="w-full mt-1 bg-transparent ind-mono font-bold text-[15px] text-[var(--ind-ink)] focus:outline-none"
                />
                {settings.tempUnit === "F" && (
                  <span className="text-[9.5px] text-[var(--ind-muted)] ind-mono">
                    ≈ {formatTemp(settings.tempAlertThreshold, "F")}
                  </span>
                )}
              </label>
              <label className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] focus-within:border-[var(--accent-hex)] p-3">
                <span className="ind-head text-[9.5px] block">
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
                  className="w-full mt-1 bg-transparent ind-mono font-bold text-[15px] text-[var(--ind-ink)] focus:outline-none"
                />
              </label>
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: AUTO-CLEAN & DATA */}
      {activeTab === "data" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="ind-mod p-4 space-y-3.5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <Sparkles
                  className="w-4 h-4 shrink-0 mt-0.5"
                  style={{ color: "var(--accent-hex)" }}
                />
                <div>
                  <h2 className="ind-head text-[var(--ind-ink)]">
                    {en ? "Scheduled Safe Auto-Clean" : "Auto-Clean Terjadwal (%TEMP%)"}
                  </h2>
                  <p className="text-[11px] text-[var(--ind-muted)] mt-0.5">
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

            <div className="grid grid-cols-2 gap-2.5 text-[12px]">
              <label className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] focus-within:border-[var(--accent-hex)] p-3">
                <span className="ind-head text-[9.5px] block">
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
                  className="w-full mt-1 bg-[var(--ind-rail)] ind-mono font-bold text-[12.5px] text-[var(--ind-ink)] focus:outline-none"
                >
                  <option value={3}>{en ? "Every 3 days" : "Tiap 3 hari"}</option>
                  <option value={7}>{en ? "Weekly (7 days)" : "Mingguan (7 hari)"}</option>
                  <option value={14}>{en ? "Bi-weekly (14 days)" : "Tiap 14 hari"}</option>
                </select>
              </label>
              <label className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] focus-within:border-[var(--accent-hex)] p-3">
                <span className="ind-head text-[9.5px] block">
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
                  className="w-full mt-1 bg-transparent ind-mono font-bold text-[15px] text-[var(--ind-ink)] focus:outline-none"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-[var(--ind-muted)]">
              <span className="ind-mono">
                {settings.lastAutoCleanAt
                  ? `${en ? "Last run" : "Terakhir"}: ${new Date(
                      settings.lastAutoCleanAt
                    ).toLocaleDateString(en ? "en-US" : "id-ID")} (${formatBytes(
                      settings.lastAutoCleanFreed
                    )})`
                  : en
                  ? "Never run automatically yet"
                  : "Belum pernah dijalankan otomatis"}
              </span>
              <button
                type="button"
                onClick={onRunAutoCleanNow}
                className="ind-act-btn px-3 py-1.5 rounded-[6px] ind-mono text-[11px] font-semibold cursor-pointer"
              >
                {en ? "Run Now →" : "Jalankan Sekarang →"}
              </button>
            </div>
          </div>

          <div className="ind-mod p-4 space-y-3.5">
            <h2 className="ind-head text-[var(--ind-ink)] flex items-center gap-2">
              <RotateCcw className="w-3.5 h-3.5" style={{ color: "var(--accent-hex)" }} />
              {en ? "App Preferences" : "Preferensi Aplikasi"}
            </h2>
            <p className="text-[12px] text-[var(--ind-muted)] leading-relaxed">
              {en
                ? "This only resets MyDevice display and alert preferences (theme, language, widget style, thresholds). Your Windows files, apps, and saved API keys are never touched."
                : "Opsi ini hanya mengembalikan pengaturan tampilan & alert milik MyDevice (tema, bahasa, gaya widget, batas notifikasi). File Windows, aplikasi lain, dan API key kamu tetap aman tidak tersentuh."}
            </p>

            {confirmReset ? (
              <div
                className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] border-l-[3px] p-3 flex flex-wrap items-center justify-between gap-2 text-[12px]"
                style={{ borderLeftColor: "var(--ind-bad)" }}
              >
                <span className="font-semibold text-[var(--ind-ink)]">
                  {en
                    ? "Reset MyDevice preferences to defaults?"
                    : "Kembalikan preferensi MyDevice ke bawaan?"}
                </span>
                <div className="flex gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setConfirmReset(false)}
                    className="ind-act-btn px-2.5 py-1 rounded-[5px] ind-mono text-[11px] font-semibold cursor-pointer"
                  >
                    {en ? "Cancel" : "Batal"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onResetDefaults();
                      setConfirmReset(false);
                    }}
                    className="px-2.5 py-1 rounded-[5px] ind-mono text-[11px] font-semibold text-white hover:brightness-110 transition cursor-pointer"
                    style={{ backgroundColor: "var(--ind-bad)" }}
                  >
                    Reset
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmReset(true)}
                className="ind-act-danger w-full flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-[6px] ind-mono text-[11px] font-semibold cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                {en ? "Reset App Preferences" : "Kembalikan Pengaturan Bawaan"}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
