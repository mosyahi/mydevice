import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  CheckCircle2,
  Download,
  FileBarChart,
  FileDown,
  Flame,
  Gauge,
  Globe,
  Info,
  Leaf,
  Loader2,
  Lock,
  MemoryStick,
  PictureInPicture2,
  Plus,
  Power,
  RefreshCw,
  Rocket,
  RotateCcw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Trash2,
  Zap,
} from "lucide-react";
import { api } from "../api";
import type {
  AppLanguage,
  AutoBoosterConfig,
  OemThermalState,
  PowerPlanInfo,
  PrivacyTweakItem,
} from "../types";

interface ToolsPageProps {
  initialTab?: "booster" | "privacy";
  language?: AppLanguage;
  boosterConfig: AutoBoosterConfig;
  activeBoostApp: string | null;
  onUpdateBooster: (
    updater: AutoBoosterConfig | ((prev: AutoBoosterConfig) => AutoBoosterConfig)
  ) => void;
  onToast: (type: "success" | "error" | "info", text: string) => void;
}

const OVERLAY_EFFICIENCY = "961cc777-2547-4f9d-8174-7d86181b8a7a";
const OVERLAY_PERFORMANCE = "ded574b5-45a0-4f42-8737-46345c09c238";

export const ToolsPage: React.FC<ToolsPageProps> = ({
  initialTab = "booster",
  language = "id",
  boosterConfig,
  activeBoostApp,
  onUpdateBooster,
  onToast,
}) => {
  const en = language === "en";
  const [activeTab, setActiveTab] = useState<"booster" | "privacy">(initialTab);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  const [newRuleExe, setNewRuleExe] = useState("");
  const [newRuleLabel, setNewRuleLabel] = useState("");
  const [runningAppChoices, setRunningAppChoices] = useState<string[]>([]);
  const [loadingRunningApps, setLoadingRunningApps] = useState(false);
  const [powerPlans, setPowerPlans] = useState<PowerPlanInfo[]>([]);
  const [oemThermal, setOemThermal] = useState<OemThermalState | null>(null);
  const [privacyTweaks, setPrivacyTweaks] = useState<PrivacyTweakItem[]>([]);
  const [autostart, setAutostart] = useState(false);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [actionOutput, setActionOutput] = useState<string | null>(null);

  const loadInfo = async (tabOverride?: "booster" | "privacy") => {
    const tab = tabOverride ?? activeTab;
    setLoading(true);
    try {
      if (tab === "privacy") {
        setPrivacyTweaks(await api.getPrivacyTweaks().catch(() => []));
      } else {
        const [pp, oem, auto, priv] = await Promise.all([
          api.getPowerPlans().catch(() => []),
          api.getOemThermalMode().catch(() => null),
          api.getAutostart().catch(() => false),
          privacyTweaks.length === 0
            ? api.getPrivacyTweaks().catch(() => [])
            : Promise.resolve(privacyTweaks),
        ]);
        setPowerPlans(pp);
        setOemThermal(oem);
        setAutostart(auto);
        if (privacyTweaks.length === 0 && priv.length > 0) {
          setPrivacyTweaks(priv);
        }
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadInfo(activeTab);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  const prevLangRef = useRef<AppLanguage>(language);
  useEffect(() => {
    if (prevLangRef.current === language) return;
    prevLangRef.current = language;
    api
      .setAppLanguage(language)
      .then(async () => {
        if (activeTab === "privacy") {
          setPrivacyTweaks(await api.getPrivacyTweaks().catch(() => []));
        } else {
          const [pp, oem, priv] = await Promise.all([
            api.getPowerPlans().catch(() => []),
            api.getOemThermalMode().catch(() => null),
            api.getPrivacyTweaks().catch(() => []),
          ]);
          setPowerPlans(pp);
          setOemThermal(oem);
          if (priv.length > 0) setPrivacyTweaks(priv);
        }
      })
      .catch(() => {});
  }, [language, activeTab]);

  const triggerAction = async (action: string) => {
    if (busyAction) return;
    setBusyAction(`act:${action}`);
    try {
      const res = await api.runQuickAction(action);
      onToast(res.ok ? "success" : "error", res.message);
      if (res.output) setActionOutput(res.output);
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setBusyAction(null);
    }
  };

  const handleSwitchPowerPlan = async (plan: PowerPlanInfo) => {
    if (busyAction) return;
    setBusyAction(`plan:${plan.guid}`);
    try {
      const msg = await api.setPowerPlan(plan.guid);
      onToast("success", `${msg} (${plan.name})`);
      setPowerPlans(await api.getPowerPlans());
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setBusyAction(null);
    }
  };

  const handleSwitchOemThermal = async (modeId: number, label: string) => {
    if (busyAction) return;
    setBusyAction(`oem:${modeId}`);
    try {
      const msg = await api.setOemThermalMode(modeId);
      onToast("success", `${msg} (${label})`);
      setOemThermal(await api.getOemThermalMode());
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleAutostart = async () => {
    if (busyAction) return;
    setBusyAction("autostart");
    try {
      const next = !autostart;
      const msg = await api.setAutostart(next);
      setAutostart(next);
      onToast("success", msg);
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setBusyAction(null);
    }
  };

  const handleExportReport = async () => {
    setExporting(true);
    try {
      const path = await api.exportHealthReport();
      onToast(
        "success",
        en
          ? `Full health report generated & opened: ${path}`
          : `Laporan kesehatan lengkap dibuat & dibuka: ${path}`
      );
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setExporting(false);
    }
  };

  const handleTogglePrivacyTweak = async (item: PrivacyTweakItem) => {
    if (busyAction) return;
    setBusyAction(`tweak:${item.id}`);
    try {
      const msg = await api.setPrivacyTweak(item.id, !item.isHardened);
      onToast("success", msg);
      setPrivacyTweaks(await api.getPrivacyTweaks());
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setBusyAction(null);
    }
  };

  const handleApplyAllPrivacy = async () => {
    if (busyAction) return;
    setBusyAction("apply_all_privacy");
    try {
      const msg = await api.applyAllPrivacyTweaks();
      onToast("success", msg);
      setPrivacyTweaks(await api.getPrivacyTweaks());
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setBusyAction(null);
    }
  };

  const handleRestorePrivacy = async () => {
    if (busyAction) return;
    setBusyAction("restore_privacy");
    try {
      const msg = await api.restorePrivacyDefaults();
      onToast("info", msg);
      setPrivacyTweaks(await api.getPrivacyTweaks());
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setBusyAction(null);
    }
  };

  const handleScanRunningAppsForBooster = async () => {
    if (loadingRunningApps) return;
    setLoadingRunningApps(true);
    try {
      const procs = await api.getProcesses();
      const skip = new Set([
        "system",
        "system idle",
        "registry",
        "smss.exe",
        "csrss.exe",
        "wininit.exe",
        "services.exe",
        "lsass.exe",
        "winlogon.exe",
        "dwm.exe",
        "svchost.exe",
        "explorer.exe",
        "msmpeng.exe",
        "mydevice.exe",
        "msedgewebview2.exe",
        "conhost.exe",
        "runtimebroker.exe",
        "searchhost.exe",
        "sihost.exe",
        "taskhostw.exe",
        "ctfmon.exe",
        "fontdrvhost.exe",
        "shellexperiencehost.exe",
        "startmenuexperiencehost.exe",
        "textinputhost.exe",
        "audiodg.exe",
        "spoolsv.exe",
        "wudfhost.exe",
        "dllhost.exe",
        "memory compression",
      ]);
      const existing = new Set(boosterConfig.rules.map((r) => r.exeName.toLowerCase()));
      const seen = new Set<string>();
      const picked: string[] = [];
      for (const p of procs) {
        const name = p.name.trim();
        const lower = name.toLowerCase();
        if (!lower.endsWith(".exe") || skip.has(lower) || existing.has(lower) || seen.has(lower)) {
          continue;
        }
        const exeLower = p.exePath.toLowerCase();
        if (exeLower.includes("\\windows\\system32\\") || exeLower.includes("\\windows\\syswow64\\")) {
          continue;
        }
        seen.add(lower);
        picked.push(name);
        if (picked.length >= 16) break;
      }
      setRunningAppChoices(picked);
      if (picked.length === 0) {
        onToast(
          "info",
          en
            ? "No additional user apps detected right now. You can pick any .exe manually."
            : "Tidak ada aplikasi tambahan yang sedang berjalan. Kamu bisa pilih file .exe manual."
        );
      }
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setLoadingRunningApps(false);
    }
  };

  const handleAddBoosterRule = (rawExe?: string) => {
    const cleaned = (rawExe ?? newRuleExe)
      .trim()
      .replace(/^"+|"+$/g, "")
      .replace(/[\\/]+$/g, "");
    if (!cleaned) return;
    const parts = cleaned.split(/[\\/]/);
    let exeName = parts[parts.length - 1].trim();
    if (!exeName) return;
    if (!exeName.toLowerCase().endsWith(".exe")) {
      exeName = `${exeName}.exe`;
    }
    const label = newRuleLabel.trim() || exeName.replace(/\.exe$/i, "");
    const exists = boosterConfig.rules.some(
      (r) => r.exeName.toLowerCase() === exeName.toLowerCase()
    );
    if (exists) {
      onToast(
        "info",
        en
          ? `${exeName} is already in Auto-Booster rules.`
          : `${exeName} sudah ada di daftar Auto-Booster.`
      );
      return;
    }
    onUpdateBooster((prev) => ({
      ...prev,
      rules: [
        ...prev.rules,
        {
          id: `custom_${Date.now()}`,
          label,
          exeName,
          category: "custom",
          enabled: true,
        },
      ],
    }));
    setNewRuleExe("");
    setNewRuleLabel("");
    onToast(
      "success",
      en
        ? `Added ${label} (${exeName}) to Auto-Booster.`
        : `${label} (${exeName}) ditambahkan ke Auto-Booster.`
    );
  };

  const isOverlayMode = powerPlans.some((p) => p.kind === "overlay");
  const hardenedCount = useMemo(
    () => privacyTweaks.filter((t) => t.isHardened).length,
    [privacyTweaks]
  );
  const totalPrivacy = privacyTweaks.length;
  const privacyPct = totalPrivacy > 0 ? Math.round((hardenedCount / totalPrivacy) * 100) : 0;

  const privacyGroups = useMemo(() => {
    const defs = [
      {
        key: "telemetry",
        title: en ? "Telemetry & Tracking" : "Telemetri & Pelacakan",
        sub: en
          ? "Stop unnecessary data collection and background profiling"
          : "Hentikan pengumpulan data dan pelacakan yang tidak perlu",
      },
      {
        key: "ads",
        title: en ? "Ads & UI Distractions" : "Iklan & Gangguan UI Windows",
        sub: en
          ? "Keep Start Menu, Lock Screen, and Explorer clean"
          : "Buat Start Menu, Lock Screen, dan Explorer lebih bersih",
      },
      {
        key: "security",
        title: en ? "Security & Extra Privacy" : "Keamanan & Privasi Tambahan",
        sub: en
          ? "Anti-spoofing extensions, clipboard sync, and AI snapshot guards"
          : "Anti-spoofing ekstensi file, sinkronisasi clipboard, dan guard AI",
      },
    ];
    return defs
      .map((g) => ({
        ...g,
        items: privacyTweaks.filter((t) => (t.category || "telemetry") === g.key),
      }))
      .filter((g) => g.items.length > 0);
  }, [privacyTweaks, en]);

  const utilityActions = [
    {
      id: "flush_dns",
      title: "Flush DNS Cache",
      desc: en
        ? "Refresh resolver cache to fix slow or broken websites."
        : "Segarkan cache DNS untuk atasi web lambat atau error.",
      icon: Globe,
      tone: "text-cyan-400 bg-cyan-500/10 border-cyan-500/25",
    },
    {
      id: "restart_explorer",
      title: "Restart Explorer",
      desc: en
        ? "Recover a frozen taskbar, desktop icons, or Start Menu."
        : "Pulihkan taskbar, desktop, atau Start Menu yang freeze.",
      icon: RefreshCw,
      tone: "text-blue-400 bg-blue-500/10 border-blue-500/25",
    },
    {
      id: "battery_report",
      title: "Battery Report HTML",
      desc: en
        ? "Generate and open the official Windows battery report."
        : "Buat & buka laporan siklus baterai resmi Windows.",
      icon: FileBarChart,
      tone: "text-emerald-400 bg-emerald-500/10 border-emerald-500/25",
    },
    {
      id: "open_resource_monitor",
      title: "Resource Monitor",
      desc: en
        ? "Open Windows advanced I/O & network monitor (perfmon)."
        : "Buka monitor I/O & jaringan lanjutan Windows (perfmon).",
      icon: Activity,
      tone: "text-amber-400 bg-amber-500/10 border-amber-500/25",
    },
  ];

  const maintenanceActions = [
    {
      id: "open_memory_diagnostic",
      title: en ? "Memory Diagnostic" : "Tes Memori (mdsched)",
      desc: en
        ? "Check physical RAM modules with Windows Memory Diagnostic."
        : "Cek fisik RAM lewat Windows Memory Diagnostic.",
      icon: MemoryStick,
      tone: "text-indigo-400 bg-indigo-500/10 border-indigo-500/25",
    },
    {
      id: "defender_quick_scan",
      title: "Defender Quick Scan",
      desc: en
        ? "Start a Windows Defender Quick Scan in the background."
        : "Mulai pemindaian cepat Windows Defender di latar belakang.",
      icon: Shield,
      tone: "text-emerald-400 bg-emerald-500/10 border-emerald-500/25",
    },
    {
      id: "open_windows_security",
      title: "Windows Security",
      desc: en
        ? "Open the built-in Windows Security dashboard."
        : "Akses langsung panel proteksi bawaan Windows.",
      icon: ShieldAlert,
      tone: "text-blue-400 bg-blue-500/10 border-blue-500/25",
    },
    {
      id: "open_windows_update",
      title: "Windows Update",
      desc: en
        ? "Check for security patches and driver updates."
        : "Cek pembaruan keamanan & driver Windows terbaru.",
      icon: Download,
      tone: "text-cyan-400 bg-cyan-500/10 border-cyan-500/25",
    },
  ];

  const renderHeader = () => (
    <div className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-50 tracking-tight">System Tools</h2>
          <p className="text-xs text-slate-400 mt-0.5">
            {en
              ? "Adaptive power control, Auto-Booster game rules, quick utilities, and safe Windows privacy tweaks."
              : "Kontrol daya adaptif, Auto-Booster game/app berat, aksi cepat sistem, dan privasi Windows yang aman."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {activeTab === "booster" ? (
            <button
              onClick={handleExportReport}
              disabled={exporting}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-semibold text-white cursor-pointer transition"
            >
              <FileDown className="w-3.5 h-3.5" />
              {exporting
                ? en
                  ? "Generating Report..."
                  : "Membuat Laporan..."
                : "Export Health Report (HTML)"}
            </button>
          ) : (
            <>
              <button
                disabled={busyAction !== null || privacyTweaks.length === 0}
                onClick={handleApplyAllPrivacy}
                className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-semibold text-white cursor-pointer transition"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {en ? "Apply All Safe" : "Terapkan Semua Aman"}
              </button>
              <button
                disabled={busyAction !== null || privacyTweaks.length === 0}
                onClick={handleRestorePrivacy}
                className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 border border-slate-700 text-xs font-medium text-slate-200 cursor-pointer transition"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                {en ? "Restore Defaults" : "Reset Default"}
              </button>
            </>
          )}
          <button
            onClick={() => loadInfo(activeTab)}
            disabled={loading}
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-medium text-slate-200 cursor-pointer transition"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5 p-1 rounded-xl bg-slate-900 border border-slate-800 w-fit">
        <button
          type="button"
          onClick={() => setActiveTab("booster")}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer ${
            activeTab === "booster"
              ? "bg-slate-800 text-slate-50 font-semibold border border-slate-700"
              : "text-slate-400 hover:text-slate-100 border border-transparent"
          }`}
        >
          <Rocket
            className="w-3.5 h-3.5"
            style={activeTab === "booster" ? { color: "var(--accent-hex)" } : undefined}
          />
          {en ? "Power, Booster & Quick Actions" : "Power, Booster & Aksi Cepat"}
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("privacy")}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer ${
            activeTab === "privacy"
              ? "bg-slate-800 text-slate-50 font-semibold border border-slate-700"
              : "text-slate-400 hover:text-slate-100 border border-transparent"
          }`}
        >
          <Lock
            className="w-3.5 h-3.5"
            style={activeTab === "privacy" ? { color: "var(--accent-hex)" } : undefined}
          />
          Privacy Hardening
          {totalPrivacy > 0 && (
            <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
              {hardenedCount}/{totalPrivacy}
            </span>
          )}
        </button>
      </div>
    </div>
  );

  // Privacy Hardening Tab (14 safe HKCU tweaks)
  if (activeTab === "privacy") {
    return (
      <div className="space-y-5 pb-6">
        {renderHeader()}

        {/* Privacy Score Banner */}
        <div className="rounded-2xl bg-gradient-to-br from-emerald-500/10 via-slate-900 to-blue-500/10 border border-emerald-500/30 p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1.5 flex-1 min-w-[240px]">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-100">
              <ShieldCheck className="w-4.5 h-4.5 text-emerald-400" />
              {en ? "Windows Privacy Score:" : "Skor Privasi Windows:"}{" "}
              <span className="text-emerald-400">
                {hardenedCount} / {totalPrivacy || 14} {en ? "Protected" : "Terlindungi"}
              </span>
            </div>
            <div className="h-2 max-w-sm rounded-full bg-slate-950 border border-slate-800 overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-emerald-500 to-cyan-400 transition-all duration-300"
                style={{ width: `${privacyPct}%` }}
              />
            </div>
            <p className="text-[11px] text-slate-400">
              {en
                ? "All 14 tweaks run safely under HKCU (current user) and can be restored to Windows defaults in 1 click."
                : "Seluruh 14 pengaturan bekerja aman di level HKCU (pengguna saat ini) dan bisa dikembalikan ke default Windows kapan saja."}
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <span className="px-3 py-1.5 rounded-lg bg-slate-950/70 border border-slate-800 text-slate-200 font-bold">
              {privacyPct}%
            </span>
          </div>
        </div>

        {privacyTweaks.length === 0 ? (
          <div className="rounded-2xl bg-slate-900/75 border border-slate-800 p-5 text-xs text-slate-400 flex items-center gap-2">
            {loading && <Loader2 className="w-4 h-4 animate-spin" />}
            {loading
              ? en
                ? "Loading privacy settings..."
                : "Memuat pengaturan privasi..."
              : en
              ? "No privacy tweaks reported."
              : "Tidak ada daftar pengaturan privasi yang terbaca."}
          </div>
        ) : (
          <div className="space-y-4">
            {privacyGroups.map((group) => (
              <div key={group.key} className="space-y-2.5">
                <div className="flex flex-wrap items-baseline justify-between gap-2 px-0.5">
                  <div className="text-xs font-bold text-slate-100">
                    {group.title}{" "}
                    <span className="text-slate-500 font-semibold">({group.items.length})</span>
                  </div>
                  <div className="text-[11px] text-slate-400">{group.sub}</div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {group.items.map((tw) => {
                    const busy = busyAction === `tweak:${tw.id}`;
                    return (
                      <div
                        key={tw.id}
                        className="rounded-xl bg-slate-900/80 border border-slate-800 p-3.5 flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-100 flex items-center gap-1.5 flex-wrap">
                            <span>{tw.title}</span>
                            {tw.id === "show_file_extensions" && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-amber-400 text-[9px] font-bold uppercase">
                                Anti-Phishing
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-slate-400 mt-0.5 leading-relaxed">
                            {tw.description}
                          </p>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={tw.isHardened}
                          disabled={busyAction !== null}
                          onClick={() => handleTogglePrivacyTweak(tw)}
                          className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition cursor-pointer disabled:opacity-50 ${
                            tw.isHardened
                              ? "bg-emerald-500 border-emerald-500"
                              : "bg-slate-800 border-slate-700"
                          }`}
                          title={tw.statusLabel}
                        >
                          <span
                            className={`inline-block h-4 w-4 transform rounded-full transition-transform ${
                              tw.isHardened
                                ? "translate-x-6 bg-white"
                                : "translate-x-1 bg-slate-400"
                            }`}
                          />
                          {busy && (
                            <span className="sr-only">Updating...</span>
                          )}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-5 pb-6">
      {renderHeader()}

      {/* Adaptive Power Mode + OEM Thermal / Quick System Toggles */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-2xl bg-slate-900/80 border border-slate-800 p-4 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                <Zap className="w-4 h-4 text-amber-400" />
                {isOverlayMode
                  ? en
                    ? "Windows Power Mode"
                    : "Mode Daya Windows"
                  : en
                  ? "1-Click Power Plan Switcher"
                  : "1-Klik Power Plan Switcher"}
              </div>
              <p className="text-[11px] text-slate-400 mt-0.5">
                {isOverlayMode
                  ? en
                    ? "Native Overlay Scheme — always works on Modern Standby (S0ix) laptops."
                    : "Overlay Scheme native — selalu tersedia di laptop Modern Standby (S0ix)."
                  : en
                  ? "Detected classic Windows power schemes (powercfg)."
                  : "Daftar skema daya klasik Windows (powercfg)."}
              </p>
            </div>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-blue-500/15 border border-blue-500/30 text-blue-300 shrink-0">
              {isOverlayMode ? "Universal Win10/11" : "Classic Plan"}
            </span>
          </div>

          {powerPlans.length === 0 ? (
            <div className="text-xs text-slate-500 py-2">
              {loading
                ? en
                  ? "Loading power modes..."
                  : "Memuat mode daya..."
                : en
                ? "No Windows power modes detected."
                : "Tidak ada daftar mode daya yang terbaca."}
            </div>
          ) : isOverlayMode ? (
            <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-slate-950 border border-slate-800">
              {powerPlans.map((plan) => {
                const gl = plan.guid.toLowerCase();
                const isEff = gl === OVERLAY_EFFICIENCY;
                const isPerf = gl === OVERLAY_PERFORMANCE;
                const Icon = isEff ? Leaf : isPerf ? Flame : Gauge;
                const activeCls = isEff
                  ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/45"
                  : isPerf
                  ? "bg-amber-500/20 text-amber-300 border-amber-500/45"
                  : "bg-blue-500/20 text-blue-300 border-blue-500/45";
                return (
                  <button
                    key={plan.guid}
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => handleSwitchPowerPlan(plan)}
                    className={`px-2 py-2.5 rounded-lg text-[11px] font-semibold border transition disabled:opacity-50 cursor-pointer flex flex-col items-center gap-1 ${
                      plan.isActive
                        ? activeCls
                        : "bg-transparent hover:bg-slate-900 text-slate-400 hover:text-slate-100 border-transparent"
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span className="text-center leading-tight">{plan.name}</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              {powerPlans.map((plan) => (
                <button
                  key={plan.guid}
                  disabled={busyAction !== null}
                  onClick={() => handleSwitchPowerPlan(plan)}
                  className={`px-3.5 py-2 rounded-xl text-xs font-semibold border transition disabled:opacity-50 cursor-pointer ${
                    plan.isActive
                      ? "bg-amber-500/20 text-amber-300 border-amber-500/45 shadow-sm"
                      : "bg-slate-950/70 hover:bg-slate-800 text-slate-300 border-slate-800"
                  }`}
                >
                  {plan.isActive ? "● " : ""}
                  {plan.name}
                </button>
              ))}
            </div>
          )}

          <div className="text-[10.5px] text-slate-500 flex items-center gap-1.5">
            <Info className="w-3 h-3 shrink-0" />
            {isOverlayMode
              ? en
                ? "On desktop PCs with multiple powercfg plans, classic plans appear automatically."
                : "Pada PC desktop dengan banyak plan powercfg, daftar klasik otomatis ditampilkan."
              : en
              ? "Auto-Booster & Focus Mode automatically switch to your highest performance plan."
              : "Auto-Booster & Focus Mode otomatis memilih plan performa tertinggi yang tersedia."}
          </div>
        </div>

        {/* Right card: Auto-detected OEM Thermal Mode (Lenovo LOQ/Legion) OR System Shortcuts */}
        {oemThermal ? (
          <div className="rounded-2xl bg-slate-900/80 border border-slate-800 p-4 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                  <Flame className="w-4 h-4 text-rose-400" />
                  {en ? "OEM Thermal Mode" : "Mode Termal OEM"}
                </div>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  {en
                    ? `Synced with ${oemThermal.vendor} WMI (Fn + Q).`
                    : `Terhubung langsung ke ${oemThermal.vendor} WMI (sinkron Fn + Q).`}
                </p>
              </div>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-violet-500/15 border border-violet-500/30 text-violet-300 shrink-0">
                {oemThermal.modelHint}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-slate-950 border border-slate-800">
              {oemThermal.modes.map((m) => {
                const isActive = oemThermal.activeModeId === m.id;
                const activeCls =
                  m.accent === "blue"
                    ? "bg-blue-500/20 text-blue-300 border-blue-500/45"
                    : m.accent === "red"
                    ? "bg-rose-500/20 text-rose-300 border-rose-500/45"
                    : "bg-slate-700/60 text-slate-50 border-slate-500/50";
                return (
                  <button
                    key={m.id}
                    type="button"
                    disabled={busyAction !== null || oemThermal.requiresAdmin}
                    onClick={() => handleSwitchOemThermal(m.id, m.label)}
                    className={`px-2 py-2.5 rounded-lg text-[11px] font-semibold border transition disabled:opacity-50 cursor-pointer flex flex-col items-center gap-0.5 ${
                      isActive
                        ? activeCls
                        : "bg-transparent hover:bg-slate-900 text-slate-400 hover:text-slate-100 border-transparent"
                    }`}
                  >
                    <span>{m.label}</span>
                    <span className="text-[9.5px] font-normal opacity-80">{m.subtitle}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-slate-500">
              <span className="flex items-center gap-1.5">
                <Info className="w-3 h-3 shrink-0" />
                {oemThermal.requiresAdmin
                  ? en
                    ? "Run as Admin to change Lenovo thermal mode."
                    : "Jalankan sebagai Admin untuk mengganti mode termal."
                  : en
                  ? "Hidden automatically on unsupported hardware."
                  : "Hanya muncul otomatis di perangkat OEM yang didukung."}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={handleToggleAutostart}
                  className={`px-2 py-0.5 rounded-full font-semibold border cursor-pointer ${
                    autostart
                      ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/35"
                      : "bg-slate-800 text-slate-400 border-slate-700"
                  }`}
                >
                  Auto-Start: {autostart ? (en ? "ON" : "AKTIF") : en ? "OFF" : "OFF"}
                </button>
                <button
                  type="button"
                  onClick={() => api.toggleWidget().catch((e) => onToast("error", String(e)))}
                  className="px-2 py-0.5 rounded-full font-semibold bg-cyan-500/10 text-cyan-300 border border-cyan-500/30 cursor-pointer"
                >
                  Mini HUD
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="rounded-2xl bg-slate-900/80 border border-slate-800 p-4 flex flex-col justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                <Power className="w-4 h-4 text-emerald-400" />
                {en ? "Startup & Floating HUD" : "Auto-Start & Mini HUD"}
              </div>
              <p className="text-[11px] text-slate-400 mt-0.5">
                {en
                  ? "Keep MyDevice running quietly in your tray and toggle the floating Mini HUD widget anytime."
                  : "Jalankan MyDevice ringan di system tray dan buka Mini HUD melayang kapan saja."}
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="rounded-xl bg-slate-950 border border-slate-800 p-3 flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-200">
                  {en ? "Auto-Start Windows" : "Auto-Start Windows"}
                </span>
                <button
                  disabled={busyAction !== null}
                  onClick={handleToggleAutostart}
                  className={`px-2.5 py-1 rounded-full text-[10px] font-bold transition disabled:opacity-50 cursor-pointer ${
                    autostart
                      ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                      : "bg-slate-800 text-slate-400 border border-slate-700"
                  }`}
                >
                  {autostart ? (en ? "ON" : "AKTIF") : en ? "OFF" : "NONAKTIF"}
                </button>
              </div>
              <button
                onClick={() => api.toggleWidget().catch((e) => onToast("error", String(e)))}
                className="flex items-center justify-center gap-2 px-3 py-3 rounded-xl bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 text-xs font-semibold cursor-pointer transition"
              >
                <PictureInPicture2 className="w-3.5 h-3.5" />
                Toggle Mini HUD Widget
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Auto-Booster Command Center */}
      <div className="rounded-2xl bg-slate-900/80 border border-slate-800 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <Rocket className="w-4.5 h-4.5 text-amber-400 shrink-0 mt-0.5" />
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-sm font-semibold text-slate-100">
                  {en
                    ? "Auto-Booster Command Center"
                    : "Auto-Booster Command Center"}
                </span>
                {activeBoostApp ? (
                  <span className="px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-500/40 text-amber-300 text-[10px] font-bold">
                    {en ? `BOOSTING: ${activeBoostApp}` : `AKTIF: ${activeBoostApp}`}
                  </span>
                ) : boosterConfig.enabled ? (
                  <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 text-[10px] font-semibold">
                    {en
                      ? `Watching ${boosterConfig.rules.filter((r) => r.enabled).length} rules`
                      : `Siaga ${boosterConfig.rules.filter((r) => r.enabled).length} rule`}
                  </span>
                ) : null}
              </div>
              <p className="text-[11px] text-slate-400 mt-0.5">
                {en
                  ? "Automatically switches to Best/High Performance, trims idle RAM, and opens Mini HUD when selected games or heavy apps launch — restoring everything on exit."
                  : "Otomatis aktifkan Performa Maks, Trim RAM aman & buka Mini HUD saat game/app berat pilihan dibuka — lalu kembali normal saat ditutup."}
              </p>
            </div>
          </div>
          <button
            onClick={() =>
              onUpdateBooster((prev) => ({ ...prev, enabled: !prev.enabled }))
            }
            className={`px-3.5 py-1.5 rounded-full text-xs font-bold border transition cursor-pointer shrink-0 ${
              boosterConfig.enabled
                ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
                : "bg-slate-800 text-slate-400 border-slate-700 hover:text-slate-200"
            }`}
          >
            {boosterConfig.enabled ? (en ? "ENABLED" : "AKTIF") : en ? "OFF" : "NONAKTIF"}
          </button>
        </div>

        {/* Auto-Booster Actions Strip */}
        <div className="flex flex-wrap gap-2 text-xs">
          {(
            [
              ["autoHighPerformance", en ? "Best Performance Mode" : "Power Performa Maks"],
              ["autoTrimRam", en ? "Safe RAM Trim" : "Trim RAM Aman"],
              ["autoShowHud", en ? "Show Mini HUD" : "Tampilkan Mini HUD"],
              ["muteAlerts", en ? "Mute Non-Critical Alerts" : "Redam Alert Non-Kritis"],
            ] as const
          ).map(([field, label]) => (
            <label
              key={field}
              className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-slate-300 cursor-pointer select-none"
            >
              <input
                type="checkbox"
                checked={boosterConfig[field]}
                onChange={(e) =>
                  onUpdateBooster((prev) => ({ ...prev, [field]: e.target.checked }))
                }
                className="accent-amber-500"
              />
              {label}
            </label>
          ))}
        </div>

        {/* Active Rule Grid */}
        {boosterConfig.rules.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {boosterConfig.rules.map((rule) => (
              <div
                key={rule.id}
                className={`flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border text-xs transition ${
                  rule.enabled
                    ? "bg-amber-500/10 border-amber-500/35 text-slate-100"
                    : "bg-slate-950 border-slate-800 text-slate-500"
                }`}
              >
                <div className="min-w-0">
                  <div className="font-semibold truncate">{rule.label}</div>
                  <div className="font-mono text-[10px] opacity-70 truncate">{rule.exeName}</div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={rule.enabled}
                    onClick={() =>
                      onUpdateBooster((prev) => ({
                        ...prev,
                        rules: prev.rules.map((r) =>
                          r.id === rule.id ? { ...r, enabled: !r.enabled } : r
                        ),
                      }))
                    }
                    className={`relative inline-flex h-5 w-9 items-center rounded-full border transition cursor-pointer ${
                      rule.enabled
                        ? "bg-amber-500 border-amber-500"
                        : "bg-slate-800 border-slate-700"
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 transform rounded-full transition-transform ${
                        rule.enabled ? "translate-x-4 bg-white" : "translate-x-0.5 bg-slate-400"
                      }`}
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateBooster((prev) => ({
                        ...prev,
                        rules: prev.rules.filter((r) => r.id !== rule.id),
                      }))
                    }
                    title={en ? "Remove rule" : "Hapus aturan"}
                    className="p-1 rounded-md hover:bg-rose-500/20 text-slate-500 hover:text-rose-400 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Running Apps Quick Picker */}
        {runningAppChoices.length > 0 && (
          <div className="rounded-xl bg-slate-950/80 border border-slate-800 p-3 space-y-2">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>
                {en
                  ? "Click any running app on your PC to add:"
                  : "Klik aplikasi yang sedang berjalan di PC ini untuk menambahkan:"}
              </span>
              <button
                type="button"
                onClick={() => setRunningAppChoices([])}
                className="text-slate-500 hover:text-slate-200 cursor-pointer"
              >
                {en ? "Hide" : "Tutup"}
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {runningAppChoices.map((exe) => (
                <button
                  key={exe}
                  type="button"
                  onClick={() => {
                    handleAddBoosterRule(exe);
                    setRunningAppChoices((prev) => prev.filter((x) => x !== exe));
                  }}
                  className="px-2.5 py-1 rounded-full bg-slate-900 hover:bg-amber-500/20 border border-slate-700 hover:border-amber-500/40 text-[11px] font-mono text-slate-200 cursor-pointer"
                >
                  + {exe}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Add Custom Rule */}
        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          <button
            type="button"
            disabled={loadingRunningApps}
            onClick={handleScanRunningAppsForBooster}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 border border-slate-700 text-xs font-medium text-slate-200 cursor-pointer"
          >
            {loadingRunningApps ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Activity className="w-3.5 h-3.5 text-amber-400" />
            )}
            {en ? "From Running Apps" : "Dari App Berjalan"}
          </button>
          <input
            type="text"
            value={newRuleLabel}
            onChange={(e) => setNewRuleLabel(e.target.value)}
            placeholder={en ? "Label (optional)" : "Nama app (opsional)"}
            className="w-40 px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-amber-500/50"
          />
          <input
            type="text"
            value={newRuleExe}
            onChange={(e) => setNewRuleExe(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleAddBoosterRule()}
            placeholder={
              en ? "Process exe (e.g. eldenring.exe)" : "Nama file .exe (misal eldenring.exe)"
            }
            className="flex-1 min-w-[200px] px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-amber-500/50"
          />
          <button
            type="button"
            onClick={async () => {
              const picked = await api.pickFile(
                en ? "Select Game or App (.exe)" : "Pilih Game atau Aplikasi (.exe)"
              );
              if (picked) handleAddBoosterRule(picked);
            }}
            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 cursor-pointer"
          >
            {en ? "Browse .exe..." : "Pilih .exe..."}
          </button>
          <button
            type="button"
            onClick={() => handleAddBoosterRule()}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-xs font-semibold text-white cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            {en ? "Add" : "Tambah"}
          </button>
        </div>
      </div>

      {/* Categorized Quick Actions (2x2 + 2x2) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="space-y-2.5">
          <div className="text-[10.5px] font-bold uppercase tracking-wider text-slate-500 px-0.5">
            {en ? "Network & Quick Utilities" : "Jaringan & Utilitas Cepat"}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {utilityActions.map((act) => {
              const Icon = act.icon;
              return (
                <button
                  key={act.id}
                  disabled={busyAction !== null}
                  onClick={() => triggerAction(act.id)}
                  className="rounded-xl bg-slate-900/80 hover:bg-slate-800/80 border border-slate-800 hover:border-slate-700 p-3.5 text-left transition disabled:opacity-50 cursor-pointer flex items-start gap-3"
                >
                  <div
                    className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 ${act.tone}`}
                  >
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="font-semibold text-xs text-slate-100">{act.title}</div>
                    <p className="text-[10.5px] text-slate-400 mt-0.5 leading-snug">{act.desc}</p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-2.5">
          <div className="text-[10.5px] font-bold uppercase tracking-wider text-slate-500 px-0.5">
            {en ? "Security & Maintenance" : "Keamanan & Pemeliharaan"}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {maintenanceActions.map((act) => {
              const Icon = act.icon;
              return (
                <button
                  key={act.id}
                  disabled={busyAction !== null}
                  onClick={() => triggerAction(act.id)}
                  className="rounded-xl bg-slate-900/80 hover:bg-slate-800/80 border border-slate-800 hover:border-slate-700 p-3.5 text-left transition disabled:opacity-50 cursor-pointer flex items-start gap-3"
                >
                  <div
                    className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 ${act.tone}`}
                  >
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="font-semibold text-xs text-slate-100">{act.title}</div>
                    <p className="text-[10.5px] text-slate-400 mt-0.5 leading-snug">{act.desc}</p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {actionOutput && (
        <div className="rounded-xl bg-slate-950 border border-slate-800 p-3.5 text-xs font-mono text-emerald-300 flex items-start gap-2">
          <Terminal className="w-4 h-4 shrink-0 mt-0.5 text-slate-500" />
          <pre className="whitespace-pre-wrap break-all">{actionOutput}</pre>
        </div>
      )}
    </div>
  );
};
