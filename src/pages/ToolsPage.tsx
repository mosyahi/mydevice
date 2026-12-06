import React, { useEffect, useState } from "react";
import {
  BatteryCharging,
  Cpu,
  Globe,
  RefreshCw,
  Shield,
  Terminal,
  FileBarChart,
  Activity,
  Download,
  ShieldAlert,
  HardDrive,
  Zap,
  FileDown,
  Power,
  PictureInPicture2,
  Lock,
  RotateCcw,
} from "lucide-react";
import { api } from "../api";
import type {
  BatteryHealthReport,
  DiskHealthInfo,
  HardwareSpec,
  PowerPlanInfo,
  PrivacyTweakItem,
} from "../types";

interface ToolsPageProps {
  onToast: (type: "success" | "error" | "info", text: string) => void;
}

export const ToolsPage: React.FC<ToolsPageProps> = ({ onToast }) => {
  const [hw, setHw] = useState<HardwareSpec | null>(null);
  const [battery, setBattery] = useState<BatteryHealthReport | null>(null);
  const [diskHealth, setDiskHealth] = useState<DiskHealthInfo[]>([]);
  const [powerPlans, setPowerPlans] = useState<PowerPlanInfo[]>([]);
  const [privacyTweaks, setPrivacyTweaks] = useState<PrivacyTweakItem[]>([]);
  const [autostart, setAutostart] = useState(false);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [actionOutput, setActionOutput] = useState<string | null>(null);

  const loadInfo = async () => {
    setLoading(true);
    try {
      const [h, b, dh, pp, auto, pt] = await Promise.all([
        api.getHardwareSpec().catch((e) => {
          onToast("error", String(e));
          return null;
        }),
        api.getBatteryHealth().catch(() => null),
        api.getDiskHealth().catch(() => []),
        api.getPowerPlans().catch(() => []),
        api.getAutostart().catch(() => false),
        api.getPrivacyTweaks().catch(() => []),
      ]);
      if (h) setHw(h);
      if (b) setBattery(b);
      setDiskHealth(dh);
      setPowerPlans(pp);
      setAutostart(auto);
      setPrivacyTweaks(pt);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadInfo();
  }, []);

  const triggerAction = async (action: string) => {
    try {
      const res = await api.runQuickAction(action);
      onToast(res.ok ? "success" : "error", res.message);
      if (res.output) setActionOutput(res.output);
    } catch (e) {
      onToast("error", String(e));
    }
  };

  const handleSwitchPowerPlan = async (plan: PowerPlanInfo) => {
    try {
      const msg = await api.setPowerPlan(plan.guid);
      onToast("success", `${msg} (${plan.name})`);
      setPowerPlans(await api.getPowerPlans());
      setBattery(await api.getBatteryHealth());
    } catch (e) {
      onToast("error", String(e));
    }
  };

  const handleToggleAutostart = async () => {
    try {
      const next = !autostart;
      const msg = await api.setAutostart(next);
      setAutostart(next);
      onToast("success", msg);
    } catch (e) {
      onToast("error", String(e));
    }
  };

  const handleExportReport = async () => {
    setExporting(true);
    try {
      const path = await api.exportHealthReport();
      onToast("success", `Laporan kesehatan lengkap dibuat & dibuka: ${path}`);
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setExporting(false);
    }
  };

  const handleTogglePrivacyTweak = async (item: PrivacyTweakItem) => {
    try {
      const msg = await api.setPrivacyTweak(item.id, !item.isHardened);
      onToast("success", msg);
      setPrivacyTweaks(await api.getPrivacyTweaks());
    } catch (e) {
      onToast("error", String(e));
    }
  };

  const handleRestorePrivacy = async () => {
    try {
      const msg = await api.restorePrivacyDefaults();
      onToast("info", msg);
      setPrivacyTweaks(await api.getPrivacyTweaks());
    } catch (e) {
      onToast("error", String(e));
    }
  };

  const quickActions = [
    {
      id: "flush_dns",
      title: "Flush DNS Cache",
      desc: "Segarkan cache DNS Windows untuk atasi koneksi lambat/error.",
      icon: Globe,
    },
    {
      id: "battery_report",
      title: "Battery Report HTML",
      desc: "Jalankan powercfg /batteryreport dan buka laporan detail baterai.",
      icon: FileBarChart,
    },
    {
      id: "defender_quick_scan",
      title: "Defender Quick Scan",
      desc: "Mulai pemindaian cepat Windows Defender di latar belakang.",
      icon: Shield,
    },
    {
      id: "open_windows_security",
      title: "Windows Security",
      desc: "Akses langsung panel keamanan bawaan Windows.",
      icon: ShieldAlert,
    },
    {
      id: "open_windows_update",
      title: "Windows Update",
      desc: "Cek pembaruan keamanan & driver Windows terbaru.",
      icon: Download,
    },
    {
      id: "open_resource_monitor",
      title: "Resource Monitor",
      desc: "Buka monitor I/O & jaringan lanjutan Windows (perfmon).",
      icon: Activity,
    },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-50 tracking-tight">
            System Tools, SSD Health & Power
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Power Plan 1-klik, SSD S.M.A.R.T., Auto-Start Windows, Export Laporan HTML &amp; Spek Hardware
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={handleExportReport}
            disabled={exporting}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-semibold text-white cursor-pointer"
          >
            <FileDown className="w-3.5 h-3.5" />
            {exporting ? "Membuat Laporan..." : "Export Health Report (HTML)"}
          </button>
          <button
            onClick={loadInfo}
            disabled={loading}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-medium text-slate-200 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Power Plan Switcher + Auto-Start + Mini Widget */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 rounded-2xl bg-slate-900/75 border border-slate-800/80 p-4 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            <Zap className="w-4 h-4 text-amber-400" />
            1-Klik Power Plan Switcher
          </div>
          <div className="flex flex-wrap gap-2">
            {powerPlans.map((plan) => (
              <button
                key={plan.guid}
                onClick={() => handleSwitchPowerPlan(plan)}
                className={`px-3.5 py-2 rounded-xl text-xs font-semibold border transition cursor-pointer ${
                  plan.isActive
                    ? "bg-amber-500/20 text-amber-300 border-amber-500/45 shadow-sm"
                    : "bg-slate-950/70 hover:bg-slate-800 text-slate-300 border-slate-800"
                }`}
              >
                {plan.isActive ? "● " : ""}
                {plan.name}
              </button>
            ))}
            {powerPlans.length === 0 && (
              <span className="text-xs text-slate-500">Memuat daftar power plan...</span>
            )}
          </div>
        </div>

        <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-4 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-100">
              <Power className="w-4 h-4 text-emerald-400" />
              Auto-Start dengan Windows
            </div>
            <button
              onClick={handleToggleAutostart}
              className={`px-3 py-1 rounded-full text-[11px] font-bold transition cursor-pointer ${
                autostart
                  ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                  : "bg-slate-800 text-slate-400 border border-slate-700"
              }`}
            >
              {autostart ? "AKTIF" : "NONAKTIF"}
            </button>
          </div>
          <button
            onClick={() => api.toggleWidget().catch((e) => onToast("error", String(e)))}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 text-xs font-semibold cursor-pointer"
          >
            <PictureInPicture2 className="w-3.5 h-3.5" />
            Toggle Mini Floating HUD Widget
          </button>
        </div>
      </div>

      {/* Windows Privacy & Telemetry Tweaker (100% Reversible HKCU) */}
      <div className="rounded-xl bg-slate-900 border border-slate-800 p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            <Lock className="w-4 h-4 text-emerald-400" />
            Windows Privacy &amp; Telemetry Tweaker
          </div>
          <button
            onClick={handleRestorePrivacy}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-800 text-[11px] font-medium text-slate-300 cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            Restore Default Windows
          </button>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {privacyTweaks.map((tw) => (
            <div
              key={tw.id}
              className="rounded-lg bg-slate-950 border border-slate-800 p-3.5 flex items-start justify-between gap-3 text-xs"
            >
              <div className="min-w-0">
                <div className="font-semibold text-slate-100">{tw.title}</div>
                <p className="text-[11px] text-slate-400 mt-0.5 leading-relaxed">
                  {tw.description}
                </p>
              </div>
              <button
                onClick={() => handleTogglePrivacyTweak(tw)}
                className={`px-2.5 py-1 rounded-md text-[10px] font-bold border shrink-0 cursor-pointer transition ${
                  tw.isHardened
                    ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/35"
                    : "bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700"
                }`}
              >
                {tw.isHardened ? "Aktif" : "Default"}
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* SSD / Disk Health (S.M.A.R.T.) */}
      <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-5 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            <HardDrive className="w-4.5 h-4.5 text-cyan-400" />
            Kesehatan SSD / HDD (S.M.A.R.T.)
          </div>
          <span className="text-[11px] text-slate-500">
            Detail wear &amp; suhu optimal dengan hak Admin
          </span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {diskHealth.map((d, idx) => (
            <div
              key={`${d.friendlyName}-${idx}`}
              className="rounded-xl bg-slate-950/65 border border-slate-800/80 p-4 space-y-2 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="font-bold text-slate-100 truncate">{d.friendlyName}</div>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                    d.healthStatus.toLowerCase() === "healthy"
                      ? "bg-emerald-500/15 text-emerald-400"
                      : "bg-amber-500/15 text-amber-300"
                  }`}
                >
                  {d.healthStatus}
                </span>
              </div>
              <div className="text-[11px] text-slate-400">
                {d.mediaType} &middot; {d.busType} &middot; {d.sizeGb} GB
              </div>
              <div className="grid grid-cols-3 gap-2 pt-1 text-[11px]">
                <div className="rounded-lg bg-slate-900 p-2">
                  <div className="text-slate-500">Suhu</div>
                  <div className="font-bold text-amber-300">
                    {d.temperatureC != null ? `${d.temperatureC}°C` : "-"}
                  </div>
                </div>
                <div className="rounded-lg bg-slate-900 p-2">
                  <div className="text-slate-500">Wear Level</div>
                  <div className="font-bold text-cyan-300">
                    {d.wearPercent != null ? `${d.wearPercent}%` : "-"}
                  </div>
                </div>
                <div className="rounded-lg bg-slate-900 p-2">
                  <div className="text-slate-500">Jam Nyala</div>
                  <div className="font-bold text-slate-200">
                    {d.powerOnHours != null ? `${d.powerOnHours.toLocaleString()} jam` : "-"}
                  </div>
                </div>
              </div>
            </div>
          ))}
          {diskHealth.length === 0 && (
            <div className="col-span-full text-xs text-slate-500">
              Data fisik S.M.A.R.T. tidak tersedia atau memerlukan hak Administrator.
            </div>
          )}
        </div>
      </div>

      {/* Quick Actions */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
        {quickActions.map((act) => {
          const Icon = act.icon;
          return (
            <button
              key={act.id}
              onClick={() => triggerAction(act.id)}
              className="rounded-2xl bg-slate-900/75 hover:bg-slate-800/80 border border-slate-800/80 hover:border-cyan-500/40 p-4 text-left transition cursor-pointer group"
            >
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-cyan-500/10 border border-cyan-500/20 flex items-center justify-center group-hover:bg-cyan-500/20 transition">
                  <Icon className="w-4.5 h-4.5 text-cyan-400" />
                </div>
                <div className="font-semibold text-sm text-slate-100">{act.title}</div>
              </div>
              <p className="text-[11px] text-slate-400 mt-2 leading-relaxed">{act.desc}</p>
            </button>
          );
        })}
      </div>

      {actionOutput && (
        <div className="rounded-xl bg-slate-950 border border-slate-800 p-3.5 text-xs font-mono text-emerald-300 flex items-start gap-2">
          <Terminal className="w-4 h-4 shrink-0 mt-0.5 text-slate-500" />
          <pre className="whitespace-pre-wrap break-all">{actionOutput}</pre>
        </div>
      )}

      {/* Battery Health & Hardware Specs */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-5 space-y-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            <BatteryCharging className="w-4.5 h-4.5 text-emerald-400" />
            Kesehatan Baterai &amp; Power Plan
          </div>
          {battery ? (
            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
                  <div className="text-slate-400 text-[11px]">Status / Level</div>
                  <div className="text-lg font-bold text-emerald-400 mt-0.5">
                    {battery.hasBattery ? (
                      <>
                        {battery.chargePercent}%{" "}
                        <span className="text-xs font-normal text-slate-300">
                          ({battery.status})
                        </span>
                      </>
                    ) : (
                      <span className="text-sm text-slate-200">AC Power (Desktop)</span>
                    )}
                  </div>
                </div>
                <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
                  <div className="text-slate-400 text-[11px]">Battery Health</div>
                  <div className="text-lg font-bold text-cyan-300 mt-0.5">
                    {battery.healthPercent != null ? `${battery.healthPercent}%` : "N/A"}
                  </div>
                </div>
              </div>
              <div className="divide-y divide-slate-800/70 rounded-xl bg-slate-950/50 border border-slate-800/70 px-3.5">
                <div className="py-2.5 flex justify-between">
                  <span className="text-slate-400">Power Plan Aktif</span>
                  <span className="text-slate-100 font-medium">{battery.powerPlan}</span>
                </div>
                <div className="py-2.5 flex justify-between">
                  <span className="text-slate-400">Design Capacity</span>
                  <span className="text-slate-100 font-mono">
                    {battery.designCapacityMwh
                      ? `${battery.designCapacityMwh.toLocaleString()} mWh`
                      : "-"}
                  </span>
                </div>
                <div className="py-2.5 flex justify-between">
                  <span className="text-slate-400">Full Charge Capacity</span>
                  <span className="text-slate-100 font-mono">
                    {battery.fullChargeCapacityMwh
                      ? `${battery.fullChargeCapacityMwh.toLocaleString()} mWh`
                      : "-"}
                  </span>
                </div>
                <div className="py-2.5 flex justify-between">
                  <span className="text-slate-400">Cycle Count</span>
                  <span className="text-slate-100 font-mono">
                    {battery.cycleCount != null ? battery.cycleCount : "-"}
                  </span>
                </div>
              </div>
            </div>
          ) : (
            <div className="text-xs text-slate-500">Memuat informasi baterai...</div>
          )}
        </div>

        <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-5 space-y-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            <Cpu className="w-4.5 h-4.5 text-cyan-400" />
            Spesifikasi Perangkat
          </div>
          {hw ? (
            <div className="divide-y divide-slate-800/70 rounded-xl bg-slate-950/50 border border-slate-800/70 px-3.5 text-xs">
              {[
                ["Perangkat", `${hw.manufacturer} ${hw.model}`.trim()],
                ["CPU", hw.cpu],
                ["GPU", hw.gpu.join(" / ") || "-"],
                ["RAM", hw.ramSummary],
                ["Motherboard", hw.motherboard || "-"],
                ["BIOS", hw.bios || "-"],
                ["OS", `${hw.osName} (${hw.osBuild})`],
                ["IPv4 Lokal", hw.ipv4Addresses.join(", ") || "-"],
              ].map(([k, v]) => (
                <div key={k} className="py-2.5 flex justify-between gap-4">
                  <span className="text-slate-400 shrink-0">{k}</span>
                  <span className="text-slate-100 text-right font-medium break-words">{v}</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-xs text-slate-500">Memuat spesifikasi hardware...</div>
          )}
        </div>
      </div>
    </div>
  );
};
