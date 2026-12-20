import React, { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import {
  ArrowDown,
  ArrowUp,
  BatteryCharging,
  Cpu,
  Flame,
  HardDrive,
  Maximize2,
  MemoryStick,
  Monitor,
  Thermometer,
  X,
  Zap,
} from "lucide-react";
import { api } from "../api";
import type {
  BatteryHealthReport,
  SystemSnapshot,
  WidgetRuntimeConfig,
} from "../types";
import { formatBytes, formatSpeed, formatTemp } from "../utils/format";

const DEFAULT_WIDGET_CONFIG: WidgetRuntimeConfig = {
  style: "classic",
  opacity: 94,
  alwaysOnTop: true,
  clickThrough: false,
  tempUnit: "C",
  theme: "cyan",
  lightMode: false,
  language: "id",
  metrics: {
    cpu: true,
    ram: true,
    gpu: true,
    temp: true,
    net: true,
    disk: true,
    bat: true,
  },
};

function loadInitialConfig(): WidgetRuntimeConfig {
  try {
    const raw = localStorage.getItem("mydevice_settings_v25");
    if (raw) {
      const p = JSON.parse(raw);
      return {
        style:
          p?.widgetStyle === "pill" ||
          p?.widgetStyle === "classic" ||
          p?.widgetStyle === "gamer" ||
          p?.widgetStyle === "power"
            ? p.widgetStyle
            : "classic",
        opacity:
          typeof p?.widgetOpacity === "number"
            ? Math.min(100, Math.max(70, p.widgetOpacity))
            : 94,
        alwaysOnTop: p?.widgetAlwaysOnTop ?? true,
        clickThrough: p?.widgetClickThrough ?? false,
        tempUnit: p?.tempUnit === "F" ? "F" : "C",
        theme: p?.theme || "cyan",
        lightMode: Boolean(p?.lightMode),
        language: p?.language === "en" ? "en" : "id",
        metrics: {
          ...DEFAULT_WIDGET_CONFIG.metrics,
          ...(p?.widgetMetrics || {}),
        },
      };
    }
  } catch {
    // ignore
  }
  return DEFAULT_WIDGET_CONFIG;
}

export const WidgetHud: React.FC = () => {
  const [snap, setSnap] = useState<SystemSnapshot | null>(null);
  const [visible, setVisible] = useState(() => !document.hidden);
  const [cfg, setCfg] = useState<WidgetRuntimeConfig>(loadInitialConfig);
  const [cpuSeries, setCpuSeries] = useState<number[]>([]);
  const [ramSeries, setRamSeries] = useState<number[]>([]);
  const [trimming, setTrimming] = useState(false);
  const [trimBadge, setTrimBadge] = useState<string | null>(null);
  const [batReport, setBatReport] = useState<BatteryHealthReport | null>(null);

  useEffect(() => {
    document.documentElement.setAttribute("data-accent", cfg.theme);
    document.documentElement.classList.toggle("light-theme", cfg.lightMode);
  }, [cfg.theme, cfg.lightMode]);

  useEffect(() => {
    let disposed = false;
    let unlistenVis: (() => void) | null = null;
    let unlistenLang: (() => void) | null = null;
    let unlistenCfg: (() => void) | null = null;

    const win = getCurrentWebviewWindow();
    win
      .isVisible()
      .then((v) => {
        if (!disposed) setVisible(v && !document.hidden);
      })
      .catch(() => {});

    const onDocVis = () => setVisible(!document.hidden);
    document.addEventListener("visibilitychange", onDocVis);

    listen<boolean>("mydevice://widget-visibility", (event) => {
      if (!disposed) setVisible(Boolean(event.payload));
    })
      .then((fn) => {
        if (disposed) fn();
        else unlistenVis = fn;
      })
      .catch(() => {});

    listen<string>("mydevice://language-changed", (event) => {
      if (!disposed) {
        setCfg((prev) => ({ ...prev, language: event.payload === "en" ? "en" : "id" }));
      }
    })
      .then((fn) => {
        if (disposed) fn();
        else unlistenLang = fn;
      })
      .catch(() => {});

    listen<WidgetRuntimeConfig>("mydevice://widget-config", (event) => {
      if (!disposed && event.payload) {
        setCfg((prev) => ({
          ...prev,
          ...event.payload,
          metrics: { ...prev.metrics, ...(event.payload.metrics || {}) },
        }));
      }
    })
      .then((fn) => {
        if (disposed) fn();
        else unlistenCfg = fn;
      })
      .catch(() => {});

    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", onDocVis);
      if (unlistenVis) unlistenVis();
      if (unlistenLang) unlistenLang();
      if (unlistenCfg) unlistenCfg();
    };
  }, []);

  useEffect(() => {
    if (!visible) return;
    let active = true;
    let inFlight = false;
    const poll = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const s = await api.getSystemSnapshot();
        if (!active) return;
        setSnap(s);
        setCpuSeries((prev) => [...prev.slice(-29), s.cpuUsage]);
        setRamSeries((prev) => [...prev.slice(-29), s.memoryPercent]);
      } catch {
        // ignore transient errors
      } finally {
        inFlight = false;
      }
    };
    poll();
    const id = setInterval(poll, 1500);
    return () => {
      active = false;
      clearInterval(id);
    };
  }, [visible]);

  // Poll battery wattage only when power style is active & visible
  useEffect(() => {
    if (!visible || cfg.style !== "power") return;
    let active = true;
    const loadBat = async () => {
      try {
        const rep = await api.getBatteryHealth(false);
        if (active) setBatReport(rep);
      } catch {
        // silent
      }
    };
    loadBat();
    const id = setInterval(loadBat, 6000);
    return () => {
      active = false;
      clearInterval(id);
    };
  }, [visible, cfg.style]);

  const handleTrimRam = async () => {
    if (trimming) return;
    setTrimming(true);
    try {
      const res = await api.trimRam();
      setTrimBadge(`+${formatBytes(res.freedBytes, 0)}`);
      window.setTimeout(() => setTrimBadge(null), 2600);
    } catch {
      // silent
    } finally {
      setTrimming(false);
    }
  };

  const en = cfg.language === "en";
  const m = cfg.metrics;
  const alpha = (Math.min(100, Math.max(70, cfg.opacity)) / 100).toFixed(2);
  const bgStyle: React.CSSProperties = {
    backgroundColor: cfg.lightMode
      ? `rgba(248, 250, 252, ${alpha})`
      : `rgba(14, 18, 26, ${alpha})`,
  };
  const cardCls = cfg.lightMode
    ? "bg-white/80 border-slate-300/80 text-slate-900"
    : "bg-[#151b26]/90 border-[#242d3e] text-[#eef2f7]";
  const textSubCls = cfg.lightMode ? "text-slate-600" : "text-[#8a97ad]";
  const borderCls = cfg.lightMode ? "border-slate-300/80" : "border-[#2a3345]";
  const headerTextCls = cfg.lightMode ? "text-slate-800" : "text-[#dce2ec]";

  const primaryTemp = snap?.temperatures?.[0]?.celsius ?? null;
  const gpuPct = snap?.gpu?.utilizationPercent ?? null;
  const gpuVramMb = snap?.gpu?.memoryUsedMb ?? null;
  const batPct = snap?.battery?.percent ?? null;

  const renderSparkline = () => {
    const w = 316;
    const h = 44;
    const toPts = (arr: number[]) => {
      const data = arr.length > 1 ? arr : arr.length === 1 ? [arr[0], arr[0]] : [0, 0];
      return data
        .map((v, i) => {
          const x = (i / Math.max(1, data.length - 1)) * w;
          const y = h - 4 - (Math.min(100, Math.max(0, v)) / 100) * (h - 8);
          return `${x.toFixed(1)},${y.toFixed(1)}`;
        })
        .join(" ");
    };
    return (
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-11 rounded-md bg-black/20">
        <polyline fill="none" stroke="#22d3ee" strokeWidth="1.8" points={toPts(cpuSeries)} />
        <polyline
          fill="none"
          stroke="#34d399"
          strokeWidth="1.4"
          strokeDasharray="3 2"
          points={toPts(ramSeries)}
        />
      </svg>
    );
  };

  // ==================== 1. PILL BAR ====================
  if (cfg.style === "pill") {
    return (
      <div
        style={bgStyle}
        data-tauri-drag-region
        className={`h-screen w-screen border ${borderCls} rounded-full px-3.5 flex items-center justify-between gap-2 select-none overflow-hidden cursor-move ${
          cfg.lightMode ? "text-slate-900" : "text-[#eef2f7]"
        }`}
      >
        <div data-tauri-drag-region className="flex items-center gap-2.5 text-[11px] font-mono min-w-0 overflow-hidden">
          <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
          {m.cpu && (
            <span className="whitespace-nowrap">
              <span className="text-cyan-400 font-semibold">CPU</span>{" "}
              {snap ? `${snap.cpuUsage.toFixed(0)}%` : "--"}
            </span>
          )}
          {m.ram && (
            <span className="whitespace-nowrap">
              <span className="text-emerald-400 font-semibold">RAM</span>{" "}
              {snap ? `${snap.memoryPercent.toFixed(0)}%` : "--"}
            </span>
          )}
          {m.gpu && (
            <span className="whitespace-nowrap">
              <span className="text-violet-400 font-semibold">GPU</span>{" "}
              {gpuPct != null ? `${gpuPct.toFixed(0)}%` : "N/A"}
            </span>
          )}
          {m.temp && (
            <span className="whitespace-nowrap text-amber-400 font-semibold">
              {formatTemp(primaryTemp, cfg.tempUnit)}
            </span>
          )}
          {m.bat && batPct != null && (
            <span className="whitespace-nowrap opacity-85">{batPct}%</span>
          )}
          {m.net && snap && (
            <span className="whitespace-nowrap text-sky-400 text-[10px]">
              ↓{formatSpeed(snap.netRxBytesPerSec)}
            </span>
          )}
        </div>
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            onClick={() => api.showMainWindow()}
            title={en ? "Open MyDevice" : "Buka MyDevice"}
            className="p-1 rounded-full hover:bg-white/10 text-slate-400 hover:text-white cursor-pointer"
          >
            <Maximize2 className="w-3 h-3" />
          </button>
          <button
            onClick={() => api.setWidgetVisible(false).catch(() => {})}
            title={en ? "Close Widget" : "Tutup Widget"}
            className="p-1 rounded-full hover:bg-white/10 text-slate-400 hover:text-rose-400 cursor-pointer"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
      </div>
    );
  }

  // ==================== 2. GAMER HUD ====================
  if (cfg.style === "gamer") {
    return (
      <div
        style={bgStyle}
        className={`h-screen w-screen border ${borderCls} flex flex-col justify-between p-3 select-none overflow-hidden ${
          cfg.lightMode ? "text-slate-900" : "text-[#eef2f7]"
        }`}
      >
        <div
          data-tauri-drag-region
          className={`flex items-center justify-between cursor-move pb-1.5 border-b ${borderCls}`}
        >
          <div data-tauri-drag-region className="flex items-center gap-1.5 min-w-0">
            <Flame className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
            <span data-tauri-drag-region className={`text-[11px] font-bold tracking-wide truncate ${headerTextCls}`}>
              GAMER HUD
            </span>
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
          </div>
          <div className="flex items-center gap-1">
            <button
              onClick={() => api.showMainWindow()}
              className="p-1 rounded hover:bg-white/10 text-slate-400 hover:text-white cursor-pointer"
            >
              <Maximize2 className="w-3 h-3" />
            </button>
            <button
              onClick={() => api.setWidgetVisible(false).catch(() => {})}
              className="p-1 rounded hover:bg-white/10 text-slate-400 hover:text-rose-400 cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-1.5 pt-2">
          {m.cpu && (
            <div className={`rounded-lg border px-2 py-1.5 ${cardCls}`}>
              <div className={`text-[9px] font-semibold ${textSubCls}`}>CPU</div>
              <div className="text-sm font-bold text-cyan-400 tabular-nums">
                {snap ? `${snap.cpuUsage.toFixed(0)}%` : "--"}
              </div>
              <div className={`text-[9px] font-mono ${textSubCls}`}>
                {snap?.cpuFrequencyMhz ? `${(snap.cpuFrequencyMhz / 1000).toFixed(1)}GHz` : "-"}
              </div>
            </div>
          )}
          {m.gpu && (
            <div className={`rounded-lg border px-2 py-1.5 ${cardCls}`}>
              <div className={`text-[9px] font-semibold ${textSubCls}`}>GPU</div>
              <div className="text-sm font-bold text-violet-400 tabular-nums">
                {gpuPct != null ? `${gpuPct.toFixed(0)}%` : "N/A"}
              </div>
              <div className={`text-[9px] font-mono truncate ${textSubCls}`}>
                {gpuVramMb != null
                  ? gpuVramMb >= 1024
                    ? `${(gpuVramMb / 1024).toFixed(1)}G`
                    : `${Math.round(gpuVramMb)}M`
                  : "-"}
              </div>
            </div>
          )}
          {m.ram && (
            <div className={`rounded-lg border px-2 py-1.5 ${cardCls}`}>
              <div className={`text-[9px] font-semibold ${textSubCls}`}>RAM</div>
              <div className="text-sm font-bold text-emerald-400 tabular-nums">
                {snap ? `${snap.memoryPercent.toFixed(0)}%` : "--"}
              </div>
              <div className={`text-[9px] font-mono ${textSubCls}`}>
                {snap ? `${(snap.memoryUsed / 1_073_741_824).toFixed(1)}G` : "-"}
              </div>
            </div>
          )}
        </div>

        <div className="pt-1.5">{renderSparkline()}</div>

        <div className="flex items-center justify-between pt-1.5 gap-2">
          <div className={`flex items-center gap-2 text-[10px] font-mono ${textSubCls}`}>
            {m.temp && (
              <span className="text-amber-400 font-semibold">
                {formatTemp(primaryTemp, cfg.tempUnit)}
              </span>
            )}
            {m.bat && batPct != null && <span>{batPct}%</span>}
            {m.net && snap && (
              <span className="text-sky-400">↓{formatSpeed(snap.netRxBytesPerSec)}</span>
            )}
          </div>
          <button
            onClick={handleTrimRam}
            disabled={trimming}
            className="px-2.5 py-1 rounded-md text-[10px] font-bold text-white cursor-pointer disabled:opacity-60 shrink-0"
            style={{ backgroundColor: "var(--accent-hex)" }}
          >
            {trimBadge ? trimBadge : trimming ? "..." : "Trim RAM"}
          </button>
        </div>
      </div>
    );
  }

  // ==================== 3. POWER & THERMAL ====================
  if (cfg.style === "power") {
    const wattText =
      batReport?.powerWatts != null
        ? `${Math.abs(batReport.powerWatts).toFixed(1)} W`
        : "-";
    const voltText =
      batReport?.voltageMv != null
        ? `${(batReport.voltageMv / 1000).toFixed(2)} V`
        : "-";
    const statusLabel = batReport?.drainLevel === "ac"
      ? "AC Bypass"
      : batReport?.drainLevel === "charging"
      ? en ? "Charging" : "Mengisi"
      : snap?.battery?.isCharging
      ? en ? "Charging" : "Mengisi"
      : en ? "Battery" : "Baterai";

    return (
      <div
        style={bgStyle}
        className={`h-screen w-screen border ${borderCls} flex flex-col justify-between p-3 select-none overflow-hidden ${
          cfg.lightMode ? "text-slate-900" : "text-[#eef2f7]"
        }`}
      >
        <div
          data-tauri-drag-region
          className={`flex items-center justify-between cursor-move pb-1.5 border-b ${borderCls}`}
        >
          <div data-tauri-drag-region className="flex items-center gap-1.5 min-w-0">
            <Zap className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span data-tauri-drag-region className={`text-[11px] font-bold truncate ${headerTextCls}`}>
              POWER &amp; THERMAL
            </span>
          </div>
          <div className="flex items-center gap-1">
            <button
              onClick={() => api.showMainWindow()}
              className="p-1 rounded hover:bg-white/10 text-slate-400 hover:text-white cursor-pointer"
            >
              <Maximize2 className="w-3 h-3" />
            </button>
            <button
              onClick={() => api.setWidgetVisible(false).catch(() => {})}
              className="p-1 rounded hover:bg-white/10 text-slate-400 hover:text-rose-400 cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 pt-2">
          <div className={`rounded-lg border px-2.5 py-2 ${cardCls}`}>
            <div className={`flex items-center gap-1 text-[9px] font-semibold ${textSubCls}`}>
              <BatteryCharging className="w-3 h-3 text-emerald-400" />
              {statusLabel}
            </div>
            <div className="text-lg font-bold tabular-nums leading-tight mt-0.5">
              {batPct != null ? `${batPct}%` : "AC"}
            </div>
          </div>
          <div className={`rounded-lg border px-2.5 py-2 ${cardCls}`}>
            <div className={`flex items-center gap-1 text-[9px] font-semibold ${textSubCls}`}>
              <Zap className="w-3 h-3 text-amber-400" />
              {en ? "Live Power" : "Daya Watt"}
            </div>
            <div className="text-lg font-bold text-amber-400 tabular-nums leading-tight mt-0.5">
              {wattText}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-1.5 pt-2 text-[10px] font-mono">
          <div className={`rounded-md border px-2 py-1 ${cardCls}`}>
            <div className={`text-[9px] ${textSubCls}`}>{en ? "Volt" : "Volt"}</div>
            <div className="font-bold tabular-nums">{voltText}</div>
          </div>
          <div className={`rounded-md border px-2 py-1 ${cardCls}`}>
            <div className={`text-[9px] ${textSubCls}`}>{en ? "Temp" : "Suhu"}</div>
            <div className="font-bold text-cyan-400 tabular-nums">
              {formatTemp(primaryTemp, cfg.tempUnit)}
            </div>
          </div>
          <div className={`rounded-md border px-2 py-1 ${cardCls}`}>
            <div className={`text-[9px] ${textSubCls}`}>CPU</div>
            <div className="font-bold tabular-nums">
              {snap ? `${snap.cpuUsage.toFixed(0)}%` : "--"}
            </div>
          </div>
        </div>

        <div className={`flex items-center justify-between text-[10px] font-mono pt-1.5 ${textSubCls}`}>
          <span className="truncate">{batReport?.powerPlan || "Balanced"}</span>
          {m.ram && <span>RAM {snap ? `${snap.memoryPercent.toFixed(0)}%` : "--"}</span>}
        </div>
      </div>
    );
  }

  // ==================== 4. CLASSIC TELEMETRY CARD (Enhanced 2x2) ====================
  return (
    <div
      style={bgStyle}
      className={`h-screen w-screen border ${borderCls} flex flex-col justify-between p-3 select-none overflow-hidden ${
        cfg.lightMode ? "text-slate-900" : "text-[#eef2f7]"
      }`}
    >
      {/* Draggable Header */}
      <div
        data-tauri-drag-region
        className={`flex items-center justify-between cursor-move pb-1.5 border-b ${borderCls}`}
      >
        <div data-tauri-drag-region className="flex items-center gap-2 min-w-0">
          <img
            src="/logo.png"
            alt="MyDevice"
            className="w-4 h-4 object-contain pointer-events-none"
          />
          <span data-tauri-drag-region className={`text-[11px] font-semibold truncate ${headerTextCls}`}>
            {snap?.hostname || "MyDevice"}
          </span>
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
        </div>
        <div className="flex items-center gap-1">
          {m.bat && batPct != null && (
            <span className={`text-[10px] font-mono mr-1 ${textSubCls}`}>{batPct}%</span>
          )}
          <button
            onClick={() => api.showMainWindow()}
            title={en ? "Open MyDevice" : "Buka MyDevice"}
            className="p-1 rounded hover:bg-white/10 text-slate-400 hover:text-white cursor-pointer"
          >
            <Maximize2 className="w-3 h-3" />
          </button>
          <button
            onClick={() => api.setWidgetVisible(false).catch(() => {})}
            title={en ? "Close Widget" : "Tutup Widget"}
            className="p-1 rounded hover:bg-white/10 text-slate-400 hover:text-rose-400 cursor-pointer"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* Enhanced 2x2 KPI Grid */}
      <div className="grid grid-cols-2 gap-1.5 pt-2">
        {m.cpu && (
          <div className={`rounded-lg border px-2.5 py-1.5 ${cardCls}`}>
            <div className={`flex items-center gap-1 text-[10px] font-medium ${textSubCls}`}>
              <Cpu className="w-3 h-3 text-blue-400" /> CPU
            </div>
            <div className="text-sm font-bold tabular-nums mt-0.5">
              {snap ? `${snap.cpuUsage.toFixed(0)}%` : "--"}
            </div>
          </div>
        )}
        {m.ram && (
          <div className={`rounded-lg border px-2.5 py-1.5 ${cardCls}`}>
            <div className={`flex items-center gap-1 text-[10px] font-medium ${textSubCls}`}>
              <MemoryStick className="w-3 h-3 text-emerald-400" /> RAM
            </div>
            <div className="text-sm font-bold tabular-nums mt-0.5">
              {snap ? `${snap.memoryPercent.toFixed(0)}%` : "--"}
            </div>
          </div>
        )}
        {m.gpu && (
          <div className={`rounded-lg border px-2.5 py-1.5 ${cardCls}`}>
            <div className={`flex items-center gap-1 text-[10px] font-medium ${textSubCls}`}>
              <Monitor className="w-3 h-3 text-violet-400" /> GPU
            </div>
            <div className="text-sm font-bold tabular-nums mt-0.5">
              {gpuPct != null ? `${gpuPct.toFixed(0)}%` : "N/A"}
            </div>
          </div>
        )}
        {m.temp && (
          <div className={`rounded-lg border px-2.5 py-1.5 ${cardCls}`}>
            <div className={`flex items-center gap-1 text-[10px] font-medium ${textSubCls}`}>
              <Thermometer className="w-3 h-3 text-amber-400" /> {en ? "Temp" : "Suhu"}
            </div>
            <div className="text-sm font-bold text-amber-400 tabular-nums mt-0.5">
              {formatTemp(primaryTemp, cfg.tempUnit)}
            </div>
          </div>
        )}
      </div>

      {/* Live Network & Disk I/O Footer */}
      {(m.net || m.disk) && (
        <div className={`flex items-center justify-between text-[10px] pt-2 font-mono ${textSubCls}`}>
          {m.net ? (
            <div className="flex items-center gap-2">
              <span className="flex items-center gap-0.5 text-sky-400">
                <ArrowDown className="w-3 h-3" />
                {snap ? formatSpeed(snap.netRxBytesPerSec) : "0 B/s"}
              </span>
              <span className="flex items-center gap-0.5 text-indigo-400">
                <ArrowUp className="w-3 h-3" />
                {snap ? formatSpeed(snap.netTxBytesPerSec) : "0 B/s"}
              </span>
            </div>
          ) : (
            <span />
          )}
          {m.disk && (
            <span className="flex items-center gap-1 truncate">
              <HardDrive className="w-3 h-3 text-amber-400 shrink-0" />
              {snap ? formatSpeed(snap.diskReadBytesPerSec + snap.diskWriteBytesPerSec) : "0 B/s"}
            </span>
          )}
        </div>
      )}
    </div>
  );
};
