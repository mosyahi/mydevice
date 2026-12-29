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
  Lock,
  Unlock,
  Download,
  XCircle,
  CheckCircle2,
  AlertTriangle,
} from "lucide-react";
import { api } from "../api";
import type {
  AppLanguage,
  CleanResult,
  CleanerCategory,
  DevJunkScanResult,
  DuplicateScanResult,
  FileLockReport,
  FileLockerProcess,
  InstalledApp,
  StorageAnalysis,
  WingetUpgradeList,
} from "../types";
import { formatBytes, formatDuration } from "../utils/format";
import { StorageTreemap } from "../components/Treemap";
import { SegmentedBar } from "../components/industrial/Instruments";

const LedDot: React.FC<{ color: string }> = ({ color }) => (
  <span
    className="w-1.5 h-1.5 rounded-[1px] shrink-0"
    style={{ backgroundColor: color }}
  />
);

interface StoragePageProps {
  language?: AppLanguage;
  initialSubTab?: StorageTab;
  onToast: (type: "success" | "error" | "info", text: string) => void;
}

type StorageTab = "cleaner" | "analyzer" | "duplicates" | "devjunk" | "locks" | "apps";

export const StoragePage: React.FC<StoragePageProps> = ({
  language = "id",
  initialSubTab,
  onToast,
}) => {
  const en = language === "en";
  const [subTab, setSubTab] = useState<StorageTab>(initialSubTab ?? "cleaner");

  useEffect(() => {
    if (initialSubTab) {
      setSubTab(initialSubTab);
    }
  }, [initialSubTab]);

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
  const [confirmClean, setConfirmClean] = useState<{
    ids: string[];
    labels: string[];
    totalBytes: number;
    hasRecycleBin: boolean;
    hasDevCache: boolean;
  } | null>(null);
  const [confirmBulkTrash, setConfirmBulkTrash] = useState<{
    kind: "duplicates" | "dev";
    paths: string[];
    totalBytes: number;
  } | null>(null);
  const [uninstallingApp, setUninstallingApp] = useState<string | null>(null);
  const analyzeReqIdRef = useRef(0);

  // Installed Apps & Winget Updater state
  const [apps, setApps] = useState<InstalledApp[]>([]);
  const [loadingApps, setLoadingApps] = useState(false);
  const [appSearch, setAppSearch] = useState("");
  const [checkingWinget, setCheckingWinget] = useState(false);
  const [wingetList, setWingetList] = useState<WingetUpgradeList | null>(null);
  const [selectedWingetIds, setSelectedWingetIds] = useState<Record<string, boolean>>({});
  const [updatingWingetId, setUpdatingWingetId] = useState<string | null>(null);
  const [batchUpdatingWinget, setBatchUpdatingWinget] = useState(false);
  const [wingetStatusMap, setWingetStatusMap] = useState<
    Record<string, { ok: boolean; message: string }>
  >({});

  // File Lock Hunter state
  const [lockPath, setLockPath] = useState("");
  const [scanningLocks, setScanningLocks] = useState(false);
  const [lockReport, setLockReport] = useState<FileLockReport | null>(null);
  const [confirmKillLocker, setConfirmKillLocker] = useState<FileLockerProcess | null>(null);
  const [killingLocker, setKillingLocker] = useState(false);
  const lockRescanTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (lockRescanTimerRef.current != null) {
        window.clearTimeout(lockRescanTimerRef.current);
      }
    };
  }, []);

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
  }, []);

  useEffect(() => {
    if (subTab === "cleaner" && categories.length === 0) {
      handleScanCleaner();
    } else if (subTab === "apps" && apps.length === 0) {
      loadInstalledApps();
    }
  }, [subTab]);

  useEffect(() => {
    if (!confirmTrashFile && !confirmKillLocker && !confirmClean && !confirmBulkTrash) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (!trashing) {
          setConfirmTrashFile(null);
          setConfirmBulkTrash(null);
        }
        if (!killingLocker) setConfirmKillLocker(null);
        if (!cleaning) setConfirmClean(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirmTrashFile, trashing, confirmKillLocker, killingLocker, confirmClean, cleaning, confirmBulkTrash]);

  const prevLangRef = useRef<AppLanguage>(language);
  useEffect(() => {
    if (prevLangRef.current === language) return;
    prevLangRef.current = language;
    api
      .setAppLanguage(language)
      .then(() => handleScanCleaner(true))
      .catch(() => {});
  }, [language]);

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

  const handleCheckWingetUpdates = async () => {
    if (checkingWinget || batchUpdatingWinget) return;
    setCheckingWinget(true);
    try {
      const res = await api.checkWingetUpdates();
      setWingetList(res);
      setWingetStatusMap({});
      const defaults: Record<string, boolean> = {};
      res.apps.forEach((a) => {
        defaults[a.id] = true;
      });
      setSelectedWingetIds(defaults);
      onToast(res.wingetAvailable ? (res.apps.length > 0 ? "info" : "success") : "error", res.message);
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setCheckingWinget(false);
    }
  };

  const handleUpgradeSingleWinget = async (pkgId: string, pkgName: string) => {
    if (updatingWingetId || batchUpdatingWinget) return;
    setUpdatingWingetId(pkgId);
    try {
      const res = await api.upgradeWingetApp(pkgId);
      setWingetStatusMap((prev) => ({
        ...prev,
        [pkgId]: { ok: res.ok, message: res.message },
      }));
      onToast(res.ok ? "success" : "error", res.message);
      if (res.ok) {
        setSelectedWingetIds((prev) => ({ ...prev, [pkgId]: false }));
      }
    } catch (e) {
      const msg = String(e);
      setWingetStatusMap((prev) => ({ ...prev, [pkgId]: { ok: false, message: msg } }));
      onToast("error", `${pkgName}: ${msg}`);
    } finally {
      setUpdatingWingetId(null);
    }
  };

  const handleUpgradeSelectedWinget = async () => {
    if (!wingetList || batchUpdatingWinget || updatingWingetId) return;
    const targets = wingetList.apps.filter(
      (a) => selectedWingetIds[a.id] && !wingetStatusMap[a.id]?.ok
    );
    if (targets.length === 0) {
      onToast(
        "info",
        en
          ? "Select at least one outdated app to update."
          : "Pilih minimal satu aplikasi usang untuk diperbarui."
      );
      return;
    }
    setBatchUpdatingWinget(true);
    let okCount = 0;
    let failCount = 0;
    for (const app of targets) {
      setUpdatingWingetId(app.id);
      try {
        const res = await api.upgradeWingetApp(app.id);
        setWingetStatusMap((prev) => ({
          ...prev,
          [app.id]: { ok: res.ok, message: res.message },
        }));
        if (res.ok) {
          okCount += 1;
          setSelectedWingetIds((prev) => ({ ...prev, [app.id]: false }));
        } else {
          failCount += 1;
        }
      } catch (e) {
        failCount += 1;
        setWingetStatusMap((prev) => ({
          ...prev,
          [app.id]: { ok: false, message: String(e) },
        }));
      }
    }
    setUpdatingWingetId(null);
    setBatchUpdatingWinget(false);
    onToast(
      failCount === 0 ? "success" : okCount > 0 ? "info" : "error",
      en
        ? `Winget batch update finished: ${okCount} updated, ${failCount} failed.`
        : `Update massal Winget selesai: ${okCount} berhasil, ${failCount} gagal.`
    );
    if (okCount > 0) {
      loadInstalledApps();
    }
  };

  const handleScanFileLocks = async (targetOverride?: string) => {
    const target = (targetOverride ?? lockPath).trim();
    if (!target) {
      onToast(
        "info",
        en ? "Choose a file or folder first." : "Pilih file atau folder terlebih dahulu."
      );
      return;
    }
    setScanningLocks(true);
    try {
      const report = await api.findFileLocks(target);
      setLockReport(report);
      if (report.lockers.length === 0) {
        onToast(
          "success",
          en
            ? `All clear! No process is locking this path (${report.elapsedMs} ms).`
            : `Aman! Tidak ada proses yang mengunci path ini (${report.elapsedMs} ms).`
        );
      } else {
        onToast(
          "info",
          en
            ? `Found ${report.lockers.length} process(es) locking this path (${report.elapsedMs} ms).`
            : `Ditemukan ${report.lockers.length} proses yang mengunci path ini (${report.elapsedMs} ms).`
        );
      }
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setScanningLocks(false);
    }
  };

  const handleKillLockerProcess = async (locker: FileLockerProcess) => {
    if (killingLocker) return;
    setKillingLocker(true);
    try {
      const msg = await api.killProcess(locker.pid, false);
      onToast("success", msg);
      setConfirmKillLocker(null);
      if (lockReport?.targetPath) {
        const targetToRescan = lockReport.targetPath;
        if (lockRescanTimerRef.current != null) {
          window.clearTimeout(lockRescanTimerRef.current);
        }
        lockRescanTimerRef.current = window.setTimeout(() => {
          handleScanFileLocks(targetToRescan);
        }, 300);
      }
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setKillingLocker(false);
    }
  };

  const handleScanCleaner = async (preserveSelection = false) => {
    setScanningCleaner(true);
    try {
      const data = await api.scanCleaner();
      setCategories(data);
      if (!preserveSelection) {
        const defaults: Record<string, boolean> = {};
        data.forEach((c) => {
          // Only pre-check 100% safe, non-destructive system caches (never auto-check Recycle Bin or GPU Shader Cache)
          defaults[c.id] =
            !c.requiresAdmin &&
            c.group === "system" &&
            c.riskLevel === "Safe" &&
            c.id !== "recycle_bin" &&
            c.sizeBytes > 0;
        });
        setSelectedCats(defaults);
      }
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setScanningCleaner(false);
    }
  };

  const requestRunClean = () => {
    const ids = Object.entries(selectedCats)
      .filter(([, checked]) => checked)
      .map(([id]) => id);
    if (ids.length === 0) {
      onToast(
        "info",
        en ? "Select at least one category to clean." : "Pilih minimal satu kategori untuk dibersihkan."
      );
      return;
    }
    const chosen = categories.filter((c) => ids.includes(c.id));
    setConfirmClean({
      ids,
      labels: chosen.map((c) => c.name),
      totalBytes: chosen.reduce((acc, c) => acc + c.sizeBytes, 0),
      hasRecycleBin: ids.includes("recycle_bin"),
      hasDevCache: chosen.some((c) => c.group === "developer"),
    });
  };

  const handleRunClean = async (overrideIds?: string[]) => {
    const ids =
      overrideIds ??
      Object.entries(selectedCats)
        .filter(([, checked]) => checked)
        .map(([id]) => id);
    if (ids.length === 0) {
      onToast(
        "info",
        en ? "Select at least one category to clean." : "Pilih minimal satu kategori untuk dibersihkan."
      );
      return;
    }
    setCleaning(true);
    try {
      const res = await api.runCleaner(ids);
      setLastCleanResult(res);
      setConfirmClean(null);
      if (res.deletedFiles > 0) {
        onToast(
          "success",
          en
            ? `Freed ${formatBytes(res.freedBytes)} (${res.deletedFiles} files deleted).`
            : `Berhasil membebaskan ${formatBytes(res.freedBytes)} (${res.deletedFiles} file dihapus).`
        );
      } else if (res.skippedFiles > 0) {
        onToast(
          "info",
          en
            ? `0 files deleted (${res.skippedFiles} files in use or require Administrator privileges).`
            : `0 file dihapus (${res.skippedFiles} file sedang dipakai atau memerlukan hak Administrator).`
        );
      } else {
        onToast("info", en ? "Selected targets are already clean." : "Target yang dipilih sudah bersih.");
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
        onToast(
          "success",
          en
            ? `Moved to Recycle Bin (${formatBytes(res.freedBytes)}).`
            : `Dipindahkan ke Recycle Bin (${formatBytes(res.freedBytes)}).`
        );
        setConfirmTrashFile(null);
        handleAnalyze();
      } else {
        onToast(
          "error",
          res.details[0] || (en ? "Failed to move file." : "Gagal memindahkan file.")
        );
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
        onToast(
          "info",
          en
            ? "No duplicate files found in this folder."
            : "Tidak ditemukan file duplikat di folder tersebut."
        );
      } else {
        onToast(
          "success",
          en
            ? `Found ${res.groups.length} duplicate groups (${formatBytes(res.totalWastedBytes)} reclaimable).`
            : `Ditemukan ${res.groups.length} grup duplikat (${formatBytes(res.totalWastedBytes)} bisa dihemat).`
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

  const requestTrashSelectedDuplicates = () => {
    if (trashing) return;
    const paths = Object.entries(selectedDupFiles)
      .filter(([, checked]) => checked)
      .map(([p]) => p);
    if (paths.length === 0) {
      onToast(
        "info",
        en
          ? "Select duplicate files to move to Recycle Bin."
          : "Pilih file duplikat yang ingin dipindahkan ke Recycle Bin."
      );
      return;
    }
    if (dupResult) {
      const fullySelectedGroups = dupResult.groups.filter((g) =>
        g.files.every((f) => selectedDupFiles[f])
      );
      if (fullySelectedGroups.length > 0) {
        onToast(
          "error",
          en
            ? `Warning: ${fullySelectedGroups.length} group(s) have ALL copies (including Original) checked. Leave at least 1 copy unchecked, or click 'Auto-Select Extra Copies'.`
            : `Peringatan: ${fullySelectedGroups.length} grup memiliki SEMUA salinan (termasuk file Utama) tercentang. Sisakan minimal 1 salinan agar file asli tidak ikut terhapus, atau klik 'Pilih Otomatis Salinan Ekstra'.`
        );
        return;
      }
    }
    let totalBytes = 0;
    if (dupResult) {
      const pathSet = new Set(paths);
      for (const g of dupResult.groups) {
        for (const f of g.files) {
          if (pathSet.has(f)) totalBytes += g.fileSize;
        }
      }
    }
    setConfirmBulkTrash({ kind: "duplicates", paths, totalBytes });
  };

  const handleTrashSelectedDuplicates = async (overridePaths?: string[]) => {
    if (trashing) return;
    const paths =
      overridePaths ??
      Object.entries(selectedDupFiles)
        .filter(([, checked]) => checked)
        .map(([p]) => p);
    if (paths.length === 0) {
      onToast(
        "info",
        en
          ? "Select duplicate files to move to Recycle Bin."
          : "Pilih file duplikat yang ingin dipindahkan ke Recycle Bin."
      );
      return;
    }
    if (dupResult) {
      const fullySelectedGroups = dupResult.groups.filter((g) =>
        g.files.every((f) => selectedDupFiles[f])
      );
      if (fullySelectedGroups.length > 0) {
        onToast(
          "error",
          en
            ? `Warning: ${fullySelectedGroups.length} group(s) have ALL copies (including Original) checked. Leave at least 1 copy unchecked, or click 'Auto-Select Extra Copies'.`
            : `Peringatan: ${fullySelectedGroups.length} grup memiliki SEMUA salinan (termasuk file Utama) tercentang. Sisakan minimal 1 salinan agar file asli tidak ikut terhapus, atau klik 'Pilih Otomatis Salinan Ekstra'.`
        );
        return;
      }
    }
    setTrashing(true);
    try {
      const res = await api.moveToTrash(paths);
      setConfirmBulkTrash(null);
      if (res.deletedFiles > 0) {
        const skipNote =
          res.skippedFiles > 0
            ? en
              ? ` (${res.skippedFiles} skipped)`
              : ` (${res.skippedFiles} dilewati)`
            : "";
        onToast(
          "success",
          en
            ? `${res.deletedFiles} duplicate files moved to Recycle Bin (${formatBytes(res.freedBytes)} saved)${skipNote}.`
            : `${res.deletedFiles} file duplikat dipindahkan ke Recycle Bin (${formatBytes(res.freedBytes)} dihemat)${skipNote}.`
        );
        await handleScanDuplicates();
      } else {
        onToast(
          "error",
          res.details[0] ||
            (en
              ? "No files could be moved to Recycle Bin."
              : "Tidak ada file yang berhasil dipindahkan ke Recycle Bin.")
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
        onToast(
          "info",
          en
            ? "No heavy build/dependency folders found in this directory."
            : "Tidak ditemukan folder build/dependency berat di direktori ini."
        );
      } else {
        onToast(
          "success",
          en
            ? `Found ${res.items.length} project folders (${formatBytes(res.totalBytes)}).`
            : `Ditemukan ${res.items.length} folder proyek (${formatBytes(res.totalBytes)}).`
        );
      }
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setScanningDev(false);
    }
  };

  const requestTrashSelectedDev = () => {
    if (trashing) return;
    const paths = Object.entries(selectedDevPaths)
      .filter(([, checked]) => checked)
      .map(([p]) => p);
    if (paths.length === 0) {
      onToast(
        "info",
        en
          ? "Select build/dependency folders to move to Recycle Bin."
          : "Pilih folder build/dependency yang ingin dipindahkan ke Recycle Bin."
      );
      return;
    }
    const pathSet = new Set(paths);
    const totalBytes = (devResult?.items || [])
      .filter((it) => pathSet.has(it.path))
      .reduce((acc, it) => acc + it.sizeBytes, 0);
    setConfirmBulkTrash({ kind: "dev", paths, totalBytes });
  };

  const handleTrashSelectedDev = async (overridePaths?: string[]) => {
    if (trashing) return;
    const paths =
      overridePaths ??
      Object.entries(selectedDevPaths)
        .filter(([, checked]) => checked)
        .map(([p]) => p);
    if (paths.length === 0) {
      onToast(
        "info",
        en
          ? "Select build/dependency folders to move to Recycle Bin."
          : "Pilih folder build/dependency yang ingin dipindahkan ke Recycle Bin."
      );
      return;
    }
    setTrashing(true);
    try {
      const res = await api.moveToTrash(paths);
      setConfirmBulkTrash(null);
      if (res.deletedFiles > 0) {
        const skipNote =
          res.skippedFiles > 0
            ? en
              ? ` (${res.skippedFiles} skipped)`
              : ` (${res.skippedFiles} dilewati)`
            : "";
        onToast(
          "success",
          en
            ? `${res.deletedFiles} folders moved to Recycle Bin (${formatBytes(res.freedBytes)} freed)${skipNote}.`
            : `${res.deletedFiles} folder dipindahkan ke Recycle Bin (${formatBytes(res.freedBytes)} dibebaskan)${skipNote}.`
        );
        await handleScanDevJunk();
      } else {
        onToast(
          "error",
          res.details[0] ||
            (en
              ? "No folders could be moved to Recycle Bin."
              : "Tidak ada folder yang berhasil dipindahkan ke Recycle Bin.")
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
    <div className="space-y-4 pb-6">
      {/* Header & Underline Sub-tabs */}
      <div className="space-y-3">
        <div>
          <div className="ind-mono text-[10px] font-bold tracking-[0.12em] uppercase text-[var(--ind-muted)]">
            MYDEVICE / STORAGE &amp; CLEAN
          </div>
          <h2 className="text-[20px] font-bold text-[var(--ind-ink)] tracking-tight mt-0.5">
            Storage &amp; Cleaning Pro
          </h2>
          <p className="text-[12px] text-[var(--ind-muted)] mt-0.5">
            {en
              ? "Safe & Dev Cleaner, Visual Treemap, BLAKE3 Duplicates, File Lock Hunter & Winget App Updater"
              : "Safe & Dev Cleaner, Visual Treemap, Duplikat BLAKE3, Pemburu Pengunci File & Winget App Updater"}
          </p>
        </div>

        <div className="flex items-center gap-1 overflow-x-auto border-b border-[var(--ind-line)]">
          {(
            [
              { id: "cleaner", label: "Cleaner", icon: Sparkles },
              { id: "analyzer", label: "Treemap", icon: FolderSearch },
              { id: "duplicates", label: en ? "Duplicates" : "Duplikat", icon: Copy },
              { id: "devjunk", label: "Dev Projects", icon: Code2 },
              { id: "locks", label: en ? "File Lock" : "Pengunci File", icon: Lock },
              { id: "apps", label: "Installed Apps", icon: Package },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            const active = subTab === t.id;
            return (
              <button
                key={t.id}
                onClick={() => setSubTab(t.id)}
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
                <span>{t.label}</span>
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

      {/* SUBTAB 1: SAFE & DEV CLEANER */}
      {subTab === "cleaner" && (
        <div className="space-y-4">
          <div
            className="ind-mod p-4 border-l-[3px] flex flex-wrap items-center justify-between gap-4"
            style={{ borderLeftColor: "var(--accent-hex)" }}
          >
            <div>
              <div className="ind-head">
                {en
                  ? "Estimated selected space to clean"
                  : "Estimasi ruang yang dipilih untuk dibersihkan"}
              </div>
              <div className="flex flex-wrap items-baseline gap-2.5 mt-1">
                <span
                  className="ind-mono text-[26px] font-bold tracking-tight leading-none"
                  style={{
                    color:
                      totalSelectedCleanBytes > 0 ? "var(--accent-hex)" : "var(--ind-ink)",
                  }}
                >
                  {formatBytes(totalSelectedCleanBytes)}
                </span>
                <span className="ind-mono text-[11px] text-[var(--ind-muted)]">
                  {totalSelectedCleanItems.toLocaleString()} {en ? "items" : "item"}
                </span>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => handleScanCleaner()}
                disabled={scanningCleaner || cleaning}
                className="ind-act-btn inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[6px] ind-mono text-[11px] font-semibold cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${scanningCleaner ? "animate-spin" : ""}`} />
                {scanningCleaner
                  ? en
                    ? "Scanning..."
                    : "Memindai..."
                  : en
                  ? "Rescan"
                  : "Scan Ulang"}
              </button>
              <button
                onClick={requestRunClean}
                disabled={
                  cleaning ||
                  scanningCleaner ||
                  (totalSelectedCleanBytes === 0 && totalSelectedCleanItems === 0)
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[6px] ind-mono text-[11px] font-semibold text-white hover:brightness-110 transition cursor-pointer disabled:opacity-40"
                style={{ backgroundColor: "var(--accent-hex)" }}
              >
                {cleaning ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
                {cleaning
                  ? en
                    ? "Cleaning..."
                    : "Membersihkan..."
                  : en
                  ? "Clean Now"
                  : "Bersihkan Sekarang"}
              </button>
            </div>
          </div>

          {lastCleanResult && (
            <div
              className="ind-mod p-3.5 border-l-[3px] text-[12px] space-y-1"
              style={{
                borderLeftColor:
                  lastCleanResult.deletedFiles === 0 && lastCleanResult.skippedFiles > 0
                    ? "var(--ind-warn)"
                    : "var(--ind-ok)",
              }}
            >
              <div className="font-semibold text-[var(--ind-ink)]">
                {en
                  ? `Cleanup Result: ${formatBytes(lastCleanResult.freedBytes)} freed (${lastCleanResult.deletedFiles} files deleted, ${lastCleanResult.skippedFiles} in use/skipped)`
                  : `Hasil Pembersihan: ${formatBytes(lastCleanResult.freedBytes)} dibebaskan (${lastCleanResult.deletedFiles} file dihapus, ${lastCleanResult.skippedFiles} sedang dipakai/dilewati)`}
              </div>
              {lastCleanResult.details.map((d, i) => (
                <div key={i} className="ind-mono text-[11px] text-[var(--ind-muted)]">
                  &bull; {d}
                </div>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {categories.map((cat) => {
              const checked = !!selectedCats[cat.id];
              return (
                <div
                  key={cat.id}
                  onClick={() =>
                    setSelectedCats((prev) => ({ ...prev, [cat.id]: !prev[cat.id] }))
                  }
                  className={`ind-mod p-4 cursor-pointer transition ${
                    checked
                      ? "bg-[var(--ind-mod-2)] border-[var(--ind-line-strong)] border-l-[3px]"
                      : "hover:border-[var(--ind-line-strong)]"
                  }`}
                  style={checked ? { borderLeftColor: "var(--accent-hex)" } : undefined}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      {checked ? (
                        <CheckSquare
                          className="w-4 h-4 shrink-0 mt-0.5"
                          style={{ color: "var(--accent-hex)" }}
                        />
                      ) : (
                        <Square className="w-4 h-4 text-[var(--ind-muted)] shrink-0 mt-0.5" />
                      )}
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <h3 className="text-[13px] font-semibold text-[var(--ind-ink)]">
                            {cat.name}
                          </h3>
                          {cat.group === "developer" && (
                            <span className="ind-led-badge">
                              <LedDot color="var(--accent-hex)" />
                              DEV
                            </span>
                          )}
                          {!cat.requiresAdmin && cat.riskLevel === "Moderate" && (
                            <span className="ind-led-badge">
                              <LedDot color="var(--ind-warn)" />
                              {en ? "OPTIONAL" : "OPSIONAL"}
                            </span>
                          )}
                          {cat.requiresAdmin && (
                            <span className="ind-led-badge">
                              <LedDot color="var(--ind-warn)" />
                              ADMIN
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-[var(--ind-muted)] mt-1 leading-relaxed">
                          {cat.description}
                        </p>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="ind-mono text-[14px] font-bold text-[var(--ind-ink)]">
                        {formatBytes(cat.sizeBytes)}
                      </div>
                      <div className="ind-mono text-[10.5px] text-[var(--ind-muted)]">
                        {cat.fileCount.toLocaleString()} {en ? "items" : "item"}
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
          <div className="ind-mod p-3.5 flex flex-wrap items-center gap-2">
            <button
              onClick={goParentDir}
              title={en ? "Go to parent folder" : "Naik ke folder induk"}
              className="ind-act-btn p-2 rounded-[6px] cursor-pointer"
            >
              <ArrowUp className="w-4 h-4" />
            </button>
            <input
              type="text"
              value={analyzePath}
              onChange={(e) => setAnalyzePath(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && !analyzing && handleAnalyze()}
              placeholder={en ? "Example: C:\\Users\\Name or D:\\" : "Contoh: C:\\Users\\Nama atau D:\\"}
              className="flex-1 min-w-[220px] px-3 py-2 rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line-strong)] ind-mono text-[12px] text-[var(--ind-ink)] placeholder:text-[var(--ind-muted)] focus:outline-none focus:border-[var(--accent-hex)]"
            />
            <button
              onClick={async () => {
                const picked = await api.pickFolder(
                  analyzePath,
                  en ? "Select Folder" : "Pilih Folder"
                );
                if (picked) handleAnalyze(picked);
              }}
              className="ind-act-btn px-3.5 py-2 rounded-[6px] ind-mono text-[11px] font-semibold cursor-pointer"
            >
              {en ? "Choose Folder..." : "Pilih Folder..."}
            </button>
            <button
              onClick={() => handleAnalyze()}
              disabled={analyzing}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[6px] ind-mono text-[11px] font-semibold text-white hover:brightness-110 transition cursor-pointer disabled:opacity-40"
              style={{ backgroundColor: "var(--accent-hex)" }}
            >
              {analyzing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FolderSearch className="w-3.5 h-3.5" />
              )}
              {analyzing ? (en ? "Scanning..." : "Memindai...") : en ? "Analyze" : "Analisis"}
            </button>
          </div>

          {analysis && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="ind-mod p-3.5">
                  <div className="ind-head">{en ? "Total Size" : "Total Ukuran"}</div>
                  <div
                    className="ind-mono text-[20px] font-bold mt-1 leading-none"
                    style={{ color: "var(--accent-hex)" }}
                  >
                    {formatBytes(analysis.totalBytes)}
                  </div>
                </div>
                <div className="ind-mod p-3.5">
                  <div className="ind-head">{en ? "Files" : "Jumlah File"}</div>
                  <div className="ind-mono text-[20px] font-bold text-[var(--ind-ink)] mt-1 leading-none">
                    {analysis.totalFiles.toLocaleString()}
                  </div>
                </div>
                <div className="ind-mod p-3.5">
                  <div className="ind-head">{en ? "Folders" : "Jumlah Folder"}</div>
                  <div className="ind-mono text-[20px] font-bold text-[var(--ind-ink)] mt-1 leading-none">
                    {analysis.totalDirs.toLocaleString()}
                  </div>
                </div>
                <div className="ind-mod p-3.5">
                  <div className="ind-head">{en ? "Rust Scan Time" : "Kecepatan Rust"}</div>
                  <div
                    className="ind-mono text-[20px] font-bold mt-1 leading-none"
                    style={{ color: "var(--ind-ok)" }}
                  >
                    {formatDuration(analysis.elapsedMs, language)}
                  </div>
                </div>
              </div>

              {/* Interactive Visual Treemap */}
              <StorageTreemap
                items={analysis.topChildren}
                disabled={analyzing}
                language={language}
                onDrillDown={handleAnalyze}
              />

              <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                <div className="ind-mod p-4 space-y-3">
                  <h3 className="ind-head text-[var(--ind-ink)]">
                    {en ? "Largest Folders & Items" : "Folder & Item Terbesar"}
                  </h3>
                  <div className="space-y-2 max-h-[380px] overflow-auto pr-1">
                    {analysis.topChildren.map((item) => (
                      <div
                        key={item.path}
                        className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-3"
                      >
                        <div className="flex items-center justify-between gap-2 text-[12px]">
                          <button
                            onClick={() => item.isDir && handleAnalyze(item.path)}
                            className={`flex items-center gap-2 min-w-0 text-left transition ${
                              item.isDir
                                ? "hover:text-[var(--accent-hex)] cursor-pointer"
                                : "cursor-default"
                            }`}
                          >
                            {item.isDir ? (
                              <Folder
                                className="w-3.5 h-3.5 shrink-0"
                                style={{ color: "var(--ind-warn)" }}
                              />
                            ) : (
                              <File
                                className="w-3.5 h-3.5 shrink-0"
                                style={{ color: "var(--ind-muted)" }}
                              />
                            )}
                            <span className="font-semibold text-[var(--ind-ink)] truncate">
                              {item.name}
                            </span>
                            {item.isDir && (
                              <ChevronRight className="w-3.5 h-3.5 text-[var(--ind-muted)] shrink-0" />
                            )}
                          </button>
                          <div className="flex items-center gap-2 shrink-0">
                            <span
                              className="ind-mono font-semibold text-[11.5px]"
                              style={{ color: "var(--accent-hex)" }}
                            >
                              {formatBytes(item.sizeBytes)}
                            </span>
                            <button
                              onClick={() =>
                                api
                                  .openInExplorer(item.path)
                                  .catch((e) => onToast("error", String(e)))
                              }
                              title={en ? "Open in Explorer" : "Buka di Explorer"}
                              className="ind-act-btn p-1 rounded-[4px] cursor-pointer"
                            >
                              <FolderOpen className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                        <div className="mt-2 flex items-center gap-2">
                          <div className="flex-1 min-w-0">
                            <SegmentedBar
                              percent={Math.max(1, item.percent)}
                              segments={16}
                              height={6}
                              tone="neutral"
                              capAccent
                            />
                          </div>
                          <span className="ind-mono text-[10px] text-[var(--ind-muted)] w-11 text-right shrink-0">
                            {item.percent.toFixed(1)}%
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="ind-mod p-4 space-y-3">
                  <h3 className="ind-head text-[var(--ind-ink)]">
                    {en ? "Top 50 Largest Files" : "Top 50 File Terbesar"}
                  </h3>
                  <div className="space-y-2 max-h-[380px] overflow-auto pr-1">
                    {analysis.largestFiles.map((f) => (
                      <div
                        key={f.path}
                        className="group rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-3 flex items-center justify-between gap-2 text-[12px]"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-[var(--ind-ink)] truncate">
                            {f.name}
                          </div>
                          <div
                            className="ind-mono text-[10px] text-[var(--ind-muted)] truncate mt-0.5"
                            title={f.path}
                          >
                            {f.path}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span
                            className="ind-mono text-[11.5px] font-semibold mr-1"
                            style={{ color: "var(--ind-warn)" }}
                          >
                            {formatBytes(f.sizeBytes)}
                          </span>
                          <button
                            onClick={() =>
                              api.openInExplorer(f.path).catch((e) => onToast("error", String(e)))
                            }
                            className="ind-act-btn p-1.5 rounded-[5px] cursor-pointer"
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
                            title={en ? "Move to Recycle Bin" : "Pindah ke Recycle Bin"}
                            className="ind-act-danger p-1.5 rounded-[5px] disabled:opacity-40 cursor-pointer"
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
          <div className="ind-mod p-3.5 flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={dupPath}
              onChange={(e) => setDupPath(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && !scanningDup && handleScanDuplicates()}
              placeholder={
                en
                  ? "Folder to scan for duplicates..."
                  : "Folder yang ingin dicek duplikatnya..."
              }
              className="flex-1 min-w-[220px] px-3 py-2 rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line-strong)] ind-mono text-[12px] text-[var(--ind-ink)] placeholder:text-[var(--ind-muted)] focus:outline-none focus:border-[var(--accent-hex)]"
            />
            <div className="flex items-center gap-1.5">
              <span className="ind-head text-[9.5px]">Min KB:</span>
              <input
                type="number"
                min={1}
                step={1}
                value={minSizeKb}
                onChange={(e) => setMinSizeKb(Math.max(1, Math.floor(Number(e.target.value) || 1)))}
                className="w-20 px-2.5 py-2 rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line-strong)] ind-mono text-[12px] text-[var(--ind-ink)] focus:outline-none focus:border-[var(--accent-hex)]"
              />
            </div>
            <button
              onClick={async () => {
                const picked = await api.pickFolder(
                  dupPath,
                  en ? "Select Folder" : "Pilih Folder"
                );
                if (picked) setDupPath(picked);
              }}
              className="ind-act-btn px-3.5 py-2 rounded-[6px] ind-mono text-[11px] font-semibold cursor-pointer"
            >
              {en ? "Choose Folder..." : "Pilih Folder..."}
            </button>
            <button
              onClick={handleScanDuplicates}
              disabled={scanningDup}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[6px] ind-mono text-[11px] font-semibold text-white hover:brightness-110 transition cursor-pointer disabled:opacity-40"
              style={{ backgroundColor: "var(--accent-hex)" }}
            >
              {scanningDup ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              {scanningDup
                ? "Hashing BLAKE3..."
                : en
                ? "Find Duplicates"
                : "Cari Duplikat"}
            </button>
          </div>

          {dupResult && (
            <div className="space-y-3">
              <div
                className="ind-mod p-3.5 border-l-[3px] flex flex-wrap items-center justify-between gap-3"
                style={{
                  borderLeftColor:
                    dupResult.groups.length > 0 ? "var(--ind-warn)" : "var(--ind-ok)",
                }}
              >
                <div className="ind-mono text-[11.5px] text-[var(--ind-ink-2)]">
                  {en ? "Scanned" : "Dipindai"}{" "}
                  <strong className="text-[var(--ind-ink)]">
                    {dupResult.scannedFiles.toLocaleString()}
                  </strong>{" "}
                  {en ? "files in" : "file dalam"}{" "}
                  <strong style={{ color: "var(--ind-ok)" }}>
                    {formatDuration(dupResult.elapsedMs, language)}
                  </strong>{" "}
                  &middot; {en ? "Potential savings:" : "Potensi hemat:"}{" "}
                  <strong style={{ color: "var(--ind-warn)" }}>
                    {formatBytes(dupResult.totalWastedBytes)}
                  </strong>
                </div>
                {dupResult.groups.length > 0 && (
                  <div className="flex items-center gap-2">
                    <button
                      onClick={autoSelectDuplicateCopies}
                      className="ind-act-btn px-3 py-1.5 rounded-[6px] ind-mono text-[11px] font-semibold cursor-pointer"
                    >
                      {en ? "Auto-Select Extra Copies" : "Pilih Otomatis Salinan Ekstra"}
                    </button>
                    <button
                      disabled={trashing}
                      onClick={requestTrashSelectedDuplicates}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-[6px] ind-mono text-[11px] font-semibold text-white hover:brightness-110 transition cursor-pointer disabled:opacity-50"
                      style={{ backgroundColor: "var(--ind-bad)" }}
                    >
                      {trashing ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="w-3.5 h-3.5" />
                      )}
                      {trashing
                        ? en
                          ? "Moving..."
                          : "Memindahkan..."
                        : en
                        ? "Move to Recycle Bin"
                        : "Pindah ke Recycle Bin"}
                    </button>
                  </div>
                )}
              </div>

              <div className="space-y-3 max-h-[460px] overflow-auto pr-1">
                {dupResult.groups.map((grp) => (
                  <div key={grp.hash} className="ind-mod p-4 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="ind-mono text-[11px] text-[var(--ind-muted)]">
                        BLAKE3: {grp.hash.slice(0, 16)}...
                      </span>
                      <span className="ind-led-badge">
                        <LedDot color="var(--ind-warn)" />
                        {grp.files.length} {en ? "IDENTICAL" : "IDENTIK"} &middot;{" "}
                        {formatBytes(grp.fileSize)} / FILE
                      </span>
                    </div>
                    <div className="space-y-1.5">
                      {grp.files.map((fp, i) => {
                        const checked = !!selectedDupFiles[fp];
                        return (
                          <div
                            key={fp}
                            className="flex items-center justify-between gap-2 rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] px-3 py-2 text-[12px]"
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
                                style={{ accentColor: "var(--accent-hex)" }}
                              />
                              <span className="truncate ind-mono text-[11px] text-[var(--ind-ink)]">
                                {fp}
                              </span>
                              {i === 0 && (
                                <span className="ind-led-badge shrink-0">
                                  <LedDot color="var(--ind-ok)" />
                                  {en ? "ORIGINAL" : "UTAMA"}
                                </span>
                              )}
                            </label>
                            <button
                              onClick={() =>
                                api.openInExplorer(fp).catch((e) => onToast("error", String(e)))
                              }
                              className="ind-act-btn p-1 rounded-[4px] cursor-pointer shrink-0"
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
          <div className="ind-mod p-3.5 flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={devPath}
              onChange={(e) => setDevPath(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && !scanningDev && handleScanDevJunk()}
              placeholder={
                en
                  ? "Coding workspace folder (e.g. C:\\Projects)..."
                  : "Folder workspace coding (misal C:\\Projects)..."
              }
              className="flex-1 min-w-[220px] px-3 py-2 rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line-strong)] ind-mono text-[12px] text-[var(--ind-ink)] placeholder:text-[var(--ind-muted)] focus:outline-none focus:border-[var(--accent-hex)]"
            />
            <button
              onClick={async () => {
                const picked = await api.pickFolder(
                  devPath,
                  en ? "Select Folder" : "Pilih Folder"
                );
                if (picked) handleScanDevJunk(picked);
              }}
              className="ind-act-btn px-3.5 py-2 rounded-[6px] ind-mono text-[11px] font-semibold cursor-pointer"
            >
              {en ? "Choose Folder..." : "Pilih Folder..."}
            </button>
            <button
              onClick={() => handleScanDevJunk()}
              disabled={scanningDev}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[6px] ind-mono text-[11px] font-semibold text-white hover:brightness-110 transition cursor-pointer disabled:opacity-40"
              style={{ backgroundColor: "var(--accent-hex)" }}
            >
              {scanningDev ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Code2 className="w-3.5 h-3.5" />
              )}
              {scanningDev
                ? en
                  ? "Scanning Projects..."
                  : "Memindai Proyek..."
                : "Scan Dev Junk"}
            </button>
          </div>

          {devResult && (
            <div className="space-y-3">
              <div
                className="ind-mod p-3.5 border-l-[3px] flex flex-wrap items-center justify-between gap-3"
                style={{ borderLeftColor: "var(--accent-hex)" }}
              >
                <div className="ind-mono text-[11.5px] text-[var(--ind-ink-2)]">
                  {en ? "Found" : "Ditemukan"}{" "}
                  <strong className="text-[var(--ind-ink)]">{devResult.items.length}</strong>{" "}
                  {en ? "folders" : "folder"} (<code>node_modules</code>, Rust <code>target</code>,{" "}
                  <code>.venv</code>, <code>.next</code>) &middot; Total:{" "}
                  <strong style={{ color: "var(--accent-hex)" }}>
                    {formatBytes(devResult.totalBytes)}
                  </strong>{" "}
                  ({formatDuration(devResult.elapsedMs, language)})
                </div>
                {devResult.items.length > 0 && (
                  <button
                    disabled={trashing}
                    onClick={requestTrashSelectedDev}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-[6px] ind-mono text-[11px] font-semibold text-white hover:brightness-110 transition cursor-pointer disabled:opacity-50"
                    style={{ backgroundColor: "var(--ind-bad)" }}
                  >
                    {trashing ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Trash2 className="w-3.5 h-3.5" />
                    )}
                    {trashing
                      ? en
                        ? "Moving..."
                        : "Memindahkan..."
                      : en
                      ? "Move Selected to Recycle Bin"
                      : "Pindah Terpilih ke Recycle Bin"}
                  </button>
                )}
              </div>

              <div className="space-y-2 max-h-[440px] overflow-auto pr-1">
                {devResult.items.map((item) => (
                  <div
                    key={item.path}
                    className="ind-mod p-3.5 flex items-center justify-between gap-3 text-[12px]"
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
                        style={{ accentColor: "var(--accent-hex)" }}
                      />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-[var(--ind-ink)]">
                            {item.projectName}
                          </span>
                          <span className="ind-led-badge">
                            <LedDot color="var(--accent-hex)" />
                            {item.kind.toUpperCase()}
                          </span>
                          <span className="ind-mono text-[10.5px] text-[var(--ind-muted)]">
                            {en
                              ? `modified ${item.modifiedDaysAgo} days ago`
                              : `diubah ${item.modifiedDaysAgo} hari lalu`}
                          </span>
                        </div>
                        <div className="ind-mono text-[11px] text-[var(--ind-muted)] truncate mt-0.5">
                          {item.path}
                        </div>
                      </div>
                    </label>
                    <div className="flex items-center gap-2 shrink-0">
                      <span
                        className="ind-mono font-bold text-[12.5px]"
                        style={{ color: "var(--accent-hex)" }}
                      >
                        {formatBytes(item.sizeBytes)}
                      </span>
                      <button
                        onClick={() =>
                          api.openInExplorer(item.path).catch((e) => onToast("error", String(e)))
                        }
                        className="ind-act-btn p-1.5 rounded-[5px] cursor-pointer"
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

      {/* SUBTAB 5: FILE LOCK HUNTER (Win32 Restart Manager) */}
      {subTab === "locks" && (
        <div className="space-y-4">
          <div className="ind-mod p-4 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h3 className="text-[13px] font-bold text-[var(--ind-ink)] flex items-center gap-2">
                  <Lock className="w-4 h-4" style={{ color: "var(--accent-hex)" }} />
                  {en
                    ? "File Lock Hunter — Who is locking this file?"
                    : "Pemburu Pengunci File — Siapa yang mengunci file ini?"}
                </h3>
                <p className="text-[12px] text-[var(--ind-muted)] mt-0.5">
                  {en
                    ? "Detects which apps are blocking a file or folder from being deleted or moved using native Windows Restart Manager (< 5 ms)."
                    : "Mendeteksi aplikasi yang membuat file atau folder gagal dihapus/dipindah via native Windows Restart Manager (< 5 ms)."}
                </p>
              </div>
              <span className="ind-led-badge shrink-0">
                <LedDot color="var(--accent-hex)" />
                WIN32 NATIVE &middot; ZERO BLOAT
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={lockPath}
                onChange={(e) => setLockPath(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleScanFileLocks();
                }}
                placeholder={
                  en
                    ? "Paste or pick a file / folder path (e.g. C:\\Users\\...\\locked.pdf)"
                    : "Tempel atau pilih path file / folder (mis. C:\\Users\\...\\file.pdf)"
                }
                className="flex-1 min-w-[220px] px-3 py-2 rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line-strong)] ind-mono text-[12px] text-[var(--ind-ink)] placeholder:text-[var(--ind-muted)] focus:outline-none focus:border-[var(--accent-hex)]"
              />
              <button
                onClick={async () => {
                  const picked = await api.pickFile(
                    en ? "Select Locked File" : "Pilih File yang Terkunci"
                  );
                  if (picked) {
                    setLockPath(picked);
                    handleScanFileLocks(picked);
                  }
                }}
                className="ind-act-btn inline-flex items-center gap-1.5 px-3 py-2 rounded-[6px] ind-mono text-[11px] font-semibold cursor-pointer"
              >
                <File className="w-3.5 h-3.5" />
                {en ? "Pick File" : "Pilih File"}
              </button>
              <button
                onClick={async () => {
                  const picked = await api.pickFolder(
                    lockPath || undefined,
                    en ? "Select Locked Folder" : "Pilih Folder yang Terkunci"
                  );
                  if (picked) {
                    setLockPath(picked);
                    handleScanFileLocks(picked);
                  }
                }}
                className="ind-act-btn inline-flex items-center gap-1.5 px-3 py-2 rounded-[6px] ind-mono text-[11px] font-semibold cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                {en ? "Pick Folder" : "Pilih Folder"}
              </button>
              <button
                onClick={() => handleScanFileLocks()}
                disabled={scanningLocks}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[6px] ind-mono text-[11px] font-semibold text-white hover:brightness-110 transition cursor-pointer disabled:opacity-40"
                style={{ backgroundColor: "var(--accent-hex)" }}
              >
                {scanningLocks ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Search className="w-3.5 h-3.5" />
                )}
                {scanningLocks
                  ? en
                    ? "Checking..."
                    : "Memeriksa..."
                  : en
                  ? "Check Locks"
                  : "Cek Pengunci"}
              </button>
            </div>
          </div>

          {lockReport && (
            <div className="space-y-3">
              <div className="ind-mod p-3.5 flex flex-wrap items-center justify-between gap-3 text-[12px]">
                <div className="space-y-0.5 min-w-0">
                  <div className="ind-mono font-semibold text-[var(--ind-ink)] truncate">
                    {lockReport.targetPath}
                  </div>
                  <div className="ind-mono text-[11px] text-[var(--ind-muted)]">
                    {en
                      ? `Scanned ${lockReport.scannedFiles} file(s) in ${lockReport.elapsedMs} ms`
                      : `Memindai ${lockReport.scannedFiles} file dalam ${lockReport.elapsedMs} ms`}
                    {lockReport.truncated
                      ? en
                        ? " (first 256 files checked for speed)"
                        : " (256 file pertama dicek demi kecepatan)"
                      : ""}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    onClick={() =>
                      api
                        .openInExplorer(lockReport.targetPath)
                        .catch((e) => onToast("error", String(e)))
                    }
                    className="ind-act-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] ind-mono text-[11px] font-semibold cursor-pointer"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    {en ? "Open Path" : "Buka Lokasi"}
                  </button>
                  <button
                    onClick={() => handleScanFileLocks(lockReport.targetPath)}
                    disabled={scanningLocks}
                    className="ind-act-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] ind-mono text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${scanningLocks ? "animate-spin" : ""}`} />
                    {en ? "Re-check" : "Cek Ulang"}
                  </button>
                </div>
              </div>

              {lockReport.lockers.length === 0 ? (
                <div
                  className="ind-mod p-4 border-l-[3px] flex items-center gap-3"
                  style={{ borderLeftColor: "var(--ind-ok)" }}
                >
                  <Unlock className="w-5 h-5 shrink-0" style={{ color: "var(--ind-ok)" }} />
                  <div>
                    <div className="text-[13px] font-bold text-[var(--ind-ink)]">
                      {en ? "No Active File Locks Found" : "Tidak Ada Proses yang Mengunci"}
                    </div>
                    <p className="text-[12px] text-[var(--ind-muted)] mt-0.5">
                      {en
                        ? "This file or folder is currently free and can be moved, renamed, or deleted safely."
                        : "File atau folder ini sedang bebas dan aman untuk dipindah, diubah nama, atau dihapus."}
                    </p>
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  {lockReport.lockers.map((proc) => (
                    <div
                      key={proc.pid}
                      className="group ind-mod p-4 border-l-[3px] flex flex-wrap items-center justify-between gap-3"
                      style={{
                        borderLeftColor: proc.isCritical ? "var(--ind-bad)" : "var(--ind-warn)",
                      }}
                    >
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[13px] font-bold text-[var(--ind-ink)]">
                            {proc.appName}
                          </span>
                          <span className="ind-led-badge">
                            {proc.name.toUpperCase()} &middot; PID {proc.pid}
                          </span>
                          <span className="ind-led-badge">
                            <LedDot color="var(--accent-hex)" />
                            {proc.appType.toUpperCase()}
                          </span>
                          {proc.isCritical && (
                            <span className="ind-led-badge">
                              <LedDot color="var(--ind-warn)" />
                              {en ? "PROTECTED SYSTEM" : "SISTEM KRITIS"}
                            </span>
                          )}
                        </div>
                        {proc.exePath && (
                          <div className="ind-mono text-[11px] text-[var(--ind-muted)] truncate">
                            {proc.exePath}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {proc.exePath && (
                          <button
                            onClick={() =>
                              api
                                .openInExplorer(proc.exePath)
                                .catch((e) => onToast("error", String(e)))
                            }
                            title={en ? "Open executable location" : "Buka lokasi program"}
                            className="ind-act-btn p-1.5 rounded-[5px] cursor-pointer"
                          >
                            <FolderOpen className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          disabled={proc.isCritical}
                          onClick={() => setConfirmKillLocker(proc)}
                          title={
                            proc.isCritical
                              ? en
                                ? "Critical Windows system process cannot be terminated here"
                                : "Proses sistem kritis Windows tidak boleh dihentikan dari sini"
                              : en
                              ? "Terminate this locking process"
                              : "Tutup proses pengunci ini"
                          }
                          className="ind-act-danger inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] ind-mono text-[11px] font-semibold disabled:opacity-35 cursor-pointer"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          {en ? "Unlock (End Process)" : "Buka Kunci (Tutup)"}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* SUBTAB 6: INSTALLED APPS MANAGER + 1-CLICK WINGET UPDATER */}
      {subTab === "apps" && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-3.5 h-3.5 text-[var(--ind-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={appSearch}
                onChange={(e) => setAppSearch(e.target.value)}
                placeholder={
                  en
                    ? "Search installed apps or publisher..."
                    : "Cari aplikasi terpasang atau penerbit..."
                }
                className="w-full pl-9 pr-3 py-2 rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line-strong)] ind-mono text-[12px] text-[var(--ind-ink)] placeholder:text-[var(--ind-muted)] focus:outline-none focus:border-[var(--accent-hex)]"
              />
            </div>
            <button
              onClick={handleCheckWingetUpdates}
              disabled={checkingWinget || batchUpdatingWinget}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[6px] ind-mono text-[11px] font-semibold text-white hover:brightness-110 transition cursor-pointer disabled:opacity-40"
              style={{ backgroundColor: "var(--accent-hex)" }}
            >
              {checkingWinget ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              {checkingWinget
                ? en
                  ? "Checking Winget..."
                  : "Mengecek Winget..."
                : en
                ? "Check Updates (Winget)"
                : "Cek Update (Winget)"}
            </button>
            <button
              onClick={loadInstalledApps}
              className="ind-act-btn inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[6px] ind-mono text-[11px] font-semibold cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingApps ? "animate-spin" : ""}`} />
              Refresh ({filteredApps.length})
            </button>
          </div>

          {/* Winget Outdated Apps Panel (Lazy — appears after clicking Check Updates) */}
          {wingetList && (
            <div
              className="ind-mod p-4 space-y-3 border-l-[3px]"
              style={{
                borderLeftColor: !wingetList.wingetAvailable
                  ? "var(--ind-warn)"
                  : wingetList.apps.length === 0
                  ? "var(--ind-ok)"
                  : "var(--accent-hex)",
              }}
            >
              {!wingetList.wingetAvailable ? (
                <div className="flex flex-wrap items-center justify-between gap-3 text-[12px]">
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle
                      className="w-4 h-4 shrink-0 mt-0.5"
                      style={{ color: "var(--ind-warn)" }}
                    />
                    <div>
                      <div className="font-bold text-[var(--ind-ink)]">
                        {en ? "Winget Not Found" : "Winget Belum Terpasang"}
                      </div>
                      <p className="text-[var(--ind-muted)] mt-0.5">{wingetList.message}</p>
                    </div>
                  </div>
                  <button
                    onClick={() =>
                      api
                        .openExternalUrl("https://apps.microsoft.com/detail/9NBLGGH4NNS1")
                        .catch((e) => onToast("error", String(e)))
                    }
                    className="ind-act-btn px-3 py-1.5 rounded-[6px] ind-mono text-[11px] font-semibold cursor-pointer"
                  >
                    {en ? "Get App Installer" : "Pasang App Installer"}
                  </button>
                </div>
              ) : wingetList.apps.length === 0 ? (
                <div className="flex flex-wrap items-center justify-between gap-3 text-[12px]">
                  <div className="flex items-center gap-2 font-semibold text-[var(--ind-ink)]">
                    <CheckCircle2 className="w-4 h-4 shrink-0" style={{ color: "var(--ind-ok)" }} />
                    <span>{wingetList.message}</span>
                  </div>
                  <span className="ind-mono text-[11px] text-[var(--ind-muted)]">
                    winget {wingetList.wingetVersion} &middot;{" "}
                    {formatDuration(wingetList.elapsedMs, language)}
                  </span>
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-[13px] font-bold text-[var(--ind-ink)] flex flex-wrap items-center gap-2">
                        <Download className="w-4 h-4" style={{ color: "var(--accent-hex)" }} />
                        {en
                          ? `${wingetList.apps.length} App Updates Available`
                          : `${wingetList.apps.length} Pembaruan Aplikasi Tersedia`}
                        <span className="ind-mono text-[10.5px] text-[var(--ind-muted)] font-normal">
                          winget {wingetList.wingetVersion}
                        </span>
                      </div>
                      <p className="text-[11px] text-[var(--ind-muted)] mt-0.5">
                        {en
                          ? "Official silent updates via Windows Package Manager (Winget). Close apps before updating them."
                          : "Update resmi otomatis lewat Windows Package Manager (Winget). Tutup aplikasi terkait sebelum update."}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        disabled={
                          batchUpdatingWinget ||
                          !!updatingWingetId ||
                          wingetList.apps.every((a) => !!wingetStatusMap[a.id]?.ok)
                        }
                        onClick={() => {
                          const pending = wingetList.apps.filter((a) => !wingetStatusMap[a.id]?.ok);
                          const allPendingChecked =
                            pending.length > 0 && pending.every((a) => selectedWingetIds[a.id]);
                          const next: Record<string, boolean> = {};
                          wingetList.apps.forEach((a) => {
                            next[a.id] = !allPendingChecked && !wingetStatusMap[a.id]?.ok;
                          });
                          setSelectedWingetIds(next);
                        }}
                        className="ind-act-btn px-3 py-1.5 rounded-[6px] ind-mono text-[11px] font-semibold disabled:opacity-50 cursor-pointer"
                      >
                        {(() => {
                          const pending = wingetList.apps.filter((a) => !wingetStatusMap[a.id]?.ok);
                          const allPendingChecked =
                            pending.length > 0 && pending.every((a) => selectedWingetIds[a.id]);
                          return allPendingChecked
                            ? en
                              ? "Unselect All"
                              : "Batal Pilih"
                            : en
                            ? "Select All"
                            : "Pilih Semua";
                        })()}
                      </button>
                      <button
                        disabled={batchUpdatingWinget || !!updatingWingetId}
                        onClick={handleUpgradeSelectedWinget}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-[6px] ind-mono text-[11px] font-semibold text-white hover:brightness-110 transition disabled:opacity-50 cursor-pointer"
                        style={{ backgroundColor: "var(--accent-hex)" }}
                      >
                        {batchUpdatingWinget ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Download className="w-3.5 h-3.5" />
                        )}
                        {batchUpdatingWinget
                          ? en
                            ? `Updating ${updatingWingetId ?? ""}...`
                            : `Memperbarui ${updatingWingetId ?? ""}...`
                          : en
                          ? `Update Selected (${
                              wingetList.apps.filter(
                                (a) => selectedWingetIds[a.id] && !wingetStatusMap[a.id]?.ok
                              ).length
                            })`
                          : `Update Terpilih (${
                              wingetList.apps.filter(
                                (a) => selectedWingetIds[a.id] && !wingetStatusMap[a.id]?.ok
                              ).length
                            })`}
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1.5 max-h-[280px] overflow-auto pr-1">
                    {wingetList.apps.map((pkg) => {
                      const status = wingetStatusMap[pkg.id];
                      const isUpdating = updatingWingetId === pkg.id;
                      return (
                        <div
                          key={pkg.id}
                          className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-[12px]"
                        >
                          <label className="flex items-center gap-2.5 min-w-0 flex-1 cursor-pointer">
                            <input
                              type="checkbox"
                              disabled={batchUpdatingWinget || !!status?.ok}
                              checked={!!selectedWingetIds[pkg.id] && !status?.ok}
                              onChange={(e) =>
                                setSelectedWingetIds((prev) => ({
                                  ...prev,
                                  [pkg.id]: e.target.checked,
                                }))
                              }
                              style={{ accentColor: "var(--accent-hex)" }}
                            />
                            <div className="min-w-0">
                              <div className="font-semibold text-[var(--ind-ink)] truncate">
                                {pkg.name}
                              </div>
                              <div className="ind-mono text-[10px] text-[var(--ind-muted)] truncate">
                                {pkg.id} &middot; {pkg.source}
                              </div>
                              {status && (
                                <div
                                  className="text-[10.5px] mt-0.5 font-medium"
                                  style={{
                                    color: status.ok ? "var(--ind-ok)" : "var(--ind-bad)",
                                  }}
                                >
                                  {status.message}
                                </div>
                              )}
                            </div>
                          </label>

                          <div className="flex items-center gap-2.5 shrink-0">
                            <span className="ind-mono text-[11px] text-[var(--ind-muted)]">
                              {pkg.installedVersion}{" "}
                              <span style={{ color: "var(--accent-hex)" }} className="font-bold">
                                &rarr;
                              </span>{" "}
                              <span style={{ color: "var(--ind-ok)" }} className="font-semibold">
                                {pkg.availableVersion}
                              </span>
                            </span>
                            {status?.ok ? (
                              <span className="ind-led-badge">
                                <LedDot color="var(--ind-ok)" />
                                {en ? "UPDATED" : "SELESAI"}
                              </span>
                            ) : (
                              <button
                                disabled={batchUpdatingWinget || !!updatingWingetId}
                                onClick={() => handleUpgradeSingleWinget(pkg.id, pkg.name)}
                                className="ind-act-btn inline-flex items-center gap-1 px-2.5 py-1 rounded-[5px] ind-mono text-[11px] font-semibold disabled:opacity-40 cursor-pointer"
                              >
                                {isUpdating ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Download className="w-3 h-3" />
                                )}
                                {isUpdating
                                  ? en
                                    ? "Updating..."
                                    : "Proses..."
                                  : "Update"}
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          )}

          <div className="ind-mod overflow-hidden">
            <div className="overflow-auto max-h-[520px]">
              <table className="w-full text-left border-collapse text-[12px]">
                <thead className="sticky top-0 bg-[var(--ind-rail)] border-b border-[var(--ind-line)] ind-head">
                  <tr>
                    <th className="py-2.5 px-4">{en ? "Application" : "Aplikasi"}</th>
                    <th className="py-2.5 px-3">{en ? "Version" : "Versi"}</th>
                    <th className="py-2.5 px-3 text-right">{en ? "Est. Size" : "Estimasi Ukuran"}</th>
                    <th className="py-2.5 px-4 text-right">{en ? "Action" : "Aksi"}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--ind-line)]">
                  {filteredApps.map((app, i) => (
                    <tr
                      key={`${app.name}-${i}`}
                      className="group hover:bg-[var(--ind-mod-2)] transition-colors"
                    >
                      <td className="py-2.5 px-4 max-w-[340px]">
                        <div className="font-semibold text-[var(--ind-ink)] truncate">
                          {app.name}
                        </div>
                        <div className="text-[10.5px] text-[var(--ind-muted)] truncate">
                          {app.publisher || "Unknown Publisher"}
                          {app.installDate ? ` • ${app.installDate}` : ""}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 ind-mono text-[11px] text-[var(--ind-muted)]">
                        {app.version || "-"}
                      </td>
                      <td
                        className="py-2.5 px-3 text-right ind-mono text-[11.5px] font-semibold"
                        style={{ color: "var(--accent-hex)" }}
                      >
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
                              title={en ? "Open installation folder" : "Buka folder instalasi"}
                              className="ind-act-btn p-1.5 rounded-[5px] cursor-pointer"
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
                            className="ind-act-danger px-2.5 py-1.5 rounded-[5px] ind-mono text-[10.5px] font-semibold disabled:opacity-35 cursor-pointer"
                          >
                            {uninstallingApp === app.name
                              ? en
                                ? "Opening..."
                                : "Membuka..."
                              : "Uninstall"}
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

      {/* Confirm Terminate Locking Process Modal */}
      {confirmKillLocker && (
        <div
          onClick={() => !killingLocker && setConfirmKillLocker(null)}
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md ind-mod border-[var(--ind-line-strong)] border-l-[3px] p-5 shadow-2xl space-y-3"
            style={{ borderLeftColor: "var(--ind-bad)" }}
          >
            <h3 className="text-[15px] font-bold text-[var(--ind-ink)] flex items-center gap-2">
              <AlertTriangle className="w-4 h-4" style={{ color: "var(--ind-bad)" }} />
              {en ? "End Locking Process?" : "Tutup Proses Pengunci?"}
            </h3>
            <p className="text-[12px] text-[var(--ind-ink-2)] leading-relaxed">
              {en ? (
                <>
                  Process <strong className="text-[var(--ind-ink)]">{confirmKillLocker.appName}</strong> (
                  <code className="ind-mono" style={{ color: "var(--accent-hex)" }}>
                    PID {confirmKillLocker.pid}
                  </code>
                  ) will be closed so the file lock is released. Make sure any unsaved work in that
                  app is saved.
                </>
              ) : (
                <>
                  Proses <strong className="text-[var(--ind-ink)]">{confirmKillLocker.appName}</strong> (
                  <code className="ind-mono" style={{ color: "var(--accent-hex)" }}>
                    PID {confirmKillLocker.pid}
                  </code>
                  ) akan ditutup agar kunci file terlepas. Pastikan pekerjaan penting di aplikasi
                  tersebut sudah disimpan.
                </>
              )}
            </p>
            {confirmKillLocker.exePath && (
              <div className="ind-mono text-[11px] text-[var(--ind-muted)] bg-[var(--ind-rail)] border border-[var(--ind-line)] rounded-[6px] p-2.5 break-all">
                {confirmKillLocker.exePath}
              </div>
            )}
            <div className="pt-2 flex justify-end gap-2">
              <button
                disabled={killingLocker}
                onClick={() => setConfirmKillLocker(null)}
                className="ind-act-btn px-3.5 py-2 rounded-[6px] ind-mono text-[11px] font-semibold disabled:opacity-50 cursor-pointer"
              >
                {en ? "Cancel" : "Batal"}
              </button>
              <button
                disabled={killingLocker}
                onClick={() => handleKillLockerProcess(confirmKillLocker)}
                className="px-3.5 py-2 rounded-[6px] ind-mono text-[11px] font-semibold text-white hover:brightness-110 transition disabled:opacity-50 cursor-pointer"
                style={{ backgroundColor: "var(--ind-bad)" }}
              >
                {killingLocker
                  ? en
                    ? "Closing..."
                    : "Menutup..."
                  : en
                  ? "End Process & Unlock"
                  : "Tutup Proses & Buka Kunci"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Move Single Large File to Recycle Bin Modal */}
      {confirmTrashFile && (
        <div
          onClick={() => !trashing && setConfirmTrashFile(null)}
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md ind-mod border-[var(--ind-line-strong)] border-l-[3px] p-5 shadow-2xl space-y-3"
            style={{ borderLeftColor: "var(--ind-bad)" }}
          >
            <h3 className="text-[15px] font-bold text-[var(--ind-ink)]">
              {en ? "Move File to Recycle Bin?" : "Pindahkan File ke Recycle Bin?"}
            </h3>
            <p className="text-[12px] text-[var(--ind-ink-2)] leading-relaxed">
              {en ? (
                <>
                  File <strong className="text-[var(--ind-ink)]">{confirmTrashFile.name}</strong> (
                  <strong style={{ color: "var(--ind-warn)" }}>
                    {formatBytes(confirmTrashFile.sizeBytes)}
                  </strong>
                  ) will be moved to the Windows Recycle Bin (can still be restored if needed).
                </>
              ) : (
                <>
                  File <strong className="text-[var(--ind-ink)]">{confirmTrashFile.name}</strong> (
                  <strong style={{ color: "var(--ind-warn)" }}>
                    {formatBytes(confirmTrashFile.sizeBytes)}
                  </strong>
                  ) akan dipindahkan ke Windows Recycle Bin (masih bisa dipulihkan jika perlu).
                </>
              )}
            </p>
            <div className="ind-mono text-[11px] text-[var(--ind-muted)] bg-[var(--ind-rail)] border border-[var(--ind-line)] rounded-[6px] p-2.5 break-all">
              {confirmTrashFile.path}
            </div>
            <div className="pt-2 flex justify-end gap-2">
              <button
                disabled={trashing}
                onClick={() => setConfirmTrashFile(null)}
                className="ind-act-btn px-3.5 py-2 rounded-[6px] ind-mono text-[11px] font-semibold disabled:opacity-50 cursor-pointer"
              >
                {en ? "Cancel" : "Batal"}
              </button>
              <button
                disabled={trashing}
                onClick={() => handleTrashSingleFile(confirmTrashFile.path)}
                className="px-3.5 py-2 rounded-[6px] ind-mono text-[11px] font-semibold text-white hover:brightness-110 transition disabled:opacity-50 cursor-pointer"
                style={{ backgroundColor: "var(--ind-bad)" }}
              >
                {trashing
                  ? en
                    ? "Moving..."
                    : "Memindahkan..."
                  : en
                  ? "Move to Recycle Bin"
                  : "Pindah ke Recycle Bin"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Safe Cleaner Run Modal */}
      {confirmClean && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
          onClick={() => !cleaning && setConfirmClean(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-[8px] bg-[var(--ind-bg)] border border-[var(--ind-line-strong)] border-l-[3px] p-5 space-y-3.5 shadow-2xl"
            style={{
              borderLeftColor: confirmClean.hasRecycleBin ? "var(--ind-bad)" : "var(--accent-hex)",
            }}
          >
            <h3 className="text-[15px] font-bold text-[var(--ind-ink)]">
              {en ? "Confirm Storage Cleanup" : "Konfirmasi Pembersihan Storage"}
            </h3>
            <p className="text-[12px] text-[var(--ind-ink-2)] leading-relaxed">
              {en ? (
                <>
                  Clean <strong className="text-[var(--ind-ink)]">{confirmClean.ids.length}</strong>{" "}
                  selected categories (est.{" "}
                  <strong className="ind-mono" style={{ color: "var(--accent-hex)" }}>
                    {formatBytes(confirmClean.totalBytes)}
                  </strong>
                  )?
                </>
              ) : (
                <>
                  Bersihkan <strong className="text-[var(--ind-ink)]">{confirmClean.ids.length}</strong>{" "}
                  kategori terpilih (est.{" "}
                  <strong className="ind-mono" style={{ color: "var(--accent-hex)" }}>
                    {formatBytes(confirmClean.totalBytes)}
                  </strong>
                  )?
                </>
              )}
            </p>
            <div className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-2.5 flex flex-wrap gap-1.5">
              {confirmClean.labels.map((lbl) => (
                <span key={lbl} className="ind-led-badge">
                  {lbl}
                </span>
              ))}
            </div>
            {confirmClean.hasRecycleBin && (
              <div
                className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] border-l-[3px] p-3 text-[11.5px] font-medium text-[var(--ind-ink)]"
                style={{ borderLeftColor: "var(--ind-bad)" }}
              >
                {en
                  ? "Warning: Windows Recycle Bin contents will be PERMANENTLY deleted and cannot be undone!"
                  : "Peringatan: Isi Windows Recycle Bin akan dihapus PERMANEN dan tidak bisa dikembalikan!"}
              </div>
            )}
            {confirmClean.hasDevCache && (
              <div
                className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] border-l-[3px] p-3 text-[11.5px] text-[var(--ind-ink-2)]"
                style={{ borderLeftColor: "var(--ind-warn)" }}
              >
                {en
                  ? "Note: Developer package caches will be re-downloaded automatically when you build projects again."
                  : "Catatan: Cache paket developer akan diunduh ulang otomatis saat kamu melakukan build proyek nanti."}
              </div>
            )}
            <div className="pt-1 flex justify-end gap-2">
              <button
                type="button"
                disabled={cleaning}
                onClick={() => setConfirmClean(null)}
                className="ind-act-btn px-3.5 py-2 rounded-[6px] ind-mono text-[11px] font-semibold disabled:opacity-50 cursor-pointer"
              >
                {en ? "Cancel" : "Batal"}
              </button>
              <button
                type="button"
                disabled={cleaning}
                onClick={() => handleRunClean(confirmClean.ids)}
                className="px-3.5 py-2 rounded-[6px] ind-mono text-[11px] font-bold text-white hover:brightness-110 transition disabled:opacity-50 cursor-pointer"
                style={{
                  backgroundColor: confirmClean.hasRecycleBin
                    ? "var(--ind-bad)"
                    : "var(--accent-hex)",
                }}
              >
                {cleaning
                  ? en
                    ? "Cleaning..."
                    : "Membersihkan..."
                  : en
                  ? "Clean Now"
                  : "Bersihkan Sekarang"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Bulk Move to Recycle Bin (Duplicates / Dev Projects) */}
      {confirmBulkTrash && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
          onClick={() => !trashing && setConfirmBulkTrash(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-[8px] bg-[var(--ind-bg)] border border-[var(--ind-line-strong)] border-l-[3px] p-5 space-y-3.5 shadow-2xl"
            style={{ borderLeftColor: "var(--ind-warn)" }}
          >
            <h3 className="text-[15px] font-bold text-[var(--ind-ink)]">
              {confirmBulkTrash.kind === "duplicates"
                ? en
                  ? "Move Duplicate Files to Recycle Bin?"
                  : "Pindahkan File Duplikat ke Recycle Bin?"
                : en
                ? "Move Project Folders to Recycle Bin?"
                : "Pindahkan Folder Proyek ke Recycle Bin?"}
            </h3>
            <p className="text-[12px] text-[var(--ind-ink-2)] leading-relaxed">
              {en ? (
                <>
                  Move <strong className="text-[var(--ind-ink)]">{confirmBulkTrash.paths.length}</strong>{" "}
                  selected item(s) (~
                  <strong className="ind-mono" style={{ color: "var(--accent-hex)" }}>
                    {formatBytes(confirmBulkTrash.totalBytes)}
                  </strong>
                  ) to the Windows Recycle Bin?
                </>
              ) : (
                <>
                  Pindahkan{" "}
                  <strong className="text-[var(--ind-ink)]">{confirmBulkTrash.paths.length}</strong>{" "}
                  item terpilih (~
                  <strong className="ind-mono" style={{ color: "var(--accent-hex)" }}>
                    {formatBytes(confirmBulkTrash.totalBytes)}
                  </strong>
                  ) ke Windows Recycle Bin?
                </>
              )}
            </p>
            <div
              className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] border-l-[3px] p-3 text-[11.5px] text-[var(--ind-ink-2)]"
              style={{ borderLeftColor: "var(--ind-ok)" }}
            >
              {en
                ? "Safe: items are moved to the Recycle Bin and can be restored anytime."
                : "Aman: item dipindahkan ke Recycle Bin (bisa dipulihkan kapan saja)."}
            </div>
            <div className="pt-1 flex justify-end gap-2">
              <button
                type="button"
                disabled={trashing}
                onClick={() => setConfirmBulkTrash(null)}
                className="ind-act-btn px-3.5 py-2 rounded-[6px] ind-mono text-[11px] font-semibold disabled:opacity-50 cursor-pointer"
              >
                {en ? "Cancel" : "Batal"}
              </button>
              <button
                type="button"
                disabled={trashing}
                onClick={() =>
                  confirmBulkTrash.kind === "duplicates"
                    ? handleTrashSelectedDuplicates(confirmBulkTrash.paths)
                    : handleTrashSelectedDev(confirmBulkTrash.paths)
                }
                className="px-3.5 py-2 rounded-[6px] ind-mono text-[11px] font-bold text-white hover:brightness-110 transition disabled:opacity-50 cursor-pointer"
                style={{ backgroundColor: "var(--ind-bad)" }}
              >
                {trashing
                  ? en
                    ? "Moving..."
                    : "Memindahkan..."
                  : en
                  ? "Move to Recycle Bin"
                  : "Pindah ke Recycle Bin"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
