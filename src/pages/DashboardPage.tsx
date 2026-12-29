import React, { useEffect, useMemo, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { api } from "../api";
import { HistoryChart24h } from "../components/HistoryChart24h";
import {
  GpuArcGauge,
  InstrumentBezelCard,
  NetWaveIndicator,
  SegmentedBar,
  StepWaveform,
} from "../components/industrial/Instruments";
import type {
  AccentTheme,
  AppLanguage,
  BatteryHealthReport,
  DiskHealthInfo,
  NavTab,
  NetworkDiagnostics,
  PowerPlanInfo,
  PrivacyAccessEntry,
  SecurityAuditReport,
  SystemSnapshot,
  TempUnit,
} from "../types";
import { formatBytes, formatSpeed, formatTemp, formatUptime } from "../utils/format";
import { ACCENT_HEX_MAP } from "../utils/i18n";

interface DashboardPageProps {
  snapshot: SystemSnapshot | null;
  accentTheme: AccentTheme;
  language: AppLanguage;
  tempUnit?: TempUnit;
  focusMode: boolean;
  cpuHistory: number[];
  ramHistory: number[];
  gpuHistory: number[];
  netDownHistory: number[];
  netUpHistory: number[];
  onNavigate: (tab: NavTab, subTab?: string) => void;
  onToggleFocusMode: () => void;
  onTrimRam: () => void;
  onOpenDiagnose: () => void;
  compactMode: boolean;
  onToggleCompactMode: () => void;
  onToast: (type: "success" | "error" | "info", text: string) => void;
}

interface SecondaryCacheData {
  ts: number;
  powerPlans: PowerPlanInfo[];
  diskHealth: DiskHealthInfo[];
  securityAudit: SecurityAuditReport | null;
  privacyLogs: PrivacyAccessEntry[];
  netDiag: NetworkDiagnostics | null;
  batteryHealth: BatteryHealthReport | null;
  cleanableBytes: number | null;
  startupCount: number | null;
}

const PROTECTED_PROCESS_NAMES = new Set([
  "system",
  "idle",
  "system idle process",
  "registry",
  "memory compression",
  "svchost.exe",
  "csrss.exe",
  "dwm.exe",
  "lsass.exe",
  "smss.exe",
  "wininit.exe",
  "winlogon.exe",
  "msmpeng.exe",
  "mydevice.exe",
]);

let dashboardSecondaryCache: SecondaryCacheData | null = null;
let dashboardSecondaryCacheLang: AppLanguage | null = null;
const SECONDARY_CACHE_TTL_MS = 120_000;

export const DashboardPage: React.FC<DashboardPageProps> = ({
  snapshot,
  accentTheme,
  language,
  tempUnit = "C",
  cpuHistory,
  ramHistory,
  gpuHistory,
  netDownHistory,
  netUpHistory,
  onNavigate,
  onTrimRam,
  onOpenDiagnose,
  compactMode,
  onToggleCompactMode,
  onToast,
}) => {
  const en = language === "en";
  const [topMetric, setTopMetric] = useState<"ram" | "cpu">("ram");
  const [powerPlans, setPowerPlans] = useState<PowerPlanInfo[]>(
    () => dashboardSecondaryCache?.powerPlans ?? []
  );
  const [diskHealth, setDiskHealth] = useState<DiskHealthInfo[]>(
    () => dashboardSecondaryCache?.diskHealth ?? []
  );
  const [securityAudit, setSecurityAudit] = useState<SecurityAuditReport | null>(
    () => dashboardSecondaryCache?.securityAudit ?? null
  );
  const [privacyLogs, setPrivacyLogs] = useState<PrivacyAccessEntry[]>(
    () => dashboardSecondaryCache?.privacyLogs ?? []
  );
  const [netDiag, setNetDiag] = useState<NetworkDiagnostics | null>(
    () => dashboardSecondaryCache?.netDiag ?? null
  );
  const [batteryHealth, setBatteryHealth] = useState<BatteryHealthReport | null>(
    () => dashboardSecondaryCache?.batteryHealth ?? null
  );
  const [cleanableBytes, setCleanableBytes] = useState<number | null>(
    () => dashboardSecondaryCache?.cleanableBytes ?? null
  );
  const [startupCount, setStartupCount] = useState<number | null>(
    () => dashboardSecondaryCache?.startupCount ?? null
  );
  const [loadingSecondary, setLoadingSecondary] = useState(false);
  const [optimizing, setOptimizing] = useState(false);
  const [optimizeSummary, setOptimizeSummary] = useState<string | null>(null);
  const [confirmEndPid, setConfirmEndPid] = useState<number | null>(null);
  const [killingPid, setKillingPid] = useState<number | null>(null);
  const confirmTimerRef = useRef<number | null>(null);

  const accentHex = ACCENT_HEX_MAP[accentTheme];

  const loadSecondaryTelemetry = async (force = false) => {
    if (
      !force &&
      dashboardSecondaryCache &&
      dashboardSecondaryCacheLang === language &&
      Date.now() - dashboardSecondaryCache.ts < SECONDARY_CACHE_TTL_MS
    ) {
      return;
    }
    setLoadingSecondary(true);
    try {
      const [pp, dh, sec, priv, net, bat, quickJunk, startups] = await Promise.all([
        api.getPowerPlans().catch(() => []),
        api.getDiskHealth().catch(() => []),
        api.runSecurityAudit().catch(() => null),
        api.getPrivacyAccess().catch(() => []),
        api.getNetworkDiagnostics().catch(() => null),
        api.getBatteryHealth().catch(() => null),
        api.scanQuickCleanerBytes().catch(() => null),
        api.getStartupItems().catch(() => []),
      ]);
      setPowerPlans(pp);
      setDiskHealth(dh);
      setSecurityAudit(sec);
      setPrivacyLogs(priv);
      setNetDiag(net);
      setBatteryHealth(bat);
      setStartupCount(startups.length);
      setCleanableBytes(quickJunk);
      dashboardSecondaryCache = {
        ts: Date.now(),
        powerPlans: pp,
        diskHealth: dh,
        securityAudit: sec,
        privacyLogs: priv,
        netDiag: net,
        batteryHealth: bat,
        cleanableBytes: quickJunk,
        startupCount: startups.length,
      };
      dashboardSecondaryCacheLang = language;
    } finally {
      setLoadingSecondary(false);
    }
  };

  useEffect(() => {
    loadSecondaryTelemetry(false);
    return () => {
      if (confirmTimerRef.current != null) window.clearTimeout(confirmTimerRef.current);
    };
  }, []);

  const prevLangRef = useRef<AppLanguage>(language);
  useEffect(() => {
    if (prevLangRef.current === language) return;
    prevLangRef.current = language;
    dashboardSecondaryCache = null;
    dashboardSecondaryCacheLang = null;
    api
      .setAppLanguage(language)
      .then(() => loadSecondaryTelemetry(true))
      .catch(() => {});
  }, [language]);

  const handlePowerSwitch = async (p: PowerPlanInfo) => {
    try {
      const msg = await api.setPowerPlan(p.guid);
      onToast("success", `${msg} (${p.name})`);
      const freshPlans = await api.getPowerPlans();
      setPowerPlans(freshPlans);
      if (dashboardSecondaryCache) {
        dashboardSecondaryCache = { ...dashboardSecondaryCache, powerPlans: freshPlans };
      }
    } catch (e) {
      onToast("error", String(e));
    }
  };

  const handleOptimizeNow = async () => {
    if (optimizing) return;
    setOptimizing(true);
    try {
      const [ramRes, cleanRes, dnsRes] = await Promise.all([
        api.trimRam().catch(() => null),
        api.runCleaner(["user_temp", "windows_temp"]).catch(() => null),
        api.runQuickAction("flush_dns").catch(() => null),
      ]);
      const freshBytes = await api.scanQuickCleanerBytes().catch(() => null);
      if (freshBytes != null) {
        setCleanableBytes(freshBytes);
        if (dashboardSecondaryCache) {
          dashboardSecondaryCache = { ...dashboardSecondaryCache, cleanableBytes: freshBytes };
        }
      }
      const parts: string[] = [];
      if (ramRes) {
        parts.push(
          en
            ? `RAM freed ${formatBytes(ramRes.freedBytes)}`
            : `RAM dilepas ${formatBytes(ramRes.freedBytes)}`
        );
      }
      if (cleanRes) {
        parts.push(
          en
            ? `Temp cleaned ${formatBytes(cleanRes.freedBytes)}`
            : `Temp bersih ${formatBytes(cleanRes.freedBytes)}`
        );
      }
      if (dnsRes?.ok) {
        parts.push(en ? "DNS flushed" : "DNS segar");
      }
      const msg =
        parts.length > 0
          ? `${en ? "Optimization complete:" : "Optimasi selesai:"} ${parts.join(" · ")}`
          : en
          ? "System already optimized."
          : "Sistem sudah optimal.";
      setOptimizeSummary(msg);
      onToast("success", msg);
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setOptimizing(false);
    }
  };

  const handleQuickCleanTemp = async () => {
    try {
      const res = await api.runCleaner(["user_temp", "browser_cache"]);
      onToast(
        "success",
        en
          ? `Quick Clean finished: ${formatBytes(res.freedBytes)} freed (${res.deletedFiles} files).`
          : `Quick Clean selesai: ${formatBytes(res.freedBytes)} dibebaskan (${res.deletedFiles} file).`
      );
      const freshBytes = await api.scanQuickCleanerBytes().catch(() => null);
      if (freshBytes != null) {
        setCleanableBytes(freshBytes);
        if (dashboardSecondaryCache) {
          dashboardSecondaryCache = { ...dashboardSecondaryCache, cleanableBytes: freshBytes };
        }
      }
    } catch (e) {
      onToast("error", String(e));
    }
  };

  const handleEndProcessClick = async (pid: number, name: string) => {
    if (confirmEndPid !== pid) {
      setConfirmEndPid(pid);
      if (confirmTimerRef.current != null) window.clearTimeout(confirmTimerRef.current);
      confirmTimerRef.current = window.setTimeout(() => {
        setConfirmEndPid((cur) => (cur === pid ? null : cur));
      }, 4000);
      return;
    }
    if (confirmTimerRef.current != null) window.clearTimeout(confirmTimerRef.current);
    setConfirmEndPid(null);
    setKillingPid(pid);
    try {
      const msg = await api.killProcess(pid, false);
      onToast("success", `${msg} (${name} · PID ${pid})`);
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setKillingPid(null);
    }
  };

  const sortedTopApps = useMemo(() => {
    const list = [...(snapshot?.topProcesses || [])];
    if (topMetric === "cpu") {
      list.sort((a, b) => b.cpuUsage - a.cpuUsage);
    } else {
      list.sort((a, b) => b.memoryBytes - a.memoryBytes);
    }
    return list.slice(0, 6);
  }, [snapshot?.topProcesses, topMetric]);

  if (!snapshot) {
    return (
      <div className="h-full flex items-center justify-center ind-mono text-xs text-[var(--ind-muted)] tracking-wider uppercase">
        {en ? "INITIALIZING HARDWARE SENSORS..." : "MENGINISIALISASI SENSOR HARDWARE..."}
      </div>
    );
  }

  const activePrivacy = privacyLogs.filter((p) => p.isActiveNow);
  const maxTopMem = Math.max(...sortedTopApps.map((p) => p.memoryBytes), 1);
  const maxTopCpu = Math.max(...sortedTopApps.map((p) => p.cpuUsage), 1);
  const cDrive =
    snapshot.disks.find((d) => d.mountPoint.toUpperCase().startsWith("C:")) ||
    snapshot.disks[0];
  const extraDisks = snapshot.disks.filter((d) => d !== cDrive);
  const primarySmart = diskHealth[0] || null;
  const primaryTemp = snapshot.temperatures?.[0]?.celsius ?? null;

  const topRamApp = [...(snapshot.topProcesses || [])].sort(
    (a, b) => b.memoryBytes - a.memoryBytes
  )[0];

  const insights: { tone: "ok" | "warn"; text: string }[] = [];
  if (snapshot.memoryPercent >= 85 && topRamApp) {
    insights.push({
      tone: "warn",
      text: en
        ? `High RAM (${snapshot.memoryPercent.toFixed(0)}%) — ${topRamApp.name} using ${formatBytes(topRamApp.memoryBytes)}`
        : `RAM tinggi (${snapshot.memoryPercent.toFixed(0)}%) — ${topRamApp.name} memakai ${formatBytes(topRamApp.memoryBytes)}`,
    });
  }
  if (cDrive && cDrive.usedPercent >= 85) {
    insights.push({
      tone: "warn",
      text: en
        ? `Drive ${cDrive.mountPoint} ${cDrive.usedPercent.toFixed(0)}% full (${formatBytes(cDrive.availableSpace)} free)`
        : `Drive ${cDrive.mountPoint} terisi ${cDrive.usedPercent.toFixed(0)}% (kosong ${formatBytes(cDrive.availableSpace)})`,
    });
  }
  if (activePrivacy.length > 0) {
    insights.push({
      tone: "warn",
      text: en
        ? `${activePrivacy[0].device} is currently used by ${activePrivacy[0].appName}`
        : `${activePrivacy[0].device} sedang dipakai oleh ${activePrivacy[0].appName}`,
    });
  }
  const primaryInsight =
    insights[0] || {
      tone: "ok" as const,
      text: en
        ? `All hardware & security sensors nominal (${snapshot.processCount} active processes)`
        : `Semua sensor hardware & keamanan normal (${snapshot.processCount} proses aktif)`,
    };

  const ramSplit = formatBytes(snapshot.memoryUsed).replace(" GB", "");
  const gpuUtil = snapshot.gpu?.utilizationPercent ?? null;
  const netDownLabel = formatSpeed(snapshot.netRxBytesPerSec);
  const netDownParts = netDownLabel.split(" ");
  const netDownNum = netDownParts[0] || "0";
  const netDownUnit = netDownParts[1] || "B/s";

  return (
    <div className="flex flex-col gap-3.5 pb-6">
      {/* Page Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--ind-line)]">
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          <h1 className="text-[20px] font-bold ind-mono tracking-[0.04em] text-[var(--ind-ink)] whitespace-nowrap">
            MYDEVICE<span style={{ color: "var(--accent-hex)" }} className="mx-1.5">/</span>OVERVIEW
          </h1>
          <span
            className="px-2.5 py-1 rounded-[4px] border border-[var(--ind-line)] bg-[var(--ind-mod)] ind-mono text-[10.5px] font-semibold tracking-[0.04em] text-[var(--ind-muted)] whitespace-nowrap"
            title={`${snapshot.osVersion} · Kernel ${snapshot.kernelVersion} · ${snapshot.hostname}`}
          >
            UP {formatUptime(snapshot.uptimeSecs, language).toUpperCase()} · {snapshot.processCount}{" "}
            {en ? "PROC" : "PROS"} · {snapshot.isAdmin ? "ADMIN" : "USER"}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {powerPlans.length > 0 && (
            <div className="hidden xl:flex border border-[var(--ind-line-strong)] rounded-[5px] overflow-hidden bg-[var(--ind-rail)]">
              {powerPlans.map((p) => (
                <button
                  key={p.guid}
                  type="button"
                  onClick={() => handlePowerSwitch(p)}
                  className={`relative px-3 py-[6px] ind-mono text-[10.5px] font-bold tracking-[0.06em] uppercase transition cursor-pointer ${
                    p.isActive
                      ? "bg-[var(--ind-mod-2)] text-[var(--ind-ink)]"
                      : "text-[var(--ind-muted)] hover:text-[var(--ind-ink-2)]"
                  }`}
                >
                  {p.name}
                  {p.isActive && (
                    <span
                      className="absolute left-0 right-0 bottom-0 h-[2.5px]"
                      style={{ backgroundColor: "var(--accent-hex)" }}
                    />
                  )}
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            onClick={onOpenDiagnose}
            title={
              en
                ? '1-Click root-cause check: "Why is my laptop slow / hot?"'
                : 'Diagnosa 1-klik: "Kenapa laptop lemot / panas?"'
            }
            className="ind-act-btn px-3 py-[6px] rounded-[5px] ind-mono text-[10.5px] font-bold tracking-[0.07em] cursor-pointer"
          >
            {en ? "DIAGNOSE" : "DIAGNOSA"}
          </button>
          <button
            type="button"
            onClick={() =>
              api
                .runQuickAction("flush_dns")
                .then((r) => onToast(r.ok ? "success" : "error", r.message))
                .catch((e) => onToast("error", String(e)))
            }
            className="ind-act-btn px-3 py-[6px] rounded-[5px] ind-mono text-[10.5px] font-bold tracking-[0.07em] cursor-pointer"
          >
            FLUSH DNS
          </button>
          <button
            type="button"
            onClick={onToggleCompactMode}
            title={
              en
                ? "Toggle Compact / Full Dashboard layout"
                : "Ganti tampilan Dashboard Ringkas / Lengkap"
            }
            className={`px-2.5 py-[6px] rounded-[5px] ind-mono text-[10.5px] font-bold tracking-[0.07em] cursor-pointer ${
              compactMode ? "border" : "ind-act-btn"
            }`}
            style={
              compactMode
                ? {
                    borderColor: "var(--accent-border)",
                    backgroundColor: "var(--accent-soft)",
                    color: "var(--accent-hex)",
                  }
                : undefined
            }
          >
            {compactMode ? (en ? "FULL" : "LENGKAP") : en ? "COMPACT" : "RINGKAS"}
          </button>
          <button
            type="button"
            onClick={() => loadSecondaryTelemetry(true)}
            disabled={loadingSecondary}
            title={
              en
                ? "Refresh security audit, S.M.A.R.T., cleaner estimate, and ping"
                : "Segarkan audit, S.M.A.R.T., cleaner, dan ping"
            }
            className="ind-act-btn px-2.5 py-[6px] rounded-[5px] ind-mono text-[10.5px] font-bold tracking-[0.07em] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3 h-3 ${loadingSecondary ? "animate-spin" : ""}`} />
            SYNC
          </button>
          <button
            type="button"
            onClick={handleOptimizeNow}
            disabled={optimizing}
            title={
              en
                ? "Safe 1-click maintenance: Trim RAM + Temp (>24h) + Flush DNS"
                : "Perawatan aman 1-klik: Trim RAM + Temp (>24 jam) + Flush DNS"
            }
            className="px-4 py-[6px] rounded-[5px] border ind-mono text-[10.5px] font-bold tracking-[0.08em] text-white transition cursor-pointer hover:opacity-90 disabled:opacity-60"
            style={{
              backgroundColor: "var(--accent-hex)",
              borderColor: "var(--accent-hex)",
            }}
          >
            {optimizing
              ? en
                ? "WORKING..."
                : "PROSES..."
              : en
              ? "OPTIMIZE"
              : "OPTIMALKAN"}
          </button>
        </div>
      </div>

      {/* Slim Insight & Secondary Utilities Strip */}
      <div className="ind-mod px-3.5 py-2 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 min-w-0 text-xs">
          <span
            className="w-[7px] h-[7px] rounded-[1.5px] shrink-0"
            style={{
              backgroundColor: optimizeSummary
                ? "var(--ind-ok)"
                : primaryInsight.tone === "ok"
                ? "var(--ind-ok)"
                : "var(--ind-warn)",
            }}
          />
          <span
            className="truncate font-medium"
            style={{
              color: optimizeSummary ? "var(--ind-ok)" : "var(--ind-ink-2)",
            }}
          >
            {optimizeSummary || primaryInsight.text}
          </span>
          {optimizeSummary && (
            <button
              type="button"
              onClick={() => setOptimizeSummary(null)}
              aria-label={en ? "Dismiss summary" : "Tutup ringkasan"}
              className="text-[var(--ind-muted)] hover:text-[var(--ind-ink)] font-bold cursor-pointer ml-1"
            >
              ×
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={onTrimRam}
            title={
              en
                ? "Safely trim idle RAM working sets via Win32 API"
                : "Bebaskan memori RAM mengendap secara aman lewat Win32 API"
            }
            className="ind-act-btn px-2.5 py-1 rounded-[4px] ind-mono text-[10px] font-bold tracking-[0.06em] cursor-pointer"
          >
            TRIM RAM
          </button>
          <button
            type="button"
            onClick={handleQuickCleanTemp}
            className="ind-act-btn px-2.5 py-1 rounded-[4px] ind-mono text-[10px] font-bold tracking-[0.06em] cursor-pointer"
          >
            {en ? "QUICK CLEAN" : "BERSIH CEPAT"}
          </button>
          <button
            type="button"
            onClick={() =>
              api
                .exportHealthReport()
                .then((p) =>
                  onToast(
                    "success",
                    en ? `HTML report saved: ${p}` : `Laporan HTML dibuat: ${p}`
                  )
                )
                .catch((e) => onToast("error", String(e)))
            }
            className="ind-act-btn px-2.5 py-1 rounded-[4px] ind-mono text-[10px] font-bold tracking-[0.06em] cursor-pointer"
          >
            EXPORT HTML
          </button>
        </div>
      </div>

      {/* ROW 1: 4 Telemetry Instrument Modules (Precision Bezel Cards) */}
      <section className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3.5">
        {/* CPU Card */}
        <InstrumentBezelCard className="min-h-[188px]">
          <div>
            <div className="flex items-center justify-between ind-head">
              <span>CPU</span>
              <span className="ind-mono">
                {snapshot.physicalCores}C/{snapshot.cpuCores.length}T
              </span>
            </div>
            <div className="ind-mono text-[34px] font-bold tracking-[-0.03em] leading-[1.08] text-[var(--ind-ink)] mt-1">
              {snapshot.cpuUsage.toFixed(1)}
              <span className="text-[16px] font-medium text-[var(--ind-muted)] ml-0.5">%</span>
            </div>
          </div>
          <div className="my-2">
            <StepWaveform data={cpuHistory} max={100} height={54} />
          </div>
          <div
            className="ind-mono text-[11px] text-[var(--ind-muted)] truncate"
            title={snapshot.cpuBrand}
          >
            {(snapshot.cpuFrequencyMhz / 1000).toFixed(2)} GHz
            {primaryTemp != null ? ` · ${formatTemp(primaryTemp, tempUnit)}` : ""}
          </div>
        </InstrumentBezelCard>

        {/* RAM Card */}
        <InstrumentBezelCard className="min-h-[188px]">
          <div>
            <div className="flex items-center justify-between ind-head">
              <span>RAM</span>
              <span className="ind-mono">
                {en ? "FREE" : "SISA"} {formatBytes(snapshot.memoryAvailable, 1)}
              </span>
            </div>
            <div className="ind-mono text-[34px] font-bold tracking-[-0.03em] leading-[1.08] text-[var(--ind-ink)] mt-1">
              {snapshot.memoryPercent.toFixed(1)}
              <span className="text-[16px] font-medium text-[var(--ind-muted)] ml-0.5">%</span>
            </div>
          </div>
          <div className="my-2 flex items-center">
            <SegmentedBar
              percent={snapshot.memoryPercent}
              segments={24}
              height={28}
              capAccent
            />
          </div>
          <div className="ind-mono text-[11px] text-[var(--ind-muted)] truncate">
            {ramSplit} / {formatBytes(snapshot.memoryTotal, 1)}
          </div>
        </InstrumentBezelCard>

        {/* GPU Card */}
        <InstrumentBezelCard className="min-h-[188px]">
          <div>
            <div className="flex items-center justify-between ind-head">
              <span>GPU</span>
              {snapshot.gpu?.memoryUsedMb != null && (
                <span className="ind-mono">
                  {snapshot.gpu.memoryUsedMb}
                  {snapshot.gpu.memoryTotalMb ? ` / ${snapshot.gpu.memoryTotalMb} MB` : " MB"}
                </span>
              )}
            </div>
            <div className="ind-mono text-[34px] font-bold tracking-[-0.03em] leading-[1.08] text-[var(--ind-ink)] mt-1">
              {gpuUtil != null ? (
                <>
                  {gpuUtil.toFixed(0)}
                  <span className="text-[16px] font-medium text-[var(--ind-muted)] ml-0.5">%</span>
                </>
              ) : (
                <span className="text-[24px] tracking-[0.04em]">IDLE</span>
              )}
            </div>
          </div>
          <div className="my-1.5">
            <GpuArcGauge percent={gpuUtil ?? gpuHistory[gpuHistory.length - 1] ?? 0} />
          </div>
          <div className="ind-mono text-[11px] text-[var(--ind-muted)] flex items-center justify-between gap-2">
            <span className="shrink-0">
              {snapshot.gpu?.temperatureC != null
                ? formatTemp(snapshot.gpu.temperatureC, tempUnit)
                : snapshot.gpu?.source || "-"}
            </span>
            <span className="truncate text-right" title={snapshot.gpu?.name || ""}>
              {snapshot.gpu?.name || (en ? "Detecting GPU..." : "Mendeteksi GPU...")}
            </span>
          </div>
        </InstrumentBezelCard>

        {/* NET Card */}
        <InstrumentBezelCard className="min-h-[188px]">
          <div>
            <div className="flex items-center justify-between gap-2 ind-head">
              <span>NET</span>
              <span className="ind-mono truncate">
                R {formatSpeed(snapshot.diskReadBytesPerSec)} · W{" "}
                {formatSpeed(snapshot.diskWriteBytesPerSec)}
              </span>
            </div>
            <div className="ind-mono text-[32px] font-bold tracking-[-0.03em] leading-[1.08] text-[var(--ind-ink)] mt-1 truncate">
              {netDownNum}
              <span className="text-[15px] font-medium text-[var(--ind-muted)] ml-1">
                {netDownUnit}
              </span>
            </div>
          </div>
          <div className="my-2">
            <NetWaveIndicator rxData={netDownHistory} txData={netUpHistory} height={54} />
          </div>
          <div className="ind-mono text-[11px] flex items-center gap-3 text-[var(--ind-muted)]">
            <span>▼ {formatSpeed(snapshot.netRxBytesPerSec)}</span>
            <span>
              <span style={{ color: "var(--accent-hex)" }}>▲</span>{" "}
              {formatSpeed(snapshot.netTxBytesPerSec)}
            </span>
          </div>
        </InstrumentBezelCard>
      </section>

      {/* ROW 2: Middle Operational Split */}
      <section className="grid grid-cols-1 lg:grid-cols-[1.55fr_1fr] gap-3.5">
        {/* Left: Active Processes Table */}
        <div className="ind-mod p-4 sm:px-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-2 mb-3">
              <span className="ind-head">{en ? "ACTIVE PROCESSES" : "PROSES AKTIF"}</span>
              <div className="flex border border-[var(--ind-line)] rounded-[4px] overflow-hidden bg-[var(--ind-rail)]">
                {(["ram", "cpu"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setTopMetric(m)}
                    className={`relative px-3 py-[3px] ind-mono text-[10px] font-bold tracking-[0.07em] uppercase cursor-pointer transition ${
                      topMetric === m
                        ? "bg-[var(--ind-mod-2)] text-[var(--ind-ink)]"
                        : "text-[var(--ind-muted)] hover:text-[var(--ind-ink-2)]"
                    }`}
                  >
                    {m}
                    {topMetric === m && (
                      <span
                        className="absolute left-0 right-0 bottom-0 h-[2px]"
                        style={{ backgroundColor: "var(--accent-hex)" }}
                      />
                    )}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-[minmax(120px,1.5fr)_72px_minmax(90px,1.2fr)_84px_76px] items-center gap-3 pb-2 border-b border-[var(--ind-line)] ind-mono text-[10px] font-bold tracking-[0.08em] text-[var(--ind-muted)] uppercase">
              <span>{en ? "PROCESS" : "PROSES"}</span>
              <span>PID</span>
              <span>{en ? "USAGE" : "BEBAN"}</span>
              <span className="text-right">{topMetric === "cpu" ? "CPU" : en ? "MEMORY" : "MEMORI"}</span>
              <span className="text-center">{en ? "ACTION" : "AKSI"}</span>
            </div>

            <div className="divide-y divide-[var(--ind-line)]">
              {sortedTopApps.map((proc, idx) => {
                const ratio =
                  topMetric === "cpu"
                    ? Math.min(100, (proc.cpuUsage / maxTopCpu) * 100)
                    : Math.min(100, (proc.memoryBytes / maxTopMem) * 100);
                const isProtected = PROTECTED_PROCESS_NAMES.has(proc.name.toLowerCase());
                const isConfirming = confirmEndPid === proc.pid;
                const isKilling = killingPid === proc.pid;
                return (
                  <div
                    key={`${proc.pid}-${proc.name}`}
                    className="group grid grid-cols-[minmax(120px,1.5fr)_72px_minmax(90px,1.2fr)_84px_76px] items-center gap-3 py-2.5 text-[12.5px] hover:bg-[var(--ind-mod-2)]/50 transition"
                  >
                    <span className="font-semibold text-[var(--ind-ink)] truncate" title={proc.exePath || proc.name}>
                      {proc.name}
                    </span>
                    <span className="ind-mono text-[11px] text-[var(--ind-muted)]">
                      {proc.pid}
                    </span>
                    <SegmentedBar
                      percent={ratio}
                      segments={16}
                      height={8}
                      capAccent={idx === 0}
                      hot={idx === 0}
                    />
                    <span className="ind-mono text-[12px] font-semibold text-right text-[var(--ind-ink)]">
                      {topMetric === "cpu"
                        ? `${proc.cpuUsage.toFixed(1)}%`
                        : formatBytes(proc.memoryBytes, 1)}
                    </span>
                    <div className="flex justify-center">
                      {isProtected ? (
                        <span className="w-full text-center py-[3px] rounded-[4px] border border-[var(--ind-line)] bg-[var(--ind-rail)] ind-mono text-[9.5px] font-bold tracking-[0.06em] text-[var(--ind-muted)]">
                          LOCKED
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={isKilling}
                          onClick={() => handleEndProcessClick(proc.pid, proc.name)}
                          className={`w-full py-[3px] rounded-[4px] ind-mono text-[9.5px] font-bold tracking-[0.06em] cursor-pointer disabled:opacity-50 ${
                            isConfirming ? "border transition" : "ind-act-danger"
                          }`}
                          style={
                            isConfirming
                              ? {
                                  borderColor: "var(--ind-bad)",
                                  backgroundColor: "var(--ind-bad)",
                                  color: "#ffffff",
                                }
                              : undefined
                          }
                        >
                          {isKilling
                            ? "..."
                            : isConfirming
                            ? en
                              ? "SURE?"
                              : "YAKIN?"
                            : "END"}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <button
            type="button"
            onClick={() => onNavigate("processes")}
            className="mt-3 pt-2.5 border-t border-[var(--ind-line)] flex items-center justify-between ind-mono text-[10.5px] font-semibold tracking-[0.06em] cursor-pointer hover:opacity-85 transition"
          >
            <span className="text-[var(--ind-muted)]">
              {en
                ? `SHOWING ${sortedTopApps.length} OF ${snapshot.processCount} ACTIVE PROCESSES`
                : `MENAMPILKAN ${sortedTopApps.length} DARI ${snapshot.processCount} PROSES AKTIF`}
            </span>
            <span style={{ color: "var(--accent-hex)" }}>
              {en ? "OPEN PROCESS MANAGER →" : "BUKA PROSES →"}
            </span>
          </button>
        </div>

        {/* Right Stack: Storage & Shield */}
        <div className="flex flex-col gap-3.5">
          {/* Storage Module */}
          <div className="ind-mod p-4 sm:px-5">
            {cDrive && (
              <>
                <div className="flex items-center justify-between gap-2 ind-head">
                  <span className="truncate">
                    {en ? "STORAGE" : "PENYIMPANAN"} {cDrive.mountPoint} ·{" "}
                    {cDrive.name || "SYSTEM"}
                  </span>
                  {primarySmart && (
                    <span
                      className="ind-mono shrink-0"
                      style={{
                        color:
                          primarySmart.healthStatus.toLowerCase() === "healthy"
                            ? "var(--ind-ok)"
                            : primarySmart.healthStatus.toLowerCase().includes("warn")
                            ? "var(--ind-warn)"
                            : "var(--ind-bad)",
                      }}
                    >
                      {primarySmart.healthStatus.toUpperCase()}
                      {primarySmart.temperatureC != null
                        ? ` · ${formatTemp(primarySmart.temperatureC, tempUnit)}`
                        : ""}
                    </span>
                  )}
                </div>

                <div className="flex items-baseline justify-between gap-2 mt-1.5">
                  <div className="ind-mono text-[32px] font-bold tracking-[-0.03em] leading-none text-[var(--ind-ink)]">
                    {cDrive.usedPercent.toFixed(1)}
                    <span className="text-[14px] font-medium text-[var(--ind-muted)] ml-0.5">
                      %
                    </span>
                  </div>
                  <div className="ind-mono text-[11.5px] text-[var(--ind-muted)]">
                    {formatBytes(cDrive.usedSpace, 1)} / {formatBytes(cDrive.totalSpace, 1)}
                  </div>
                </div>

                <div className="my-3">
                  <SegmentedBar
                    percent={cDrive.usedPercent}
                    segments={28}
                    height={14}
                    capAccent
                    tone={cDrive.usedPercent > 90 ? "bad" : cDrive.usedPercent > 80 ? "warn" : "neutral"}
                  />
                </div>

                {extraDisks.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 mb-2.5">
                    {extraDisks.slice(0, 3).map((d, i) => (
                      <span
                        key={`${d.mountPoint}-${i}`}
                        className="px-2 py-0.5 rounded-[4px] border border-[var(--ind-line)] bg-[var(--ind-rail)] ind-mono text-[10px] text-[var(--ind-ink-2)]"
                      >
                        {d.mountPoint} {d.usedPercent.toFixed(0)}% ({formatBytes(d.availableSpace, 0)}{" "}
                        {en ? "free" : "sisa"})
                      </span>
                    ))}
                  </div>
                )}

                <div className="pt-2.5 border-t border-[var(--ind-line)] flex items-center justify-between gap-2 text-[11.5px]">
                  <span className="text-[var(--ind-muted)] truncate">
                    CACHE / TEMP{" "}
                    <strong className="ind-mono text-[var(--ind-ink)]">
                      {cleanableBytes != null
                        ? formatBytes(cleanableBytes, 1)
                        : en
                        ? "Scanning..."
                        : "Memindai..."}
                    </strong>
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={handleQuickCleanTemp}
                      className="ind-act-btn px-3 py-1 rounded-[4px] ind-mono text-[10px] font-bold tracking-[0.06em] cursor-pointer"
                    >
                      {en ? "CLEAN NOW" : "BERSIHKAN"}
                    </button>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate("storage")}
                  className="w-full mt-2 pt-2 border-t border-[var(--ind-line)] flex items-center justify-between ind-mono text-[10px] font-semibold tracking-[0.06em] cursor-pointer hover:opacity-85 transition"
                >
                  <span className="text-[var(--ind-muted)]">
                    {snapshot.disks.length} {en ? "PARTITIONS" : "PARTISI"}
                  </span>
                  <span style={{ color: "var(--accent-hex)" }}>
                    {en ? "OPEN STORAGE →" : "BUKA STORAGE →"}
                  </span>
                </button>
              </>
            )}
          </div>

          {/* Shield Status Module */}
          <div className="ind-mod p-4 sm:px-5 flex-1 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between ind-head">
                <span>{en ? "SHIELD STATUS" : "STATUS KEAMANAN"}</span>
                {securityAudit && (
                  <span className="ind-mono text-[18px] font-bold text-[var(--ind-ink)] tracking-[-0.02em] leading-none">
                    {securityAudit.score}
                    <span className="text-[11px] font-medium text-[var(--ind-muted)]">/100</span>
                  </span>
                )}
              </div>

              <div className="mt-2.5 divide-y divide-[var(--ind-line)] border-t border-[var(--ind-line)]">
                {securityAudit ? (
                  securityAudit.checks.slice(0, 5).map((chk) => {
                    const led =
                      chk.status === "ok"
                        ? "var(--ind-ok)"
                        : chk.status === "warning"
                        ? "var(--ind-warn)"
                        : chk.status === "critical"
                        ? "var(--ind-bad)"
                        : "var(--ind-muted)";
                    const label =
                      chk.status === "ok"
                        ? "OK"
                        : chk.status === "warning"
                        ? en
                          ? "CHECK"
                          : "CEK"
                        : chk.status === "critical"
                        ? en
                          ? "CRIT"
                          : "KRITIS"
                        : "INFO";
                    return (
                      <div
                        key={chk.id}
                        className="flex items-center justify-between gap-2 py-[7px] text-[12px]"
                      >
                        <span className="text-[var(--ind-ink-2)] truncate">{chk.title}</span>
                        <span
                          className="ind-led-badge shrink-0"
                          style={
                            chk.status === "warning" || chk.status === "critical"
                              ? {
                                  borderColor:
                                    chk.status === "critical"
                                      ? "var(--ind-bad)"
                                      : "var(--accent-border)",
                                  color: "var(--ind-ink)",
                                }
                              : undefined
                          }
                        >
                          <span
                            className="w-[6px] h-[6px] rounded-[1.5px] shrink-0"
                            style={{ backgroundColor: led }}
                          />
                          {label}
                        </span>
                      </div>
                    );
                  })
                ) : (
                  <div className="py-4 text-center ind-mono text-[11px] text-[var(--ind-muted)]">
                    {en ? "RUNNING SECURITY AUDIT..." : "MENJALANKAN AUDIT KEAMANAN..."}
                  </div>
                )}

                <div className="flex items-center justify-between gap-2 py-[7px] text-[12px]">
                  <span className="text-[var(--ind-ink-2)] truncate">
                    {en ? "Camera & Microphone" : "Kamera & Mikrofon"}
                  </span>
                  <span
                    className="ind-led-badge shrink-0"
                    style={
                      activePrivacy.length > 0
                        ? {
                            borderColor: "var(--ind-bad)",
                            color: "var(--ind-ink)",
                          }
                        : undefined
                    }
                  >
                    <span
                      className="w-[6px] h-[6px] rounded-[1.5px] shrink-0"
                      style={{
                        backgroundColor:
                          activePrivacy.length > 0 ? "var(--ind-bad)" : "var(--ind-muted)",
                      }}
                    />
                    {activePrivacy.length > 0
                      ? `${activePrivacy.length} ${en ? "ACTIVE" : "AKTIF"}`
                      : "IDLE"}
                  </span>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => onNavigate("security")}
              className="mt-2 pt-2 border-t border-[var(--ind-line)] flex items-center justify-between ind-mono text-[10.5px] font-semibold tracking-[0.06em] cursor-pointer hover:opacity-85 transition"
            >
              <span className="text-[var(--ind-muted)]">
                {en ? "REAL-TIME GUARD" : "PROTEKSI REAL-TIME"}
              </span>
              <span style={{ color: "var(--accent-hex)" }}>
                {en ? "OPEN SECURITY →" : "BUKA SECURITY →"}
              </span>
            </button>
          </div>
        </div>
      </section>

      {/* ROW 3: Bottom Hardware Strip (hidden in Compact Mode) */}
      {!compactMode && (
        <section className="grid grid-cols-1 xl:grid-cols-[1.55fr_1fr] gap-3.5">
          {/* Per-Thread CPU Matrix */}
          <div className="ind-mod px-5 py-3.5 flex flex-col justify-between gap-2.5">
            <div className="flex items-center justify-between ind-head">
              <span>
                {en ? "PER-THREAD CPU LOAD" : "BEBAN PER-THREAD CPU"} ({snapshot.cpuCores.length}{" "}
                THREADS)
              </span>
              <span className="ind-mono">
                {snapshot.physicalCores} {en ? "PHYSICAL CORES" : "CORE FISIK"}
              </span>
            </div>

            <div
              className="grid gap-2"
              style={{
                gridTemplateColumns: `repeat(${Math.min(
                  Math.max(snapshot.cpuCores.length, 4),
                  12
                )}, minmax(0, 1fr))`,
              }}
            >
              {snapshot.cpuCores.map((load, i) => {
                const hot = load >= 65;
                return (
                  <div key={i} className="flex flex-col items-center gap-1">
                    <div className="w-full h-[34px] rounded-[3px] border border-[var(--ind-line)] bg-[var(--ind-rail)] flex items-end p-[2px] overflow-hidden">
                      <div
                        className="w-full rounded-[1px]"
                        style={{
                          height: `${Math.max(8, Math.min(100, load))}%`,
                          backgroundColor: hot ? "var(--accent-hex)" : "var(--ind-seg-on)",
                        }}
                      />
                    </div>
                    <span className="ind-mono text-[9.5px] text-[var(--ind-muted)]">
                      T{i} · {Math.round(load)}%
                    </span>
                  </div>
                );
              })}
            </div>

            {snapshot.temperatures.length > 0 && (
              <div className="pt-2 border-t border-[var(--ind-line)] flex flex-wrap items-center gap-2 ind-mono text-[10px] text-[var(--ind-muted)]">
                <span className="font-bold tracking-[0.06em]">
                  {en ? "THERMAL:" : "SUHU:"}
                </span>
                {snapshot.temperatures.slice(0, 6).map((tItem, idx) => (
                  <span
                    key={idx}
                    className="px-2 py-0.5 rounded-[3px] border border-[var(--ind-line)] bg-[var(--ind-rail)] text-[var(--ind-ink-2)]"
                  >
                    {tItem.label}{" "}
                    <strong style={{ color: "var(--accent-hex)" }}>
                      {formatTemp(tItem.celsius, tempUnit)}
                    </strong>
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Link, Gateway & Battery */}
          <div className="ind-mod px-5 py-3.5 flex flex-col justify-between gap-2.5">
            <div className="flex items-center justify-between ind-head">
              <span>{en ? "LINK, GATEWAY & BATTERY" : "JARINGAN, GATEWAY & BATERAI"}</span>
              <span className="ind-mono" style={{ color: "var(--accent-hex)" }}>
                {snapshot.battery?.isCharging
                  ? "AC POWER"
                  : snapshot.battery
                  ? "BATTERY"
                  : "DESKTOP"}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="px-3 py-2.5 rounded-[5px] border border-[var(--ind-line)] bg-[var(--ind-rail)]">
                <div className="ind-mono text-[9.5px] tracking-[0.08em] text-[var(--ind-muted)]">
                  {netDiag?.wifiConnected
                    ? `WI-FI · ${netDiag.rxMbps || netDiag.gateway || "CONNECTED"}`
                    : "NETWORK · GATEWAY"}
                </div>
                <div className="ind-mono text-[12.5px] font-bold text-[var(--ind-ink)] mt-1 truncate">
                  {netDiag?.wifiConnected
                    ? `${netDiag.ssid}${
                        netDiag.signalPercent != null ? ` (${netDiag.signalPercent}%)` : ""
                      }`
                    : netDiag?.gateway || "Ethernet / Offline"}
                </div>
                <div className="ind-mono text-[10px] text-[var(--ind-muted)] mt-0.5">
                  PING{" "}
                  <span style={{ color: "var(--ind-ok)" }}>
                    {netDiag?.pingCloudflareMs != null ? `${netDiag.pingCloudflareMs}ms` : "-"} /{" "}
                    {netDiag?.pingGoogleMs != null ? `${netDiag.pingGoogleMs}ms` : "-"}
                  </span>
                </div>
              </div>

              <div className="px-3 py-2.5 rounded-[5px] border border-[var(--ind-line)] bg-[var(--ind-rail)]">
                <div className="ind-mono text-[9.5px] tracking-[0.08em] text-[var(--ind-muted)]">
                  {en ? "BATTERY" : "BATERAI"}
                  {batteryHealth?.cycleCount != null
                    ? ` · ${batteryHealth.cycleCount} CYC`
                    : ""}
                </div>
                <div className="ind-mono text-[12.5px] font-bold text-[var(--ind-ink)] mt-1 truncate">
                  {snapshot.battery
                    ? `${snapshot.battery.percent}% · ${snapshot.battery.status}`
                    : en
                    ? "AC Direct Power"
                    : "Daya AC Langsung"}
                </div>
                <div className="ind-mono text-[10px] text-[var(--ind-muted)] mt-0.5">
                  {startupCount != null
                    ? `${startupCount} STARTUP`
                    : en
                    ? "STARTUP READY"
                    : "STARTUP SIAP"}
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => onNavigate("health", "specs")}
              className="pt-2 border-t border-[var(--ind-line)] flex items-center justify-between ind-mono text-[10px] font-semibold tracking-[0.06em] cursor-pointer hover:opacity-85 transition"
            >
              <span className="text-[var(--ind-muted)]">
                {en ? "PRIVACY MASK & SPECS" : "SPEK & MODE SCREENSHOT"}
              </span>
              <span style={{ color: "var(--accent-hex)" }}>
                {en ? "OPEN HARDWARE & SPECS →" : "BUKA HARDWARE & SPEK →"}
              </span>
            </button>
          </div>
        </section>
      )}

      {/* ROW 4: Persistent 24-Hour Telemetry History Chart */}
      {!compactMode && (
        <HistoryChart24h
          language={language}
          accentHex={accentHex}
          liveCpu={snapshot.cpuUsage}
          liveRam={snapshot.memoryPercent}
        />
      )}
    </div>
  );
};
