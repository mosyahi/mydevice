import React, { useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  Activity,
  CheckCircle2,
  Download,
  FileBarChart,
  FileDown,
  Flame,
  FolderOpen,
  Gauge,
  Globe,
  Info,
  Leaf,
  Loader2,
  Lock,
  MemoryStick,
  Plus,
  RefreshCw,
  Rocket,
  RotateCcw,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Trash2,
  Wrench,
  X,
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
import { SegmentedBar } from "../components/industrial/Instruments";

type ToolsTab = "power" | "booster" | "utils" | "privacy";
type UtilCategory = "all" | "net" | "sys" | "sec";
type PrivacyFilter = "all" | "off" | "on" | "telemetry" | "ads" | "security";
type AddAppSource = "running" | "manual" | "browse";

const LedDot: React.FC<{ color: string }> = ({ color }) => (
  <span
    className="w-1.5 h-1.5 rounded-[1px] shrink-0"
    style={{ backgroundColor: color }}
  />
);

const ToggleSwitch: React.FC<{
  checked: boolean;
  onToggle: () => void;
  disabled?: boolean;
  activeColor?: string;
  title?: string;
}> = ({ checked, onToggle, disabled, activeColor = "var(--accent-hex)", title }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    disabled={disabled}
    onClick={onToggle}
    title={title}
    className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-[4px] border transition cursor-pointer disabled:opacity-50 ${
      checked
        ? "border-transparent"
        : "bg-[var(--ind-rail)] border-[var(--ind-line-strong)]"
    }`}
    style={checked ? { backgroundColor: activeColor } : undefined}
  >
    <span
      className={`inline-block h-3.5 w-3.5 transform rounded-[2px] transition-transform ${
        checked ? "translate-x-[18px] bg-white" : "translate-x-[2px] bg-[var(--ind-muted)]"
      }`}
    />
  </button>
);

interface ToolsPageProps {
  initialTab?: ToolsTab;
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
  initialTab = "power",
  language = "id",
  boosterConfig,
  activeBoostApp,
  onUpdateBooster,
  onToast,
}) => {
  const en = language === "en";
  const [activeTab, setActiveTab] = useState<ToolsTab>(initialTab);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  const [newRuleExe, setNewRuleExe] = useState("");
  const [newRuleLabel, setNewRuleLabel] = useState("");
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [addSource, setAddSource] = useState<AddAppSource>("running");
  const [runningAppChoices, setRunningAppChoices] = useState<string[]>([]);
  const [loadingRunningApps, setLoadingRunningApps] = useState(false);

  const [powerPlans, setPowerPlans] = useState<PowerPlanInfo[]>([]);
  const [oemThermal, setOemThermal] = useState<OemThermalState | null>(null);
  const [privacyTweaks, setPrivacyTweaks] = useState<PrivacyTweakItem[]>([]);
  const [autostart, setAutostart] = useState(false);
  const [widgetOpen, setWidgetOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [actionOutput, setActionOutput] = useState<string | null>(null);
  const [confirmUtility, setConfirmUtility] = useState<{
    id: string;
    title: string;
    risk: string;
    warning: string;
  } | null>(null);

  const [utilCategory, setUtilCategory] = useState<UtilCategory>("all");
  const [privacyFilter, setPrivacyFilter] = useState<PrivacyFilter>("all");
  const [privacySearch, setPrivacySearch] = useState("");

  useEffect(() => {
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

  useEffect(() => {
    if (!addModalOpen && !confirmUtility) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setAddModalOpen(false);
        setConfirmUtility(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [addModalOpen, confirmUtility]);

  const loadInfo = async (tabOverride?: ToolsTab) => {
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
        const [pp, oem, priv] = await Promise.all([
          api.getPowerPlans().catch(() => []),
          api.getOemThermalMode().catch(() => null),
          api.getPrivacyTweaks().catch(() => []),
        ]);
        setPowerPlans(pp);
        setOemThermal(oem);
        if (priv.length > 0) setPrivacyTweaks(priv);
      })
      .catch(() => {});
  }, [language]);

  const triggerAction = async (action: string, title?: string) => {
    if (busyAction) return;
    setBusyAction(`act:${action}`);
    try {
      const res = await api.runQuickAction(action);
      onToast(res.ok ? "success" : "error", res.message);
      const outputText = res.output || res.message;
      if (outputText) {
        setActionOutput(title ? `[${title}]\n${outputText}` : outputText);
      }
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

  const handleToggleHud = async () => {
    try {
      await api.toggleWidget();
      window.setTimeout(() => {
        api.isWidgetVisible().then(setWidgetOpen).catch(() => {});
      }, 300);
    } catch (e) {
      onToast("error", String(e));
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
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setLoadingRunningApps(false);
    }
  };

  const openAddAppModal = (source: AddAppSource = "running") => {
    setAddSource(source);
    setAddModalOpen(true);
    if (source === "running") {
      handleScanRunningAppsForBooster();
    }
  };

  const handleAddBoosterRule = (rawExe?: string): boolean => {
    const cleaned = (rawExe ?? newRuleExe)
      .trim()
      .replace(/^"+|"+$/g, "")
      .replace(/[\\/]+$/g, "");
    if (!cleaned) return false;
    const parts = cleaned.split(/[\\/]/);
    let exeName = parts[parts.length - 1].trim();
    if (!exeName) return false;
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
      return false;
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
    return true;
  };

  const isOverlayMode = powerPlans.some((p) => p.kind === "overlay");
  const activePowerPlan = powerPlans.find((p) => p.isActive) ?? null;
  const activeRuleCount = boosterConfig.rules.filter((r) => r.enabled).length;
  const hardenedCount = useMemo(
    () => privacyTweaks.filter((t) => t.isHardened).length,
    [privacyTweaks]
  );
  const totalPrivacy = privacyTweaks.length;
  const privacyPct = totalPrivacy > 0 ? Math.round((hardenedCount / totalPrivacy) * 100) : 0;

  const quickUtilities = useMemo(
    () => [
      {
        id: "flush_dns",
        category: "net" as const,
        title: "Flush DNS Cache",
        desc: en
          ? "Website slow, failing to load, or after changing DNS servers."
          : "Website lambat, gagal dimuat, atau habis ganti DNS.",
        risk: en ? "SAFE" : "AMAN",
        riskColor: "var(--ind-ok)",
        icon: Globe,
      },
      {
        id: "restart_explorer",
        category: "sys" as const,
        title: "Restart Explorer",
        desc: en
          ? "Recover a frozen taskbar, desktop icons, or Start Menu."
          : "Taskbar, ikon desktop, atau Start Menu terasa macet.",
        risk: "RESTART SHELL",
        riskColor: "var(--ind-warn)",
        icon: RefreshCw,
      },
      {
        id: "battery_report",
        category: "sys" as const,
        title: "Battery Report HTML",
        desc: en
          ? "Generate and open the official Windows battery cycle report."
          : "Cek histori siklus & kapasitas baterai resmi Windows.",
        risk: en ? "SAFE" : "AMAN",
        riskColor: "var(--ind-ok)",
        icon: FileBarChart,
      },
      {
        id: "open_resource_monitor",
        category: "sys" as const,
        title: "Resource Monitor",
        desc: en
          ? "Open Windows built-in I/O & network activity monitor."
          : "Grafik I/O disk & koneksi jaringan bawaan Windows.",
        risk: en ? "OPEN APP" : "BUKA APP",
        riskColor: "var(--ind-ink-2)",
        icon: Activity,
      },
      {
        id: "open_memory_diagnostic",
        category: "sec" as const,
        title: en ? "Memory Diagnostic (mdsched)" : "Tes Memori RAM (mdsched)",
        desc: en
          ? "Experiencing BSODs or suspecting faulty physical RAM."
          : "Laptop sering BSOD atau curiga modul RAM bermasalah.",
        risk: en ? "REBOOT REQ" : "BUTUH RESTART",
        riskColor: "var(--ind-warn)",
        icon: MemoryStick,
      },
      {
        id: "defender_quick_scan",
        category: "sec" as const,
        title: "Defender Quick Scan",
        desc: en
          ? "Run a fast Microsoft Defender threat scan in the background."
          : "Pindai cepat ancaman umum di latar belakang.",
        risk: en ? "SAFE" : "AMAN",
        riskColor: "var(--ind-ok)",
        icon: Shield,
      },
      {
        id: "open_windows_security",
        category: "sec" as const,
        title: "Windows Security",
        desc: en
          ? "Open built-in Windows antivirus & firewall dashboard."
          : "Buka pengaturan antivirus & firewall bawaan Windows.",
        risk: en ? "OPEN APP" : "BUKA APP",
        riskColor: "var(--ind-ink-2)",
        icon: ShieldAlert,
      },
      {
        id: "open_windows_update",
        category: "sec" as const,
        title: "Windows Update",
        desc: en
          ? "Check for the latest security patches and driver updates."
          : "Cek patch keamanan terbaru dan pembaruan sistem.",
        risk: en ? "OPEN APP" : "BUKA APP",
        riskColor: "var(--ind-ink-2)",
        icon: Download,
      },
    ],
    [en]
  );

  const filteredUtilities = useMemo(() => {
    if (utilCategory === "all") return quickUtilities;
    return quickUtilities.filter((u) => u.category === utilCategory);
  }, [quickUtilities, utilCategory]);

  const filteredPrivacyTweaks = useMemo(() => {
    const q = privacySearch.trim().toLowerCase();
    return privacyTweaks.filter((t) => {
      if (privacyFilter === "on" && !t.isHardened) return false;
      if (privacyFilter === "off" && t.isHardened) return false;
      if (
        (privacyFilter === "telemetry" ||
          privacyFilter === "ads" ||
          privacyFilter === "security") &&
        (t.category || "telemetry") !== privacyFilter
      ) {
        return false;
      }
      if (
        q &&
        !t.title.toLowerCase().includes(q) &&
        !t.description.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [privacyTweaks, privacyFilter, privacySearch]);

  const renderHeader = () => (
    <div className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="ind-mono text-[10px] font-bold tracking-[0.12em] uppercase text-[var(--ind-muted)]">
            MYDEVICE / SYSTEM TOOLS
          </div>
          <h2 className="text-[20px] font-bold text-[var(--ind-ink)] tracking-tight mt-0.5">
            System Tools
          </h2>
          <p className="text-[12px] text-[var(--ind-muted)] mt-0.5">
            {en
              ? "Power control, heavy app automation, quick repair utilities, and safe Windows privacy."
              : "Kontrol daya, otomatisasi game/app berat, utilitas perbaikan cepat, dan privasi Windows."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {activeTab === "booster" ? (
            <button
              type="button"
              onClick={() => openAddAppModal("running")}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[6px] ind-mono text-[11px] font-semibold text-white hover:brightness-110 transition cursor-pointer"
              style={{ backgroundColor: "var(--accent-hex)" }}
            >
              <Plus className="w-3.5 h-3.5" />
              {en ? "Add Game / App" : "Tambah Game / App"}
            </button>
          ) : activeTab === "privacy" ? (
            <>
              <button
                type="button"
                disabled={busyAction !== null || privacyTweaks.length === 0}
                onClick={handleApplyAllPrivacy}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[6px] ind-mono text-[11px] font-semibold text-white hover:brightness-110 transition disabled:opacity-40 cursor-pointer"
                style={{ backgroundColor: "var(--accent-hex)" }}
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {en ? "Apply All Safe" : "Terapkan Semua Aman"}
              </button>
              <button
                type="button"
                disabled={busyAction !== null || privacyTweaks.length === 0}
                onClick={handleRestorePrivacy}
                className="ind-act-btn inline-flex items-center gap-1.5 px-3 py-2 rounded-[6px] ind-mono text-[11px] font-semibold disabled:opacity-50 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                {en ? "Reset Default" : "Reset Default"}
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={handleExportReport}
              disabled={exporting}
              className="ind-act-btn inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[6px] ind-mono text-[11px] font-semibold disabled:opacity-40 cursor-pointer"
            >
              <FileDown className="w-3.5 h-3.5" />
              {exporting
                ? en
                  ? "Generating..."
                  : "Membuat..."
                : "Export Health Report (HTML)"}
            </button>
          )}
          <button
            type="button"
            onClick={() => loadInfo(activeTab)}
            disabled={loading}
            className="ind-act-btn inline-flex items-center gap-1.5 px-3 py-2 rounded-[6px] ind-mono text-[11px] font-semibold cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Clean 4-Tab Underline Navigation */}
      <div className="flex items-center gap-1 overflow-x-auto border-b border-[var(--ind-line)]">
        {(
          [
            {
              id: "power" as ToolsTab,
              label: en ? "Power & Performance" : "Power & Performa",
              icon: Zap,
              badge: null,
              badgeOk: false,
            },
            {
              id: "booster" as ToolsTab,
              label: "Auto-Booster",
              icon: Rocket,
              badge: String(activeRuleCount),
              badgeOk: false,
            },
            {
              id: "utils" as ToolsTab,
              label: en ? "Quick Utilities" : "Utilitas Cepat",
              icon: Wrench,
              badge: String(quickUtilities.length),
              badgeOk: false,
            },
            {
              id: "privacy" as ToolsTab,
              label: en ? "Privacy" : "Privasi",
              icon: Lock,
              badge: totalPrivacy > 0 ? `${hardenedCount}/${totalPrivacy}` : null,
              badgeOk: hardenedCount > 0,
            },
          ] as const
        ).map((tab) => {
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
              {tab.label}
              {tab.badge && (
                <span
                  className="ind-mono text-[10px] font-bold px-1.5 py-[1px] rounded-[3px] bg-[var(--ind-rail)] border border-[var(--ind-line)]"
                  style={{ color: tab.badgeOk ? "var(--ind-ok)" : "var(--ind-muted)" }}
                >
                  {tab.badge}
                </span>
              )}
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

  const renderAddAppModal = () => {
    if (!addModalOpen) return null;
    return (
      <div
        className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
        onClick={() => setAddModalOpen(false)}
      >
        <div
          className="w-full max-w-md rounded-[8px] bg-[var(--ind-bg)] border border-[var(--ind-line-strong)] shadow-2xl overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="px-4 py-3 bg-[var(--ind-rail)] border-b border-[var(--ind-line)] flex items-center justify-between gap-2">
            <div>
              <div className="ind-mono text-[9.5px] font-bold tracking-[0.08em] uppercase text-[var(--ind-muted)]">
                AUTO-BOOSTER <span style={{ color: "var(--accent-hex)" }}>/</span>{" "}
                {en ? "ADD APP" : "TAMBAH APP"}
              </div>
              <h3 className="text-[13.5px] font-bold text-[var(--ind-ink)] mt-0.5">
                {en ? "Select Game or Heavy App" : "Pilih Game atau Aplikasi Berat"}
              </h3>
            </div>
            <button
              type="button"
              onClick={() => setAddModalOpen(false)}
              aria-label="Close"
              className="w-7 h-7 rounded-[4px] bg-[var(--ind-mod)] hover:bg-[var(--ind-mod-2)] border border-[var(--ind-line)] flex items-center justify-center text-[var(--ind-muted)] hover:text-[var(--ind-ink)] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="p-4 space-y-3.5">
            <div className="grid grid-cols-3 gap-1 p-1 rounded-[5px] bg-[var(--ind-rail)] border border-[var(--ind-line)]">
              {(
                [
                  { id: "running" as AddAppSource, label: en ? "Running Apps" : "App Berjalan" },
                  { id: "manual" as AddAppSource, label: en ? "Type Manual" : "Ketik Manual" },
                  { id: "browse" as AddAppSource, label: en ? "Browse .exe" : "Pilih .exe" },
                ] as const
              ).map((src) => {
                const active = addSource === src.id;
                return (
                  <button
                    key={src.id}
                    type="button"
                    onClick={() => {
                      setAddSource(src.id);
                      if (src.id === "running" && runningAppChoices.length === 0) {
                        handleScanRunningAppsForBooster();
                      }
                    }}
                    className={`py-1.5 rounded-[4px] ind-mono text-[10.5px] font-semibold cursor-pointer transition ${
                      active
                        ? "text-white"
                        : "text-[var(--ind-muted)] hover:text-[var(--ind-ink)]"
                    }`}
                    style={active ? { backgroundColor: "var(--accent-hex)" } : undefined}
                  >
                    {src.label}
                  </button>
                );
              })}
            </div>

            {addSource === "running" && (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-[11px] text-[var(--ind-muted)]">
                  <span>
                    {en
                      ? "Click any running app below to add:"
                      : "Klik aplikasi yang sedang berjalan untuk langsung ditambahkan:"}
                  </span>
                  <button
                    type="button"
                    onClick={handleScanRunningAppsForBooster}
                    disabled={loadingRunningApps}
                    className="ind-mono text-[10px] font-bold hover:opacity-80 cursor-pointer shrink-0 ml-2"
                    style={{ color: "var(--accent-hex)" }}
                  >
                    {loadingRunningApps ? "..." : en ? "Rescan" : "Pindai ulang"}
                  </button>
                </div>
                {loadingRunningApps ? (
                  <div className="py-6 flex items-center justify-center gap-2 text-[12px] text-[var(--ind-muted)]">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    {en ? "Scanning running apps..." : "Memindai aplikasi berjalan..."}
                  </div>
                ) : runningAppChoices.length === 0 ? (
                  <div className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-4 text-center text-[11.5px] text-[var(--ind-muted)]">
                    {en
                      ? "No extra user apps detected. Try Browse .exe or Type Manual."
                      : "Tidak ada aplikasi tambahan terdeteksi. Gunakan Pilih .exe atau Ketik Manual."}
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-1.5 max-h-48 overflow-y-auto">
                    {runningAppChoices.map((exe) => (
                      <button
                        key={exe}
                        type="button"
                        onClick={() => {
                          if (handleAddBoosterRule(exe)) {
                            setRunningAppChoices((prev) => prev.filter((x) => x !== exe));
                            setAddModalOpen(false);
                          }
                        }}
                        className="ind-act-btn px-2.5 py-1.5 rounded-[4px] ind-mono text-[11px] font-semibold cursor-pointer"
                      >
                        + {exe}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {addSource === "manual" && (
              <div className="space-y-2.5">
                <input
                  type="text"
                  value={newRuleLabel}
                  onChange={(e) => setNewRuleLabel(e.target.value)}
                  placeholder={en ? "Display name (optional)" : "Nama tampilan (opsional)"}
                  className="w-full px-3 py-2 rounded-[5px] bg-[var(--ind-rail)] border border-[var(--ind-line-strong)] text-[12px] text-[var(--ind-ink)] placeholder:text-[var(--ind-muted)] focus:outline-none focus:border-[var(--accent-hex)]"
                />
                <input
                  type="text"
                  value={newRuleExe}
                  onChange={(e) => setNewRuleExe(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && handleAddBoosterRule()) {
                      setAddModalOpen(false);
                    }
                  }}
                  placeholder={en ? "e.g. eldenring.exe" : "contoh: eldenring.exe"}
                  className="w-full px-3 py-2 rounded-[5px] bg-[var(--ind-rail)] border border-[var(--ind-line-strong)] ind-mono text-[12px] text-[var(--ind-ink)] placeholder:text-[var(--ind-muted)] focus:outline-none focus:border-[var(--accent-hex)]"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (handleAddBoosterRule()) setAddModalOpen(false);
                  }}
                  className="w-full py-2 rounded-[5px] ind-mono text-[11px] font-bold uppercase text-white hover:brightness-110 transition cursor-pointer"
                  style={{ backgroundColor: "var(--accent-hex)" }}
                >
                  {en ? "Add to Auto-Booster" : "Tambahkan ke Auto-Booster"}
                </button>
              </div>
            )}

            {addSource === "browse" && (
              <div className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-5 text-center space-y-3">
                <FolderOpen
                  className="w-7 h-7 mx-auto"
                  style={{ color: "var(--accent-hex)" }}
                />
                <div>
                  <div className="text-[12.5px] font-bold text-[var(--ind-ink)]">
                    {en ? "Pick Executable File (.exe)" : "Pilih File Executable (.exe)"}
                  </div>
                  <p className="text-[11px] text-[var(--ind-muted)] mt-1">
                    {en
                      ? "Choose any game launcher or heavy desktop app directly from your PC."
                      : "Pilih file game atau aplikasi berat langsung dari komputer kamu."}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    const picked = await api.pickFile(
                      en ? "Select Game or App (.exe)" : "Pilih Game atau Aplikasi (.exe)"
                    );
                    if (picked && handleAddBoosterRule(picked)) {
                      setAddModalOpen(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[5px] ind-mono text-[11px] font-bold text-white hover:brightness-110 transition cursor-pointer"
                  style={{ backgroundColor: "var(--accent-hex)" }}
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  {en ? "Open File Picker..." : "Buka Pemilihan File..."}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  };

  // ==================== TAB 1: POWER & PERFORMA ====================
  if (activeTab === "power") {
    return (
      <div className="space-y-4 pb-6">
        {renderHeader()}

        <div className={`grid grid-cols-1 ${oemThermal ? "lg:grid-cols-2" : ""} gap-4`}>
          {/* Windows Power Mode (Always universal across all brands & desktops) */}
          <div className="ind-mod p-4 flex flex-col justify-between gap-3.5">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="flex items-center gap-2 ind-head text-[var(--ind-ink)]">
                  <Zap className="w-3.5 h-3.5" style={{ color: "var(--accent-hex)" }} />
                  {isOverlayMode
                    ? en
                      ? "Windows Power Mode"
                      : "Mode Daya Windows"
                    : en
                    ? "Power Plan Switcher"
                    : "Power Plan Windows"}
                </div>
                <p className="text-[11.5px] text-[var(--ind-muted)] mt-0.5">
                  {en
                    ? "Pick the profile that matches what you are doing right now."
                    : "Pilih profil daya yang paling pas untuk aktivitas sekarang."}
                </p>
              </div>
              <span className="ind-led-badge shrink-0">
                <LedDot color="var(--accent-hex)" />
                {(activePowerPlan?.name || (isOverlayMode ? "WIN 10/11" : "PLAN")).toUpperCase()}
              </span>
            </div>

            {powerPlans.length === 0 ? (
              <div className="ind-mono text-[11px] text-[var(--ind-muted)] py-3">
                {loading
                  ? en
                    ? "Loading power modes..."
                    : "Memuat mode daya..."
                  : en
                  ? "No Windows power modes detected."
                  : "Tidak ada daftar mode daya yang terbaca."}
              </div>
            ) : isOverlayMode ? (
              <div className="grid grid-cols-3 gap-1.5 p-1.5 rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)]">
                {powerPlans.map((plan) => {
                  const gl = plan.guid.toLowerCase();
                  const isEff = gl === OVERLAY_EFFICIENCY;
                  const isPerf = gl === OVERLAY_PERFORMANCE;
                  const Icon = isEff ? Leaf : isPerf ? Flame : Gauge;
                  const stripeColor = isEff
                    ? "var(--ind-ok)"
                    : isPerf
                    ? "var(--ind-warn)"
                    : "var(--accent-hex)";
                  const desc = isEff
                    ? en
                      ? "Battery & cool temps"
                      : "Kerja baterai & adem"
                    : isPerf
                    ? en
                      ? "Gaming & rendering"
                      : "Gaming & render berat"
                    : en
                    ? "Daily recommendation"
                    : "Rekomendasi harian";
                  return (
                    <button
                      key={plan.guid}
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => handleSwitchPowerPlan(plan)}
                      className={`px-2 py-4 rounded-[5px] border transition disabled:opacity-50 cursor-pointer flex flex-col items-center gap-1.5 ${
                        plan.isActive
                          ? "bg-[var(--ind-mod-2)] border-[var(--ind-line-strong)] border-t-[3px] text-[var(--ind-ink)]"
                          : "bg-transparent hover:bg-[var(--ind-mod)] text-[var(--ind-muted)] hover:text-[var(--ind-ink)] border-transparent"
                      }`}
                      style={plan.isActive ? { borderTopColor: stripeColor } : undefined}
                    >
                      <Icon
                        className="w-4 h-4"
                        style={{ color: plan.isActive ? stripeColor : undefined }}
                      />
                      <span className="text-[12px] font-bold text-center leading-tight">
                        {plan.name}
                      </span>
                      <span className="text-[10.5px] text-[var(--ind-muted)] text-center leading-tight">
                        {desc}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                {powerPlans.map((plan) => (
                  <button
                    key={plan.guid}
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => handleSwitchPowerPlan(plan)}
                    className={`ind-act-btn inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-[6px] ind-mono text-[11.5px] font-semibold disabled:opacity-50 cursor-pointer ${
                      plan.isActive ? "bg-[var(--ind-mod-2)] text-[var(--ind-ink)]" : ""
                    }`}
                    style={plan.isActive ? { borderColor: "var(--accent-hex)" } : undefined}
                  >
                    {plan.isActive && <LedDot color="var(--accent-hex)" />}
                    {plan.name}
                  </button>
                ))}
              </div>
            )}

            <div className="text-[11px] text-[var(--ind-muted)] flex items-center gap-1.5">
              <Info className="w-3.5 h-3.5 shrink-0" />
              {isOverlayMode
                ? en
                  ? "Universal Overlay Scheme — works on all Windows 10/11 laptops & PCs."
                  : "Overlay Scheme universal — bekerja di semua laptop & PC Windows 10/11."
                : en
                ? "Auto-Booster & Focus Mode automatically select your highest performance plan."
                : "Auto-Booster & Focus Mode otomatis memilih plan performa tertinggi."}
            </div>
          </div>

          {/* OEM Thermal Mode (Auto-shown only on supported firmware) */}
          {oemThermal && (
            <div className="ind-mod p-4 flex flex-col justify-between gap-3.5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2 ind-head text-[var(--ind-ink)]">
                    <Flame className="w-3.5 h-3.5" style={{ color: "var(--ind-bad)" }} />
                    {en ? "OEM Thermal Mode (Fn + Q)" : "Mode Termal OEM (Fn + Q)"}
                  </div>
                  <p className="text-[11.5px] text-[var(--ind-muted)] mt-0.5">
                    {en
                      ? `Synced directly with ${oemThermal.vendor} WMI firmware.`
                      : `Tersinkron langsung ke firmware ${oemThermal.vendor} WMI.`}
                  </p>
                </div>
                <span className="ind-led-badge shrink-0">
                  {oemThermal.modelHint.toUpperCase()}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-1.5 p-1.5 rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)]">
                {oemThermal.modes.map((m) => {
                  const isActive = oemThermal.activeModeId === m.id;
                  const stripeColor =
                    m.accent === "blue"
                      ? "var(--ind-ok)"
                      : m.accent === "red"
                      ? "var(--ind-bad)"
                      : "var(--accent-hex)";
                  return (
                    <button
                      key={m.id}
                      type="button"
                      disabled={busyAction !== null || oemThermal.requiresAdmin}
                      onClick={() => handleSwitchOemThermal(m.id, m.label)}
                      className={`px-2 py-4 rounded-[5px] border transition disabled:opacity-50 cursor-pointer flex flex-col items-center gap-1.5 ${
                        isActive
                          ? "bg-[var(--ind-mod-2)] border-[var(--ind-line-strong)] border-t-[3px] text-[var(--ind-ink)]"
                          : "bg-transparent hover:bg-[var(--ind-mod)] text-[var(--ind-muted)] hover:text-[var(--ind-ink)] border-transparent"
                      }`}
                      style={isActive ? { borderTopColor: stripeColor } : undefined}
                    >
                      <span
                        className="w-2.5 h-2.5 rounded-[2px]"
                        style={{ backgroundColor: isActive ? stripeColor : "var(--ind-muted)" }}
                      />
                      <span className="text-[12px] font-bold">{m.label}</span>
                      <span className="text-[10.5px] text-[var(--ind-muted)] text-center leading-tight">
                        {m.subtitle}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="text-[11px] text-[var(--ind-muted)] flex items-center gap-1.5">
                <Info className="w-3.5 h-3.5 shrink-0" />
                {oemThermal.requiresAdmin
                  ? en
                    ? "Run MyDevice as Admin to switch OEM thermal mode."
                    : "Jalankan MyDevice sebagai Admin untuk mengganti mode termal OEM."
                  : en
                  ? "Hidden automatically on desktops or unsupported hardware."
                  : "Otomatis disembunyikan pada perangkat tanpa dukungan WMI OEM."}
              </div>
            </div>
          )}
        </div>

        {/* Daily Quick Controls */}
        <div className="ind-mod p-4 space-y-3">
          <div className="ind-head">{en ? "Daily Quick Controls" : "Kontrol Cepat Harian"}</div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-3.5 flex items-center justify-between gap-3">
              <div>
                <div className="text-[12.5px] font-bold text-[var(--ind-ink)]">
                  Auto-Start Windows
                </div>
                <p className="text-[11px] text-[var(--ind-muted)] mt-0.5">
                  {en
                    ? "Launch quietly in tray on boot."
                    : "Jalan ringan di system tray saat boot."}
                </p>
              </div>
              <ToggleSwitch
                checked={autostart}
                disabled={busyAction !== null}
                activeColor="var(--ind-ok)"
                onToggle={handleToggleAutostart}
              />
            </div>

            <div className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-3.5 flex items-center justify-between gap-3">
              <div>
                <div className="text-[12.5px] font-bold text-[var(--ind-ink)]">
                  {en ? "Desktop HUD Widget" : "Widget Desktop HUD"}
                </div>
                <p className="text-[11px] text-[var(--ind-muted)] mt-0.5">
                  {en
                    ? "Pin live metrics neatly on desktop."
                    : "Diam di desktop (tidak ganggu app)."}
                </p>
              </div>
              <ToggleSwitch
                checked={widgetOpen}
                onToggle={handleToggleHud}
              />
            </div>

            <button
              type="button"
              onClick={() => setActiveTab("utils")}
              className="rounded-[6px] bg-[var(--ind-rail)] hover:bg-[var(--ind-mod-2)] border border-[var(--ind-line)] border-l-[3px] p-3.5 flex items-center justify-between gap-3 text-left transition cursor-pointer"
              style={{ borderLeftColor: "var(--accent-hex)" }}
            >
              <div>
                <div className="text-[12.5px] font-bold text-[var(--ind-ink)]">
                  {en ? "Flush DNS & Quick Fix" : "Flush DNS & Fix Cepat"}
                </div>
                <p className="text-[11px] text-[var(--ind-muted)] mt-0.5">
                  {en ? "Open 8 repair utilities →" : "Buka 8 utilitas perbaikan →"}
                </p>
              </div>
              <span
                className="ind-mono text-[10.5px] font-bold shrink-0"
                style={{ color: "var(--accent-hex)" }}
              >
                {en ? "OPEN" : "BUKA"}
              </span>
            </button>
          </div>
        </div>

        {/* Helpful Tip Banner */}
        <div className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
          <span className="text-[var(--ind-ink-2)]">
            <strong style={{ color: "var(--ind-ok)" }}>{en ? "Tip:" : "Saran:"}</strong>{" "}
            {en
              ? "When plugged in for gaming, set up Auto-Booster so your PC switches to Max Performance and restores Balanced on exit."
              : "Saat colok charger untuk bermain game, aktifkan tab Auto-Booster agar otomatis pindah ke Performa Maks & kembali normal saat selesai."}
          </span>
          <button
            type="button"
            onClick={() => setActiveTab("booster")}
            className="ind-mono text-[10.5px] font-bold hover:opacity-80 cursor-pointer shrink-0"
            style={{ color: "var(--accent-hex)" }}
          >
            {en ? "SETUP AUTO-BOOSTER →" : "ATUR AUTO-BOOSTER →"}
          </button>
        </div>
      </div>
    );
  }

  // ==================== TAB 2: AUTO-BOOSTER ====================
  if (activeTab === "booster") {
    return (
      <div className="space-y-4 pb-6">
        {renderHeader()}

        {/* Master Status Banner */}
        <div
          className="ind-mod border-l-[3px] p-4 flex flex-wrap items-center justify-between gap-4"
          style={{
            borderLeftColor: activeBoostApp
              ? "var(--accent-hex)"
              : boosterConfig.enabled
              ? "var(--ind-ok)"
              : "var(--ind-muted)",
          }}
        >
          <div className="space-y-1 min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[14.5px] font-bold text-[var(--ind-ink)]">
                {en ? "Auto-Booster Automation" : "Auto-Booster Otomatis"}
              </span>
              {activeBoostApp ? (
                <span className="ind-led-badge">
                  <LedDot color="var(--accent-hex)" />
                  {en ? `BOOSTING: ${activeBoostApp}` : `AKTIF: ${activeBoostApp}`}
                </span>
              ) : (
                <span className="ind-led-badge">
                  <LedDot color={boosterConfig.enabled ? "var(--ind-ok)" : "var(--ind-muted)"} />
                  {boosterConfig.enabled
                    ? en
                      ? `WATCHING ${activeRuleCount} APP`
                      : `SIAGA ${activeRuleCount} APP`
                    : en
                    ? "DISABLED"
                    : "NONAKTIF"}
                </span>
              )}
            </div>
            <p className="text-[12px] text-[var(--ind-muted)]">
              {en
                ? "Automatically activates performance mode when selected games or heavy apps launch, and restores everything on exit."
                : "Saat game atau aplikasi berat pilihan dibuka, MyDevice otomatis aktifkan mode performa dan mengembalikannya saat ditutup."}
            </p>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <span
              className="ind-mono text-[11px] font-bold"
              style={{ color: boosterConfig.enabled ? "var(--ind-ok)" : "var(--ind-muted)" }}
            >
              {boosterConfig.enabled ? (en ? "ON" : "AKTIF") : en ? "OFF" : "MATI"}
            </span>
            <ToggleSwitch
              checked={boosterConfig.enabled}
              activeColor="var(--ind-ok)"
              onToggle={() =>
                onUpdateBooster((prev) => ({ ...prev, enabled: !prev.enabled }))
              }
            />
          </div>
        </div>

        {/* Guided 2-Column Split */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-5 ind-mod p-4 space-y-2.5">
            <div className="ind-head mb-1">
              {en ? "1. Actions While Boost Active" : "1. Aksi Saat Boost Aktif"}
            </div>
            {(
              [
                [
                  "autoHighPerformance",
                  en ? "Best Performance Mode" : "Power Performa Maks",
                  en
                    ? "Switch automatically to your top power profile."
                    : "Otomatis naik ke profil daya tertinggi.",
                ],
                [
                  "autoTrimRam",
                  en ? "Safe RAM Trim" : "Trim RAM Aman",
                  en
                    ? "Free idle working sets before launching."
                    : "Bebaskan memori idle sebelum mulai main.",
                ],
                [
                  "autoShowHud",
                  en ? "Show Mini HUD" : "Tampilkan Mini HUD",
                  en
                    ? "Monitor CPU, RAM & temps cleanly."
                    : "Pantau CPU, RAM & suhu di sudut layar.",
                ],
                [
                  "muteAlerts",
                  en ? "Mute Non-Critical Alerts" : "Redam Alert Non-Kritis",
                  en
                    ? "Stay distraction-free during fullscreen."
                    : "Supaya tidak mengganggu saat fullscreen.",
                ],
              ] as const
            ).map(([field, title, desc]) => (
              <div
                key={field}
                className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-3 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="text-[12.5px] font-bold text-[var(--ind-ink)]">{title}</div>
                  <div className="text-[11px] text-[var(--ind-muted)] mt-0.5">{desc}</div>
                </div>
                <ToggleSwitch
                  checked={boosterConfig[field]}
                  onToggle={() =>
                    onUpdateBooster((prev) => ({ ...prev, [field]: !prev[field] }))
                  }
                />
              </div>
            ))}
          </div>

          <div className="lg:col-span-7 ind-mod p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <div className="ind-head">
                {en
                  ? `2. Game & App List (${boosterConfig.rules.length})`
                  : `2. Daftar Game & Aplikasi (${boosterConfig.rules.length})`}
              </div>
              <button
                type="button"
                onClick={() => openAddAppModal("running")}
                className="ind-act-btn px-2.5 py-1 rounded-[4px] ind-mono text-[10.5px] font-semibold cursor-pointer"
                style={{ borderColor: "var(--accent-hex)", color: "var(--accent-hex)" }}
              >
                + {en ? "Add App" : "Tambah App"}
              </button>
            </div>

            {boosterConfig.rules.length > 0 && (
              <div className="space-y-2">
                {boosterConfig.rules.map((rule) => (
                  <div
                    key={rule.id}
                    className={`rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-3 flex items-center justify-between gap-3 ${
                      rule.enabled ? "border-l-[3px]" : "opacity-75"
                    }`}
                    style={rule.enabled ? { borderLeftColor: "var(--accent-hex)" } : undefined}
                  >
                    <div className="min-w-0">
                      <div className="text-[13px] font-bold text-[var(--ind-ink)] truncate">
                        {rule.label}
                      </div>
                      <div className="ind-mono text-[10.5px] text-[var(--ind-muted)] truncate mt-0.5">
                        {rule.exeName}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <ToggleSwitch
                        checked={rule.enabled}
                        onToggle={() =>
                          onUpdateBooster((prev) => ({
                            ...prev,
                            rules: prev.rules.map((r) =>
                              r.id === rule.id ? { ...r, enabled: !r.enabled } : r
                            ),
                          }))
                        }
                      />
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateBooster((prev) => ({
                            ...prev,
                            rules: prev.rules.filter((r) => r.id !== rule.id),
                          }))
                        }
                        title={en ? "Remove rule" : "Hapus aturan"}
                        className="ind-act-danger inline-flex items-center gap-1 px-2 py-1 rounded-[4px] ind-mono text-[10.5px] font-semibold cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                        {en ? "Remove" : "Hapus"}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <button
              type="button"
              onClick={() => openAddAppModal("running")}
              className="mt-auto w-full rounded-[6px] border border-dashed border-[var(--ind-line-strong)] hover:border-[var(--accent-hex)] p-4 text-center text-[11.5px] text-[var(--ind-muted)] transition cursor-pointer"
            >
              {en ? (
                <>
                  Click <strong className="text-[var(--ind-ink)]">+ Add App</strong> to pick from{" "}
                  <span className="ind-mono" style={{ color: "var(--accent-hex)" }}>
                    Running Apps
                  </span>{" "}
                  ·{" "}
                  <span className="ind-mono" style={{ color: "var(--accent-hex)" }}>
                    Browse .exe
                  </span>{" "}
                  ·{" "}
                  <span className="ind-mono" style={{ color: "var(--accent-hex)" }}>
                    Manual
                  </span>
                </>
              ) : (
                <>
                  Klik <strong className="text-[var(--ind-ink)]">+ Tambah App</strong> untuk
                  memilih dari{" "}
                  <span className="ind-mono" style={{ color: "var(--accent-hex)" }}>
                    App Berjalan
                  </span>{" "}
                  ·{" "}
                  <span className="ind-mono" style={{ color: "var(--accent-hex)" }}>
                    Pilih .exe
                  </span>{" "}
                  ·{" "}
                  <span className="ind-mono" style={{ color: "var(--accent-hex)" }}>
                    Ketik Manual
                  </span>
                </>
              )}
            </button>
          </div>
        </div>

        {renderAddAppModal()}
      </div>
    );
  }

  // ==================== TAB 3: UTILITAS CEPAT ====================
  if (activeTab === "utils") {
    return (
      <div className="space-y-4 pb-6">
        {renderHeader()}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: "all" as UtilCategory, label: en ? "All (8)" : "Semua (8)" },
                { id: "net" as UtilCategory, label: en ? "Network" : "Jaringan" },
                { id: "sys" as UtilCategory, label: en ? "System" : "Sistem" },
                {
                  id: "sec" as UtilCategory,
                  label: en ? "Security & Tests" : "Keamanan & Tes",
                },
              ] as const
            ).map((cat) => {
              const active = utilCategory === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setUtilCategory(cat.id)}
                  className={`px-3 py-1.5 rounded-[5px] border ind-mono text-[11px] font-semibold cursor-pointer transition ${
                    active
                      ? "text-white border-transparent"
                      : "bg-[var(--ind-rail)] border-[var(--ind-line)] text-[var(--ind-ink-2)] hover:border-[var(--ind-line-strong)]"
                  }`}
                  style={active ? { backgroundColor: "var(--accent-hex)" } : undefined}
                >
                  {cat.label}
                </button>
              );
            })}
          </div>
          <span className="ind-mono text-[10.5px] text-[var(--ind-muted)]">
            {en
              ? "Each card shows its impact badge for peace of mind"
              : "Setiap kartu menampilkan label dampak agar aman untuk pengguna awam"}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {filteredUtilities.map((act) => {
            const Icon = act.icon;
            const isBusy = busyAction === `act:${act.id}`;
            return (
              <button
                key={act.id}
                type="button"
                disabled={busyAction !== null}
                onClick={() => {
                  if (act.id === "restart_explorer") {
                    setConfirmUtility({
                      id: act.id,
                      title: act.title,
                      risk: act.risk,
                      warning: en
                        ? "Your taskbar will flash briefly and all open File Explorer windows will close. Make sure no large file copy/move is in progress."
                        : "Taskbar akan berkedip sesaat dan semua jendela File Explorer yang terbuka akan ditutup. Pastikan tidak ada proses copy/move file besar yang sedang berjalan.",
                    });
                    return;
                  }
                  if (act.id === "open_memory_diagnostic") {
                    setConfirmUtility({
                      id: act.id,
                      title: act.title,
                      risk: act.risk,
                      warning: en
                        ? "Windows will open Memory Diagnostic, which offers to restart your PC immediately. Save all important work before choosing restart."
                        : "Windows akan membuka jendela Tes Memori yang menawarkan Restart PC sekarang. Simpan semua pekerjaan penting sebelum memilih restart.",
                    });
                    return;
                  }
                  triggerAction(act.id, act.title);
                }}
                className="ind-mod hover:border-[var(--accent-hex)] hover:bg-[var(--ind-mod-2)] p-4 text-left transition disabled:opacity-50 cursor-pointer flex flex-col justify-between gap-2.5"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div
                      className="w-8 h-8 rounded-[5px] bg-[var(--ind-rail)] border border-[var(--ind-line-strong)] flex items-center justify-center shrink-0"
                      style={{ color: act.riskColor }}
                    >
                      <Icon className="w-4 h-4" />
                    </div>
                    <span className="text-[13px] font-bold text-[var(--ind-ink)] truncate">
                      {act.title}
                    </span>
                  </div>
                  <span
                    className="ind-mono text-[9.5px] font-bold px-2 py-0.5 rounded-[4px] bg-[var(--ind-rail)] border border-[var(--ind-line-strong)] shrink-0"
                    style={{ color: act.riskColor }}
                  >
                    {act.risk}
                  </span>
                </div>
                <p className="text-[11.5px] text-[var(--ind-muted)] leading-snug">{act.desc}</p>
                <div
                  className="ind-mono text-[10.5px] font-bold flex items-center gap-1.5"
                  style={{ color: "var(--accent-hex)" }}
                >
                  {isBusy ? (
                    <>
                      <Loader2 className="w-3 h-3 animate-spin" />
                      {en ? "Running..." : "Menjalankan..."}
                    </>
                  ) : (
                    <span>{en ? "Run →" : "Jalankan →"}</span>
                  )}
                </div>
              </button>
            );
          })}
        </div>

        {actionOutput && (
          <div
            className="ind-mod bg-[var(--ind-rail)] border-l-[3px] p-3.5 text-[11.5px] ind-mono flex items-start justify-between gap-3"
            style={{ borderLeftColor: "var(--ind-ok)", color: "var(--ind-ok)" }}
          >
            <div className="flex items-start gap-2 min-w-0">
              <Terminal className="w-4 h-4 shrink-0 mt-0.5 text-[var(--ind-muted)]" />
              <pre className="whitespace-pre-wrap break-all">{actionOutput}</pre>
            </div>
            <button
              type="button"
              onClick={() => setActionOutput(null)}
              className="ind-act-btn px-2 py-0.5 rounded-[4px] ind-mono text-[10px] font-semibold cursor-pointer shrink-0"
            >
              {en ? "Close" : "Tutup"}
            </button>
          </div>
        )}

        {confirmUtility && (
          <div
            className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
            onClick={() => setConfirmUtility(null)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md rounded-[8px] bg-[var(--ind-bg)] border border-[var(--ind-line-strong)] border-l-[3px] p-5 space-y-3.5 shadow-2xl"
              style={{ borderLeftColor: "var(--ind-warn)" }}
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-[15px] font-bold text-[var(--ind-ink)]">
                  {confirmUtility.title}
                </h3>
                <span
                  className="ind-mono text-[9.5px] font-bold px-2 py-0.5 rounded-[4px] bg-[var(--ind-rail)] border border-[var(--ind-line-strong)] shrink-0"
                  style={{ color: "var(--ind-warn)" }}
                >
                  {confirmUtility.risk}
                </span>
              </div>
              <p className="text-[12px] text-[var(--ind-ink-2)] leading-relaxed">
                {confirmUtility.warning}
              </p>
              <div className="pt-1 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmUtility(null)}
                  className="ind-act-btn px-3.5 py-2 rounded-[6px] ind-mono text-[11px] font-semibold cursor-pointer"
                >
                  {en ? "Cancel" : "Batal"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const u = confirmUtility;
                    setConfirmUtility(null);
                    triggerAction(u.id, u.title);
                  }}
                  className="px-3.5 py-2 rounded-[6px] ind-mono text-[11px] font-bold text-white hover:brightness-110 transition cursor-pointer"
                  style={{ backgroundColor: "var(--accent-hex)" }}
                >
                  {en ? "Continue" : "Lanjutkan"}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ==================== TAB 4: PRIVASI (14 HKCU AMAN) ====================
  const privTone: "ok" | "warn" | "neutral" =
    privacyPct >= 75 ? "ok" : privacyPct >= 40 ? "warn" : "neutral";
  const privColorVar =
    privTone === "ok"
      ? "var(--ind-ok)"
      : privTone === "warn"
      ? "var(--ind-warn)"
      : "var(--accent-hex)";

  return (
    <div className="space-y-4 pb-6">
      {renderHeader()}

      {/* Privacy Score Banner */}
      <div
        className="ind-mod p-4 border-l-[3px] flex flex-wrap items-center justify-between gap-4"
        style={{ borderLeftColor: privColorVar }}
      >
        <div className="flex items-center gap-3.5 flex-1 min-w-[240px]">
          <div className="bg-[var(--ind-rail)] border border-[var(--ind-line)] rounded-[6px] px-3 py-2 text-center min-w-[82px] shrink-0">
            <div
              className="ind-mono text-[22px] font-bold leading-none"
              style={{ color: privColorVar }}
            >
              {privacyPct}%
            </div>
            <div className="ind-mono text-[9.5px] font-semibold text-[var(--ind-muted)] mt-1">
              {hardenedCount} / {totalPrivacy || 14}
            </div>
          </div>
          <div className="space-y-1.5 flex-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <ShieldCheck className="w-4 h-4 shrink-0" style={{ color: privColorVar }} />
              <span className="ind-head text-[var(--ind-ink)]">
                {en
                  ? "Windows Privacy Score (Safe · HKCU)"
                  : "Skor Privasi Windows (Aman · HKCU)"}
              </span>
              <span className="ind-led-badge">
                <LedDot color={privColorVar} />
                {en ? "1-CLICK RESET" : "BISA DI-RESET 1-KLIK"}
              </span>
            </div>
            <div className="max-w-sm">
              <SegmentedBar
                percent={privacyPct}
                segments={14}
                height={8}
                tone={privTone}
                capAccent={false}
              />
            </div>
            <p className="text-[11px] text-[var(--ind-muted)]">
              {en
                ? "All tweaks run safely under HKCU (current user) without breaking core Windows features."
                : "Seluruh pengaturan berjalan aman di level pengguna saat ini (HKCU) dan tidak merusak fitur utama Windows."}
            </p>
          </div>
        </div>
      </div>

      {/* Filter & Search Row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: "all" as PrivacyFilter, label: en ? "All" : "Semua" },
              { id: "off" as PrivacyFilter, label: en ? "Inactive" : "Belum Aktif" },
              { id: "on" as PrivacyFilter, label: en ? "Active" : "Aktif" },
              { id: "telemetry" as PrivacyFilter, label: en ? "Telemetry" : "Telemetri" },
              { id: "ads" as PrivacyFilter, label: en ? "Ads" : "Iklan" },
              { id: "security" as PrivacyFilter, label: en ? "Security" : "Keamanan" },
            ] as const
          ).map((f) => {
            const active = privacyFilter === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setPrivacyFilter(f.id)}
                className={`px-2.5 py-1.5 rounded-[5px] border ind-mono text-[10.5px] font-semibold cursor-pointer transition ${
                  active
                    ? "text-white border-transparent"
                    : "bg-[var(--ind-rail)] border-[var(--ind-line)] text-[var(--ind-ink-2)] hover:border-[var(--ind-line-strong)]"
                }`}
                style={active ? { backgroundColor: "var(--accent-hex)" } : undefined}
              >
                {f.label}
              </button>
            );
          })}
        </div>
        <div className="relative w-full sm:w-56">
          <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--ind-muted)] pointer-events-none" />
          <input
            type="text"
            value={privacySearch}
            onChange={(e) => setPrivacySearch(e.target.value)}
            placeholder={en ? "Search settings..." : "Cari pengaturan..."}
            className="w-full pl-8 pr-3 py-1.5 rounded-[5px] bg-[var(--ind-rail)] border border-[var(--ind-line-strong)] text-[12px] text-[var(--ind-ink)] placeholder:text-[var(--ind-muted)] focus:outline-none focus:border-[var(--accent-hex)]"
          />
        </div>
      </div>

      {privacyTweaks.length === 0 ? (
        <div className="ind-mod p-5 text-[12px] text-[var(--ind-muted)] flex items-center gap-2">
          {loading && <Loader2 className="w-4 h-4 animate-spin" />}
          {loading
            ? en
              ? "Loading privacy settings..."
              : "Memuat pengaturan privasi..."
            : en
            ? "No privacy tweaks reported."
            : "Tidak ada daftar pengaturan privasi yang terbaca."}
        </div>
      ) : filteredPrivacyTweaks.length === 0 ? (
        <div className="ind-mod p-6 text-center space-y-2">
          <div className="text-[12.5px] text-[var(--ind-muted)]">
            {en
              ? "No privacy settings match this filter."
              : "Tidak ada pengaturan privasi yang cocok dengan filter ini."}
          </div>
          <button
            type="button"
            onClick={() => {
              setPrivacyFilter("all");
              setPrivacySearch("");
            }}
            className="ind-act-btn px-3 py-1 rounded-[4px] ind-mono text-[10.5px] font-semibold cursor-pointer"
          >
            {en ? "Reset filter" : "Reset filter"}
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {filteredPrivacyTweaks.map((tw) => (
            <div
              key={tw.id}
              className={`ind-mod p-3.5 flex items-center justify-between gap-3 text-[12px] ${
                tw.isHardened ? "border-l-[3px]" : ""
              }`}
              style={tw.isHardened ? { borderLeftColor: "var(--ind-ok)" } : undefined}
            >
              <div className="min-w-0">
                <div className="font-semibold text-[var(--ind-ink)] flex items-center gap-2 flex-wrap">
                  <span>{tw.title}</span>
                  {tw.id === "show_file_extensions" && (
                    <span className="ind-led-badge">
                      <LedDot color="var(--ind-warn)" />
                      {en ? "IMPORTANT" : "PENTING"}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-[var(--ind-muted)] mt-0.5 leading-relaxed">
                  {tw.description}
                </p>
              </div>
              <ToggleSwitch
                checked={tw.isHardened}
                disabled={busyAction !== null}
                activeColor="var(--ind-ok)"
                title={tw.statusLabel}
                onToggle={() => handleTogglePrivacyTweak(tw)}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
