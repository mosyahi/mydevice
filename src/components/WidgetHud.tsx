import React, { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpToLine,
  BatteryCharging,
  Clock,
  Cpu,
  Flame,
  Gauge,
  HardDrive,
  Lock,
  Maximize2,
  MemoryStick,
  Monitor,
  Pin,
  Thermometer,
  Wifi,
  X,
  Zap,
} from "lucide-react";
import { api } from "../api";
import type {
  BatteryHealthReport,
  SystemSnapshot,
  WidgetLayer,
  WidgetRuntimeConfig,
} from "../types";
import { formatSpeed, formatTemp } from "../utils/format";
import { applyCustomAccent } from "../utils/sound";

const DEFAULT_WIDGET_CONFIG: WidgetRuntimeConfig = {
  style: "classic",
  opacity: 94,
  alwaysOnTop: false,
  clickThrough: false,
  tempUnit: "C",
  theme: "orange",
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
  privacyMask: false,
  layer: "desktop",
  lockPosition: false,
  scale: 100,
  showHeader: true,
  customAccentHex: null,
  surfacePreset: "default",
  uiRadius: "standard",
};

const LedDot: React.FC<{ color: string }> = ({ color }) => (
  <span
    className="w-1.5 h-1.5 rounded-[1px] shrink-0"
    style={{ backgroundColor: color }}
  />
);

const VALID_STYLES = new Set([
  "pill",
  "classic",
  "gamer",
  "power",
  "clock",
  "gauges",
  "net",
  "vertical",
]);

function loadInitialConfig(): WidgetRuntimeConfig {
  try {
    const raw = localStorage.getItem("mydevice_settings_v25");
    if (raw) {
      const p = JSON.parse(raw);
      const layer: WidgetLayer =
        p?.widgetLayer === "desktop" ||
        p?.widgetLayer === "normal" ||
        p?.widgetLayer === "top"
          ? p.widgetLayer
          : "desktop";
      return {
        style: VALID_STYLES.has(p?.widgetStyle) ? p.widgetStyle : "classic",
        opacity:
          typeof p?.widgetOpacity === "number"
            ? Math.min(100, Math.max(40, p.widgetOpacity))
            : 94,
        alwaysOnTop: layer === "top",
        clickThrough: p?.widgetClickThrough ?? false,
        tempUnit: p?.tempUnit === "F" ? "F" : "C",
        theme: p?.theme || "orange",
        lightMode: Boolean(p?.lightMode),
        language: p?.language === "en" ? "en" : "id",
        metrics: {
          ...DEFAULT_WIDGET_CONFIG.metrics,
          ...(p?.widgetMetrics || {}),
        },
        privacyMask: Boolean(p?.defaultPrivacyMask),
        layer,
        lockPosition: Boolean(p?.widgetLockPosition),
        scale:
          typeof p?.widgetScale === "number"
            ? Math.min(125, Math.max(80, p.widgetScale))
            : 100,
        showHeader: p?.widgetShowHeader ?? true,
        customAccentHex: p?.customAccentHex || null,
        surfacePreset: p?.surfacePreset || "default",
        uiRadius: p?.uiRadius || "standard",
      };
    }
  } catch {
    // ignore
  }
  return DEFAULT_WIDGET_CONFIG;
}

function getWidgetSurfaceRgb(isLight: boolean, preset?: string): [number, number, number] {
  if (isLight) {
    if (preset === "oled") return [255, 255, 255];
    if (preset === "warm") return [250, 248, 243];
    return [246, 247, 244];
  }
  if (preset === "oled") return [10, 12, 15];
  if (preset === "warm") return [29, 27, 24];
  return [18, 19, 21];
}

function formatUptimeCompact(secs: number): string {
  const d = Math.floor(secs / 86400);
  const h = Math.floor((secs % 86400) / 3600);
  const m = Math.floor((secs % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  return `${h}h ${m}m`;
}

export const WidgetHud: React.FC = () => {
  const [snap, setSnap] = useState<SystemSnapshot | null>(null);
  const [visible, setVisible] = useState(() => !document.hidden);
  const [cfg, setCfg] = useState<WidgetRuntimeConfig>(loadInitialConfig);
  const [cpuSeries, setCpuSeries] = useState<number[]>([]);
  const [ramSeries, setRamSeries] = useState<number[]>([]);
  const [netRxSeries, setNetRxSeries] = useState<number[]>([]);
  const [netTxSeries, setNetTxSeries] = useState<number[]>([]);
  const [now, setNow] = useState(() => new Date());
  const [trimming, setTrimming] = useState(false);
  const [trimBadge, setTrimBadge] = useState<string | null>(null);
  const [batReport, setBatReport] = useState<BatteryHealthReport | null>(null);

  useEffect(() => {
    document.documentElement.classList.add("widget-mode");
    return () => {
      document.documentElement.classList.remove("widget-mode");
    };
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute("data-accent", cfg.theme);
    root.setAttribute("data-surface", cfg.surfacePreset || "default");
    root.setAttribute("data-radius", cfg.uiRadius || "standard");
    root.classList.toggle("light-theme", cfg.lightMode);
    applyCustomAccent(cfg.customAccentHex ?? null);
  }, [cfg.theme, cfg.lightMode, cfg.surfacePreset, cfg.uiRadius, cfg.customAccentHex]);

  useEffect(() => {
    let disposed = false;
    let unlistenVis: (() => void) | null = null;
    let unlistenLang: (() => void) | null = null;
    let unlistenCfg: (() => void) | null = null;

    api
      .getWidgetConfig()
      .then((serverCfg) => {
        if (!disposed && serverCfg) {
          setCfg((prev) => ({
            ...prev,
            ...serverCfg,
            metrics: { ...prev.metrics, ...(serverCfg.metrics || {}) },
          }));
        }
      })
      .catch(() => {});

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
        setNetRxSeries((prev) => [...prev.slice(-23), s.netRxBytesPerSec]);
        setNetTxSeries((prev) => [...prev.slice(-23), s.netTxBytesPerSec]);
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

  useEffect(() => {
    if (!visible || (cfg.style !== "clock" && cfg.style !== "vertical")) return;
    setNow(new Date());
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, [visible, cfg.style]);

  useEffect(() => {
    if (!visible || cfg.style !== "power") return;
    let active = true;
    let inFlight = false;
    const loadBat = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const rep = await api.getBatteryHealth(false);
        if (active) setBatReport(rep);
      } catch {
        // silent
      } finally {
        inFlight = false;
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
      const mb = res.freedBytes / 1_048_576;
      setTrimBadge(`+${mb >= 1024 ? `${(mb / 1024).toFixed(1)}G` : `${Math.round(mb)}M`}`);
      window.setTimeout(() => setTrimBadge(null), 2600);
    } catch {
      // silent
    } finally {
      setTrimming(false);
    }
  };

  const handleToggleLayer = () => {
    const nextLayer: WidgetLayer = cfg.layer === "desktop" ? "top" : "desktop";
    api.setWidgetLayerFromWidget(nextLayer).catch(() => {});
  };

  const en = cfg.language === "en";
  const m = cfg.metrics;
  const isLight = cfg.lightMode;
  const alpha = (Math.min(100, Math.max(40, cfg.opacity)) / 100).toFixed(2);
  const [sr, sg, sb] = getWidgetSurfaceRgb(isLight, cfg.surfacePreset);
  const scaleFactor = Math.min(1.25, Math.max(0.8, (cfg.scale || 100) / 100));
  const dragProps = cfg.lockPosition ? {} : { "data-tauri-drag-region": true };
  const dragCursor = cfg.lockPosition ? "cursor-default" : "cursor-move";
  const showHdr = cfg.showHeader !== false;

  const bgStyle: React.CSSProperties = {
    backgroundColor: `rgba(${sr}, ${sg}, ${sb}, ${alpha})`,
  };
  const rootWrapStyle: React.CSSProperties = {
    ...bgStyle,
    zoom: scaleFactor,
  };
  const rootTextCls = isLight ? "text-[#17191c]" : "text-[#eef0f3]";
  const cardCls = isLight
    ? "bg-[#dfe3de]/75 border-[#c7cdc5] text-[#17191c]"
    : "bg-[#0d0e10]/85 border-[#272a2f] text-[#eef0f3]";
  const textSubCls = isLight ? "text-[#676d76]" : "text-[#767d88]";
  const textSecCls = isLight ? "text-[#444951]" : "text-[#b4bac4]";
  const borderCls = isLight ? "border-[#adb5ab]" : "border-[#373c44]";
  const dividerCls = isLight ? "border-[#c7cdc5]" : "border-[#272a2f]";
  const headerTextCls = isLight ? "text-[#17191c]" : "text-[#eef0f3]";
  const iconBtnCls = isLight
    ? "p-1 rounded-[4px] hover:bg-[#dfe3de] text-[#444951] hover:text-[#17191c] cursor-pointer transition"
    : "p-1 rounded-[4px] hover:bg-[#202327] text-[#b4bac4] hover:text-[#eef0f3] cursor-pointer transition";
  const iconCloseCls = isLight
    ? "p-1 rounded-[4px] hover:bg-[#dc2626] text-[#444951] hover:text-white cursor-pointer transition"
    : "p-1 rounded-[4px] hover:bg-[#ef4444] text-[#b4bac4] hover:text-white cursor-pointer transition";

  const okColor = isLight ? "#15803d" : "#22c55e";
  const warnColor = isLight ? "#b45309" : "#f59e0b";
  const badColor = isLight ? "#dc2626" : "#ef4444";
  const gridColor = isLight ? "#c7cdc5" : "#272a2f";
  const segOffColor = isLight ? "#cfd4cd" : "#26292e";

  const primaryTemp = snap?.temperatures?.[0]?.celsius ?? null;
  const tempColor = primaryTemp != null && primaryTemp >= 85 ? badColor : warnColor;
  const gpuPct = snap?.gpu?.utilizationPercent ?? null;
  const gpuVramMb = snap?.gpu?.memoryUsedMb ?? null;
  const batPct = snap?.battery?.percent ?? null;
  const isPinnedDesktop = cfg.layer === "desktop";

  const renderHeaderActions = () => {
    if (cfg.clickThrough) {
      return (
        <span
          title={en ? "Click-Through Locked" : "Terkunci (Tembus Klik)"}
          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[4px] border ind-mono text-[9px] font-bold ${
            isLight
              ? "bg-[#dfe3de] text-[#b45309] border-[#adb5ab]"
              : "bg-[#0d0e10] text-[#f59e0b] border-[#373c44]"
          }`}
        >
          <Lock className="w-2.5 h-2.5" />
        </span>
      );
    }
    return (
      <div className="flex items-center gap-0.5 shrink-0">
        {cfg.lockPosition && (
          <span
            title={en ? "Position Locked" : "Posisi Terkunci"}
            className="p-1"
            style={{ color: warnColor }}
          >
            <Lock className="w-2.5 h-2.5" />
          </span>
        )}
        <button
          onClick={handleToggleLayer}
          title={
            isPinnedDesktop
              ? en
                ? "Pinned to Desktop — click to float on top"
                : "Diam di Desktop — klik agar mengambang di atas"
              : en
              ? "Floating — click to pin to Desktop"
              : "Mengambang — klik agar diam di Desktop"
          }
          className={iconBtnCls}
          style={isPinnedDesktop ? { color: okColor } : { color: "var(--accent-hex)" }}
        >
          {isPinnedDesktop ? (
            <Pin className="w-3 h-3" />
          ) : (
            <ArrowUpToLine className="w-3 h-3" />
          )}
        </button>
        <button
          onClick={() => api.showMainWindow()}
          title={en ? "Open MyDevice" : "Buka MyDevice"}
          className={iconBtnCls}
        >
          <Maximize2 className="w-3 h-3" />
        </button>
        <button
          onClick={() => api.setWidgetVisible(false).catch(() => {})}
          title={en ? "Close Widget" : "Tutup Widget"}
          className={iconCloseCls}
        >
          <X className="w-3 h-3" />
        </button>
      </div>
    );
  };

  const renderCardHeader = (
    icon: React.ReactNode,
    title: string,
    rightExtra?: React.ReactNode
  ) => {
    if (!showHdr) {
      return (
        <div
          {...dragProps}
          className={`flex items-center justify-end gap-1 opacity-0 hover:opacity-100 transition-opacity -mt-1 mb-0.5 h-5 ${dragCursor}`}
        >
          {renderHeaderActions()}
        </div>
      );
    }
    return (
      <div
        {...dragProps}
        className={`flex items-center justify-between ${dragCursor} pb-1.5 border-b ${dividerCls}`}
      >
        <div {...dragProps} className="flex items-center gap-1.5 min-w-0">
          {icon}
          <span
            {...dragProps}
            className={`ind-mono text-[10.5px] font-bold tracking-[0.08em] truncate ${headerTextCls}`}
          >
            {title}
          </span>
          <LedDot color={okColor} />
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {rightExtra}
          {renderHeaderActions()}
        </div>
      </div>
    );
  };

  const renderSparkline = () => {
    const w = 316;
    const h = 44;
    const padY = 5;
    const usableH = h - padY * 2;
    const toPts = (arr: number[]) => {
      const data = arr.length > 1 ? arr : arr.length === 1 ? [arr[0], arr[0]] : [0, 0];
      return data.map((v, i) => ({
        x: (i / Math.max(1, data.length - 1)) * w,
        y: h - padY - (Math.min(100, Math.max(0, v)) / 100) * usableH,
      }));
    };
    const cpuPts = toPts(cpuSeries);
    const ramPts = toPts(ramSeries);
    const cpuLine = cpuPts
      .map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
      .join(" ");
    const cpuArea = `${cpuLine} L${w},${h} L0,${h} Z`;
    const ramLine = ramPts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
    const lastCpu = cpuPts[cpuPts.length - 1];

    return (
      <svg
        viewBox={`0 0 ${w} ${h}`}
        className={`w-full h-11 rounded-[4px] border block ${
          isLight ? "bg-[#dfe3de]/75 border-[#c7cdc5]" : "bg-[#0d0e10]/90 border-[#272a2f]"
        }`}
      >
        {[0.33, 0.66].map((r) => (
          <line
            key={`h-${r}`}
            x1={0}
            y1={(h * r).toFixed(1)}
            x2={w}
            y2={(h * r).toFixed(1)}
            stroke={gridColor}
            strokeWidth={1}
            opacity={0.7}
          />
        ))}
        {Array.from({ length: 5 }).map((_, i) => {
          const x = ((i + 1) / 6) * w;
          return (
            <line
              key={`v-${i}`}
              x1={x.toFixed(1)}
              y1={0}
              x2={x.toFixed(1)}
              y2={h}
              stroke={gridColor}
              strokeWidth={1}
              opacity={0.55}
            />
          );
        })}
        <path d={cpuArea} fill="var(--accent-hex)" fillOpacity={0.14} />
        <path
          d={cpuLine}
          fill="none"
          stroke="var(--accent-hex)"
          strokeWidth="1.8"
          strokeLinejoin="miter"
        />
        <polyline
          fill="none"
          stroke={okColor}
          strokeWidth="1.35"
          strokeDasharray="3 2"
          points={ramLine}
        />
        <rect x={lastCpu.x - 2} y={lastCpu.y - 2} width={4} height={4} fill="var(--accent-hex)" />
      </svg>
    );
  };

  const renderArcGauge = (label: string, pct: number, valueText: string, accent: string) => {
    const clamped = Math.min(100, Math.max(0, pct));
    const cx = 48;
    const cy = 50;
    const r = 34;
    const startAng = Math.PI;
    const endAng = Math.PI + (clamped / 100) * Math.PI;
    const nx = cx + (r - 4) * Math.cos(endAng);
    const ny = cy + (r - 4) * Math.sin(endAng);
    const arcLen = Math.PI * r;
    const dashOffset = arcLen * (1 - clamped / 100);

    return (
      <div className={`rounded-[5px] border px-2 pt-2 pb-1.5 flex flex-col items-center ${cardCls}`}>
        <div className={`ind-mono text-[9px] font-bold tracking-[0.08em] ${textSubCls}`}>
          {label}
        </div>
        <svg viewBox="0 0 96 58" className="w-full h-[54px] block">
          <path
            d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`}
            fill="none"
            stroke={segOffColor}
            strokeWidth="6"
          />
          <path
            d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`}
            fill="none"
            stroke={accent}
            strokeWidth="6"
            strokeDasharray={arcLen}
            strokeDashoffset={dashOffset}
          />
          {Array.from({ length: 7 }).map((_, idx) => {
            const a = startAng + (idx / 6) * Math.PI;
            const x1 = cx + (r + 3) * Math.cos(a);
            const y1 = cy + (r + 3) * Math.sin(a);
            const x2 = cx + (r + 7) * Math.cos(a);
            const y2 = cy + (r + 7) * Math.sin(a);
            return (
              <line
                key={idx}
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                stroke={isLight ? "#879088" : "#525864"}
                strokeWidth="1"
              />
            );
          })}
          <line
            x1={cx}
            y1={cy}
            x2={nx}
            y2={ny}
            stroke={isLight ? "#17191c" : "#eef0f3"}
            strokeWidth="1.8"
          />
          <circle cx={cx} cy={cy} r="3" fill={accent} />
        </svg>
        <div className="ind-mono text-[13px] font-bold leading-none" style={{ color: accent }}>
          {valueText}
        </div>
      </div>
    );
  };

  // ==================== 1. COMPACT PILL BAR (476×48) ====================
  if (cfg.style === "pill") {
    return (
      <div
        style={{ ...rootWrapStyle, borderLeftColor: "var(--accent-hex)" }}
        {...dragProps}
        className={`h-screen w-screen border border-l-[3px] ${borderCls} rounded-[6px] px-3 flex items-center justify-between gap-2 select-none overflow-hidden ${dragCursor} ${rootTextCls}`}
      >
        <div
          {...dragProps}
          className="flex items-center gap-2.5 text-[11px] ind-mono min-w-0 overflow-hidden"
        >
          <LedDot color={okColor} />
          {m.cpu && (
            <span className="whitespace-nowrap">
              <span className="font-bold" style={{ color: "var(--accent-hex)" }}>
                CPU
              </span>{" "}
              {snap ? `${snap.cpuUsage.toFixed(0)}%` : "--"}
            </span>
          )}
          {m.ram && (
            <span className="whitespace-nowrap">
              <span className="font-bold" style={{ color: okColor }}>
                RAM
              </span>{" "}
              {snap ? `${snap.memoryPercent.toFixed(0)}%` : "--"}
            </span>
          )}
          {m.gpu && (
            <span className="whitespace-nowrap">
              <span className={`font-bold ${textSecCls}`}>GPU</span>{" "}
              {gpuPct != null ? `${gpuPct.toFixed(0)}%` : "N/A"}
            </span>
          )}
          {m.temp && (
            <span className="whitespace-nowrap font-bold" style={{ color: tempColor }}>
              {formatTemp(primaryTemp, cfg.tempUnit)}
            </span>
          )}
          {m.bat && batPct != null && (
            <span className={`whitespace-nowrap ${textSubCls}`}>{batPct}%</span>
          )}
          {m.net && snap && (
            <span className={`whitespace-nowrap text-[10px] ${textSecCls}`}>
              ↓{formatSpeed(snap.netRxBytesPerSec)}
            </span>
          )}
        </div>
        {renderHeaderActions()}
      </div>
    );
  }

  // ==================== 2. GAMER HUD (352×228) ====================
  if (cfg.style === "gamer") {
    return (
      <div
        style={{ ...rootWrapStyle, borderTopColor: "var(--accent-hex)" }}
        className={`h-screen w-screen border border-t-[2.5px] ${borderCls} rounded-[8px] flex flex-col justify-between p-3 select-none overflow-hidden ${rootTextCls}`}
      >
        {renderCardHeader(
          <Flame className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--accent-hex)" }} />,
          "GAMER HUD"
        )}

        <div className="grid grid-cols-3 gap-1.5 pt-2">
          {m.cpu && (
            <div className={`rounded-[5px] border px-2 py-1.5 ${cardCls}`}>
              <div className={`ind-mono text-[9px] font-bold tracking-[0.08em] ${textSubCls}`}>
                CPU
              </div>
              <div
                className="ind-mono text-[14px] font-bold leading-tight mt-0.5"
                style={{ color: "var(--accent-hex)" }}
              >
                {snap ? `${snap.cpuUsage.toFixed(0)}%` : "--"}
              </div>
              <div className={`ind-mono text-[9px] ${textSubCls}`}>
                {snap?.cpuFrequencyMhz ? `${(snap.cpuFrequencyMhz / 1000).toFixed(1)}GHz` : "-"}
              </div>
            </div>
          )}
          {m.gpu && (
            <div className={`rounded-[5px] border px-2 py-1.5 ${cardCls}`}>
              <div className={`ind-mono text-[9px] font-bold tracking-[0.08em] ${textSubCls}`}>
                GPU
              </div>
              <div className={`ind-mono text-[14px] font-bold leading-tight mt-0.5 ${headerTextCls}`}>
                {gpuPct != null ? `${gpuPct.toFixed(0)}%` : "N/A"}
              </div>
              <div className={`ind-mono text-[9px] truncate ${textSubCls}`}>
                {gpuVramMb != null
                  ? gpuVramMb >= 1024
                    ? `${(gpuVramMb / 1024).toFixed(1)}G`
                    : `${Math.round(gpuVramMb)}M`
                  : "-"}
              </div>
            </div>
          )}
          {m.ram && (
            <div className={`rounded-[5px] border px-2 py-1.5 ${cardCls}`}>
              <div className={`ind-mono text-[9px] font-bold tracking-[0.08em] ${textSubCls}`}>
                RAM
              </div>
              <div
                className="ind-mono text-[14px] font-bold leading-tight mt-0.5"
                style={{ color: okColor }}
              >
                {snap ? `${snap.memoryPercent.toFixed(0)}%` : "--"}
              </div>
              <div className={`ind-mono text-[9px] ${textSubCls}`}>
                {snap ? `${(snap.memoryUsed / 1_073_741_824).toFixed(1)}G` : "-"}
              </div>
            </div>
          )}
        </div>

        <div className="pt-1.5">{renderSparkline()}</div>

        <div className="flex items-center justify-between pt-1.5 gap-2">
          <div className={`flex items-center gap-2 text-[10px] ind-mono ${textSubCls}`}>
            {m.temp && (
              <span className="font-bold" style={{ color: tempColor }}>
                {formatTemp(primaryTemp, cfg.tempUnit)}
              </span>
            )}
            {m.bat && batPct != null && <span>{batPct}%</span>}
            {m.net && snap && (
              <span className={textSecCls}>↓{formatSpeed(snap.netRxBytesPerSec)}</span>
            )}
          </div>
          {!cfg.clickThrough && (
            <button
              onClick={handleTrimRam}
              disabled={trimming}
              className="px-2.5 py-1 rounded-[4px] ind-mono text-[10px] font-bold text-white hover:brightness-110 transition cursor-pointer disabled:opacity-60 shrink-0"
              style={{ backgroundColor: "var(--accent-hex)" }}
            >
              {trimBadge ? trimBadge : trimming ? "..." : "Trim RAM"}
            </button>
          )}
        </div>
      </div>
    );
  }

  // ==================== 3. POWER & THERMAL (326×204) ====================
  if (cfg.style === "power") {
    const wattText =
      batReport?.powerWatts != null ? `${Math.abs(batReport.powerWatts).toFixed(1)} W` : "-";
    const voltText =
      batReport?.voltageMv != null ? `${(batReport.voltageMv / 1000).toFixed(2)} V` : "-";
    const statusLabel =
      batReport && !batReport.hasBattery
        ? "AC Power"
        : batReport?.hasBattery && batReport.drainLevel === "ac" && (batReport.powerWatts ?? 0) <= 0.01
        ? "AC Bypass"
        : batReport?.drainLevel === "charging" ||
          (batReport == null && snap?.battery?.isCharging)
        ? en
          ? "Charging"
          : "Mengisi"
        : en
        ? "Battery"
        : "Baterai";
    const segCount = 8;
    const filledBat =
      batPct == null
        ? segCount
        : Math.max(1, Math.min(segCount, Math.round((batPct / 100) * segCount)));

    return (
      <div
        style={{ ...rootWrapStyle, borderTopColor: okColor }}
        className={`h-screen w-screen border border-t-[2.5px] ${borderCls} rounded-[8px] flex flex-col justify-between p-3 select-none overflow-hidden ${rootTextCls}`}
      >
        {renderCardHeader(
          <Zap className="w-3.5 h-3.5 shrink-0" style={{ color: okColor }} />,
          "POWER & THERMAL"
        )}

        <div className="grid grid-cols-2 gap-1.5 pt-2">
          <div className={`rounded-[5px] border px-2.5 py-1.5 ${cardCls}`}>
            <div className={`flex items-center gap-1 ind-mono text-[9px] font-bold uppercase ${textSubCls}`}>
              <BatteryCharging className="w-3 h-3" style={{ color: okColor }} />
              {statusLabel}
            </div>
            <div className="ind-mono text-[18px] font-bold leading-tight mt-0.5">
              {batPct != null ? `${batPct}%` : "AC"}
            </div>
            <div className="grid grid-cols-8 gap-[2px] mt-1">
              {Array.from({ length: segCount }).map((_, idx) => (
                <span
                  key={idx}
                  className="h-[4px] rounded-[1px]"
                  style={{
                    backgroundColor:
                      idx < filledBat
                        ? idx === filledBat - 1 && batPct != null && batPct <= 20
                          ? badColor
                          : okColor
                        : segOffColor,
                  }}
                />
              ))}
            </div>
          </div>
          <div className={`rounded-[5px] border px-2.5 py-1.5 flex flex-col justify-between ${cardCls}`}>
            <div className={`flex items-center gap-1 ind-mono text-[9px] font-bold uppercase ${textSubCls}`}>
              <Zap className="w-3 h-3" style={{ color: "var(--accent-hex)" }} />
              {en ? "Live Power" : "Daya Watt"}
            </div>
            <div
              className="ind-mono text-[18px] font-bold leading-tight mt-0.5"
              style={{ color: "var(--accent-hex)" }}
            >
              {wattText}
            </div>
            <div className={`ind-mono text-[9px] ${textSubCls}`}>
              {batReport?.cycleCount != null ? `CYC ${batReport.cycleCount}` : "WATT"}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-1.5 pt-2 text-[10px] ind-mono">
          <div className={`rounded-[5px] border px-2 py-1 ${cardCls}`}>
            <div className={`text-[9px] ${textSubCls}`}>VOLT</div>
            <div className="font-bold">{voltText}</div>
          </div>
          <div className={`rounded-[5px] border px-2 py-1 ${cardCls}`}>
            <div className={`text-[9px] ${textSubCls}`}>{en ? "TEMP" : "SUHU"}</div>
            <div className="font-bold" style={{ color: tempColor }}>
              {formatTemp(primaryTemp, cfg.tempUnit)}
            </div>
          </div>
          <div className={`rounded-[5px] border px-2 py-1 ${cardCls}`}>
            <div className={`text-[9px] ${textSubCls}`}>CPU</div>
            <div className="font-bold">{snap ? `${snap.cpuUsage.toFixed(0)}%` : "--"}</div>
          </div>
        </div>

        <div className={`flex items-center justify-between text-[10px] ind-mono pt-1.5 ${textSubCls}`}>
          <span className="truncate">{batReport?.powerPlan || "Balanced"}</span>
          {m.ram && <span>RAM {snap ? `${snap.memoryPercent.toFixed(0)}%` : "--"}</span>}
        </div>
      </div>
    );
  }

  // ==================== 4. DESKTOP CLOCK & TELEMETRY (320×156) ====================
  if (cfg.style === "clock") {
    const hh = String(now.getHours()).padStart(2, "0");
    const mm = String(now.getMinutes()).padStart(2, "0");
    const ss = String(now.getSeconds()).padStart(2, "0");
    const dateStr = now.toLocaleDateString(en ? "en-US" : "id-ID", {
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
    });

    return (
      <div
        style={{ ...rootWrapStyle, borderTopColor: "var(--accent-hex)" }}
        className={`h-screen w-screen border border-t-[2.5px] ${borderCls} rounded-[8px] flex flex-col justify-between p-3 select-none overflow-hidden ${rootTextCls}`}
      >
        {renderCardHeader(
          <Clock className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--accent-hex)" }} />,
          en ? "DESKTOP CLOCK" : "JAM DESKTOP",
          snap ? (
            <span className={`ind-mono text-[9.5px] ${textSubCls}`}>
              UP {formatUptimeCompact(snap.uptimeSecs)}
            </span>
          ) : null
        )}

        <div {...dragProps} className={`flex items-baseline justify-between gap-2 ${dragCursor} py-1`}>
          <div className="ind-mono text-[32px] font-bold tracking-[0.04em] leading-none">
            {hh}
            <span style={{ color: "var(--accent-hex)" }}>:</span>
            {mm}
            <span className={`text-[16px] ml-1 ${textSubCls}`}>{ss}</span>
          </div>
          <div className={`ind-mono text-[10px] uppercase text-right ${textSubCls}`}>
            {dateStr}
          </div>
        </div>

        <div className={`grid grid-cols-4 gap-1.5 pt-1.5 border-t ${dividerCls} ind-mono text-[10px]`}>
          <div className={`rounded-[4px] border px-2 py-1 ${cardCls}`}>
            <div className={`text-[8.5px] ${textSubCls}`}>CPU</div>
            <div className="font-bold" style={{ color: "var(--accent-hex)" }}>
              {snap ? `${snap.cpuUsage.toFixed(0)}%` : "--"}
            </div>
          </div>
          <div className={`rounded-[4px] border px-2 py-1 ${cardCls}`}>
            <div className={`text-[8.5px] ${textSubCls}`}>RAM</div>
            <div className="font-bold" style={{ color: okColor }}>
              {snap ? `${snap.memoryPercent.toFixed(0)}%` : "--"}
            </div>
          </div>
          <div className={`rounded-[4px] border px-2 py-1 ${cardCls}`}>
            <div className={`text-[8.5px] ${textSubCls}`}>{en ? "TMP" : "SUH"}</div>
            <div className="font-bold" style={{ color: tempColor }}>
              {formatTemp(primaryTemp, cfg.tempUnit)}
            </div>
          </div>
          <div className={`rounded-[4px] border px-2 py-1 ${cardCls}`}>
            <div className={`text-[8.5px] ${textSubCls}`}>BAT</div>
            <div className="font-bold">{batPct != null ? `${batPct}%` : "AC"}</div>
          </div>
        </div>
      </div>
    );
  }

  // ==================== 5. ANALOG INSTRUMENT CLUSTER (368×178) ====================
  if (cfg.style === "gauges") {
    const cpuVal = snap?.cpuUsage ?? 0;
    const ramVal = snap?.memoryPercent ?? 0;
    const useGpu = gpuPct != null;
    const thirdVal = useGpu ? gpuPct! : Math.min(100, Math.max(0, ((primaryTemp ?? 0) / 100) * 100));
    const thirdLabel = useGpu ? "GPU" : en ? "TEMP" : "SUHU";
    const thirdText = useGpu ? `${gpuPct!.toFixed(0)}%` : formatTemp(primaryTemp, cfg.tempUnit);
    const thirdColor = useGpu ? (isLight ? "#17191c" : "#eef0f3") : tempColor;

    return (
      <div
        style={{ ...rootWrapStyle, borderTopColor: "var(--accent-hex)" }}
        className={`h-screen w-screen border border-t-[2.5px] ${borderCls} rounded-[8px] flex flex-col justify-between p-3 select-none overflow-hidden ${rootTextCls}`}
      >
        {renderCardHeader(
          <Gauge className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--accent-hex)" }} />,
          en ? "INSTRUMENT GAUGES" : "PANEL INSTRUMEN"
        )}

        <div className="grid grid-cols-3 gap-1.5 pt-2">
          {renderArcGauge("CPU", cpuVal, snap ? `${cpuVal.toFixed(0)}%` : "--", "var(--accent-hex)")}
          {renderArcGauge("RAM", ramVal, snap ? `${ramVal.toFixed(0)}%` : "--", okColor)}
          {renderArcGauge(thirdLabel, thirdVal, thirdText, thirdColor)}
        </div>

        <div
          className={`flex items-center justify-between text-[10px] pt-1.5 mt-1.5 border-t ${dividerCls} ind-mono ${textSubCls}`}
        >
          <span className={textSecCls}>
            ↓{snap ? formatSpeed(snap.netRxBytesPerSec) : "0 B/s"} ↑
            {snap ? formatSpeed(snap.netTxBytesPerSec) : "0 B/s"}
          </span>
          <span className={textSecCls}>
            {en ? "DISK" : "DISK"}{" "}
            {snap ? formatSpeed(snap.diskReadBytesPerSec + snap.diskWriteBytesPerSec) : "0 B/s"}
          </span>
        </div>
      </div>
    );
  }

  // ==================== 6. NETWORK & DISK RADAR (336×198) ====================
  if (cfg.style === "net") {
    const w = 310;
    const h = 50;
    const maxVal = Math.max(1024 * 64, ...netRxSeries, ...netTxSeries);
    const toNetPath = (arr: number[]) => {
      const data = arr.length > 1 ? arr : [0, 0];
      return data
        .map((v, i) => {
          const x = (i / Math.max(1, data.length - 1)) * w;
          const y = h - 4 - (Math.min(maxVal, Math.max(0, v)) / maxVal) * (h - 10);
          return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
        })
        .join(" ");
    };
    const rxPath = toNetPath(netRxSeries);
    const txPath = toNetPath(netTxSeries);
    const mainDisk = snap?.disks?.[0];
    const diskUsedPct = mainDisk ? mainDisk.usedPercent : 0;

    return (
      <div
        style={{ ...rootWrapStyle, borderTopColor: "var(--accent-hex)" }}
        className={`h-screen w-screen border border-t-[2.5px] ${borderCls} rounded-[8px] flex flex-col justify-between p-3 select-none overflow-hidden ${rootTextCls}`}
      >
        {renderCardHeader(
          <Wifi className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--accent-hex)" }} />,
          en ? "NETWORK & DISK" : "JARINGAN & DISK"
        )}

        <div className="grid grid-cols-2 gap-1.5 pt-2">
          <div className={`rounded-[5px] border px-2.5 py-1.5 ${cardCls}`}>
            <div className={`ind-mono text-[9px] font-bold flex items-center gap-1 ${textSubCls}`}>
              <ArrowDown className="w-3 h-3" style={{ color: "var(--accent-hex)" }} /> RX
            </div>
            <div className="ind-mono text-[13px] font-bold mt-0.5" style={{ color: "var(--accent-hex)" }}>
              {snap ? formatSpeed(snap.netRxBytesPerSec) : "0 B/s"}
            </div>
          </div>
          <div className={`rounded-[5px] border px-2.5 py-1.5 ${cardCls}`}>
            <div className={`ind-mono text-[9px] font-bold flex items-center gap-1 ${textSubCls}`}>
              <ArrowUp className="w-3 h-3" style={{ color: okColor }} /> TX
            </div>
            <div className="ind-mono text-[13px] font-bold mt-0.5" style={{ color: okColor }}>
              {snap ? formatSpeed(snap.netTxBytesPerSec) : "0 B/s"}
            </div>
          </div>
        </div>

        <svg
          viewBox={`0 0 ${w} ${h}`}
          className={`w-full h-[50px] rounded-[4px] border block mt-1.5 ${
            isLight ? "bg-[#dfe3de]/75 border-[#c7cdc5]" : "bg-[#0d0e10]/90 border-[#272a2f]"
          }`}
        >
          <line x1={0} y1={h / 2} x2={w} y2={h / 2} stroke={gridColor} strokeWidth={1} opacity={0.6} />
          <path d={`${rxPath} L${w},${h} L0,${h} Z`} fill="var(--accent-hex)" fillOpacity={0.14} />
          <path d={rxPath} fill="none" stroke="var(--accent-hex)" strokeWidth="1.7" />
          <path d={txPath} fill="none" stroke={okColor} strokeWidth="1.4" strokeDasharray="3 2" />
        </svg>

        <div className="space-y-1 pt-1.5 ind-mono text-[10px]">
          <div className={`flex items-center justify-between ${textSubCls}`}>
            <span className="truncate">
              {mainDisk ? `${mainDisk.mountPoint} ${diskUsedPct.toFixed(0)}%` : "DISK"}
            </span>
            <span className={textSecCls}>
              I/O {snap ? formatSpeed(snap.diskReadBytesPerSec + snap.diskWriteBytesPerSec) : "0 B/s"}
            </span>
          </div>
          <div className="grid grid-cols-16 gap-[2px]">
            {Array.from({ length: 16 }).map((_, idx) => {
              const filled = Math.round((diskUsedPct / 100) * 16);
              return (
                <span
                  key={idx}
                  className="h-[4px] rounded-[1px]"
                  style={{
                    backgroundColor:
                      idx < filled
                        ? diskUsedPct >= 88
                          ? badColor
                          : "var(--accent-hex)"
                        : segOffColor,
                  }}
                />
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  // ==================== 7. VERTICAL DESKTOP DOCK (184×324) ====================
  if (cfg.style === "vertical") {
    const hh = String(now.getHours()).padStart(2, "0");
    const mm = String(now.getMinutes()).padStart(2, "0");
    const cpuVal = snap?.cpuUsage ?? 0;
    const ramVal = snap?.memoryPercent ?? 0;

    return (
      <div
        style={{ ...rootWrapStyle, borderLeftColor: "var(--accent-hex)" }}
        className={`h-screen w-screen border border-l-[3px] ${borderCls} rounded-[8px] flex flex-col justify-between p-2.5 select-none overflow-hidden ${rootTextCls}`}
      >
        {renderCardHeader(
          <img
            src="/logo.png"
            alt="MyDevice"
            className="w-3.5 h-3.5 object-contain pointer-events-none"
          />,
          "DOCK"
        )}

        <div {...dragProps} className={`text-center py-1.5 border-b ${dividerCls} ${dragCursor}`}>
          <div className="ind-mono text-[24px] font-bold leading-none tracking-[0.04em]">
            {hh}
            <span style={{ color: "var(--accent-hex)" }}>:</span>
            {mm}
          </div>
          <div className={`ind-mono text-[9.5px] mt-1 ${textSubCls}`}>
            {formatTemp(primaryTemp, cfg.tempUnit)} · {batPct != null ? `${batPct}%` : "AC"}
          </div>
        </div>

        <div className="space-y-2 py-2 flex-1 flex flex-col justify-center ind-mono">
          <div className={`rounded-[5px] border px-2 py-1.5 ${cardCls}`}>
            <div className="flex justify-between text-[9.5px]">
              <span className={textSubCls}>CPU</span>
              <span className="font-bold" style={{ color: "var(--accent-hex)" }}>
                {snap ? `${cpuVal.toFixed(0)}%` : "--"}
              </span>
            </div>
            <div className="w-full h-1.5 rounded-[1px] mt-1 overflow-hidden" style={{ backgroundColor: segOffColor }}>
              <div
                className="h-full"
                style={{ width: `${Math.min(100, cpuVal)}%`, backgroundColor: "var(--accent-hex)" }}
              />
            </div>
          </div>

          <div className={`rounded-[5px] border px-2 py-1.5 ${cardCls}`}>
            <div className="flex justify-between text-[9.5px]">
              <span className={textSubCls}>RAM</span>
              <span className="font-bold" style={{ color: okColor }}>
                {snap ? `${ramVal.toFixed(0)}%` : "--"}
              </span>
            </div>
            <div className="w-full h-1.5 rounded-[1px] mt-1 overflow-hidden" style={{ backgroundColor: segOffColor }}>
              <div
                className="h-full"
                style={{ width: `${Math.min(100, ramVal)}%`, backgroundColor: okColor }}
              />
            </div>
          </div>

          <div className={`rounded-[5px] border px-2 py-1.5 flex justify-between text-[10px] ${cardCls}`}>
            <span className={textSubCls}>GPU</span>
            <span className="font-bold">{gpuPct != null ? `${gpuPct.toFixed(0)}%` : "N/A"}</span>
          </div>

          <div className={`rounded-[5px] border px-2 py-1.5 text-[9.5px] space-y-0.5 ${cardCls}`}>
            <div className="flex justify-between">
              <span style={{ color: "var(--accent-hex)" }}>↓ RX</span>
              <span>{snap ? formatSpeed(snap.netRxBytesPerSec) : "0 B/s"}</span>
            </div>
            <div className="flex justify-between">
              <span style={{ color: okColor }}>↑ TX</span>
              <span>{snap ? formatSpeed(snap.netTxBytesPerSec) : "0 B/s"}</span>
            </div>
          </div>
        </div>

        {!cfg.clickThrough && (
          <button
            onClick={handleTrimRam}
            disabled={trimming}
            className="w-full py-1.5 rounded-[4px] ind-mono text-[10px] font-bold text-white hover:brightness-110 transition cursor-pointer disabled:opacity-60"
            style={{ backgroundColor: "var(--accent-hex)" }}
          >
            {trimBadge ? trimBadge : trimming ? "..." : "TRIM RAM"}
          </button>
        )}
      </div>
    );
  }

  // ==================== 8. CLASSIC TELEMETRY CARD (332×186) ====================
  return (
    <div
      style={{ ...rootWrapStyle, borderTopColor: "var(--accent-hex)" }}
      className={`h-screen w-screen border border-t-[2.5px] ${borderCls} rounded-[8px] flex flex-col justify-between p-3 select-none overflow-hidden ${rootTextCls}`}
    >
      {renderCardHeader(
        <img
          src="/logo.png"
          alt="MyDevice"
          className="w-4 h-4 object-contain pointer-events-none"
        />,
        cfg.privacyMask ? "MYDEVICE" : (snap?.hostname || "MYDEVICE").toUpperCase(),
        m.bat && batPct != null ? (
          <span className={`text-[10px] ind-mono mr-0.5 ${textSubCls}`}>{batPct}%</span>
        ) : null
      )}

      {/* 2x2 KPI Grid */}
      <div className="grid grid-cols-2 gap-1.5 pt-2">
        {m.cpu && (
          <div className={`rounded-[5px] border px-2.5 py-1.5 ${cardCls}`}>
            <div className={`flex items-center gap-1 ind-mono text-[9.5px] font-bold ${textSubCls}`}>
              <Cpu className="w-3 h-3" style={{ color: "var(--accent-hex)" }} /> CPU
            </div>
            <div
              className="ind-mono text-[15px] font-bold mt-0.5 leading-tight"
              style={{ color: "var(--accent-hex)" }}
            >
              {snap ? `${snap.cpuUsage.toFixed(0)}%` : "--"}
            </div>
          </div>
        )}
        {m.ram && (
          <div className={`rounded-[5px] border px-2.5 py-1.5 ${cardCls}`}>
            <div className={`flex items-center gap-1 ind-mono text-[9.5px] font-bold ${textSubCls}`}>
              <MemoryStick className="w-3 h-3" style={{ color: okColor }} /> RAM
            </div>
            <div className="ind-mono text-[15px] font-bold mt-0.5 leading-tight">
              {snap ? `${snap.memoryPercent.toFixed(0)}%` : "--"}
            </div>
          </div>
        )}
        {m.gpu && (
          <div className={`rounded-[5px] border px-2.5 py-1.5 ${cardCls}`}>
            <div className={`flex items-center gap-1 ind-mono text-[9.5px] font-bold ${textSubCls}`}>
              <Monitor className={`w-3 h-3 ${textSecCls}`} /> GPU
            </div>
            <div className="ind-mono text-[15px] font-bold mt-0.5 leading-tight">
              {gpuPct != null ? `${gpuPct.toFixed(0)}%` : "N/A"}
            </div>
          </div>
        )}
        {m.temp && (
          <div className={`rounded-[5px] border px-2.5 py-1.5 ${cardCls}`}>
            <div className={`flex items-center gap-1 ind-mono text-[9.5px] font-bold ${textSubCls}`}>
              <Thermometer className="w-3 h-3" style={{ color: tempColor }} />{" "}
              {en ? "TEMP" : "SUHU"}
            </div>
            <div
              className="ind-mono text-[15px] font-bold mt-0.5 leading-tight"
              style={{ color: tempColor }}
            >
              {formatTemp(primaryTemp, cfg.tempUnit)}
            </div>
          </div>
        )}
      </div>

      {/* Live Network & Disk I/O Footer */}
      {(m.net || m.disk) && (
        <div
          className={`flex items-center justify-between text-[10px] pt-1.5 mt-1.5 border-t ${dividerCls} ind-mono ${textSubCls}`}
        >
          {m.net ? (
            <div className="flex items-center gap-2">
              <span className={`flex items-center gap-0.5 ${textSecCls}`}>
                <ArrowDown className="w-3 h-3" style={{ color: "var(--accent-hex)" }} />
                {snap ? formatSpeed(snap.netRxBytesPerSec) : "0 B/s"}
              </span>
              <span className={`flex items-center gap-0.5 ${textSecCls}`}>
                <ArrowUp className="w-3 h-3" style={{ color: okColor }} />
                {snap ? formatSpeed(snap.netTxBytesPerSec) : "0 B/s"}
              </span>
            </div>
          ) : (
            <span />
          )}
          {m.disk && (
            <span className={`flex items-center gap-1 truncate ${textSecCls}`}>
              <HardDrive className="w-3 h-3 shrink-0" style={{ color: warnColor }} />
              {snap ? formatSpeed(snap.diskReadBytesPerSec + snap.diskWriteBytesPerSec) : "0 B/s"}
            </span>
          )}
        </div>
      )}
    </div>
  );
};
