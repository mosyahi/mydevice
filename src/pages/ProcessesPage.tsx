import React, { useEffect, useMemo, useState } from "react";
import {
  Search,
  RefreshCw,
  XCircle,
  FolderOpen,
  ArrowUpDown,
  ChevronDown,
  ChevronRight,
  Layers,
  List,
  Power,
} from "lucide-react";
import { api } from "../api";
import type { ProcessEntry } from "../types";
import { formatBytes } from "../utils/format";

interface ProcessesPageProps {
  isVisible?: boolean;
  onToast: (type: "success" | "error" | "info", text: string) => void;
}

type SortField = "memoryBytes" | "cpuUsage" | "name" | "pid";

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

export const ProcessesPage: React.FC<ProcessesPageProps> = ({
  isVisible = true,
  onToast,
}) => {
  const [processes, setProcesses] = useState<ProcessEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState<SortField>("memoryBytes");
  const [sortDesc, setSortDesc] = useState(true);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [groupedMode, setGroupedMode] = useState(true);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});

  const [confirmPid, setConfirmPid] = useState<ProcessEntry | null>(null);
  const [confirmAppGroup, setConfirmAppGroup] = useState<ProcessGroup | null>(null);

  const loadProcesses = async () => {
    try {
      const data = await api.getProcesses();
      setProcesses(data);
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!isVisible) return;
    loadProcesses();
    if (!autoRefresh) return;
    const timer = setInterval(loadProcesses, 3000);
    return () => clearInterval(timer);
  }, [autoRefresh, isVisible]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = q
      ? processes.filter(
          (p) =>
            p.name.toLowerCase().includes(q) ||
            String(p.pid).includes(q) ||
            p.exePath.toLowerCase().includes(q)
        )
      : processes;

    return [...list].sort((a, b) => {
      let cmp = 0;
      if (sortBy === "name") cmp = a.name.localeCompare(b.name);
      else cmp = (a[sortBy] as number) - (b[sortBy] as number);
      return sortDesc ? -cmp : cmp;
    });
  }, [processes, search, sortBy, sortDesc]);

  const groups = useMemo<ProcessGroup[]>(() => {
    const map = new Map<string, ProcessGroup>();
    for (const proc of filtered) {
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
    const arr = Array.from(map.values());
    arr.sort((a, b) => {
      let cmp = 0;
      if (sortBy === "name") cmp = a.name.localeCompare(b.name);
      else if (sortBy === "cpuUsage") cmp = a.totalCpu - b.totalCpu;
      else if (sortBy === "pid") cmp = a.items.length - b.items.length;
      else cmp = a.totalMemory - b.totalMemory;
      return sortDesc ? -cmp : cmp;
    });
    return arr;
  }, [filtered, sortBy, sortDesc]);

  const toggleSort = (field: SortField) => {
    if (sortBy === field) {
      setSortDesc(!sortDesc);
    } else {
      setSortBy(field);
      setSortDesc(field !== "name");
    }
  };

  const handleKillSingle = async (proc: ProcessEntry, killTree = false) => {
    try {
      const msg = await api.killProcess(proc.pid, killTree);
      onToast("success", msg);
      setConfirmPid(null);
      loadProcesses();
    } catch (e) {
      onToast("error", String(e));
    }
  };

  const handleKillWholeApp = async (name: string) => {
    try {
      const msg = await api.killAppByName(name);
      onToast("success", msg);
      setConfirmAppGroup(null);
      setConfirmPid(null);
      setTimeout(loadProcesses, 400);
    } catch (e) {
      onToast("error", String(e));
    }
  };

  const matchingSiblingCount = (name: string) =>
    processes.filter((p) => p.name.toLowerCase() === name.toLowerCase()).length;

  return (
    <div className="space-y-4 h-full flex flex-col">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-50 tracking-tight">Process Manager</h2>
          <p className="text-xs text-slate-400 mt-0.5">
            {groups.length} grup aplikasi ({processes.length} total proses) &middot; Mode grup
            menutup aplikasi multi-proses seperti Brave/Chrome secara tuntas
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl bg-slate-900 border border-slate-800 p-0.5">
            <button
              onClick={() => setGroupedMode(true)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                groupedMode
                  ? "bg-cyan-500/20 text-cyan-300"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <Layers className="w-3.5 h-3.5" /> Grup Aplikasi
            </button>
            <button
              onClick={() => setGroupedMode(false)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                !groupedMode
                  ? "bg-cyan-500/20 text-cyan-300"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <List className="w-3.5 h-3.5" /> Semua PID
            </button>
          </div>

          <label className="flex items-center gap-2 text-xs text-slate-300 bg-slate-900 border border-slate-800 px-3 py-2 rounded-xl cursor-pointer select-none">
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(e) => setAutoRefresh(e.target.checked)}
              className="accent-cyan-500"
            />
            Auto (3s)
          </label>
          <button
            onClick={loadProcesses}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-medium text-slate-200 transition cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {/* Search */}
      <div className="relative">
        <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Cari nama aplikasi (misal brave, chrome, code), PID, atau path..."
          className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-slate-900 border border-slate-800 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-500/60"
        />
      </div>

      {/* Table */}
      <div className="flex-1 min-h-0 rounded-2xl bg-slate-900/75 border border-slate-800/80 overflow-hidden flex flex-col">
        <div className="overflow-auto flex-1">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="sticky top-0 bg-slate-950/95 backdrop-blur border-b border-slate-800 text-slate-400 uppercase tracking-wider text-[11px]">
              <tr>
                <th className="py-3 px-4">
                  <button
                    onClick={() => toggleSort("name")}
                    className="flex items-center gap-1 hover:text-slate-100 cursor-pointer"
                  >
                    {groupedMode ? "Aplikasi" : "Nama Proses"} <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-3 px-3">
                  <button
                    onClick={() => toggleSort("pid")}
                    className="flex items-center gap-1 hover:text-slate-100 cursor-pointer"
                  >
                    {groupedMode ? "Jumlah" : "PID"} <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-3 px-3 text-right">
                  <button
                    onClick={() => toggleSort("cpuUsage")}
                    className="inline-flex items-center gap-1 hover:text-slate-100 cursor-pointer"
                  >
                    CPU % <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-3 px-3 text-right">
                  <button
                    onClick={() => toggleSort("memoryBytes")}
                    className="inline-flex items-center gap-1 hover:text-slate-100 cursor-pointer"
                  >
                    RAM <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-3 px-3 text-right">Total Disk R/W</th>
                <th className="py-3 px-4 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {loading ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-slate-500">
                    Memuat daftar proses...
                  </td>
                </tr>
              ) : groupedMode ? (
                groups.map((grp) => {
                  const isMulti = grp.items.length > 1;
                  const expanded = !!expandedGroups[grp.key];
                  return (
                    <React.Fragment key={grp.key}>
                      <tr className="hover:bg-slate-800/45 transition-colors">
                        <td className="py-2.5 px-4 max-w-[300px]">
                          <div className="flex items-center gap-2">
                            {isMulti ? (
                              <button
                                onClick={() =>
                                  setExpandedGroups((prev) => ({
                                    ...prev,
                                    [grp.key]: !prev[grp.key],
                                  }))
                                }
                                className="p-0.5 rounded hover:bg-slate-700 text-slate-400 cursor-pointer shrink-0"
                              >
                                {expanded ? (
                                  <ChevronDown className="w-3.5 h-3.5" />
                                ) : (
                                  <ChevronRight className="w-3.5 h-3.5" />
                                )}
                              </button>
                            ) : (
                              <span className="w-4.5 shrink-0" />
                            )}
                            <div className="min-w-0">
                              <div className="font-semibold text-slate-100 truncate">
                                {grp.name}
                              </div>
                              {grp.exePath && (
                                <div
                                  className="text-[10px] text-slate-500 truncate"
                                  title={grp.exePath}
                                >
                                  {grp.exePath}
                                </div>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="py-2.5 px-3">
                          {isMulti ? (
                            <span className="px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 font-semibold text-[10px]">
                              {grp.items.length} proses
                            </span>
                          ) : (
                            <span className="font-mono text-slate-400">
                              PID {grp.items[0].pid}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono">
                          <span
                            className={
                              grp.totalCpu > 25
                                ? "text-rose-400 font-semibold"
                                : grp.totalCpu > 5
                                ? "text-amber-300"
                                : "text-slate-300"
                            }
                          >
                            {Math.min(100, grp.totalCpu).toFixed(1)}%
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold text-slate-100">
                          {formatBytes(grp.totalMemory)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-[11px] text-slate-400">
                          {formatBytes(grp.totalDiskRead)} / {formatBytes(grp.totalDiskWrite)}
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            {grp.exePath && (
                              <button
                                onClick={() =>
                                  api
                                    .openInExplorer(grp.exePath)
                                    .catch((e) => onToast("error", String(e)))
                                }
                                title="Buka lokasi file"
                                className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 transition cursor-pointer"
                              >
                                <FolderOpen className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              onClick={() => setConfirmAppGroup(grp)}
                              title={
                                isMulti
                                  ? `Tutup semua ${grp.items.length} proses ${grp.name}`
                                  : `Hentikan ${grp.name}`
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/30 text-rose-300 border border-rose-500/30 text-[11px] font-semibold transition cursor-pointer"
                            >
                              <Power className="w-3 h-3" />
                              {isMulti ? "Tutup App" : "Kill"}
                            </button>
                          </div>
                        </td>
                      </tr>

                      {/* Expanded Individual PIDs inside group */}
                      {expanded &&
                        grp.items.map((proc) => (
                          <tr
                            key={proc.pid}
                            className="bg-slate-950/55 hover:bg-slate-800/30 text-[11px]"
                          >
                            <td className="py-1.5 pl-12 pr-4 text-slate-400 font-mono">
                              └ {proc.name}
                            </td>
                            <td className="py-1.5 px-3 font-mono text-slate-500">
                              PID {proc.pid}
                            </td>
                            <td className="py-1.5 px-3 text-right font-mono text-slate-400">
                              {proc.cpuUsage.toFixed(1)}%
                            </td>
                            <td className="py-1.5 px-3 text-right font-mono text-slate-300">
                              {formatBytes(proc.memoryBytes)}
                            </td>
                            <td className="py-1.5 px-3 text-right font-mono text-slate-500">
                              {formatBytes(proc.diskReadBytes)} /{" "}
                              {formatBytes(proc.diskWrittenBytes)}
                            </td>
                            <td className="py-1.5 px-4 text-right">
                              <button
                                onClick={() => setConfirmPid(proc)}
                                title="Hentikan PID ini saja"
                                className="p-1 rounded bg-rose-500/10 hover:bg-rose-500/25 text-rose-400 cursor-pointer"
                              >
                                <XCircle className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        ))}
                    </React.Fragment>
                  );
                })
              ) : (
                filtered.slice(0, 220).map((proc) => (
                  <tr key={proc.pid} className="hover:bg-slate-800/40 transition-colors">
                    <td className="py-2.5 px-4 max-w-[280px]">
                      <div className="font-semibold text-slate-100 truncate">{proc.name}</div>
                      {proc.exePath && (
                        <div className="text-[10px] text-slate-500 truncate" title={proc.exePath}>
                          {proc.exePath}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-400">{proc.pid}</td>
                    <td className="py-2.5 px-3 text-right font-mono">
                      <span
                        className={
                          proc.cpuUsage > 25
                            ? "text-rose-400 font-semibold"
                            : proc.cpuUsage > 5
                            ? "text-amber-300"
                            : "text-slate-300"
                        }
                      >
                        {proc.cpuUsage.toFixed(1)}%
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-slate-200">
                      {formatBytes(proc.memoryBytes)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-[11px] text-slate-400">
                      {formatBytes(proc.diskReadBytes)} / {formatBytes(proc.diskWrittenBytes)}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {proc.exePath && (
                          <button
                            onClick={() =>
                              api
                                .openInExplorer(proc.exePath)
                                .catch((e) => onToast("error", String(e)))
                            }
                            title="Buka lokasi file"
                            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 transition cursor-pointer"
                          >
                            <FolderOpen className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          onClick={() => setConfirmPid(proc)}
                          title="Hentikan proses"
                          className="p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/25 text-rose-400 border border-rose-500/20 transition cursor-pointer"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Confirm Close Whole App Group Modal */}
      {confirmAppGroup && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-slate-900 border border-slate-700 p-5 shadow-2xl">
            <h3 className="text-base font-bold text-slate-50">
              Tutup Total {confirmAppGroup.name}?
            </h3>
            <p className="text-xs text-slate-400 mt-2 leading-relaxed">
              Aplikasi <strong className="text-slate-100">{confirmAppGroup.name}</strong> memiliki{" "}
              <strong className="text-cyan-300">{confirmAppGroup.items.length} proses aktif</strong>{" "}
              (total RAM {formatBytes(confirmAppGroup.totalMemory)}). Menutup aplikasi ini akan
              menghentikan seluruh jendela dan tab-nya sekaligus.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                onClick={() => setConfirmAppGroup(null)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 cursor-pointer"
              >
                Batal
              </button>
              <button
                onClick={() => handleKillWholeApp(confirmAppGroup.name)}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white cursor-pointer"
              >
                Tutup Semua ({confirmAppGroup.items.length} Proses)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Single PID Modal (with smart Multi-Process option) */}
      {confirmPid && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-slate-900 border border-slate-700 p-5 shadow-2xl space-y-3">
            <h3 className="text-base font-bold text-slate-50">
              Hentikan {confirmPid.name} (PID {confirmPid.pid})?
            </h3>
            <p className="text-xs text-slate-400 leading-relaxed">
              {matchingSiblingCount(confirmPid.name) > 1 ? (
                <>
                  Aplikasi ini berjalan dengan{" "}
                  <strong className="text-amber-300">
                    {matchingSiblingCount(confirmPid.name)} proses bersamaan
                  </strong>{" "}
                  (seperti browser/Electron). Mematikan 1 PID saja biasanya hanya menutup 1 tab atau
                  helper tanpa menutup jendela utama.
                </>
              ) : (
                <>Data yang belum disimpan pada proses ini dapat hilang jika dihentikan paksa.</>
              )}
            </p>
            <div className="pt-2 flex flex-wrap justify-end gap-2">
              <button
                onClick={() => setConfirmPid(null)}
                className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 cursor-pointer"
              >
                Batal
              </button>
              <button
                onClick={() => handleKillSingle(confirmPid, true)}
                className="px-3.5 py-2 rounded-xl bg-amber-600/80 hover:bg-amber-500 text-xs font-semibold text-white cursor-pointer"
              >
                Kill PID {confirmPid.pid} Saja
              </button>
              {matchingSiblingCount(confirmPid.name) > 1 && (
                <button
                  onClick={() => handleKillWholeApp(confirmPid.name)}
                  className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white cursor-pointer"
                >
                  Tutup Semua {confirmPid.name}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
