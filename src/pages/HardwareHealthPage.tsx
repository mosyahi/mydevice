import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  BatteryCharging,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Cpu,
  Eye,
  EyeOff,
  FileBarChart,
  FileDown,
  Flame,
  HardDrive,
  Info,
  Laptop,
  Loader2,
  MemoryStick,
  Monitor,
  Moon,
  Power,
  RefreshCw,
  ShieldCheck,
  Volume2,
  Wifi,
  Zap,
} from "lucide-react";
import { api } from "../api";
import type {
  AppLanguage,
  BatteryHealthReport,
  DeviceDriverHealthReport,
  DiskHealthInfo,
  HardwareSpec,
  PowerPlanInfo,
  RamHealthReport,
  StabilityEventItem,
  StabilityHealthReport,
  SystemSnapshot,
  TempUnit,
  ThermalGpuHealthReport,
  WakeLockReport,
} from "../types";
import { formatBytes, formatSpeed, formatTemp, formatUptime } from "../utils/format";
import { SegmentedBar } from "../components/industrial/Instruments";

export type HardwareTab = "battery" | "ssd" | "ram" | "thermal" | "stability" | "specs";

type IndTone = "emerald" | "ok" | "amber" | "warn" | "rose" | "bad" | "cyan" | "accent" | "slate" | "neutral";

const toneToVar = (tone: IndTone): string => {
  switch (tone) {
    case "emerald":
    case "ok":
      return "var(--ind-ok)";
    case "amber":
    case "warn":
      return "var(--ind-warn)";
    case "rose":
    case "bad":
      return "var(--ind-bad)";
    case "cyan":
    case "accent":
      return "var(--accent-hex)";
    default:
      return "var(--ind-muted)";
  }
};

const toneToBar = (tone: IndTone): "neutral" | "ok" | "warn" | "bad" => {
  if (tone === "emerald" || tone === "ok") return "ok";
  if (tone === "amber" || tone === "warn") return "warn";
  if (tone === "rose" || tone === "bad") return "bad";
  return "neutral";
};

const LedDot: React.FC<{ color: string }> = ({ color }) => (
  <span
    className="w-1.5 h-1.5 rounded-[1px] shrink-0"
    style={{ backgroundColor: color }}
  />
);

function explainStabilityEvent(ev: StabilityEventItem, en: boolean): string {
  const src = ev.source.toLowerCase();
  const msg = ev.message.toLowerCase();
  if (ev.eventId === 41 || src.includes("kernel-power")) {
    return en
      ? "PC turned off unexpectedly without a clean shutdown (power button held, battery drained, or power cut). Usually safe if rare."
      : "Perangkat mati mendadak tanpa shutdown normal (tombol power ditahan, baterai habis, atau listrik putus). Aman bila jarang terjadi.";
  }
  if (ev.kind === "bsod" || ev.eventId === 1001 || src.includes("bugcheck")) {
    return en
      ? "Windows encountered a critical stop error (Blue Screen). Check recent drivers, GPU updates, or run RAM test (mdsched)."
      : "Windows mengalami Blue Screen (error sistem kritis). Periksa update driver/GPU terbaru atau jalankan tes RAM (mdsched).";
  }
  if (ev.kind === "hang" || ev.eventId === 1002) {
    return en
      ? `${ev.appName || "An app"} stopped responding and was restarted. Update the app or check background CPU/disk load if repeated.`
      : `${ev.appName || "Aplikasi"} sempat tidak merespons (macet). Perbarui aplikasi atau cek beban CPU/disk bila berulang.`;
  }
  if (msg.includes("4101") || msg.includes("display driver")) {
    return en
      ? "Display driver stopped responding and Windows recovered it automatically. Consider updating your GPU driver."
      : "Driver layar sempat berhenti lalu dipulihkan otomatis oleh Windows. Pertimbangkan update driver GPU terbaru.";
  }
  if (src.includes("whea") || msg.includes("whea")) {
    return en
      ? "Hardware error reported by Windows (WHEA). Check CPU/RAM overclocking, temperatures, and system firmware."
      : "Windows mencatat error hardware (WHEA). Periksa suhu, profil XMP/overclock, dan update BIOS/firmware.";
  }
  return en
    ? `${ev.appName || "Application"} closed unexpectedly. Update the app or verify Windows updates if this repeats.`
    : `${ev.appName || "Aplikasi"} tertutup mendadak. Cek pembaruan aplikasi atau Windows Update jika sering berulang.`;
}

interface HardwareHealthPageProps {
  initialTab?: HardwareTab;
  snapshot: SystemSnapshot | null;
  isVisible: boolean;
  language?: AppLanguage;
  tempUnit?: TempUnit;
  defaultPrivacyMask?: boolean;
  onTrimRam: () => Promise<void> | void;
  onToast: (type: "success" | "error" | "info", text: string) => void;
}

export const HardwareHealthPage: React.FC<HardwareHealthPageProps> = ({
  initialTab = "battery",
  snapshot,
  isVisible,
  language = "id",
  tempUnit = "C",
  defaultPrivacyMask = false,
  onTrimRam,
  onToast,
}) => {
  const en = language === "en";
  const [activeTab, setActiveTab] = useState<HardwareTab>(initialTab);
  const [privacyMask, setPrivacyMask] = useState<boolean>(Boolean(defaultPrivacyMask));

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    setPrivacyMask(Boolean(defaultPrivacyMask));
  }, [defaultPrivacyMask]);

  const maskSensitive = (val: string) => (privacyMask ? "••••-••••-••••" : val);

  // Battery state
  const [battery, setBattery] = useState<BatteryHealthReport | null>(null);
  const [loadingBattery, setLoadingBattery] = useState(false);
  const [wattHistory, setWattHistory] = useState<number[]>([]);
  const [powerPlans, setPowerPlans] = useState<PowerPlanInfo[]>([]);
  const [switchingPlan, setSwitchingPlan] = useState<string | null>(null);
  const [wakeLocks, setWakeLocks] = useState<WakeLockReport | null>(null);
  const [loadingWakeLocks, setLoadingWakeLocks] = useState(false);
  const [generatingBatReport, setGeneratingBatReport] = useState(false);
  const batteryInFlightRef = useRef(false);

  // SSD / Storage Health state
  const [disksHealth, setDisksHealth] = useState<DiskHealthInfo[]>([]);
  const [loadingDisks, setLoadingDisks] = useState(false);
  const [expandedSmartDisks, setExpandedSmartDisks] = useState<Record<number, boolean>>({});

  // RAM Health state
  const [ramReport, setRamReport] = useState<RamHealthReport | null>(null);
  const [loadingRam, setLoadingRam] = useState(false);
  const [refreshingRamStatic, setRefreshingRamStatic] = useState(false);
  const [trimmingRam, setTrimmingRam] = useState(false);
  const [openingMdsched, setOpeningMdsched] = useState(false);
  const ramInFlightRef = useRef(false);

  // Thermal & GPU state
  const [thermalGpu, setThermalGpu] = useState<ThermalGpuHealthReport | null>(null);
  const [loadingThermalGpu, setLoadingThermalGpu] = useState(false);

  // Stability / Crash state
  const [stability, setStability] = useState<StabilityHealthReport | null>(null);
  const [loadingStability, setLoadingStability] = useState(false);

  // Device Manager Driver Checker state
  const [driverHealth, setDriverHealth] = useState<DeviceDriverHealthReport | null>(null);
  const [loadingDrivers, setLoadingDrivers] = useState(false);

  // Session Peak Thermal & Throttling tracker
  const [peakCpuTempC, setPeakCpuTempC] = useState<number | null>(null);
  const [peakGpuTempC, setPeakGpuTempC] = useState<number | null>(null);
  const [throttleHits, setThrottleHits] = useState(0);
  const lastThrottleRef = useRef(0);

  // Specs state
  const [hw, setHw] = useState<HardwareSpec | null>(null);
  const [loadingSpecs, setLoadingSpecs] = useState(false);
  const [exporting, setExporting] = useState(false);

  const loadBattery = useCallback(
    async (forceRefresh = false, showSpinner = false) => {
      if (batteryInFlightRef.current && !forceRefresh) return;
      batteryInFlightRef.current = true;
      if (showSpinner) setLoadingBattery(true);
      try {
        const rep = await api.getBatteryHealth(forceRefresh);
        setBattery(rep);
        if (
          rep.hasBattery &&
          typeof rep.powerWatts === "number" &&
          Number.isFinite(rep.powerWatts)
        ) {
          // Record 0.0 W as a valid sample on AC Bypass / Conservation Mode
          const val = Math.abs(rep.powerWatts);
          setWattHistory((prev) => [...prev.slice(-19), Number(val.toFixed(2))]);
        }
      } catch (e) {
        if (showSpinner || forceRefresh) onToast("error", String(e));
      } finally {
        batteryInFlightRef.current = false;
        if (showSpinner) setLoadingBattery(false);
      }
    },
    [onToast]
  );

  const loadPowerPlans = useCallback(async () => {
    try {
      setPowerPlans(await api.getPowerPlans());
    } catch {
      // silent
    }
  }, []);

  const loadDisks = useCallback(async () => {
    setLoadingDisks(true);
    try {
      setDisksHealth(await api.getDiskHealth());
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setLoadingDisks(false);
    }
  }, [onToast]);

  const loadRam = useCallback(
    async (forceRefresh = false, showSpinner = false) => {
      if (ramInFlightRef.current && !forceRefresh) return;
      ramInFlightRef.current = true;
      if (forceRefresh) setRefreshingRamStatic(true);
      else if (showSpinner) setLoadingRam(true);
      try {
        const rep = await api.getRamHealth(forceRefresh);
        setRamReport(rep);
      } catch (e) {
        if (forceRefresh || showSpinner) onToast("error", String(e));
      } finally {
        ramInFlightRef.current = false;
        if (forceRefresh) setRefreshingRamStatic(false);
        else if (showSpinner) setLoadingRam(false);
      }
    },
    [onToast]
  );

  const loadThermalGpu = useCallback(
    async (force = false) => {
      setLoadingThermalGpu(true);
      try {
        const [tg, dh] = await Promise.all([
          api.getThermalGpuHealth(),
          force || disksHealth.length === 0
            ? api.getDiskHealth().catch(() => [])
            : Promise.resolve(disksHealth),
        ]);
        setThermalGpu(tg);
        if ((force || disksHealth.length === 0) && dh.length > 0) setDisksHealth(dh);
      } catch (e) {
        onToast("error", String(e));
      } finally {
        setLoadingThermalGpu(false);
      }
    },
    [disksHealth, onToast]
  );

  const loadStability = useCallback(async () => {
    setLoadingStability(true);
    try {
      setStability(await api.getStabilityReport());
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setLoadingStability(false);
    }
  }, [onToast]);

  const loadDrivers = useCallback(async (force = false) => {
    setLoadingDrivers(true);
    try {
      setDriverHealth(await api.getDeviceDriverHealth(force));
    } catch {
      // silent
    } finally {
      setLoadingDrivers(false);
    }
  }, []);

  useEffect(() => {
    if (!isVisible) return;
    if (!driverHealth && !loadingDrivers) {
      loadDrivers(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isVisible]);

  useEffect(() => {
    if (!snapshot) return;
    const cpuTemp = snapshot.temperatures?.[0]?.celsius ?? null;
    if (cpuTemp != null && cpuTemp > 0) {
      setPeakCpuTempC((prev) => (prev == null || cpuTemp > prev ? cpuTemp : prev));
      if (cpuTemp >= 92 && Date.now() - lastThrottleRef.current > 15000) {
        lastThrottleRef.current = Date.now();
        setThrottleHits((n) => n + 1);
      }
    }
    const gpuTemp =
      snapshot.gpu?.temperatureC != null && snapshot.gpu.temperatureC > 0
        ? snapshot.gpu.temperatureC
        : null;
    if (gpuTemp != null) {
      setPeakGpuTempC((prev) => (prev == null || gpuTemp > prev ? gpuTemp : prev));
    }
  }, [snapshot]);

  const loadSpecs = useCallback(
    async (force = false) => {
      setLoadingSpecs(true);
      try {
        const [specRes, tgRes, dhRes, rhRes] = await Promise.all([
          api.getHardwareSpec(),
          force || !thermalGpu
            ? api.getThermalGpuHealth().catch(() => null)
            : Promise.resolve(thermalGpu),
          force || disksHealth.length === 0
            ? api.getDiskHealth().catch(() => [])
            : Promise.resolve(disksHealth),
          force || !ramReport
            ? api.getRamHealth(force).catch(() => null)
            : Promise.resolve(ramReport),
        ]);
        setHw(specRes);
        if ((force || !thermalGpu) && tgRes) setThermalGpu(tgRes);
        if ((force || disksHealth.length === 0) && dhRes.length > 0) setDisksHealth(dhRes);
        if ((force || !ramReport) && rhRes) setRamReport(rhRes);
      } catch (e) {
        onToast("error", String(e));
      } finally {
        setLoadingSpecs(false);
      }
    },
    [thermalGpu, disksHealth, ramReport, onToast]
  );

  // Refresh already-scanned wake-lock text after backend language sync
  const prevLangRef = useRef<AppLanguage>(language);
  useEffect(() => {
    if (prevLangRef.current !== language) {
      prevLangRef.current = language;
      if (wakeLocks) {
        api
          .setAppLanguage(language)
          .then(() => api.getWakeLocks())
          .then(setWakeLocks)
          .catch(() => {});
      }
    }
  }, [language, wakeLocks]);

  useEffect(() => {
    // Do not fire PowerShell probes when hidden/minimized to tray
    if (!isVisible) return;
    if (activeTab === "battery") {
      loadBattery(false, !battery);
      loadPowerPlans();
      const timer = window.setInterval(() => {
        loadBattery(false, false);
      }, 3000);
      return () => window.clearInterval(timer);
    }
    if (activeTab === "ssd") {
      loadDisks();
      return;
    }
    if (activeTab === "ram") {
      loadRam(false, !ramReport);
      const timer = window.setInterval(() => {
        loadRam(false, false);
      }, 2000);
      return () => window.clearInterval(timer);
    }
    if (activeTab === "thermal") {
      loadThermalGpu(false);
      return;
    }
    if (activeTab === "stability") {
      loadStability();
      return;
    }
    if (activeTab === "specs") {
      loadSpecs(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, isVisible]);

  const handleSwitchPowerPlan = async (guid: string) => {
    setSwitchingPlan(guid);
    try {
      const msg = await api.setPowerPlan(guid);
      onToast("success", msg);
      await loadPowerPlans();
      await loadBattery(false, false);
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setSwitchingPlan(null);
    }
  };

  const handleScanWakeLocks = async () => {
    if (loadingWakeLocks) return;
    setLoadingWakeLocks(true);
    try {
      const rep = await api.getWakeLocks();
      setWakeLocks(rep);
      onToast(rep.requiresAdmin ? "info" : rep.activeCount > 0 ? "info" : "success", rep.message);
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setLoadingWakeLocks(false);
    }
  };

  const handleGenerateBatteryReport = async () => {
    if (generatingBatReport) return;
    setGeneratingBatReport(true);
    try {
      const res = await api.runQuickAction("battery_report");
      onToast(res.ok ? "success" : "error", res.message);
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setGeneratingBatReport(false);
    }
  };

  const handleTrimRamClick = async () => {
    if (trimmingRam) return;
    setTrimmingRam(true);
    try {
      await onTrimRam();
      await loadRam(false, false);
    } finally {
      setTrimmingRam(false);
    }
  };

  const handleOpenMdsched = async () => {
    if (openingMdsched) return;
    setOpeningMdsched(true);
    try {
      const res = await api.runQuickAction("open_memory_diagnostic");
      onToast(res.ok ? "success" : "error", res.message);
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setOpeningMdsched(false);
    }
  };

  const handleOpenDisplaySettings = async () => {
    try {
      const res = await api.runQuickAction("open_display_settings");
      onToast(res.ok ? "success" : "error", res.message);
    } catch (e) {
      onToast("error", String(e));
    }
  };

  const handleCopySpecs = async () => {
    if (!hw) return;
    const cpuDetailParts: string[] = [];
    if (hw.cpuCores && hw.cpuThreads) cpuDetailParts.push(`${hw.cpuCores}C/${hw.cpuThreads}T`);
    if (hw.cpuBaseMhz) cpuDetailParts.push(`${(hw.cpuBaseMhz / 1000).toFixed(2)} GHz`);
    if (hw.cpuL3Kb) cpuDetailParts.push(`L3 ${(hw.cpuL3Kb / 1024).toFixed(0)} MB`);
    const lines = [
      `${hw.computerName} (${`${hw.manufacturer} ${hw.model}`.trim()})`,
      `CPU: ${hw.cpu}${cpuDetailParts.length > 0 ? ` (${cpuDetailParts.join(" · ")})` : ""}`,
      `GPU: ${hw.gpu.join(" / ") || "-"}`,
      `RAM: ${hw.ramSummary}${hw.ramMaxCapacityGb ? ` (Max ${hw.ramMaxCapacityGb} GB)` : ""}`,
      `Motherboard: ${hw.motherboard}`,
      `BIOS: ${hw.bios}${hw.biosReleaseDate ? ` (${hw.biosReleaseDate})` : ""}`,
      `Serial: ${hw.serialNumber ? maskSensitive(hw.serialNumber) : "-"}`,
      `OS: ${hw.osName}${hw.osDisplayVersion ? ` ${hw.osDisplayVersion}` : ""} — ${hw.osBuild}`,
      `IPv4: ${hw.ipv4Addresses.length > 0 ? maskSensitive(hw.ipv4Addresses.join(", ")) : "-"}`,
      `MAC: ${hw.macAddresses && hw.macAddresses.length > 0 ? maskSensitive(hw.macAddresses.join(", ")) : "-"}`,
    ];
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      onToast(
        "success",
        en
          ? privacyMask
            ? "Specs copied (sensitive fields masked)."
            : "Hardware specs copied to clipboard."
          : privacyMask
          ? "Spesifikasi disalin (data sensitif disensor)."
          : "Ringkasan spesifikasi disalin ke clipboard."
      );
    } catch (e) {
      onToast("error", String(e));
    }
  };

  const handleExportReport = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const p = await api.exportHealthReport();
      onToast("success", en ? `HTML Health Report saved: ${p}` : `Laporan HTML disimpan: ${p}`);
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setExporting(false);
    }
  };

  const renderWattSparkline = () => {
    if (wattHistory.length === 0) {
      return (
        <div className="h-[120px] flex items-center justify-center ind-mono text-[11px] text-[var(--ind-muted)]">
          {en
            ? "Reading live wattage from Windows Battery API..."
            : "Membaca data daya watt dari Windows Battery API..."}
        </div>
      );
    }
    const series = wattHistory.length === 1 ? [wattHistory[0], wattHistory[0]] : wattHistory;
    const width = 620;
    const height = 120;
    const padX = 12;
    const padY = 18;
    const isAllZero = series.every((v) => v <= 0.01);
    const maxV = isAllZero ? 10 : Math.max(12, ...series) * 1.18;
    const pts = series.map((v, i) => {
      const x = padX + (i / Math.max(1, series.length - 1)) * (width - padX * 2);
      const y = height - padY - (v / maxV) * (height - padY * 2);
      return { x, y };
    });
    const lineD = pts
      .map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
      .join(" ");
    const areaD = `${lineD} L${pts[pts.length - 1].x.toFixed(1)},${(height - padY).toFixed(1)} L${pts[0].x.toFixed(1)},${(height - padY).toFixed(1)} Z`;
    const isCharging = battery?.drainLevel === "charging" || snapshot?.battery?.isCharging;
    const stroke = isAllZero ? "var(--accent-hex)" : isCharging ? "var(--ind-ok)" : "var(--ind-warn)";
    const last = pts[pts.length - 1];

    return (
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-[120px] block overflow-visible">
        {/* Oscilloscope millimeter grid */}
        {[0.25, 0.5, 0.75].map((r) => (
          <line
            key={`h-${r}`}
            x1={padX}
            y1={(height * r).toFixed(1)}
            x2={width - padX}
            y2={(height * r).toFixed(1)}
            stroke="var(--ind-line)"
            strokeWidth="1"
            opacity={0.55}
            vectorEffect="non-scaling-stroke"
          />
        ))}
        {Array.from({ length: 7 }).map((_, idx) => {
          const x = padX + ((idx + 1) / 8) * (width - padX * 2);
          return (
            <line
              key={`v-${idx}`}
              x1={x.toFixed(1)}
              y1={padY / 2}
              x2={x.toFixed(1)}
              y2={height - padY}
              stroke="var(--ind-line)"
              strokeWidth="1"
              opacity={0.5}
              vectorEffect="non-scaling-stroke"
            />
          );
        })}
        <line
          x1={padX}
          y1={height - padY}
          x2={width - padX}
          y2={height - padY}
          stroke="var(--ind-line-strong)"
          strokeWidth="1"
          vectorEffect="non-scaling-stroke"
        />
        {!isAllZero && <path d={areaD} fill={stroke} fillOpacity={0.12} />}
        <path
          d={lineD}
          fill="none"
          stroke={stroke}
          strokeWidth="2"
          strokeLinejoin="miter"
        />
        <rect x={last.x - 3} y={last.y - 3} width={6} height={6} fill={stroke} />
        <text x={padX} y="12" className="ind-mono" fill="var(--ind-muted)" fontSize="10">
          {maxV.toFixed(0)} W
        </text>
        <text
          x={width - padX}
          y={height - 3}
          textAnchor="end"
          className="ind-mono"
          fill="var(--ind-muted)"
          fontSize="10"
        >
          {en
            ? `${wattHistory.length} sample(s) · 3s`
            : `${wattHistory.length} sampel · 3 dtk`}
        </text>
      </svg>
    );
  };

  const tabs: {
    id: HardwareTab;
    label: string;
    icon: React.ComponentType<{ className?: string; style?: React.CSSProperties }>;
  }[] = [
    { id: "battery", label: "Battery", icon: BatteryCharging },
    { id: "ssd", label: "SSD / Disk", icon: HardDrive },
    { id: "ram", label: "RAM", icon: MemoryStick },
    { id: "thermal", label: "Thermal & GPU", icon: Flame },
    { id: "stability", label: en ? "Stability" : "Stabilitas", icon: ShieldCheck },
    { id: "specs", label: en ? "Specs" : "Spesifikasi", icon: Monitor },
  ];

  // ==================== UNIFIED HEALTH SCORE ====================
  const computeUnifiedHealth = () => {
    let score = 100;
    const pills: { label: string; tab: HardwareTab; tone: "emerald" | "amber" | "rose" | "slate" }[] = [];

    if (battery?.hasBattery && battery.healthPercent != null) {
      const hp = battery.healthPercent;
      if (hp < 60) score -= 22;
      else if (hp < 80) score -= 10;
      pills.push({
        label: `${en ? "Battery" : "Baterai"} ${hp.toFixed(0)}%`,
        tab: "battery",
        tone: hp >= 80 ? "emerald" : hp >= 60 ? "amber" : "rose",
      });
    }

    if (disksHealth.length > 0) {
      const worstHealth = disksHealth.reduce<number | null>((acc, d) => {
        const hp =
          d.healthPercent != null
            ? d.healthPercent
            : d.wearPercent != null
            ? Math.max(0, 100 - d.wearPercent)
            : null;
        if (hp == null) return acc;
        return acc == null ? hp : Math.min(acc, hp);
      }, null);
      const badDisk = disksHealth.some(
        (d) =>
          !d.healthStatus.toLowerCase().includes("health") ||
          (d.mediaErrors != null && d.mediaErrors > 0) ||
          (d.healthPercent != null && d.healthPercent < 80)
      );
      const highWear = disksHealth.some((d) => (d.wearPercent ?? 0) >= 80);
      if (worstHealth != null && worstHealth < 50) score -= 25;
      else if (badDisk) score -= 18;
      else if (highWear) score -= 10;
      pills.push({
        label:
          worstHealth != null
            ? `${en ? "Disk" : "Disk"} ${worstHealth}%`
            : badDisk
            ? en
              ? "Disk Alert"
              : "Disk Peringatan"
            : en
            ? "Disk Healthy"
            : "Disk Sehat",
        tab: "ssd",
        tone:
          (worstHealth != null && worstHealth < 50) || badDisk
            ? "rose"
            : (worstHealth != null && worstHealth < 80) || highWear
            ? "amber"
            : "emerald",
      });
    }

    const ramPct = snapshot?.memoryPercent ?? null;
    if (ramPct != null) {
      if (ramPct >= 92) score -= 10;
      pills.push({
        label: `RAM ${ramPct.toFixed(0)}%`,
        tab: "ram",
        tone: ramPct >= 92 ? "amber" : "emerald",
      });
    }

    const liveTemp = snapshot?.temperatures?.[0]?.celsius ?? null;
    if (liveTemp != null) {
      if (liveTemp >= 95) score -= 18;
      else if (liveTemp >= 85) score -= 8;
      pills.push({
        label: `Thermal ${formatTemp(liveTemp, tempUnit)}`,
        tab: "thermal",
        tone: liveTemp >= 90 ? "rose" : liveTemp >= 80 ? "amber" : "emerald",
      });
    }

    if (driverHealth) {
      if (driverHealth.errorCount > 0) {
        score -= Math.min(15, driverHealth.errorCount * 5);
      }
      pills.push({
        label:
          driverHealth.errorCount > 0
            ? `Driver: ${driverHealth.errorCount} Error`
            : en
            ? "Drivers OK"
            : "Driver OK",
        tab: "stability",
        tone: driverHealth.errorCount > 0 ? "amber" : "emerald",
      });
    }

    const finalScore = Math.max(0, Math.min(100, Math.round(score)));
    const verdict =
      finalScore >= 85
        ? en
          ? "Excellent"
          : "Sangat Baik"
        : finalScore >= 65
        ? en
          ? "Good"
          : "Baik"
        : en
        ? "Needs Attention"
        : "Perlu Perhatian";
    return { finalScore, verdict, pills };
  };

  // ==================== HEADER + TAB STRIP ====================
  const renderTabBar = () => {
    const unified = computeUnifiedHealth();
    const scoreTone: "ok" | "warn" | "bad" =
      unified.finalScore >= 85 ? "ok" : unified.finalScore >= 65 ? "warn" : "bad";
    const scoreColorVar = toneToVar(scoreTone);
    return (
      <div className="space-y-3">
        <div>
          <div className="ind-mono text-[10px] font-bold tracking-[0.12em] uppercase text-[var(--ind-muted)]">
            MYDEVICE / HARDWARE HEALTH
          </div>
          <h1 className="text-[20px] font-bold text-[var(--ind-ink)] tracking-tight mt-0.5">
            Hardware Health
          </h1>
          <p className="text-[12px] text-[var(--ind-muted)] mt-0.5">
            {en
              ? "Comprehensive diagnostics for battery, storage, memory, thermals, GPU/display, stability, and specs."
              : "Diagnostik lengkap baterai, SSD/HDD, RAM, suhu & GPU/layar, stabilitas sistem, dan spesifikasi."}
          </p>
        </div>

        {/* Unified Hardware Health Score Strip */}
        <div
          className="ind-mod p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 border-l-[3px]"
          style={{ borderLeftColor: scoreColorVar }}
        >
          <div className="flex items-center gap-3.5 min-w-[240px] flex-1">
            <div className="bg-[var(--ind-rail)] border border-[var(--ind-line)] rounded-[6px] px-3 py-2 text-center min-w-[78px] shrink-0">
              <div
                className="ind-mono text-[22px] font-bold leading-none"
                style={{ color: scoreColorVar }}
              >
                {unified.finalScore}
              </div>
              <div className="ind-mono text-[9.5px] font-semibold text-[var(--ind-muted)] mt-1">
                / 100
              </div>
            </div>
            <div className="flex-1 min-w-0 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="ind-head">
                  {en ? "Device Health Score" : "Skor Kesehatan Perangkat"}
                </span>
                <span className="ind-led-badge">
                  <LedDot color={scoreColorVar} />
                  {unified.verdict.toUpperCase()}
                </span>
              </div>
              <div className="max-w-[260px]">
                <SegmentedBar
                  percent={unified.finalScore}
                  segments={20}
                  height={8}
                  tone={scoreTone}
                  capAccent={false}
                />
              </div>
              <p className="text-[11px] text-[var(--ind-muted)]">
                {driverHealth && driverHealth.errorCount > 0
                  ? en
                    ? `${driverHealth.errorCount} device driver error(s) found in Device Manager.`
                    : `Ditemukan ${driverHealth.errorCount} error driver perangkat di Device Manager.`
                  : en
                  ? "Click any status badge to jump straight to its diagnostic panel."
                  : "Klik lencana status di samping untuk langsung membuka panel diagnostiknya."}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {unified.pills.map((pill) => (
              <button
                key={pill.label}
                type="button"
                onClick={() => setActiveTab(pill.tab)}
                className="ind-led-badge cursor-pointer hover:border-[var(--accent-hex)] hover:text-[var(--ind-ink)] transition"
              >
                <LedDot color={toneToVar(pill.tone)} />
                {pill.label.toUpperCase()}
              </button>
            ))}
          </div>
        </div>

        {/* Underline Industrial Tab Strip */}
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
                <Icon
                  className="w-3.5 h-3.5 shrink-0"
                  style={active ? { color: "var(--accent-hex)" } : undefined}
                />
                <span>{tab.label}</span>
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
    );
  };

  // ==================== 1. BATTERY ====================
  const renderBatteryTab = () => {
    const drainWatts = battery?.powerWatts;
    const isAcBypass = Boolean(
      battery?.hasBattery && battery.drainLevel === "ac" && drainWatts != null && drainWatts <= 0.01
    );
    const isCharging =
      !isAcBypass &&
      (battery?.drainLevel === "charging" ||
        (battery == null && snapshot?.battery?.isCharging === true));
    const wearPct =
      battery?.healthPercent != null ? Math.max(0, 100 - battery.healthPercent) : null;
    const estMins = (() => {
      if (battery?.estimatedRuntimeMins != null && battery.estimatedRuntimeMins > 0) {
        return battery.estimatedRuntimeMins;
      }
      if (snapshot?.battery?.estimatedMinutes != null && snapshot.battery.estimatedMinutes > 0) {
        return snapshot.battery.estimatedMinutes;
      }
      if (
        battery?.remainingCapacityMwh &&
        battery?.dischargeRateMw &&
        battery.dischargeRateMw > 500
      ) {
        return Math.round((battery.remainingCapacityMwh / battery.dischargeRateMw) * 60);
      }
      return null;
    })();
    const lossMwh =
      battery?.capacityLossMwh ??
      (battery?.designCapacityMwh != null && battery?.fullChargeCapacityMwh != null
        ? Math.max(0, battery.designCapacityMwh - battery.fullChargeCapacityMwh)
        : null);
    const formatEst = (m: number) => {
      const h = Math.floor(m / 60);
      const rem = m % 60;
      return en ? `${h}h ${rem}m` : `${h}j ${rem}m`;
    };
    const healthTone: IndTone =
      battery?.healthPercent == null
        ? "neutral"
        : battery.healthPercent >= 80
        ? "ok"
        : battery.healthPercent >= 60
        ? "warn"
        : "bad";
    const healthColorVar =
      battery?.healthPercent == null ? "var(--ind-ink)" : toneToVar(healthTone);
    const modeLedColor = isAcBypass
      ? "var(--accent-hex)"
      : isCharging
      ? "var(--ind-ok)"
      : "var(--ind-warn)";
    const chargeBarPct =
      battery?.designCapacityMwh && battery.remainingCapacityMwh
        ? Math.min(100, Math.round((battery.remainingCapacityMwh / battery.designCapacityMwh) * 100))
        : battery?.chargePercent ?? 0;
    const levelVal = battery ? battery.chargePercent : snapshot?.battery?.percent ?? 0;

    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {battery?.hasBattery && (
              <span className="ind-led-badge">
                <LedDot color={modeLedColor} />
                {isAcBypass
                  ? "AC BYPASS / CONSERVATION"
                  : isCharging
                  ? en
                    ? "CHARGING (AC)"
                    : "MENGISI DAYA (AC)"
                  : en
                  ? "ON BATTERY"
                  : "MODE BATERAI"}
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => loadBattery(true, true)}
              disabled={loadingBattery}
              className="ind-act-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] ind-mono text-[11px] font-semibold cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingBattery ? "animate-spin" : ""}`} />
              Refresh
            </button>
            <button
              onClick={handleGenerateBatteryReport}
              disabled={generatingBatReport}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] ind-mono text-[11px] font-semibold text-white hover:brightness-110 transition cursor-pointer disabled:opacity-50"
              style={{ backgroundColor: "var(--accent-hex)" }}
            >
              {generatingBatReport ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FileBarChart className="w-3.5 h-3.5" />
              )}
              Battery Report HTML
            </button>
          </div>
        </div>

        {battery && !battery.hasBattery ? (
          <div
            className="ind-mod p-4 border-l-[3px] text-[12px] text-[var(--ind-ink-2)]"
            style={{ borderLeftColor: "var(--ind-muted)" }}
          >
            {en
              ? "No internal battery detected (running on AC desktop power). Power Plan and Wake-Lock Detective remain available below."
              : "Perangkat ini tidak memiliki baterai internal (daya AC / Desktop). Pengatur Power Plan dan Wake-Lock Detective tetap bisa dipakai di bawah."}
          </div>
        ) : (
          <>
            {battery?.healthPercent != null && (
              <div
                className="ind-mod p-3.5 border-l-[3px] flex flex-wrap items-center justify-between gap-3 text-[12px]"
                style={{ borderLeftColor: healthColorVar }}
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  {battery.healthPercent >= 80 ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" style={{ color: healthColorVar }} />
                  ) : (
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" style={{ color: healthColorVar }} />
                  )}
                  <div className="min-w-0">
                    <p className="font-semibold text-[var(--ind-ink)]">
                      {battery.healthPercent >= 80
                        ? en
                          ? `Battery Health Good (${battery.healthPercent.toFixed(1)}%) — Normal wear for daily use`
                          : `Kesehatan Baterai Baik (${battery.healthPercent.toFixed(1)}%) — Penurunan normal sesuai pemakaian`
                        : battery.healthPercent >= 60
                        ? en
                          ? `Battery Degrading (${battery.healthPercent.toFixed(1)}%) — Still usable, runtime reduced`
                          : `Kapasitas Baterai Mulai Turun (${battery.healthPercent.toFixed(1)}%) — Masih bisa dipakai, durasi berkurang`
                        : en
                        ? `Battery Health Low (${battery.healthPercent.toFixed(1)}%) — Consider battery replacement`
                        : `Kesehatan Baterai Rendah (${battery.healthPercent.toFixed(1)}%) — Pertimbangkan penggantian baterai`}
                    </p>
                    <p className="text-[11px] text-[var(--ind-muted)] mt-0.5">
                      {lossMwh != null && wearPct != null
                        ? en
                          ? `Capacity lost: ${lossMwh.toLocaleString()} mWh (${wearPct.toFixed(1)}%) compared to factory design capacity.`
                          : `Kapasitas maksimal turun ${lossMwh.toLocaleString()} mWh (${wearPct.toFixed(1)}%) dibanding kondisi baru pabrik.`
                        : en
                        ? "Use AC Bypass / Conservation mode when plugged in for long sessions."
                        : "Gunakan mode Hemat / AC Bypass saat laptop lama terhubung ke charger."}
                    </p>
                  </div>
                </div>
                <span className="ind-led-badge shrink-0">
                  <LedDot color="var(--accent-hex)" />
                  {(battery.dataSource || "WIN32 POWER").toUpperCase()}
                </span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="ind-mod p-4 space-y-2">
                <p className="ind-head">{en ? "Battery Level" : "Level Baterai"}</p>
                <p className="ind-mono text-[24px] font-bold tracking-tight text-[var(--ind-ink)] leading-none">
                  {battery
                    ? `${battery.chargePercent}%`
                    : snapshot?.battery
                    ? `${snapshot.battery.percent}%`
                    : "-"}
                </p>
                <SegmentedBar
                  percent={levelVal}
                  segments={10}
                  height={6}
                  tone={levelVal <= 20 ? "bad" : levelVal <= 40 ? "warn" : "neutral"}
                  capAccent
                />
                <p className="ind-mono text-[11px] text-[var(--ind-muted)]">
                  {estMins != null
                    ? en
                      ? `${isCharging ? "Full in" : "Est. left"} ~${formatEst(estMins)}`
                      : `${isCharging ? "Penuh" : "Sisa"} ±${formatEst(estMins)}`
                    : battery?.status || "-"}
                </p>
              </div>
              <div className="ind-mod p-4 space-y-1.5">
                <p className="ind-head">{en ? "Battery Health" : "Kesehatan Baterai"}</p>
                <p
                  className="ind-mono text-[24px] font-bold tracking-tight leading-none"
                  style={{ color: healthColorVar }}
                >
                  {battery?.healthPercent != null ? `${battery.healthPercent.toFixed(1)}%` : "N/A"}
                </p>
                <p className="ind-mono text-[11px] text-[var(--ind-muted)] pt-1">
                  {wearPct != null
                    ? lossMwh != null
                      ? en
                        ? `Lost ${lossMwh.toLocaleString()} mWh (${wearPct.toFixed(1)}%)`
                        : `Hilang ${lossMwh.toLocaleString()} mWh (${wearPct.toFixed(1)}%)`
                      : `${en ? "Wear" : "Aus"} ${wearPct.toFixed(1)}%`
                    : en
                    ? "Run as Admin for full capacity"
                    : "Buka Admin untuk info kapasitas"}
                </p>
              </div>
              <div className="ind-mod p-4 space-y-1.5">
                <p className="ind-head">{en ? "Live Power Draw" : "Daya Saat Ini (Live)"}</p>
                <p
                  className="ind-mono text-[24px] font-bold tracking-tight leading-none"
                  style={{ color: drainWatts != null ? modeLedColor : "var(--ind-ink)" }}
                >
                  {drainWatts != null
                    ? `${isAcBypass ? "" : isCharging && drainWatts > 0 ? "+" : !isCharging && drainWatts > 0 ? "-" : ""}${Math.abs(drainWatts).toFixed(1)} W`
                    : "-"}
                </p>
                <p className="ind-mono text-[11px] text-[var(--ind-muted)] pt-1">
                  {en ? "Voltage" : "Voltase"}:{" "}
                  {battery?.voltageMv != null
                    ? `${(battery.voltageMv / 1000).toFixed(2)} V (${battery.voltageMv} mV)`
                    : "-"}
                </p>
              </div>
              <div className="ind-mod p-4 space-y-1.5">
                <p className="ind-head">Cycle Count</p>
                <p className="ind-mono text-[24px] font-bold tracking-tight text-[var(--ind-ink)] leading-none">
                  {battery?.cycleCount != null ? battery.cycleCount : "-"}
                </p>
                <p className="ind-mono text-[11px] text-[var(--ind-muted)] pt-1">
                  {en ? "Recorded charge cycles" : "Siklus pengisian tercatat"}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <div className="lg:col-span-2 ind-mod p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h2 className="ind-head text-[var(--ind-ink)]">
                      {en ? "Live Power Draw / Charge Rate" : "Grafik Daya Watt (Live)"}
                    </h2>
                    <p className="text-[11px] text-[var(--ind-muted)] mt-0.5">
                      {en
                        ? "Static capacity cached so 3s live polling stays lightweight."
                        : "Kapasitas statis di-cache agar polling 3 detik tetap super ringan."}
                    </p>
                  </div>
                  {drainWatts != null && (
                    <span className="ind-led-badge">
                      <LedDot color={modeLedColor} />
                      {Math.abs(drainWatts).toFixed(1)} W
                    </span>
                  )}
                </div>
                <div className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-2.5">
                  {renderWattSparkline()}
                </div>
                {isAcBypass && (
                  <div
                    className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] border-l-[3px] p-3 flex items-start gap-2 text-[12px] text-[var(--ind-ink-2)]"
                    style={{ borderLeftColor: "var(--accent-hex)" }}
                  >
                    <Info
                      className="w-4 h-4 shrink-0 mt-0.5"
                      style={{ color: "var(--accent-hex)" }}
                    />
                    <span>
                      {en
                        ? "AC Bypass / Conservation Mode is active (0.0 W flowing into or out of the battery). The chart will move automatically when charging or unplugged."
                        : "Mode AC Bypass / Conservation aktif — daya baterai 0.0 W (tidak sedang mengisi atau terkuras). Grafik akan otomatis bergerak saat mengisi daya atau charger dicabut."}
                    </span>
                  </div>
                )}
              </div>

              <div className="ind-mod p-4 space-y-3.5">
                <h2 className="ind-head text-[var(--ind-ink)]">
                  {en ? "Cell Capacity Breakdown" : "Detail Kapasitas Sel"}
                </h2>
                <div className="space-y-3 text-[12px]">
                  <div className="space-y-1.5">
                    <div className="flex justify-between gap-2">
                      <span className="text-[var(--ind-muted)]">Design Capacity</span>
                      <span className="ind-mono font-semibold text-[var(--ind-ink)]">
                        {battery?.designCapacityMwh != null
                          ? `${battery.designCapacityMwh.toLocaleString()} mWh`
                          : "-"}
                      </span>
                    </div>
                    <SegmentedBar
                      percent={battery?.designCapacityMwh ? 100 : 0}
                      segments={16}
                      height={8}
                      tone="neutral"
                      capAccent={false}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex justify-between gap-2">
                      <span className="text-[var(--ind-muted)]">Full Charge Capacity</span>
                      <span className="ind-mono font-semibold text-[var(--ind-ink)]">
                        {battery?.fullChargeCapacityMwh != null
                          ? `${battery.fullChargeCapacityMwh.toLocaleString()} mWh`
                          : "-"}
                      </span>
                    </div>
                    <SegmentedBar
                      percent={Math.min(100, battery?.healthPercent ?? 0)}
                      segments={16}
                      height={8}
                      tone={toneToBar(healthTone)}
                      capAccent={false}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex justify-between gap-2">
                      <span className="text-[var(--ind-muted)]">
                        {en ? "Remaining Charge" : "Sisa Kapasitas"}
                      </span>
                      <span className="ind-mono font-semibold text-[var(--ind-ink)]">
                        {battery?.remainingCapacityMwh != null
                          ? `${battery.remainingCapacityMwh.toLocaleString()} mWh`
                          : "-"}
                      </span>
                    </div>
                    <SegmentedBar
                      percent={chargeBarPct}
                      segments={16}
                      height={8}
                      tone="neutral"
                      capAccent
                    />
                  </div>
                </div>
                <div className="pt-3 border-t border-[var(--ind-line)] space-y-1.5 text-[11px]">
                  <div className="flex justify-between gap-2">
                    <span className="text-[var(--ind-muted)]">
                      {en ? "Battery / Vendor" : "Nama / Pabrikan"}
                    </span>
                    <span className="ind-mono font-semibold text-[var(--ind-ink)] truncate">
                      {battery?.manufacturer
                        ? `${battery.manufacturer}${battery.name ? ` · ${battery.name}` : ""}`
                        : battery?.name || "-"}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-[var(--ind-muted)]">
                      {en ? "Chemistry" : "Kimia Sel"}
                    </span>
                    <span className="ind-mono font-semibold text-[var(--ind-ink)]">
                      {battery?.chemistry || "-"}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-[var(--ind-muted)]">
                      {en ? "Design / Live Voltage" : "Tegangan Desain / Live"}
                    </span>
                    <span className="ind-mono font-semibold text-[var(--ind-ink)]">
                      {battery?.designVoltageMv
                        ? `${(battery.designVoltageMv / 1000).toFixed(2)} V`
                        : "-"}{" "}
                      /{" "}
                      {battery?.voltageMv
                        ? `${(battery.voltageMv / 1000).toFixed(2)} V`
                        : "-"}
                    </span>
                  </div>
                  {battery?.serialNumber && (
                    <div className="flex justify-between gap-2">
                      <span className="text-[var(--ind-muted)]">Serial Number</span>
                      <span className="ind-mono font-semibold text-[var(--ind-ink)] truncate">
                        {maskSensitive(battery.serialNumber)}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="ind-mod p-4 space-y-3">
            <div className="flex items-center gap-2">
              <Power className="w-3.5 h-3.5" style={{ color: "var(--accent-hex)" }} />
              <h2 className="ind-head text-[var(--ind-ink)]">
                {en ? "Windows Power Plan" : "Power Plan Windows"}
              </h2>
            </div>
            <div className="space-y-2">
              {powerPlans.length === 0 ? (
                <p className="ind-mono text-[11px] text-[var(--ind-muted)]">
                  {en ? "Loading power plans..." : "Memuat Power Plan..."}
                </p>
              ) : (
                powerPlans.map((plan) => (
                  <button
                    key={plan.guid}
                    onClick={() => handleSwitchPowerPlan(plan.guid)}
                    disabled={switchingPlan === plan.guid}
                    className={`w-full text-left px-3.5 py-2.5 rounded-[6px] border text-[12px] flex items-center justify-between gap-2 transition cursor-pointer ${
                      plan.isActive
                        ? "bg-[var(--ind-mod-2)] border-[var(--ind-line-strong)] border-l-[3px] text-[var(--ind-ink)] font-semibold"
                        : "bg-[var(--ind-rail)] border-[var(--ind-line)] text-[var(--ind-ink-2)] hover:border-[var(--ind-line-strong)] hover:text-[var(--ind-ink)]"
                    }`}
                    style={plan.isActive ? { borderLeftColor: "var(--accent-hex)" } : undefined}
                  >
                    <span className="truncate">{plan.name}</span>
                    {plan.isActive && (
                      <span className="ind-led-badge shrink-0">
                        <LedDot color="var(--accent-hex)" />
                        {en ? "ACTIVE" : "AKTIF"}
                      </span>
                    )}
                  </button>
                ))
              )}
            </div>
          </div>

          <div className="ind-mod p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Moon className="w-3.5 h-3.5" style={{ color: "var(--ind-warn)" }} />
                <h2 className="ind-head text-[var(--ind-ink)]">
                  Insomnia / Wake-Lock Detective
                </h2>
              </div>
              <button
                onClick={handleScanWakeLocks}
                disabled={loadingWakeLocks}
                className="ind-act-btn inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[6px] ind-mono text-[11px] font-semibold cursor-pointer disabled:opacity-50"
              >
                {loadingWakeLocks ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                {wakeLocks ? (en ? "Rescan" : "Scan Ulang") : en ? "Scan" : "Pindai"}
              </button>
            </div>
            <p className="text-[12px] text-[var(--ind-muted)]">
              {en
                ? "Checks powercfg /requests to find apps or drivers preventing your PC from sleeping."
                : "Mengecek powercfg /requests untuk menemukan aplikasi atau driver yang bikin laptop gagal tidur."}
            </p>
            {wakeLocks ? (
              wakeLocks.requiresAdmin ? (
                <div
                  className="rounded-[6px] p-3 bg-[var(--ind-rail)] border border-[var(--ind-line)] border-l-[3px] text-[12px] text-[var(--ind-ink-2)]"
                  style={{ borderLeftColor: "var(--ind-warn)" }}
                >
                  {wakeLocks.message}
                </div>
              ) : wakeLocks.entries.length === 0 ? (
                <div
                  className="rounded-[6px] p-3 bg-[var(--ind-rail)] border border-[var(--ind-line)] border-l-[3px] text-[12px] text-[var(--ind-ink-2)] flex items-center gap-2"
                  style={{ borderLeftColor: "var(--ind-ok)" }}
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0" style={{ color: "var(--ind-ok)" }} />
                  <span>{wakeLocks.message}</span>
                </div>
              ) : (
                <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                  {wakeLocks.entries.map((entry, idx) => (
                    <div
                      key={`${entry.category}-${entry.name}-${idx}`}
                      className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] border-l-[3px] p-3 flex items-start justify-between gap-2 text-[12px]"
                      style={{ borderLeftColor: "var(--ind-warn)" }}
                    >
                      <div className="min-w-0">
                        <p className="ind-mono font-semibold text-[var(--ind-ink)] truncate">
                          {entry.name}
                        </p>
                        <p className="text-[11px] text-[var(--ind-muted)] mt-0.5">
                          {entry.reason || entry.path}
                        </p>
                      </div>
                      <span className="ind-led-badge shrink-0">
                        <LedDot color="var(--ind-warn)" />
                        {entry.category.toUpperCase()}
                      </span>
                    </div>
                  ))}
                </div>
              )
            ) : (
              <div className="rounded-[6px] p-3 bg-[var(--ind-rail)] border border-[var(--ind-line)] text-[12px] text-[var(--ind-muted)]">
                {en
                  ? "Click Scan to inspect active display and system wake-locks."
                  : "Klik Pindai untuk mengecek aplikasi yang sedang menahan layar/sleep."}
              </div>
            )}
          </div>
        </div>

        {/* Battery Wear History */}
        {battery?.hasBattery && battery.wearHistory && battery.wearHistory.length > 0 && (() => {
          const hist = battery.wearHistory;
          const first = hist[0];
          const last = hist[hist.length - 1];
          const delta = Number((last.healthPercent - first.healthPercent).toFixed(1));
          const w = 520;
          const h = 72;
          const minHp = Math.max(0, Math.min(...hist.map((p) => p.healthPercent)) - 5);
          const maxHp = Math.min(100, Math.max(...hist.map((p) => p.healthPercent)) + 2);
          const span = Math.max(5, maxHp - minHp);
          const pts = (hist.length === 1 ? [hist[0], hist[0]] : hist).map((p, i, arr) => {
            const x = 10 + (i / Math.max(1, arr.length - 1)) * (w - 20);
            const y = h - 10 - ((p.healthPercent - minHp) / span) * (h - 20);
            return `${x.toFixed(1)},${y.toFixed(1)}`;
          });
          return (
            <div className="ind-mod p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="ind-head text-[var(--ind-ink)]">
                    {en ? "Battery Wear History (Local)" : "Riwayat Kesehatan Baterai (Lokal)"}
                  </h3>
                  <p className="ind-mono text-[11px] text-[var(--ind-muted)] mt-0.5">
                    {hist.length === 1
                      ? en
                        ? `Baseline recorded on ${first.date} (${first.healthPercent.toFixed(1)}%).`
                        : `Data awal tercatat pada ${first.date} (${first.healthPercent.toFixed(1)}%).`
                      : `${first.date} → ${last.date} · ${hist.length} ${en ? "day(s)" : "hari"}`}
                  </p>
                </div>
                <span className="ind-led-badge">
                  <LedDot color="var(--ind-ok)" />
                  {last.healthPercent.toFixed(1)}%
                  {hist.length > 1 ? ` (${delta >= 0 ? "+" : ""}${delta}%)` : ""}
                </span>
              </div>
              <div className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-2">
                <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-16 block">
                  {[0.25, 0.5, 0.75].map((r) => (
                    <line
                      key={r}
                      x1={8}
                      y1={(h * r).toFixed(1)}
                      x2={w - 8}
                      y2={(h * r).toFixed(1)}
                      stroke="var(--ind-line)"
                      strokeWidth="1"
                      opacity={0.55}
                      vectorEffect="non-scaling-stroke"
                    />
                  ))}
                  <polyline
                    fill="none"
                    stroke="var(--ind-ok)"
                    strokeWidth="2"
                    strokeLinejoin="miter"
                    points={pts.join(" ")}
                  />
                </svg>
              </div>
            </div>
          );
        })()}
      </div>
    );
  };

  // ==================== 2. SSD / DISK ====================
  const renderSsdTab = () => (
    <div className="space-y-4">
      <div className="flex justify-end">
        <button
          onClick={loadDisks}
          disabled={loadingDisks}
          className="ind-act-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] ind-mono text-[11px] font-semibold cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loadingDisks ? "animate-spin" : ""}`} />
          Refresh S.M.A.R.T.
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="ind-mod p-4 flex items-center justify-between gap-3">
          <div>
            <p className="ind-head">{en ? "Live Disk Read" : "Kecepatan Baca (Live)"}</p>
            <p
              className="ind-mono text-[22px] font-bold tracking-tight mt-1"
              style={{ color: "var(--accent-hex)" }}
            >
              {formatSpeed(snapshot?.diskReadBytesPerSec ?? 0)}
            </p>
          </div>
          <div className="bg-[var(--ind-rail)] border border-[var(--ind-line)] rounded-[6px] p-2">
            <Activity className="w-4 h-4" style={{ color: "var(--accent-hex)" }} />
          </div>
        </div>
        <div className="ind-mod p-4 flex items-center justify-between gap-3">
          <div>
            <p className="ind-head">{en ? "Live Disk Write" : "Kecepatan Tulis (Live)"}</p>
            <p
              className="ind-mono text-[22px] font-bold tracking-tight mt-1"
              style={{ color: "var(--ind-ok)" }}
            >
              {formatSpeed(snapshot?.diskWriteBytesPerSec ?? 0)}
            </p>
          </div>
          <div className="bg-[var(--ind-rail)] border border-[var(--ind-line)] rounded-[6px] p-2">
            <Activity className="w-4 h-4" style={{ color: "var(--ind-ok)" }} />
          </div>
        </div>
      </div>

      {loadingDisks && disksHealth.length === 0 ? (
        <div className="ind-mod p-8 flex items-center justify-center gap-2 ind-mono text-[11px] text-[var(--ind-muted)]">
          <Loader2 className="w-4 h-4 animate-spin" />
          {en ? "Reading S.M.A.R.T. sensors..." : "Membaca sensor S.M.A.R.T..."}
        </div>
      ) : disksHealth.length === 0 ? (
        <div className="ind-mod p-5 text-[12px] text-[var(--ind-muted)]">
          {en
            ? "No S.M.A.R.T. physical disks reported. Try running MyDevice as Administrator."
            : "Data S.M.A.R.T. tidak ditemukan. Coba jalankan MyDevice sebagai Admin."}
        </div>
      ) : (
        <div className="space-y-4">
          {disksHealth.map((d, idx) => {
            const temp = d.temperatureC;
            const tempPct = temp != null ? Math.min(100, Math.round((temp / 85) * 100)) : 0;
            const tempTone: "ok" | "warn" | "bad" | "neutral" =
              temp == null ? "neutral" : temp >= 65 ? "bad" : temp >= 52 ? "warn" : "ok";
            const tempColorVar = temp == null ? "var(--ind-ink)" : toneToVar(tempTone);
            const healthPct =
              d.healthPercent != null
                ? d.healthPercent
                : d.wearPercent != null
                ? Math.max(0, 100 - d.wearPercent)
                : null;
            const statusLower = d.healthStatus.toLowerCase();
            const isCritical =
              statusLower.includes("crit") ||
              statusLower.includes("unhealth") ||
              (healthPct != null && healthPct < 50) ||
              (d.criticalWarning != null && d.criticalWarning > 0);
            const isWarn =
              !isCritical &&
              (!statusLower.includes("health") ||
                (healthPct != null && healthPct < 80) ||
                (d.reallocatedSectors ?? 0) > 0 ||
                (d.pendingSectors ?? 0) > 0 ||
                (d.uncorrectableSectors ?? 0) > 0 ||
                (d.mediaErrors ?? 0) > 0);
            const verdictTone: "ok" | "warn" | "bad" = isCritical
              ? "bad"
              : isWarn
              ? "warn"
              : "ok";
            const verdictColor = toneToVar(verdictTone);
            const badSectors =
              (d.reallocatedSectors ?? 0) +
              (d.pendingSectors ?? 0) +
              (d.uncorrectableSectors ?? 0);
            const sourceLabel = d.dataSource || "Windows WMI";
            const attrs = d.smartAttributes ?? [];
            const defaultExpanded = idx === 0 || isWarn || isCritical;
            const isExpanded =
              expandedSmartDisks[idx] !== undefined
                ? expandedSmartDisks[idx]
                : defaultExpanded;

            return (
              <div
                key={`${d.friendlyName}-${idx}`}
                className="ind-mod p-4 space-y-3.5"
                style={{
                  borderLeftWidth: isWarn || isCritical ? "3.5px" : undefined,
                  borderLeftColor: isWarn || isCritical ? verdictColor : undefined,
                }}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="bg-[var(--ind-rail)] border border-[var(--ind-line-strong)] px-2 py-0.5 rounded-[4px] ind-mono text-[10px] font-bold text-[var(--ind-ink-2)]">
                        DISK {idx}
                      </span>
                      <h2 className="text-[15px] font-bold text-[var(--ind-ink)]">
                        {d.friendlyName}
                      </h2>
                      <span
                        className="px-2 py-0.5 rounded-[4px] border ind-mono text-[9.5px] font-bold tracking-[0.04em]"
                        style={{
                          backgroundColor:
                            sourceLabel === "Windows WMI"
                              ? "var(--ind-rail)"
                              : "var(--accent-soft)",
                          borderColor:
                            sourceLabel === "Windows WMI"
                              ? "var(--ind-line)"
                              : "var(--accent-border)",
                          color:
                            sourceLabel === "Windows WMI"
                              ? "var(--ind-muted)"
                              : "var(--accent-hex)",
                        }}
                      >
                        {sourceLabel.toUpperCase()}
                      </span>
                      {d.trimEnabled != null && (
                        <span className="ind-led-badge">
                          <LedDot color={d.trimEnabled ? "var(--ind-ok)" : "var(--ind-warn)"} />
                          TRIM: {d.trimEnabled ? (en ? "ACTIVE" : "AKTIF") : en ? "OFF" : "NONAKTIF"}
                        </span>
                      )}
                    </div>
                    <p className="ind-mono text-[11px] text-[var(--ind-muted)] mt-1">
                      {d.mediaType} · {d.busType} · {d.sizeGb.toFixed(1)} GB
                      {d.firmwareVersion ? ` · FW ${d.firmwareVersion}` : ""}
                      {d.serialNumber ? ` · SN: ${maskSensitive(d.serialNumber)}` : ""}
                    </p>
                  </div>
                  <span className="ind-led-badge shrink-0">
                    <LedDot color={verdictColor} />
                    {d.healthStatus.toUpperCase()}
                    {healthPct != null ? ` · ${healthPct}%` : ""}
                  </span>
                </div>

                {/* Friendly 1-sentence verdict banner */}
                <div
                  className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] border-l-[3px] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[12px]"
                  style={{ borderLeftColor: verdictColor }}
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-[var(--ind-ink)] flex items-center gap-2">
                      {isCritical || isWarn ? (
                        <AlertTriangle className="w-4 h-4 shrink-0" style={{ color: verdictColor }} />
                      ) : (
                        <CheckCircle2 className="w-4 h-4 shrink-0" style={{ color: verdictColor }} />
                      )}
                      {isCritical
                        ? en
                          ? "Critical Condition — Back up important files immediately!"
                          : "Kondisi Kritis — Segera backup data penting Anda!"
                        : isWarn
                        ? badSectors > 0
                          ? en
                            ? `Attention Needed — ${badSectors} bad/pending sector(s) detected`
                            : `Perlu Diperhatikan — Terdeteksi ${badSectors} sektor bermasalah`
                          : en
                          ? "Health Declining — Monitor drive regularly & keep backups"
                          : "Kesehatan Menurun — Pantau berkala & pastikan data ter-backup"
                        : sourceLabel === "Windows WMI"
                        ? en
                          ? "Windows reports Healthy (limited WMI data)"
                          : "Windows melaporkan Sehat (data WMI terbatas)"
                        : en
                        ? "Healthy Condition — Safe for normal daily use"
                        : "Kondisi Sangat Baik — Aman dipakai normal"}
                    </p>
                    <p className="text-[11px] text-[var(--ind-muted)] mt-0.5">
                      {sourceLabel === "Windows WMI"
                        ? en
                          ? "Run MyDevice as Administrator to read full raw NVMe/ATA S.M.A.R.T. attributes (like CrystalDiskInfo / HD Sentinel)."
                          : "Jalankan MyDevice sebagai Admin untuk membaca atribut S.M.A.R.T. mentah secara penuh (mendekati CrystalDiskInfo / HD Sentinel)."
                        : sourceLabel === "NVMe Native"
                        ? en
                          ? "Calculated from NVMe Log Page 0x02: Wear %, Available Spare vs Threshold, Media Errors, and Critical Warning."
                          : "Dihitung langsung dari NVMe Log Page 0x02: Wear %, Cadangan Spare vs Batas, Media Errors, dan Critical Warning."
                        : en
                        ? "Calculated from raw ATA S.M.A.R.T. attributes: Wear %, Reallocated, Pending, and Uncorrectable Sectors."
                        : "Dihitung dari atribut ATA S.M.A.R.T. mentah: Wear %, Reallocated, Pending, dan Uncorrectable Sectors."}
                    </p>
                  </div>
                </div>

                {/* 5 Clean Core KPIs */}
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
                  <div className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-3">
                    <p className="ind-head text-[9.5px]">{en ? "Health" : "Kesehatan"}</p>
                    <p
                      className="ind-mono text-[19px] font-bold mt-1 leading-none"
                      style={{ color: healthPct != null ? verdictColor : "var(--ind-ink)" }}
                    >
                      {healthPct != null ? `${healthPct}%` : "N/A"}
                    </p>
                    <p className="text-[10.5px] text-[var(--ind-muted)] mt-1">
                      {d.wearPercent != null
                        ? `${en ? "Wear" : "Terpakai"}: ${d.wearPercent}%`
                        : sourceLabel}
                    </p>
                  </div>
                  <div className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-3">
                    <p className="ind-head text-[9.5px]">{en ? "Temperature" : "Suhu"}</p>
                    <p
                      className="ind-mono text-[19px] font-bold mt-1 leading-none"
                      style={{ color: tempColorVar }}
                    >
                      {temp != null ? formatTemp(temp, tempUnit) : "-"}
                    </p>
                    <p className="text-[10.5px] text-[var(--ind-muted)] mt-1">
                      {en ? `Safe < ${formatTemp(65, tempUnit)}` : `Aman < ${formatTemp(65, tempUnit)}`}
                    </p>
                  </div>
                  <div className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-3">
                    <p className="ind-head text-[9.5px]">
                      {d.totalBytesWritten != null
                        ? "TBW (Written)"
                        : en
                        ? "Bad Sectors"
                        : "Bad Sector"}
                    </p>
                    <p
                      className="ind-mono text-[19px] font-bold mt-1 leading-none"
                      style={{
                        color:
                          d.totalBytesWritten != null
                            ? "var(--accent-hex)"
                            : badSectors > 0
                            ? "var(--ind-warn)"
                            : "var(--ind-ok)",
                      }}
                    >
                      {d.totalBytesWritten != null
                        ? formatBytes(d.totalBytesWritten, 1)
                        : sourceLabel === "ATA S.M.A.R.T."
                        ? badSectors
                        : "-"}
                    </p>
                    <p className="text-[10.5px] text-[var(--ind-muted)] mt-1">
                      {d.totalBytesRead != null
                        ? `${en ? "Read" : "Baca"}: ${formatBytes(d.totalBytesRead, 1)}`
                        : `R:${d.readErrors ?? 0} · W:${d.writeErrors ?? 0}`}
                    </p>
                  </div>
                  <div className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-3">
                    <p className="ind-head text-[9.5px]">
                      {en ? "Power-On Hours" : "Jam Nyala"}
                    </p>
                    <p className="ind-mono text-[19px] font-bold text-[var(--ind-ink)] mt-1 leading-none">
                      {d.powerOnHours != null ? `${d.powerOnHours.toLocaleString()}h` : "-"}
                    </p>
                    <p className="text-[10.5px] text-[var(--ind-muted)] mt-1">
                      {d.powerCycles != null
                        ? `${en ? "Cycles" : "Siklus"}: ${d.powerCycles.toLocaleString()}×`
                        : en
                        ? "Cumulative uptime"
                        : "Akumulasi aktif"}
                    </p>
                  </div>
                  <div className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-3">
                    <p className="ind-head text-[9.5px]">
                      {d.availableSparePercent != null
                        ? en
                          ? "Avail. Spare"
                          : "Cadangan Spare"
                        : en
                        ? "Media Errors"
                        : "Error Media"}
                    </p>
                    <p
                      className="ind-mono text-[19px] font-bold mt-1 leading-none"
                      style={{
                        color:
                          d.availableSparePercent != null
                            ? d.availableSparePercent < (d.availableSpareThreshold ?? 10)
                              ? "var(--ind-bad)"
                              : "var(--ind-ok)"
                            : (d.mediaErrors ?? 0) === 0
                            ? "var(--ind-ok)"
                            : "var(--ind-bad)",
                      }}
                    >
                      {d.availableSparePercent != null
                        ? `${d.availableSparePercent}%`
                        : d.mediaErrors != null
                        ? d.mediaErrors
                        : "-"}
                    </p>
                    <p className="text-[10.5px] text-[var(--ind-muted)] mt-1">
                      {d.availableSpareThreshold != null
                        ? `${en ? "Min limit" : "Batas min"}: ${d.availableSpareThreshold}%`
                        : d.unsafeShutdowns != null
                        ? `${en ? "Unsafe off" : "Mati paksa"}: ${d.unsafeShutdowns}×`
                        : "-"}
                    </p>
                  </div>
                </div>

                {temp != null && (
                  <div className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-3 space-y-2">
                    <div className="flex justify-between gap-2 text-[11px]">
                      <span className="text-[var(--ind-muted)]">
                        {en
                          ? `Thermal indicator (safe < ${formatTemp(65, tempUnit)})`
                          : `Indikator termal (aman < ${formatTemp(65, tempUnit)})`}
                      </span>
                      <span className="ind-mono font-semibold text-[var(--ind-ink)]">
                        {formatTemp(temp, tempUnit)} / {formatTemp(85, tempUnit)}
                      </span>
                    </div>
                    <SegmentedBar
                      percent={tempPct}
                      segments={24}
                      height={8}
                      tone={tempTone}
                      capAccent={false}
                    />
                  </div>
                )}

                {/* Collapsible Full S.M.A.R.T. Attribute Table */}
                {attrs.length > 0 && (
                  <div className="rounded-[6px] border border-[var(--ind-line)] overflow-hidden">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedSmartDisks((prev) => ({ ...prev, [idx]: !isExpanded }))
                      }
                      className="w-full bg-[var(--ind-mod-2)] hover:bg-[var(--ind-rail)] px-3.5 py-2 flex items-center justify-between gap-2 text-[11.5px] font-semibold text-[var(--ind-ink)] cursor-pointer transition"
                    >
                      <span className="flex items-center gap-1.5">
                        {isExpanded ? (
                          <ChevronDown className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5" />
                        )}
                        {en
                          ? `Detailed S.M.A.R.T. Attributes (${attrs.length})`
                          : `Detail Atribut S.M.A.R.T. (${attrs.length})`}
                      </span>
                      <span className="text-[10.5px] font-normal text-[var(--ind-muted)]">
                        {isExpanded
                          ? en
                            ? "Hide technical table"
                            : "Sembunyikan tabel teknis"
                          : en
                          ? "Show technical table"
                          : "Tampilkan tabel teknis"}
                      </span>
                    </button>
                    {isExpanded && (
                      <div className="overflow-x-auto bg-[var(--ind-mod)]">
                        <table className="w-full text-left text-[11.5px]">
                          <thead>
                            <tr className="bg-[var(--ind-rail)] border-y border-[var(--ind-line)] text-[10px] uppercase tracking-[0.06em] text-[var(--ind-muted)]">
                              <th className="py-2 px-3 font-bold">ID</th>
                              <th className="py-2 px-3 font-bold">{en ? "Attribute" : "Atribut"}</th>
                              <th className="py-2 px-3 font-bold">{en ? "Value" : "Nilai"}</th>
                              <th className="py-2 px-3 font-bold">{en ? "Safe Limit" : "Batas Aman"}</th>
                              <th className="py-2 px-3 font-bold">Status</th>
                              <th className="py-2 px-3 font-bold">{en ? "Plain Meaning" : "Penjelasan Singkat"}</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[var(--ind-line)]">
                            {attrs.map((attr) => {
                              const stColor =
                                attr.status === "bad"
                                  ? "var(--ind-bad)"
                                  : attr.status === "warn"
                                  ? "var(--ind-warn)"
                                  : attr.status === "ok"
                                  ? "var(--ind-ok)"
                                  : "var(--ind-muted)";
                              return (
                                <tr key={`${idx}-${attr.id}`}>
                                  <td className="py-2 px-3 ind-mono text-[var(--ind-muted)]">
                                    {attr.id}
                                  </td>
                                  <td className="py-2 px-3 text-[var(--ind-ink)] font-medium">
                                    {attr.name}
                                  </td>
                                  <td className="py-2 px-3 ind-mono font-bold text-[var(--ind-ink)]">
                                    {attr.value}
                                  </td>
                                  <td className="py-2 px-3 ind-mono text-[var(--ind-muted)]">
                                    {attr.threshold}
                                  </td>
                                  <td className="py-2 px-3">
                                    <span
                                      className="px-1.5 py-[1px] rounded-[3px] border ind-mono text-[9.5px] font-bold uppercase"
                                      style={{
                                        color: stColor,
                                        borderColor: stColor,
                                        backgroundColor: "var(--ind-rail)",
                                      }}
                                    >
                                      {attr.status}
                                    </span>
                                  </td>
                                  <td className="py-2 px-3 text-[var(--ind-ink-2)]">
                                    {en ? attr.hintEn : attr.hintId}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {snapshot && snapshot.disks.length > 0 && (
        <div className="ind-mod p-4 space-y-3">
          <h2 className="ind-head text-[var(--ind-ink)]">
            {en ? "Mounted Partitions & Capacity" : "Partisi & Kapasitas Drive"}
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {snapshot.disks.map((vol) => (
              <div
                key={vol.mountPoint}
                className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-3.5 space-y-2 text-[12px]"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="ind-mono font-bold text-[var(--ind-ink)]">
                    {vol.mountPoint} {vol.name ? `(${vol.name})` : ""}
                  </span>
                  <span className="ind-mono text-[10.5px] text-[var(--ind-muted)]">
                    {vol.fileSystem} · {vol.kind}
                  </span>
                </div>
                <SegmentedBar
                  percent={vol.usedPercent}
                  segments={20}
                  height={8}
                  tone={vol.usedPercent >= 90 ? "bad" : vol.usedPercent >= 75 ? "warn" : "neutral"}
                  capAccent
                />
                <div className="flex justify-between ind-mono text-[11px] text-[var(--ind-muted)]">
                  <span>
                    {formatBytes(vol.usedSpace)} / {formatBytes(vol.totalSpace)}
                  </span>
                  <span>
                    {en ? "Free" : "Sisa"} {formatBytes(vol.availableSpace)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );

  // ==================== 3. RAM ====================
  const renderRamTab = () => {
    const r = ramReport;
    const totalBytes = r?.totalPhysicalBytes ?? snapshot?.memoryTotal ?? 0;
    const installedBytes = r?.installedPhysicalBytes || totalBytes;
    const reservedBytes = r?.hardwareReservedBytes ?? Math.max(0, installedBytes - totalBytes);
    const usedBytes = r?.usedPhysicalBytes ?? snapshot?.memoryUsed ?? 0;
    const standbyBytes = r?.standbyCacheBytes ?? 0;
    const freeBytes = r?.freeBytes ?? Math.max(0, totalBytes - usedBytes - standbyBytes);
    const usedPct = totalBytes > 0 ? Math.min(100, (usedBytes / totalBytes) * 100) : 0;
    const standbyPct = totalBytes > 0 ? Math.min(100 - usedPct, (standbyBytes / totalBytes) * 100) : 0;
    const reservedPct = installedBytes > 0 && reservedBytes > 0 ? Math.min(12, (reservedBytes / installedBytes) * 100) : 0;
    const freeSlots =
      r && r.totalSlots != null && r.totalSlots > r.usedSlots
        ? r.totalSlots - r.usedSlots
        : 0;
    const pressure =
      r?.pressureLevel ?? (usedPct >= 85 ? "high" : usedPct >= 70 ? "moderate" : "normal");
    const hasWhea = (r?.wheaErrorCount ?? 0) > 0;
    const isOptimal = !hasWhea && pressure === "normal";
    const verdictTone: "ok" | "warn" | "bad" =
      hasWhea || pressure === "high" ? "bad" : pressure === "moderate" ? "warn" : "ok";
    const verdictColorVar = toneToVar(verdictTone);
    const verdictBadge = hasWhea
      ? "WHEA ALERT"
      : pressure === "high"
      ? en
        ? "HIGH"
        : "TINGGI"
      : pressure === "moderate"
      ? en
        ? "MODERATE"
        : "SEDANG"
      : "OPTIMAL";

    return (
      <div className="space-y-4">
        <div className="flex flex-wrap justify-end gap-2">
          <button
            onClick={handleTrimRamClick}
            disabled={trimmingRam}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] ind-mono text-[11px] font-semibold text-white hover:brightness-110 transition cursor-pointer disabled:opacity-50"
            style={{ backgroundColor: "var(--accent-hex)" }}
          >
            {trimmingRam ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Zap className="w-3.5 h-3.5" />
            )}
            {en ? "Safe RAM Trim" : "1-Klik Trim RAM Aman"}
          </button>
          <button
            onClick={handleOpenMdsched}
            disabled={openingMdsched}
            className="ind-act-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] ind-mono text-[11px] font-semibold cursor-pointer disabled:opacity-50"
          >
            <ShieldCheck className="w-3.5 h-3.5" style={{ color: "var(--ind-ok)" }} />
            {en ? "Memory Test (mdsched)" : "Tes Memori (mdsched)"}
          </button>
          <button
            onClick={() => loadRam(true, false)}
            disabled={refreshingRamStatic}
            className="ind-act-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] ind-mono text-[11px] font-semibold cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshingRamStatic ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>

        <div
          className="ind-mod p-3.5 border-l-[3px] flex flex-wrap items-center justify-between gap-3 text-[12px]"
          style={{ borderLeftColor: verdictColorVar }}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            {isOptimal ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" style={{ color: verdictColorVar }} />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" style={{ color: verdictColorVar }} />
            )}
            <div className="min-w-0">
              <p className="font-semibold text-[var(--ind-ink)]">
                {hasWhea
                  ? en
                    ? `Detected ${r?.wheaErrorCount} WHEA memory hardware error(s) in the last 30 days`
                    : `Terdeteksi ${r?.wheaErrorCount} error hardware memori (WHEA) dalam 30 hari terakhir`
                  : pressure === "high"
                  ? en
                    ? "High Memory Pressure — Consider closing heavy apps or running Safe RAM Trim"
                    : "Tekanan Memori Tinggi — Pertimbangkan tutup app berat atau jalankan Trim RAM Aman"
                  : pressure === "moderate"
                  ? en
                    ? "Moderate Memory Usage — Hardware healthy with elevated RAM usage"
                    : "Penggunaan Memori Sedang — Kondisi hardware aman namun pemakaian cukup tinggi"
                  : en
                  ? `RAM Optimal · ${r?.channelMode || "Active"} · 0 WHEA Hardware Errors (30d)`
                  : `Kondisi RAM Optimal · ${r?.channelMode || "Aktif"} · 0 Error Hardware WHEA (30 hari)`}
              </p>
              <p className="text-[11px] text-[var(--ind-muted)] mt-0.5">
                {en
                  ? "Native counters updated every 2 seconds without PowerShell overhead."
                  : "Counter memori native diperbarui setiap 2 detik tanpa membebani CPU."}
              </p>
            </div>
          </div>
          <span className="ind-led-badge shrink-0">
            <LedDot color={verdictColorVar} />
            {verdictBadge}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="ind-mod p-4 space-y-1.5">
            <p className="ind-head">{en ? "Installed RAM" : "Total Terpasang"}</p>
            <p className="ind-mono text-[24px] font-bold tracking-tight text-[var(--ind-ink)] leading-none">
              {totalBytes > 0 ? formatBytes(totalBytes, 1) : "-"}
            </p>
            <p className="ind-mono text-[11px] text-[var(--ind-muted)] pt-1">
              {r ? `${r.memoryType} · ${r.channelMode}` : "-"}
            </p>
          </div>
          <div className="ind-mod p-4 space-y-1.5">
            <p className="ind-head">{en ? "In Use (Live)" : "Terpakai Live"}</p>
            <p
              className="ind-mono text-[24px] font-bold tracking-tight leading-none"
              style={{ color: "var(--accent-hex)" }}
            >
              {formatBytes(usedBytes, 1)}
            </p>
            <p className="ind-mono text-[11px] text-[var(--ind-muted)] pt-1">
              {usedPct.toFixed(1)}% · {en ? "Free" : "Bebas"} {formatBytes(freeBytes, 1)}
            </p>
          </div>
          <div className="ind-mod p-4 space-y-1.5">
            <p className="ind-head">{en ? "Speed & Slots" : "Kecepatan & Slot"}</p>
            <p className="ind-mono text-[24px] font-bold tracking-tight text-[var(--ind-ink)] leading-none">
              {r?.speedMhz ? `${r.speedMhz} MT/s` : "-"}
            </p>
            <p className="ind-mono text-[11px] text-[var(--ind-muted)] pt-1">
              {r
                ? `${r.usedSlots}${r.totalSlots ? ` / ${r.totalSlots}` : ""} ${en ? "slots used" : "slot terisi"}`
                : "-"}
            </p>
          </div>
          <div className="ind-mod p-4 space-y-1.5">
            <p className="ind-head">Memory Pressure</p>
            <p
              className="ind-mono text-[24px] font-bold tracking-tight leading-none"
              style={{
                color:
                  pressure === "high"
                    ? "var(--ind-bad)"
                    : pressure === "moderate"
                    ? "var(--ind-warn)"
                    : "var(--ind-ok)",
              }}
            >
              {pressure === "high"
                ? en
                  ? "High"
                  : "Tinggi"
                : pressure === "moderate"
                ? en
                  ? "Moderate"
                  : "Sedang"
                : "Normal"}
            </p>
            <p className="ind-mono text-[11px] text-[var(--ind-muted)] pt-1">
              WHEA: {r?.wheaErrorCount ?? 0}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="ind-mod p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="ind-head text-[var(--ind-ink)]">
                {en ? "Physical Memory Composition" : "Komposisi Memori Fisik"}
              </h2>
              {installedBytes > totalBytes && (
                <span className="ind-mono text-[10.5px] text-[var(--ind-muted)]">
                  {en ? "Installed" : "Terpasang"} {formatBytes(installedBytes, 1)} →{" "}
                  {en ? "Usable" : "Terbaca OS"} {formatBytes(totalBytes, 1)}
                </span>
              )}
            </div>
            <div className="h-4 rounded-[4px] bg-[var(--ind-rail)] border border-[var(--ind-line)] overflow-hidden flex">
              <div
                className="h-full transition-all duration-300"
                style={{ width: `${Math.max(0, usedPct - reservedPct * 0.5)}%`, backgroundColor: "var(--accent-hex)" }}
              />
              <div
                className="h-full transition-all duration-300"
                style={{ width: `${standbyPct}%`, backgroundColor: "var(--ind-ok)" }}
              />
              {reservedPct > 0 && (
                <div
                  className="h-full ml-auto"
                  title={en ? "Hardware Reserved (iGPU / BIOS)" : "Hardware Reserved (iGPU / BIOS)"}
                  style={{ width: `${reservedPct}%`, backgroundColor: "var(--ind-muted)" }}
                />
              )}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[12px]">
              <div className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-2.5">
                <span className="flex items-center gap-1.5 ind-head text-[9.5px]">
                  <span
                    className="w-2 h-2 rounded-[1px]"
                    style={{ backgroundColor: "var(--accent-hex)" }}
                  />
                  In Use
                </span>
                <p className="ind-mono font-semibold text-[var(--ind-ink)] mt-1">
                  {formatBytes(usedBytes, 1)}
                </p>
              </div>
              <div className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-2.5">
                <span className="flex items-center gap-1.5 ind-head text-[9.5px]">
                  <span
                    className="w-2 h-2 rounded-[1px]"
                    style={{ backgroundColor: "var(--ind-ok)" }}
                  />
                  Standby
                </span>
                <p className="ind-mono font-semibold text-[var(--ind-ink)] mt-1">
                  {formatBytes(standbyBytes, 1)}
                </p>
              </div>
              <div className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-2.5">
                <span className="flex items-center gap-1.5 ind-head text-[9.5px]">
                  <span
                    className="w-2 h-2 rounded-[1px]"
                    style={{ backgroundColor: "var(--ind-seg-off)" }}
                  />
                  {en ? "Free" : "Bebas"}
                </span>
                <p className="ind-mono font-semibold text-[var(--ind-ink)] mt-1">
                  {formatBytes(freeBytes, 1)}
                </p>
              </div>
              <div className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-2.5">
                <span className="flex items-center gap-1.5 ind-head text-[9.5px]">
                  <span
                    className="w-2 h-2 rounded-[1px]"
                    style={{ backgroundColor: "var(--ind-muted)" }}
                  />
                  {en ? "Reserved" : "iGPU/BIOS"}
                </span>
                <p className="ind-mono font-semibold text-[var(--ind-ink)] mt-1">
                  {reservedBytes > 0 ? formatBytes(reservedBytes, 0) : "0 MB"}
                </p>
              </div>
            </div>
          </div>

          <div className="ind-mod p-4 space-y-3">
            <h2 className="ind-head text-[var(--ind-ink)]">
              {en ? "Commit Charge & Kernel Pools" : "Commit Charge & Pool Kernel"}
            </h2>
            <div className="space-y-2">
              <div className="flex flex-wrap justify-between gap-2 text-[11px]">
                <span className="text-[var(--ind-muted)]">Committed (RAM + Pagefile)</span>
                <span className="ind-mono font-semibold text-[var(--ind-ink)]">
                  {r
                    ? `${formatBytes(r.commitTotalBytes, 1)} / ${formatBytes(r.commitLimitBytes, 1)} (${r.commitPercent.toFixed(1)}%)`
                    : "-"}
                </span>
              </div>
              <SegmentedBar
                percent={r?.commitPercent ?? 0}
                segments={24}
                height={10}
                tone={
                  (r?.commitPercent ?? 0) >= 90
                    ? "bad"
                    : (r?.commitPercent ?? 0) >= 75
                    ? "warn"
                    : "ok"
                }
                capAccent={false}
              />
            </div>
            <div className="grid grid-cols-2 gap-2 pt-1 text-[12px]">
              <div className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-2.5 flex justify-between gap-2">
                <span className="text-[var(--ind-muted)] text-[11px]">Paged Pool</span>
                <span className="ind-mono font-semibold text-[var(--ind-ink)]">
                  {r ? formatBytes(r.kernelPagedBytes, 0) : "-"}
                </span>
              </div>
              <div className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-2.5 flex justify-between gap-2">
                <span className="text-[var(--ind-muted)] text-[11px]">Non-Paged</span>
                <span className="ind-mono font-semibold text-[var(--ind-ink)]">
                  {r ? formatBytes(r.kernelNonpagedBytes, 0) : "-"}
                </span>
              </div>
            </div>
          </div>
        </div>

        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="ind-head text-[var(--ind-ink)]">
              {en ? "Physical DIMM Slots (SMBIOS / WMI)" : "Detail Slot Fisik DIMM (SMBIOS / WMI)"}
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              {r?.xmpLikelyInactive && (
                <span className="ind-led-badge" title={en ? "Configured speed is lower than module rated speed" : "Kecepatan aktif lebih rendah dari rating modul"}>
                  <LedDot color="var(--ind-warn)" />
                  {en ? "STANDARD PROFILE (XMP/EXPO OFF)" : "PROFIL STANDAR (XMP/EXPO OFF)"}
                </span>
              )}
              {r?.maxCapacityGb && (
                <span className="ind-led-badge">
                  MAX {r.maxCapacityGb} GB · {r.eccEnabled ? "ECC" : "NON-ECC"}
                </span>
              )}
            </div>
          </div>
          {loadingRam && !r ? (
            <div className="ind-mod p-6 flex items-center justify-center gap-2 ind-mono text-[11px] text-[var(--ind-muted)]">
              <Loader2 className="w-4 h-4 animate-spin" />
              {en ? "Reading physical RAM modules..." : "Membaca modul fisik RAM..."}
            </div>
          ) : !r || r.slots.length === 0 ? (
            <div className="ind-mod p-4 text-[12px] text-[var(--ind-muted)]">
              {en
                ? "Detailed SMBIOS DIMM slot info unavailable on this system."
                : "Info detail slot fisik SMBIOS tidak tersedia di perangkat ini."}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {r.slots.map((slot, idx) => (
                <div key={`${slot.deviceLocator}-${idx}`} className="ind-mod p-4 space-y-2.5 text-[12px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="ind-mono font-bold text-[13px] text-[var(--ind-ink)]">
                      {slot.deviceLocator}
                    </span>
                    <span className="ind-led-badge">
                      <LedDot color="var(--accent-hex)" />
                      {formatBytes(slot.capacityBytes, 0)} {slot.memoryType}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5 pt-2.5 border-t border-[var(--ind-line)]">
                    <div>
                      <span className="ind-head text-[9.5px]">
                        {en ? "Manufacturer" : "Manufaktur"}
                      </span>
                      <p className="font-semibold text-[var(--ind-ink)] mt-0.5 truncate">
                        {slot.manufacturer}
                      </p>
                    </div>
                    <div>
                      <span className="ind-head text-[9.5px]">
                        {en ? "Running / Rated Speed" : "Kecepatan Aktif / Maks"}
                      </span>
                      <p className="ind-mono font-semibold text-[var(--ind-ink)] mt-0.5">
                        {slot.speedMhz ? `${slot.speedMhz} MT/s` : "-"}
                        {slot.maxSpeedMhz && slot.maxSpeedMhz !== slot.speedMhz
                          ? ` / ${slot.maxSpeedMhz}`
                          : ""}
                      </p>
                    </div>
                    <div>
                      <span className="ind-head text-[9.5px]">Part Number</span>
                      <p className="ind-mono font-semibold text-[var(--ind-ink)] mt-0.5 truncate">
                        {slot.partNumber}
                      </p>
                    </div>
                    <div>
                      <span className="ind-head text-[9.5px]">
                        {en ? "Voltage / Width / Form" : "Voltase / Lebar / Form"}
                      </span>
                      <p className="ind-mono font-semibold text-[var(--ind-ink)] mt-0.5">
                        {slot.voltageMv ? `${(slot.voltageMv / 1000).toFixed(2)} V · ` : ""}
                        {slot.dataWidthBits ? `${slot.dataWidthBits}-bit · ` : ""}
                        {slot.formFactor}
                      </p>
                    </div>
                    {slot.serialNumber && (
                      <div className="col-span-2">
                        <span className="ind-head text-[9.5px]">Serial Number</span>
                        <p className="ind-mono font-semibold text-[var(--ind-ink)] mt-0.5 truncate">
                          {maskSensitive(slot.serialNumber)}
                        </p>
                      </div>
                    )}
                  </div>
                </div>
              ))}
              {freeSlots > 0 && (
                <div className="rounded-[8px] border border-dashed border-[var(--ind-line-strong)] bg-[var(--ind-mod-2)] p-4 flex flex-col justify-center items-center text-center gap-2">
                  <span className="ind-mono text-[13px] font-bold text-[var(--ind-ink)]">
                    {freeSlots}{" "}
                    {en
                      ? freeSlots === 1
                        ? "Empty Slot Available"
                        : "Empty Slots Available"
                      : "Slot Kosong Tersedia"}
                  </span>
                  <p className="text-[11.5px] text-[var(--ind-muted)] max-w-xs leading-snug">
                    {en
                      ? `Ready to upgrade${r.maxCapacityGb ? ` (max ${r.maxCapacityGb} GB)` : ""}. Add matching ${r.memoryType} ${r.speedMhz ? `${r.speedMhz} MT/s` : ""} module for Dual-Channel performance.`
                      : `Siap upgrade${r.maxCapacityGb ? ` (maks. ${r.maxCapacityGb} GB)` : ""}. Tambah 1 keping ${r.memoryType}${r.speedMhz ? ` ${r.speedMhz} MT/s` : ""} senada untuk performa Dual-Channel.`}
                  </p>
                  <span className="ind-led-badge">
                    <LedDot color="var(--accent-hex)" />
                    {en ? "UPGRADE READY" : "SIAP UPGRADE"}
                  </span>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    );
  };

  // ==================== 4. THERMAL & GPU (NEW) ====================
  const renderThermalGpuTab = () => {
    const sensors: { label: string; temp: number; max: number }[] = [];
    if (snapshot?.temperatures) {
      snapshot.temperatures.forEach((t) => {
        if (t.celsius > 0 && t.celsius < 125) {
          sensors.push({ label: t.label, temp: Math.round(t.celsius), max: 100 });
        }
      });
    }
    if (snapshot?.gpu?.temperatureC != null && snapshot.gpu.temperatureC > 0) {
      sensors.push({
        label: `GPU (${snapshot.gpu.name})`,
        temp: Math.round(snapshot.gpu.temperatureC),
        max: 95,
      });
    }
    disksHealth.forEach((d, idx) => {
      if (d.temperatureC != null && d.temperatureC > 0) {
        sensors.push({
          label: `SSD ${idx} (${d.friendlyName})`,
          temp: d.temperatureC,
          max: 85,
        });
      }
    });

    const peakTemp = sensors.reduce((acc, s) => Math.max(acc, s.temp), 0);
    const curMhz = snapshot?.cpuFrequencyMhz || thermalGpu?.cpuCurrentMhz || 0;
    const baseMhz = thermalGpu?.cpuBaseMhz || 0;
    const isThrottling =
      peakTemp >= 88 ||
      ((snapshot?.cpuUsage ?? 0) >= 60 && baseMhz > 0 && curMhz > 0 && curMhz < baseMhz * 0.78);
    const verdictColorVar = isThrottling ? "var(--ind-warn)" : "var(--ind-ok)";

    return (
      <div className="space-y-4">
        <div className="flex justify-end">
          <button
            onClick={() => loadThermalGpu(true)}
            disabled={loadingThermalGpu}
            className="ind-act-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] ind-mono text-[11px] font-semibold cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingThermalGpu ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>

        {/* Throttling Verdict */}
        <div
          className="ind-mod p-3.5 border-l-[3px] flex flex-wrap items-center justify-between gap-3 text-[12px]"
          style={{ borderLeftColor: verdictColorVar }}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            {isThrottling ? (
              <AlertTriangle className="w-4 h-4 shrink-0" style={{ color: verdictColorVar }} />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0" style={{ color: verdictColorVar }} />
            )}
            <div className="min-w-0">
              <p className="font-semibold text-[var(--ind-ink)]">
                {isThrottling
                  ? en
                    ? "High Temperature / Possible Thermal Throttling"
                    : "Suhu Tinggi / Potensi Thermal Throttling"
                  : en
                  ? "No Thermal Throttling Detected"
                  : "Tidak Ada Thermal Throttling Terdeteksi"}
              </p>
              <p className="ind-mono text-[11px] text-[var(--ind-muted)] mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                {curMhz > 0 && (
                  <span>
                    CPU Clock: {(curMhz / 1000).toFixed(2)} GHz
                    {baseMhz > 0 ? ` / Base ${(baseMhz / 1000).toFixed(2)} GHz` : ""}
                  </span>
                )}
                {thermalGpu?.cpuCores && thermalGpu?.cpuThreads && (
                  <span>· {thermalGpu.cpuCores}C/{thermalGpu.cpuThreads}T</span>
                )}
                {thermalGpu?.cpuL3Kb && (
                  <span>· L3 {(thermalGpu.cpuL3Kb / 1024).toFixed(0)} MB</span>
                )}
                {thermalGpu?.virtualizationEnabled != null && (
                  <span style={{ color: thermalGpu.virtualizationEnabled ? "var(--ind-ok)" : "var(--ind-muted)" }}>
                    · VT-x/AMD-V: {thermalGpu.virtualizationEnabled ? (en ? "ON" : "AKTIF") : (en ? "OFF" : "NONAKTIF")}
                  </span>
                )}
              </p>
            </div>
          </div>
          {peakTemp > 0 && (
            <span className="ind-led-badge shrink-0">
              <LedDot color={verdictColorVar} />
              {(en ? "Peak" : "Puncak").toUpperCase()}: {formatTemp(peakTemp, tempUnit)}
            </span>
          )}
        </div>

        {/* All Thermal Sensors */}
        <div className="space-y-2.5">
          <h2 className="ind-head text-[var(--ind-ink)]">
            {en ? "Thermal Sensors" : "Sensor Suhu Terpadu"}
          </h2>
          {sensors.length === 0 ? (
            <div className="ind-mod p-4 text-[12px] text-[var(--ind-muted)]">
              {en
                ? "No thermal zone sensors reported on this hardware."
                : "Tidak ada sensor suhu yang dilaporkan oleh hardware ini."}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {sensors.map((s) => {
                const pct = Math.min(100, Math.round((s.temp / s.max) * 100));
                const tone: "ok" | "warn" | "bad" =
                  s.temp >= 80 ? "bad" : s.temp >= 65 ? "warn" : "ok";
                return (
                  <div key={s.label} className="ind-mod p-4 space-y-2.5 text-[12px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[var(--ind-ink)] truncate">
                        {s.label}
                      </span>
                      <span
                        className="ind-mono text-[18px] font-bold leading-none shrink-0"
                        style={{ color: toneToVar(tone) }}
                      >
                        {formatTemp(s.temp, tempUnit)}
                      </span>
                    </div>
                    <SegmentedBar
                      percent={pct}
                      segments={20}
                      height={8}
                      tone={tone}
                      capAccent={false}
                    />
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* GPU Drivers + Display Refresh Rate */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="ind-mod p-4 space-y-3">
            <h2 className="ind-head text-[var(--ind-ink)]">
              {en ? "GPU Driver Health" : "Kesehatan Driver GPU"}
            </h2>
            {loadingThermalGpu && !thermalGpu ? (
              <div className="ind-mono text-[11px] text-[var(--ind-muted)] flex items-center gap-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                {en ? "Checking GPU drivers..." : "Memeriksa driver GPU..."}
              </div>
            ) : !thermalGpu || thermalGpu.gpus.length === 0 ? (
              <p className="text-[12px] text-[var(--ind-muted)]">
                {en ? "No physical GPU adapters found." : "Adapter GPU fisik tidak ditemukan."}
              </p>
            ) : (
              <div className="space-y-2.5">
                {thermalGpu.gpus.map((gpu) => (
                  <div
                    key={`${gpu.name}-${gpu.driverVersion}`}
                    className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-3.5 space-y-2 text-[12px]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-[var(--ind-ink)]">{gpu.name}</span>
                      {gpu.driverAgeDays != null && (
                        <span className="ind-led-badge">
                          <LedDot color={gpu.isOutdated ? "var(--ind-warn)" : "var(--ind-ok)"} />
                          {gpu.isOutdated
                            ? en
                              ? `${Math.floor(gpu.driverAgeDays / 30)} MO OLD`
                              : `USANG (${Math.floor(gpu.driverAgeDays / 30)} BLN)`
                            : en
                            ? `${Math.max(0, Math.floor(gpu.driverAgeDays / 30))} MO AGO`
                            : `${Math.max(0, Math.floor(gpu.driverAgeDays / 30))} BLN LALU`}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap justify-between gap-2 ind-mono text-[11px] text-[var(--ind-muted)]">
                      <span>v{gpu.driverVersion}</span>
                      <span>{gpu.driverDate || "-"}</span>
                    </div>
                    {(gpu.vramMb != null || gpu.sharedVramMb != null) && (
                      <div className="flex flex-wrap justify-between gap-2 pt-1.5 border-t border-[var(--ind-line)] ind-mono text-[10.5px] text-[var(--ind-ink-2)]">
                        <span>
                          Dedicated:{" "}
                          <strong className="text-[var(--ind-ink)]">
                            {gpu.vramMb != null ? `${(gpu.vramMb / 1024).toFixed(1)} GB` : "-"}
                          </strong>
                        </span>
                        <span>
                          Shared:{" "}
                          <strong className="text-[var(--ind-ink)]">
                            {gpu.sharedVramMb != null
                              ? `${(gpu.sharedVramMb / 1024).toFixed(1)} GB`
                              : "-"}
                          </strong>
                        </span>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="ind-mod p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="ind-head text-[var(--ind-ink)]">
                {en ? "Display & Refresh Rate" : "Layar & Refresh Rate Aktif"}
              </h2>
              <button
                onClick={handleOpenDisplaySettings}
                className="ind-act-btn inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[6px] ind-mono text-[11px] font-semibold cursor-pointer"
              >
                {en ? "Display Settings" : "Pengaturan Layar"}
              </button>
            </div>
            {!thermalGpu || thermalGpu.displays.length === 0 ? (
              <p className="text-[12px] text-[var(--ind-muted)]">
                {en
                  ? "No active display refresh rate reported."
                  : "Info refresh rate layar aktif tidak tersedia."}
              </p>
            ) : (
              <div className="space-y-2.5">
                {thermalGpu.displays.map((disp) => (
                  <div
                    key={`${disp.adapterName}-${disp.width}x${disp.height}`}
                    className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-3.5 space-y-2 text-[12px]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="ind-mono font-bold text-[var(--ind-ink)] truncate">
                        {disp.width} × {disp.height}
                      </span>
                      <span className="ind-led-badge shrink-0">
                        <LedDot color={disp.canIncreaseHz ? "var(--ind-warn)" : "var(--ind-ok)"} />
                        {disp.currentRefreshHz} HZ
                      </span>
                    </div>
                    <p className="ind-mono text-[11px] text-[var(--ind-muted)] truncate">
                      {disp.adapterName} · Max {disp.maxRefreshHz} Hz
                      {disp.bitsPerPixel ? ` · ${disp.bitsPerPixel}-bit` : ""}
                    </p>
                    {disp.canIncreaseHz && (
                      <div
                        className="rounded-[6px] bg-[var(--ind-mod-2)] border border-[var(--ind-line)] border-l-[3px] p-2.5 text-[11px] text-[var(--ind-ink-2)]"
                        style={{ borderLeftColor: "var(--ind-warn)" }}
                      >
                        {en
                          ? `Panel supports ${disp.maxRefreshHz} Hz but is running at ${disp.currentRefreshHz} Hz. Open Display Settings to switch!`
                          : `Layar mendukung ${disp.maxRefreshHz} Hz tetapi saat ini berjalan di ${disp.currentRefreshHz} Hz!`}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Session Peak Thermal & Throttling Tracker */}
        <div className="ind-mod p-4 flex flex-wrap items-center justify-between gap-3 text-[12px]">
          <div>
            <h3 className="ind-head text-[var(--ind-ink)]">
              {en ? "Session Thermal Peak & Throttling" : "Puncak Suhu & Throttling Sesi Ini"}
            </h3>
            <p className="text-[11px] text-[var(--ind-muted)] mt-0.5">
              {en
                ? "Tracks maximum CPU/GPU temperatures observed while MyDevice is running."
                : "Mencatat suhu tertinggi CPU/GPU selama MyDevice berjalan di sesi ini."}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <div className="px-3 py-2 rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] min-w-[92px]">
              <span className="ind-head text-[9.5px] block">Peak CPU</span>
              <span
                className="ind-mono font-bold text-[13px]"
                style={{ color: "var(--accent-hex)" }}
              >
                {peakCpuTempC != null ? formatTemp(peakCpuTempC, tempUnit) : "-"}
              </span>
            </div>
            <div className="px-3 py-2 rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] min-w-[92px]">
              <span className="ind-head text-[9.5px] block">Peak GPU</span>
              <span className="ind-mono font-bold text-[13px] text-[var(--ind-ink)]">
                {peakGpuTempC != null ? formatTemp(peakGpuTempC, tempUnit) : "-"}
              </span>
            </div>
            <div className="px-3 py-2 rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] min-w-[126px]">
              <span className="ind-head text-[9.5px] block">Throttle (&ge;92&deg;C)</span>
              <span
                className="ind-mono font-bold text-[13px]"
                style={{ color: throttleHits === 0 ? "var(--ind-ok)" : "var(--ind-warn)" }}
              >
                {throttleHits} {en ? "event(s)" : "kejadian"}
              </span>
            </div>
          </div>
        </div>
      </div>
    );
  };

  // ==================== 5. STABILITY / CRASH (NEW) ====================
  const renderStabilityTab = () => {
    const s = stability;
    const scoreTone: "ok" | "warn" | "bad" | "neutral" = !s
      ? "neutral"
      : s.score >= 85
      ? "ok"
      : s.score >= 65
      ? "warn"
      : "bad";
    const scoreColorVar = !s ? "var(--ind-ink)" : toneToVar(scoreTone);
    const scoreLabel = !s
      ? "-"
      : s.score >= 90
      ? en
        ? "Very Stable"
        : "Sangat Stabil"
      : s.score >= 75
      ? en
        ? "Good"
        : "Baik"
      : s.score >= 55
      ? en
        ? "Needs Attention"
        : "Perlu Perhatian"
      : en
      ? "Unstable"
      : "Tidak Stabil";

    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[12px] text-[var(--ind-muted)]">
            {en
              ? "Windows Event Log summary over the last 30 days (BSOD, unexpected shutdowns, app crashes & hangs)."
              : "Ringkasan Windows Event Log 30 hari terakhir (BSOD, mati mendadak, crash & hang aplikasi)."}
          </p>
          <button
            onClick={loadStability}
            disabled={loadingStability}
            className="ind-act-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] ind-mono text-[11px] font-semibold cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingStability ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="ind-mod p-4 space-y-2">
            <p className="ind-head">{en ? "Stability Score" : "Skor Stabilitas"}</p>
            <p
              className="ind-mono text-[24px] font-bold tracking-tight leading-none"
              style={{ color: scoreColorVar }}
            >
              {s ? `${s.score} / 100` : "-"}
            </p>
            <SegmentedBar
              percent={s?.score ?? 0}
              segments={16}
              height={6}
              tone={scoreTone}
              capAccent={false}
            />
            <p className="ind-mono text-[11px] text-[var(--ind-muted)]">{scoreLabel}</p>
          </div>
          <div className="ind-mod p-4 space-y-1.5">
            <p className="ind-head">BSOD (BugCheck 1001)</p>
            <p
              className="ind-mono text-[24px] font-bold tracking-tight leading-none"
              style={{ color: (s?.bsodCount ?? 0) > 0 ? "var(--ind-bad)" : "var(--ind-ok)" }}
            >
              {s ? s.bsodCount : "-"}
            </p>
            <p className="ind-mono text-[11px] text-[var(--ind-muted)] pt-1">
              {en ? "Last 30 days" : "30 hari terakhir"}
            </p>
          </div>
          <div className="ind-mod p-4 space-y-1.5">
            <p className="ind-head">{en ? "Unexpected Shutdown" : "Mati Mendadak"}</p>
            <p
              className="ind-mono text-[24px] font-bold tracking-tight leading-none"
              style={{
                color:
                  (s?.unexpectedShutdownCount ?? 0) > 0 ? "var(--ind-warn)" : "var(--ind-ok)",
              }}
            >
              {s ? s.unexpectedShutdownCount : "-"}
            </p>
            <p className="ind-mono text-[11px] text-[var(--ind-muted)] pt-1">Kernel-Power 41</p>
          </div>
          <div className="ind-mod p-4 space-y-1.5">
            <p className="ind-head">App Crash / Hang</p>
            <p
              className="ind-mono text-[24px] font-bold tracking-tight leading-none"
              style={{
                color:
                  (s?.appCrashCount ?? 0) + (s?.appHangCount ?? 0) > 0
                    ? "var(--ind-warn)"
                    : "var(--ind-ok)",
              }}
            >
              {s ? s.appCrashCount + s.appHangCount : "-"}
            </p>
            <p className="ind-mono text-[11px] text-[var(--ind-muted)] pt-1">
              {s ? `${s.appCrashCount} crash · ${s.appHangCount} hang` : "-"}
            </p>
          </div>
        </div>

        {loadingStability && !s ? (
          <div className="ind-mod p-8 flex items-center justify-center gap-2 ind-mono text-[11px] text-[var(--ind-muted)]">
            <Loader2 className="w-4 h-4 animate-spin" />
            {en ? "Scanning Windows Event Logs..." : "Membaca Windows Event Log..."}
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="ind-mod p-4 space-y-3">
              <h2 className="ind-head text-[var(--ind-ink)]">
                {en ? "Top Crashing / Hanging Apps" : "Aplikasi Paling Sering Bermasalah"}
              </h2>
              {!s || s.topApps.length === 0 ? (
                <div
                  className="rounded-[6px] p-3 bg-[var(--ind-rail)] border border-[var(--ind-line)] border-l-[3px] text-[12px] text-[var(--ind-ink-2)] flex items-center gap-2"
                  style={{ borderLeftColor: "var(--ind-ok)" }}
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0" style={{ color: "var(--ind-ok)" }} />
                  <span>
                    {en
                      ? "No application crashes or hangs recorded in the last 30 days!"
                      : "Tidak ada crash atau hang aplikasi dalam 30 hari terakhir!"}
                  </span>
                </div>
              ) : (
                <div className="space-y-2 text-[12px]">
                  {s.topApps.map((a) => (
                    <div
                      key={a.appName}
                      className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-3 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="ind-mono font-semibold text-[var(--ind-ink)] truncate">
                          {a.appName}
                        </p>
                        <p className="ind-mono text-[11px] text-[var(--ind-muted)] mt-0.5">
                          {a.crashCount} crash · {a.hangCount} hang · {a.lastSeen}
                        </p>
                      </div>
                      <span className="ind-led-badge shrink-0">
                        <LedDot color="var(--ind-warn)" />
                        {a.totalCount}×
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="ind-mod p-4 space-y-3">
              <h2 className="ind-head text-[var(--ind-ink)]">
                {en ? "Recent Stability Events" : "Riwayat Event Terkini"}
              </h2>
              {!s || s.recentEvents.length === 0 ? (
                <div
                  className="rounded-[6px] p-3 bg-[var(--ind-rail)] border border-[var(--ind-line)] border-l-[3px] text-[12px] text-[var(--ind-ink-2)] flex items-center gap-2"
                  style={{ borderLeftColor: "var(--ind-ok)" }}
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0" style={{ color: "var(--ind-ok)" }} />
                  <span>
                    {en
                      ? "Clean system log — zero critical events."
                      : "Log sistem bersih — tidak ada event kritis."}
                  </span>
                </div>
              ) : (
                <div className="space-y-2 max-h-72 overflow-y-auto pr-1 text-[12px]">
                  {s.recentEvents.map((ev, idx) => {
                    const evColor =
                      ev.kind === "bsod"
                        ? "var(--ind-bad)"
                        : ev.kind === "shutdown"
                        ? "var(--ind-warn)"
                        : "var(--ind-line-strong)";
                    return (
                      <div
                        key={`${ev.time}-${ev.source}-${idx}`}
                        className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] border-l-[3px] p-3 space-y-1"
                        style={{ borderLeftColor: evColor }}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span
                            className="ind-mono font-semibold text-[11.5px]"
                            style={{
                              color:
                                ev.kind === "bsod"
                                  ? "var(--ind-bad)"
                                  : ev.kind === "shutdown"
                                  ? "var(--ind-warn)"
                                  : "var(--ind-ink)",
                            }}
                          >
                            {ev.source} · {ev.appName}
                          </span>
                          <span className="ind-mono text-[10.5px] text-[var(--ind-muted)]">
                            {ev.time}
                          </span>
                        </div>
                        <p className="text-[11.5px] text-[var(--ind-ink-2)] leading-snug">
                          {explainStabilityEvent(ev, en)}
                        </p>
                        <p className="text-[10.5px] text-[var(--ind-muted)] leading-relaxed truncate" title={ev.message}>
                          {ev.message}
                        </p>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Device Manager Driver Error Checker */}
        <div className="ind-mod p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="ind-head text-[var(--ind-ink)]">
                {en
                  ? "Device Manager Driver Checker"
                  : "Pengecekan Driver Perangkat (Device Manager)"}
              </h2>
              <p className="text-[11px] text-[var(--ind-muted)] mt-0.5">
                {en
                  ? "Detects hardware reporting Windows ConfigManagerErrorCode != 0."
                  : "Mendeteksi perangkat bermasalah atau driver error (ConfigManagerErrorCode != 0)."}
              </p>
            </div>
            <button
              type="button"
              onClick={() => loadDrivers(true)}
              disabled={loadingDrivers}
              className="ind-act-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] ind-mono text-[11px] font-semibold cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingDrivers ? "animate-spin" : ""}`} />
              Refresh
            </button>
          </div>
          {!driverHealth ? (
            <div className="ind-mono text-[11px] text-[var(--ind-muted)] flex items-center gap-2">
              {loadingDrivers && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {loadingDrivers
                ? en
                  ? "Scanning PnP devices..."
                  : "Memindai perangkat PnP..."
                : "-"}
            </div>
          ) : driverHealth.errorCount === 0 ? (
            <div
              className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] border-l-[3px] p-3 text-[12px] text-[var(--ind-ink-2)] flex items-center gap-2"
              style={{ borderLeftColor: "var(--ind-ok)" }}
            >
              <CheckCircle2 className="w-4 h-4 shrink-0" style={{ color: "var(--ind-ok)" }} />
              {en
                ? `All ${driverHealth.totalDevices} PnP devices are running normally with zero driver errors.`
                : `Semua ${driverHealth.totalDevices} perangkat berjalan normal tanpa error driver.`}
            </div>
          ) : (
            <div className="space-y-2">
              {driverHealth.issues.map((it, idx) => (
                <div
                  key={`${it.name}-${idx}`}
                  className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] border-l-[3px] p-3 flex flex-wrap items-center justify-between gap-2 text-[12px]"
                  style={{ borderLeftColor: "var(--ind-warn)" }}
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-[var(--ind-ink)]">{it.name}</div>
                    <div className="text-[11px] text-[var(--ind-muted)] mt-0.5">
                      {it.deviceClass} · {it.manufacturer} — {it.errorSummary}
                    </div>
                  </div>
                  <span className="ind-led-badge shrink-0">
                    <LedDot color="var(--ind-warn)" />
                    CODE {it.errorCode}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  };

  // ==================== 6. SPECS ====================
  const renderSpecsTab = () => {
    const installedRamGb = ramReport
      ? ramReport.totalPhysicalBytes / 1_073_741_824
      : snapshot
      ? snapshot.memoryTotal / 1_073_741_824
      : 0;
    const maxRamGb = hw?.ramMaxCapacityGb ?? null;
    const ramHeadroomPct =
      maxRamGb && maxRamGb > 0 ? Math.min(100, Math.round((installedRamGb / maxRamGb) * 100)) : 0;
    const canUpgradeRam = maxRamGb != null && maxRamGb > installedRamGb + 2;
    const slotsUsed = hw?.ramSlotsUsed ?? ramReport?.usedSlots ?? 0;
    const slotsTotal = hw?.ramSlotsTotal ?? ramReport?.totalSlots ?? null;
    const osFullLine = hw
      ? [hw.osName, hw.osDisplayVersion, hw.osBuild].filter(Boolean).join(" · ")
      : "";

    const renderRow = (label: string, value: React.ReactNode, mono = false) => (
      <div className="flex items-start justify-between gap-3 py-2 border-b border-[var(--ind-line)] last:border-b-0 text-[12px]">
        <span className="text-[var(--ind-muted)] shrink-0">{label}</span>
        <span
          className={`text-right text-[var(--ind-ink)] font-medium break-words min-w-0 ${
            mono ? "ind-mono" : ""
          }`}
        >
          {value}
        </span>
      </div>
    );

    const specBadge = (text: string, tone: "cyan" | "emerald" | "amber" | "slate" = "slate") => (
      <span className="ind-led-badge">
        <LedDot color={toneToVar(tone)} />
        {text.toUpperCase()}
      </span>
    );

    const gpus =
      thermalGpu && thermalGpu.gpus.length > 0
        ? thermalGpu.gpus
        : (hw?.gpu || []).map((name) => ({
            name,
            driverVersion: "",
            driverDate: null,
            driverAgeDays: null,
            isOutdated: false,
            vramMb: null,
          }));

    return (
      <div className="space-y-4">
        {/* Hero Device Identity Banner */}
        <div
          className="ind-mod p-4 border-l-[3px] flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4"
          style={{ borderLeftColor: "var(--accent-hex)" }}
        >
          <div className="flex items-start gap-3.5 min-w-0">
            <div
              className="w-11 h-11 rounded-[6px] flex items-center justify-center shrink-0 border border-[var(--ind-line-strong)] bg-[var(--ind-rail)]"
              style={{ color: "var(--accent-hex)" }}
            >
              <Laptop className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-[17px] font-bold text-[var(--ind-ink)] truncate">
                  {hw
                    ? `${hw.manufacturer} ${hw.model}`.trim() || hw.computerName
                    : en
                    ? "Loading device..."
                    : "Memuat perangkat..."}
                </h2>
                {hw?.computerName && specBadge(hw.computerName, "cyan")}
              </div>
              <p className="text-[12px] text-[var(--ind-muted)] mt-0.5 break-words">
                {osFullLine ||
                  (en ? "Reading Windows & SMBIOS identity..." : "Membaca identitas Windows & SMBIOS...")}
              </p>
              <div className="flex flex-wrap items-center gap-1.5 mt-2.5">
                {specBadge("64-bit", "slate")}
                {hw?.bootMode && specBadge(hw.bootMode, "cyan")}
                {hw?.secureBoot != null &&
                  specBadge(
                    hw.secureBoot ? "Secure Boot ON" : "Secure Boot OFF",
                    hw.secureBoot ? "emerald" : "amber"
                  )}
                {hw?.tpmPresent != null &&
                  specBadge(hw.tpmPresent ? "TPM Ready" : "TPM N/A", hw.tpmPresent ? "emerald" : "slate")}
                {hw?.virtualizationEnabled && specBadge("VT-x / AMD-V", "emerald")}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setPrivacyMask((v) => !v)}
              title={
                en
                  ? "Mask Serial Number, IPv4, and MAC address for safe screenshots"
                  : "Sensor Serial Number, IPv4, dan MAC agar aman saat screenshot"
              }
              className={`ind-act-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] ind-mono text-[11px] font-semibold cursor-pointer ${
                privacyMask ? "bg-[var(--ind-mod-2)]" : ""
              }`}
              style={
                privacyMask
                  ? { borderColor: "var(--accent-hex)", color: "var(--accent-hex)" }
                  : undefined
              }
            >
              {privacyMask ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              {en ? "Screenshot Mode" : "Mode Screenshot"}
            </button>
            <button
              type="button"
              onClick={() => loadSpecs(true)}
              disabled={loadingSpecs}
              className="ind-act-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] ind-mono text-[11px] font-semibold cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingSpecs ? "animate-spin" : ""}`} />
              Refresh
            </button>
            <button
              type="button"
              onClick={handleCopySpecs}
              disabled={!hw}
              className="ind-act-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] ind-mono text-[11px] font-semibold cursor-pointer disabled:opacity-50"
            >
              <Copy className="w-3.5 h-3.5" />
              {en ? "Copy Spec" : "Salin Spec"}
            </button>
            <button
              type="button"
              onClick={handleExportReport}
              disabled={exporting}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] ind-mono text-[11px] font-semibold text-white hover:brightness-110 transition cursor-pointer disabled:opacity-50"
              style={{ backgroundColor: "var(--accent-hex)" }}
            >
              {exporting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FileDown className="w-3.5 h-3.5" />
              )}
              {en ? "Export HTML" : "Export HTML"}
            </button>
          </div>
        </div>

        {loadingSpecs && !hw ? (
          <div className="ind-mod p-10 flex items-center justify-center gap-2 ind-mono text-[11px] text-[var(--ind-muted)]">
            <Loader2 className="w-4 h-4 animate-spin" />
            {en ? "Loading full hardware specifications..." : "Memuat spesifikasi lengkap perangkat..."}
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* 1. CPU */}
            <div className="ind-mod p-4 space-y-2.5">
              <div className="flex items-center gap-2 pb-1">
                <Cpu className="w-3.5 h-3.5" style={{ color: "var(--accent-hex)" }} />
                <h3 className="ind-head text-[var(--ind-ink)]">
                  {en ? "Processor (CPU)" : "Prosesor (CPU)"}
                </h3>
              </div>
              <p className="ind-mono text-[12px] font-semibold text-[var(--ind-ink)] bg-[var(--ind-rail)] border border-[var(--ind-line)] rounded-[6px] px-3 py-2">
                {hw?.cpu || "-"}
              </p>
              <div className="pt-0.5">
                {renderRow(
                  en ? "Cores / Threads" : "Core / Thread",
                  hw?.cpuCores && hw?.cpuThreads
                    ? `${hw.cpuCores} Core / ${hw.cpuThreads} Thread`
                    : snapshot?.cpuCores?.length
                    ? `${snapshot.physicalCores || "-"} Core / ${snapshot.cpuCores.length} Logical`
                    : "-",
                  true
                )}
                {renderRow(
                  en ? "Base Clock" : "Kecepatan Dasar",
                  hw?.cpuBaseMhz ? `${(hw.cpuBaseMhz / 1000).toFixed(2)} GHz (${hw.cpuBaseMhz} MHz)` : "-",
                  true
                )}
                {renderRow(
                  "L2 / L3 Cache",
                  hw?.cpuL2Kb || hw?.cpuL3Kb
                    ? `L2 ${hw?.cpuL2Kb ? `${(hw.cpuL2Kb / 1024).toFixed(1)} MB` : "-"} · L3 ${hw?.cpuL3Kb ? `${(hw.cpuL3Kb / 1024).toFixed(1)} MB` : "-"}`
                    : "-",
                  true
                )}
                {renderRow("Socket", hw?.cpuSocket || "-", true)}
                {renderRow(
                  en ? "Virtualization (VT-x/AMD-V)" : "Virtualisasi (VT-x/AMD-V)",
                  hw?.virtualizationEnabled == null
                    ? "-"
                    : hw.virtualizationEnabled
                    ? en
                      ? "Enabled"
                      : "Aktif"
                    : en
                    ? "Disabled"
                    : "Nonaktif"
                )}
              </div>
            </div>

            {/* 2. Graphics & Display */}
            <div className="ind-mod p-4 space-y-3">
              <div className="flex items-center gap-2">
                <Monitor className="w-3.5 h-3.5" style={{ color: "var(--accent-hex)" }} />
                <h3 className="ind-head text-[var(--ind-ink)]">
                  {en ? "Graphics & Display" : "Grafis & Layar"}
                </h3>
              </div>
              <div className="space-y-2">
                {gpus.length === 0 ? (
                  <p className="text-[12px] text-[var(--ind-muted)]">-</p>
                ) : (
                  gpus.map((g, idx) => {
                    const isIntegrated = /intel.*uhd|intel.*iris|radeon\(tm\) graphics|basic display/i.test(
                      g.name
                    );
                    return (
                      <div
                        key={`${g.name}-${idx}`}
                        className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-3 space-y-1.5 text-[12px]"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="font-semibold text-[var(--ind-ink)] leading-snug">
                            {g.name}
                          </span>
                          {specBadge(
                            isIntegrated ? "iGPU" : "dGPU / Adapter",
                            isIntegrated ? "slate" : "cyan"
                          )}
                        </div>
                        <div className="flex flex-wrap gap-x-3 gap-y-0.5 ind-mono text-[11px] text-[var(--ind-muted)]">
                          {g.vramMb != null && g.vramMb > 0 && (
                            <span>VRAM {(g.vramMb / 1024).toFixed(1)} GB</span>
                          )}
                          {g.driverVersion && <span>Driver {g.driverVersion}</span>}
                          {g.driverDate && <span>{g.driverDate}</span>}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
              {thermalGpu && thermalGpu.displays.length > 0 && (
                <div className="pt-2.5 border-t border-[var(--ind-line)] space-y-1.5">
                  <p className="ind-head text-[9.5px]">{en ? "Active Displays" : "Layar Aktif"}</p>
                  {thermalGpu.displays.map((disp, idx) => (
                    <div
                      key={`${disp.adapterName}-${idx}`}
                      className="flex items-center justify-between gap-2 text-[12px]"
                    >
                      <span className="text-[var(--ind-ink-2)] truncate">{disp.adapterName}</span>
                      <span
                        className="ind-mono font-semibold shrink-0"
                        style={{ color: "var(--accent-hex)" }}
                      >
                        {disp.width}×{disp.height} @ {disp.currentRefreshHz} Hz
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* 3. Memory & Upgrade Capacity */}
            <div className="ind-mod p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <MemoryStick className="w-3.5 h-3.5" style={{ color: "var(--ind-ok)" }} />
                  <h3 className="ind-head text-[var(--ind-ink)]">
                    {en ? "Memory (RAM) & Upgrade Capacity" : "Memori (RAM) & Kapasitas Upgrade"}
                  </h3>
                </div>
                {ramReport?.channelMode && specBadge(ramReport.channelMode, "emerald")}
              </div>
              <div>
                {renderRow(en ? "Installed RAM" : "RAM Terpasang", hw?.ramSummary || "-")}
                {renderRow(
                  en ? "Slots Used" : "Slot Terpakai",
                  slotsTotal ? `${slotsUsed} / ${slotsTotal}` : `${slotsUsed}`,
                  true
                )}
                {renderRow(
                  en ? "Max Supported Capacity" : "Kapasitas Maksimum",
                  maxRamGb ? `${maxRamGb} GB` : "-",
                  true
                )}
              </div>
              {maxRamGb != null && maxRamGb > 0 && (
                <div className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-3 space-y-2">
                  <div className="flex justify-between gap-2 text-[11px]">
                    <span className="text-[var(--ind-muted)]">
                      {en ? "Upgrade headroom" : "Ruang upgrade RAM"}
                    </span>
                    <span className="ind-mono font-semibold text-[var(--ind-ink)]">
                      {installedRamGb.toFixed(0)} / {maxRamGb} GB
                    </span>
                  </div>
                  <SegmentedBar
                    percent={ramHeadroomPct}
                    segments={20}
                    height={8}
                    tone="neutral"
                    capAccent
                  />
                  <p className="text-[11px] text-[var(--ind-muted)]">
                    {canUpgradeRam
                      ? en
                        ? `Up to ~${Math.max(0, Math.round(maxRamGb - installedRamGb))} GB additional RAM supported by chipset.`
                        : `Chipset mendukung tambahan hingga ~${Math.max(0, Math.round(maxRamGb - installedRamGb))} GB RAM.`
                      : en
                      ? "Already at maximum supported capacity."
                      : "Sudah berada pada kapasitas maksimum."}
                  </p>
                </div>
              )}
              {ramReport && ramReport.slots.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {ramReport.slots.map((slot, idx) => (
                    <span
                      key={`${slot.deviceLocator}-${idx}`}
                      className="px-2.5 py-1 rounded-[4px] bg-[var(--ind-rail)] border border-[var(--ind-line)] ind-mono text-[11px] text-[var(--ind-ink-2)]"
                    >
                      {slot.deviceLocator}: {(slot.capacityBytes / 1_073_741_824).toFixed(0)} GB{" "}
                      {slot.memoryType}
                      {slot.speedMhz ? ` ${slot.speedMhz} MT/s` : ""}
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* 4. Storage Drives */}
            <div className="ind-mod p-4 space-y-3">
              <div className="flex items-center gap-2">
                <HardDrive className="w-3.5 h-3.5" style={{ color: "var(--ind-warn)" }} />
                <h3 className="ind-head text-[var(--ind-ink)]">
                  {en ? "Storage Drives" : "Penyimpanan (Storage)"}
                </h3>
              </div>
              {disksHealth.length === 0 ? (
                <p className="text-[12px] text-[var(--ind-muted)]">
                  {en ? "No physical disk data available." : "Data disk fisik belum tersedia."}
                </p>
              ) : (
                <div className="space-y-2">
                  {disksHealth.map((d, idx) => (
                    <div
                      key={`${d.friendlyName}-${idx}`}
                      className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-3 flex items-center justify-between gap-3 text-[12px]"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-[var(--ind-ink)] truncate">
                          {d.friendlyName}
                        </p>
                        <p className="ind-mono text-[11px] text-[var(--ind-muted)] mt-0.5">
                          {d.mediaType} · {d.busType} · {d.sizeGb.toFixed(1)} GB
                          {d.temperatureC != null ? ` · ${formatTemp(d.temperatureC, tempUnit)}` : ""}
                        </p>
                      </div>
                      {specBadge(
                        d.healthStatus,
                        d.healthStatus.toLowerCase().includes("healthy") ? "emerald" : "amber"
                      )}
                    </div>
                  ))}
                </div>
              )}
              {snapshot && snapshot.disks.length > 0 && (
                <div className="pt-2.5 border-t border-[var(--ind-line)] space-y-1.5">
                  <p className="ind-head text-[9.5px]">
                    {en ? "Mounted Volumes" : "Partisi Terpasang"}
                  </p>
                  {snapshot.disks.map((vol) => (
                    <div key={vol.mountPoint} className="flex items-center justify-between text-[12px]">
                      <span className="ind-mono text-[var(--ind-ink-2)]">
                        {vol.mountPoint} {vol.fileSystem ? `(${vol.fileSystem})` : ""}
                      </span>
                      <span className="ind-mono font-medium text-[var(--ind-ink)]">
                        {formatBytes(vol.availableSpace)} {en ? "free" : "kosong"} /{" "}
                        {formatBytes(vol.totalSpace)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* 5. Motherboard & BIOS */}
            <div className="ind-mod p-4 space-y-2">
              <div className="flex items-center gap-2 pb-1">
                <ShieldCheck className="w-3.5 h-3.5" style={{ color: "var(--accent-hex)" }} />
                <h3 className="ind-head text-[var(--ind-ink)]">Motherboard & BIOS</h3>
              </div>
              <div>
                {renderRow("Motherboard", hw?.motherboard || "-")}
                {renderRow("BIOS", hw?.bios || "-", true)}
                {renderRow(
                  en ? "BIOS Release Date" : "Tanggal Rilis BIOS",
                  hw?.biosReleaseDate || "-",
                  true
                )}
                {renderRow(en ? "Boot Mode" : "Mode Boot", hw?.bootMode || "-", true)}
                {renderRow(
                  "Secure Boot / TPM",
                  `${
                    hw?.secureBoot == null ? "-" : hw.secureBoot ? "ON" : "OFF"
                  } · ${hw?.tpmPresent == null ? "TPM -" : hw.tpmPresent ? "TPM Ready" : "No TPM"}`,
                  true
                )}
                {renderRow(
                  en ? "Serial Number" : "Nomor Seri",
                  hw?.serialNumber ? (
                    <span
                      className={privacyMask ? "tracking-wider font-semibold" : ""}
                      style={privacyMask ? { color: "var(--ind-warn)" } : undefined}
                    >
                      {maskSensitive(hw.serialNumber)}
                    </span>
                  ) : (
                    "-"
                  ),
                  true
                )}
              </div>
            </div>

            {/* 6. OS, Network & Audio */}
            <div className="ind-mod p-4 space-y-2">
              <div className="flex items-center gap-2 pb-1">
                <Wifi className="w-3.5 h-3.5" style={{ color: "var(--ind-ok)" }} />
                <h3 className="ind-head text-[var(--ind-ink)]">
                  {en ? "OS, Network & Audio" : "OS, Jaringan & Audio"}
                </h3>
              </div>
              <div>
                {renderRow(en ? "Operating System" : "Sistem Operasi", hw?.osName || "-")}
                {renderRow(
                  en ? "Version / Build" : "Versi / Build",
                  [hw?.osDisplayVersion, hw?.osBuild].filter(Boolean).join(" · ") || "-",
                  true
                )}
                {renderRow(
                  en ? "Install Date" : "Tanggal Install",
                  hw?.osInstallDate || "-",
                  true
                )}
                {renderRow(
                  "Uptime",
                  snapshot ? formatUptime(snapshot.uptimeSecs, language) : "-",
                  true
                )}
                {renderRow(
                  en ? "Local IPv4" : "IPv4 Lokal",
                  hw && hw.ipv4Addresses.length > 0 ? (
                    <span
                      className={privacyMask ? "tracking-wider font-semibold" : ""}
                      style={privacyMask ? { color: "var(--ind-warn)" } : undefined}
                    >
                      {maskSensitive(hw.ipv4Addresses.join(", "))}
                    </span>
                  ) : (
                    "-"
                  ),
                  true
                )}
                {renderRow(
                  en ? "Active MAC" : "MAC Aktif",
                  hw?.macAddresses && hw.macAddresses.length > 0 ? (
                    <span
                      className={privacyMask ? "tracking-wider font-semibold" : ""}
                      style={privacyMask ? { color: "var(--ind-warn)" } : undefined}
                    >
                      {maskSensitive(hw.macAddresses.join(", "))}
                    </span>
                  ) : (
                    "-"
                  ),
                  true
                )}
              </div>
              {hw?.audioDevices && hw.audioDevices.length > 0 && (
                <div className="pt-2.5 border-t border-[var(--ind-line)] space-y-1">
                  <div className="flex items-center gap-1.5 ind-head text-[9.5px]">
                    <Volume2 className="w-3 h-3" />
                    {en ? "Audio Devices" : "Perangkat Audio"}
                  </div>
                  <p className="text-[12px] text-[var(--ind-ink-2)] leading-relaxed">
                    {hw.audioDevices.join(" · ")}
                  </p>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-5 pb-6">
      {renderTabBar()}
      {activeTab === "battery" && renderBatteryTab()}
      {activeTab === "ssd" && renderSsdTab()}
      {activeTab === "ram" && renderRamTab()}
      {activeTab === "thermal" && renderThermalGpuTab()}
      {activeTab === "stability" && renderStabilityTab()}
      {activeTab === "specs" && renderSpecsTab()}
    </div>
  );
};
