import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ShieldCheck,
  ShieldAlert,
  AlertTriangle,
  HelpCircle,
  RefreshCw,
  Rocket,
  Network,
  FileSearch,
  Trash2,
  ExternalLink,
  Copy,
  Loader2,
  Search,
  Camera,
  Mic,
  Radar,
  CalendarClock,
  FileWarning,
  Wifi,
  FolderOpen,
  XCircle,
  Ban,
  Laptop,
  BellRing,
  Globe,
  Zap,
  CheckCircle2,
  FileCode2,
  Power,
  Info,
} from "lucide-react";
import { api } from "../api";
import { ActiveShieldWhitelist } from "../components/ActiveShieldWhitelist";
import { DefenderScanCard } from "../components/DefenderScanCard";
import { SegmentedBar } from "../components/industrial/Instruments";

const LedDot: React.FC<{ color: string; pulse?: boolean }> = ({ color, pulse = false }) => (
  <span
    className={`w-1.5 h-1.5 rounded-[1px] shrink-0 ${pulse ? "animate-pulse" : ""}`}
    style={{ backgroundColor: color }}
  />
);
import type {
  ActiveShieldConfig,
  ActiveShieldMeta,
  AppLanguage,
  DnsStatusReport,
  FileSecurityReport,
  FirewallRuleItem,
  HostsReport,
  LanDevice,
  NetworkConnection,
  NetworkDiagnostics,
  PrivacyAccessEntry,
  ScheduledTaskItem,
  SecurityAuditReport,
  StartupItem,
  SuspiciousProcess,
  SystemEventItem,
  TrustedScriptRule,
  WatchdogEvent,
} from "../types";
import { formatBytes } from "../utils/format";

interface SecurityPageProps {
  language?: AppLanguage;
  initialSubTab?: SecurityTab;
  watchdogEvents: WatchdogEvent[];
  onClearWatchdog: () => void;
  shieldEnabled?: boolean;
  onToggleShieldEnabled?: () => void;
  shieldConfig?: ActiveShieldConfig;
  onUpdateShieldConfig?: (
    updater: ActiveShieldConfig | ((prev: ActiveShieldConfig) => ActiveShieldConfig)
  ) => void;
  shieldMeta?: ActiveShieldMeta;
  shieldScanning?: boolean;
  onManualShieldScan?: () => void;
  onWhitelistAlert?: (fingerprint: string, eventId: number) => void;
  onTrustScriptRule?: (rule: TrustedScriptRule, eventId: number) => void;
  onDismissWatchdogEvent?: (eventId: number) => void;
  onToast: (type: "success" | "error" | "info", text: string) => void;
}

type SecurityTab =
  | "audit"
  | "watchdog"
  | "firewall"
  | "dns"
  | "lan"
  | "threats"
  | "privacy"
  | "startup"
  | "network"
  | "events"
  | "scanner";

export const SecurityPage: React.FC<SecurityPageProps> = ({
  language = "id",
  initialSubTab,
  watchdogEvents,
  onClearWatchdog,
  shieldEnabled = true,
  onToggleShieldEnabled,
  shieldConfig = {
    lolbinsGuard: true,
    outboundC2Guard: true,
    hostsPersistenceGuard: true,
    arpMitmGuard: true,
    privacyGuard: true,
    whitelist: [],
    trustedScripts: [],
  },
  onUpdateShieldConfig,
  shieldMeta,
  shieldScanning = false,
  onManualShieldScan,
  onWhitelistAlert,
  onTrustScriptRule,
  onDismissWatchdogEvent,
  onToast,
}) => {
  const en = language === "en";
  const [subTab, setSubTab] = useState<SecurityTab>(initialSubTab ?? "audit");

  useEffect(() => {
    if (initialSubTab) {
      setSubTab(initialSubTab);
    }
  }, [initialSubTab]);

  const [firewallRules, setFirewallRules] = useState<FirewallRuleItem[]>([]);
  const [loadingFirewall, setLoadingFirewall] = useState(false);
  const [blockExePath, setBlockExePath] = useState("");

  const [lanDevices, setLanDevices] = useState<LanDevice[]>([]);
  const [loadingLan, setLoadingLan] = useState(false);

  // DNS Speed Switcher & Hosts Shield state
  const [dnsReport, setDnsReport] = useState<DnsStatusReport | null>(null);
  const [selectedAdapter, setSelectedAdapter] = useState("");
  const [loadingDns, setLoadingDns] = useState(false);
  const [applyingDnsId, setApplyingDnsId] = useState<string | null>(null);
  const [hostsReport, setHostsReport] = useState<HostsReport | null>(null);
  const [loadingHosts, setLoadingHosts] = useState(false);
  const [cleaningHosts, setCleaningHosts] = useState(false);
  const [confirmCleanHosts, setConfirmCleanHosts] = useState(false);
  const [confirmShieldAction, setConfirmShieldAction] = useState<{
    type: "block" | "kill";
    ev: WatchdogEvent;
  } | null>(null);
  const [runningShieldAction, setRunningShieldAction] = useState(false);
  const [reviewScriptEvent, setReviewScriptEvent] = useState<WatchdogEvent | null>(null);
  const [hostsFilter, setHostsFilter] = useState<"all" | "suspicious" | "adblock" | "local">("all");
  const [shieldSeverityFilter, setShieldSeverityFilter] = useState<"all" | "high" | "warning" | "info">("all");

  const [audit, setAudit] = useState<SecurityAuditReport | null>(null);
  const [loadingAudit, setLoadingAudit] = useState(false);

  const [threats, setThreats] = useState<SuspiciousProcess[]>([]);
  const [loadingThreats, setLoadingThreats] = useState(false);
  const [confirmThreat, setConfirmThreat] = useState<SuspiciousProcess | null>(null);
  const [killingThreat, setKillingThreat] = useState(false);
  const [confirmStartup, setConfirmStartup] = useState<StartupItem | null>(null);
  const [deletingStartup, setDeletingStartup] = useState(false);
  const [togglingStartupId, setTogglingStartupId] = useState<string | null>(null);
  const [startupFilter, setStartupFilter] = useState<"all" | "enabled" | "disabled" | "store">("all");
  const [taskFilter, setTaskFilter] = useState<"all" | "active" | "disabled">("all");
  const [togglingTaskKey, setTogglingTaskKey] = useState<string | null>(null);
  const [confirmDisableTask, setConfirmDisableTask] = useState<ScheduledTaskItem | null>(null);
  const loadedTabsRef = useRef<Set<SecurityTab>>(new Set());
  const fileScanReqIdRef = useRef(0);
  const threatRescanTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (threatRescanTimerRef.current != null) {
        window.clearTimeout(threatRescanTimerRef.current);
      }
    };
  }, []);

  const [privacyLogs, setPrivacyLogs] = useState<PrivacyAccessEntry[]>([]);
  const [loadingPrivacy, setLoadingPrivacy] = useState(false);

  const [startups, setStartups] = useState<StartupItem[]>([]);
  const [tasks, setTasks] = useState<ScheduledTaskItem[]>([]);
  const [loadingStartup, setLoadingStartup] = useState(false);

  const [connections, setConnections] = useState<NetworkConnection[]>([]);
  const [netDiag, setNetDiag] = useState<NetworkDiagnostics | null>(null);
  const [loadingNet, setLoadingNet] = useState(false);
  const [netFilter, setNetFilter] = useState("");
  const [onlyActive, setOnlyActive] = useState(true);

  const [events, setEvents] = useState<SystemEventItem[]>([]);
  const [loadingEvents, setLoadingEvents] = useState(false);

  const [filePath, setFilePath] = useState("");
  const [vtKeyInput, setVtKeyInput] = useState("");
  const [hasSavedVtKey, setHasSavedVtKey] = useState(false);
  const [savingVtKey, setSavingVtKey] = useState(false);
  const [scanningFile, setScanningFile] = useState(false);
  const [fileReport, setFileReport] = useState<FileSecurityReport | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const legacyKey = localStorage.getItem("mydevice_vt_apikey");
        if (legacyKey !== null) {
          const trimmed = legacyKey.trim();
          if (trimmed) {
            await api.saveVtApiKey(trimmed);
            localStorage.removeItem("mydevice_vt_apikey");
            if (!cancelled) setHasSavedVtKey(true);
            return;
          }
          localStorage.removeItem("mydevice_vt_apikey");
        }
        const exists = await api.hasVtApiKey();
        if (!cancelled) setHasSavedVtKey(exists);
      } catch {
        // Leave state unchanged if credential manager check fails
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const loadAudit = async () => {
    setLoadingAudit(true);
    try {
      setAudit(await api.runSecurityAudit());
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setLoadingAudit(false);
    }
  };

  const loadThreats = async () => {
    setLoadingThreats(true);
    try {
      setThreats(await api.scanSuspiciousProcesses());
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setLoadingThreats(false);
    }
  };

  const loadPrivacy = async () => {
    setLoadingPrivacy(true);
    try {
      setPrivacyLogs(await api.getPrivacyAccess());
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setLoadingPrivacy(false);
    }
  };

  const loadStartupsAndTasks = async () => {
    setLoadingStartup(true);
    try {
      const [sRes, tRes] = await Promise.allSettled([
        api.getStartupItems(),
        api.getScheduledTasks(),
      ]);
      if (sRes.status === "fulfilled") setStartups(sRes.value);
      else onToast("error", String(sRes.reason));
      if (tRes.status === "fulfilled") setTasks(tRes.value);
      else onToast("error", String(tRes.reason));
    } finally {
      setLoadingStartup(false);
    }
  };

  const loadNetworkAll = async () => {
    setLoadingNet(true);
    try {
      const [cRes, dRes] = await Promise.allSettled([
        api.getNetworkConnections(),
        api.getNetworkDiagnostics(),
      ]);
      if (cRes.status === "fulfilled") setConnections(cRes.value);
      else onToast("error", String(cRes.reason));
      if (dRes.status === "fulfilled") setNetDiag(dRes.value);
      else onToast("error", String(dRes.reason));
    } finally {
      setLoadingNet(false);
    }
  };

  const loadEvents = async () => {
    setLoadingEvents(true);
    try {
      setEvents(await api.getSystemEvents());
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setLoadingEvents(false);
    }
  };

  const loadFirewall = async () => {
    setLoadingFirewall(true);
    try {
      setFirewallRules(await api.listFirewallBlocks());
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setLoadingFirewall(false);
    }
  };

  const loadLan = async () => {
    setLoadingLan(true);
    try {
      setLanDevices(await api.scanLanDevices());
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setLoadingLan(false);
    }
  };

  const loadDnsAndHosts = async (runBenchmark = true) => {
    setLoadingDns(true);
    setLoadingHosts(true);
    try {
      const [dnsRes, hostsRes] = await Promise.all([
        api.getDnsStatus(runBenchmark).catch((e) => {
          onToast("error", String(e));
          return null;
        }),
        api.inspectHostsFile().catch((e) => {
          onToast("error", String(e));
          return null;
        }),
      ]);
      if (dnsRes) {
        setDnsReport(dnsRes);
        if (dnsRes.adapters.length > 0) {
          setSelectedAdapter((prev) =>
            prev && dnsRes.adapters.some((a) => a.alias === prev)
              ? prev
              : dnsRes.adapters[0].alias
          );
        } else {
          setSelectedAdapter("");
        }
      }
      if (hostsRes) {
        setHostsReport(hostsRes);
      }
    } finally {
      setLoadingDns(false);
      setLoadingHosts(false);
    }
  };

  const handleApplyDnsPreset = async (presetId: string) => {
    if (!selectedAdapter) {
      onToast(
        "info",
        en ? "No active network adapter detected." : "Tidak ada adapter jaringan aktif yang terdeteksi."
      );
      return;
    }
    if (applyingDnsId) return;
    setApplyingDnsId(presetId);
    try {
      const res = await api.applyDnsPreset(selectedAdapter, presetId);
      onToast(res.ok ? "success" : "error", res.message);
      await loadDnsAndHosts(false);
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setApplyingDnsId(null);
    }
  };

  const handleCleanSuspiciousHosts = async () => {
    if (cleaningHosts) return;
    setCleaningHosts(true);
    try {
      const res = await api.cleanSuspiciousHosts();
      onToast(res.ok ? "success" : "error", res.message);
      setConfirmCleanHosts(false);
      const updated = await api.inspectHostsFile().catch(() => null);
      if (updated) setHostsReport(updated);
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setCleaningHosts(false);
    }
  };

  const handleBlockApp = async (overridePath?: string) => {
    const p = (overridePath ?? blockExePath).trim();
    if (!p) {
      onToast(
        "info",
        en ? "Please select an application .exe file first." : "Pilih file .exe aplikasi terlebih dahulu."
      );
      return;
    }
    try {
      const msg = await api.blockAppFirewall(p);
      onToast("success", msg);
      setBlockExePath("");
      loadFirewall();
    } catch (e) {
      onToast("error", String(e));
    }
  };

  const handleUnblockRule = async (displayName: string) => {
    try {
      const msg = await api.unblockAppFirewall(displayName);
      onToast("success", msg);
      loadFirewall();
    } catch (e) {
      onToast("error", String(e));
    }
  };

  useEffect(() => {
    if (subTab === "audit" && !loadedTabsRef.current.has("audit")) {
      loadedTabsRef.current.add("audit");
      loadAudit();
    }
  }, [subTab]);

  const prevLangRef = useRef<AppLanguage>(language);
  useEffect(() => {
    if (prevLangRef.current === language) return;
    prevLangRef.current = language;
    api
      .setAppLanguage(language)
      .then(() => {
        loadAudit();
        if (loadedTabsRef.current.has("startup")) loadStartupsAndTasks();
        if (loadedTabsRef.current.has("threats")) loadThreats();
        if (loadedTabsRef.current.has("dns")) loadDnsAndHosts(false);
      })
      .catch(() => {});
  }, [language]);

  useEffect(() => {
    if (subTab === "privacy") {
      loadPrivacy();
      return;
    }
    if (loadedTabsRef.current.has(subTab)) return;
    if (subTab === "audit") {
      loadedTabsRef.current.add("audit");
      loadAudit();
    } else if (subTab === "threats") {
      loadedTabsRef.current.add("threats");
      loadThreats();
    } else if (subTab === "startup") {
      loadedTabsRef.current.add("startup");
      loadStartupsAndTasks();
    } else if (subTab === "network") {
      loadedTabsRef.current.add("network");
      loadNetworkAll();
    } else if (subTab === "events") {
      loadedTabsRef.current.add("events");
      loadEvents();
    } else if (subTab === "firewall") {
      loadedTabsRef.current.add("firewall");
      loadFirewall();
    } else if (subTab === "dns") {
      loadedTabsRef.current.add("dns");
      loadDnsAndHosts(true);
    } else if (subTab === "lan") {
      loadedTabsRef.current.add("lan");
      loadLan();
    }
  }, [subTab]);

  useEffect(() => {
    if (!confirmThreat && !confirmStartup && !confirmDisableTask && !confirmCleanHosts && !confirmShieldAction && !reviewScriptEvent) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (!killingThreat) setConfirmThreat(null);
        if (!deletingStartup) setConfirmStartup(null);
        if (!togglingTaskKey) setConfirmDisableTask(null);
        if (!cleaningHosts) setConfirmCleanHosts(false);
        if (!runningShieldAction) setConfirmShieldAction(null);
        setReviewScriptEvent(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirmThreat, killingThreat, confirmStartup, deletingStartup, confirmDisableTask, togglingTaskKey, confirmCleanHosts, cleaningHosts, confirmShieldAction, runningShieldAction, reviewScriptEvent]);

  const handleConfirmKillThreat = async (threat: SuspiciousProcess) => {
    if (killingThreat) return;
    setKillingThreat(true);
    try {
      const msg = await api.killProcess(threat.pid, true);
      onToast("success", msg);
      setConfirmThreat(null);
      if (threatRescanTimerRef.current != null) {
        window.clearTimeout(threatRescanTimerRef.current);
      }
      threatRescanTimerRef.current = window.setTimeout(() => loadThreats(), 400);
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setKillingThreat(false);
    }
  };

  const handleToggleStartup = async (item: StartupItem) => {
    if (togglingStartupId) return;
    setTogglingStartupId(item.id);
    try {
      const msg = await api.setStartupItemEnabled(item.id, !item.enabled);
      onToast("success", msg);
      await loadStartupsAndTasks();
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setTogglingStartupId(null);
    }
  };

  const handleToggleTask = async (task: ScheduledTaskItem, enable: boolean) => {
    const key = `${task.taskPath}|${task.name}`;
    if (togglingTaskKey) return;
    setTogglingTaskKey(key);
    try {
      const msg = await api.setScheduledTaskEnabled(task.taskPath, task.name, enable);
      onToast("success", msg);
      setConfirmDisableTask(null);
      await loadStartupsAndTasks();
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setTogglingTaskKey(null);
    }
  };

  const handleDeleteStartup = async (item: StartupItem) => {
    if (deletingStartup) return;
    setDeletingStartup(true);
    try {
      const msg = await api.deleteStartupItem(item.id);
      onToast("success", msg);
      setConfirmStartup(null);
      loadStartupsAndTasks();
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setDeletingStartup(false);
    }
  };

  const handleSaveVtKey = async () => {
    if (savingVtKey) return;
    const trimmed = vtKeyInput.trim();
    if (!trimmed) {
      onToast(
        "info",
        en ? "Enter a VirusTotal API Key first." : "Masukkan API Key VirusTotal terlebih dahulu."
      );
      return;
    }
    setSavingVtKey(true);
    try {
      await api.saveVtApiKey(trimmed);
      localStorage.removeItem("mydevice_vt_apikey");
      setVtKeyInput("");
      setHasSavedVtKey(true);
      onToast(
        "success",
        en
          ? "API Key saved securely in Windows Credential Manager."
          : "API Key disimpan aman di Windows Credential Manager."
      );
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setSavingVtKey(false);
    }
  };

  const handleClearVtKey = async () => {
    if (savingVtKey) return;
    setSavingVtKey(true);
    try {
      await api.clearVtApiKey();
      localStorage.removeItem("mydevice_vt_apikey");
      setVtKeyInput("");
      setHasSavedVtKey(false);
      onToast(
        "info",
        en
          ? "VirusTotal API Key removed from Windows Credential Manager."
          : "API Key VirusTotal dihapus dari Windows Credential Manager."
      );
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setSavingVtKey(false);
    }
  };

  const handleScanFile = async (overridePath?: string) => {
    const p = (overridePath ?? filePath).trim();
    if (!p) {
      onToast("info", en ? "Please select a file first." : "Pilih file terlebih dahulu.");
      return;
    }
    const reqId = ++fileScanReqIdRef.current;
    setFilePath(p);
    setScanningFile(true);
    try {
      const pendingKey = vtKeyInput.trim();
      if (pendingKey) {
        await api.saveVtApiKey(pendingKey);
        localStorage.removeItem("mydevice_vt_apikey");
        if (reqId === fileScanReqIdRef.current) {
          setVtKeyInput("");
          setHasSavedVtKey(true);
        }
      }
      const rep = await api.scanFileSecurity(p);
      if (reqId === fileScanReqIdRef.current) {
        setFileReport(rep);
      }
    } catch (e) {
      if (reqId === fileScanReqIdRef.current) {
        onToast("error", String(e));
      }
    } finally {
      if (reqId === fileScanReqIdRef.current) {
        setScanningFile(false);
      }
    }
  };

  const filteredConnections = useMemo(() => {
    const q = netFilter.trim().toLowerCase();
    return connections.filter((c) => {
      if (
        onlyActive &&
        c.state !== "ESTABLISHED" &&
        c.state !== "LISTENING" &&
        c.state !== "LISTEN/OPEN"
      ) {
        return false;
      }
      if (!q) return true;
      return (
        c.processName.toLowerCase().includes(q) ||
        c.localPort.includes(q) ||
        c.remoteAddress.toLowerCase().includes(q) ||
        c.remotePort.includes(q) ||
        String(c.pid).includes(q)
      );
    });
  }, [connections, netFilter, onlyActive]);

  const activePrivacyCount = privacyLogs.filter((p) => p.isActiveNow).length;

  return (
    <div className="space-y-4 pb-6">
      <div className="space-y-3">
        <div>
          <div className="ind-mono text-[10px] font-bold tracking-[0.12em] uppercase text-[var(--ind-muted)]">
            MYDEVICE / SECURITY CENTER
          </div>
          <h2 className="text-[20px] font-bold text-[var(--ind-ink)] tracking-tight mt-0.5">
            Security Center Pro
          </h2>
          <p className="text-[12px] text-[var(--ind-muted)] mt-0.5">
            {en
              ? "Windows Audit, Threat Radar, Camera/Mic Privacy, Scheduled Tasks, Wi-Fi & Event Logs"
              : "Audit Windows, Detektor Proses Asing, Privasi Kamera/Mikrofon, Scheduled Tasks, Wi-Fi & Event Log"}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-x-1 gap-y-0.5 border-b border-[var(--ind-line)]">
          {(
            [
              { id: "audit", label: "Audit", icon: ShieldCheck },
              {
                id: "watchdog",
                label:
                  watchdogEvents.length > 0
                    ? `Active Shield (${watchdogEvents.length})`
                    : "Active Shield",
                icon: BellRing,
              },
              { id: "firewall", label: "Firewall Blocker", icon: Ban },
              {
                id: "dns",
                label:
                  hostsReport && hostsReport.suspiciousCount > 0
                    ? `DNS & Hosts (${hostsReport.suspiciousCount}!)`
                    : "DNS & Hosts",
                icon: Globe,
              },
              { id: "lan", label: "LAN Devices", icon: Laptop },
              { id: "threats", label: "Threat Radar", icon: Radar },
              {
                id: "privacy",
                label:
                  activePrivacyCount > 0
                    ? `${en ? "Privacy" : "Privasi"} (${activePrivacyCount} LIVE)`
                    : en
                    ? "Privacy"
                    : "Privasi",
                icon: Camera,
              },
              { id: "startup", label: "Startup & Tasks", icon: Rocket },
              { id: "network", label: "Wi-Fi & Ports", icon: Network },
              { id: "events", label: "Crash Log", icon: FileWarning },
              { id: "scanner", label: "File Scanner", icon: FileSearch },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            const active = subTab === t.id;
            return (
              <button
                key={t.id}
                onClick={() => setSubTab(t.id)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-2 text-[11.5px] whitespace-nowrap border-b-[2.5px] -mb-px transition cursor-pointer ${
                  active
                    ? "font-semibold text-[var(--ind-ink)]"
                    : "font-medium text-[var(--ind-muted)] hover:text-[var(--ind-ink-2)]"
                }`}
                style={{ borderBottomColor: active ? "var(--accent-hex)" : "transparent" }}
              >
                <Icon
                  className="w-3.5 h-3.5 shrink-0"
                  style={active ? { color: "var(--accent-hex)" } : undefined}
                />
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* SUBTAB 1: SECURITY AUDIT */}
      {subTab === "audit" && (() => {
        const score = audit?.score ?? 0;
        const scoreTone: "ok" | "warn" | "bad" =
          score >= 85 ? "ok" : score >= 60 ? "warn" : "bad";
        const scoreColorVar = !audit
          ? "var(--ind-muted)"
          : scoreTone === "ok"
          ? "var(--ind-ok)"
          : scoreTone === "warn"
          ? "var(--ind-warn)"
          : "var(--ind-bad)";
        return (
          <div className="space-y-4">
            <div
              className="ind-mod p-4 border-l-[3px] flex flex-wrap items-center justify-between gap-4"
              style={{ borderLeftColor: scoreColorVar }}
            >
              <div className="flex items-center gap-3.5 flex-1 min-w-[240px]">
                <div className="bg-[var(--ind-rail)] border border-[var(--ind-line)] rounded-[6px] px-3 py-2 text-center min-w-[76px] shrink-0">
                  <div
                    className="ind-mono text-[22px] font-bold leading-none"
                    style={{ color: scoreColorVar }}
                  >
                    {audit ? audit.score : "--"}
                  </div>
                  <div className="ind-mono text-[9.5px] font-semibold text-[var(--ind-muted)] mt-1">
                    / 100
                  </div>
                </div>
                <div className="flex-1 min-w-0 space-y-1.5">
                  <h3 className="ind-head text-[var(--ind-ink)]">
                    {en ? "Device Security Score" : "Skor Keamanan Perangkat"}
                  </h3>
                  <div className="max-w-[260px]">
                    <SegmentedBar
                      percent={score}
                      segments={20}
                      height={8}
                      tone={scoreTone}
                      capAccent={false}
                    />
                  </div>
                  <p className="ind-mono text-[11px] text-[var(--ind-muted)]">
                    {audit
                      ? en
                        ? `Checked at ${audit.checkedAt} • Mode: ${
                            audit.isAdmin ? "Administrator" : "Standard User"
                          }`
                        : `Diperiksa pukul ${audit.checkedAt} • Mode: ${
                            audit.isAdmin ? "Administrator" : "Standard User"
                          }`
                      : en
                      ? "Running security audit..."
                      : "Menjalankan pemeriksaan keamanan..."}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() =>
                    api
                      .runQuickAction("defender_quick_scan")
                      .then((r) => onToast(r.ok ? "success" : "error", r.message))
                      .catch((e) => onToast("error", String(e)))
                  }
                  className="ind-act-btn px-3 py-2 rounded-[6px] ind-mono text-[11px] font-semibold cursor-pointer"
                >
                  {en ? "Defender Quick Scan" : "Quick Scan Defender"}
                </button>
                <button
                  onClick={loadAudit}
                  disabled={loadingAudit}
                  className="ind-act-btn inline-flex items-center gap-1.5 px-3 py-2 rounded-[6px] ind-mono text-[11px] font-semibold disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingAudit ? "animate-spin" : ""}`} />
                  {en ? "Re-run Audit" : "Audit Ulang"}
                </button>
              </div>
            </div>

            <DefenderScanCard language={language} onToast={onToast} />

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {audit?.checks.map((item) => {
                const badge =
                  item.status === "ok"
                    ? { icon: ShieldCheck, color: "var(--ind-ok)", label: en ? "SECURE" : "AMAN" }
                    : item.status === "warning"
                    ? { icon: AlertTriangle, color: "var(--ind-warn)", label: en ? "WARNING" : "PERHATIAN" }
                    : item.status === "critical"
                    ? { icon: ShieldAlert, color: "var(--ind-bad)", label: en ? "CRITICAL" : "KRITIS" }
                    : { icon: HelpCircle, color: "var(--ind-muted)", label: "INFO" };
                const Icon = badge.icon;
                return (
                  <div
                    key={item.id}
                    className="ind-mod p-4 border-l-[3px] space-y-1.5"
                    style={{ borderLeftColor: badge.color }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 font-semibold text-[13px] text-[var(--ind-ink)] min-w-0">
                        <Icon className="w-4 h-4 shrink-0" style={{ color: badge.color }} />
                        <span className="truncate">{item.title}</span>
                      </div>
                      <span className="ind-led-badge shrink-0">
                        <LedDot color={badge.color} />
                        {badge.label}
                      </span>
                    </div>
                    <div className="text-[12px] font-medium text-[var(--ind-ink-2)]">
                      {item.summary}
                    </div>
                    <div className="text-[11px] text-[var(--ind-muted)] leading-relaxed">
                      {item.detail}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })()}

      {/* SUBTAB ACTIVE SHIELD (REAL-TIME) */}
      {subTab === "watchdog" && (() => {
        const activeSensors = [
          shieldConfig.lolbinsGuard,
          shieldConfig.outboundC2Guard,
          shieldConfig.hostsPersistenceGuard,
          shieldConfig.arpMitmGuard,
          shieldConfig.privacyGuard !== false,
        ].filter(Boolean).length;
        const highCount = watchdogEvents.filter((e) => e.severity === "high").length;
        const warnCount = watchdogEvents.filter((e) => e.severity === "warning").length;
        const infoCount = watchdogEvents.filter((e) => e.severity === "info").length;
        const filteredWatchdogEvents =
          shieldSeverityFilter === "all"
            ? watchdogEvents
            : watchdogEvents.filter((e) => e.severity === shieldSeverityFilter);

        const sensors = [
          {
            key: "lolbinsGuard" as const,
            enabled: shieldConfig.lolbinsGuard,
            title: "LOLBins & Temp Exec",
            desc: en
              ? "Watches unknown apps in %TEMP%/Downloads & encoded scripts."
              : "Pantau app asing di %TEMP%/Downloads & skrip terenkode.",
            meta: "Process Check",
          },
          {
            key: "outboundC2Guard" as const,
            enabled: shieldConfig.outboundC2Guard,
            title: "Outbound C2 Monitor",
            desc: en
              ? "Flags public IP connections on suspicious C2 ports."
              : "Deteksi koneksi IP publik ke port mencurigakan.",
            meta: "iphlpapi.dll",
          },
          {
            key: "hostsPersistenceGuard" as const,
            enabled: shieldConfig.hostsPersistenceGuard,
            title: "Hosts & Persistence",
            desc: en
              ? "Watches Windows hosts hash & new Registry Startup entries."
              : "Pantau hash file hosts & Registry Startup baru.",
            meta: shieldMeta?.hostsHash ? `hosts: ${shieldMeta.hostsHash.slice(0, 6)}` : "BLAKE3",
          },
          {
            key: "arpMitmGuard" as const,
            enabled: shieldConfig.arpMitmGuard,
            title: "ARP / MITM Guard",
            desc: en
              ? "Alerts when your Wi-Fi Gateway MAC changes unexpectedly."
              : "Alert jika MAC address Gateway Wi-Fi berubah.",
            meta: shieldMeta?.gatewayIp ? shieldMeta.gatewayIp : "LAN Watch",
          },
          {
            key: "privacyGuard" as const,
            enabled: shieldConfig.privacyGuard !== false,
            title: en ? "Cam & Mic Privacy" : "Privasi Kam & Mic",
            desc: en
              ? "Logs apps that access your camera or microphone."
              : "Catat aplikasi yang mengakses kamera atau mikrofon.",
            meta: "Privacy Log",
          },
        ];

        const toggleSensor = (key: keyof ActiveShieldConfig) => {
          onUpdateShieldConfig?.((prev) => ({
            ...prev,
            [key]: key === "privacyGuard" ? prev.privacyGuard === false : !prev[key],
          }));
        };

        const bannerColor = !shieldEnabled
          ? "var(--ind-muted)"
          : highCount > 0
          ? "var(--ind-bad)"
          : warnCount > 0
          ? "var(--ind-warn)"
          : "var(--ind-ok)";

        return (
          <div className="space-y-4">
            {/* Compact Tactical Status Strip */}
            <div
              className="ind-mod px-4 py-3.5 border-l-[3.5px] flex flex-wrap items-center justify-between gap-4"
              style={{ borderLeftColor: bannerColor }}
            >
              <div className="flex items-center gap-3.5 min-w-[240px] flex-1">
                <div
                  className="w-10 h-10 rounded-[6px] border border-[var(--ind-line-strong)] bg-[var(--ind-rail)] flex items-center justify-center shrink-0"
                  style={{ color: bannerColor }}
                >
                  {highCount > 0 ? (
                    <ShieldAlert className="w-5 h-5" />
                  ) : (
                    <ShieldCheck className="w-5 h-5" />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <span className="text-[14.5px] font-bold text-[var(--ind-ink)]">
                      {!shieldEnabled
                        ? en
                          ? "Active Shield: PAUSED"
                          : "Active Shield: DIJEDA"
                        : watchdogEvents.length > 0
                        ? en
                          ? `Active Shield: ${watchdogEvents.length} Alert(s)`
                          : `Active Shield: ${watchdogEvents.length} Temuan`
                        : en
                        ? "Active Shield: ACTIVE"
                        : "Active Shield: AKTIF"}
                    </span>
                    <span className="ind-led-badge">
                      <LedDot color={shieldEnabled ? "var(--ind-ok)" : "var(--ind-muted)"} />
                      {en ? "LOCAL · ZERO CLOUD" : "LOKAL · ZERO CLOUD"}
                    </span>
                  </div>
                  <p className="ind-mono text-[10.5px] text-[var(--ind-muted)] mt-0.5 truncate">
                    {shieldMeta?.lastScanTime
                      ? `${en ? "Last scan" : "Scan terakhir"} ${shieldMeta.lastScanTime} · ${shieldMeta.scanDurationMs} ms · ${shieldMeta.scannedProcesses} ${en ? "procs" : "proses"} · ${shieldMeta.scannedConnections} ${en ? "conns" : "koneksi"}${shieldMeta.gatewayIp ? ` · Gateway ${shieldMeta.gatewayIp}` : ""}`
                      : en
                      ? "Lightweight local behavioral shield complementing Windows Defender."
                      : "Proteksi perilaku lokal & ringan pendamping Windows Defender."}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <div className="px-3 py-1.5 rounded-[5px] bg-[var(--ind-rail)] border border-[var(--ind-line)] ind-mono text-[11px]">
                  <span
                    className="font-bold"
                    style={{ color: shieldEnabled ? "var(--ind-ok)" : "var(--ind-muted)" }}
                  >
                    {shieldEnabled ? activeSensors : 0}/5
                  </span>
                  <span className="text-[9.5px] text-[var(--ind-muted)] ml-1.5">
                    {en ? "SENSORS" : "SENSOR"}
                  </span>
                </div>

                {onToggleShieldEnabled && (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={shieldEnabled}
                    onClick={onToggleShieldEnabled}
                    title={shieldEnabled ? (en ? "Pause Active Shield" : "Jeda Active Shield") : en ? "Enable Active Shield" : "Aktifkan Active Shield"}
                    className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-[4px] border transition cursor-pointer ${
                      shieldEnabled
                        ? "border-transparent"
                        : "bg-[var(--ind-rail)] border-[var(--ind-line-strong)]"
                    }`}
                    style={shieldEnabled ? { backgroundColor: "var(--ind-ok)" } : undefined}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 transform rounded-[2px] transition-transform ${
                        shieldEnabled
                          ? "translate-x-[18px] bg-white"
                          : "translate-x-[2px] bg-[var(--ind-muted)]"
                      }`}
                    />
                  </button>
                )}

                {onManualShieldScan && (
                  <button
                    type="button"
                    disabled={shieldScanning}
                    onClick={onManualShieldScan}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[6px] ind-mono text-[11px] font-bold text-white hover:brightness-110 transition disabled:opacity-40 cursor-pointer"
                    style={{ backgroundColor: "var(--accent-hex)" }}
                  >
                    {shieldScanning ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="w-3.5 h-3.5" />
                    )}
                    {en ? "Scan Now" : "Pindai Sekarang"}
                  </button>
                )}
              </div>
            </div>

            {/* Clean 2-Column Command Console (7 : 5) */}
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
              {/* Left Column: Live Threat & Activity Feed */}
              <div className="xl:col-span-7 ind-mod p-4 flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="ind-head text-[var(--ind-ink)] flex items-center gap-1.5">
                      <BellRing className="w-3.5 h-3.5" style={{ color: "var(--accent-hex)" }} />
                      Live Threat &amp; Activity Feed
                    </div>
                    <p className="text-[11px] text-[var(--ind-muted)] mt-0.5">
                      {en
                        ? "1-click containment directly from Active Shield alerts."
                        : "Tindakan cepat 1-klik langsung dari peringatan Active Shield."}
                    </p>
                  </div>
                  {watchdogEvents.length > 0 && (
                    <button
                      type="button"
                      onClick={onClearWatchdog}
                      className="ind-act-btn px-2.5 py-1.5 rounded-[5px] ind-mono text-[10.5px] font-semibold cursor-pointer"
                    >
                      {en ? "Clear Log" : "Bersihkan Log"}
                    </button>
                  )}
                </div>

                {/* Severity Filter Chips */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { id: "all" as const, label: en ? `All (${watchdogEvents.length})` : `Semua (${watchdogEvents.length})` },
                      { id: "high" as const, label: highCount > 0 ? `${en ? "High" : "Tinggi"} (${highCount})` : en ? "High" : "Tinggi" },
                      { id: "warning" as const, label: warnCount > 0 ? `${en ? "Medium" : "Sedang"} (${warnCount})` : en ? "Medium" : "Sedang" },
                      { id: "info" as const, label: infoCount > 0 ? `Info (${infoCount})` : "Info" },
                    ]
                  ).map((chip) => {
                    const active = shieldSeverityFilter === chip.id;
                    return (
                      <button
                        key={chip.id}
                        type="button"
                        onClick={() => setShieldSeverityFilter(chip.id)}
                        className={`px-2.5 py-1 rounded-[4px] border ind-mono text-[10.5px] font-bold cursor-pointer transition ${
                          active
                            ? "text-white border-transparent"
                            : "bg-[var(--ind-rail)] border-[var(--ind-line)] text-[var(--ind-ink-2)] hover:border-[var(--ind-line-strong)]"
                        }`}
                        style={active ? { backgroundColor: "var(--accent-hex)" } : undefined}
                      >
                        {chip.label}
                      </button>
                    );
                  })}
                </div>

                {watchdogEvents.length === 0 ? (
                  <div className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] px-6 py-12 text-center flex flex-col items-center justify-center gap-3 min-h-[320px]">
                    <div className="w-12 h-12 rounded-[8px] bg-[var(--ind-mod)] border border-[var(--ind-line-strong)] flex items-center justify-center">
                      <ShieldCheck className="w-6 h-6" style={{ color: "var(--ind-ok)" }} />
                    </div>
                    <div className="text-[14.5px] font-bold text-[var(--ind-ink)]">
                      {en
                        ? "All Clear — No Active Threats"
                        : "Semua Aman — Tidak Ada Ancaman Aktif"}
                    </div>
                    <p className="text-[12px] text-[var(--ind-muted)] max-w-md leading-relaxed">
                      {shieldMeta?.gatewayIp && shieldMeta?.gatewayMac
                        ? en
                          ? `Gateway ${shieldMeta.gatewayIp} (${shieldMeta.gatewayMac}) verified. Monitoring ${shieldMeta.scannedProcesses} processes & ${shieldMeta.scannedConnections} connections locally without cloud.`
                          : `Gateway ${shieldMeta.gatewayIp} (${shieldMeta.gatewayMac}) terverifikasi. Memantau ${shieldMeta.scannedProcesses} proses & ${shieldMeta.scannedConnections} koneksi secara lokal tanpa cloud.`
                        : en
                        ? "All enabled Active Shield sensors are watching quietly in the background."
                        : "Semua sensor Active Shield yang aktif sedang berjaga di latar belakang."}
                    </p>
                    <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                      <span className="ind-led-badge">
                        <LedDot color={shieldEnabled ? "var(--ind-ok)" : "var(--ind-muted)"} />
                        {shieldEnabled ? `${activeSensors}/5` : "0/5"}{" "}
                        {en ? "SENSORS READY" : "SENSOR SIAGA"}
                      </span>
                      {shieldMeta && (
                        <span className="ind-led-badge">
                          {en ? "LAST SCAN" : "SCAN TERAKHIR"}: {shieldMeta.scanDurationMs} MS
                        </span>
                      )}
                    </div>
                  </div>
                ) : filteredWatchdogEvents.length === 0 ? (
                  <div className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-8 text-center space-y-2">
                    <div className="text-[12.5px] text-[var(--ind-muted)]">
                      {en
                        ? "No alerts match the selected severity filter."
                        : "Tidak ada peringatan yang cocok dengan filter ini."}
                    </div>
                    <button
                      type="button"
                      onClick={() => setShieldSeverityFilter("all")}
                      className="ind-act-btn px-3 py-1 rounded-[4px] ind-mono text-[10.5px] font-semibold cursor-pointer"
                    >
                      {en ? "Reset filter" : "Reset filter"}
                    </button>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {filteredWatchdogEvents.map((ev) => {
                      const isHigh = ev.severity === "high";
                      const isWarn = ev.severity === "warning";
                      const sevColor = isHigh
                        ? "var(--ind-bad)"
                        : isWarn
                        ? "var(--ind-warn)"
                        : "var(--ind-ok)";
                      return (
                        <div
                          key={ev.id}
                          className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] border-l-[3px] p-3.5 space-y-2.5"
                          style={{ borderLeftColor: sevColor }}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className="ind-led-badge shrink-0"
                                style={{ color: sevColor, borderColor: "var(--ind-line-strong)" }}
                              >
                                <LedDot color={sevColor} />
                                {isHigh
                                  ? en
                                    ? "HIGH"
                                    : "TINGGI"
                                  : isWarn
                                  ? en
                                    ? "MEDIUM"
                                    : "SEDANG"
                                  : "INFO"}
                              </span>
                              <span className="text-[12.5px] font-bold text-[var(--ind-ink)] truncate">
                                {ev.title}
                              </span>
                            </div>
                            <span className="ind-mono text-[10.5px] text-[var(--ind-muted)] shrink-0">
                              {ev.time}
                            </span>
                          </div>

                          <div className="rounded-[4px] bg-[var(--ind-mod)] border border-[var(--ind-line)] px-3 py-2 text-[11px] ind-mono text-[var(--ind-ink-2)] break-all">
                            {ev.detail}
                          </div>

                          {ev.severity !== "info" && (
                            <div className="flex flex-wrap items-center gap-1.5">
                              {ev.exePath && (
                                <button
                                  type="button"
                                  onClick={() => setConfirmShieldAction({ type: "block", ev })}
                                  className="ind-act-danger px-2.5 py-1 rounded-[5px] ind-mono text-[10.5px] font-semibold cursor-pointer"
                                >
                                  {en ? "Block Firewall" : "Blokir Firewall"}
                                </button>
                              )}
                              {ev.pid && (
                                <button
                                  type="button"
                                  onClick={() => setConfirmShieldAction({ type: "kill", ev })}
                                  className="ind-act-danger px-2.5 py-1 rounded-[5px] ind-mono text-[10.5px] font-semibold cursor-pointer"
                                >
                                  {en ? "End Process" : "Akhiri Proses"}
                                </button>
                              )}
                              {ev.exePath && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSubTab("scanner");
                                    handleScanFile(ev.exePath!);
                                  }}
                                  className="ind-act-btn px-2.5 py-1 rounded-[5px] ind-mono text-[10.5px] font-semibold cursor-pointer"
                                >
                                  {en ? "Check Hash" : "Cek Hash"}
                                </button>
                              )}
                              {ev.sensor === "hosts" && (
                                <button
                                  type="button"
                                  onClick={() => setSubTab("dns")}
                                  className="ind-act-btn px-2.5 py-1 rounded-[5px] ind-mono text-[10.5px] font-semibold cursor-pointer"
                                >
                                  {en ? "Open DNS & Hosts" : "Buka DNS & Hosts"}
                                </button>
                              )}
                              {ev.sensor === "startup" && (
                                <button
                                  type="button"
                                  onClick={() => setSubTab("startup")}
                                  className="ind-act-btn px-2.5 py-1 rounded-[5px] ind-mono text-[10.5px] font-semibold cursor-pointer"
                                >
                                  {en ? "Review Startup" : "Tinjau Startup"}
                                </button>
                              )}
                              {ev.scriptTrustContext && onTrustScriptRule ? (
                                <button
                                  type="button"
                                  onClick={() => setReviewScriptEvent(ev)}
                                  className="ml-auto inline-flex items-center gap-1 px-2.5 py-1 rounded-[5px] border bg-[var(--ind-mod)] hover:bg-[var(--ind-mod-2)] ind-mono text-[10.5px] font-semibold cursor-pointer transition"
                                  style={{
                                    borderColor: "var(--ind-ok)",
                                    color: "var(--ind-ok)",
                                  }}
                                >
                                  <FileCode2 className="w-3 h-3" />
                                  {en ? "Trust Exact Script" : "Percayai Skrip Ini"}
                                </button>
                              ) : ev.processName &&
                                /^(powershell|pwsh)\.exe$/i.test(ev.processName.trim()) ? (
                                <span
                                  className="ml-auto px-2 py-1 rounded-[4px] border border-[var(--ind-line)] ind-mono text-[10px] text-[var(--ind-muted)]"
                                  title={
                                    en
                                      ? "Global PowerShell whitelisting is disabled for safety. Only unambiguous encoded scripts with a verified parent app can be trusted individually."
                                      : "Whitelist global PowerShell dinonaktifkan demi keamanan. Hanya skrip encoded yang jelas dengan aplikasi induk terverifikasi yang bisa dipercaya satu per satu."
                                  }
                                >
                                  {en ? "No global PS trust" : "Whitelist PS per-skrip saja"}
                                </span>
                              ) : (
                                ev.fingerprint &&
                                onWhitelistAlert && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const key = ev.processName?.trim() || ev.fingerprint!;
                                      onWhitelistAlert(key, ev.id);
                                      onToast(
                                        "info",
                                        en
                                          ? `Added '${key}' to Active Shield whitelist.`
                                          : `'${key}' ditambahkan ke whitelist Active Shield.`
                                      );
                                    }}
                                    className="ml-auto px-2.5 py-1 rounded-[5px] border bg-[var(--ind-mod)] hover:bg-[var(--ind-mod-2)] ind-mono text-[10.5px] font-semibold cursor-pointer transition"
                                    style={{
                                      borderColor: "var(--ind-ok)",
                                      color: "var(--ind-ok)",
                                    }}
                                  >
                                    {en ? "+ Trust" : "+ Percayai"}
                                  </button>
                                )
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Right Column: 5 Clean Horizontal Sensors + Standalone Whitelist Card */}
              <div className="xl:col-span-5 space-y-4">
                <div className="ind-mod p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="ind-head text-[var(--ind-ink)]">
                      {en ? "5 Protection Sensors" : "5 Sensor Perlindungan"}
                    </div>
                    <span
                      className="ind-mono text-[10px] font-bold"
                      style={{
                        color: !shieldEnabled
                          ? "var(--ind-muted)"
                          : activeSensors === 5
                          ? "var(--ind-ok)"
                          : "var(--ind-warn)",
                      }}
                    >
                      {!shieldEnabled
                        ? en
                          ? "PAUSED"
                          : "DIJEDA"
                        : activeSensors === 5
                        ? en
                          ? "ALL ACTIVE"
                          : "SEMUA AKTIF"
                        : `${activeSensors}/5 ${en ? "ACTIVE" : "AKTIF"}`}
                    </span>
                  </div>

                  <div className="space-y-2">
                    {sensors.map((s) => (
                      <div
                        key={s.key}
                        className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] px-3 py-2.5 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 min-w-0">
                            <LedDot
                              color={
                                shieldEnabled && s.enabled ? "var(--ind-ok)" : "var(--ind-muted)"
                              }
                            />
                            <span className="text-[12px] font-bold text-[var(--ind-ink)] truncate">
                              {s.title}
                            </span>
                            <span
                              className="ind-mono text-[9.5px] text-[var(--ind-muted)] truncate hidden sm:inline"
                              title={
                                s.key === "arpMitmGuard" && shieldMeta?.gatewayMac
                                  ? `${shieldMeta.gatewayIp} (${shieldMeta.gatewayMac})`
                                  : s.meta
                              }
                            >
                              {s.enabled ? s.meta : en ? "paused" : "jeda"}
                            </span>
                          </div>
                          <p className="text-[10.5px] text-[var(--ind-muted)] mt-0.5 truncate">
                            {s.desc}
                          </p>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={s.enabled}
                          onClick={() => toggleSensor(s.key)}
                          className={`relative inline-flex h-[18px] w-[34px] shrink-0 items-center rounded-[4px] border transition cursor-pointer ${
                            s.enabled
                              ? "border-transparent"
                              : "bg-[var(--ind-mod)] border-[var(--ind-line-strong)]"
                          }`}
                          style={s.enabled ? { backgroundColor: "var(--ind-ok)" } : undefined}
                        >
                          <span
                            className={`inline-block h-3 w-3 transform rounded-[2px] transition-transform ${
                              s.enabled
                                ? "translate-x-[18px] bg-white"
                                : "translate-x-[2px] bg-[var(--ind-muted)]"
                            }`}
                          />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>

                <ActiveShieldWhitelist
                  whitelist={shieldConfig.whitelist}
                  trustedScripts={shieldConfig.trustedScripts ?? []}
                  language={language}
                  onChange={(nextList) =>
                    onUpdateShieldConfig?.((prev) => ({ ...prev, whitelist: nextList }))
                  }
                  onRemoveTrustedScript={(id) => {
                    onUpdateShieldConfig?.((prev) => ({
                      ...prev,
                      trustedScripts: (prev.trustedScripts ?? []).filter((r) => r.id !== id),
                    }));
                    onToast(
                      "info",
                      en
                        ? "Trusted PowerShell script rule revoked."
                        : "Aturan skrip PowerShell tepercaya dicabut."
                    );
                  }}
                  onToast={onToast}
                />
              </div>
            </div>
          </div>
        );
      })()}

      {/* SUBTAB APP FIREWALL BLOCKER */}
      {subTab === "firewall" && (
        <div className="space-y-4">
          <div className="ind-mod p-4 space-y-3">
            <div className="text-[12px] text-[var(--ind-ink-2)]">
              {en ? (
                <>
                  Block internet access (Outbound &amp; Inbound) for a specific{" "}
                  <code className="ind-mono">.exe</code> application via Windows Defender Firewall.
                  Requires <strong className="text-[var(--ind-ink)]">Administrator Mode</strong>.
                </>
              ) : (
                <>
                  Blokir akses internet (Outbound &amp; Inbound) untuk aplikasi{" "}
                  <code className="ind-mono">.exe</code> tertentu melalui Windows Defender Firewall.
                  Memerlukan <strong className="text-[var(--ind-ink)]">Mode Administrator</strong>.
                </>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={blockExePath}
                onChange={(e) => setBlockExePath(e.target.value)}
                placeholder={
                  en
                    ? "Full path to .exe file whose internet access you want to block..."
                    : "Path lengkap file .exe yang ingin diblokir akses internetnya..."
                }
                className="flex-1 min-w-[240px] px-3 py-2 rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line-strong)] ind-mono text-[12px] text-[var(--ind-ink)] placeholder:text-[var(--ind-muted)] focus:outline-none focus:border-[var(--accent-hex)]"
              />
              <button
                onClick={async () => {
                  const picked = await api.pickFile(
                    en ? "Select Executable (.exe)" : "Pilih File .exe"
                  );
                  if (picked) setBlockExePath(picked);
                }}
                className="ind-act-btn px-3 py-2 rounded-[6px] ind-mono text-[11px] font-semibold cursor-pointer"
              >
                {en ? "Browse .exe..." : "Pilih .exe..."}
              </button>
              <button
                onClick={() => handleBlockApp()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[6px] ind-mono text-[11px] font-semibold text-white hover:brightness-110 transition cursor-pointer"
                style={{ backgroundColor: "var(--ind-bad)" }}
              >
                <Ban className="w-3.5 h-3.5" />
                {en ? "Block Internet" : "Blokir Internet"}
              </button>
              <button
                onClick={loadFirewall}
                className="ind-act-btn p-2 rounded-[6px] cursor-pointer"
                title={en ? "Refresh Firewall rules" : "Refresh rule Firewall"}
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingFirewall ? "animate-spin" : ""}`} />
              </button>
            </div>
          </div>

          <div className="ind-mod overflow-hidden">
            <table className="w-full text-left border-collapse text-[12px]">
              <thead className="bg-[var(--ind-rail)] border-b border-[var(--ind-line)] ind-head">
                <tr>
                  <th className="py-2.5 px-4">Rule Name</th>
                  <th className="py-2.5 px-3">{en ? "Direction" : "Arah"}</th>
                  <th className="py-2.5 px-3">Program</th>
                  <th className="py-2.5 px-4 text-right">{en ? "Action" : "Aksi"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--ind-line)]">
                {firewallRules.map((r) => (
                  <tr
                    key={r.displayName}
                    className="group hover:bg-[var(--ind-mod-2)] transition-colors"
                  >
                    <td className="py-2.5 px-4 font-semibold text-[var(--ind-ink)]">
                      {r.displayName}
                    </td>
                    <td className="py-2.5 px-3">
                      <span className="ind-led-badge">
                        <LedDot color="var(--ind-bad)" />
                        {r.direction.toUpperCase()}
                      </span>
                    </td>
                    <td
                      className="py-2.5 px-3 ind-mono text-[11px] text-[var(--ind-muted)] max-w-[320px] truncate"
                      title={r.program}
                    >
                      {r.program}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <button
                        onClick={() => handleUnblockRule(r.displayName)}
                        className="ind-act-btn px-2.5 py-1 rounded-[5px] ind-mono text-[10.5px] font-semibold cursor-pointer"
                      >
                        {en ? "Unblock" : "Buka Blokir"}
                      </button>
                    </td>
                  </tr>
                ))}
                {firewallRules.length === 0 && (
                  <tr>
                    <td colSpan={4} className="py-8 text-center text-[var(--ind-muted)]">
                      {en
                        ? "No applications blocked by MyDevice yet."
                        : "Belum ada aplikasi yang diblokir oleh MyDevice."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUBTAB LAN / WI-FI DEVICES SCANNER */}
      {subTab === "lan" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[12px] text-[var(--ind-muted)]">
              {en
                ? "Active devices on the same Wi-Fi / LAN network (from Windows ARP table)"
                : "Daftar perangkat aktif di jaringan Wi-Fi / LAN yang sama (berdasarkan tabel ARP Windows)"}
            </p>
            <button
              onClick={loadLan}
              disabled={loadingLan}
              className="ind-act-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] ind-mono text-[11px] font-semibold cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingLan ? "animate-spin" : ""}`} />
              {en ? `Rescan (${lanDevices.length})` : `Scan Ulang (${lanDevices.length})`}
            </button>
          </div>
          <div className="ind-mod overflow-hidden">
            <table className="w-full text-left border-collapse text-[12px]">
              <thead className="bg-[var(--ind-rail)] border-b border-[var(--ind-line)] ind-head">
                <tr>
                  <th className="py-2.5 px-4">{en ? "Device IP" : "IP Perangkat"}</th>
                  <th className="py-2.5 px-3">MAC Address</th>
                  <th className="py-2.5 px-3">{en ? "Type" : "Tipe"}</th>
                  <th className="py-2.5 px-4">{en ? "Local Interface" : "Interface Lokal"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--ind-line)] ind-mono text-[11.5px]">
                {lanDevices.map((d, i) => (
                  <tr
                    key={`${d.ip}-${d.mac}-${i}`}
                    className="hover:bg-[var(--ind-mod-2)] transition-colors"
                  >
                    <td
                      className="py-2.5 px-4 font-bold"
                      style={{ color: "var(--accent-hex)" }}
                    >
                      {d.ip}
                    </td>
                    <td className="py-2.5 px-3 text-[var(--ind-ink)]">{d.mac}</td>
                    <td className="py-2.5 px-3">
                      <span className="ind-led-badge">{d.entryType.toUpperCase()}</span>
                    </td>
                    <td className="py-2.5 px-4 text-[var(--ind-muted)]">{d.interfaceIp}</td>
                  </tr>
                ))}
                {lanDevices.length === 0 && (
                  <tr>
                    <td
                      colSpan={4}
                      className="py-8 text-center font-sans text-[12px] text-[var(--ind-muted)]"
                    >
                      {en
                        ? "No LAN neighbor devices detected in the ARP table right now."
                        : "Tidak ada perangkat tetangga LAN terdeteksi di tabel ARP saat ini."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUBTAB 2: SUSPICIOUS / UNSIGNED PROCESS RADAR */}
      {subTab === "threats" && (
        <div className="space-y-4">
          <div className="ind-mod p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="text-[12px] text-[var(--ind-ink-2)]">
              {en ? (
                <>
                  Scans running processes executing from risky folders (
                  <code className="ind-mono">%TEMP%</code>,{" "}
                  <code className="ind-mono">Downloads</code>,{" "}
                  <code className="ind-mono">Users\Public</code>) or{" "}
                  <strong className="text-[var(--ind-ink)]">unsigned</strong> processes with active
                  internet connections.
                </>
              ) : (
                <>
                  Memindai proses aktif yang berjalan dari folder berisiko (
                  <code className="ind-mono">%TEMP%</code>,{" "}
                  <code className="ind-mono">Downloads</code>,{" "}
                  <code className="ind-mono">Users\Public</code>) atau proses{" "}
                  <strong className="text-[var(--ind-ink)]">unsigned</strong> dengan koneksi
                  internet aktif.
                </>
              )}
            </div>
            <button
              onClick={loadThreats}
              disabled={loadingThreats}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[6px] ind-mono text-[11px] font-semibold text-white hover:brightness-110 transition disabled:opacity-40 cursor-pointer"
              style={{ backgroundColor: "var(--accent-hex)" }}
            >
              {loadingThreats ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Radar className="w-3.5 h-3.5" />
              )}
              {loadingThreats
                ? en
                  ? "Checking Signatures..."
                  : "Memeriksa Signature..."
                : en
                ? "Scan Processes Now"
                : "Scan Proses Sekarang"}
            </button>
          </div>

          {threats.length === 0 && !loadingThreats ? (
            <div
              className="ind-mod p-6 border-l-[3px] text-center space-y-1.5"
              style={{ borderLeftColor: "var(--ind-ok)" }}
            >
              <ShieldCheck className="w-8 h-8 mx-auto" style={{ color: "var(--ind-ok)" }} />
              <div className="text-[13px] font-bold text-[var(--ind-ink)]">
                {en ? "No Suspicious Processes Found" : "Tidak Ditemukan Proses Mencurigakan"}
              </div>
              <p className="text-[12px] text-[var(--ind-muted)]">
                {en
                  ? "All inspected running processes have valid signatures or run from normal directories."
                  : "Semua proses aktif yang diperiksa memiliki tanda tangan valid atau berada di lokasi normal."}
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {threats.map((t) => {
                const isHigh = t.riskLevel === "high";
                const rColor = isHigh ? "var(--ind-bad)" : "var(--ind-warn)";
                return (
                  <div
                    key={`${t.pid}-${t.exePath}`}
                    className="group ind-mod p-4 border-l-[3px] space-y-2"
                    style={{ borderLeftColor: rColor }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="ind-led-badge">
                          <LedDot color={rColor} />
                          {t.riskLevel.toUpperCase()} RISK
                        </span>
                        <span className="font-bold text-[13px] text-[var(--ind-ink)]">
                          {t.name}
                        </span>
                        <span className="ind-mono text-[11px] text-[var(--ind-muted)]">
                          PID {t.pid}
                        </span>
                        <span className="ind-mono text-[11px] text-[var(--ind-muted)]">
                          Sig: <strong className="text-[var(--ind-ink-2)]">{t.signatureStatus}</strong>
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() =>
                            api.openInExplorer(t.exePath).catch((e) => onToast("error", String(e)))
                          }
                          className="ind-act-btn p-1.5 rounded-[5px] cursor-pointer"
                          title={en ? "Open file location" : "Buka lokasi file"}
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => {
                            setSubTab("scanner");
                            handleScanFile(t.exePath);
                          }}
                          className="ind-act-btn px-2.5 py-1.5 rounded-[5px] ind-mono text-[10.5px] font-semibold cursor-pointer"
                        >
                          {en ? "Check Hash / VT" : "Cek Hash / VT"}
                        </button>
                        <button
                          onClick={() => setConfirmThreat(t)}
                          className="ind-act-danger inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[5px] ind-mono text-[10.5px] font-semibold cursor-pointer"
                        >
                          <XCircle className="w-3.5 h-3.5" /> {en ? "Terminate" : "Hentikan"}
                        </button>
                      </div>
                    </div>
                    <div className="ind-mono text-[11px] text-[var(--ind-muted)] break-all">
                      {t.exePath}
                    </div>
                    <ul className="text-[12px] text-[var(--ind-ink-2)] space-y-0.5">
                      {t.reasons.map((r, idx) => (
                        <li key={idx}>&bull; {r}</li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* SUBTAB 3: CAMERA & MICROPHONE PRIVACY LOG */}
      {subTab === "privacy" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[12px] text-[var(--ind-muted)]">
              {en
                ? "Application Camera & Microphone access history from the Windows Privacy Registry"
                : "Riwayat aplikasi yang mengakses Kamera & Mikrofon dari Registry Privacy Windows"}
            </p>
            <button
              onClick={loadPrivacy}
              className="ind-act-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] ind-mono text-[11px] font-semibold cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingPrivacy ? "animate-spin" : ""}`} />
              Refresh
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {privacyLogs.map((entry, idx) => (
              <div
                key={`${entry.device}-${entry.appPath}-${idx}`}
                className={`ind-mod p-4 flex items-start justify-between gap-3 ${
                  entry.isActiveNow ? "border-l-[3px]" : ""
                }`}
                style={entry.isActiveNow ? { borderLeftColor: "var(--ind-bad)" } : undefined}
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div
                    className="w-9 h-9 rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line-strong)] flex items-center justify-center shrink-0"
                    style={{
                      color:
                        entry.device === "Camera" ? "var(--accent-hex)" : "var(--ind-warn)",
                    }}
                  >
                    {entry.device === "Camera" ? (
                      <Camera className="w-4 h-4" />
                    ) : (
                      <Mic className="w-4 h-4" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-[13px] text-[var(--ind-ink)] truncate">
                        {entry.appName}
                      </span>
                      {entry.isActiveNow && (
                        <span className="ind-led-badge">
                          <LedDot color="var(--ind-bad)" pulse />
                          {en ? "ACTIVE NOW" : "SEDANG AKTIF"}
                        </span>
                      )}
                    </div>
                    <div
                      className="text-[10.5px] ind-mono text-[var(--ind-muted)] truncate mt-0.5"
                      title={entry.appPath}
                    >
                      {entry.appPath}
                    </div>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="ind-head text-[10px] text-[var(--ind-ink-2)]">
                    {entry.device}
                  </div>
                  <div className="text-[10.5px] text-[var(--ind-muted)] ind-mono mt-0.5">
                    {entry.lastUsedAt}
                  </div>
                </div>
              </div>
            ))}
            {privacyLogs.length === 0 && (
              <div className="col-span-full text-center py-8 text-[12px] text-[var(--ind-muted)]">
                {en
                  ? "No camera or microphone access history recorded yet."
                  : "Belum ada riwayat akses kamera atau mikrofon tercatat."}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUBTAB 4: STARTUP & SCHEDULED TASKS */}
      {subTab === "startup" && (() => {
        const activeStartups = startups.filter((st) => st.enabled).length;
        const storeStartups = startups.filter((st) => st.scope === "Store App").length;
        const filteredStartups = startups.filter((st) => {
          if (startupFilter === "enabled") return st.enabled;
          if (startupFilter === "disabled") return !st.enabled;
          if (startupFilter === "store") return st.scope === "Store App";
          return true;
        });

        const activeTasks = tasks.filter((tk) => tk.state.toLowerCase() !== "disabled").length;
        const disabledTasks = tasks.length - activeTasks;
        const filteredTasks = tasks.filter((tk) => {
          const isDisabled = tk.state.toLowerCase() === "disabled";
          if (taskFilter === "active") return !isDisabled;
          if (taskFilter === "disabled") return isDisabled;
          return true;
        });

        return (
          <div className="space-y-5">
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-3">
                  <h3 className="ind-head text-[var(--ind-ink)] flex items-center gap-2">
                    <Rocket className="w-3.5 h-3.5" style={{ color: "var(--accent-hex)" }} />
                    {en
                      ? "Startup Apps (Registry, Folder & Store)"
                      : "Startup Apps (Registry, Folder & Store)"}
                  </h3>
                  <span className="ind-mono text-[10.5px] text-[var(--ind-muted)]">
                    {activeStartups} {en ? "active" : "aktif"} / {startups.length} total
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { id: "all", label: en ? `All (${startups.length})` : `Semua (${startups.length})` },
                      { id: "enabled", label: en ? `Active (${activeStartups})` : `Aktif (${activeStartups})` },
                      {
                        id: "disabled",
                        label: en
                          ? `Disabled (${startups.length - activeStartups})`
                          : `Nonaktif (${startups.length - activeStartups})`,
                      },
                      { id: "store", label: `Store App (${storeStartups})` },
                    ] as const
                  ).map((chip) => (
                    <button
                      key={chip.id}
                      onClick={() => setStartupFilter(chip.id)}
                      className={`px-2.5 py-1 rounded-[5px] ind-mono text-[10.5px] font-semibold border transition cursor-pointer ${
                        startupFilter === chip.id
                          ? "bg-[var(--ind-mod-2)] text-[var(--ind-ink)] border-[var(--accent-hex)]"
                          : "bg-transparent text-[var(--ind-muted)] border-[var(--ind-line)] hover:text-[var(--ind-ink)]"
                      }`}
                    >
                      {chip.label}
                    </button>
                  ))}
                  <button
                    onClick={loadStartupsAndTasks}
                    className="ind-act-btn inline-flex items-center gap-1.5 px-3 py-1 rounded-[6px] ind-mono text-[11px] font-semibold cursor-pointer ml-1"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingStartup ? "animate-spin" : ""}`} />
                    Refresh
                  </button>
                </div>
              </div>

              <div className="ind-mod bg-[var(--ind-rail)] px-3.5 py-2 flex items-start gap-2 text-[11.5px] text-[var(--ind-ink-2)]">
                <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[var(--ind-muted)]" />
                <span>
                  {en ? (
                    <>
                      <strong className="text-[var(--ind-ink)]">Disable</strong> uses Windows Task Manager state (
                      <code className="ind-mono text-[10.5px]">StartupApproved</code> / Store state) so apps stay disabled and do not re-add themselves. Use{" "}
                      <strong className="text-[var(--ind-ink)]">Remove</strong> only to permanently delete Registry or Folder entries.
                    </>
                  ) : (
                    <>
                      <strong className="text-[var(--ind-ink)]">Nonaktifkan</strong> memakai status resmi Windows Task Manager (
                      <code className="ind-mono text-[10.5px]">StartupApproved</code> / Store state) agar aplikasi tetap mati dan tidak otomatis muncul lagi. Gunakan ikon{" "}
                      <strong className="text-[var(--ind-ink)]">Hapus</strong> hanya jika ingin menghapus permanen entry Registry atau Folder.
                    </>
                  )}
                </span>
              </div>

              <div className="ind-mod overflow-hidden">
                <div className="overflow-auto max-h-[300px]">
                  <table className="w-full text-left border-collapse text-[12px]">
                    <thead className="sticky top-0 bg-[var(--ind-rail)] border-b border-[var(--ind-line)] ind-head z-10">
                      <tr>
                        <th className="py-2.5 px-4">{en ? "App Name" : "Nama Aplikasi"}</th>
                        <th className="py-2.5 px-3">Status</th>
                        <th className="py-2.5 px-3">Impact</th>
                        <th className="py-2.5 px-3">Scope</th>
                        <th className="py-2.5 px-3">{en ? "Command" : "Perintah"}</th>
                        <th className="py-2.5 px-4 text-right">{en ? "Action" : "Aksi"}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--ind-line)]">
                      {filteredStartups.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-8 text-center text-[12px] text-[var(--ind-muted)]">
                            {en
                              ? "No startup entries match this filter."
                              : "Tidak ada item startup yang cocok dengan filter ini."}
                          </td>
                        </tr>
                      ) : (
                        filteredStartups.map((st) => {
                          const impactColor =
                            st.impact === "High"
                              ? "var(--ind-bad)"
                              : st.impact === "Medium"
                              ? "var(--ind-warn)"
                              : "var(--ind-ok)";
                          const scopeColor =
                            st.scope === "Store App"
                              ? "var(--ind-info, #3b82f6)"
                              : st.scope === "Machine" || st.scope === "Common Folder"
                              ? "var(--ind-warn)"
                              : "var(--accent-hex)";
                          const isBusy = togglingStartupId === st.id;
                          const toggleDisabledTitle = !st.canToggle
                            ? st.scope === "Store App"
                              ? en
                                ? "Locked by Windows policy"
                                : "Dikunci oleh kebijakan Windows"
                              : en
                              ? "Run MyDevice as Administrator to change Machine startup"
                              : "Jalankan MyDevice sebagai Administrator untuk mengubah startup Machine"
                            : undefined;
                          return (
                            <tr
                              key={st.id}
                              className={`group hover:bg-[var(--ind-mod-2)] transition-colors ${
                                st.enabled ? "" : "opacity-75"
                              }`}
                            >
                              <td className="py-2.5 px-4">
                                <div className="font-semibold text-[var(--ind-ink)] max-w-[220px] truncate" title={st.name}>
                                  {st.name}
                                </div>
                                <div className="ind-mono text-[10px] text-[var(--ind-muted)] truncate max-w-[220px]" title={st.location}>
                                  {st.location}
                                </div>
                              </td>
                              <td className="py-2.5 px-3">
                                <span className="ind-led-badge">
                                  <LedDot color={st.enabled ? "var(--ind-ok)" : "var(--ind-muted)"} />
                                  {st.enabled
                                    ? en
                                      ? "ENABLED"
                                      : "AKTIF"
                                    : en
                                    ? "DISABLED"
                                    : "NONAKTIF"}
                                </span>
                              </td>
                              <td className="py-2.5 px-3">
                                <span className="ind-led-badge" title={st.impactReason}>
                                  <LedDot color={impactColor} />
                                  {st.impact.toUpperCase()}
                                </span>
                              </td>
                              <td className="py-2.5 px-3">
                                <span className="ind-led-badge">
                                  <LedDot color={scopeColor} />
                                  {st.scope.toUpperCase()}
                                </span>
                              </td>
                              <td
                                className="py-2.5 px-3 max-w-[280px] ind-mono text-[11px] text-[var(--ind-muted)] truncate"
                                title={st.command}
                              >
                                {st.command}
                              </td>
                              <td className="py-2.5 px-4 text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    onClick={() => handleToggleStartup(st)}
                                    disabled={!st.canToggle || isBusy || Boolean(togglingStartupId)}
                                    title={toggleDisabledTitle}
                                    className="ind-act-btn inline-flex items-center gap-1 px-2.5 py-1 rounded-[5px] ind-mono text-[10.5px] font-semibold disabled:opacity-35 cursor-pointer"
                                  >
                                    {isBusy ? (
                                      <Loader2 className="w-3 h-3 animate-spin" />
                                    ) : (
                                      <Power className="w-3 h-3" />
                                    )}
                                    {st.enabled
                                      ? en
                                        ? "Disable"
                                        : "Nonaktifkan"
                                      : en
                                      ? "Enable"
                                      : "Aktifkan"}
                                  </button>
                                  {st.canDelete && (
                                    <button
                                      onClick={() => setConfirmStartup(st)}
                                      disabled={Boolean(togglingStartupId)}
                                      title={en ? "Remove permanently" : "Hapus permanen"}
                                      aria-label={en ? "Remove permanently" : "Hapus permanen"}
                                      className="ind-act-danger inline-flex items-center justify-center p-1.5 rounded-[5px] disabled:opacity-35 cursor-pointer"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-3">
                  <h3 className="ind-head text-[var(--ind-ink)] flex items-center gap-2">
                    <CalendarClock className="w-3.5 h-3.5" style={{ color: "var(--ind-warn)" }} />
                    {en
                      ? "Non-Windows Scheduled Tasks"
                      : "Scheduled Tasks Non-Windows"}
                  </h3>
                  <span className="ind-mono text-[10.5px] text-[var(--ind-muted)]">
                    {activeTasks} {en ? "active" : "aktif"} / {tasks.length} total
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { id: "all", label: en ? `All (${tasks.length})` : `Semua (${tasks.length})` },
                      { id: "active", label: en ? `Active (${activeTasks})` : `Aktif (${activeTasks})` },
                      { id: "disabled", label: en ? `Disabled (${disabledTasks})` : `Nonaktif (${disabledTasks})` },
                    ] as const
                  ).map((chip) => (
                    <button
                      key={chip.id}
                      onClick={() => setTaskFilter(chip.id)}
                      className={`px-2.5 py-1 rounded-[5px] ind-mono text-[10.5px] font-semibold border transition cursor-pointer ${
                        taskFilter === chip.id
                          ? "bg-[var(--ind-mod-2)] text-[var(--ind-ink)] border-[var(--accent-hex)]"
                          : "bg-transparent text-[var(--ind-muted)] border-[var(--ind-line)] hover:text-[var(--ind-ink)]"
                      }`}
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="ind-mod overflow-hidden">
                <div className="overflow-auto max-h-[280px]">
                  <table className="w-full text-left border-collapse text-[12px]">
                    <thead className="sticky top-0 bg-[var(--ind-rail)] border-b border-[var(--ind-line)] ind-head z-10">
                      <tr>
                        <th className="py-2.5 px-4">Task Name</th>
                        <th className="py-2.5 px-3">Status</th>
                        <th className="py-2.5 px-3">{en ? "Action / Program" : "Aksi / Program"}</th>
                        <th className="py-2.5 px-3">Author</th>
                        <th className="py-2.5 px-4 text-right">{en ? "Action" : "Aksi"}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--ind-line)]">
                      {filteredTasks.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="py-8 text-center text-[12px] text-[var(--ind-muted)]">
                            {en
                              ? "No scheduled tasks match this filter."
                              : "Tidak ada scheduled task yang cocok dengan filter ini."}
                          </td>
                        </tr>
                      ) : (
                        filteredTasks.map((tk, i) => {
                          const isDisabled = tk.state.toLowerCase() === "disabled";
                          const taskKey = `${tk.taskPath}|${tk.name}`;
                          const isBusy = togglingTaskKey === taskKey;
                          return (
                            <tr
                              key={`${tk.taskPath}-${tk.name}-${i}`}
                              className={`hover:bg-[var(--ind-mod-2)] transition-colors ${
                                isDisabled ? "opacity-75" : ""
                              }`}
                            >
                              <td className="py-2.5 px-4">
                                <div className="font-semibold text-[var(--ind-ink)] max-w-[240px] truncate" title={tk.name}>
                                  {tk.name}
                                </div>
                                <div className="ind-mono text-[10px] text-[var(--ind-muted)] max-w-[240px] truncate" title={tk.taskPath}>
                                  {tk.taskPath}
                                </div>
                              </td>
                              <td className="py-2.5 px-3">
                                <span className="ind-led-badge">
                                  <LedDot color={isDisabled ? "var(--ind-muted)" : "var(--ind-ok)"} />
                                  {tk.state.toUpperCase()}
                                </span>
                              </td>
                              <td
                                className="py-2.5 px-3 max-w-[300px] ind-mono text-[11px] text-[var(--ind-ink-2)] truncate"
                                title={`${tk.execute} ${tk.arguments}`}
                              >
                                {tk.execute} {tk.arguments}
                              </td>
                              <td className="py-2.5 px-3 text-[var(--ind-muted)] truncate max-w-[140px]">
                                {tk.author || "-"}
                              </td>
                              <td className="py-2.5 px-4 text-right whitespace-nowrap">
                                <button
                                  onClick={() =>
                                    isDisabled
                                      ? handleToggleTask(tk, true)
                                      : setConfirmDisableTask(tk)
                                  }
                                  disabled={isBusy || Boolean(togglingTaskKey)}
                                  className="ind-act-btn inline-flex items-center gap-1 px-2.5 py-1 rounded-[5px] ind-mono text-[10.5px] font-semibold disabled:opacity-35 cursor-pointer"
                                >
                                  {isBusy ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <Power className="w-3 h-3" />
                                  )}
                                  {isDisabled
                                    ? en
                                      ? "Enable"
                                      : "Aktifkan"
                                    : en
                                    ? "Disable"
                                    : "Nonaktifkan"}
                                </button>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* SUBTAB 5: WI-FI, PING & OPEN PORTS */}
      {subTab === "network" && (
        <div className="space-y-4">
          {netDiag && (
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <div className="ind-mod p-3.5">
                <div className="flex items-center gap-1.5 ind-head text-[9.5px]">
                  <Wifi className="w-3 h-3" style={{ color: "var(--accent-hex)" }} /> Wi-Fi / SSID
                </div>
                <div className="text-[13px] font-bold text-[var(--ind-ink)] mt-1.5 truncate">
                  {netDiag.wifiConnected
                    ? netDiag.ssid
                    : en
                    ? "Ethernet / Wi-Fi Disconnected"
                    : "Ethernet / Tidak Terhubung Wi-Fi"}
                </div>
                <div className="ind-mono text-[10.5px] text-[var(--ind-muted)] mt-0.5">
                  {netDiag.signalPercent != null
                    ? `${en ? "Signal" : "Sinyal"} ${netDiag.signalPercent}% • ${netDiag.radioType}`
                    : netDiag.rxMbps || "-"}
                </div>
              </div>
              <div className="ind-mod p-3.5">
                <div className="ind-head text-[9.5px]">Gateway &amp; DNS</div>
                <div
                  className="text-[13px] font-bold ind-mono mt-1.5"
                  style={{ color: "var(--accent-hex)" }}
                >
                  {netDiag.gateway}
                </div>
                <div className="text-[10.5px] ind-mono text-[var(--ind-muted)] truncate mt-0.5">
                  DNS: {netDiag.dnsServers.join(", ") || "-"}
                </div>
              </div>
              <div className="ind-mod p-3.5">
                <div className="ind-head text-[9.5px]">Ping Cloudflare (1.1.1.1)</div>
                <div
                  className="text-[20px] font-bold ind-mono mt-1.5 leading-none"
                  style={{ color: "var(--ind-ok)" }}
                >
                  {netDiag.pingCloudflareMs != null ? `${netDiag.pingCloudflareMs} ms` : "Timeout"}
                </div>
              </div>
              <div className="ind-mod p-3.5">
                <div className="ind-head text-[9.5px]">Ping Google (8.8.8.8)</div>
                <div
                  className="text-[20px] font-bold ind-mono mt-1.5 leading-none"
                  style={{ color: "var(--accent-hex)" }}
                >
                  {netDiag.pingGoogleMs != null ? `${netDiag.pingGoogleMs} ms` : "Timeout"}
                </div>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-3.5 h-3.5 text-[var(--ind-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={netFilter}
                onChange={(e) => setNetFilter(e.target.value)}
                placeholder={
                  en
                    ? "Filter process name, port (443, 8080), IP, or PID..."
                    : "Filter nama proses, port (443, 8080), IP, atau PID..."
                }
                className="w-full pl-9 pr-3 py-2 rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line-strong)] ind-mono text-[12px] text-[var(--ind-ink)] placeholder:text-[var(--ind-muted)] focus:outline-none focus:border-[var(--accent-hex)]"
              />
            </div>
            <label className="flex items-center gap-2 text-[11.5px] font-medium text-[var(--ind-ink-2)] bg-[var(--ind-mod)] border border-[var(--ind-line)] px-3 py-2 rounded-[6px] cursor-pointer">
              <input
                type="checkbox"
                checked={onlyActive}
                onChange={(e) => setOnlyActive(e.target.checked)}
                style={{ accentColor: "var(--accent-hex)" }}
              />
              {en ? "ESTABLISHED & LISTENING only" : "Hanya ESTABLISHED & LISTENING"}
            </label>
            <button
              onClick={loadNetworkAll}
              className="ind-act-btn inline-flex items-center gap-1.5 px-3 py-2 rounded-[6px] ind-mono text-[11px] font-semibold cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingNet ? "animate-spin" : ""}`} />
              Refresh ({filteredConnections.length})
            </button>
          </div>

          <div className="ind-mod overflow-hidden">
            <div className="overflow-auto max-h-[420px]">
              <table className="w-full text-left border-collapse text-[12px]">
                <thead className="sticky top-0 bg-[var(--ind-rail)] border-b border-[var(--ind-line)] ind-head">
                  <tr>
                    <th className="py-2.5 px-4">{en ? "Process (PID)" : "Proses (PID)"}</th>
                    <th className="py-2.5 px-3">Proto</th>
                    <th className="py-2.5 px-3">Local</th>
                    <th className="py-2.5 px-3">Remote</th>
                    <th className="py-2.5 px-4">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--ind-line)] ind-mono text-[11px]">
                  {filteredConnections.slice(0, 220).map((c, idx) => {
                    const stColor =
                      c.state === "ESTABLISHED"
                        ? "var(--ind-ok)"
                        : c.state.includes("LISTEN")
                        ? "var(--ind-warn)"
                        : "var(--ind-muted)";
                    return (
                      <tr
                        key={`${c.pid}-${c.localPort}-${idx}`}
                        className="hover:bg-[var(--ind-mod-2)] transition-colors"
                      >
                        <td className="py-2 px-4 font-sans font-semibold text-[var(--ind-ink)]">
                          {c.processName}{" "}
                          <span className="ind-mono text-[10px] text-[var(--ind-muted)]">
                            ({c.pid})
                          </span>
                        </td>
                        <td className="py-2 px-3 text-[var(--ind-muted)]">{c.protocol}</td>
                        <td className="py-2 px-3" style={{ color: "var(--accent-hex)" }}>
                          {c.localAddress}:{c.localPort}
                        </td>
                        <td className="py-2 px-3 text-[var(--ind-ink-2)]">
                          {c.remoteAddress}:{c.remotePort}
                        </td>
                        <td className="py-2 px-4">
                          <span className="ind-led-badge">
                            <LedDot color={stColor} />
                            {c.state}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* SUBTAB 6: CRASH & CRITICAL EVENT LOGS */}
      {subTab === "events" && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[12px] text-[var(--ind-muted)]">
              {en
                ? "Latest 25 Critical & Error entries from Windows System & Application Event Logs"
                : "25 log Critical & Error terbaru dari Windows System & Application Event Log"}
            </p>
            <button
              onClick={loadEvents}
              className="ind-act-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] ind-mono text-[11px] font-semibold cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingEvents ? "animate-spin" : ""}`} />
              Refresh
            </button>
          </div>
          <div className="space-y-2.5 max-h-[540px] overflow-auto pr-1">
            {events.map((ev, i) => {
              const evColor = ev.level === "Critical" ? "var(--ind-bad)" : "var(--ind-warn)";
              return (
                <div
                  key={`${ev.time}-${ev.eventId}-${i}`}
                  className="ind-mod border-l-[3px] p-3.5 text-[12px] space-y-1.5"
                  style={{ borderLeftColor: evColor }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="ind-led-badge">
                        <LedDot color={evColor} />
                        {ev.level.toUpperCase()}
                      </span>
                      <span className="font-semibold text-[var(--ind-ink)]">{ev.provider}</span>
                      <span className="ind-mono text-[10.5px] text-[var(--ind-muted)]">
                        ID {ev.eventId} &middot; {ev.logName}
                      </span>
                    </div>
                    <span className="ind-mono text-[10.5px] text-[var(--ind-muted)]">
                      {ev.time}
                    </span>
                  </div>
                  <p className="text-[11.5px] text-[var(--ind-ink-2)] leading-relaxed">
                    {ev.message}
                  </p>
                </div>
              );
            })}
            {events.length === 0 && !loadingEvents && (
              <div className="text-center py-8 text-[12px] text-[var(--ind-muted)]">
                {en
                  ? "No Critical or Error events found."
                  : "Tidak ada event Critical/Error yang ditemukan."}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUBTAB 7: FILE HASH & VIRUSTOTAL SCANNER */}
      {subTab === "scanner" && (
        <div className="space-y-4">
          <div className="ind-mod p-4 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={filePath}
                onChange={(e) => setFilePath(e.target.value)}
                placeholder={
                  en
                    ? "Path to file to inspect (exe, dll, zip, pdf, etc.)..."
                    : "Path file yang ingin dicek (exe, dll, zip, pdf, dll)..."
                }
                className="flex-1 min-w-[240px] px-3 py-2 rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line-strong)] ind-mono text-[12px] text-[var(--ind-ink)] placeholder:text-[var(--ind-muted)] focus:outline-none focus:border-[var(--accent-hex)]"
              />
              <button
                onClick={async () => {
                  const picked = await api.pickFile(
                    en ? "Select File to Scan" : "Pilih File untuk Dipindai"
                  );
                  if (picked) handleScanFile(picked);
                }}
                className="ind-act-btn px-3.5 py-2 rounded-[6px] ind-mono text-[11px] font-semibold cursor-pointer"
              >
                {en ? "Choose File..." : "Pilih File..."}
              </button>
              <button
                onClick={() => handleScanFile()}
                disabled={scanningFile}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[6px] ind-mono text-[11px] font-semibold text-white hover:brightness-110 transition disabled:opacity-40 cursor-pointer"
                style={{ backgroundColor: "var(--accent-hex)" }}
              >
                {scanningFile ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <FileSearch className="w-3.5 h-3.5" />
                )}
                {scanningFile
                  ? en
                    ? "Inspecting..."
                    : "Memeriksa..."
                  : en
                  ? "Inspect File"
                  : "Periksa File"}
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[12px]">
              <span className="text-[var(--ind-muted)]">
                {en ? "VirusTotal API Key (Optional):" : "VirusTotal API Key (Opsional):"}
              </span>
              <input
                type="password"
                value={vtKeyInput}
                onChange={(e) => setVtKeyInput(e.target.value)}
                autoComplete="off"
                placeholder={
                  hasSavedVtKey
                    ? en
                      ? "Saved — enter a new key to replace..."
                      : "Tersimpan — isi key baru untuk mengganti..."
                    : en
                    ? "Paste free API Key from virustotal.com..."
                    : "Tempel API Key gratis dari virustotal.com..."
                }
                className="flex-1 min-w-[240px] px-3 py-1.5 rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line-strong)] ind-mono text-[11.5px] text-[var(--ind-ink)] placeholder:text-[var(--ind-muted)] focus:outline-none focus:border-[var(--accent-hex)]"
              />
              <button
                type="button"
                onClick={handleSaveVtKey}
                disabled={savingVtKey || !vtKeyInput.trim()}
                className="ind-act-btn px-3 py-1.5 rounded-[6px] ind-mono text-[11px] font-semibold disabled:opacity-40 cursor-pointer"
              >
                {en ? "Save Key" : "Simpan Key"}
              </button>
              {hasSavedVtKey && (
                <button
                  type="button"
                  onClick={handleClearVtKey}
                  disabled={savingVtKey}
                  className="ind-act-danger inline-flex items-center gap-1 px-3 py-1.5 rounded-[6px] ind-mono text-[11px] font-semibold disabled:opacity-40 cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                  {en ? "Clear Key" : "Hapus Key"}
                </button>
              )}
            </div>
            {hasSavedVtKey && (
              <div className="ind-led-badge">
                <LedDot color="var(--ind-ok)" />
                {en
                  ? "API KEY STORED IN WINDOWS CREDENTIAL MANAGER"
                  : "API KEY TERSIMPAN DI WINDOWS CREDENTIAL MANAGER"}
              </div>
            )}
          </div>

          {fileReport && (
            <div className="ind-mod p-4 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="text-[15px] font-bold text-[var(--ind-ink)]">
                    {fileReport.fileName}
                  </h3>
                  <p className="text-[11px] ind-mono text-[var(--ind-muted)] mt-0.5 break-all">
                    {fileReport.path}
                  </p>
                  <div className="flex flex-wrap items-center gap-2 mt-2 text-[12px] text-[var(--ind-ink-2)]">
                    <span>
                      {en ? "Size" : "Ukuran"}:{" "}
                      <strong className="ind-mono text-[var(--ind-ink)]">
                        {formatBytes(fileReport.sizeBytes)}
                      </strong>
                    </span>
                    <span className="ind-led-badge">
                      <LedDot
                        color={
                          fileReport.signatureStatus === "Valid"
                            ? "var(--ind-ok)"
                            : "var(--ind-warn)"
                        }
                      />
                      SIG: {fileReport.signatureStatus.toUpperCase()}
                    </span>
                  </div>
                  <p className="text-[11px] text-[var(--ind-muted)] mt-1">
                    Signer: {fileReport.signer}
                  </p>
                </div>
                <button
                  onClick={() =>
                    api
                      .openExternalUrl(fileReport.virustotalUrl)
                      .catch((e) => onToast("error", String(e)))
                  }
                  className="ind-act-btn inline-flex items-center gap-1.5 px-3 py-2 rounded-[6px] ind-mono text-[11px] font-semibold cursor-pointer"
                >
                  <ExternalLink className="w-3.5 h-3.5" />{" "}
                  {en ? "Open on VirusTotal" : "Buka di VirusTotal"}
                </button>
              </div>

              {fileReport.vtResult && (
                <div
                  className="rounded-[6px] p-3.5 bg-[var(--ind-rail)] border border-[var(--ind-line)] border-l-[3px] text-[12px] space-y-1.5"
                  style={{
                    borderLeftColor:
                      fileReport.vtResult.malicious > 0
                        ? "var(--ind-bad)"
                        : fileReport.vtResult.suspicious > 0 || !fileReport.vtResult.found
                        ? "var(--ind-warn)"
                        : "var(--ind-ok)",
                  }}
                >
                  <div className="font-bold text-[var(--ind-ink)]">
                    {fileReport.vtResult.message}
                  </div>
                  {fileReport.vtResult.found && (
                    <div className="flex flex-wrap gap-3 ind-mono text-[11px] text-[var(--ind-ink-2)]">
                      <span>
                        Malicious:{" "}
                        <strong style={{ color: "var(--ind-bad)" }}>
                          {fileReport.vtResult.malicious}
                        </strong>
                      </span>
                      <span>
                        Suspicious:{" "}
                        <strong style={{ color: "var(--ind-warn)" }}>
                          {fileReport.vtResult.suspicious}
                        </strong>
                      </span>
                      <span>
                        Harmless:{" "}
                        <strong style={{ color: "var(--ind-ok)" }}>
                          {fileReport.vtResult.harmless}
                        </strong>
                      </span>
                      <span>
                        Undetected: <strong>{fileReport.vtResult.undetected}</strong>
                      </span>
                    </div>
                  )}
                </div>
              )}

              <div className="space-y-2">
                {(
                  [
                    ["SHA-256", fileReport.sha256],
                    ["BLAKE3", fileReport.blake3],
                    ["SHA-1", fileReport.sha1],
                    ["MD5", fileReport.md5],
                  ] as const
                ).map(([label, hash]) => (
                  <div
                    key={label}
                    className="flex items-center justify-between gap-3 rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] px-3.5 py-2 text-[12px]"
                  >
                    <span className="ind-head text-[10px] w-16 shrink-0">{label}</span>
                    <span className="ind-mono text-[11px] text-[var(--ind-ink)] truncate flex-1">
                      {hash}
                    </span>
                    <button
                      onClick={() => {
                        navigator.clipboard
                          .writeText(hash)
                          .then(() =>
                            onToast(
                              "info",
                              en
                                ? `${label} copied to clipboard.`
                                : `${label} disalin ke clipboard.`
                            )
                          )
                          .catch((e) =>
                            onToast(
                              "error",
                              en ? `Failed to copy: ${String(e)}` : `Gagal menyalin: ${String(e)}`
                            )
                          );
                      }}
                      className="ind-act-btn p-1.5 rounded-[5px] cursor-pointer shrink-0"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* SUBTAB: DNS SPEED SWITCHER & HOSTS SHIELD */}
      {subTab === "dns" && (
        <div className="space-y-4">
          {/* Card 1: DNS Speed Switcher & Parallel UDP Benchmark */}
          <div className="ind-mod p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="ind-head text-[var(--ind-ink)] flex items-center gap-2">
                  <Globe className="w-4 h-4" style={{ color: "var(--accent-hex)" }} />
                  {en
                    ? "1-Click DNS Speed Switcher & Benchmark"
                    : "Pengubah DNS 1-Klik & Benchmark Kecepatan"}
                </h3>
                <p className="text-[12px] text-[var(--ind-muted)] mt-0.5">
                  {en
                    ? "Test live DNS latency in parallel and switch to faster or ad-blocking DNS with automatic DNS cache flush."
                    : "Uji ping DNS secara paralel dan pindah ke DNS lebih cepat atau pemblokir iklan dengan flush DNS otomatis."}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {dnsReport && !dnsReport.isAdmin && (
                  <span className="ind-led-badge">
                    <LedDot color="var(--ind-warn)" />
                    {en ? "ADMIN NEEDED TO APPLY" : "BUTUH ADMIN UNTUK GANTI"}
                  </span>
                )}
                <button
                  onClick={() => loadDnsAndHosts(true)}
                  disabled={loadingDns}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[6px] ind-mono text-[11px] font-semibold text-white hover:brightness-110 transition disabled:opacity-40 cursor-pointer"
                  style={{ backgroundColor: "var(--accent-hex)" }}
                >
                  {loadingDns ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Zap className="w-3.5 h-3.5" />
                  )}
                  {loadingDns
                    ? en
                      ? "Benchmarking..."
                      : "Mengukur Ping..."
                    : "Benchmark DNS"}
                </button>
              </div>
            </div>

            {dnsReport && dnsReport.adapters.length > 0 && (
              <div className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-3 flex flex-wrap items-center justify-between gap-3 text-[12px]">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="ind-head text-[10px]">
                    {en ? "Active Adapter:" : "Adapter Aktif:"}
                  </span>
                  <select
                    value={selectedAdapter}
                    onChange={(e) => setSelectedAdapter(e.target.value)}
                    className="px-2.5 py-1.5 rounded-[5px] bg-[var(--ind-mod)] border border-[var(--ind-line-strong)] text-[var(--ind-ink)] text-[12px] font-semibold focus:outline-none focus:border-[var(--accent-hex)]"
                  >
                    {dnsReport.adapters.map((a) => (
                      <option key={a.alias} value={a.alias}>
                        {a.alias} ({a.description})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="text-[11px] ind-mono text-[var(--ind-muted)]">
                  {en ? "Current DNS:" : "DNS Saat Ini:"}{" "}
                  <span className="font-semibold" style={{ color: "var(--accent-hex)" }}>
                    {dnsReport.adapters
                      .find((a) => a.alias === selectedAdapter)
                      ?.currentDns.join(", ") || "Automatic (DHCP)"}
                  </span>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              {(dnsReport?.presets ?? []).map((preset) => {
                const activeAdapterObj = dnsReport?.adapters.find(
                  (a) => a.alias === selectedAdapter
                );
                const isActive = activeAdapterObj?.activePresetId === preset.id;
                const isBusy = applyingDnsId === preset.id;
                const latColor = preset.isFastest
                  ? "var(--ind-ok)"
                  : (preset.latencyMs ?? 999) <= 40
                  ? "var(--accent-hex)"
                  : "var(--ind-warn)";
                return (
                  <div
                    key={preset.id}
                    className={`rounded-[6px] border p-3.5 flex flex-col justify-between gap-3 transition ${
                      isActive
                        ? "bg-[var(--ind-mod-2)] border-[var(--ind-line-strong)] border-l-[3px]"
                        : "bg-[var(--ind-rail)] border-[var(--ind-line)] hover:border-[var(--ind-line-strong)]"
                    }`}
                    style={isActive ? { borderLeftColor: "var(--accent-hex)" } : undefined}
                  >
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[12.5px] font-bold text-[var(--ind-ink)]">
                          {preset.name}
                        </span>
                        {preset.latencyMs != null ? (
                          <span className="ind-led-badge shrink-0">
                            <LedDot color={latColor} />
                            {preset.latencyMs} MS
                            {preset.isFastest ? (en ? " ★ FASTEST" : " ★ TERCEPAT") : ""}
                          </span>
                        ) : preset.id === "dhcp" ? (
                          <span className="ind-led-badge shrink-0">DEFAULT</span>
                        ) : null}
                      </div>
                      <p className="text-[11px] text-[var(--ind-muted)]">{preset.tagline}</p>
                      {preset.primary && (
                        <div className="text-[10.5px] ind-mono text-[var(--ind-muted)]">
                          {preset.primary} &middot; {preset.secondary}
                        </div>
                      )}
                    </div>

                    <button
                      disabled={!!applyingDnsId || !selectedAdapter || isActive}
                      onClick={() => handleApplyDnsPreset(preset.id)}
                      className={`w-full py-1.5 rounded-[5px] ind-mono text-[11px] font-semibold transition ${
                        isActive
                          ? "bg-[var(--ind-mod)] border border-[var(--ind-line-strong)] text-[var(--ind-ink)] cursor-default inline-flex items-center justify-center gap-1.5"
                          : "ind-act-btn cursor-pointer disabled:opacity-40"
                      }`}
                    >
                      {isActive && <LedDot color="var(--ind-ok)" />}
                      {isBusy
                        ? en
                          ? "Applying..."
                          : "Menerapkan..."
                        : isActive
                        ? en
                          ? "Active on Adapter"
                          : "Sedang Aktif"
                        : en
                        ? "Apply DNS"
                        : "Terapkan DNS"}
                    </button>
                  </div>
                );
              })}
            </div>
            <p className="text-[11px] text-[var(--ind-muted)] pt-1">
              {en
                ? "Note: If hotel/cafe/campus Wi-Fi login portals fail to open, switch DNS back to Automatic (DHCP)."
                : "Catatan: Jika Wi-Fi hotel/kafe/kampus gagal menampilkan halaman login, kembalikan DNS ke Otomatis (DHCP)."}
            </p>
          </div>

          {/* Card 2: Hosts File Shield */}
          <div className="ind-mod p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="ind-head text-[var(--ind-ink)] flex items-center gap-2">
                  <FileCode2 className="w-4 h-4" style={{ color: "var(--ind-ok)" }} />
                  {en
                    ? "Windows Hosts File Shield (Anti-Hijack)"
                    : "Perisai File Hosts Windows (Anti-Pembajakan)"}
                </h3>
                <p className="text-[12px] text-[var(--ind-muted)] mt-0.5">
                  {en
                    ? "Detects malicious domain redirects or malware blocking antivirus & Windows Update inside System32\\drivers\\etc\\hosts."
                    : "Mendeteksi pengalihan domain mencurigakan atau malware yang memblokir situs antivirus & Windows Update di file hosts."}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {hostsReport && (
                  <button
                    onClick={() =>
                      api
                        .openInExplorer(hostsReport.hostsPath)
                        .catch((e) => onToast("error", String(e)))
                    }
                    className="ind-act-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] ind-mono text-[11px] font-semibold cursor-pointer"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    {en ? "Open Folder" : "Buka Folder"}
                  </button>
                )}
                {hostsReport && hostsReport.suspiciousCount > 0 && (
                  <button
                    disabled={cleaningHosts}
                    onClick={() => setConfirmCleanHosts(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-[6px] ind-mono text-[11px] font-semibold text-white hover:brightness-110 transition disabled:opacity-50 cursor-pointer"
                    style={{ backgroundColor: "var(--ind-bad)" }}
                  >
                    <ShieldAlert className="w-3.5 h-3.5" />
                    {en
                      ? `Backup & Neutralize (${hostsReport.suspiciousCount})`
                      : `Backup & Bersihkan (${hostsReport.suspiciousCount})`}
                  </button>
                )}
              </div>
            </div>

            {loadingHosts && !hostsReport ? (
              <div className="ind-mono text-[11px] text-[var(--ind-muted)] flex items-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin" />
                {en ? "Inspecting Windows hosts file..." : "Memeriksa file hosts Windows..."}
              </div>
            ) : hostsReport ? (
              <div className="space-y-3">
                <div
                  className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] border-l-[3px] p-3.5 flex flex-wrap items-center justify-between gap-3 text-[12px]"
                  style={{
                    borderLeftColor:
                      hostsReport.suspiciousCount > 0 ? "var(--ind-bad)" : "var(--ind-ok)",
                  }}
                >
                  <div className="flex items-center gap-2.5">
                    {hostsReport.suspiciousCount > 0 ? (
                      <AlertTriangle
                        className="w-4 h-4 shrink-0"
                        style={{ color: "var(--ind-bad)" }}
                      />
                    ) : (
                      <CheckCircle2
                        className="w-4 h-4 shrink-0"
                        style={{ color: "var(--ind-ok)" }}
                      />
                    )}
                    <div>
                      <div className="font-bold text-[var(--ind-ink)]">
                        {hostsReport.suspiciousCount > 0
                          ? en
                            ? `Warning: ${hostsReport.suspiciousCount} Suspicious Hosts Entry(s) Detected!`
                            : `Peringatan: ${hostsReport.suspiciousCount} Entri Hosts Mencurigakan Terdeteksi!`
                          : en
                          ? "Hosts File Clean — No Hijacks Detected"
                          : "File Hosts Aman — Tidak Ada Pembajakan Terdeteksi"}
                      </div>
                      <div className="text-[11px] text-[var(--ind-muted)] mt-0.5 ind-mono">
                        {hostsReport.hostsPath} &middot; Total: {hostsReport.totalEntries} (Local:{" "}
                        {hostsReport.localCount}, Ad-Block: {hostsReport.adblockCount}, Suspicious:{" "}
                        {hostsReport.suspiciousCount})
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1">
                    {(
                      [
                        { id: "all", label: en ? "All" : "Semua" },
                        { id: "suspicious", label: en ? "Suspicious" : "Mencurigakan" },
                        { id: "adblock", label: "Ad-Block" },
                        { id: "local", label: "Local" },
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.id}
                        onClick={() => setHostsFilter(f.id)}
                        className={`px-2.5 py-1 rounded-[5px] border ind-mono text-[10.5px] font-semibold cursor-pointer transition ${
                          hostsFilter === f.id
                            ? "bg-[var(--ind-mod-2)]"
                            : "bg-[var(--ind-mod)] border-[var(--ind-line)] text-[var(--ind-muted)] hover:text-[var(--ind-ink)]"
                        }`}
                        style={
                          hostsFilter === f.id
                            ? { borderColor: "var(--accent-hex)", color: "var(--accent-hex)" }
                            : undefined
                        }
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5 max-h-[300px] overflow-auto pr-1">
                  {hostsReport.entries
                    .filter((e) => hostsFilter === "all" || e.classification === hostsFilter)
                    .map((entry) => {
                      const clsColor =
                        entry.classification === "suspicious"
                          ? "var(--ind-bad)"
                          : entry.classification === "adblock"
                          ? "var(--accent-hex)"
                          : "var(--ind-muted)";
                      return (
                        <div
                          key={`${entry.lineNumber}-${entry.ip}`}
                          className={`rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] px-3.5 py-2.5 text-[12px] flex flex-wrap items-start justify-between gap-2 ${
                            entry.classification === "suspicious" ? "border-l-[3px]" : ""
                          }`}
                          style={
                            entry.classification === "suspicious"
                              ? { borderLeftColor: "var(--ind-bad)" }
                              : undefined
                          }
                        >
                          <div className="space-y-0.5 min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2 ind-mono">
                              <span className="text-[10px] text-[var(--ind-muted)]">
                                L{entry.lineNumber}
                              </span>
                              <span
                                className="font-semibold"
                                style={{ color: "var(--accent-hex)" }}
                              >
                                {entry.ip}
                              </span>
                              <span className="text-[var(--ind-muted)]">&rarr;</span>
                              <span className="text-[var(--ind-ink)] break-all">
                                {entry.domains.join(", ")}
                              </span>
                            </div>
                            <div className="text-[11px] text-[var(--ind-muted)]">
                              {entry.reason}
                            </div>
                          </div>
                          <span className="ind-led-badge shrink-0">
                            <LedDot color={clsColor} />
                            {entry.classification.toUpperCase()}
                          </span>
                        </div>
                      );
                    })}
                  {hostsReport.entries.filter(
                    (e) => hostsFilter === "all" || e.classification === hostsFilter
                  ).length === 0 && (
                    <div className="text-[12px] text-[var(--ind-muted)] text-center py-6">
                      {en
                        ? "No hosts entries in this category."
                        : "Tidak ada entri hosts di kategori ini."}
                    </div>
                  )}
                </div>
              </div>
            ) : null}
          </div>
        </div>
      )}

      {/* Confirm Neutralize Suspicious Hosts Entries Modal */}
      {confirmCleanHosts && hostsReport && (
        <div
          onClick={() => !cleaningHosts && setConfirmCleanHosts(false)}
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md ind-mod border-[var(--ind-line-strong)] border-l-[3px] p-5 shadow-2xl space-y-3"
            style={{ borderLeftColor: "var(--ind-bad)" }}
          >
            <h3 className="text-[15px] font-bold text-[var(--ind-ink)]">
              {en ? "Neutralize Suspicious Hosts Entries?" : "Bersihkan Entri Hosts Mencurigakan?"}
            </h3>
            <p className="text-[12px] text-[var(--ind-ink-2)] leading-relaxed">
              {en
                ? `MyDevice will save a full timestamped backup first, then comment out ${hostsReport.suspiciousCount} suspicious line(s) and flush your Windows DNS cache. Standard local & ad-block lines remain untouched.`
                : `MyDevice akan menyimpan backup lengkap terlebih dahulu, lalu menonaktifkan ${hostsReport.suspiciousCount} baris mencurigakan dan melakukan flush DNS. Baris local & ad-block tetap aman.`}
            </p>
            <div className="pt-2 flex justify-end gap-2">
              <button
                disabled={cleaningHosts}
                onClick={() => setConfirmCleanHosts(false)}
                className="ind-act-btn px-3.5 py-2 rounded-[6px] ind-mono text-[11px] font-semibold disabled:opacity-50 cursor-pointer"
              >
                {en ? "Cancel" : "Batal"}
              </button>
              <button
                disabled={cleaningHosts}
                onClick={handleCleanSuspiciousHosts}
                className="px-3.5 py-2 rounded-[6px] ind-mono text-[11px] font-semibold text-white hover:brightness-110 transition disabled:opacity-50 cursor-pointer"
                style={{ backgroundColor: "var(--ind-bad)" }}
              >
                {cleaningHosts
                  ? en
                    ? "Cleaning..."
                    : "Membersihkan..."
                  : en
                  ? "Backup & Neutralize"
                  : "Backup & Bersihkan"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Delete Startup Item Modal */}
      {confirmStartup && (
        <div
          onClick={() => !deletingStartup && setConfirmStartup(null)}
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md ind-mod border-[var(--ind-line-strong)] border-l-[3px] p-5 shadow-2xl space-y-3 overflow-hidden"
            style={{ borderLeftColor: "var(--ind-bad)" }}
          >
            <h3 className="text-[15px] font-bold text-[var(--ind-ink)] break-words [overflow-wrap:anywhere]">
              {en
                ? `Remove Startup Entry (${confirmStartup.name})?`
                : `Hapus Item Startup (${confirmStartup.name})?`}
            </h3>
            <p className="text-[12px] text-[var(--ind-ink-2)] leading-relaxed break-words [overflow-wrap:anywhere]">
              {en ? (
                <>
                  Application <strong className="text-[var(--ind-ink)]">{confirmStartup.name}</strong> (
                  <strong className="ind-mono" style={{ color: "var(--accent-hex)" }}>
                    {confirmStartup.scope}
                  </strong>
                  ) will no longer launch automatically when Windows starts.
                </>
              ) : (
                <>
                  Aplikasi <strong className="text-[var(--ind-ink)]">{confirmStartup.name}</strong> (
                  <strong className="ind-mono" style={{ color: "var(--accent-hex)" }}>
                    {confirmStartup.scope}
                  </strong>
                  ) tidak akan berjalan otomatis lagi saat Windows dinyalakan.
                </>
              )}
            </p>
            <div className="ind-mono text-[11px] text-[var(--ind-muted)] bg-[var(--ind-rail)] border border-[var(--ind-line)] rounded-[6px] p-2.5 break-all">
              {confirmStartup.command}
            </div>
            <div className="pt-2 flex justify-end gap-2">
              <button
                disabled={deletingStartup}
                onClick={() => setConfirmStartup(null)}
                className="ind-act-btn px-3.5 py-2 rounded-[6px] ind-mono text-[11px] font-semibold disabled:opacity-50 cursor-pointer"
              >
                {en ? "Cancel" : "Batal"}
              </button>
              <button
                disabled={deletingStartup}
                onClick={() => handleDeleteStartup(confirmStartup)}
                className="px-3.5 py-2 rounded-[6px] ind-mono text-[11px] font-semibold text-white hover:brightness-110 transition disabled:opacity-50 cursor-pointer"
                style={{ backgroundColor: "var(--ind-bad)" }}
              >
                {deletingStartup
                  ? en
                    ? "Removing..."
                    : "Menghapus..."
                  : en
                  ? "Remove Startup"
                  : "Hapus Startup"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Disable Scheduled Task Modal */}
      {confirmDisableTask && (
        <div
          onClick={() => !togglingTaskKey && setConfirmDisableTask(null)}
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md ind-mod border-[var(--ind-line-strong)] border-l-[3px] p-5 shadow-2xl space-y-3 overflow-hidden"
            style={{ borderLeftColor: "var(--ind-warn)" }}
          >
            <h3 className="text-[15px] font-bold text-[var(--ind-ink)] break-words [overflow-wrap:anywhere]">
              {en
                ? `Disable Scheduled Task (${confirmDisableTask.name})?`
                : `Nonaktifkan Scheduled Task (${confirmDisableTask.name})?`}
            </h3>
            <p className="text-[12px] text-[var(--ind-ink-2)] leading-relaxed break-words [overflow-wrap:anywhere]">
              {en ? (
                <>
                  This task will not be deleted and can be re-enabled anytime from this list.
                  If Windows denies access, restart MyDevice as Administrator.
                </>
              ) : (
                <>
                  Task ini tidak dihapus dan dapat diaktifkan kembali kapan saja dari daftar ini.
                  Jika akses ditolak Windows, jalankan MyDevice sebagai Administrator.
                </>
              )}
            </p>
            <div className="ind-mono text-[11px] text-[var(--ind-muted)] bg-[var(--ind-rail)] border border-[var(--ind-line)] rounded-[6px] p-2.5 break-all space-y-1">
              <div>
                {confirmDisableTask.taskPath}
                {confirmDisableTask.name}
              </div>
              {(confirmDisableTask.execute || confirmDisableTask.arguments) && (
                <div className="text-[var(--ind-ink-2)]">
                  {confirmDisableTask.execute} {confirmDisableTask.arguments}
                </div>
              )}
            </div>
            <div className="pt-2 flex justify-end gap-2">
              <button
                disabled={Boolean(togglingTaskKey)}
                onClick={() => setConfirmDisableTask(null)}
                className="ind-act-btn px-3.5 py-2 rounded-[6px] ind-mono text-[11px] font-semibold disabled:opacity-50 cursor-pointer"
              >
                {en ? "Cancel" : "Batal"}
              </button>
              <button
                disabled={Boolean(togglingTaskKey)}
                onClick={() => handleToggleTask(confirmDisableTask, false)}
                className="px-3.5 py-2 rounded-[6px] ind-mono text-[11px] font-semibold text-white hover:brightness-110 transition disabled:opacity-50 cursor-pointer"
                style={{ backgroundColor: "var(--ind-warn)" }}
              >
                {togglingTaskKey
                  ? en
                    ? "Disabling..."
                    : "Menonaktifkan..."
                  : en
                  ? "Disable Task"
                  : "Nonaktifkan Task"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Kill Flagged Threat PID Modal */}
      {confirmThreat && (
        <div
          onClick={() => !killingThreat && setConfirmThreat(null)}
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md ind-mod border-[var(--ind-line-strong)] border-l-[3px] p-5 shadow-2xl space-y-3"
            style={{ borderLeftColor: "var(--ind-bad)" }}
          >
            <h3 className="text-[15px] font-bold text-[var(--ind-ink)]">
              {en
                ? `Terminate Suspicious Process (${confirmThreat.name})?`
                : `Hentikan Proses Mencurigakan (${confirmThreat.name})?`}
            </h3>
            <p className="text-[12px] text-[var(--ind-ink-2)] leading-relaxed">
              {en ? (
                <>
                  Only this specific process{" "}
                  <strong className="text-[var(--ind-ink)]">{confirmThreat.name}</strong> (PID{" "}
                  <strong className="ind-mono" style={{ color: "var(--ind-bad)" }}>
                    {confirmThreat.pid}
                  </strong>
                  ) and its child processes will be terminated — other instances with the same name
                  will not be affected.
                </>
              ) : (
                <>
                  Hanya proses spesifik{" "}
                  <strong className="text-[var(--ind-ink)]">{confirmThreat.name}</strong> (PID{" "}
                  <strong className="ind-mono" style={{ color: "var(--ind-bad)" }}>
                    {confirmThreat.pid}
                  </strong>
                  ) beserta sub-prosesnya yang akan dihentikan — instance aplikasi lain dengan nama
                  sama tidak ikut terpengaruh.
                </>
              )}
            </p>
            <div className="ind-mono text-[11px] text-[var(--ind-muted)] bg-[var(--ind-rail)] border border-[var(--ind-line)] rounded-[6px] p-2.5 break-all">
              {confirmThreat.exePath}
            </div>
            <div className="pt-2 flex justify-end gap-2">
              <button
                disabled={killingThreat}
                onClick={() => setConfirmThreat(null)}
                className="ind-act-btn px-3.5 py-2 rounded-[6px] ind-mono text-[11px] font-semibold disabled:opacity-50 cursor-pointer"
              >
                {en ? "Cancel" : "Batal"}
              </button>
              <button
                disabled={killingThreat}
                onClick={() => handleConfirmKillThreat(confirmThreat)}
                className="px-3.5 py-2 rounded-[6px] ind-mono text-[11px] font-semibold text-white hover:brightness-110 transition disabled:opacity-50 cursor-pointer"
                style={{ backgroundColor: "var(--ind-bad)" }}
              >
                {killingThreat
                  ? en
                    ? "Terminating..."
                    : "Menghentikan..."
                  : en
                  ? `Kill PID ${confirmThreat.pid}`
                  : `Hentikan PID ${confirmThreat.pid}`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Active Shield Action Modal (Block Firewall / End Process) */}
      {confirmShieldAction && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
          onClick={() => !runningShieldAction && setConfirmShieldAction(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-[8px] bg-[var(--ind-bg)] border border-[var(--ind-line-strong)] border-l-[3px] p-5 space-y-3.5 shadow-2xl"
            style={{ borderLeftColor: "var(--ind-bad)" }}
          >
            <h3 className="text-[15px] font-bold text-[var(--ind-ink)]">
              {confirmShieldAction.type === "block"
                ? en
                  ? "Block App in Windows Firewall?"
                  : "Blokir Aplikasi di Windows Firewall?"
                : en
                ? "Terminate Process?"
                : "Akhiri Proses?"}
            </h3>
            <p className="text-[12px] text-[var(--ind-ink-2)] leading-relaxed">
              {confirmShieldAction.type === "block"
                ? en
                  ? "Internet access for this executable will be blocked immediately. You can unblock it anytime in the Firewall tab."
                  : "Akses internet aplikasi ini akan diblokir langsung. Kamu bisa membuka blokir kapan saja di tab Firewall."
                : en
                ? `Stop "${confirmShieldAction.ev.processName || confirmShieldAction.ev.title}" (PID ${confirmShieldAction.ev.pid})? Any unsaved work in this app may be lost.`
                : `Hentikan "${confirmShieldAction.ev.processName || confirmShieldAction.ev.title}" (PID ${confirmShieldAction.ev.pid})? Pekerjaan yang belum disimpan di aplikasi ini dapat hilang.`}
            </p>
            <div className="ind-mono text-[11px] text-[var(--ind-muted)] bg-[var(--ind-rail)] border border-[var(--ind-line)] rounded-[6px] p-2.5 break-all">
              {confirmShieldAction.type === "block"
                ? confirmShieldAction.ev.exePath
                : confirmShieldAction.ev.detail}
            </div>
            <div className="pt-1 flex justify-end gap-2">
              <button
                type="button"
                disabled={runningShieldAction}
                onClick={() => setConfirmShieldAction(null)}
                className="ind-act-btn px-3.5 py-2 rounded-[6px] ind-mono text-[11px] font-semibold disabled:opacity-50 cursor-pointer"
              >
                {en ? "Cancel" : "Batal"}
              </button>
              <button
                type="button"
                disabled={runningShieldAction}
                onClick={async () => {
                  if (runningShieldAction) return;
                  setRunningShieldAction(true);
                  try {
                    if (confirmShieldAction.type === "block" && confirmShieldAction.ev.exePath) {
                      const msg = await api.blockAppFirewall(confirmShieldAction.ev.exePath);
                      onToast("success", msg);
                    } else if (confirmShieldAction.type === "kill" && confirmShieldAction.ev.pid) {
                      const msg = await api.killProcess(confirmShieldAction.ev.pid);
                      onToast("success", msg);
                      onDismissWatchdogEvent?.(confirmShieldAction.ev.id);
                    }
                    setConfirmShieldAction(null);
                  } catch (e) {
                    onToast("error", String(e));
                  } finally {
                    setRunningShieldAction(false);
                  }
                }}
                className="px-3.5 py-2 rounded-[6px] ind-mono text-[11px] font-bold text-white hover:brightness-110 transition disabled:opacity-50 cursor-pointer"
                style={{ backgroundColor: "var(--ind-bad)" }}
              >
                {runningShieldAction
                  ? "..."
                  : confirmShieldAction.type === "block"
                  ? en
                    ? "Block Firewall"
                    : "Blokir Firewall"
                  : en
                  ? "End Process"
                  : "Akhiri Proses"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Review & Trust Exact PowerShell Script Modal (Issue #47) */}
      {reviewScriptEvent && reviewScriptEvent.scriptTrustContext && (
        <div
          onClick={() => setReviewScriptEvent(null)}
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl ind-mod border-[var(--ind-line-strong)] border-l-[3px] p-5 shadow-2xl space-y-3 overflow-hidden"
            style={{ borderLeftColor: "var(--ind-ok)" }}
          >
            <h3 className="text-[15px] font-bold text-[var(--ind-ink)] break-words [overflow-wrap:anywhere]">
              {en
                ? "Trust This Exact PowerShell Script?"
                : "Percayai Skrip PowerShell Ini Saja?"}
            </h3>
            <p className="text-[12px] text-[var(--ind-ink-2)] leading-relaxed break-words [overflow-wrap:anywhere]">
              {en
                ? "Only this exact decoded script (matched by full SHA-256), executable, launch options, and parent app will be quieted in the activity log. Any change to the script or caller will alert normally."
                : "Hanya skrip hasil decode persis ini (dicocokkan dengan SHA-256 penuh), executable, opsi peluncuran, dan aplikasi induk ini yang diredam ke log aktivitas. Perubahan apa pun akan tetap memicu peringatan normal."}
            </p>

            <div className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-3 space-y-1.5 ind-mono text-[10.5px] text-[var(--ind-muted)]">
              <div className="break-all">
                <span className="text-[var(--ind-ink-2)] font-semibold">
                  {en ? "Parent App: " : "Aplikasi Induk: "}
                </span>
                {reviewScriptEvent.scriptTrustContext.parentName || "-"} (
                {reviewScriptEvent.scriptTrustContext.parentExePath})
              </div>
              <div className="break-all">
                <span className="text-[var(--ind-ink-2)] font-semibold">Executable: </span>
                {reviewScriptEvent.scriptTrustContext.exePath}
              </div>
              <div className="break-all">
                <span className="text-[var(--ind-ink-2)] font-semibold">
                  {en ? "Launch Options: " : "Opsi Peluncuran: "}
                </span>
                {reviewScriptEvent.scriptTrustContext.launchOptions || "-"}
              </div>
              <div className="break-all">
                <span className="text-[var(--ind-ink-2)] font-semibold">SHA-256: </span>
                {reviewScriptEvent.scriptTrustContext.scriptSha256}
              </div>
            </div>

            <div className="space-y-1">
              <div className="ind-head text-[10px] text-[var(--ind-muted)]">
                {en ? "Decoded Script Preview (Read Locally)" : "Pratinjau Skrip (Decode Lokal)"}
              </div>
              <pre className="max-h-[220px] overflow-auto rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-3 ind-mono text-[11px] text-[var(--ind-ink)] whitespace-pre-wrap break-all">
                {reviewScriptEvent.scriptTrustContext.decodedScript}
              </pre>
            </div>

            <div className="pt-1 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReviewScriptEvent(null)}
                className="ind-act-btn px-3.5 py-2 rounded-[6px] ind-mono text-[11px] font-semibold cursor-pointer"
              >
                {en ? "Cancel" : "Batal"}
              </button>
              <button
                type="button"
                onClick={() => {
                  const ctx = reviewScriptEvent.scriptTrustContext;
                  if (!ctx || !onTrustScriptRule) return;
                  const rule: TrustedScriptRule = {
                    id: `ps_${ctx.scriptSha256.slice(0, 12)}_${Date.now().toString(36)}`,
                    label: ctx.parentName || "PowerShell Script",
                    exePath: ctx.exePath,
                    parentExePath: ctx.parentExePath,
                    parentName: ctx.parentName,
                    launchOptions: ctx.launchOptions,
                    scriptSha256: ctx.scriptSha256,
                    scriptPreview: ctx.decodedScript.slice(0, 1500),
                    createdAt: new Date().toISOString(),
                  };
                  onTrustScriptRule(rule, reviewScriptEvent.id);
                  onToast(
                    "success",
                    en
                      ? `Trusted exact script (${ctx.scriptSha256.slice(0, 12)}…) from ${ctx.parentName || "parent app"}.`
                      : `Skrip persis (${ctx.scriptSha256.slice(0, 12)}…) dari ${ctx.parentName || "aplikasi induk"} dipercaya.`
                  );
                  setReviewScriptEvent(null);
                }}
                className="px-3.5 py-2 rounded-[6px] ind-mono text-[11px] font-bold text-white hover:brightness-110 transition cursor-pointer"
                style={{ backgroundColor: "var(--ind-ok)" }}
              >
                {en ? "Confirm & Trust Script" : "Konfirmasi & Percayai Skrip"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
