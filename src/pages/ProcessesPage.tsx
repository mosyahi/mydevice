import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  FolderOpen,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { api } from "../api";
import { SegmentedBar } from "../components/industrial/Instruments";
import type {
  AppBandwidthEntry,
  AppLanguage,
  NetworkConnection,
  ProcessEntry,
} from "../types";
import { formatBytes, formatSpeed } from "../utils/format";

interface ProcessesPageProps {
  isVisible?: boolean;
  language?: AppLanguage;
  onToast: (type: "success" | "error" | "info", text: string) => void;
}

type SortField = "memoryBytes" | "cpuUsage" | "name" | "pid";
type ViewMode = "grouped" | "pid" | "ports" | "bandwidth";
type ProcFilter = "all" | "cpu" | "ram";

const parsePort = (p: string | number): number => {
  const n = Number(p);
  return Number.isFinite(n) ? n : 0;
};

const DEV_PORTS = new Set([
  80, 443, 1420, 3000, 3001, 3002, 3306, 4000, 4200, 5000, 5173, 5174, 5432,
  5500, 6379, 8000, 8001, 8080, 8081, 8888, 9000, 27017,
]);

const PROTECTED_PROCS = new Set([
  "system",
  "system idle",
  "system idle process",
  "registry",
  "smss.exe",
  "csrss.exe",
  "wininit.exe",
  "services.exe",
  "lsass.exe",
  "svchost.exe",
]);

interface ProcessGroup {
  key: string;
  name: string;
  exePath: string;
  totalCpu: number;
  totalMemory: number;
  totalDiskRead: number;
  totalDiskWrite: number;
  items: ProcessEntry[];
}

function isLanExposed(addr: string): boolean {
  const a = addr.trim().toLowerCase();
  return a === "0.0.0.0" || a === "::" || a === "[::]" || a === "*";
}

export const ProcessesPage: React.FC<ProcessesPageProps> = ({
  isVisible = true,
  language = "id",
  onToast,
}) => {
  const en = language === "en";
  const [processes, setProcesses] = useState<ProcessEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState<SortField>("memoryBytes");
  const [sortDesc, setSortDesc] = useState(true);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [viewMode, setViewMode] = useState<ViewMode>("grouped");
  const [procFilter, setProcFilter] = useState<ProcFilter>("all");
  const [lanPortsOnly, setLanPortsOnly] = useState(false);
  const [activeTrafficOnly, setActiveTrafficOnly] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [ports, setPorts] = useState<NetworkConnection[]>([]);
  const [loadingPorts, setLoadingPorts] = useState(false);
  const [devPortsOnly, setDevPortsOnly] = useState(false);
  const [confirmPort, setConfirmPort] = useState<NetworkConnection | null>(null);
  const [bandwidthList, setBandwidthList] = useState<AppBandwidthEntry[]>([]);
  const [loadingBw, setLoadingBw] = useState(false);
  const [blockingApp, setBlockingApp] = useState<string | null>(null);

  const [confirmPid, setConfirmPid] = useState<ProcessEntry | null>(null);
  const [confirmAppGroup, setConfirmAppGroup] = useState<ProcessGroup | null>(null);
  const [confirmBlockApp, setConfirmBlockApp] = useState<AppBandwidthEntry | null>(null);
  const [killing, setKilling] = useState(false);

  const isPopularBrowser = (name: string) =>
    /^(chrome|msedge|brave|firefox|opera|vivaldi)\.exe$/i.test(name.trim());

  const mountedRef = useRef(true);
  const procInFlightRef = useRef(false);
  const portsInFlightRef = useRef(false);
  const bwInFlightRef = useRef(false);
  const timersRef = useRef<number[]>([]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      for (const id of timersRef.current) clearTimeout(id);
      timersRef.current = [];
    };
  }, []);

  useEffect(() => {
    if (!confirmPort && !confirmAppGroup && !confirmPid && !confirmBlockApp) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !killing && !blockingApp) {
        setConfirmPort(null);
        setConfirmAppGroup(null);
        setConfirmPid(null);
        setConfirmBlockApp(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirmPort, confirmAppGroup, confirmPid, confirmBlockApp, killing, blockingApp]);

  const scheduleDelayed = (fn: () => void, ms: number) => {
    const id = window.setTimeout(() => {
      timersRef.current = timersRef.current.filter((t) => t !== id);
      if (mountedRef.current) fn();
    }, ms);
    timersRef.current.push(id);
  };

  const isProtectedProc = (name: string, pid?: number) =>
    (pid !== undefined && pid <= 4) || PROTECTED_PROCS.has(name.toLowerCase());

  const loadProcesses = async () => {
    if (procInFlightRef.current) return;
    procInFlightRef.current = true;
    try {
      const data = await api.getProcesses();
      if (mountedRef.current) setProcesses(data);
    } catch (e) {
      if (mountedRef.current) onToast("error", String(e));
    } finally {
      procInFlightRef.current = false;
      if (mountedRef.current) setLoading(false);
    }
  };

  const loadPorts = async () => {
    if (portsInFlightRef.current) return;
    portsInFlightRef.current = true;
    setLoadingPorts(true);
    try {
      const conns = await api.getNetworkConnections();
      const listening = conns.filter(
        (c) =>
          (c.state === "LISTENING" || c.state === "LISTEN/OPEN") &&
          parsePort(c.localPort) > 0
      );
      const dedup = new Map<string, NetworkConnection>();
      for (const c of listening) {
        const key = `${c.protocol}:${c.localPort}:${c.pid}`;
        if (!dedup.has(key)) dedup.set(key, c);
      }
      if (mountedRef.current) setPorts(Array.from(dedup.values()));
    } catch (e) {
      if (mountedRef.current) onToast("error", String(e));
    } finally {
      portsInFlightRef.current = false;
      if (mountedRef.current) setLoadingPorts(false);
    }
  };

  const loadBandwidth = async () => {
    if (bwInFlightRef.current) return;
    bwInFlightRef.current = true;
    setLoadingBw(true);
    try {
      const list = await api.getAppBandwidth();
      if (mountedRef.current) setBandwidthList(list);
    } catch (e) {
      if (mountedRef.current) onToast("error", String(e));
    } finally {
      bwInFlightRef.current = false;
      if (mountedRef.current) setLoadingBw(false);
    }
  };

  useEffect(() => {
    if (!isVisible) return;
    if (viewMode === "ports") {
      loadPorts();
      if (!autoRefresh) return;
      const timer = setInterval(loadPorts, 4000);
      return () => clearInterval(timer);
    }
    if (viewMode === "bandwidth") {
      loadBandwidth();
      if (!autoRefresh) return;
      const timer = setInterval(loadBandwidth, 2500);
      return () => clearInterval(timer);
    }
    loadProcesses();
    if (!autoRefresh) return;
    const timer = setInterval(loadProcesses, 3000);
    return () => clearInterval(timer);
  }, [autoRefresh, isVisible, viewMode]);

  const handleBlockFirewall = async (entry: AppBandwidthEntry) => {
    if (!entry.exePath) {
      onToast(
        "error",
        en
          ? "Executable path unavailable for this process (may require Admin)."
          : "Path file aplikasi tidak terbaca (mungkin perlu hak Administrator)."
      );
      return;
    }
    setBlockingApp(entry.name);
    try {
      const msg = await api.blockAppFirewall(entry.exePath);
      onToast("success", msg);
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setBlockingApp(null);
    }
  };

  const handleKillPort = async (conn: NetworkConnection) => {
    if (killing) return;
    setKilling(true);
    try {
      const msg = await api.killProcess(conn.pid, true);
      onToast(
        "success",
        en
          ? `Freed port :${conn.localPort} (${conn.processName})`
          : `Port :${conn.localPort} dibebaskan (${msg})`
      );
      setConfirmPort(null);
      scheduleDelayed(loadPorts, 350);
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setKilling(false);
    }
  };

  const handleKillSingle = async (proc: ProcessEntry, killTree = false) => {
    if (killing) return;
    setKilling(true);
    try {
      const msg = await api.killProcess(proc.pid, killTree);
      onToast("success", msg);
      setConfirmPid(null);
      scheduleDelayed(loadProcesses, 300);
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setKilling(false);
    }
  };

  const handleKillWholeApp = async (name: string) => {
    if (killing) return;
    setKilling(true);
    try {
      const msg = await api.killAppByName(name);
      onToast("success", msg);
      setConfirmAppGroup(null);
      setConfirmPid(null);
      scheduleDelayed(loadProcesses, 400);
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setKilling(false);
    }
  };

  const matchingSiblingCount = (name: string) =>
    processes.filter((p) => p.name.toLowerCase() === name.toLowerCase()).length;

  const filteredPorts = useMemo(() => {
    const q = search.trim().toLowerCase().replace(/^:/, "");
    const list = ports.filter((p) => {
      const pNum = parsePort(p.localPort);
      if (devPortsOnly && !DEV_PORTS.has(pNum)) return false;
      if (lanPortsOnly && !isLanExposed(p.localAddress)) return false;
      if (!q) return true;
      return (
        String(p.localPort).includes(q) ||
        p.processName.toLowerCase().includes(q) ||
        String(p.pid).includes(q) ||
        p.localAddress.toLowerCase().includes(q) ||
        p.protocol.toLowerCase().includes(q)
      );
    });
    return [...list].sort((a, b) => {
      const aPort = parsePort(a.localPort);
      const bPort = parsePort(b.localPort);
      const aDev = DEV_PORTS.has(aPort) ? 0 : 1;
      const bDev = DEV_PORTS.has(bPort) ? 0 : 1;
      if (aDev !== bDev) return aDev - bDev;
      return aPort - bPort;
    });
  }, [ports, search, devPortsOnly, lanPortsOnly]);

  const filteredBandwidth = useMemo(() => {
    const q = search.trim().toLowerCase();
    return bandwidthList.filter((b) => {
      if (activeTrafficOnly && b.bytesPerSec <= 0) return false;
      if (!q) return true;
      return (
        b.name.toLowerCase().includes(q) ||
        b.exePath.toLowerCase().includes(q) ||
        b.remoteHosts.some((h) => h.toLowerCase().includes(q))
      );
    });
  }, [bandwidthList, search, activeTrafficOnly]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = processes.filter((p) => {
      if (procFilter === "cpu" && p.cpuUsage <= 1) return false;
      if (procFilter === "ram" && p.memoryBytes < 100 * 1024 * 1024) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        String(p.pid).includes(q) ||
        p.exePath.toLowerCase().includes(q)
      );
    });

    return [...list].sort((a, b) => {
      let cmp = 0;
      if (sortBy === "name") cmp = a.name.localeCompare(b.name);
      else cmp = (a[sortBy] as number) - (b[sortBy] as number);
      return sortDesc ? -cmp : cmp;
    });
  }, [processes, search, sortBy, sortDesc, procFilter]);

  const groups = useMemo<ProcessGroup[]>(() => {
    const map = new Map<string, ProcessGroup>();
    for (const proc of processes) {
      const q = search.trim().toLowerCase();
      if (
        q &&
        !proc.name.toLowerCase().includes(q) &&
        !String(proc.pid).includes(q) &&
        !proc.exePath.toLowerCase().includes(q)
      ) {
        continue;
      }
      const key = proc.name.toLowerCase();
      const existing = map.get(key);
      if (existing) {
        existing.totalCpu += proc.cpuUsage;
        existing.totalMemory += proc.memoryBytes;
        existing.totalDiskRead += proc.diskReadBytes;
        existing.totalDiskWrite += proc.diskWrittenBytes;
        if (!existing.exePath && proc.exePath) existing.exePath = proc.exePath;
        existing.items.push(proc);
      } else {
        map.set(key, {
          key,
          name: proc.name,
          exePath: proc.exePath,
          totalCpu: proc.cpuUsage,
          totalMemory: proc.memoryBytes,
          totalDiskRead: proc.diskReadBytes,
          totalDiskWrite: proc.diskWrittenBytes,
          items: [proc],
        });
      }
    }
    const arr = Array.from(map.values()).filter((g) => {
      if (procFilter === "cpu" && g.totalCpu <= 1) return false;
      if (procFilter === "ram" && g.totalMemory < 100 * 1024 * 1024) return false;
      return true;
    });
    arr.sort((a, b) => {
      let cmp = 0;
      if (sortBy === "name") cmp = a.name.localeCompare(b.name);
      else if (sortBy === "cpuUsage") cmp = a.totalCpu - b.totalCpu;
      else if (sortBy === "pid") cmp = a.items.length - b.items.length;
      else cmp = a.totalMemory - b.totalMemory;
      return sortDesc ? -cmp : cmp;
    });
    return arr;
  }, [processes, search, sortBy, sortDesc, procFilter]);

  const toggleSort = (field: SortField) => {
    if (sortBy === field) {
      setSortDesc(!sortDesc);
    } else {
      setSortBy(field);
      setSortDesc(field !== "name");
    }
  };

  // Live KPI metrics
  const procStats = useMemo(() => {
    let cpu = 0;
    let mem = 0;
    let rw = 0;
    for (const p of processes) {
      cpu += p.cpuUsage;
      mem += p.memoryBytes;
      rw += p.diskReadBytes + p.diskWrittenBytes;
    }
    return { cpu: Math.min(100, cpu), mem, rw };
  }, [processes]);

  const maxGroupMem = useMemo(
    () => Math.max(...groups.map((g) => g.totalMemory), 1),
    [groups]
  );
  const maxPidMem = useMemo(
    () => Math.max(...filtered.map((p) => p.memoryBytes), 1),
    [filtered]
  );

  const portStats = useMemo(() => {
    let dev = 0;
    let lan = 0;
    for (const c of ports) {
      if (DEV_PORTS.has(parsePort(c.localPort))) dev++;
      if (isLanExposed(c.localAddress)) lan++;
    }
    return { total: ports.length, dev, lan, loopback: Math.max(0, ports.length - lan) };
  }, [ports]);

  const bwStats = useMemo(() => {
    let rate = 0;
    let session = 0;
    let sockets = 0;
    let maxVal = 1;
    let top: AppBandwidthEntry | null = null;
    for (const b of bandwidthList) {
      rate += b.bytesPerSec;
      session += b.totalBytes;
      sockets += b.activeConnections;
      if (b.totalBytes > maxVal) maxVal = b.totalBytes;
      if (!top || b.bytesPerSec > top.bytesPerSec || (b.bytesPerSec === top.bytesPerSec && b.totalBytes > top.totalBytes)) {
        top = b;
      }
    }
    return { rate, session, sockets, maxVal, top };
  }, [bandwidthList]);

  const groupedMode = viewMode === "grouped";
  const topRamGroupName = useMemo(() => {
    if (processes.length === 0) return "—";
    const m = new Map<string, number>();
    for (const p of processes) {
      m.set(p.name, (m.get(p.name) || 0) + p.memoryBytes);
    }
    let best = "—";
    let bestVal = -1;
    m.forEach((v, k) => {
      if (v > bestVal) {
        bestVal = v;
        best = k;
      }
    });
    return best;
  }, [processes]);

  const shownCount =
    viewMode === "grouped"
      ? groups.length
      : viewMode === "pid"
      ? Math.min(filtered.length, 220)
      : viewMode === "ports"
      ? filteredPorts.length
      : filteredBandwidth.length;

  const autoLabel =
    viewMode === "ports"
      ? "AUTO (4S)"
      : viewMode === "bandwidth"
      ? "AUTO (2.5S)"
      : "AUTO (3S)";

  const headerPill =
    viewMode === "ports"
      ? `${filteredPorts.length} LISTENING · ${portStats.dev} DEV`
      : viewMode === "bandwidth"
      ? `${filteredBandwidth.length} ${en ? "APPS" : "APP"} · ${formatSpeed(bwStats.rate)}`
      : `${groups.length} ${en ? "GROUPS" : "GRUP"} · ${processes.length} PID`;

  const sortArrow = (field: SortField) => {
    if (sortBy !== field) return null;
    return (
      <span style={{ color: "var(--accent-hex)" }} className="ml-1">
        {sortDesc ? "▼" : "▲"}
      </span>
    );
  };

  const handleRefresh = () => {
    if (viewMode === "ports") loadPorts();
    else if (viewMode === "bandwidth") loadBandwidth();
    else loadProcesses();
  };

  const tabs: { id: ViewMode; label: string; count: number }[] = [
    { id: "grouped", label: en ? "GROUPED APPS" : "GRUP APLIKASI", count: groups.length },
    { id: "pid", label: en ? "ALL PIDS" : "SEMUA PID", count: processes.length },
    { id: "ports", label: en ? "PORTS (DEV)" : "PORT (DEV)", count: ports.length },
    { id: "bandwidth", label: "BANDWIDTH", count: bandwidthList.length },
  ];

  const isRefreshing =
    (viewMode === "ports" && loadingPorts) ||
    (viewMode === "bandwidth" && loadingBw) ||
    ((viewMode === "grouped" || viewMode === "pid") && loading);

  return (
    <div className="flex flex-col gap-3.5 h-full min-h-0">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--ind-line)] shrink-0">
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          <h1 className="text-[20px] font-bold ind-mono tracking-[0.04em] text-[var(--ind-ink)] whitespace-nowrap">
            MYDEVICE<span style={{ color: "var(--accent-hex)" }} className="mx-1.5">/</span>
            {en ? "PROCESSES" : "PROCESSES"}
          </h1>
          <span className="px-2.5 py-1 rounded-[4px] border border-[var(--ind-line)] bg-[var(--ind-mod)] ind-mono text-[10.5px] font-semibold tracking-[0.04em] text-[var(--ind-muted)] whitespace-nowrap">
            {headerPill}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setAutoRefresh((v) => !v)}
            className="inline-flex items-center gap-2 px-3 py-[6px] rounded-[5px] border border-[var(--ind-line-strong)] bg-[var(--ind-mod)] hover:bg-[var(--ind-mod-2)] ind-mono text-[10.5px] font-bold tracking-[0.06em] text-[var(--ind-ink)] transition cursor-pointer"
          >
            <span
              className="w-[7px] h-[7px] rounded-[1.5px] shrink-0"
              style={{
                backgroundColor: autoRefresh ? "var(--ind-ok)" : "var(--ind-muted)",
              }}
            />
            {autoLabel}
          </button>
          <button
            type="button"
            onClick={handleRefresh}
            className="inline-flex items-center gap-1.5 px-4 py-[6px] rounded-[5px] border ind-mono text-[10.5px] font-bold tracking-[0.08em] text-white transition cursor-pointer hover:opacity-90"
            style={{
              backgroundColor: "var(--accent-hex)",
              borderColor: "var(--accent-hex)",
            }}
          >
            <RefreshCw className={`w-3 h-3 ${isRefreshing ? "animate-spin" : ""}`} />
            REFRESH
          </button>
        </div>
      </div>

      {/* Subtabs + Quick Filter Chips */}
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--ind-line)] shrink-0">
        <div className="flex items-center gap-5 overflow-x-auto">
          {tabs.map((tab) => {
            const active = viewMode === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setViewMode(tab.id)}
                className={`relative pb-2.5 px-0.5 inline-flex items-center gap-2 ind-mono text-[11px] font-bold tracking-[0.08em] whitespace-nowrap transition cursor-pointer ${
                  active
                    ? "text-[var(--ind-ink)]"
                    : "text-[var(--ind-muted)] hover:text-[var(--ind-ink-2)]"
                }`}
              >
                {tab.label}
                <span className="px-1.5 py-[1px] rounded-[3px] border border-[var(--ind-line)] bg-[var(--ind-mod)] text-[9.5px] text-[var(--ind-ink-2)]">
                  {tab.count}
                </span>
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

        <div className="flex items-center gap-1.5 pb-2">
          {(viewMode === "grouped" || viewMode === "pid") &&
            (
              [
                ["all", en ? "ALL" : "SEMUA"],
                ["cpu", "CPU > 1%"],
                ["ram", "RAM > 100MB"],
              ] as [ProcFilter, string][]
            ).map(([id, lbl]) => {
              const active = procFilter === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setProcFilter(id)}
                  className="px-2.5 py-1 rounded-[4px] border ind-mono text-[10px] font-bold tracking-[0.06em] transition cursor-pointer"
                  style={
                    active
                      ? {
                          borderColor: "var(--accent-hex)",
                          backgroundColor: "var(--accent-soft)",
                          color: "var(--accent-hex)",
                        }
                      : {
                          borderColor: "var(--ind-line)",
                          backgroundColor: "var(--ind-rail)",
                          color: "var(--ind-muted)",
                        }
                  }
                >
                  {lbl}
                </button>
              );
            })}

          {viewMode === "ports" && (
            <>
              <button
                type="button"
                onClick={() => setDevPortsOnly((v) => !v)}
                className="px-2.5 py-1 rounded-[4px] border ind-mono text-[10px] font-bold tracking-[0.06em] transition cursor-pointer"
                style={
                  devPortsOnly
                    ? {
                        borderColor: "var(--accent-hex)",
                        backgroundColor: "var(--accent-soft)",
                        color: "var(--accent-hex)",
                      }
                    : {
                        borderColor: "var(--ind-line)",
                        backgroundColor: "var(--ind-rail)",
                        color: "var(--ind-muted)",
                      }
                }
              >
                {en ? "DEV ONLY" : "PORT DEV"}
              </button>
              <button
                type="button"
                onClick={() => setLanPortsOnly((v) => !v)}
                className="px-2.5 py-1 rounded-[4px] border ind-mono text-[10px] font-bold tracking-[0.06em] transition cursor-pointer"
                style={
                  lanPortsOnly
                    ? {
                        borderColor: "var(--accent-hex)",
                        backgroundColor: "var(--accent-soft)",
                        color: "var(--accent-hex)",
                      }
                    : {
                        borderColor: "var(--ind-line)",
                        backgroundColor: "var(--ind-rail)",
                        color: "var(--ind-muted)",
                      }
                }
              >
                LAN 0.0.0.0
              </button>
            </>
          )}

          {viewMode === "bandwidth" && (
            <button
              type="button"
              onClick={() => setActiveTrafficOnly((v) => !v)}
              className="px-2.5 py-1 rounded-[4px] border ind-mono text-[10px] font-bold tracking-[0.06em] transition cursor-pointer"
              style={
                activeTrafficOnly
                  ? {
                      borderColor: "var(--accent-hex)",
                      backgroundColor: "var(--accent-soft)",
                      color: "var(--accent-hex)",
                    }
                  : {
                      borderColor: "var(--ind-line)",
                      backgroundColor: "var(--ind-rail)",
                      color: "var(--ind-muted)",
                    }
              }
            >
              {en ? "ACTIVE > 0" : "AKTIF > 0"}
            </button>
          )}
        </div>
      </div>

      {/* Contextual 4-KPI Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3 shrink-0">
        {viewMode === "ports" ? (
          <>
            <div className="ind-mod px-4 py-3">
              <div className="ind-head">{en ? "LISTENING PORTS" : "PORT LISTENING"}</div>
              <div className="ind-mono text-[22px] font-bold text-[var(--ind-ink)] mt-1">
                {portStats.total}
              </div>
              <div className="ind-mono text-[10px] text-[var(--ind-muted)]">TCP / UDP SOCKETS</div>
            </div>
            <div className="ind-mod px-4 py-3">
              <div className="ind-head">{en ? "DEV PORTS" : "PORT DEV"}</div>
              <div
                className="ind-mono text-[22px] font-bold mt-1"
                style={{ color: "var(--accent-hex)" }}
              >
                {portStats.dev}
              </div>
              <div className="ind-mono text-[10px] text-[var(--ind-muted)]">3000 · 5173 · 8080</div>
            </div>
            <div className="ind-mod px-4 py-3">
              <div className="ind-head">{en ? "LAN EXPOSED" : "TERBUKA KE LAN"}</div>
              <div
                className="ind-mono text-[22px] font-bold mt-1"
                style={{
                  color: portStats.lan > 0 ? "var(--ind-warn)" : "var(--ind-ok)",
                }}
              >
                {portStats.lan}
              </div>
              <div className="ind-mono text-[10px] text-[var(--ind-muted)]">0.0.0.0 / [::]</div>
            </div>
            <div className="ind-mod px-4 py-3">
              <div className="ind-head">{en ? "LOOPBACK LOCAL" : "LOOPBACK LOKAL"}</div>
              <div
                className="ind-mono text-[22px] font-bold mt-1"
                style={{ color: "var(--ind-ok)" }}
              >
                {portStats.loopback}
              </div>
              <div className="ind-mono text-[10px] text-[var(--ind-muted)]">127.0.0.1 / ::1</div>
            </div>
          </>
        ) : viewMode === "bandwidth" ? (
          <>
            <div className="ind-mod px-4 py-3">
              <div className="ind-head">{en ? "LIVE RATE" : "TRAFIK LIVE"}</div>
              <div
                className="ind-mono text-[22px] font-bold mt-1 truncate"
                style={{ color: "var(--ind-ok)" }}
              >
                {formatSpeed(bwStats.rate)}
              </div>
              <div className="ind-mono text-[10px] text-[var(--ind-muted)]">
                {bandwidthList.length} {en ? "ACTIVE APPS" : "APP AKTIF"}
              </div>
            </div>
            <div className="ind-mod px-4 py-3">
              <div className="ind-head">{en ? "SESSION TOTAL" : "TOTAL SESI"}</div>
              <div className="ind-mono text-[22px] font-bold text-[var(--ind-ink)] mt-1">
                {formatBytes(bwStats.session, 1)}
              </div>
              <div className="ind-mono text-[10px] text-[var(--ind-muted)]">
                {en ? "CUMULATIVE FLOW" : "AKUMULASI SESI"}
              </div>
            </div>
            <div className="ind-mod px-4 py-3">
              <div className="ind-head">{en ? "ACTIVE SOCKETS" : "KONEKSI AKTIF"}</div>
              <div className="ind-mono text-[22px] font-bold text-[var(--ind-ink)] mt-1">
                {bwStats.sockets}
              </div>
              <div className="ind-mono text-[10px] text-[var(--ind-muted)]">TCP / UDP</div>
            </div>
            <div className="ind-mod px-4 py-3">
              <div className="ind-head">{en ? "TOP CONSUMER" : "TERBESAR"}</div>
              <div className="ind-mono text-[18px] font-bold text-[var(--ind-ink)] mt-1.5 truncate">
                {bwStats.top?.name || "—"}
              </div>
              <div className="ind-mono text-[10px] text-[var(--ind-muted)]">
                {bwStats.top ? formatSpeed(bwStats.top.bytesPerSec) : "—"}
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="ind-mod px-4 py-3">
              <div className="ind-head">{en ? "APP GROUPS" : "GRUP APLIKASI"}</div>
              <div className="ind-mono text-[22px] font-bold text-[var(--ind-ink)] mt-1">
                {groups.length}
              </div>
              <div className="ind-mono text-[10px] text-[var(--ind-muted)]">
                {processes.length} TOTAL PID
              </div>
            </div>
            <div className="ind-mod px-4 py-3 flex flex-col justify-between gap-1.5">
              <div className="flex items-center justify-between">
                <span className="ind-head">{en ? "CPU LOAD SUM" : "BEBAN CPU"}</span>
                <span
                  className="ind-mono text-[14px] font-bold"
                  style={{ color: procStats.cpu >= 60 ? "var(--accent-hex)" : "var(--ind-ink)" }}
                >
                  {procStats.cpu.toFixed(1)}%
                </span>
              </div>
              <SegmentedBar percent={procStats.cpu} segments={12} height={10} capAccent />
            </div>
            <div className="ind-mod px-4 py-3">
              <div className="ind-head">{en ? "MEMORY FOOTPRINT" : "TOTAL MEMORI"}</div>
              <div className="ind-mono text-[22px] font-bold text-[var(--ind-ink)] mt-1">
                {formatBytes(procStats.mem, 1)}
              </div>
              <div className="ind-mono text-[10px] text-[var(--ind-muted)] truncate">
                TOP: {topRamGroupName}
              </div>
            </div>
            <div className="ind-mod px-4 py-3">
              <div className="ind-head">{en ? "DISK R/W TOTAL" : "TOTAL DISK R/W"}</div>
              <div className="ind-mono text-[22px] font-bold text-[var(--ind-ink)] mt-1">
                {formatBytes(procStats.rw, 1)}
              </div>
              <div className="ind-mono text-[10px] text-[var(--ind-muted)] uppercase">
                SORT: {sortBy === "memoryBytes" ? "RAM" : sortBy === "cpuUsage" ? "CPU" : sortBy}
              </div>
            </div>
          </>
        )}
      </section>

      {/* Search Bar */}
      <div className="relative shrink-0">
        <Search className="w-3.5 h-3.5 text-[var(--ind-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={
            viewMode === "ports"
              ? en
                ? "Filter port (e.g. 3000, 5173, 8080), process (node, python), bind address, or PID..."
                : "Filter nomor port (mis. 3000, 5173, 8080), proses (node, python), alamat, atau PID..."
              : viewMode === "bandwidth"
              ? en
                ? "Filter app name, executable path, or remote host..."
                : "Filter nama aplikasi, path file, atau alamat tujuan..."
              : en
              ? "Filter app name (e.g. brave, chrome, code), PID, or executable path..."
              : "Filter nama aplikasi (mis. brave, chrome, code), PID, atau path executable..."
          }
          className="w-full h-9 pl-10 pr-24 rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] ind-mono text-[12px] text-[var(--ind-ink)] placeholder:text-[var(--ind-muted)] focus:outline-none focus:border-[var(--accent-hex)]"
        />
        <div className="absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center gap-1.5">
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              aria-label={en ? "Clear search" : "Hapus pencarian"}
              className="p-0.5 rounded-[3px] hover:bg-[var(--ind-mod-2)] text-[var(--ind-muted)] hover:text-[var(--ind-ink)] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <span className="px-1.5 py-[2px] rounded-[3px] border border-[var(--ind-line)] bg-[var(--ind-mod)] ind-mono text-[9.5px] font-bold text-[var(--ind-muted)]">
            {shownCount} {en ? "MATCH" : "COCOK"}
          </span>
        </div>
      </div>

      {/* Main Data Table */}
      <div className="ind-mod flex-1 min-h-0 flex flex-col overflow-hidden">
        <div className="overflow-auto flex-1">
          {viewMode === "bandwidth" ? (
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 z-10 bg-[var(--ind-rail)] border-b border-[var(--ind-line)] ind-mono text-[10px] font-bold tracking-[0.09em] text-[var(--ind-muted)] uppercase">
                <tr>
                  <th className="py-2.5 px-4">{en ? "APPLICATION & PATH" : "APLIKASI & PATH"}</th>
                  <th className="py-2.5 px-3 text-center">{en ? "SOCKETS" : "KONEKSI"}</th>
                  <th className="py-2.5 px-3 text-right">{en ? "LIVE RATE" : "TRAFIK LIVE"}</th>
                  <th className="py-2.5 px-3 text-right">{en ? "SESSION" : "TOTAL SESI"}</th>
                  <th className="py-2.5 px-3 w-[130px]">{en ? "SHARE" : "PORSI"}</th>
                  <th className="py-2.5 px-3">{en ? "REMOTE HOSTS" : "TUJUAN"}</th>
                  <th className="py-2.5 px-4 text-right">{en ? "FIREWALL" : "AKSI"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--ind-line)]">
                {loadingBw && bandwidthList.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-12 text-center ind-mono text-[11px] text-[var(--ind-muted)]">
                      {en ? "MEASURING PER-APP NETWORK ACTIVITY..." : "MENGUKUR AKTIVITAS JARINGAN PER APLIKASI..."}
                    </td>
                  </tr>
                ) : filteredBandwidth.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-12 text-center ind-mono text-[11px] text-[var(--ind-muted)]">
                      {en ? "NO ACTIVE NETWORK APPLICATIONS FOUND" : "TIDAK ADA APLIKASI JARINGAN AKTIF"}
                    </td>
                  </tr>
                ) : (
                  filteredBandwidth.map((entry, idx) => {
                    const isProtected = PROTECTED_PROCS.has(entry.name.toLowerCase());
                    const sharePct = Math.min(100, (entry.totalBytes / bwStats.maxVal) * 100);
                    return (
                      <tr
                        key={entry.name}
                        className="group hover:bg-[var(--ind-mod-2)]/55 transition-colors"
                      >
                        <td className="py-2.5 px-4 max-w-[270px]">
                          <div className="font-semibold text-[var(--ind-ink)] truncate">
                            {entry.name}
                          </div>
                          <div
                            className="text-[10.5px] ind-mono text-[var(--ind-muted)] truncate"
                            title={entry.exePath}
                          >
                            {entry.exePath || `${entry.pids.length} PID`}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-center ind-mono text-[11px] text-[var(--ind-ink-2)]">
                          {entry.activeConnections}
                        </td>
                        <td
                          className="py-2.5 px-3 text-right ind-mono font-bold"
                          style={{
                            color:
                              entry.bytesPerSec > 102400
                                ? "var(--accent-hex)"
                                : entry.bytesPerSec > 0
                                ? "var(--ind-ok)"
                                : "var(--ind-muted)",
                          }}
                        >
                          {formatSpeed(entry.bytesPerSec)}
                        </td>
                        <td className="py-2.5 px-3 text-right ind-mono text-[var(--ind-ink)]">
                          {formatBytes(entry.totalBytes)}
                        </td>
                        <td className="py-2.5 px-3">
                          <SegmentedBar
                            percent={sharePct}
                            segments={12}
                            height={7}
                            capAccent={idx === 0}
                            hot={idx === 0}
                          />
                        </td>
                        <td
                          className="py-2.5 px-3 ind-mono text-[10.5px] text-[var(--ind-muted)] truncate max-w-[210px]"
                          title={entry.remoteHosts.join(", ")}
                        >
                          {entry.remoteHosts.length > 0
                            ? entry.remoteHosts.join(", ")
                            : "Local / UDP"}
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          {isProtected || !entry.exePath ? (
                            <span className="inline-block px-2 py-1 rounded-[4px] border border-[var(--ind-line)] bg-[var(--ind-rail)] ind-mono text-[9.5px] font-bold tracking-[0.06em] text-[var(--ind-muted)]">
                              LOCKED
                            </span>
                          ) : (
                            <button
                              type="button"
                              disabled={blockingApp === entry.name}
                              onClick={() => {
                                if (!entry.exePath) {
                                  onToast(
                                    "error",
                                    en
                                      ? "Executable path unavailable for this process (may require Admin)."
                                      : "Path file aplikasi tidak terbaca (mungkin perlu hak Administrator)."
                                  );
                                  return;
                                }
                                setConfirmBlockApp(entry);
                              }}
                              title={
                                en
                                  ? "Block outbound internet via Windows Firewall (requires Admin)"
                                  : "Blokir akses internet aplikasi di Windows Firewall (butuh Admin)"
                              }
                              className="ind-act-danger px-2.5 py-1 rounded-[4px] ind-mono text-[10px] font-bold tracking-[0.06em] cursor-pointer disabled:opacity-50"
                            >
                              {blockingApp === entry.name ? "..." : "BLOCK FW"}
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          ) : viewMode === "ports" ? (
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 z-10 bg-[var(--ind-rail)] border-b border-[var(--ind-line)] ind-mono text-[10px] font-bold tracking-[0.09em] text-[var(--ind-muted)] uppercase">
                <tr>
                  <th className="py-2.5 px-4">PORT</th>
                  <th className="py-2.5 px-3">{en ? "PROTO" : "PROTO"}</th>
                  <th className="py-2.5 px-3">{en ? "PROCESS" : "PROSES"}</th>
                  <th className="py-2.5 px-3">PID</th>
                  <th className="py-2.5 px-3">{en ? "BIND ADDRESS" : "ALAMAT LOKAL"}</th>
                  <th className="py-2.5 px-3">EXPOSURE</th>
                  <th className="py-2.5 px-4 text-right">{en ? "ACTION" : "AKSI"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--ind-line)]">
                {loadingPorts && ports.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-12 text-center ind-mono text-[11px] text-[var(--ind-muted)]">
                      {en ? "SCANNING ACTIVE PORTS..." : "MEMINDAI PORT AKTIF..."}
                    </td>
                  </tr>
                ) : filteredPorts.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-12 text-center ind-mono text-[11px] text-[var(--ind-muted)]">
                      {en ? "NO MATCHING LISTENING PORTS FOUND" : "TIDAK ADA PORT AKTIF YANG COCOK"}
                    </td>
                  </tr>
                ) : (
                  filteredPorts.map((conn) => {
                    const isDev = DEV_PORTS.has(parsePort(conn.localPort));
                    const exposed = isLanExposed(conn.localAddress);
                    const isProtected =
                      conn.pid <= 4 || PROTECTED_PROCS.has(conn.processName.toLowerCase());
                    return (
                      <tr
                        key={`${conn.protocol}-${conn.localPort}-${conn.pid}`}
                        className="group hover:bg-[var(--ind-mod-2)]/55 transition-colors"
                      >
                        <td className="py-2.5 px-4 ind-mono">
                          <span
                            className="font-bold text-[13px]"
                            style={{ color: isDev ? "var(--accent-hex)" : "var(--ind-ink)" }}
                          >
                            :{conn.localPort}
                          </span>
                          {isDev && (
                            <span
                              className="ml-2 px-1.5 py-[1px] rounded-[3px] border text-[9px] font-bold tracking-[0.07em]"
                              style={{
                                borderColor: "var(--accent-border)",
                                backgroundColor: "var(--accent-soft)",
                                color: "var(--accent-hex)",
                              }}
                            >
                              DEV
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3">
                          <span className="px-1.5 py-[2px] rounded-[3px] border border-[var(--ind-line)] bg-[var(--ind-rail)] ind-mono text-[10px] font-bold text-[var(--ind-ink-2)]">
                            {conn.protocol}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 font-semibold text-[var(--ind-ink)]">
                          {conn.processName}
                        </td>
                        <td className="py-2.5 px-3 ind-mono text-[var(--ind-muted)]">
                          {conn.pid}
                        </td>
                        <td className="py-2.5 px-3 ind-mono text-[11px] text-[var(--ind-ink-2)]">
                          {conn.localAddress}:{conn.localPort}
                        </td>
                        <td className="py-2.5 px-3">
                          <span
                            className="ind-led-badge"
                            style={
                              exposed
                                ? {
                                    borderColor: "var(--accent-border)",
                                    color: "var(--ind-ink)",
                                  }
                                : undefined
                            }
                          >
                            <span
                              className="w-[6px] h-[6px] rounded-[1.5px] shrink-0"
                              style={{
                                backgroundColor: exposed
                                  ? "var(--ind-warn)"
                                  : "var(--ind-ok)",
                              }}
                            />
                            {exposed ? "LAN OPEN" : "LOOPBACK"}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          {isProtected ? (
                            <span className="inline-block px-2 py-1 rounded-[4px] border border-[var(--ind-line)] bg-[var(--ind-rail)] ind-mono text-[9.5px] font-bold tracking-[0.06em] text-[var(--ind-muted)]">
                              LOCKED
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmPort(conn)}
                              title={
                                en
                                  ? `Kill PID ${conn.pid} to free port :${conn.localPort}`
                                  : `Hentikan PID ${conn.pid} untuk membebaskan port :${conn.localPort}`
                              }
                              className="ind-act-danger px-2.5 py-1 rounded-[4px] ind-mono text-[10px] font-bold tracking-[0.06em] cursor-pointer"
                            >
                              {en ? "KILL PORT" : "KILL PORT"}
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 z-10 bg-[var(--ind-rail)] border-b border-[var(--ind-line)] ind-mono text-[10px] font-bold tracking-[0.09em] text-[var(--ind-muted)] uppercase">
                <tr>
                  <th className="py-2.5 px-4">
                    <button
                      type="button"
                      onClick={() => toggleSort("name")}
                      className="inline-flex items-center hover:text-[var(--ind-ink)] cursor-pointer"
                    >
                      {groupedMode
                        ? en
                          ? "APPLICATION"
                          : "APLIKASI"
                        : en
                        ? "PROCESS & PATH"
                        : "PROSES & PATH"}
                      {sortArrow("name")}
                    </button>
                  </th>
                  <th className="py-2.5 px-3">
                    <button
                      type="button"
                      onClick={() => toggleSort("pid")}
                      className="inline-flex items-center hover:text-[var(--ind-ink)] cursor-pointer"
                    >
                      {groupedMode ? (en ? "GROUP" : "GRUP") : "PID"}
                      {sortArrow("pid")}
                    </button>
                  </th>
                  {!groupedMode && <th className="py-2.5 px-3">{en ? "TYPE" : "TIPE"}</th>}
                  <th className="py-2.5 px-3 text-right">
                    <button
                      type="button"
                      onClick={() => toggleSort("cpuUsage")}
                      className="inline-flex items-center hover:text-[var(--ind-ink)] cursor-pointer"
                    >
                      CPU %{sortArrow("cpuUsage")}
                    </button>
                  </th>
                  <th className="py-2.5 px-3 text-right">
                    <button
                      type="button"
                      onClick={() => toggleSort("memoryBytes")}
                      className="inline-flex items-center hover:text-[var(--ind-ink)] cursor-pointer"
                    >
                      RAM{sortArrow("memoryBytes")}
                    </button>
                  </th>
                  <th className="py-2.5 px-3 text-right">DISK R/W</th>
                  <th className="py-2.5 px-4 text-right">{en ? "ACTION" : "AKSI"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--ind-line)]">
                {loading ? (
                  <tr>
                    <td
                      colSpan={groupedMode ? 6 : 7}
                      className="py-12 text-center ind-mono text-[11px] text-[var(--ind-muted)]"
                    >
                      {en ? "LOADING PROCESS LIST..." : "MEMUAT DAFTAR PROSES..."}
                    </td>
                  </tr>
                ) : groupedMode ? (
                  groups.length === 0 ? (
                    <tr>
                      <td
                        colSpan={6}
                        className="py-12 text-center ind-mono text-[11px] text-[var(--ind-muted)]"
                      >
                        {en ? "NO MATCHING APPLICATIONS" : "TIDAK ADA APLIKASI YANG COCOK"}
                      </td>
                    </tr>
                  ) : (
                    groups.map((grp, idx) => {
                      const isMulti = grp.items.length > 1;
                      const expanded = !!expandedGroups[grp.key];
                      const grpProtected = isProtectedProc(
                        grp.name,
                        !isMulti ? grp.items[0]?.pid : undefined
                      );
                      const ramPct = Math.min(100, (grp.totalMemory / maxGroupMem) * 100);
                      return (
                        <React.Fragment key={grp.key}>
                          <tr
                            className={`group transition-colors ${
                              expanded
                                ? "bg-[var(--ind-mod-2)]"
                                : "hover:bg-[var(--ind-mod-2)]/55"
                            }`}
                          >
                            <td className="py-2.5 px-4 max-w-[330px]">
                              <div className="flex items-center gap-2 min-w-0">
                                {isMulti ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setExpandedGroups((prev) => ({
                                        ...prev,
                                        [grp.key]: !prev[grp.key],
                                      }))
                                    }
                                    aria-label={expanded ? "Collapse group" : "Expand group"}
                                    className="w-5 h-5 flex items-center justify-center rounded-[3px] hover:bg-[var(--ind-bg)] cursor-pointer shrink-0"
                                    style={{
                                      color: expanded ? "var(--accent-hex)" : "var(--ind-muted)",
                                    }}
                                  >
                                    {expanded ? (
                                      <ChevronDown className="w-3.5 h-3.5" />
                                    ) : (
                                      <ChevronRight className="w-3.5 h-3.5" />
                                    )}
                                  </button>
                                ) : (
                                  <span className="w-5 shrink-0" />
                                )}
                                <div className="min-w-0">
                                  <div className="font-semibold text-[var(--ind-ink)] truncate">
                                    {grp.name}
                                  </div>
                                  {grp.exePath && (
                                    <div
                                      className="text-[10.5px] ind-mono text-[var(--ind-muted)] truncate"
                                      title={grp.exePath}
                                    >
                                      {grp.exePath}
                                    </div>
                                  )}
                                </div>
                              </div>
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              {isMulti ? (
                                <span className="px-2 py-[2px] rounded-[4px] border border-[var(--ind-line)] bg-[var(--ind-rail)] ind-mono text-[10px] font-bold text-[var(--ind-ink-2)]">
                                  {grp.items.length} PROC
                                </span>
                              ) : (
                                <span className="ind-mono text-[11px] text-[var(--ind-muted)]">
                                  PID {grp.items[0].pid}
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-right ind-mono whitespace-nowrap">
                              <span
                                style={{
                                  color:
                                    grp.totalCpu > 25
                                      ? "var(--ind-bad)"
                                      : grp.totalCpu > 5
                                      ? "var(--accent-hex)"
                                      : "var(--ind-ink-2)",
                                }}
                                className={grp.totalCpu > 5 ? "font-bold" : ""}
                              >
                                {Math.min(100, grp.totalCpu).toFixed(1)}%
                              </span>
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <div className="flex items-center justify-end gap-2.5">
                                <div className="hidden sm:block w-[68px]">
                                  <SegmentedBar
                                    percent={ramPct}
                                    segments={10}
                                    height={7}
                                    capAccent={idx === 0}
                                    hot={idx === 0}
                                  />
                                </div>
                                <span className="w-[70px] text-right ind-mono font-bold text-[var(--ind-ink)]">
                                  {formatBytes(grp.totalMemory)}
                                </span>
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-right ind-mono text-[11px] text-[var(--ind-muted)] whitespace-nowrap">
                              {formatBytes(grp.totalDiskRead)} / {formatBytes(grp.totalDiskWrite)}
                            </td>
                            <td className="py-2.5 px-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                {grp.exePath && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      api
                                        .openInExplorer(grp.exePath)
                                        .catch((e) => onToast("error", String(e)))
                                    }
                                    title={en ? "Open file location" : "Buka lokasi file"}
                                    className="ind-act-btn w-7 h-[26px] flex items-center justify-center rounded-[4px] cursor-pointer"
                                  >
                                    <FolderOpen className="w-3.5 h-3.5" />
                                  </button>
                                )}
                                {grpProtected ? (
                                  <span className="inline-block min-w-[78px] text-center py-[4px] rounded-[4px] border border-[var(--ind-line)] bg-[var(--ind-rail)] ind-mono text-[9.5px] font-bold tracking-[0.06em] text-[var(--ind-muted)]">
                                    LOCKED
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      isMulti
                                        ? setConfirmAppGroup(grp)
                                        : setConfirmPid(grp.items[0])
                                    }
                                    title={
                                      isMulti
                                        ? en
                                          ? `Close all ${matchingSiblingCount(grp.name)} processes of ${grp.name}`
                                          : `Tutup semua ${matchingSiblingCount(grp.name)} proses ${grp.name}`
                                        : en
                                        ? `Terminate ${grp.name} (PID ${grp.items[0]?.pid})`
                                        : `Hentikan ${grp.name} (PID ${grp.items[0]?.pid})`
                                    }
                                    className="ind-act-danger min-w-[78px] px-2 py-[4px] rounded-[4px] ind-mono text-[9.5px] font-bold tracking-[0.06em] cursor-pointer"
                                  >
                                    {isMulti ? "END GROUP" : "KILL"}
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>

                          {expanded &&
                            grp.items.map((proc) => {
                              const pProtected = isProtectedProc(proc.name, proc.pid);
                              return (
                                <tr
                                  key={proc.pid}
                                  className="bg-[var(--ind-rail)] hover:bg-[var(--ind-mod-2)]/40 text-[11px]"
                                >
                                  <td className="py-1.5 pl-11 pr-4 ind-mono text-[var(--ind-ink-2)]">
                                    └ {proc.name}
                                  </td>
                                  <td className="py-1.5 px-3 ind-mono text-[var(--ind-muted)]">
                                    PID {proc.pid}
                                  </td>
                                  <td className="py-1.5 px-3 text-right ind-mono text-[var(--ind-muted)]">
                                    {proc.cpuUsage.toFixed(1)}%
                                  </td>
                                  <td className="py-1.5 px-3 text-right ind-mono text-[var(--ind-ink-2)]">
                                    {formatBytes(proc.memoryBytes)}
                                  </td>
                                  <td className="py-1.5 px-3 text-right ind-mono text-[var(--ind-muted)]">
                                    {formatBytes(proc.diskReadBytes)} /{" "}
                                    {formatBytes(proc.diskWrittenBytes)}
                                  </td>
                                  <td className="py-1.5 px-4 text-right">
                                    {pProtected ? (
                                      <span className="ind-mono text-[9.5px] text-[var(--ind-muted)]">
                                        LOCKED
                                      </span>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => setConfirmPid(proc)}
                                        className="ind-act-danger px-2 py-[2px] rounded-[3px] ind-mono text-[9.5px] font-bold cursor-pointer"
                                      >
                                        END
                                      </button>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                        </React.Fragment>
                      );
                    })
                  )
                ) : filtered.length === 0 ? (
                  <tr>
                    <td
                      colSpan={7}
                      className="py-12 text-center ind-mono text-[11px] text-[var(--ind-muted)]"
                    >
                      {en ? "NO MATCHING PIDS" : "TIDAK ADA PID YANG COCOK"}
                    </td>
                  </tr>
                ) : (
                  filtered.slice(0, 220).map((proc, idx) => {
                    const pProtected = isProtectedProc(proc.name, proc.pid);
                    const ramPct = Math.min(100, (proc.memoryBytes / maxPidMem) * 100);
                    return (
                      <tr
                        key={proc.pid}
                        className="group hover:bg-[var(--ind-mod-2)]/55 transition-colors"
                      >
                        <td className="py-2.5 px-4 max-w-[300px]">
                          <div className="font-semibold text-[var(--ind-ink)] truncate">
                            {proc.name}
                          </div>
                          {proc.exePath && (
                            <div
                              className="text-[10.5px] ind-mono text-[var(--ind-muted)] truncate"
                              title={proc.exePath}
                            >
                              {proc.exePath}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 ind-mono text-[var(--ind-ink)] font-semibold">
                          {proc.pid}
                        </td>
                        <td className="py-2.5 px-3">
                          <span className="ind-led-badge">
                            {pProtected && (
                              <span
                                className="w-[5px] h-[5px] rounded-[1px] shrink-0"
                                style={{ backgroundColor: "var(--ind-ok)" }}
                              />
                            )}
                            {pProtected ? "SYSTEM" : "USER"}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right ind-mono whitespace-nowrap">
                          <span
                            style={{
                              color:
                                proc.cpuUsage > 25
                                  ? "var(--ind-bad)"
                                  : proc.cpuUsage > 5
                                  ? "var(--accent-hex)"
                                  : "var(--ind-ink-2)",
                            }}
                            className={proc.cpuUsage > 5 ? "font-bold" : ""}
                          >
                            {proc.cpuUsage.toFixed(1)}%
                          </span>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div className="flex items-center justify-end gap-2.5">
                            <div className="hidden sm:block w-[68px]">
                              <SegmentedBar
                                percent={ramPct}
                                segments={10}
                                height={7}
                                capAccent={idx === 0}
                                hot={idx === 0}
                              />
                            </div>
                            <span className="w-[70px] text-right ind-mono font-bold text-[var(--ind-ink)]">
                              {formatBytes(proc.memoryBytes)}
                            </span>
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right ind-mono text-[11px] text-[var(--ind-muted)] whitespace-nowrap">
                          {formatBytes(proc.diskReadBytes)} / {formatBytes(proc.diskWrittenBytes)}
                        </td>
                        <td className="py-2.5 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {proc.exePath && (
                              <button
                                type="button"
                                onClick={() =>
                                  api
                                    .openInExplorer(proc.exePath)
                                    .catch((e) => onToast("error", String(e)))
                                }
                                title={en ? "Open file location" : "Buka lokasi file"}
                                className="ind-act-btn w-7 h-[26px] flex items-center justify-center rounded-[4px] cursor-pointer"
                              >
                                <FolderOpen className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {pProtected ? (
                              <span className="inline-block min-w-[60px] text-center py-[4px] rounded-[4px] border border-[var(--ind-line)] bg-[var(--ind-rail)] ind-mono text-[9.5px] font-bold tracking-[0.06em] text-[var(--ind-muted)]">
                                LOCKED
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmPid(proc)}
                                title={en ? "Terminate process" : "Hentikan proses"}
                                className="ind-act-danger min-w-[60px] px-2 py-[4px] rounded-[4px] ind-mono text-[9.5px] font-bold tracking-[0.06em] cursor-pointer"
                              >
                                END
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
          )}
        </div>

        {/* Table Footer */}
        <div className="h-9 shrink-0 bg-[var(--ind-rail)] border-t border-[var(--ind-line)] px-4 flex items-center justify-between ind-mono text-[10px] font-semibold tracking-[0.06em] text-[var(--ind-muted)]">
          <span>
            {viewMode === "grouped"
              ? en
                ? `SHOWING ${groups.length} GROUPS (${processes.length} TOTAL PIDS)`
                : `MENAMPILKAN ${groups.length} GRUP (${processes.length} TOTAL PID)`
              : viewMode === "pid"
              ? en
                ? `SHOWING ${shownCount} OF ${filtered.length} MATCHING PIDS`
                : `MENAMPILKAN ${shownCount} DARI ${filtered.length} PID`
              : viewMode === "ports"
              ? en
                ? `SHOWING ${filteredPorts.length} OF ${ports.length} LISTENING PORTS`
                : `MENAMPILKAN ${filteredPorts.length} DARI ${ports.length} PORT`
              : en
              ? `SHOWING ${filteredBandwidth.length} OF ${bandwidthList.length} NETWORK APPS`
              : `MENAMPILKAN ${filteredBandwidth.length} DARI ${bandwidthList.length} APLIKASI`}
          </span>
          <span>
            {autoRefresh ? `${autoLabel}: ON` : "AUTO: OFF"}
          </span>
        </div>
      </div>

      {/* Confirm Kill Port Modal */}
      {confirmPort && (
        <div
          onClick={() => !killing && setConfirmPort(null)}
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-[10px] bg-[var(--ind-bg)] border border-[var(--ind-line-strong)] shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-3 bg-[var(--ind-rail)] border-b border-[var(--ind-line)] flex items-center justify-between">
              <span className="ind-mono text-[11px] font-bold tracking-[0.08em] text-[var(--ind-ink)]">
                PROCESSES<span style={{ color: "var(--accent-hex)" }} className="mx-1.5">/</span>
                {en ? "FREE PORT" : "BEBASKAN PORT"}
              </span>
              <button
                type="button"
                disabled={killing}
                onClick={() => setConfirmPort(null)}
                className="w-6 h-6 flex items-center justify-center rounded-[4px] hover:bg-[var(--ind-mod-2)] text-[var(--ind-muted)] hover:text-[var(--ind-ink)] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="px-5 py-4 text-[12.5px] text-[var(--ind-ink-2)] leading-relaxed">
              {en ? (
                <>
                  Process <strong className="text-[var(--ind-ink)]">{confirmPort.processName}</strong>{" "}
                  (PID <strong className="ind-mono text-[var(--ind-ink)]">{confirmPort.pid}</strong>) is
                  listening on{" "}
                  <strong className="ind-mono" style={{ color: "var(--accent-hex)" }}>
                    {confirmPort.protocol} :{confirmPort.localPort}
                  </strong>
                  . Stopping this process will immediately free the port.
                </>
              ) : (
                <>
                  Proses <strong className="text-[var(--ind-ink)]">{confirmPort.processName}</strong>{" "}
                  (PID <strong className="ind-mono text-[var(--ind-ink)]">{confirmPort.pid}</strong>)
                  sedang memakai{" "}
                  <strong className="ind-mono" style={{ color: "var(--accent-hex)" }}>
                    {confirmPort.protocol} :{confirmPort.localPort}
                  </strong>
                  . Menghentikan proses ini akan langsung membebaskan port tersebut.
                </>
              )}
            </div>
            <div className="px-5 py-3 bg-[var(--ind-rail)] border-t border-[var(--ind-line)] flex justify-end gap-2">
              <button
                type="button"
                disabled={killing}
                onClick={() => setConfirmPort(null)}
                className="px-3.5 py-1.5 rounded-[5px] border border-[var(--ind-line-strong)] bg-[var(--ind-mod)] hover:bg-[var(--ind-mod-2)] disabled:opacity-50 ind-mono text-[10.5px] font-bold tracking-[0.06em] text-[var(--ind-ink-2)] cursor-pointer"
              >
                {en ? "CANCEL" : "BATAL"}
              </button>
              <button
                type="button"
                disabled={killing}
                onClick={() => handleKillPort(confirmPort)}
                className="px-3.5 py-1.5 rounded-[5px] border disabled:opacity-50 ind-mono text-[10.5px] font-bold tracking-[0.06em] text-white cursor-pointer hover:opacity-90"
                style={{
                  backgroundColor: "var(--ind-bad)",
                  borderColor: "var(--ind-bad)",
                }}
              >
                {killing ? "..." : `KILL PID ${confirmPort.pid}`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Close Whole App Group Modal */}
      {confirmAppGroup && (
        <div
          onClick={() => !killing && setConfirmAppGroup(null)}
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-[10px] bg-[var(--ind-bg)] border border-[var(--ind-line-strong)] shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-3 bg-[var(--ind-rail)] border-b border-[var(--ind-line)] flex items-center justify-between">
              <span className="ind-mono text-[11px] font-bold tracking-[0.08em] text-[var(--ind-ink)]">
                PROCESSES<span style={{ color: "var(--accent-hex)" }} className="mx-1.5">/</span>
                {en ? "END APP GROUP" : "TUTUP GRUP"}
              </span>
              <button
                type="button"
                disabled={killing}
                onClick={() => setConfirmAppGroup(null)}
                className="w-6 h-6 flex items-center justify-center rounded-[4px] hover:bg-[var(--ind-mod-2)] text-[var(--ind-muted)] hover:text-[var(--ind-ink)] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="px-5 py-4 text-[12.5px] text-[var(--ind-ink-2)] leading-relaxed">
              {en ? (
                <>
                  Application{" "}
                  <strong className="text-[var(--ind-ink)]">{confirmAppGroup.name}</strong> has{" "}
                  <strong className="ind-mono" style={{ color: "var(--accent-hex)" }}>
                    {matchingSiblingCount(confirmAppGroup.name)} active processes
                  </strong>{" "}
                  ({formatBytes(confirmAppGroup.totalMemory)}). Closing it will terminate all windows
                  and tabs at once.
                </>
              ) : (
                <>
                  Aplikasi{" "}
                  <strong className="text-[var(--ind-ink)]">{confirmAppGroup.name}</strong> memiliki{" "}
                  <strong className="ind-mono" style={{ color: "var(--accent-hex)" }}>
                    {matchingSiblingCount(confirmAppGroup.name)} proses aktif
                  </strong>{" "}
                  ({formatBytes(confirmAppGroup.totalMemory)}). Menutup aplikasi ini akan menghentikan
                  seluruh jendela dan tab-nya sekaligus.
                </>
              )}
            </div>
            <div className="px-5 py-3 bg-[var(--ind-rail)] border-t border-[var(--ind-line)] flex justify-end gap-2">
              <button
                type="button"
                disabled={killing}
                onClick={() => setConfirmAppGroup(null)}
                className="px-3.5 py-1.5 rounded-[5px] border border-[var(--ind-line-strong)] bg-[var(--ind-mod)] hover:bg-[var(--ind-mod-2)] disabled:opacity-50 ind-mono text-[10.5px] font-bold tracking-[0.06em] text-[var(--ind-ink-2)] cursor-pointer"
              >
                {en ? "CANCEL" : "BATAL"}
              </button>
              <button
                type="button"
                disabled={killing}
                onClick={() => handleKillWholeApp(confirmAppGroup.name)}
                className="px-3.5 py-1.5 rounded-[5px] border disabled:opacity-50 ind-mono text-[10.5px] font-bold tracking-[0.06em] text-white cursor-pointer hover:opacity-90"
                style={{
                  backgroundColor: "var(--ind-bad)",
                  borderColor: "var(--ind-bad)",
                }}
              >
                {killing
                  ? "..."
                  : en
                  ? `END ALL (${matchingSiblingCount(confirmAppGroup.name)})`
                  : `TUTUP SEMUA (${matchingSiblingCount(confirmAppGroup.name)})`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Single PID Modal */}
      {confirmPid && (
        <div
          onClick={() => !killing && setConfirmPid(null)}
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-[10px] bg-[var(--ind-bg)] border border-[var(--ind-line-strong)] shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-3 bg-[var(--ind-rail)] border-b border-[var(--ind-line)] flex items-center justify-between">
              <span className="ind-mono text-[11px] font-bold tracking-[0.08em] text-[var(--ind-ink)]">
                PROCESSES<span style={{ color: "var(--accent-hex)" }} className="mx-1.5">/</span>
                {`PID ${confirmPid.pid}`}
              </span>
              <button
                type="button"
                disabled={killing}
                onClick={() => setConfirmPid(null)}
                className="w-6 h-6 flex items-center justify-center rounded-[4px] hover:bg-[var(--ind-mod-2)] text-[var(--ind-muted)] hover:text-[var(--ind-ink)] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="px-5 py-4 text-[12.5px] text-[var(--ind-ink-2)] leading-relaxed">
              {matchingSiblingCount(confirmPid.name) > 1 ? (
                en ? (
                  <>
                    <strong className="text-[var(--ind-ink)]">{confirmPid.name}</strong> runs{" "}
                    <strong className="ind-mono" style={{ color: "var(--ind-warn)" }}>
                      {matchingSiblingCount(confirmPid.name)} concurrent processes
                    </strong>
                    . Killing 1 PID usually closes only a single tab or helper.
                  </>
                ) : (
                  <>
                    <strong className="text-[var(--ind-ink)]">{confirmPid.name}</strong> berjalan
                    dengan{" "}
                    <strong className="ind-mono" style={{ color: "var(--ind-warn)" }}>
                      {matchingSiblingCount(confirmPid.name)} proses bersamaan
                    </strong>
                    . Mematikan 1 PID saja biasanya hanya menutup 1 tab atau helper.
                  </>
                )
              ) : en ? (
                <>
                  Terminate <strong className="text-[var(--ind-ink)]">{confirmPid.name}</strong> (PID{" "}
                  <strong className="ind-mono text-[var(--ind-ink)]">{confirmPid.pid}</strong>)? Any
                  unsaved data may be lost.
                </>
              ) : (
                <>
                  Hentikan <strong className="text-[var(--ind-ink)]">{confirmPid.name}</strong> (PID{" "}
                  <strong className="ind-mono text-[var(--ind-ink)]">{confirmPid.pid}</strong>)? Data
                  yang belum disimpan dapat hilang.
                </>
              )}
            </div>
            <div className="px-5 py-3 bg-[var(--ind-rail)] border-t border-[var(--ind-line)] flex flex-wrap justify-end gap-2">
              <button
                type="button"
                disabled={killing}
                onClick={() => setConfirmPid(null)}
                className="px-3 py-1.5 rounded-[5px] border border-[var(--ind-line-strong)] bg-[var(--ind-mod)] hover:bg-[var(--ind-mod-2)] disabled:opacity-50 ind-mono text-[10.5px] font-bold tracking-[0.06em] text-[var(--ind-ink-2)] cursor-pointer"
              >
                {en ? "CANCEL" : "BATAL"}
              </button>
              <button
                type="button"
                disabled={killing}
                onClick={() => handleKillSingle(confirmPid, false)}
                className="px-3 py-1.5 rounded-[5px] border disabled:opacity-50 ind-mono text-[10.5px] font-bold tracking-[0.06em] text-white cursor-pointer hover:opacity-90"
                style={{
                  backgroundColor: "var(--accent-hex)",
                  borderColor: "var(--accent-hex)",
                }}
              >
                {killing ? "..." : `KILL PID ${confirmPid.pid}`}
              </button>
              {matchingSiblingCount(confirmPid.name) > 1 && (
                <button
                  type="button"
                  disabled={killing}
                  onClick={() => handleKillWholeApp(confirmPid.name)}
                  className="px-3 py-1.5 rounded-[5px] border disabled:opacity-50 ind-mono text-[10.5px] font-bold tracking-[0.06em] text-white cursor-pointer hover:opacity-90"
                  style={{
                    backgroundColor: "var(--ind-bad)",
                    borderColor: "var(--ind-bad)",
                  }}
                >
                  {en ? "END ALL" : "TUTUP SEMUA"}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Confirm Firewall Block App Modal */}
      {confirmBlockApp && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
          onClick={() => !blockingApp && setConfirmBlockApp(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-[8px] bg-[var(--ind-bg)] border border-[var(--ind-line-strong)] border-l-[3px] p-5 space-y-3.5 shadow-2xl"
            style={{ borderLeftColor: "var(--ind-bad)" }}
          >
            <h3 className="text-[15px] font-bold text-[var(--ind-ink)]">
              {en
                ? `Block Internet for ${confirmBlockApp.name}?`
                : `Blokir Internet untuk ${confirmBlockApp.name}?`}
            </h3>
            <p className="text-[12px] text-[var(--ind-ink-2)] leading-relaxed">
              {en
                ? "This adds Windows Firewall rules blocking outbound & inbound internet access for this app. You can unblock it anytime in Security → Firewall."
                : "Ini akan menambahkan aturan Windows Firewall untuk memutus akses internet aplikasi ini. Kamu bisa membuka blokir kapan saja di Security → Firewall."}
            </p>
            {isPopularBrowser(confirmBlockApp.name) && (
              <div
                className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] border-l-[3px] p-3 text-[11.5px] font-medium text-[var(--ind-ink)]"
                style={{ borderLeftColor: "var(--ind-warn)" }}
              >
                {en
                  ? "Warning: This is a primary web browser! Blocking it will cut off internet browsing in this browser until unblocked."
                  : "Peringatan: Ini adalah browser utama! Memblokirnya akan memutus akses internet browser ini sampai dibuka lagi di Security → Firewall."}
              </div>
            )}
            <div className="ind-mono text-[11px] text-[var(--ind-muted)] bg-[var(--ind-rail)] border border-[var(--ind-line)] rounded-[6px] p-2.5 break-all">
              {confirmBlockApp.exePath}
            </div>
            <div className="pt-1 flex justify-end gap-2">
              <button
                type="button"
                disabled={!!blockingApp}
                onClick={() => setConfirmBlockApp(null)}
                className="ind-act-btn px-3.5 py-2 rounded-[6px] ind-mono text-[11px] font-semibold disabled:opacity-50 cursor-pointer"
              >
                {en ? "Cancel" : "Batal"}
              </button>
              <button
                type="button"
                disabled={!!blockingApp}
                onClick={async () => {
                  const target = confirmBlockApp;
                  await handleBlockFirewall(target);
                  setConfirmBlockApp(null);
                }}
                className="px-3.5 py-2 rounded-[6px] ind-mono text-[11px] font-bold text-white hover:brightness-110 transition disabled:opacity-50 cursor-pointer"
                style={{ backgroundColor: "var(--ind-bad)" }}
              >
                {blockingApp
                  ? "..."
                  : en
                  ? "Block Internet"
                  : "Blokir Internet"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
