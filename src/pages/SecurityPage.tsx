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
} from "lucide-react";
import { api } from "../api";
import type {
  FileSecurityReport,
  FirewallRuleItem,
  LanDevice,
  NetworkConnection,
  NetworkDiagnostics,
  PrivacyAccessEntry,
  ScheduledTaskItem,
  SecurityAuditReport,
  StartupItem,
  SuspiciousProcess,
  SystemEventItem,
  WatchdogEvent,
} from "../types";
import { formatBytes } from "../utils/format";

interface SecurityPageProps {
  watchdogEvents: WatchdogEvent[];
  onClearWatchdog: () => void;
  onToast: (type: "success" | "error" | "info", text: string) => void;
}

type SecurityTab =
  | "audit"
  | "watchdog"
  | "firewall"
  | "lan"
  | "threats"
  | "privacy"
  | "startup"
  | "network"
  | "events"
  | "scanner";

export const SecurityPage: React.FC<SecurityPageProps> = ({
  watchdogEvents,
  onClearWatchdog,
  onToast,
}) => {
  const [subTab, setSubTab] = useState<SecurityTab>("audit");

  const [firewallRules, setFirewallRules] = useState<FirewallRuleItem[]>([]);
  const [loadingFirewall, setLoadingFirewall] = useState(false);
  const [blockExePath, setBlockExePath] = useState("");

  const [lanDevices, setLanDevices] = useState<LanDevice[]>([]);
  const [loadingLan, setLoadingLan] = useState(false);

  const [audit, setAudit] = useState<SecurityAuditReport | null>(null);
  const [loadingAudit, setLoadingAudit] = useState(false);

  const [threats, setThreats] = useState<SuspiciousProcess[]>([]);
  const [loadingThreats, setLoadingThreats] = useState(false);
  const [confirmThreat, setConfirmThreat] = useState<SuspiciousProcess | null>(null);
  const [killingThreat, setKillingThreat] = useState(false);
  const loadedTabsRef = useRef<Set<SecurityTab>>(new Set());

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
  const [vtApiKey, setVtApiKey] = useState(
    () => localStorage.getItem("mydevice_vt_apikey") || ""
  );
  const [scanningFile, setScanningFile] = useState(false);
  const [fileReport, setFileReport] = useState<FileSecurityReport | null>(null);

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

  const handleBlockApp = async (overridePath?: string) => {
    const p = (overridePath ?? blockExePath).trim();
    if (!p) {
      onToast("info", "Pilih file .exe aplikasi terlebih dahulu.");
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
    loadAudit();
    loadPrivacy();
  }, []);

  useEffect(() => {
    if (loadedTabsRef.current.has(subTab)) return;
    if (subTab === "threats") {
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
    } else if (subTab === "lan") {
      loadedTabsRef.current.add("lan");
      loadLan();
    }
  }, [subTab]);

  useEffect(() => {
    if (!confirmThreat) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !killingThreat) setConfirmThreat(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirmThreat, killingThreat]);

  const handleConfirmKillThreat = async (threat: SuspiciousProcess) => {
    if (killingThreat) return;
    setKillingThreat(true);
    try {
      const msg = await api.killProcess(threat.pid, true);
      onToast("success", msg);
      setConfirmThreat(null);
      window.setTimeout(() => loadThreats(), 400);
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setKillingThreat(false);
    }
  };

  const handleDeleteStartup = async (item: StartupItem) => {
    try {
      const msg = await api.deleteStartupItem(item.id);
      onToast("success", msg);
      loadStartupsAndTasks();
    } catch (e) {
      onToast("error", String(e));
    }
  };

  const handleScanFile = async (overridePath?: string) => {
    const p = (overridePath ?? filePath).trim();
    if (!p) {
      onToast("info", "Pilih file terlebih dahulu.");
      return;
    }
    setFilePath(p);
    localStorage.setItem("mydevice_vt_apikey", vtApiKey);
    setScanningFile(true);
    try {
      setFileReport(await api.scanFileSecurity(p, vtApiKey));
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setScanningFile(false);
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
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-50 tracking-tight">Security Center Pro</h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Audit Windows, Detektor Proses Asing, Privasi Kamera/Mikrofon, Scheduled Tasks, Wi-Fi & Event Log
          </p>
        </div>

        <div className="inline-flex flex-wrap rounded-xl bg-slate-900 border border-slate-800 p-1 gap-1">
          {(
            [
              { id: "audit", label: "Audit", icon: ShieldCheck },
              {
                id: "watchdog",
                label: watchdogEvents.length > 0 ? `Watchdog (${watchdogEvents.length})` : "Watchdog",
                icon: BellRing,
              },
              { id: "firewall", label: "Firewall Blocker", icon: Ban },
              { id: "lan", label: "LAN Devices", icon: Laptop },
              { id: "threats", label: "Threat Radar", icon: Radar },
              {
                id: "privacy",
                label: activePrivacyCount > 0 ? `Privasi (${activePrivacyCount} LIVE)` : "Privasi",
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
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                  active
                    ? "bg-cyan-500/20 text-cyan-300 border border-cyan-500/30"
                    : "text-slate-400 hover:text-slate-200 border border-transparent"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* SUBTAB 1: SECURITY AUDIT */}
      {subTab === "audit" && (
        <div className="space-y-4">
          <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <div
                className={`w-16 h-16 rounded-2xl flex flex-col items-center justify-center border font-bold ${
                  (audit?.score ?? 0) >= 85
                    ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-300"
                    : (audit?.score ?? 0) >= 60
                    ? "bg-amber-500/15 border-amber-500/40 text-amber-300"
                    : "bg-rose-500/15 border-rose-500/40 text-rose-300"
                }`}
              >
                <span className="text-2xl leading-none">{audit ? audit.score : "--"}</span>
                <span className="text-[10px] opacity-80">/100</span>
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-100">Skor Keamanan Perangkat</h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  {audit
                    ? `Diperiksa pukul ${audit.checkedAt} • Mode: ${
                        audit.isAdmin ? "Administrator" : "Standard User"
                      }`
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
                className="px-3.5 py-2 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/30 text-xs font-semibold text-emerald-300 cursor-pointer"
              >
                Quick Scan Defender
              </button>
              <button
                onClick={loadAudit}
                disabled={loadingAudit}
                className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingAudit ? "animate-spin" : ""}`} />
                Audit Ulang
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {audit?.checks.map((item) => {
              const badge =
                item.status === "ok"
                  ? { icon: ShieldCheck, cls: "text-emerald-400 bg-emerald-500/10 border-emerald-500/30", label: "AMAN" }
                  : item.status === "warning"
                  ? { icon: AlertTriangle, cls: "text-amber-400 bg-amber-500/10 border-amber-500/30", label: "PERHATIAN" }
                  : item.status === "critical"
                  ? { icon: ShieldAlert, cls: "text-rose-400 bg-rose-500/10 border-rose-500/30", label: "KRITIS" }
                  : { icon: HelpCircle, cls: "text-slate-400 bg-slate-800 border-slate-700", label: "INFO" };
              const Icon = badge.icon;
              return (
                <div
                  key={item.id}
                  className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-4 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-semibold text-sm text-slate-100">
                      <Icon className={`w-4.5 h-4.5 ${badge.cls.split(" ")[0]}`} />
                      {item.title}
                    </div>
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${badge.cls}`}>
                      {badge.label}
                    </span>
                  </div>
                  <div className="text-xs font-medium text-slate-200">{item.summary}</div>
                  <div className="text-[11px] text-slate-400 leading-relaxed">{item.detail}</div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* SUBTAB WATCHDOG FEED */}
      {subTab === "watchdog" && (
        <div className="space-y-4">
          <div className="rounded-xl bg-slate-900 border border-slate-800 p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="text-slate-300">
              <strong>Live Security &amp; Privacy Watchdog</strong> memantau aktivasi Kamera/Mikrofon
              baru dan penambahan item Registry Startup secara real-time di background.
            </div>
            {watchdogEvents.length > 0 && (
              <button
                onClick={onClearWatchdog}
                className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium cursor-pointer"
              >
                Bersihkan Log
              </button>
            )}
          </div>
          {watchdogEvents.length === 0 ? (
            <div className="rounded-xl bg-slate-900 border border-slate-800 p-8 text-center space-y-2">
              <ShieldCheck className="w-9 h-9 text-emerald-400 mx-auto" />
              <div className="text-sm font-semibold text-slate-100">
                Belum Ada Aktivitas Mencurigakan
              </div>
              <p className="text-xs text-slate-400">
                Watchdog aktif berjaga. Setiap kali ada aplikasi baru mengakses kamera/mikrofon atau
                menambah startup, log dan notifikasi Windows akan muncul di sini.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {watchdogEvents.map((ev) => (
                <div
                  key={ev.id}
                  className="rounded-xl bg-slate-900 border border-amber-500/35 p-3.5 flex items-start justify-between gap-3 text-xs"
                >
                  <div>
                    <div className="font-semibold text-amber-300">{ev.title}</div>
                    <div className="text-slate-300 mt-0.5">{ev.detail}</div>
                  </div>
                  <span className="font-mono text-[11px] text-slate-500 shrink-0">{ev.time}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* SUBTAB APP FIREWALL BLOCKER */}
      {subTab === "firewall" && (
        <div className="space-y-4">
          <div className="rounded-xl bg-slate-900 border border-slate-800 p-4 space-y-3">
            <div className="text-xs text-slate-300">
              Blokir akses internet (Outbound &amp; Inbound) untuk aplikasi <code>.exe</code> tertentu
              melalui Windows Defender Firewall. Memerlukan <strong>Mode Administrator</strong>.
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={blockExePath}
                onChange={(e) => setBlockExePath(e.target.value)}
                placeholder="Path lengkap file .exe yang ingin diblokir akses internetnya..."
                className="flex-1 min-w-[240px] px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100 font-mono focus:outline-none focus:border-cyan-500/60"
              />
              <button
                onClick={async () => {
                  const picked = await api.pickFile();
                  if (picked) setBlockExePath(picked);
                }}
                className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 cursor-pointer"
              >
                Pilih .exe...
              </button>
              <button
                onClick={() => handleBlockApp()}
                className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white cursor-pointer"
              >
                <Ban className="w-3.5 h-3.5" />
                Blokir Internet
              </button>
              <button
                onClick={loadFirewall}
                className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
                title="Refresh rule Firewall"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingFirewall ? "animate-spin" : ""}`} />
              </button>
            </div>
          </div>

          <div className="rounded-xl bg-slate-900 border border-slate-800 overflow-hidden">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-950 border-b border-slate-800 text-slate-400 text-[11px] uppercase">
                <tr>
                  <th className="py-2.5 px-4">Rule Name</th>
                  <th className="py-2.5 px-3">Arah</th>
                  <th className="py-2.5 px-3">Program</th>
                  <th className="py-2.5 px-4 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {firewallRules.map((r) => (
                  <tr key={r.displayName} className="hover:bg-slate-800/40">
                    <td className="py-2.5 px-4 font-semibold text-slate-100">{r.displayName}</td>
                    <td className="py-2.5 px-3">
                      <span className="px-2 py-0.5 rounded bg-rose-500/15 text-rose-300 text-[10px] font-bold">
                        {r.direction}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px] text-slate-400 max-w-[320px] truncate" title={r.program}>
                      {r.program}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <button
                        onClick={() => handleUnblockRule(r.displayName)}
                        className="px-2.5 py-1 rounded-md bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 text-[11px] font-semibold cursor-pointer"
                      >
                        Buka Blokir
                      </button>
                    </td>
                  </tr>
                ))}
                {firewallRules.length === 0 && (
                  <tr>
                    <td colSpan={4} className="py-8 text-center text-slate-500">
                      Belum ada aplikasi yang diblokir oleh MyDevice.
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
          <div className="flex items-center justify-between">
            <p className="text-xs text-slate-400">
              Daftar perangkat aktif di jaringan Wi-Fi / LAN yang sama (berdasarkan tabel ARP Windows)
            </p>
            <button
              onClick={loadLan}
              disabled={loadingLan}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs text-slate-200 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingLan ? "animate-spin" : ""}`} />
              Scan Ulang ({lanDevices.length})
            </button>
          </div>
          <div className="rounded-xl bg-slate-900 border border-slate-800 overflow-hidden">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-950 border-b border-slate-800 text-slate-400 text-[11px] uppercase">
                <tr>
                  <th className="py-2.5 px-4">IP Perangkat</th>
                  <th className="py-2.5 px-3">MAC Address</th>
                  <th className="py-2.5 px-3">Tipe</th>
                  <th className="py-2.5 px-4">Interface Lokal</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 font-mono text-[11px]">
                {lanDevices.map((d, i) => (
                  <tr key={`${d.ip}-${d.mac}-${i}`} className="hover:bg-slate-800/40">
                    <td className="py-2.5 px-4 font-bold text-cyan-300">{d.ip}</td>
                    <td className="py-2.5 px-3 text-slate-200">{d.mac}</td>
                    <td className="py-2.5 px-3 font-sans">
                      <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 text-[10px]">
                        {d.entryType}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-slate-400">{d.interfaceIp}</td>
                  </tr>
                ))}
                {lanDevices.length === 0 && (
                  <tr>
                    <td colSpan={4} className="py-8 text-center font-sans text-slate-500">
                      Tidak ada perangkat tetangga LAN terdeteksi di tabel ARP saat ini.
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
          <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-slate-300">
              Memindai proses aktif yang berjalan dari folder berisiko (<code>%TEMP%</code>,{" "}
              <code>Downloads</code>, <code>Users\Public</code>) atau proses{" "}
              <strong>unsigned</strong> dengan koneksi internet aktif.
            </div>
            <button
              onClick={loadThreats}
              disabled={loadingThreats}
              className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-xs font-semibold text-white cursor-pointer"
            >
              {loadingThreats ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Radar className="w-3.5 h-3.5" />
              )}
              {loadingThreats ? "Memeriksa Signature..." : "Scan Proses Sekarang"}
            </button>
          </div>

          {threats.length === 0 && !loadingThreats ? (
            <div className="rounded-2xl bg-emerald-950/30 border border-emerald-500/30 p-8 text-center space-y-2">
              <ShieldCheck className="w-10 h-10 text-emerald-400 mx-auto" />
              <div className="text-sm font-bold text-emerald-200">
                Tidak Ditemukan Proses Mencurigakan
              </div>
              <p className="text-xs text-emerald-300/70">
                Semua proses aktif yang diperiksa memiliki tanda tangan valid atau berada di lokasi normal.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {threats.map((t) => (
                <div
                  key={`${t.pid}-${t.exePath}`}
                  className={`rounded-2xl border p-4 space-y-2 ${
                    t.riskLevel === "high"
                      ? "bg-rose-950/30 border-rose-500/40"
                      : "bg-amber-950/25 border-amber-500/35"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-full uppercase ${
                          t.riskLevel === "high"
                            ? "bg-rose-500/20 text-rose-300"
                            : "bg-amber-500/20 text-amber-300"
                        }`}
                      >
                        {t.riskLevel} risk
                      </span>
                      <span className="font-bold text-sm text-slate-100">{t.name}</span>
                      <span className="font-mono text-xs text-slate-400">PID {t.pid}</span>
                      <span className="text-[11px] text-slate-400">
                        Sig: <strong>{t.signatureStatus}</strong>
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() =>
                          api.openInExplorer(t.exePath).catch((e) => onToast("error", String(e)))
                        }
                        className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
                        title="Buka lokasi file"
                      >
                        <FolderOpen className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => {
                          setSubTab("scanner");
                          handleScanFile(t.exePath);
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 text-xs font-semibold cursor-pointer"
                      >
                        Cek Hash / VT
                      </button>
                      <button
                        onClick={() => setConfirmThreat(t)}
                        className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold cursor-pointer"
                      >
                        <XCircle className="w-3.5 h-3.5" /> Hentikan
                      </button>
                    </div>
                  </div>
                  <div className="font-mono text-[11px] text-slate-400 break-all">{t.exePath}</div>
                  <ul className="text-xs text-slate-200 space-y-0.5">
                    {t.reasons.map((r, idx) => (
                      <li key={idx}>&bull; {r}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* SUBTAB 3: CAMERA & MICROPHONE PRIVACY LOG */}
      {subTab === "privacy" && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-xs text-slate-400">
              Riwayat aplikasi yang mengakses Kamera & Mikrofon dari Registry Privacy Windows
            </p>
            <button
              onClick={loadPrivacy}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs text-slate-200 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingPrivacy ? "animate-spin" : ""}`} />
              Refresh
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {privacyLogs.map((entry, idx) => (
              <div
                key={`${entry.device}-${entry.appPath}-${idx}`}
                className={`rounded-2xl border p-4 flex items-start justify-between gap-3 ${
                  entry.isActiveNow
                    ? "bg-rose-950/35 border-rose-500/45"
                    : "bg-slate-900/75 border-slate-800/80"
                }`}
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div
                    className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                      entry.device === "Camera"
                        ? "bg-cyan-500/15 text-cyan-300"
                        : "bg-violet-500/15 text-violet-300"
                    }`}
                  >
                    {entry.device === "Camera" ? (
                      <Camera className="w-4.5 h-4.5" />
                    ) : (
                      <Mic className="w-4.5 h-4.5" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-sm text-slate-100 truncate">
                        {entry.appName}
                      </span>
                      {entry.isActiveNow && (
                        <span className="px-2 py-0.5 rounded-full bg-rose-500 text-white text-[10px] font-bold animate-pulse">
                          SEDANG AKTIF
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] font-mono text-slate-500 truncate mt-0.5" title={entry.appPath}>
                      {entry.appPath}
                    </div>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-[11px] font-semibold text-slate-300">{entry.device}</div>
                  <div className="text-[10px] text-slate-500 font-mono">{entry.lastUsedAt}</div>
                </div>
              </div>
            ))}
            {privacyLogs.length === 0 && (
              <div className="col-span-full text-center py-8 text-xs text-slate-500">
                Belum ada riwayat akses kamera atau mikrofon tercatat.
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUBTAB 4: STARTUP & SCHEDULED TASKS */}
      {subTab === "startup" && (
        <div className="space-y-5">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-100 flex items-center gap-2">
                <Rocket className="w-4 h-4 text-cyan-400" />
                Startup Registry & Folder ({startups.length})
              </h3>
              <button
                onClick={loadStartupsAndTasks}
                className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs text-slate-200 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingStartup ? "animate-spin" : ""}`} />
                Refresh
              </button>
            </div>

            <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 overflow-hidden">
              <div className="overflow-auto max-h-[260px]">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-slate-950 border-b border-slate-800 text-slate-400 text-[11px] uppercase">
                    <tr>
                      <th className="py-2.5 px-4">Nama Aplikasi</th>
                      <th className="py-2.5 px-3">Impact</th>
                      <th className="py-2.5 px-3">Scope</th>
                      <th className="py-2.5 px-3">Perintah</th>
                      <th className="py-2.5 px-4 text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {startups.map((st) => {
                      const impactClass =
                        st.impact === "High"
                          ? "bg-rose-500/15 text-rose-400 border-rose-500/30"
                          : st.impact === "Medium"
                          ? "bg-amber-500/15 text-amber-400 border-amber-500/30"
                          : "bg-emerald-500/15 text-emerald-400 border-emerald-500/30";
                      return (
                      <tr key={st.id} className="hover:bg-slate-800/40">
                        <td className="py-2.5 px-4 font-semibold text-slate-100">{st.name}</td>
                        <td className="py-2.5 px-3">
                          <span
                            title={st.impactReason}
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${impactClass}`}
                          >
                            {st.impact}
                          </span>
                        </td>
                        <td className="py-2.5 px-3">
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-cyan-500/15 text-cyan-300">
                            {st.scope}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 max-w-[340px] font-mono text-[11px] text-slate-400 truncate" title={st.command}>
                          {st.command}
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          <button
                            onClick={() => handleDeleteStartup(st)}
                            disabled={!st.canDelete}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-500/10 hover:bg-rose-500/25 disabled:opacity-35 text-rose-400 border border-rose-500/20 text-[11px] cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" /> Hapus
                          </button>
                        </td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          <div className="space-y-3">
            <h3 className="text-sm font-bold text-slate-100 flex items-center gap-2">
              <CalendarClock className="w-4 h-4 text-amber-400" />
              Scheduled Tasks Aktif Non-Windows ({tasks.length})
            </h3>
            <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 overflow-hidden">
              <div className="overflow-auto max-h-[260px]">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-slate-950 border-b border-slate-800 text-slate-400 text-[11px] uppercase">
                    <tr>
                      <th className="py-2.5 px-4">Task Name</th>
                      <th className="py-2.5 px-3">Status</th>
                      <th className="py-2.5 px-3">Aksi / Program</th>
                      <th className="py-2.5 px-4">Author</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {tasks.map((tk, i) => (
                      <tr key={`${tk.taskPath}-${tk.name}-${i}`} className="hover:bg-slate-800/40">
                        <td className="py-2.5 px-4">
                          <div className="font-semibold text-slate-100">{tk.name}</div>
                          <div className="text-[10px] text-slate-500">{tk.taskPath}</div>
                        </td>
                        <td className="py-2.5 px-3">
                          <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[10px] font-bold">
                            {tk.state}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 max-w-[360px] font-mono text-[11px] text-slate-300 truncate" title={`${tk.execute} ${tk.arguments}`}>
                          {tk.execute} {tk.arguments}
                        </td>
                        <td className="py-2.5 px-4 text-slate-400">{tk.author || "-"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SUBTAB 5: WI-FI, PING & OPEN PORTS */}
      {subTab === "network" && (
        <div className="space-y-4">
          {netDiag && (
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <div className="rounded-xl bg-slate-900/75 border border-slate-800 p-3.5">
                <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                  <Wifi className="w-3.5 h-3.5 text-cyan-400" /> Wi-Fi / SSID
                </div>
                <div className="text-sm font-bold text-slate-100 mt-1 truncate">
                  {netDiag.wifiConnected ? netDiag.ssid : "Ethernet / Tidak Terhubung Wi-Fi"}
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">
                  {netDiag.signalPercent != null
                    ? `Sinyal ${netDiag.signalPercent}% • ${netDiag.radioType}`
                    : netDiag.rxMbps || "-"}
                </div>
              </div>
              <div className="rounded-xl bg-slate-900/75 border border-slate-800 p-3.5">
                <div className="text-[11px] text-slate-400">Gateway & DNS</div>
                <div className="text-sm font-bold font-mono text-cyan-300 mt-1">
                  {netDiag.gateway}
                </div>
                <div className="text-[11px] font-mono text-slate-400 truncate mt-0.5">
                  DNS: {netDiag.dnsServers.join(", ") || "-"}
                </div>
              </div>
              <div className="rounded-xl bg-slate-900/75 border border-slate-800 p-3.5">
                <div className="text-[11px] text-slate-400">Ping Cloudflare (1.1.1.1)</div>
                <div className="text-xl font-bold text-emerald-400 mt-1 tabular-nums">
                  {netDiag.pingCloudflareMs != null ? `${netDiag.pingCloudflareMs} ms` : "Timeout"}
                </div>
              </div>
              <div className="rounded-xl bg-slate-900/75 border border-slate-800 p-3.5">
                <div className="text-[11px] text-slate-400">Ping Google (8.8.8.8)</div>
                <div className="text-xl font-bold text-sky-400 mt-1 tabular-nums">
                  {netDiag.pingGoogleMs != null ? `${netDiag.pingGoogleMs} ms` : "Timeout"}
                </div>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={netFilter}
                onChange={(e) => setNetFilter(e.target.value)}
                placeholder="Filter nama proses, port (443, 8080), IP, atau PID..."
                className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-100 focus:outline-none focus:border-cyan-500/60"
              />
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-300 bg-slate-900 border border-slate-800 px-3 py-2 rounded-xl cursor-pointer">
              <input
                type="checkbox"
                checked={onlyActive}
                onChange={(e) => setOnlyActive(e.target.checked)}
                className="accent-cyan-500"
              />
              Hanya ESTABLISHED & LISTENING
            </label>
            <button
              onClick={loadNetworkAll}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs text-slate-200 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingNet ? "animate-spin" : ""}`} />
              Refresh ({filteredConnections.length})
            </button>
          </div>

          <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 overflow-hidden">
            <div className="overflow-auto max-h-[420px]">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 bg-slate-950 border-b border-slate-800 text-slate-400 text-[11px] uppercase">
                  <tr>
                    <th className="py-2.5 px-4">Proses (PID)</th>
                    <th className="py-2.5 px-3">Proto</th>
                    <th className="py-2.5 px-3">Local</th>
                    <th className="py-2.5 px-3">Remote</th>
                    <th className="py-2.5 px-4">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 font-mono text-[11px]">
                  {filteredConnections.slice(0, 220).map((c, idx) => (
                    <tr key={`${c.pid}-${c.localPort}-${idx}`} className="hover:bg-slate-800/40">
                      <td className="py-2 px-4 font-sans font-semibold text-slate-100">
                        {c.processName}{" "}
                        <span className="font-mono text-[10px] text-slate-500">({c.pid})</span>
                      </td>
                      <td className="py-2 px-3 text-slate-400">{c.protocol}</td>
                      <td className="py-2 px-3 text-cyan-300">
                        {c.localAddress}:{c.localPort}
                      </td>
                      <td className="py-2 px-3 text-slate-300">
                        {c.remoteAddress}:{c.remotePort}
                      </td>
                      <td className="py-2 px-4 font-sans">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            c.state === "ESTABLISHED"
                              ? "bg-emerald-500/15 text-emerald-400"
                              : c.state.includes("LISTEN")
                              ? "bg-amber-500/15 text-amber-300"
                              : "bg-slate-800 text-slate-400"
                          }`}
                        >
                          {c.state}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* SUBTAB 6: CRASH & CRITICAL EVENT LOGS */}
      {subTab === "events" && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-xs text-slate-400">
              25 log Critical & Error terbaru dari Windows System & Application Event Log
            </p>
            <button
              onClick={loadEvents}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs text-slate-200 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingEvents ? "animate-spin" : ""}`} />
              Refresh
            </button>
          </div>
          <div className="space-y-2.5 max-h-[540px] overflow-auto pr-1">
            {events.map((ev, i) => (
              <div
                key={`${ev.time}-${ev.eventId}-${i}`}
                className="rounded-xl bg-slate-900/75 border border-slate-800 p-3.5 text-xs space-y-1"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        ev.level === "Critical"
                          ? "bg-rose-500/20 text-rose-300"
                          : "bg-amber-500/15 text-amber-300"
                      }`}
                    >
                      {ev.level}
                    </span>
                    <span className="font-semibold text-slate-100">{ev.provider}</span>
                    <span className="font-mono text-[10px] text-slate-500">
                      ID {ev.eventId} &middot; {ev.logName}
                    </span>
                  </div>
                  <span className="font-mono text-[11px] text-slate-400">{ev.time}</span>
                </div>
                <p className="text-[11px] text-slate-300 leading-relaxed">{ev.message}</p>
              </div>
            ))}
            {events.length === 0 && !loadingEvents && (
              <div className="text-center py-8 text-xs text-slate-500">
                Tidak ada event Critical/Error yang ditemukan.
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUBTAB 7: FILE HASH & VIRUSTOTAL SCANNER */}
      {subTab === "scanner" && (
        <div className="space-y-4">
          <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-5 space-y-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <input
                type="text"
                value={filePath}
                onChange={(e) => setFilePath(e.target.value)}
                placeholder="Path file yang ingin dicek (exe, dll, zip, pdf, dll)..."
                className="flex-1 min-w-[240px] px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 font-mono focus:outline-none focus:border-cyan-500/60"
              />
              <button
                onClick={async () => {
                  const picked = await api.pickFile();
                  if (picked) handleScanFile(picked);
                }}
                className="px-3.5 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 cursor-pointer"
              >
                Pilih File...
              </button>
              <button
                onClick={() => handleScanFile()}
                disabled={scanningFile}
                className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-xs font-semibold text-white cursor-pointer"
              >
                {scanningFile ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <FileSearch className="w-3.5 h-3.5" />
                )}
                {scanningFile ? "Memeriksa..." : "Periksa File"}
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-slate-400">VirusTotal API Key (Opsional):</span>
              <input
                type="password"
                value={vtApiKey}
                onChange={(e) => setVtApiKey(e.target.value)}
                placeholder="Tempel API Key gratis dari virustotal.com..."
                className="flex-1 min-w-[260px] px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-200 font-mono focus:outline-none focus:border-cyan-500/60"
              />
            </div>
          </div>

          {fileReport && (
            <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="text-base font-bold text-slate-100">{fileReport.fileName}</h3>
                  <p className="text-[11px] font-mono text-slate-500 mt-0.5">{fileReport.path}</p>
                  <p className="text-xs text-slate-300 mt-1">
                    Ukuran: <strong>{formatBytes(fileReport.sizeBytes)}</strong> &middot; Signature:{" "}
                    <span
                      className={`font-semibold ${
                        fileReport.signatureStatus === "Valid"
                          ? "text-emerald-400"
                          : "text-amber-300"
                      }`}
                    >
                      {fileReport.signatureStatus}
                    </span>
                  </p>
                  <p className="text-[11px] text-slate-400 mt-0.5">Signer: {fileReport.signer}</p>
                </div>
                <button
                  onClick={() =>
                    api
                      .openExternalUrl(fileReport.virustotalUrl)
                      .catch((e) => onToast("error", String(e)))
                  }
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-cyan-300 cursor-pointer"
                >
                  <ExternalLink className="w-3.5 h-3.5" /> Buka di VirusTotal
                </button>
              </div>

              {fileReport.vtResult && (
                <div
                  className={`rounded-xl p-4 border text-xs ${
                    fileReport.vtResult.malicious > 0
                      ? "bg-rose-950/40 border-rose-500/40 text-rose-200"
                      : fileReport.vtResult.suspicious > 0 || !fileReport.vtResult.found
                      ? "bg-amber-950/40 border-amber-500/40 text-amber-200"
                      : "bg-emerald-950/35 border-emerald-500/35 text-emerald-200"
                  }`}
                >
                  <div className="font-bold">{fileReport.vtResult.message}</div>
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
                    className="flex items-center justify-between gap-3 rounded-xl bg-slate-950/70 border border-slate-800/70 px-3.5 py-2.5 text-xs"
                  >
                    <span className="font-bold text-slate-400 w-16 shrink-0">{label}</span>
                    <span className="font-mono text-[11px] text-slate-200 truncate flex-1">
                      {hash}
                    </span>
                    <button
                      onClick={() => {
                        navigator.clipboard
                          .writeText(hash)
                          .then(() => onToast("info", `${label} disalin ke clipboard.`))
                          .catch((e) => onToast("error", `Gagal menyalin: ${String(e)}`));
                      }}
                      className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer shrink-0"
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

      {/* Confirm Kill Flagged Threat PID Modal */}
      {confirmThreat && (
        <div
          onClick={() => !killingThreat && setConfirmThreat(null)}
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-slate-900 border border-slate-700 p-5 shadow-2xl space-y-3"
          >
            <h3 className="text-base font-bold text-slate-50">
              Hentikan Proses Mencurigakan ({confirmThreat.name})?
            </h3>
            <p className="text-xs text-slate-400 leading-relaxed">
              Hanya proses spesifik <strong className="text-slate-100">{confirmThreat.name}</strong>{" "}
              (PID <strong className="text-rose-300">{confirmThreat.pid}</strong>) beserta
              sub-prosesnya yang akan dihentikan — instance aplikasi lain dengan nama sama tidak
              ikut terpengaruh.
            </p>
            <div className="font-mono text-[11px] text-slate-400 bg-slate-950 border border-slate-800 rounded-lg p-2.5 break-all">
              {confirmThreat.exePath}
            </div>
            <div className="pt-2 flex justify-end gap-2">
              <button
                disabled={killingThreat}
                onClick={() => setConfirmThreat(null)}
                className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-xs font-medium text-slate-200 cursor-pointer"
              >
                Batal
              </button>
              <button
                disabled={killingThreat}
                onClick={() => handleConfirmKillThreat(confirmThreat)}
                className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-xs font-semibold text-white cursor-pointer"
              >
                {killingThreat ? "Menghentikan..." : `Hentikan PID ${confirmThreat.pid}`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
