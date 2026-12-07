import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Trash2,
  FolderSearch,
  Copy,
  RefreshCw,
  FolderOpen,
  Sparkles,
  File,
  Folder,
  CheckSquare,
  Square,
  ChevronRight,
  Loader2,
  ShieldAlert,
  Code2,
  Package,
  ArrowUp,
  Search,
} from "lucide-react";
import { api } from "../api";
import type {
  CleanResult,
  CleanerCategory,
  DevJunkScanResult,
  DuplicateScanResult,
  InstalledApp,
  StorageAnalysis,
} from "../types";
import { formatBytes, formatDuration } from "../utils/format";
import { StorageTreemap } from "../components/Treemap";

interface StoragePageProps {
  onToast: (type: "success" | "error" | "info", text: string) => void;
}

type StorageTab = "cleaner" | "analyzer" | "duplicates" | "devjunk" | "apps";

export const StoragePage: React.FC<StoragePageProps> = ({ onToast }) => {
  const [subTab, setSubTab] = useState<StorageTab>("cleaner");

  // Cleaner state
  const [categories, setCategories] = useState<CleanerCategory[]>([]);
  const [selectedCats, setSelectedCats] = useState<Record<string, boolean>>({});
  const [scanningCleaner, setScanningCleaner] = useState(false);
  const [cleaning, setCleaning] = useState(false);
  const [lastCleanResult, setLastCleanResult] = useState<CleanResult | null>(null);

  // Analyzer state
  const [analyzePath, setAnalyzePath] = useState("");
  const [analyzing, setAnalyzing] = useState(false);
  const [analysis, setAnalysis] = useState<StorageAnalysis | null>(null);

  // Duplicate Finder state
  const [dupPath, setDupPath] = useState("");
  const [minSizeKb, setMinSizeKb] = useState(100);
  const [scanningDup, setScanningDup] = useState(false);
  const [dupResult, setDupResult] = useState<DuplicateScanResult | null>(null);
  const [selectedDupFiles, setSelectedDupFiles] = useState<Record<string, boolean>>({});

  // Dev Project Junk state
  const [devPath, setDevPath] = useState("");
  const [scanningDev, setScanningDev] = useState(false);
  const [devResult, setDevResult] = useState<DevJunkScanResult | null>(null);
  const [selectedDevPaths, setSelectedDevPaths] = useState<Record<string, boolean>>({});
  const [trashing, setTrashing] = useState(false);
  const [confirmTrashFile, setConfirmTrashFile] = useState<{
    name: string;
    path: string;
    sizeBytes: number;
  } | null>(null);
  const [uninstallingApp, setUninstallingApp] = useState<string | null>(null);
  const analyzeReqIdRef = useRef(0);

  // Installed Apps state
  const [apps, setApps] = useState<InstalledApp[]>([]);
  const [loadingApps, setLoadingApps] = useState(false);
  const [appSearch, setAppSearch] = useState("");

  useEffect(() => {
    api
      .getUserHome()
      .then((home) => {
        setAnalyzePath(home);
        setDupPath(`${home}\\Downloads`);
        setDevPath(home);
      })
      .catch(() => {
        setAnalyzePath("C:\\");
        setDupPath("C:\\Users");
        setDevPath("C:\\");
      });
    handleScanCleaner();
  }, []);

  useEffect(() => {
    if (subTab === "apps" && apps.length === 0) {
      loadInstalledApps();
    }
  }, [subTab]);

  useEffect(() => {
    if (!confirmTrashFile) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !trashing) setConfirmTrashFile(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirmTrashFile, trashing]);

  const loadInstalledApps = async () => {
    setLoadingApps(true);
    try {
      setApps(await api.getInstalledApps());
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setLoadingApps(false);
    }
  };

  const handleScanCleaner = async () => {
    setScanningCleaner(true);
    try {
      const data = await api.scanCleaner();
      setCategories(data);
      const defaults: Record<string, boolean> = {};
      data.forEach((c) => {
        defaults[c.id] = !c.requiresAdmin && c.group === "system" && c.sizeBytes > 0;
      });
      setSelectedCats(defaults);
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setScanningCleaner(false);
    }
  };

  const handleRunClean = async () => {
    const ids = Object.entries(selectedCats)
      .filter(([, checked]) => checked)
      .map(([id]) => id);
    if (ids.length === 0) {
      onToast("info", "Pilih minimal satu kategori untuk dibersihkan.");
      return;
    }
    setCleaning(true);
    try {
      const res = await api.runCleaner(ids);
      setLastCleanResult(res);
      if (res.deletedFiles > 0) {
        onToast(
          "success",
          `Berhasil membebaskan ${formatBytes(res.freedBytes)} (${res.deletedFiles} file dihapus).`
        );
      } else if (res.skippedFiles > 0) {
        onToast(
          "info",
          `0 file dihapus (${res.skippedFiles} file sedang dipakai atau memerlukan hak Administrator).`
        );
      } else {
        onToast("info", "Target yang dipilih sudah bersih.");
      }
      await handleScanCleaner();
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setCleaning(false);
    }
  };

  const handleAnalyze = async (target?: string) => {
    const p = (target ?? analyzePath).trim();
    if (!p) return;
    const reqId = ++analyzeReqIdRef.current;
    setAnalyzePath(p);
    setAnalyzing(true);
    try {
      const res = await api.analyzeStorage(p);
      if (reqId === analyzeReqIdRef.current) {
        setAnalysis(res);
      }
    } catch (e) {
      if (reqId === analyzeReqIdRef.current) {
        onToast("error", String(e));
      }
    } finally {
      if (reqId === analyzeReqIdRef.current) {
        setAnalyzing(false);
      }
    }
  };

  const goParentDir = () => {
    const clean = analyzePath.trim().replace(/\//g, "\\").replace(/\\+$/, "");
    const idx = clean.lastIndexOf("\\");
    if (idx > 2) {
      handleAnalyze(clean.slice(0, idx));
    } else if (idx === 2) {
      handleAnalyze(clean.slice(0, 3));
    }
  };

  const handleTrashSingleFile = async (filePath: string) => {
    if (trashing) return;
    setTrashing(true);
    try {
      const res = await api.moveToTrash([filePath]);
      if (res.deletedFiles > 0) {
        onToast("success", `Dipindahkan ke Recycle Bin (${formatBytes(res.freedBytes)}).`);
        setConfirmTrashFile(null);
        handleAnalyze();
      } else {
        onToast("error", res.details[0] || "Gagal memindahkan file.");
      }
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setTrashing(false);
    }
  };

  const handleScanDuplicates = async () => {
    if (!dupPath.trim()) return;
    const safeMinKb = Math.max(1, Math.floor(Number(minSizeKb) || 1));
    setMinSizeKb(safeMinKb);
    setScanningDup(true);
    setSelectedDupFiles({});
    try {
      const res = await api.findDuplicates(dupPath.trim(), safeMinKb);
      setDupResult(res);
      if (res.groups.length === 0) {
        onToast("info", "Tidak ditemukan file duplikat di folder tersebut.");
      } else {
        onToast(
          "success",
          `Ditemukan ${res.groups.length} grup duplikat (${formatBytes(res.totalWastedBytes)} bisa dihemat).`
        );
      }
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setScanningDup(false);
    }
  };

  const autoSelectDuplicateCopies = () => {
    if (!dupResult) return;
    const next: Record<string, boolean> = {};
    dupResult.groups.forEach((g) => {
      g.files.slice(1).forEach((f) => {
        next[f] = true;
      });
    });
    setSelectedDupFiles(next);
  };

  const handleTrashSelectedDuplicates = async () => {
    if (trashing) return;
    const paths = Object.entries(selectedDupFiles)
      .filter(([, checked]) => checked)
      .map(([p]) => p);
    if (paths.length === 0) {
      onToast("info", "Pilih file duplikat yang ingin dipindahkan ke Recycle Bin.");
      return;
    }
    if (dupResult) {
      const fullySelectedGroups = dupResult.groups.filter((g) =>
        g.files.every((f) => selectedDupFiles[f])
      );
      if (fullySelectedGroups.length > 0) {
        onToast(
          "error",
          `Peringatan: ${fullySelectedGroups.length} grup memiliki SEMUA salinan (termasuk file Utama) tercentang. Sisakan minimal 1 salinan agar file asli tidak ikut terhapus, atau klik 'Pilih Otomatis Salinan Ekstra'.`
        );
        return;
      }
    }
    setTrashing(true);
    try {
      const res = await api.moveToTrash(paths);
      if (res.deletedFiles > 0) {
        const skipNote = res.skippedFiles > 0 ? ` (${res.skippedFiles} dilewati)` : "";
        onToast(
          "success",
          `${res.deletedFiles} file duplikat dipindahkan ke Recycle Bin (${formatBytes(res.freedBytes)} dihemat)${skipNote}.`
        );
        await handleScanDuplicates();
      } else {
        onToast(
          "error",
          res.details[0] || "Tidak ada file yang berhasil dipindahkan ke Recycle Bin."
        );
      }
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setTrashing(false);
    }
  };

  const handleScanDevJunk = async (overridePath?: string) => {
    const p = (overridePath ?? devPath).trim();
    if (!p) return;
    setDevPath(p);
    setScanningDev(true);
    setSelectedDevPaths({});
    try {
      const res = await api.scanDevJunk(p);
      setDevResult(res);
      if (res.items.length === 0) {
        onToast("info", "Tidak ditemukan folder build/dependency berat di direktori ini.");
      } else {
        onToast(
          "success",
          `Ditemukan ${res.items.length} folder proyek (${formatBytes(res.totalBytes)}).`
        );
      }
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setScanningDev(false);
    }
  };

  const handleTrashSelectedDev = async () => {
    if (trashing) return;
    const paths = Object.entries(selectedDevPaths)
      .filter(([, checked]) => checked)
      .map(([p]) => p);
    if (paths.length === 0) {
      onToast("info", "Pilih folder build/dependency yang ingin dipindahkan ke Recycle Bin.");
      return;
    }
    setTrashing(true);
    try {
      const res = await api.moveToTrash(paths);
      if (res.deletedFiles > 0) {
        const skipNote = res.skippedFiles > 0 ? ` (${res.skippedFiles} dilewati)` : "";
        onToast(
          "success",
          `${res.deletedFiles} folder dipindahkan ke Recycle Bin (${formatBytes(res.freedBytes)} dibebaskan)${skipNote}.`
        );
        await handleScanDevJunk();
      } else {
        onToast(
          "error",
          res.details[0] || "Tidak ada folder yang berhasil dipindahkan ke Recycle Bin."
        );
      }
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setTrashing(false);
    }
  };

  const filteredApps = useMemo(() => {
    const q = appSearch.trim().toLowerCase();
    if (!q) return apps;
    return apps.filter(
      (a) =>
        a.name.toLowerCase().includes(q) ||
        a.publisher.toLowerCase().includes(q) ||
        a.version.toLowerCase().includes(q)
    );
  }, [apps, appSearch]);

  const totalSelectedCleanBytes = categories
    .filter((c) => selectedCats[c.id])
    .reduce((acc, c) => acc + c.sizeBytes, 0);
  const totalSelectedCleanItems = categories
    .filter((c) => selectedCats[c.id])
    .reduce((acc, c) => acc + c.fileCount, 0);

  return (
    <div className="space-y-5">
      {/* Header & Sub-tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-50 tracking-tight">
            Storage & Cleaning Pro
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Safe & Dev Cleaner, Visual Treemap, Duplicate Finder BLAKE3, Project Junk & Installed Apps
          </p>
        </div>

        <div className="inline-flex flex-wrap rounded-xl bg-slate-900 border border-slate-800 p-1 gap-1">
          {(
            [
              { id: "cleaner", label: "Cleaner", icon: Sparkles },
              { id: "analyzer", label: "Treemap", icon: FolderSearch },
              { id: "duplicates", label: "Duplikat", icon: Copy },
              { id: "devjunk", label: "Dev Projects", icon: Code2 },
              { id: "apps", label: "Installed Apps", icon: Package },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            const active = subTab === t.id;
            return (
              <button
                key={t.id}
                onClick={() => setSubTab(t.id)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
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

      {/* SUBTAB 1: SAFE & DEV CLEANER */}
      {subTab === "cleaner" && (
        <div className="space-y-4">
          <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="text-xs text-slate-400">
                Estimasi ruang yang dipilih untuk dibersihkan
              </div>
              <div className="text-2xl font-bold text-emerald-400 mt-1 tabular-nums">
                {formatBytes(totalSelectedCleanBytes)}
              </div>
            </div>
            <div className="flex items-center gap-2.5">
              <button
                onClick={handleScanCleaner}
                disabled={scanningCleaner || cleaning}
                className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-xs font-semibold text-slate-200 transition cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${scanningCleaner ? "animate-spin" : ""}`} />
                {scanningCleaner ? "Memindai..." : "Scan Ulang"}
              </button>
              <button
                onClick={handleRunClean}
                disabled={
                  cleaning ||
                  scanningCleaner ||
                  (totalSelectedCleanBytes === 0 && totalSelectedCleanItems === 0)
                }
                className="flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-xs font-semibold text-white transition cursor-pointer"
              >
                {cleaning ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
                {cleaning ? "Membersihkan..." : "Bersihkan Sekarang"}
              </button>
            </div>
          </div>

          {lastCleanResult && (
            <div
              className={`rounded-xl border p-4 text-xs space-y-1 ${
                lastCleanResult.deletedFiles === 0 && lastCleanResult.skippedFiles > 0
                  ? "bg-amber-950/40 border-amber-500/35 text-amber-200"
                  : "bg-emerald-950/40 border-emerald-500/30 text-emerald-200"
              }`}
            >
              <div className="font-semibold">
                Hasil Pembersihan: {formatBytes(lastCleanResult.freedBytes)} dibebaskan (
                {lastCleanResult.deletedFiles} file dihapus, {lastCleanResult.skippedFiles} sedang
                dipakai/dilewati)
              </div>
              {lastCleanResult.details.map((d, i) => (
                <div
                  key={i}
                  className={
                    lastCleanResult.deletedFiles === 0 && lastCleanResult.skippedFiles > 0
                      ? "text-amber-300/85"
                      : "text-emerald-300/80"
                  }
                >
                  &bull; {d}
                </div>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {categories.map((cat) => {
              const checked = !!selectedCats[cat.id];
              return (
                <div
                  key={cat.id}
                  onClick={() =>
                    setSelectedCats((prev) => ({ ...prev, [cat.id]: !prev[cat.id] }))
                  }
                  className={`rounded-2xl border p-4 cursor-pointer transition ${
                    checked
                      ? "bg-cyan-950/25 border-cyan-500/40"
                      : "bg-slate-900/70 border-slate-800/80 hover:border-slate-700"
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      {checked ? (
                        <CheckSquare className="w-4.5 h-4.5 text-cyan-400 shrink-0 mt-0.5" />
                      ) : (
                        <Square className="w-4.5 h-4.5 text-slate-600 shrink-0 mt-0.5" />
                      )}
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="text-sm font-semibold text-slate-100">{cat.name}</h3>
                          {cat.group === "developer" && (
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-violet-500/15 text-violet-300 border border-violet-500/30">
                              DEV
                            </span>
                          )}
                          {cat.requiresAdmin && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
                              <ShieldAlert className="w-2.5 h-2.5" /> ADMIN
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-400 mt-1 leading-relaxed">
                          {cat.description}
                        </p>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-sm font-bold text-slate-100 tabular-nums">
                        {formatBytes(cat.sizeBytes)}
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {cat.fileCount.toLocaleString()} item
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* SUBTAB 2: DISK ANALYZER + VISUAL TREEMAP */}
      {subTab === "analyzer" && (
        <div className="space-y-4">
          <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-4 flex flex-wrap items-center gap-2">
            <button
              onClick={goParentDir}
              title="Naik ke folder induk"
              className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
            >
              <ArrowUp className="w-4 h-4" />
            </button>
            <input
              type="text"
              value={analyzePath}
              onChange={(e) => setAnalyzePath(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && !analyzing && handleAnalyze()}
              placeholder="Contoh: C:\Users\Nama atau D:\"
              className="flex-1 min-w-[220px] px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 font-mono focus:outline-none focus:border-cyan-500/60"
            />
            <button
              onClick={async () => {
                const picked = await api.pickFolder(analyzePath);
                if (picked) handleAnalyze(picked);
              }}
              className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 cursor-pointer"
            >
              Pilih Folder...
            </button>
            <button
              onClick={() => handleAnalyze()}
              disabled={analyzing}
              className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-xs font-semibold text-white cursor-pointer"
            >
              {analyzing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FolderSearch className="w-3.5 h-3.5" />
              )}
              {analyzing ? "Memindai..." : "Analisis"}
            </button>
          </div>

          {analysis && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="rounded-xl bg-slate-900/75 border border-slate-800 p-3.5">
                  <div className="text-[11px] text-slate-400">Total Ukuran</div>
                  <div className="text-lg font-bold text-cyan-300 mt-0.5">
                    {formatBytes(analysis.totalBytes)}
                  </div>
                </div>
                <div className="rounded-xl bg-slate-900/75 border border-slate-800 p-3.5">
                  <div className="text-[11px] text-slate-400">Jumlah File</div>
                  <div className="text-lg font-bold text-slate-100 mt-0.5">
                    {analysis.totalFiles.toLocaleString()}
                  </div>
                </div>
                <div className="rounded-xl bg-slate-900/75 border border-slate-800 p-3.5">
                  <div className="text-[11px] text-slate-400">Jumlah Folder</div>
                  <div className="text-lg font-bold text-slate-100 mt-0.5">
                    {analysis.totalDirs.toLocaleString()}
                  </div>
                </div>
                <div className="rounded-xl bg-slate-900/75 border border-slate-800 p-3.5">
                  <div className="text-[11px] text-slate-400">Kecepatan Rust</div>
                  <div className="text-lg font-bold text-emerald-400 mt-0.5">
                    {formatDuration(analysis.elapsedMs)}
                  </div>
                </div>
              </div>

              {/* Interactive Visual Treemap */}
              <StorageTreemap
                items={analysis.topChildren}
                disabled={analyzing}
                onDrillDown={handleAnalyze}
              />

              <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-4">
                  <h3 className="text-sm font-semibold text-slate-100 mb-3">
                    Folder & Item Terbesar
                  </h3>
                  <div className="space-y-2 max-h-[380px] overflow-auto pr-1">
                    {analysis.topChildren.map((item) => (
                      <div
                        key={item.path}
                        className="rounded-xl bg-slate-950/60 border border-slate-800/70 p-3"
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <button
                            onClick={() => item.isDir && handleAnalyze(item.path)}
                            className={`flex items-center gap-2 min-w-0 text-left ${
                              item.isDir ? "hover:text-cyan-300 cursor-pointer" : "cursor-default"
                            }`}
                          >
                            {item.isDir ? (
                              <Folder className="w-4 h-4 text-amber-400 shrink-0" />
                            ) : (
                              <File className="w-4 h-4 text-slate-400 shrink-0" />
                            )}
                            <span className="font-semibold text-slate-100 truncate">
                              {item.name}
                            </span>
                            {item.isDir && (
                              <ChevronRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                            )}
                          </button>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="font-mono font-semibold text-cyan-300">
                              {formatBytes(item.sizeBytes)}
                            </span>
                            <button
                              onClick={() =>
                                api
                                  .openInExplorer(item.path)
                                  .catch((e) => onToast("error", String(e)))
                              }
                              title="Buka di Explorer"
                              className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
                            >
                              <FolderOpen className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                        <div className="mt-2 flex items-center gap-2">
                          <div className="flex-1 h-1.5 bg-slate-800 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-blue-500 rounded-full"
                              style={{ width: `${Math.max(1, item.percent)}%` }}
                            />
                          </div>
                          <span className="text-[10px] text-slate-400 w-10 text-right tabular-nums">
                            {item.percent.toFixed(1)}%
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-4">
                  <h3 className="text-sm font-semibold text-slate-100 mb-3">
                    Top 50 File Terbesar
                  </h3>
                  <div className="space-y-2 max-h-[380px] overflow-auto pr-1">
                    {analysis.largestFiles.map((f) => (
                      <div
                        key={f.path}
                        className="rounded-xl bg-slate-950/60 border border-slate-800/70 p-3 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-100 truncate">{f.name}</div>
                          <div className="text-[10px] text-slate-500 truncate" title={f.path}>
                            {f.path}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="font-mono text-amber-300 font-semibold mr-1">
                            {formatBytes(f.sizeBytes)}
                          </span>
                          <button
                            onClick={() =>
                              api.openInExplorer(f.path).catch((e) => onToast("error", String(e)))
                            }
                            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
                          >
                            <FolderOpen className="w-3.5 h-3.5" />
                          </button>
                          <button
                            disabled={trashing}
                            onClick={() =>
                              setConfirmTrashFile({
                                name: f.name,
                                path: f.path,
                                sizeBytes: f.sizeBytes,
                              })
                            }
                            title="Pindah ke Recycle Bin"
                            className="p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/25 disabled:opacity-40 text-rose-400 border border-rose-500/20 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* SUBTAB 3: DUPLICATE FINDER */}
      {subTab === "duplicates" && (
        <div className="space-y-4">
          <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-4 flex flex-wrap items-center gap-2.5">
            <input
              type="text"
              value={dupPath}
              onChange={(e) => setDupPath(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && !scanningDup && handleScanDuplicates()}
              placeholder="Folder yang ingin dicek duplikatnya..."
              className="flex-1 min-w-[220px] px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 font-mono focus:outline-none focus:border-cyan-500/60"
            />
            <div className="flex items-center gap-1.5 text-xs text-slate-400">
              <span>Min KB:</span>
              <input
                type="number"
                min={1}
                step={1}
                value={minSizeKb}
                onChange={(e) => setMinSizeKb(Math.max(1, Math.floor(Number(e.target.value) || 1)))}
                className="w-20 px-2.5 py-2 rounded-xl bg-slate-950 border border-slate-800 text-slate-100 font-mono"
              />
            </div>
            <button
              onClick={async () => {
                const picked = await api.pickFolder(dupPath);
                if (picked) setDupPath(picked);
              }}
              className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 cursor-pointer"
            >
              Pilih Folder...
            </button>
            <button
              onClick={handleScanDuplicates}
              disabled={scanningDup}
              className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-xs font-semibold text-white cursor-pointer"
            >
              {scanningDup ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              {scanningDup ? "Hashing BLAKE3..." : "Cari Duplikat"}
            </button>
          </div>

          {dupResult && (
            <div className="space-y-3">
              <div className="rounded-xl bg-slate-900/75 border border-slate-800 p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs text-slate-300">
                  Dipindai <strong>{dupResult.scannedFiles.toLocaleString()}</strong> file dalam{" "}
                  <strong className="text-emerald-400">{formatDuration(dupResult.elapsedMs)}</strong>{" "}
                  &middot; Potensi hemat:{" "}
                  <strong className="text-amber-300">
                    {formatBytes(dupResult.totalWastedBytes)}
                  </strong>
                </div>
                {dupResult.groups.length > 0 && (
                  <div className="flex items-center gap-2">
                    <button
                      onClick={autoSelectDuplicateCopies}
                      className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 cursor-pointer"
                    >
                      Pilih Otomatis Salinan Ekstra
                    </button>
                    <button
                      disabled={trashing}
                      onClick={handleTrashSelectedDuplicates}
                      className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-xs font-semibold text-white cursor-pointer"
                    >
                      {trashing ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="w-3.5 h-3.5" />
                      )}
                      {trashing ? "Memindahkan..." : "Pindah ke Recycle Bin"}
                    </button>
                  </div>
                )}
              </div>

              <div className="space-y-3 max-h-[460px] overflow-auto pr-1">
                {dupResult.groups.map((grp) => (
                  <div
                    key={grp.hash}
                    className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-4 space-y-2"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-mono text-[11px] text-slate-500">
                        BLAKE3: {grp.hash.slice(0, 16)}...
                      </span>
                      <span className="text-amber-300 font-semibold">
                        {grp.files.length} file identik &middot; {formatBytes(grp.fileSize)} / file
                      </span>
                    </div>
                    <div className="space-y-1.5">
                      {grp.files.map((fp, i) => {
                        const checked = !!selectedDupFiles[fp];
                        return (
                          <div
                            key={fp}
                            className="flex items-center justify-between gap-2 rounded-lg bg-slate-950/70 px-3 py-2 text-xs"
                          >
                            <label className="flex items-center gap-2.5 min-w-0 cursor-pointer flex-1">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) =>
                                  setSelectedDupFiles((prev) => ({
                                    ...prev,
                                    [fp]: e.target.checked,
                                  }))
                                }
                                className="accent-rose-500"
                              />
                              <span className="truncate font-mono text-[11px] text-slate-200">
                                {fp}
                              </span>
                              {i === 0 && (
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400 shrink-0">
                                  Utama
                                </span>
                              )}
                            </label>
                            <button
                              onClick={() =>
                                api.openInExplorer(fp).catch((e) => onToast("error", String(e)))
                              }
                              className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer shrink-0"
                            >
                              <FolderOpen className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* SUBTAB 4: DEV PROJECT JUNK (node_modules, target, .venv, .next) */}
      {subTab === "devjunk" && (
        <div className="space-y-4">
          <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-4 flex flex-wrap items-center gap-2.5">
            <input
              type="text"
              value={devPath}
              onChange={(e) => setDevPath(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && !scanningDev && handleScanDevJunk()}
              placeholder="Folder workspace coding (misal C:\Projects)..."
              className="flex-1 min-w-[220px] px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 font-mono focus:outline-none focus:border-cyan-500/60"
            />
            <button
              onClick={async () => {
                const picked = await api.pickFolder(devPath);
                if (picked) handleScanDevJunk(picked);
              }}
              className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 cursor-pointer"
            >
              Pilih Folder...
            </button>
            <button
              onClick={() => handleScanDevJunk()}
              disabled={scanningDev}
              className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-xs font-semibold text-white cursor-pointer"
            >
              {scanningDev ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Code2 className="w-3.5 h-3.5" />
              )}
              {scanningDev ? "Memindai Proyek..." : "Scan Dev Junk"}
            </button>
          </div>

          {devResult && (
            <div className="space-y-3">
              <div className="rounded-xl bg-slate-900/75 border border-slate-800 p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="text-slate-300">
                  Ditemukan <strong>{devResult.items.length}</strong> folder (
                  <code>node_modules</code>, Rust <code>target</code>, <code>.venv</code>,{" "}
                  <code>.next</code>) &middot; Total:{" "}
                  <strong className="text-amber-300">{formatBytes(devResult.totalBytes)}</strong> (
                  {formatDuration(devResult.elapsedMs)})
                </div>
                {devResult.items.length > 0 && (
                  <button
                    disabled={trashing}
                    onClick={handleTrashSelectedDev}
                    className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-xs font-semibold text-white cursor-pointer"
                  >
                    {trashing ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Trash2 className="w-3.5 h-3.5" />
                    )}
                    {trashing ? "Memindahkan..." : "Pindah Terpilih ke Recycle Bin"}
                  </button>
                )}
              </div>

              <div className="space-y-2 max-h-[440px] overflow-auto pr-1">
                {devResult.items.map((item) => (
                  <div
                    key={item.path}
                    className="rounded-xl bg-slate-900/75 border border-slate-800 p-3.5 flex items-center justify-between gap-3 text-xs"
                  >
                    <label className="flex items-center gap-3 min-w-0 cursor-pointer flex-1">
                      <input
                        type="checkbox"
                        checked={!!selectedDevPaths[item.path]}
                        onChange={(e) =>
                          setSelectedDevPaths((prev) => ({
                            ...prev,
                            [item.path]: e.target.checked,
                          }))
                        }
                        className="accent-rose-500"
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-slate-100">{item.projectName}</span>
                          <span className="px-2 py-0.5 rounded bg-violet-500/15 text-violet-300 font-mono text-[10px]">
                            {item.kind}
                          </span>
                          <span className="text-[10px] text-slate-500">
                            diubah {item.modifiedDaysAgo} hari lalu
                          </span>
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 truncate mt-0.5">
                          {item.path}
                        </div>
                      </div>
                    </label>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono font-bold text-amber-300">
                        {formatBytes(item.sizeBytes)}
                      </span>
                      <button
                        onClick={() =>
                          api.openInExplorer(item.path).catch((e) => onToast("error", String(e)))
                        }
                        className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
                      >
                        <FolderOpen className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* SUBTAB 5: INSTALLED APPS MANAGER */}
      {subTab === "apps" && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={appSearch}
                onChange={(e) => setAppSearch(e.target.value)}
                placeholder="Cari aplikasi terpasang atau penerbit..."
                className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-100 focus:outline-none focus:border-cyan-500/60"
              />
            </div>
            <button
              onClick={loadInstalledApps}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs text-slate-200 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingApps ? "animate-spin" : ""}`} />
              Refresh ({filteredApps.length})
            </button>
          </div>

          <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 overflow-hidden">
            <div className="overflow-auto max-h-[520px]">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 bg-slate-950 border-b border-slate-800 text-slate-400 text-[11px] uppercase">
                  <tr>
                    <th className="py-3 px-4">Aplikasi</th>
                    <th className="py-3 px-3">Versi</th>
                    <th className="py-3 px-3 text-right">Estimasi Ukuran</th>
                    <th className="py-3 px-4 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {filteredApps.map((app, i) => (
                    <tr key={`${app.name}-${i}`} className="hover:bg-slate-800/40">
                      <td className="py-2.5 px-4 max-w-[340px]">
                        <div className="font-semibold text-slate-100 truncate">{app.name}</div>
                        <div className="text-[10px] text-slate-500 truncate">
                          {app.publisher || "Unknown Publisher"}
                          {app.installDate ? ` • ${app.installDate}` : ""}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-slate-400">
                        {app.version || "-"}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-cyan-300">
                        {app.sizeKb > 0 ? formatBytes(app.sizeKb * 1024) : "-"}
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          {app.installLocation && (
                            <button
                              onClick={() =>
                                api
                                  .openInExplorer(app.installLocation)
                                  .catch((e) => onToast("error", String(e)))
                              }
                              title="Buka folder instalasi"
                              className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
                            >
                              <FolderOpen className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            disabled={!app.uninstallString || uninstallingApp === app.name}
                            onClick={() => {
                              setUninstallingApp(app.name);
                              api
                                .uninstallApp(app.uninstallString)
                                .then((m) => onToast("info", m))
                                .catch((e) => onToast("error", String(e)))
                                .finally(() => setUninstallingApp(null));
                            }}
                            className="px-2.5 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/25 disabled:opacity-35 text-rose-400 border border-rose-500/20 text-[11px] font-semibold cursor-pointer"
                          >
                            {uninstallingApp === app.name ? "Membuka..." : "Uninstall"}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Move Single Large File to Recycle Bin Modal */}
      {confirmTrashFile && (
        <div
          onClick={() => !trashing && setConfirmTrashFile(null)}
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-slate-900 border border-slate-700 p-5 shadow-2xl space-y-3"
          >
            <h3 className="text-base font-bold text-slate-50">Pindahkan File ke Recycle Bin?</h3>
            <p className="text-xs text-slate-400 leading-relaxed">
              File <strong className="text-slate-100">{confirmTrashFile.name}</strong> (
              <strong className="text-amber-300">{formatBytes(confirmTrashFile.sizeBytes)}</strong>)
              akan dipindahkan ke Windows Recycle Bin (masih bisa dipulihkan jika perlu).
            </p>
            <div className="font-mono text-[11px] text-slate-400 bg-slate-950 border border-slate-800 rounded-lg p-2.5 break-all">
              {confirmTrashFile.path}
            </div>
            <div className="pt-2 flex justify-end gap-2">
              <button
                disabled={trashing}
                onClick={() => setConfirmTrashFile(null)}
                className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-xs font-medium text-slate-200 cursor-pointer"
              >
                Batal
              </button>
              <button
                disabled={trashing}
                onClick={() => handleTrashSingleFile(confirmTrashFile.path)}
                className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-xs font-semibold text-white cursor-pointer"
              >
                {trashing ? "Memindahkan..." : "Pindah ke Recycle Bin"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
