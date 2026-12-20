import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  BatteryCharging,
  CheckCircle2,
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
  StabilityHealthReport,
  SystemSnapshot,
  TempUnit,
  ThermalGpuHealthReport,
  WakeLockReport,
} from "../types";
import { formatBytes, formatSpeed, formatTemp, formatUptime } from "../utils/format";

export type HardwareTab = "battery" | "ssd" | "ram" | "thermal" | "stability" | "specs";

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
        <div className="h-[110px] flex items-center justify-center text-xs text-slate-500">
          {en
            ? "Reading live wattage from Windows Battery API..."
            : "Membaca data daya watt dari Windows Battery API..."}
        </div>
      );
    }
    const series = wattHistory.length === 1 ? [wattHistory[0], wattHistory[0]] : wattHistory;
    const width = 620;
    const height = 110;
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
    const stroke = isAllZero ? "#3b82f6" : isCharging ? "#10b981" : "#f59e0b";
    const last = pts[pts.length - 1];

    return (
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-[110px] overflow-visible">
        <defs>
          <linearGradient id="mydeviceWattGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={stroke} stopOpacity="0.26" />
            <stop offset="100%" stopColor={stroke} stopOpacity="0.02" />
          </linearGradient>
        </defs>
        <line
          x1={padX}
          y1={height - padY}
          x2={width - padX}
          y2={height - padY}
          stroke="currentColor"
          strokeOpacity="0.14"
          strokeWidth="1"
        />
        <line
          x1={padX}
          y1={height / 2}
          x2={width - padX}
          y2={height / 2}
          stroke="currentColor"
          strokeOpacity="0.1"
          strokeDasharray="4 4"
          strokeWidth="1"
        />
        {!isAllZero && <path d={areaD} fill="url(#mydeviceWattGrad)" />}
        <path
          d={lineD}
          fill="none"
          stroke={stroke}
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx={last.x} cy={last.y} r="4.2" fill={stroke} />
        <text x={padX} y="12" fill="currentColor" fillOpacity="0.6" fontSize="11">
          {maxV.toFixed(0)} W
        </text>
        <text
          x={width - padX}
          y={height - 2}
          textAnchor="end"
          fill="currentColor"
          fillOpacity="0.6"
          fontSize="11"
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
      const badDisk = disksHealth.some(
        (d) =>
          !d.healthStatus.toLowerCase().includes("health") ||
          (d.mediaErrors != null && d.mediaErrors > 0)
      );
      const highWear = disksHealth.some((d) => (d.wearPercent ?? 0) >= 80);
      if (badDisk) score -= 20;
      else if (highWear) score -= 10;
      const firstWear = disksHealth[0]?.wearPercent;
      pills.push({
        label: badDisk
          ? en
            ? "SSD Alert"
            : "SSD Peringatan"
          : firstWear != null
          ? `SSD ${Math.max(0, 100 - firstWear)}%`
          : en
          ? "SSD Healthy"
          : "SSD Sehat",
        tab: "ssd",
        tone: badDisk ? "rose" : highWear ? "amber" : "emerald",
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
    const scoreHex =
      unified.finalScore >= 85 ? "#10b981" : unified.finalScore >= 65 ? "#f59e0b" : "#ef4444";
    return (
    <div className="space-y-3">
      <div>
        <h1 className="text-xl font-bold text-slate-50 tracking-tight">Hardware Health</h1>
        <p className="text-xs text-slate-400 mt-0.5">
          {en
            ? "Comprehensive diagnostics for battery, storage, memory, thermals, GPU/display, stability, and specs."
            : "Diagnostik lengkap baterai, SSD/HDD, RAM, suhu & GPU/layar, stabilitas sistem, dan spesifikasi."}
        </p>
      </div>

      {/* Unified Hardware Health Score Banner */}
      <div className="rounded-2xl bg-gradient-to-br from-blue-500/10 via-slate-900 to-emerald-500/10 border border-blue-500/25 p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-[200px]">
          <div
            className="w-12 h-12 rounded-full flex items-center justify-center shrink-0"
            style={{
              background: `conic-gradient(${scoreHex} 0% ${unified.finalScore}%, rgba(30,41,59,0.7) ${unified.finalScore}% 100%)`,
            }}
          >
            <div className="w-9 h-9 rounded-full bg-slate-950 flex items-center justify-center text-sm font-bold text-slate-100 tabular-nums">
              {unified.finalScore}
            </div>
          </div>
          <div>
            <div className="text-xs font-bold text-slate-100">
              {en ? "Device Health Score:" : "Skor Kesehatan Perangkat:"}{" "}
              <span style={{ color: scoreHex }}>{unified.verdict}</span>
            </div>
            <p className="text-[10.5px] text-slate-400 mt-0.5">
              {driverHealth && driverHealth.errorCount > 0
                ? en
                  ? `${driverHealth.errorCount} device driver error(s) found in Device Manager.`
                  : `Ditemukan ${driverHealth.errorCount} error driver perangkat di Device Manager.`
                : en
                ? "Click any status pill to jump straight to its diagnostic panel."
                : "Klik pill status di samping untuk langsung membuka panel diagnostiknya."}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {unified.pills.map((pill) => {
            const cls =
              pill.tone === "emerald"
                ? "bg-emerald-500/12 text-emerald-400 border-emerald-500/30"
                : pill.tone === "amber"
                ? "bg-amber-500/12 text-amber-300 border-amber-500/30"
                : pill.tone === "rose"
                ? "bg-rose-500/12 text-rose-300 border-rose-500/30"
                : "bg-slate-950 text-slate-300 border-slate-800";
            return (
              <button
                key={pill.label}
                type="button"
                onClick={() => setActiveTab(pill.tab)}
                className={`px-2.5 py-1 rounded-full text-[10.5px] font-semibold border cursor-pointer hover:brightness-110 transition ${cls}`}
              >
                {pill.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5 p-1 rounded-xl bg-slate-900 border border-slate-800">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer ${
                active
                  ? "bg-slate-800 text-slate-50 font-semibold border border-slate-700"
                  : "text-slate-400 hover:text-slate-100 hover:bg-slate-800/40 border border-transparent"
              }`}
            >
              <Icon
                className="w-3.5 h-3.5 shrink-0"
                style={active ? { color: "var(--accent-hex)" } : undefined}
              />
              <span>{tab.label}</span>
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
    const formatEst = (m: number) => {
      const h = Math.floor(m / 60);
      const rem = m % 60;
      return en ? `${h}h ${rem}m` : `${h}j ${rem}m`;
    };
    const healthColor =
      battery?.healthPercent == null
        ? "text-slate-300"
        : battery.healthPercent >= 80
        ? "text-emerald-400"
        : battery.healthPercent >= 60
        ? "text-amber-400"
        : "text-rose-400";
    const chargeBarPct =
      battery?.designCapacityMwh && battery.remainingCapacityMwh
        ? Math.min(100, Math.round((battery.remainingCapacityMwh / battery.designCapacityMwh) * 100))
        : battery?.chargePercent ?? 0;

    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {battery?.hasBattery && (
              <span
                className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                  isAcBypass
                    ? "bg-cyan-500/15 text-cyan-300 border-cyan-500/35"
                    : isCharging
                    ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/35"
                    : "bg-amber-500/15 text-amber-400 border-amber-500/35"
                }`}
              >
                {isAcBypass
                  ? en
                    ? "AC Bypass / Conservation"
                    : "AC Bypass / Conservation"
                  : isCharging
                  ? en
                    ? "Charging (AC)"
                    : "Mengisi Daya (AC)"
                  : en
                  ? "On Battery"
                  : "Mode Baterai"}
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => loadBattery(true, true)}
              disabled={loadingBattery}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs font-medium text-slate-200 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingBattery ? "animate-spin" : ""}`} />
              Refresh
            </button>
            <button
              onClick={handleGenerateBatteryReport}
              disabled={generatingBatReport}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-xs font-semibold text-white cursor-pointer"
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
          <div className="rounded-2xl bg-slate-900/75 border border-slate-800 p-5 text-xs text-slate-300">
            {en
              ? "No internal battery detected (running on AC desktop power). Power Plan and Wake-Lock Detective remain available below."
              : "Perangkat ini tidak memiliki baterai internal (daya AC / Desktop). Pengatur Power Plan dan Wake-Lock Detective tetap bisa dipakai di bawah."}
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-4">
                <p className="text-[11px] text-slate-400">
                  {en ? "Battery Level" : "Level Baterai"}
                </p>
                <p className="text-2xl font-bold text-slate-100 tabular-nums mt-1">
                  {battery
                    ? `${battery.chargePercent}%`
                    : snapshot?.battery
                    ? `${snapshot.battery.percent}%`
                    : "-"}
                </p>
                <p className="text-[11px] text-slate-400 mt-1 tabular-nums">
                  {estMins != null
                    ? en
                      ? `${isCharging ? "Full in" : "Est. left"} ~${formatEst(estMins)}`
                      : `${isCharging ? "Penuh" : "Sisa"} ±${formatEst(estMins)}`
                    : battery?.status || "-"}
                </p>
              </div>
              <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-4">
                <p className="text-[11px] text-slate-400">
                  {en ? "Battery Health" : "Kesehatan Baterai"}
                </p>
                <p className={`text-2xl font-bold tabular-nums mt-1 ${healthColor}`}>
                  {battery?.healthPercent != null ? `${battery.healthPercent.toFixed(1)}%` : "N/A"}
                </p>
                <p className="text-[11px] text-slate-400 mt-1 tabular-nums">
                  {wearPct != null
                    ? `${en ? "Wear" : "Aus"} ${wearPct.toFixed(1)}%`
                    : en
                    ? "Run as Admin for full capacity"
                    : "Buka Admin untuk info kapasitas"}
                </p>
              </div>
              <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-4">
                <p className="text-[11px] text-slate-400">
                  {en ? "Live Power Draw" : "Daya Saat Ini (Live)"}
                </p>
                <p
                  className={`text-2xl font-bold tabular-nums mt-1 ${
                    isAcBypass
                      ? "text-cyan-300"
                      : isCharging
                      ? "text-emerald-400"
                      : "text-amber-400"
                  }`}
                >
                  {drainWatts != null
                    ? `${isAcBypass ? "" : isCharging && drainWatts > 0 ? "+" : !isCharging && drainWatts > 0 ? "-" : ""}${Math.abs(drainWatts).toFixed(1)} W`
                    : "-"}
                </p>
                <p className="text-[11px] text-slate-400 mt-1 tabular-nums">
                  {en ? "Voltage" : "Voltase"}:{" "}
                  {battery?.voltageMv != null
                    ? `${(battery.voltageMv / 1000).toFixed(2)} V (${battery.voltageMv} mV)`
                    : "-"}
                </p>
              </div>
              <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-4">
                <p className="text-[11px] text-slate-400">Cycle Count</p>
                <p className="text-2xl font-bold text-slate-100 tabular-nums mt-1">
                  {battery?.cycleCount != null ? battery.cycleCount : "-"}
                </p>
                <p className="text-[11px] text-slate-400 mt-1">
                  {en ? "Recorded charge cycles" : "Siklus pengisian tercatat"}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <div className="lg:col-span-2 rounded-2xl bg-slate-900/75 border border-slate-800/80 p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-bold text-slate-100">
                      {en ? "Live Power Draw / Charge Rate" : "Grafik Daya Watt (Live)"}
                    </h2>
                    <p className="text-[11px] text-slate-400">
                      {en
                        ? "Static capacity cached so 3s live polling stays lightweight."
                        : "Kapasitas statis di-cache agar polling 3 detik tetap super ringan."}
                    </p>
                  </div>
                  {drainWatts != null && (
                    <span
                      className={`px-2 py-0.5 rounded-md text-xs font-semibold tabular-nums border ${
                        isAcBypass
                          ? "bg-cyan-500/15 text-cyan-300 border-cyan-500/35"
                          : isCharging
                          ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/35"
                          : "bg-amber-500/15 text-amber-400 border-amber-500/35"
                      }`}
                    >
                      {Math.abs(drainWatts).toFixed(1)} W
                    </span>
                  )}
                </div>
                <div className="rounded-xl bg-slate-950/70 border border-slate-800/80 p-3 text-slate-400">
                  {renderWattSparkline()}
                </div>
                {isAcBypass && (
                  <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3 flex items-start gap-2 text-xs text-slate-300">
                    <Info className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
                    <span>
                      {en
                        ? "AC Bypass / Conservation Mode is active (0.0 W flowing into or out of the battery). The chart will move automatically when charging or unplugged."
                        : "Mode AC Bypass / Conservation aktif — daya baterai 0.0 W (tidak sedang mengisi atau terkuras). Grafik akan otomatis bergerak saat mengisi daya atau charger dicabut."}
                    </span>
                  </div>
                )}
              </div>

              <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-5 space-y-4">
                <h2 className="text-sm font-bold text-slate-100">
                  {en ? "Cell Capacity Breakdown" : "Detail Kapasitas Sel"}
                </h2>
                <div className="space-y-3 text-xs">
                  <div>
                    <div className="flex justify-between mb-1">
                      <span className="text-slate-400">Design Capacity</span>
                      <span className="font-mono text-slate-200 tabular-nums">
                        {battery?.designCapacityMwh != null
                          ? `${battery.designCapacityMwh.toLocaleString()} mWh`
                          : "-"}
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-950 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-slate-600/70"
                        style={{ width: battery?.designCapacityMwh ? "100%" : "0%" }}
                      />
                    </div>
                  </div>
                  <div>
                    <div className="flex justify-between mb-1">
                      <span className="text-slate-400">Full Charge Capacity</span>
                      <span className="font-mono text-slate-200 tabular-nums">
                        {battery?.fullChargeCapacityMwh != null
                          ? `${battery.fullChargeCapacityMwh.toLocaleString()} mWh`
                          : "-"}
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-950 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-emerald-500"
                        style={{ width: `${Math.min(100, battery?.healthPercent ?? 0)}%` }}
                      />
                    </div>
                  </div>
                  <div>
                    <div className="flex justify-between mb-1">
                      <span className="text-slate-400">
                        {en ? "Remaining Charge" : "Sisa Kapasitas"}
                      </span>
                      <span className="font-mono text-slate-200 tabular-nums">
                        {battery?.remainingCapacityMwh != null
                          ? `${battery.remainingCapacityMwh.toLocaleString()} mWh`
                          : "-"}
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-950 overflow-hidden">
                      <div
                        className="h-full rounded-full"
                        style={{ width: `${chargeBarPct}%`, backgroundColor: "var(--accent-hex)" }}
                      />
                    </div>
                  </div>
                </div>
                <div className="pt-3 border-t border-slate-800/80 text-xs flex justify-between gap-2">
                  <span className="text-slate-400">{en ? "Battery Name" : "Nama Baterai"}</span>
                  <span className="font-medium text-slate-200 truncate">{battery?.name || "-"}</span>
                </div>
              </div>
            </div>
          </>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-5 space-y-3">
            <div className="flex items-center gap-2">
              <Power className="w-4 h-4 text-cyan-400" />
              <h2 className="text-sm font-bold text-slate-100">
                {en ? "Windows Power Plan" : "Power Plan Windows"}
              </h2>
            </div>
            <div className="space-y-2">
              {powerPlans.length === 0 ? (
                <p className="text-xs text-slate-500">
                  {en ? "Loading power plans..." : "Memuat Power Plan..."}
                </p>
              ) : (
                powerPlans.map((plan) => (
                  <button
                    key={plan.guid}
                    onClick={() => handleSwitchPowerPlan(plan.guid)}
                    disabled={switchingPlan === plan.guid}
                    className={`w-full text-left px-3.5 py-2.5 rounded-xl border text-xs flex items-center justify-between gap-2 transition cursor-pointer ${
                      plan.isActive
                        ? "bg-cyan-500/12 border-cyan-500/40 text-slate-100 font-semibold"
                        : "bg-slate-950/60 border-slate-800 text-slate-300 hover:bg-slate-800/60"
                    }`}
                  >
                    <span className="truncate">{plan.name}</span>
                    {plan.isActive && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-cyan-500/20 text-cyan-300 border border-cyan-500/35 shrink-0">
                        {en ? "Active" : "Aktif"}
                      </span>
                    )}
                  </button>
                ))
              )}
            </div>
          </div>

          <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Moon className="w-4 h-4 text-amber-400" />
                <h2 className="text-sm font-bold text-slate-100">
                  Insomnia / Wake-Lock Detective
                </h2>
              </div>
              <button
                onClick={handleScanWakeLocks}
                disabled={loadingWakeLocks}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 cursor-pointer"
              >
                {loadingWakeLocks ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                {wakeLocks ? (en ? "Rescan" : "Scan Ulang") : en ? "Scan" : "Pindai"}
              </button>
            </div>
            <p className="text-xs text-slate-400">
              {en
                ? "Checks powercfg /requests to find apps or drivers preventing your PC from sleeping."
                : "Mengecek powercfg /requests untuk menemukan aplikasi atau driver yang bikin laptop gagal tidur."}
            </p>
            {wakeLocks ? (
              wakeLocks.requiresAdmin ? (
                <div className="rounded-xl p-3 bg-amber-500/10 border border-amber-500/30 text-xs text-amber-300">
                  {wakeLocks.message}
                </div>
              ) : wakeLocks.entries.length === 0 ? (
                <div className="rounded-xl p-3 bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-300 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{wakeLocks.message}</span>
                </div>
              ) : (
                <div className="space-y-2 max-h-56 overflow-y-auto">
                  {wakeLocks.entries.map((entry, idx) => (
                    <div
                      key={`${entry.category}-${entry.name}-${idx}`}
                      className="rounded-xl bg-slate-950/70 border border-slate-800 p-3 flex items-start justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-mono font-semibold text-slate-100 truncate">
                          {entry.name}
                        </p>
                        <p className="text-[11px] text-slate-400 mt-0.5">
                          {entry.reason || entry.path}
                        </p>
                      </div>
                      <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/30 shrink-0">
                        {entry.category}
                      </span>
                    </div>
                  ))}
                </div>
              )
            ) : (
              <div className="rounded-xl p-3 bg-slate-950/60 border border-slate-800 text-xs text-slate-500">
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
          const h = 64;
          const minHp = Math.max(0, Math.min(...hist.map((p) => p.healthPercent)) - 5);
          const maxHp = Math.min(100, Math.max(...hist.map((p) => p.healthPercent)) + 2);
          const span = Math.max(5, maxHp - minHp);
          const pts = (hist.length === 1 ? [hist[0], hist[0]] : hist).map((p, i, arr) => {
            const x = 10 + (i / Math.max(1, arr.length - 1)) * (w - 20);
            const y = h - 10 - ((p.healthPercent - minHp) / span) * (h - 20);
            return `${x.toFixed(1)},${y.toFixed(1)}`;
          });
          return (
            <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-bold text-slate-100">
                    {en ? "Battery Wear History (Local)" : "Riwayat Kesehatan Baterai (Lokal)"}
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    {hist.length === 1
                      ? en
                        ? `Baseline recorded on ${first.date} (${first.healthPercent.toFixed(1)}%).`
                        : `Data awal tercatat pada ${first.date} (${first.healthPercent.toFixed(1)}%).`
                      : `${first.date} → ${last.date} · ${hist.length} ${en ? "day(s)" : "hari"}`}
                  </p>
                </div>
                <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-emerald-500/12 border border-emerald-500/30 text-emerald-400 tabular-nums">
                  {last.healthPercent.toFixed(1)}%
                  {hist.length > 1 ? ` (${delta >= 0 ? "+" : ""}${delta}%)` : ""}
                </span>
              </div>
              <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-16 rounded-lg bg-slate-950/70 border border-slate-800/80">
                <polyline
                  fill="none"
                  stroke="#10b981"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={pts.join(" ")}
                />
              </svg>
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
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs font-medium text-slate-200 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loadingDisks ? "animate-spin" : ""}`} />
          Refresh S.M.A.R.T.
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-4 flex items-center justify-between">
          <div>
            <p className="text-[11px] text-slate-400">
              {en ? "Live Disk Read" : "Kecepatan Baca (Live)"}
            </p>
            <p className="text-xl font-bold text-cyan-300 tabular-nums mt-0.5">
              {formatSpeed(snapshot?.diskReadBytesPerSec ?? 0)}
            </p>
          </div>
          <Activity className="w-5 h-5 text-cyan-400/70" />
        </div>
        <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-4 flex items-center justify-between">
          <div>
            <p className="text-[11px] text-slate-400">
              {en ? "Live Disk Write" : "Kecepatan Tulis (Live)"}
            </p>
            <p className="text-xl font-bold text-emerald-400 tabular-nums mt-0.5">
              {formatSpeed(snapshot?.diskWriteBytesPerSec ?? 0)}
            </p>
          </div>
          <Activity className="w-5 h-5 text-emerald-400/70" />
        </div>
      </div>

      {loadingDisks && disksHealth.length === 0 ? (
        <div className="rounded-2xl bg-slate-900/75 border border-slate-800 p-8 flex items-center justify-center gap-2 text-xs text-slate-400">
          <Loader2 className="w-4 h-4 animate-spin" />
          {en ? "Reading S.M.A.R.T. sensors..." : "Membaca sensor S.M.A.R.T..."}
        </div>
      ) : disksHealth.length === 0 ? (
        <div className="rounded-2xl bg-slate-900/75 border border-slate-800 p-6 text-xs text-slate-400">
          {en
            ? "No S.M.A.R.T. physical disks reported. Try running MyDevice as Administrator."
            : "Data S.M.A.R.T. tidak ditemukan. Coba jalankan MyDevice sebagai Admin."}
        </div>
      ) : (
        <div className="space-y-4">
          {disksHealth.map((d, idx) => {
            const healthy = d.healthStatus.toLowerCase().includes("healthy");
            const temp = d.temperatureC;
            const tempPct = temp != null ? Math.min(100, Math.round((temp / 85) * 100)) : 0;
            const tempColor =
              temp == null
                ? "text-slate-300"
                : temp >= 65
                ? "text-rose-400"
                : temp >= 52
                ? "text-amber-400"
                : "text-emerald-400";
            const tempBarBg =
              temp == null
                ? "bg-slate-600"
                : temp >= 65
                ? "bg-rose-500"
                : temp >= 52
                ? "bg-amber-500"
                : "bg-emerald-500";
            const lifeLeft = d.wearPercent != null ? Math.max(0, 100 - d.wearPercent) : null;

            return (
              <div
                key={`${d.friendlyName}-${idx}`}
                className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-5 space-y-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2 py-0.5 rounded-md bg-slate-950 border border-slate-800 text-[11px] font-semibold text-slate-300">
                        Disk {idx}
                      </span>
                      <h2 className="text-base font-bold text-slate-100">{d.friendlyName}</h2>
                    </div>
                    <p className="text-xs text-slate-400 mt-1">
                      {d.mediaType} · {d.busType} · {d.sizeGb.toFixed(1)} GB
                    </p>
                  </div>
                  <span
                    className={`px-2.5 py-1 rounded-full text-xs font-semibold border ${
                      healthy
                        ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/35"
                        : "bg-amber-500/15 text-amber-400 border-amber-500/35"
                    }`}
                  >
                    {d.healthStatus}
                    {lifeLeft != null ? ` · ${lifeLeft}%` : ""}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 text-xs">
                  <div className="rounded-xl bg-slate-950/70 border border-slate-800/80 p-3">
                    <p className="text-[11px] text-slate-400">{en ? "Temperature" : "Suhu"}</p>
                    <p className={`text-lg font-bold tabular-nums mt-0.5 ${tempColor}`}>
                      {temp != null ? formatTemp(temp, tempUnit) : "-"}
                    </p>
                  </div>
                  <div className="rounded-xl bg-slate-950/70 border border-slate-800/80 p-3">
                    <p className="text-[11px] text-slate-400">Wear Level</p>
                    <p className="text-lg font-bold text-cyan-300 tabular-nums mt-0.5">
                      {d.wearPercent != null ? `${d.wearPercent}%` : "-"}
                    </p>
                  </div>
                  <div className="rounded-xl bg-slate-950/70 border border-slate-800/80 p-3">
                    <p className="text-[11px] text-slate-400">
                      {en ? "Power-On Hours" : "Jam Nyala"}
                    </p>
                    <p className="text-lg font-bold text-slate-100 tabular-nums mt-0.5">
                      {d.powerOnHours != null ? `${d.powerOnHours.toLocaleString()}h` : "-"}
                    </p>
                  </div>
                  <div className="rounded-xl bg-slate-950/70 border border-slate-800/80 p-3">
                    <p className="text-[11px] text-slate-400">Read Errors</p>
                    <p className="text-lg font-bold text-slate-100 tabular-nums mt-0.5">
                      {d.readErrors != null ? d.readErrors : "-"}
                    </p>
                  </div>
                  <div className="rounded-xl bg-slate-950/70 border border-slate-800/80 p-3">
                    <p className="text-[11px] text-slate-400">Write Errors</p>
                    <p className="text-lg font-bold text-slate-100 tabular-nums mt-0.5">
                      {d.writeErrors != null ? d.writeErrors : "-"}
                    </p>
                  </div>
                </div>

                {temp != null && (
                  <div className="rounded-xl bg-slate-950/70 border border-slate-800/80 p-3 space-y-1.5">
                    <div className="flex justify-between text-[11px]">
                      <span className="text-slate-400">
                        {en
                          ? `Thermal indicator (safe < ${formatTemp(65, tempUnit)})`
                          : `Indikator termal (aman < ${formatTemp(65, tempUnit)})`}
                      </span>
                      <span className="font-mono font-semibold text-slate-200 tabular-nums">
                        {formatTemp(temp, tempUnit)} / {formatTemp(85, tempUnit)}
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-900 overflow-hidden">
                      <div className={`h-full rounded-full ${tempBarBg}`} style={{ width: `${tempPct}%` }} />
                    </div>
                  </div>
                )}

                {/* NVMe Deep S.M.A.R.T. Panel */}
                {(d.totalBytesWritten != null ||
                  d.totalBytesRead != null ||
                  d.availableSparePercent != null ||
                  d.unsafeShutdowns != null ||
                  d.mediaErrors != null ||
                  d.trimEnabled != null) && (
                  <div className="rounded-xl bg-slate-950/70 border border-slate-800/80 p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-semibold text-slate-200">
                        {en ? "Deep S.M.A.R.T. (Native Win32)" : "Deep S.M.A.R.T. (Native Win32)"}
                      </span>
                      {d.trimEnabled != null && (
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                            d.trimEnabled
                              ? "bg-emerald-500/12 text-emerald-400 border-emerald-500/30"
                              : "bg-amber-500/12 text-amber-300 border-amber-500/30"
                          }`}
                        >
                          TRIM: {d.trimEnabled ? (en ? "Active" : "Aktif") : en ? "Off" : "Nonaktif"}
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-[11px]">
                      <div>
                        <span className="text-slate-500 block">TBW (Written)</span>
                        <span className="font-mono font-semibold text-cyan-300">
                          {d.totalBytesWritten != null ? formatBytes(d.totalBytesWritten) : "-"}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500 block">{en ? "Total Read" : "Total Baca"}</span>
                        <span className="font-mono font-semibold text-slate-200">
                          {d.totalBytesRead != null ? formatBytes(d.totalBytesRead) : "-"}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500 block">{en ? "Media Errors" : "Media Errors"}</span>
                        <span
                          className={`font-mono font-semibold ${
                            (d.mediaErrors ?? 0) === 0 ? "text-emerald-400" : "text-rose-400"
                          }`}
                        >
                          {d.mediaErrors != null ? d.mediaErrors : "-"}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500 block">{en ? "Unsafe Shutdown" : "Mati Mendadak"}</span>
                        <span className="font-mono font-semibold text-amber-300">
                          {d.unsafeShutdowns != null ? d.unsafeShutdowns : "-"}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500 block">{en ? "Avail. Spare" : "Cadangan Sel"}</span>
                        <span className="font-mono font-semibold text-emerald-400">
                          {d.availableSparePercent != null ? `${d.availableSparePercent}%` : "-"}
                        </span>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {snapshot && snapshot.disks.length > 0 && (
        <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-5 space-y-3">
          <h2 className="text-sm font-bold text-slate-100">
            {en ? "Mounted Partitions & Capacity" : "Partisi & Kapasitas Drive"}
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {snapshot.disks.map((vol) => (
              <div
                key={vol.mountPoint}
                className="rounded-xl bg-slate-950/70 border border-slate-800/80 p-3.5 space-y-2 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-100">
                    {vol.mountPoint} {vol.name ? `(${vol.name})` : ""}
                  </span>
                  <span className="text-[11px] text-slate-400">
                    {vol.fileSystem} · {vol.kind}
                  </span>
                </div>
                <div className="h-2 rounded-full bg-slate-900 overflow-hidden">
                  <div
                    className={`h-full rounded-full ${
                      vol.usedPercent >= 90
                        ? "bg-rose-500"
                        : vol.usedPercent >= 75
                        ? "bg-amber-500"
                        : "bg-cyan-500"
                    }`}
                    style={{ width: `${Math.min(100, vol.usedPercent)}%` }}
                  />
                </div>
                <div className="flex justify-between text-[11px] text-slate-400 tabular-nums">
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
    const usedBytes = r?.usedPhysicalBytes ?? snapshot?.memoryUsed ?? 0;
    const standbyBytes = r?.standbyCacheBytes ?? 0;
    const freeBytes = r?.freeBytes ?? Math.max(0, totalBytes - usedBytes - standbyBytes);
    const usedPct = totalBytes > 0 ? Math.min(100, (usedBytes / totalBytes) * 100) : 0;
    const standbyPct = totalBytes > 0 ? Math.min(100 - usedPct, (standbyBytes / totalBytes) * 100) : 0;
    const pressure =
      r?.pressureLevel ?? (usedPct >= 85 ? "high" : usedPct >= 70 ? "moderate" : "normal");
    const hasWhea = (r?.wheaErrorCount ?? 0) > 0;
    const isOptimal = !hasWhea && pressure === "normal";

    return (
      <div className="space-y-4">
        <div className="flex flex-wrap justify-end gap-2">
          <button
            onClick={handleTrimRamClick}
            disabled={trimmingRam}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-xs font-semibold text-white cursor-pointer"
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
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs font-medium text-slate-200 cursor-pointer"
          >
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
            {en ? "Memory Test (mdsched)" : "Tes Memori (mdsched)"}
          </button>
          <button
            onClick={() => loadRam(true, false)}
            disabled={refreshingRamStatic}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs font-medium text-slate-200 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshingRamStatic ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>

        <div
          className={`rounded-2xl border p-4 flex items-center gap-2.5 text-xs ${
            hasWhea || pressure === "high"
              ? "bg-rose-500/12 border-rose-500/35 text-rose-200"
              : pressure === "moderate"
              ? "bg-amber-500/12 border-amber-500/35 text-amber-200"
              : "bg-emerald-500/12 border-emerald-500/35 text-emerald-200"
          }`}
        >
          {isOptimal ? (
            <CheckCircle2 className="w-5 h-5 shrink-0" />
          ) : (
            <AlertTriangle className="w-5 h-5 shrink-0" />
          )}
          <div>
            <p className="font-bold">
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
            <p className="opacity-85 mt-0.5">
              {en
                ? "Native counters updated every 2 seconds without PowerShell overhead."
                : "Counter memori native diperbarui setiap 2 detik tanpa membebani CPU."}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-4">
            <p className="text-[11px] text-slate-400">{en ? "Installed RAM" : "Total Terpasang"}</p>
            <p className="text-2xl font-bold text-slate-100 tabular-nums mt-1">
              {totalBytes > 0 ? formatBytes(totalBytes, 1) : "-"}
            </p>
            <p className="text-[11px] text-slate-400 mt-1">
              {r ? `${r.memoryType} · ${r.channelMode}` : "-"}
            </p>
          </div>
          <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-4">
            <p className="text-[11px] text-slate-400">{en ? "In Use (Live)" : "Terpakai Live"}</p>
            <p className="text-2xl font-bold text-cyan-300 tabular-nums mt-1">
              {formatBytes(usedBytes, 1)}
            </p>
            <p className="text-[11px] text-slate-400 mt-1 tabular-nums">
              {usedPct.toFixed(1)}% · {en ? "Free" : "Bebas"} {formatBytes(freeBytes, 1)}
            </p>
          </div>
          <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-4">
            <p className="text-[11px] text-slate-400">{en ? "Speed & Slots" : "Kecepatan & Slot"}</p>
            <p className="text-2xl font-bold text-slate-100 tabular-nums mt-1">
              {r?.speedMhz ? `${r.speedMhz} MT/s` : "-"}
            </p>
            <p className="text-[11px] text-slate-400 mt-1">
              {r
                ? `${r.usedSlots}${r.totalSlots ? ` / ${r.totalSlots}` : ""} ${en ? "slots used" : "slot terisi"}`
                : "-"}
            </p>
          </div>
          <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-4">
            <p className="text-[11px] text-slate-400">Memory Pressure</p>
            <p
              className={`text-2xl font-bold mt-1 ${
                pressure === "high"
                  ? "text-rose-400"
                  : pressure === "moderate"
                  ? "text-amber-400"
                  : "text-emerald-400"
              }`}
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
            <p className="text-[11px] text-slate-400 mt-1 tabular-nums">
              WHEA: {r?.wheaErrorCount ?? 0}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-5 space-y-3">
            <h2 className="text-sm font-bold text-slate-100">
              {en ? "Physical Memory Composition" : "Komposisi Memori Fisik"}
            </h2>
            <div className="h-5 rounded-lg bg-slate-950 border border-slate-800 overflow-hidden flex">
              <div
                className="h-full transition-all duration-300"
                style={{ width: `${usedPct}%`, backgroundColor: "var(--accent-hex)" }}
              />
              <div
                className="h-full bg-emerald-500/70 transition-all duration-300"
                style={{ width: `${standbyPct}%` }}
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
              <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-2.5">
                <span className="flex items-center gap-1.5 text-[11px] text-slate-400">
                  <span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: "var(--accent-hex)" }} />
                  In Use
                </span>
                <p className="font-mono font-semibold text-slate-100 mt-1 tabular-nums">
                  {formatBytes(usedBytes, 1)}
                </p>
              </div>
              <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-2.5">
                <span className="flex items-center gap-1.5 text-[11px] text-slate-400">
                  <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500/70" />
                  Standby Cache
                </span>
                <p className="font-mono font-semibold text-slate-100 mt-1 tabular-nums">
                  {formatBytes(standbyBytes, 1)}
                </p>
              </div>
              <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-2.5">
                <span className="flex items-center gap-1.5 text-[11px] text-slate-400">
                  <span className="w-2.5 h-2.5 rounded-sm bg-slate-700" />
                  {en ? "Free" : "Bebas"}
                </span>
                <p className="font-mono font-semibold text-slate-100 mt-1 tabular-nums">
                  {formatBytes(freeBytes, 1)}
                </p>
              </div>
            </div>
          </div>

          <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-5 space-y-3">
            <h2 className="text-sm font-bold text-slate-100">
              {en ? "Commit Charge & Kernel Pools" : "Commit Charge & Pool Kernel"}
            </h2>
            <div className="space-y-1.5">
              <div className="flex justify-between text-xs">
                <span className="text-slate-400">Committed (RAM + Pagefile)</span>
                <span className="font-mono font-semibold text-slate-200 tabular-nums">
                  {r
                    ? `${formatBytes(r.commitTotalBytes, 1)} / ${formatBytes(r.commitLimitBytes, 1)} (${r.commitPercent.toFixed(1)}%)`
                    : "-"}
                </span>
              </div>
              <div className="h-3 rounded-full bg-slate-950 border border-slate-800 overflow-hidden">
                <div
                  className={`h-full rounded-full ${
                    (r?.commitPercent ?? 0) >= 90
                      ? "bg-rose-500"
                      : (r?.commitPercent ?? 0) >= 75
                      ? "bg-amber-500"
                      : "bg-emerald-500"
                  }`}
                  style={{ width: `${Math.min(100, r?.commitPercent ?? 0)}%` }}
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2 pt-1 text-xs">
              <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-2.5 flex justify-between">
                <span className="text-slate-400">Paged Pool</span>
                <span className="font-mono text-slate-200 tabular-nums">
                  {r ? formatBytes(r.kernelPagedBytes, 0) : "-"}
                </span>
              </div>
              <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-2.5 flex justify-between">
                <span className="text-slate-400">Non-Paged Pool</span>
                <span className="font-mono text-slate-200 tabular-nums">
                  {r ? formatBytes(r.kernelNonpagedBytes, 0) : "-"}
                </span>
              </div>
            </div>
          </div>
        </div>

        <div className="space-y-2.5">
          <h2 className="text-sm font-bold text-slate-100">
            {en ? "Physical DIMM Slots (SMBIOS / WMI)" : "Detail Slot Fisik DIMM (SMBIOS / WMI)"}
          </h2>
          {loadingRam && !r ? (
            <div className="rounded-2xl bg-slate-900/75 border border-slate-800 p-6 flex items-center justify-center gap-2 text-xs text-slate-400">
              <Loader2 className="w-4 h-4 animate-spin" />
              {en ? "Reading physical RAM modules..." : "Membaca modul fisik RAM..."}
            </div>
          ) : !r || r.slots.length === 0 ? (
            <div className="rounded-2xl bg-slate-900/75 border border-slate-800 p-5 text-xs text-slate-400">
              {en
                ? "Detailed SMBIOS DIMM slot info unavailable on this system."
                : "Info detail slot fisik SMBIOS tidak tersedia di perangkat ini."}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {r.slots.map((slot, idx) => (
                <div
                  key={`${slot.deviceLocator}-${idx}`}
                  className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-4 space-y-2.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-sm text-slate-100">{slot.deviceLocator}</span>
                    <span className="px-2 py-0.5 rounded-md font-semibold bg-cyan-500/15 text-cyan-300 border border-cyan-500/35">
                      {formatBytes(slot.capacityBytes, 0)} {slot.memoryType}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5 pt-2 border-t border-slate-800/80">
                    <div>
                      <span className="text-[11px] text-slate-400">
                        {en ? "Manufacturer" : "Manufaktur"}
                      </span>
                      <p className="font-semibold text-slate-200 mt-0.5 truncate">
                        {slot.manufacturer}
                      </p>
                    </div>
                    <div>
                      <span className="text-[11px] text-slate-400">{en ? "Speed" : "Kecepatan"}</span>
                      <p className="font-semibold text-slate-200 mt-0.5 tabular-nums">
                        {slot.speedMhz ? `${slot.speedMhz} MT/s` : "-"}
                      </p>
                    </div>
                    <div>
                      <span className="text-[11px] text-slate-400">Part Number</span>
                      <p className="font-mono font-semibold text-slate-200 mt-0.5 truncate">
                        {slot.partNumber}
                      </p>
                    </div>
                    <div>
                      <span className="text-[11px] text-slate-400">
                        {en ? "Voltage / Form" : "Voltase / Form"}
                      </span>
                      <p className="font-semibold text-slate-200 mt-0.5">
                        {slot.voltageMv ? `${(slot.voltageMv / 1000).toFixed(2)} V · ` : ""}
                        {slot.formFactor}
                      </p>
                    </div>
                  </div>
                </div>
              ))}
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

    return (
      <div className="space-y-4">
        <div className="flex justify-end">
          <button
            onClick={() => loadThermalGpu(true)}
            disabled={loadingThermalGpu}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs font-medium text-slate-200 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingThermalGpu ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>

        {/* Throttling Verdict */}
        <div
          className={`rounded-2xl border p-4 flex flex-wrap items-center justify-between gap-3 text-xs ${
            isThrottling
              ? "bg-amber-500/12 border-amber-500/35 text-amber-200"
              : "bg-emerald-500/12 border-emerald-500/35 text-emerald-200"
          }`}
        >
          <div className="flex items-center gap-2.5">
            {isThrottling ? (
              <AlertTriangle className="w-5 h-5 shrink-0" />
            ) : (
              <CheckCircle2 className="w-5 h-5 shrink-0" />
            )}
            <div>
              <p className="font-bold">
                {isThrottling
                  ? en
                    ? "High Temperature / Possible Thermal Throttling"
                    : "Suhu Tinggi / Potensi Thermal Throttling"
                  : en
                  ? "No Thermal Throttling Detected"
                  : "Tidak Ada Thermal Throttling Terdeteksi"}
              </p>
              <p className="opacity-85 mt-0.5 tabular-nums">
                {curMhz > 0
                  ? `CPU Clock: ${(curMhz / 1000).toFixed(2)} GHz${baseMhz > 0 ? ` / Base ${(baseMhz / 1000).toFixed(2)} GHz` : ""}`
                  : en
                  ? "Monitoring available thermal sensors and GPU drivers."
                  : "Memantau seluruh sensor suhu dan driver GPU."}
              </p>
            </div>
          </div>
          {peakTemp > 0 && (
            <span className="px-2.5 py-0.5 rounded-md bg-slate-950/60 border border-slate-800 font-semibold text-slate-100 tabular-nums">
              {en ? "Peak" : "Puncak"}: {formatTemp(peakTemp, tempUnit)}
            </span>
          )}
        </div>

        {/* All Thermal Sensors */}
        <div className="space-y-2.5">
          <h2 className="text-sm font-bold text-slate-100">
            {en ? "Thermal Sensors" : "Sensor Suhu Terpadu"}
          </h2>
          {sensors.length === 0 ? (
            <div className="rounded-2xl bg-slate-900/75 border border-slate-800 p-5 text-xs text-slate-400">
              {en
                ? "No thermal zone sensors reported on this hardware."
                : "Tidak ada sensor suhu yang dilaporkan oleh hardware ini."}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {sensors.map((s) => {
                const pct = Math.min(100, Math.round((s.temp / s.max) * 100));
                const col =
                  s.temp >= 80
                    ? "text-rose-400"
                    : s.temp >= 65
                    ? "text-amber-400"
                    : "text-emerald-400";
                const barBg =
                  s.temp >= 80 ? "bg-rose-500" : s.temp >= 65 ? "bg-amber-500" : "bg-emerald-500";
                return (
                  <div
                    key={s.label}
                    className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-4 space-y-2 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-200 truncate">{s.label}</span>
                      <span className={`text-base font-bold tabular-nums ${col}`}>{formatTemp(s.temp, tempUnit)}</span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-950 overflow-hidden">
                      <div className={`h-full rounded-full ${barBg}`} style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* GPU Drivers + Display Refresh Rate */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-5 space-y-3">
            <h2 className="text-sm font-bold text-slate-100">
              {en ? "GPU Driver Health" : "Kesehatan Driver GPU"}
            </h2>
            {loadingThermalGpu && !thermalGpu ? (
              <div className="text-xs text-slate-400 flex items-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin" />
                {en ? "Checking GPU drivers..." : "Memeriksa driver GPU..."}
              </div>
            ) : !thermalGpu || thermalGpu.gpus.length === 0 ? (
              <p className="text-xs text-slate-500">
                {en ? "No physical GPU adapters found." : "Adapter GPU fisik tidak ditemukan."}
              </p>
            ) : (
              <div className="space-y-3">
                {thermalGpu.gpus.map((gpu) => (
                  <div
                    key={`${gpu.name}-${gpu.driverVersion}`}
                    className="rounded-xl bg-slate-950/70 border border-slate-800 p-3.5 space-y-2 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-slate-100">{gpu.name}</span>
                      {gpu.driverAgeDays != null && (
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border tabular-nums ${
                            gpu.isOutdated
                              ? "bg-amber-500/15 text-amber-300 border-amber-500/35"
                              : "bg-emerald-500/15 text-emerald-400 border-emerald-500/35"
                          }`}
                        >
                          {gpu.isOutdated
                            ? en
                              ? `${Math.floor(gpu.driverAgeDays / 30)} mo old`
                              : `Usang (${Math.floor(gpu.driverAgeDays / 30)} bln)`
                            : en
                            ? `${Math.max(0, Math.floor(gpu.driverAgeDays / 30))} mo ago`
                            : `${Math.max(0, Math.floor(gpu.driverAgeDays / 30))} bln lalu`}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap justify-between gap-2 text-[11px] text-slate-400">
                      <span className="font-mono">v{gpu.driverVersion}</span>
                      <span>{gpu.driverDate || "-"}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-100">
                {en ? "Display & Refresh Rate" : "Layar & Refresh Rate Aktif"}
              </h2>
              <button
                onClick={handleOpenDisplaySettings}
                className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] font-medium text-slate-200 cursor-pointer"
              >
                {en ? "Display Settings" : "Pengaturan Layar"}
              </button>
            </div>
            {!thermalGpu || thermalGpu.displays.length === 0 ? (
              <p className="text-xs text-slate-500">
                {en
                  ? "No active display refresh rate reported."
                  : "Info refresh rate layar aktif tidak tersedia."}
              </p>
            ) : (
              <div className="space-y-3">
                {thermalGpu.displays.map((disp) => (
                  <div
                    key={`${disp.adapterName}-${disp.width}x${disp.height}`}
                    className="rounded-xl bg-slate-950/70 border border-slate-800 p-3.5 space-y-2 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-100 truncate">
                        {disp.width} × {disp.height}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border tabular-nums ${
                          disp.canIncreaseHz
                            ? "bg-amber-500/15 text-amber-300 border-amber-500/35"
                            : "bg-emerald-500/15 text-emerald-400 border-emerald-500/35"
                        }`}
                      >
                        {disp.currentRefreshHz} Hz
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400 truncate">
                      {disp.adapterName} · Max {disp.maxRefreshHz} Hz
                    </p>
                    {disp.canIncreaseHz && (
                      <div className="rounded-lg bg-amber-500/10 border border-amber-500/30 p-2 text-[11px] text-amber-300">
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
        <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div>
            <h3 className="font-bold text-slate-100">
              {en ? "Session Thermal Peak & Throttling" : "Puncak Suhu & Throttling Sesi Ini"}
            </h3>
            <p className="text-[11px] text-slate-400 mt-0.5">
              {en
                ? "Tracks maximum CPU/GPU temperatures observed while MyDevice is running."
                : "Mencatat suhu tertinggi CPU/GPU selama MyDevice berjalan di sesi ini."}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <div className="px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800">
              <span className="text-[10px] text-slate-400 block">Peak CPU</span>
              <span className="font-bold text-cyan-300 tabular-nums">
                {peakCpuTempC != null ? formatTemp(peakCpuTempC, tempUnit) : "-"}
              </span>
            </div>
            <div className="px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800">
              <span className="text-[10px] text-slate-400 block">Peak GPU</span>
              <span className="font-bold text-indigo-300 tabular-nums">
                {peakGpuTempC != null ? formatTemp(peakGpuTempC, tempUnit) : "-"}
              </span>
            </div>
            <div className="px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800">
              <span className="text-[10px] text-slate-400 block">Throttle (&ge;92&deg;C)</span>
              <span
                className={`font-bold tabular-nums ${
                  throttleHits === 0 ? "text-emerald-400" : "text-amber-300"
                }`}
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
    const scoreColor = !s
      ? "text-slate-300"
      : s.score >= 85
      ? "text-emerald-400"
      : s.score >= 65
      ? "text-amber-400"
      : "text-rose-400";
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
          <p className="text-xs text-slate-400">
            {en
              ? "Windows Event Log summary over the last 30 days (BSOD, unexpected shutdowns, app crashes & hangs)."
              : "Ringkasan Windows Event Log 30 hari terakhir (BSOD, mati mendadak, crash & hang aplikasi)."}
          </p>
          <button
            onClick={loadStability}
            disabled={loadingStability}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs font-medium text-slate-200 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingStability ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-4">
            <p className="text-[11px] text-slate-400">
              {en ? "Stability Score" : "Skor Stabilitas"}
            </p>
            <p className={`text-2xl font-bold tabular-nums mt-1 ${scoreColor}`}>
              {s ? `${s.score} / 100` : "-"}
            </p>
            <p className="text-[11px] text-slate-400 mt-1">{scoreLabel}</p>
          </div>
          <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-4">
            <p className="text-[11px] text-slate-400">BSOD (BugCheck 1001)</p>
            <p
              className={`text-2xl font-bold tabular-nums mt-1 ${
                (s?.bsodCount ?? 0) > 0 ? "text-rose-400" : "text-emerald-400"
              }`}
            >
              {s ? s.bsodCount : "-"}
            </p>
            <p className="text-[11px] text-slate-400 mt-1">
              {en ? "Last 30 days" : "30 hari terakhir"}
            </p>
          </div>
          <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-4">
            <p className="text-[11px] text-slate-400">
              {en ? "Unexpected Shutdown" : "Mati Mendadak"}
            </p>
            <p
              className={`text-2xl font-bold tabular-nums mt-1 ${
                (s?.unexpectedShutdownCount ?? 0) > 0 ? "text-amber-400" : "text-emerald-400"
              }`}
            >
              {s ? s.unexpectedShutdownCount : "-"}
            </p>
            <p className="text-[11px] text-slate-400 mt-1">Kernel-Power 41</p>
          </div>
          <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-4">
            <p className="text-[11px] text-slate-400">App Crash / Hang</p>
            <p
              className={`text-2xl font-bold tabular-nums mt-1 ${
                (s?.appCrashCount ?? 0) + (s?.appHangCount ?? 0) > 0
                  ? "text-amber-400"
                  : "text-emerald-400"
              }`}
            >
              {s ? s.appCrashCount + s.appHangCount : "-"}
            </p>
            <p className="text-[11px] text-slate-400 mt-1 tabular-nums">
              {s ? `${s.appCrashCount} crash · ${s.appHangCount} hang` : "-"}
            </p>
          </div>
        </div>

        {loadingStability && !s ? (
          <div className="rounded-2xl bg-slate-900/75 border border-slate-800 p-8 flex items-center justify-center gap-2 text-xs text-slate-400">
            <Loader2 className="w-4 h-4 animate-spin" />
            {en ? "Scanning Windows Event Logs..." : "Membaca Windows Event Log..."}
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-5 space-y-3">
              <h2 className="text-sm font-bold text-slate-100">
                {en ? "Top Crashing / Hanging Apps" : "Aplikasi Paling Sering Bermasalah"}
              </h2>
              {!s || s.topApps.length === 0 ? (
                <div className="rounded-xl p-3 bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-300 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>
                    {en
                      ? "No application crashes or hangs recorded in the last 30 days!"
                      : "Tidak ada crash atau hang aplikasi dalam 30 hari terakhir!"}
                  </span>
                </div>
              ) : (
                <div className="space-y-2 text-xs">
                  {s.topApps.map((a) => (
                    <div
                      key={a.appName}
                      className="rounded-xl bg-slate-950/70 border border-slate-800 p-3 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="font-mono font-semibold text-slate-100 truncate">
                          {a.appName}
                        </p>
                        <p className="text-[11px] text-slate-400 mt-0.5 tabular-nums">
                          {a.crashCount} crash · {a.hangCount} hang · {a.lastSeen}
                        </p>
                      </div>
                      <span className="px-2 py-0.5 rounded-md font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/30 tabular-nums shrink-0">
                        {a.totalCount}×
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-5 space-y-3">
              <h2 className="text-sm font-bold text-slate-100">
                {en ? "Recent Stability Events" : "Riwayat Event Terkini"}
              </h2>
              {!s || s.recentEvents.length === 0 ? (
                <div className="rounded-xl p-3 bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-300 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>
                    {en ? "Clean system log — zero critical events." : "Log sistem bersih — tidak ada event kritis."}
                  </span>
                </div>
              ) : (
                <div className="space-y-2 max-h-72 overflow-y-auto pr-1 text-xs">
                  {s.recentEvents.map((ev, idx) => (
                    <div
                      key={`${ev.time}-${ev.source}-${idx}`}
                      className="rounded-xl bg-slate-950/70 border border-slate-800 p-3 space-y-1"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span
                          className={`font-semibold ${
                            ev.kind === "bsod"
                              ? "text-rose-400"
                              : ev.kind === "shutdown"
                              ? "text-amber-300"
                              : "text-slate-100"
                          }`}
                        >
                          {ev.source} · {ev.appName}
                        </span>
                        <span className="text-[11px] text-slate-500 tabular-nums">{ev.time}</span>
                      </div>
                      <p className="text-[11px] text-slate-400 leading-relaxed">{ev.message}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Device Manager Driver Error Checker */}
        <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-100">
                {en ? "Device Manager Driver Checker" : "Pengecekan Driver Perangkat (Device Manager)"}
              </h2>
              <p className="text-[11px] text-slate-400 mt-0.5">
                {en
                  ? "Detects hardware reporting Windows ConfigManagerErrorCode != 0."
                  : "Mendeteksi perangkat bermasalah atau driver error (ConfigManagerErrorCode != 0)."}
              </p>
            </div>
            <button
              type="button"
              onClick={() => loadDrivers(true)}
              disabled={loadingDrivers}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-200 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingDrivers ? "animate-spin" : ""}`} />
              Refresh
            </button>
          </div>
          {!driverHealth ? (
            <div className="text-xs text-slate-500 flex items-center gap-2">
              {loadingDrivers && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {loadingDrivers
                ? en
                  ? "Scanning PnP devices..."
                  : "Memindai perangkat PnP..."
                : "-"}
            </div>
          ) : driverHealth.errorCount === 0 ? (
            <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-3 text-xs text-emerald-400 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              {en
                ? `All ${driverHealth.totalDevices} PnP devices are running normally with zero driver errors.`
                : `Semua ${driverHealth.totalDevices} perangkat berjalan normal tanpa error driver.`}
            </div>
          ) : (
            <div className="space-y-2">
              {driverHealth.issues.map((it, idx) => (
                <div
                  key={`${it.name}-${idx}`}
                  className="rounded-xl bg-amber-500/8 border border-amber-500/35 p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-100">{it.name}</div>
                    <div className="text-[11px] text-slate-400 mt-0.5">
                      {it.deviceClass} · {it.manufacturer} — {it.errorSummary}
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/35 text-amber-300 font-mono text-[10.5px] font-bold shrink-0">
                    Code {it.errorCode}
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
      <div className="flex items-start justify-between gap-3 py-2 border-b border-slate-800/60 last:border-b-0 text-xs">
        <span className="text-slate-400 shrink-0">{label}</span>
        <span
          className={`text-right text-slate-100 font-medium break-words min-w-0 ${
            mono ? "font-mono" : ""
          }`}
        >
          {value}
        </span>
      </div>
    );

    const specBadge = (text: string, tone: "cyan" | "emerald" | "amber" | "slate" = "slate") => {
      const cls =
        tone === "emerald"
          ? "bg-emerald-500/12 text-emerald-400 border-emerald-500/30"
          : tone === "cyan"
          ? "bg-cyan-500/12 text-cyan-300 border-cyan-500/30"
          : tone === "amber"
          ? "bg-amber-500/12 text-amber-400 border-amber-500/30"
          : "bg-slate-950/70 text-slate-300 border-slate-800";
      return (
        <span className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold ${cls}`}>
          {text}
        </span>
      );
    };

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
        <div className="rounded-2xl bg-gradient-to-br from-slate-900 via-slate-900/95 to-slate-950 border border-slate-800/90 p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="flex items-start gap-3.5 min-w-0">
            <div
              className="w-12 h-12 rounded-xl flex items-center justify-center shrink-0 border border-slate-700/80 bg-slate-950/80"
              style={{ color: "var(--accent-hex)" }}
            >
              <Laptop className="w-6 h-6" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-bold text-slate-50 truncate">
                  {hw ? `${hw.manufacturer} ${hw.model}`.trim() || hw.computerName : en ? "Loading device..." : "Memuat perangkat..."}
                </h2>
                {hw?.computerName && specBadge(hw.computerName, "cyan")}
              </div>
              <p className="text-xs text-slate-400 mt-0.5 break-words">
                {osFullLine || (en ? "Reading Windows & SMBIOS identity..." : "Membaca identitas Windows & SMBIOS...")}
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
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold transition cursor-pointer ${
                privacyMask
                  ? "bg-amber-500/15 text-amber-300 border-amber-500/40"
                  : "bg-slate-950/70 hover:bg-slate-800 text-slate-200 border-slate-700/80"
              }`}
            >
              {privacyMask ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              {en ? "Screenshot Mode" : "Mode Screenshot"}
            </button>
            <button
              type="button"
              onClick={() => loadSpecs(true)}
              disabled={loadingSpecs}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-950/70 hover:bg-slate-800 border border-slate-700/80 text-xs font-medium text-slate-200 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingSpecs ? "animate-spin" : ""}`} />
              Refresh
            </button>
            <button
              type="button"
              onClick={handleCopySpecs}
              disabled={!hw}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-950/70 hover:bg-slate-800 disabled:opacity-50 border border-slate-700/80 text-xs font-medium text-slate-200 cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" />
              {en ? "Copy Spec" : "Salin Spec"}
            </button>
            <button
              type="button"
              onClick={handleExportReport}
              disabled={exporting}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
              style={{ backgroundColor: "var(--accent-hex)" }}
            >
              {exporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileDown className="w-3.5 h-3.5" />}
              {en ? "Export HTML" : "Export HTML"}
            </button>
          </div>
        </div>

        {loadingSpecs && !hw ? (
          <div className="rounded-2xl bg-slate-900/75 border border-slate-800 p-10 flex items-center justify-center gap-2 text-xs text-slate-400">
            <Loader2 className="w-4 h-4 animate-spin" />
            {en ? "Loading full hardware specifications..." : "Memuat spesifikasi lengkap perangkat..."}
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* 1. CPU */}
            <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-5 space-y-2">
              <div className="flex items-center gap-2 pb-1">
                <Cpu className="w-4 h-4 text-cyan-400" />
                <h3 className="text-sm font-bold text-slate-100">
                  {en ? "Processor (CPU)" : "Prosesor (CPU)"}
                </h3>
              </div>
              <p className="text-xs font-semibold text-slate-100 bg-slate-950/70 border border-slate-800 rounded-xl px-3 py-2">
                {hw?.cpu || "-"}
              </p>
              <div className="pt-1">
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
            <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-5 space-y-3">
              <div className="flex items-center gap-2">
                <Monitor className="w-4 h-4 text-violet-400" />
                <h3 className="text-sm font-bold text-slate-100">
                  {en ? "Graphics & Display" : "Grafis & Layar"}
                </h3>
              </div>
              <div className="space-y-2">
                {gpus.length === 0 ? (
                  <p className="text-xs text-slate-500">-</p>
                ) : (
                  gpus.map((g, idx) => {
                    const isIntegrated = /intel.*uhd|intel.*iris|radeon\(tm\) graphics|basic display/i.test(g.name);
                    return (
                      <div
                        key={`${g.name}-${idx}`}
                        className="rounded-xl bg-slate-950/70 border border-slate-800 p-3 space-y-1.5 text-xs"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="font-semibold text-slate-100 leading-snug">{g.name}</span>
                          {specBadge(isIntegrated ? "iGPU" : "dGPU / Adapter", isIntegrated ? "slate" : "cyan")}
                        </div>
                        <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-slate-400 font-mono">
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
                <div className="pt-1 border-t border-slate-800/70 space-y-1.5">
                  <p className="text-[11px] font-semibold text-slate-400">
                    {en ? "Active Displays" : "Layar Aktif"}
                  </p>
                  {thermalGpu.displays.map((disp, idx) => (
                    <div
                      key={`${disp.adapterName}-${idx}`}
                      className="flex items-center justify-between gap-2 text-xs"
                    >
                      <span className="text-slate-300 truncate">{disp.adapterName}</span>
                      <span className="font-mono font-semibold text-cyan-300 shrink-0 tabular-nums">
                        {disp.width}×{disp.height} @ {disp.currentRefreshHz} Hz
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* 3. Memory & Upgrade Capacity */}
            <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <MemoryStick className="w-4 h-4 text-emerald-400" />
                  <h3 className="text-sm font-bold text-slate-100">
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
                <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3 space-y-1.5">
                  <div className="flex justify-between text-[11px]">
                    <span className="text-slate-400">
                      {en ? "Upgrade headroom" : "Ruang upgrade RAM"}
                    </span>
                    <span className="font-mono text-slate-200 tabular-nums">
                      {installedRamGb.toFixed(0)} / {maxRamGb} GB
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-900 overflow-hidden">
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${ramHeadroomPct}%`, backgroundColor: "var(--accent-hex)" }}
                    />
                  </div>
                  <p className="text-[11px] text-slate-400">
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
                      className="px-2.5 py-1 rounded-lg bg-slate-950/70 border border-slate-800 text-[11px] font-mono text-slate-300"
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
            <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-5 space-y-3">
              <div className="flex items-center gap-2">
                <HardDrive className="w-4 h-4 text-amber-400" />
                <h3 className="text-sm font-bold text-slate-100">
                  {en ? "Storage Drives" : "Penyimpanan (Storage)"}
                </h3>
              </div>
              {disksHealth.length === 0 ? (
                <p className="text-xs text-slate-500">
                  {en ? "No physical disk data available." : "Data disk fisik belum tersedia."}
                </p>
              ) : (
                <div className="space-y-2">
                  {disksHealth.map((d, idx) => (
                    <div
                      key={`${d.friendlyName}-${idx}`}
                      className="rounded-xl bg-slate-950/70 border border-slate-800 p-3 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-100 truncate">{d.friendlyName}</p>
                        <p className="text-[11px] text-slate-400 font-mono mt-0.5">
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
                <div className="pt-1 border-t border-slate-800/70 space-y-1.5">
                  <p className="text-[11px] font-semibold text-slate-400">
                    {en ? "Mounted Volumes" : "Partisi Terpasang"}
                  </p>
                  {snapshot.disks.map((vol) => (
                    <div key={vol.mountPoint} className="flex items-center justify-between text-xs">
                      <span className="text-slate-300 font-mono">
                        {vol.mountPoint} {vol.fileSystem ? `(${vol.fileSystem})` : ""}
                      </span>
                      <span className="font-mono text-slate-200 tabular-nums">
                        {formatBytes(vol.availableSpace)} {en ? "free" : "kosong"} /{" "}
                        {formatBytes(vol.totalSpace)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* 5. Motherboard & BIOS */}
            <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-5 space-y-2">
              <div className="flex items-center gap-2 pb-1">
                <ShieldCheck className="w-4 h-4 text-sky-400" />
                <h3 className="text-sm font-bold text-slate-100">
                  {en ? "Motherboard & BIOS" : "Motherboard & BIOS"}
                </h3>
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
                    <span className={privacyMask ? "text-amber-300 tracking-wider" : ""}>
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
            <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-5 space-y-2">
              <div className="flex items-center gap-2 pb-1">
                <Wifi className="w-4 h-4 text-teal-400" />
                <h3 className="text-sm font-bold text-slate-100">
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
                    <span className={privacyMask ? "text-amber-300 tracking-wider" : ""}>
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
                    <span className={privacyMask ? "text-amber-300 tracking-wider" : ""}>
                      {maskSensitive(hw.macAddresses.join(", "))}
                    </span>
                  ) : (
                    "-"
                  ),
                  true
                )}
              </div>
              {hw?.audioDevices && hw.audioDevices.length > 0 && (
                <div className="pt-2 border-t border-slate-800/70 space-y-1">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-400">
                    <Volume2 className="w-3.5 h-3.5" />
                    {en ? "Audio Devices" : "Perangkat Audio"}
                  </div>
                  <p className="text-xs text-slate-200 leading-relaxed">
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
