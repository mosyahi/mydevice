import React, { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  FileSearch,
  FolderOpen,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { api } from "../api";
import type { AppLanguage, DefenderScanResult } from "../types";

interface DefenderScanCardProps {
  language: AppLanguage;
  onToast: (type: "success" | "error" | "info", text: string) => void;
}

export const DefenderScanCard: React.FC<DefenderScanCardProps> = ({ language, onToast }) => {
  const en = language === "en";
  const [targetPath, setTargetPath] = useState("");
  const [scanning, setScanning] = useState(false);
  const [updatingSig, setUpdatingSig] = useState(false);
  const [result, setResult] = useState<DefenderScanResult | null>(null);

  const handlePickFolder = async () => {
    try {
      const picked = await api.pickFolder(
        undefined,
        en ? "Select Folder or USB Drive to Scan" : "Pilih Folder atau Flashdisk USB"
      );
      if (picked) setTargetPath(picked);
    } catch {
      // ignore cancel
    }
  };

  const handlePickFile = async () => {
    try {
      const picked = await api.pickFile(
        en ? "Select File to Scan with Defender" : "Pilih File untuk Dipindai Defender"
      );
      if (picked) setTargetPath(picked);
    } catch {
      // ignore cancel
    }
  };

  const handleRunScan = async () => {
    const clean = targetPath.trim();
    if (!clean) {
      onToast(
        "info",
        en
          ? "Choose a folder, file, or USB drive first."
          : "Pilih folder, file, atau flashdisk USB terlebih dahulu."
      );
      return;
    }
    setScanning(true);
    try {
      const res = await api.runDefenderCustomScan(clean);
      setResult(res);
      onToast(
        res.status === "threat" ? "error" : res.status === "clean" ? "success" : "info",
        res.summary
      );
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setScanning(false);
    }
  };

  const handleUpdateDefinitions = async () => {
    setUpdatingSig(true);
    try {
      const res = await api.runDefenderSignatureUpdate();
      onToast(res.ok ? "success" : "error", res.message);
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setUpdatingSig(false);
    }
  };

  return (
    <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-5 space-y-3.5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-slate-100 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            {en
              ? "Windows Defender Custom Scan (Folder / File / USB)"
              : "Pindai Kustom Windows Defender (Folder / File / USB)"}
          </h3>
          <p className="text-[11px] text-slate-400 mt-0.5">
            {en
              ? "Runs official MpCmdRun.exe directly (zero cmd.exe, blocks UNC paths & symlinks)."
              : "Menjalankan MpCmdRun.exe resmi secara langsung (tanpa cmd.exe, menolak path UNC & symlink)."}
          </p>
        </div>
        <button
          type="button"
          disabled={updatingSig}
          onClick={handleUpdateDefinitions}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-50 border border-slate-700 text-xs font-semibold text-slate-200 cursor-pointer transition"
        >
          {updatingSig ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <RefreshCw className="w-3.5 h-3.5" />
          )}
          {updatingSig
            ? en
              ? "Updating..."
              : "Memperbarui..."
            : en
            ? "Update Definitions"
            : "Update Definisi Virus"}
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <input
          type="text"
          value={targetPath}
          onChange={(e) => setTargetPath(e.target.value)}
          placeholder={
            en
              ? "e.g. D:\\Downloads or E:\\ (USB drive)"
              : "contoh: D:\\Downloads atau E:\\ (flashdisk USB)"
          }
          className="flex-1 min-w-[220px] rounded-xl bg-slate-950 border border-slate-800 focus:border-cyan-500 outline-none px-3 py-2 text-xs font-mono text-slate-100"
        />
        <button
          type="button"
          onClick={handlePickFolder}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-200 cursor-pointer transition"
        >
          <FolderOpen className="w-3.5 h-3.5" />
          {en ? "Folder / USB" : "Pilih Folder"}
        </button>
        <button
          type="button"
          onClick={handlePickFile}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-200 cursor-pointer transition"
        >
          <FileSearch className="w-3.5 h-3.5" />
          {en ? "File" : "Pilih File"}
        </button>
        <button
          type="button"
          disabled={scanning}
          onClick={handleRunScan}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-xs font-semibold text-white cursor-pointer transition"
        >
          {scanning ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <ShieldCheck className="w-3.5 h-3.5" />
          )}
          {scanning ? (en ? "Scanning..." : "Memindai...") : en ? "Scan Target" : "Pindai Target"}
        </button>
      </div>

      {result && (
        <div
          className={`rounded-xl border p-3.5 text-xs space-y-1.5 ${
            result.status === "clean"
              ? "bg-emerald-500/10 border-emerald-500/35 text-emerald-200"
              : result.status === "threat"
              ? "bg-rose-500/10 border-rose-500/40 text-rose-200"
              : "bg-amber-500/10 border-amber-500/35 text-amber-200"
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold">
              {result.status === "clean" ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              ) : result.status === "threat" ? (
                <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
              )}
              <span>{result.summary}</span>
            </div>
            <span className="font-mono text-[10px] opacity-80">
              {(result.durationMs / 1000).toFixed(1)} s
              {result.threatsFound > 0
                ? ` • ${result.threatsFound} ${en ? "threat(s)" : "ancaman"}`
                : ""}
            </span>
          </div>
          <div className="font-mono text-[10.5px] opacity-75 break-all">
            {en ? "Target" : "Target"}: {result.targetPath}
          </div>
          {result.detail && result.status !== "clean" && (
            <pre className="mt-1 p-2 rounded-lg bg-slate-950/60 border border-slate-800/80 text-[10px] font-mono text-slate-300 whitespace-pre-wrap break-all max-h-28 overflow-y-auto">
              {result.detail}
            </pre>
          )}
        </div>
      )}
    </div>
  );
};
