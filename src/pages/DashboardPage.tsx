import React from "react";
import {
  Cpu,
  MemoryStick,
  HardDrive,
  Wifi,
  BatteryCharging,
  Battery,
  Clock,
  Layers,
  Thermometer,
  ArrowDown,
  ArrowUp,
  Monitor,
  Activity,
} from "lucide-react";
import type { SystemSnapshot, NavTab } from "../types";
import { formatBytes, formatSpeed, formatUptime } from "../utils/format";
import { Sparkline } from "../components/Sparkline";

interface DashboardPageProps {
  snapshot: SystemSnapshot | null;
  cpuHistory: number[];
  ramHistory: number[];
  gpuHistory: number[];
  netDownHistory: number[];
  netUpHistory: number[];
  onNavigate: (tab: NavTab) => void;
}

export const DashboardPage: React.FC<DashboardPageProps> = ({
  snapshot,
  cpuHistory,
  ramHistory,
  gpuHistory,
  netDownHistory,
  netUpHistory,
  onNavigate,
}) => {
  if (!snapshot) {
    return (
      <div className="h-full flex items-center justify-center text-slate-400 text-sm">
        Menginisialisasi sensor sistem Rust...
      </div>
    );
  }

  const cpuTone =
    snapshot.cpuUsage > 85
      ? "text-rose-400"
      : snapshot.cpuUsage > 60
      ? "text-amber-400"
      : "text-cyan-400";
  const ramTone =
    snapshot.memoryPercent > 85
      ? "text-rose-400"
      : snapshot.memoryPercent > 70
      ? "text-amber-400"
      : "text-emerald-400";
  const gpuUtil = snapshot.gpu?.utilizationPercent ?? null;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-50 tracking-tight">System Overview</h2>
          <p className="text-xs text-slate-400 mt-0.5">
            {snapshot.osVersion} &middot; Kernel {snapshot.kernelVersion}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-300">
            <Clock className="w-3.5 h-3.5 text-cyan-400" />
            <span>Uptime: {formatUptime(snapshot.uptimeSecs)}</span>
          </div>
          <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-300 font-mono">
            <Activity className="w-3.5 h-3.5 text-amber-400" />
            <span>
              Disk R {formatSpeed(snapshot.diskReadBytesPerSec)} / W{" "}
              {formatSpeed(snapshot.diskWriteBytesPerSec)}
            </span>
          </div>
          <button
            onClick={() => onNavigate("processes")}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs text-slate-300 transition cursor-pointer"
          >
            <Layers className="w-3.5 h-3.5 text-emerald-400" />
            <span>{snapshot.processCount} Proses</span>
          </button>
          {snapshot.battery && (
            <button
              onClick={() => onNavigate("tools")}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs text-slate-300 transition cursor-pointer"
            >
              {snapshot.battery.isCharging ? (
                <BatteryCharging className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Battery className="w-3.5 h-3.5 text-amber-400" />
              )}
              <span>
                {snapshot.battery.percent}% ({snapshot.battery.status})
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Primary KPI Cards (4-column responsive grid: CPU, RAM, GPU, Network) */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        {/* CPU Card */}
        <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-4 flex flex-col justify-between">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                <Cpu className="w-3.5 h-3.5 text-cyan-400" />
                Processor
              </div>
              <div className={`text-2xl font-bold mt-1.5 tabular-nums ${cpuTone}`}>
                {snapshot.cpuUsage.toFixed(1)}%
              </div>
              <p className="text-[11px] text-slate-400 mt-0.5 truncate" title={snapshot.cpuBrand}>
                {snapshot.cpuBrand}
              </p>
            </div>
            <div className="text-right text-[10px] text-slate-400 shrink-0">
              <div className="font-semibold text-slate-200">
                {(snapshot.cpuFrequencyMhz / 1000).toFixed(2)} GHz
              </div>
              <div>
                {snapshot.physicalCores}C / {snapshot.cpuCores.length}T
              </div>
            </div>
          </div>
          <div className="mt-3">
            <Sparkline data={cpuHistory} max={100} color="#22d3ee" height={50} />
          </div>
        </div>

        {/* RAM Card */}
        <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-4 flex flex-col justify-between">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                <MemoryStick className="w-3.5 h-3.5 text-emerald-400" />
                Memory (RAM)
              </div>
              <div className={`text-2xl font-bold mt-1.5 tabular-nums ${ramTone}`}>
                {snapshot.memoryPercent.toFixed(1)}%
              </div>
              <p className="text-[11px] text-slate-400 mt-0.5 truncate">
                {formatBytes(snapshot.memoryUsed)} / {formatBytes(snapshot.memoryTotal)}
              </p>
            </div>
            <div className="text-right text-[10px] text-slate-400 shrink-0">
              <div className="font-semibold text-slate-200">
                Free {formatBytes(snapshot.memoryAvailable)}
              </div>
              <div>Swap {formatBytes(snapshot.swapUsed)}</div>
            </div>
          </div>
          <div className="mt-3">
            <Sparkline data={ramHistory} max={100} color="#34d399" height={50} />
          </div>
        </div>

        {/* GPU Card */}
        <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-4 flex flex-col justify-between">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                <Monitor className="w-3.5 h-3.5 text-amber-400" />
                Graphics (GPU)
              </div>
              <div className="text-2xl font-bold mt-1.5 tabular-nums text-amber-300">
                {gpuUtil != null ? `${gpuUtil.toFixed(0)}%` : "Active"}
              </div>
              <p
                className="text-[11px] text-slate-400 mt-0.5 truncate"
                title={snapshot.gpu?.name || "-"}
              >
                {snapshot.gpu?.name || "Tidak terdeteksi"}
              </p>
            </div>
            <div className="text-right text-[10px] text-slate-400 shrink-0">
              {snapshot.gpu?.temperatureC != null && (
                <div className="font-semibold text-amber-300">
                  {snapshot.gpu.temperatureC.toFixed(0)}°C
                </div>
              )}
              {snapshot.gpu?.memoryUsedMb != null && (
                <div>
                  VRAM {snapshot.gpu.memoryUsedMb}
                  {snapshot.gpu.memoryTotalMb ? `/${snapshot.gpu.memoryTotalMb}` : ""} MB
                </div>
              )}
            </div>
          </div>
          <div className="mt-3">
            <Sparkline data={gpuHistory} max={100} color="#fbbf24" height={50} />
          </div>
        </div>

        {/* Network Card */}
        <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-4 flex flex-col justify-between">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                <Wifi className="w-3.5 h-3.5 text-violet-400" />
                Network
              </div>
              <div className="mt-1.5 space-y-0.5">
                <div className="flex items-center gap-1 text-base font-bold text-cyan-300 tabular-nums">
                  <ArrowDown className="w-3.5 h-3.5 text-cyan-400" />
                  {formatSpeed(snapshot.netRxBytesPerSec)}
                </div>
                <div className="flex items-center gap-1 text-xs font-semibold text-violet-300 tabular-nums">
                  <ArrowUp className="w-3 h-3 text-violet-400" />
                  {formatSpeed(snapshot.netTxBytesPerSec)}
                </div>
              </div>
            </div>
            <div className="text-right text-[10px] text-slate-400 shrink-0">
              <div>RX {formatBytes(snapshot.netTotalRx)}</div>
              <div>TX {formatBytes(snapshot.netTotalTx)}</div>
            </div>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-1.5">
            <Sparkline data={netDownHistory} max={1024 * 100} color="#38bdf8" height={44} />
            <Sparkline data={netUpHistory} max={1024 * 50} color="#a78bfa" height={44} />
          </div>
        </div>
      </div>

      {/* Storage Drives & Per-Core CPU */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-5">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
              <HardDrive className="w-4 h-4 text-cyan-400" />
              Storage Drives
            </div>
            <button
              onClick={() => onNavigate("storage")}
              className="text-xs font-medium text-cyan-400 hover:text-cyan-300 cursor-pointer"
            >
              Treemap & Cleaner &rarr;
            </button>
          </div>
          <div className="space-y-3.5">
            {snapshot.disks.map((d, idx) => {
              const barColor =
                d.usedPercent > 90
                  ? "bg-rose-500"
                  : d.usedPercent > 75
                  ? "bg-amber-400"
                  : "bg-gradient-to-r from-cyan-500 to-emerald-400";
              return (
                <div
                  key={`${d.mountPoint}-${idx}`}
                  className="rounded-xl bg-slate-950/60 border border-slate-800/70 p-3.5"
                >
                  <div className="flex items-center justify-between text-xs mb-1.5">
                    <div className="font-semibold text-slate-100 flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded-md bg-slate-800 text-cyan-300 font-mono">
                        {d.mountPoint}
                      </span>
                      <span className="text-slate-300">{d.name || "Local Disk"}</span>
                      <span className="text-[10px] text-slate-500 uppercase">
                        {d.fileSystem} &middot; {d.kind}
                      </span>
                    </div>
                    <span className="font-semibold tabular-nums text-slate-200">
                      {d.usedPercent.toFixed(1)}%
                    </span>
                  </div>
                  <div className="w-full h-2 bg-slate-800 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-500 ${barColor}`}
                      style={{ width: `${Math.min(100, d.usedPercent)}%` }}
                    />
                  </div>
                  <div className="flex justify-between text-[11px] text-slate-400 mt-1.5">
                    <span>Terpakai: {formatBytes(d.usedSpace)}</span>
                    <span>
                      Kosong:{" "}
                      <strong className="text-slate-200">{formatBytes(d.availableSpace)}</strong> /{" "}
                      {formatBytes(d.totalSpace)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-5 flex flex-col justify-between gap-4">
          <div>
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                <Cpu className="w-4 h-4 text-cyan-400" />
                Beban Per-Thread CPU ({snapshot.cpuCores.length} Logical)
              </div>
              <span className="text-[11px] text-slate-500">Live</span>
            </div>
            <div className="grid grid-cols-4 sm:grid-cols-6 gap-2.5">
              {snapshot.cpuCores.map((load, i) => {
                const color =
                  load > 85 ? "bg-rose-500" : load > 60 ? "bg-amber-400" : "bg-cyan-400";
                return (
                  <div
                    key={i}
                    className="rounded-xl bg-slate-950/60 border border-slate-800/70 p-2.5 flex flex-col gap-1.5"
                  >
                    <div className="flex items-center justify-between text-[10px] text-slate-400">
                      <span>C{i}</span>
                      <span className="font-mono text-slate-200">{Math.round(load)}%</span>
                    </div>
                    <div className="h-1.5 w-full bg-slate-800 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${color}`}
                        style={{ width: `${Math.min(100, load)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {snapshot.temperatures.length > 0 && (
            <div className="border-t border-slate-800/80 pt-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-300 mb-2">
                <Thermometer className="w-3.5 h-3.5 text-amber-400" />
                Sensor Suhu Terdeteksi
              </div>
              <div className="flex flex-wrap gap-2">
                {snapshot.temperatures.slice(0, 6).map((t, idx) => (
                  <span
                    key={idx}
                    className="px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800 text-[11px] text-slate-300"
                  >
                    {t.label}: <strong className="text-amber-300">{t.celsius.toFixed(0)}°C</strong>
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
