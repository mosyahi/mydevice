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
    <div className="ind-mod p-4 space-y-3.5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="ind-head text-[var(--ind-ink)] flex items-center gap-2">
            <ShieldCheck className="w-4 h-4" style={{ color: "var(--ind-ok)" }} />
            {en
              ? "Windows Defender Custom Scan (Folder / File / USB)"
              : "Pindai Kustom Windows Defender (Folder / File / USB)"}
          </h3>
          <p className="text-[11px] text-[var(--ind-muted)] mt-0.5">
            {en
              ? "Runs official MpCmdRun.exe directly (zero cmd.exe, blocks UNC paths & symlinks)."
              : "Menjalankan MpCmdRun.exe resmi secara langsung (tanpa cmd.exe, menolak path UNC & symlink)."}
          </p>
        </div>
        <button
          type="button"
          disabled={updatingSig}
          onClick={handleUpdateDefinitions}
          className="ind-act-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] ind-mono text-[11px] font-semibold disabled:opacity-50 cursor-pointer"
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
          className="flex-1 min-w-[220px] rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line-strong)] focus:border-[var(--accent-hex)] outline-none px-3 py-2 ind-mono text-[12px] text-[var(--ind-ink)] placeholder:text-[var(--ind-muted)]"
        />
        <button
          type="button"
          onClick={handlePickFolder}
          className="ind-act-btn inline-flex items-center gap-1.5 px-3 py-2 rounded-[6px] ind-mono text-[11px] font-semibold cursor-pointer"
        >
          <FolderOpen className="w-3.5 h-3.5" />
          {en ? "Folder / USB" : "Pilih Folder"}
        </button>
        <button
          type="button"
          onClick={handlePickFile}
          className="ind-act-btn inline-flex items-center gap-1.5 px-3 py-2 rounded-[6px] ind-mono text-[11px] font-semibold cursor-pointer"
        >
          <FileSearch className="w-3.5 h-3.5" />
          {en ? "File" : "Pilih File"}
        </button>
        <button
          type="button"
          disabled={scanning}
          onClick={handleRunScan}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[6px] ind-mono text-[11px] font-semibold text-white hover:brightness-110 transition disabled:opacity-40 cursor-pointer"
          style={{ backgroundColor: "var(--accent-hex)" }}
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
          className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] border-l-[3px] p-3.5 text-[12px] space-y-1.5"
          style={{
            borderLeftColor:
              result.status === "clean"
                ? "var(--ind-ok)"
                : result.status === "threat"
                ? "var(--ind-bad)"
                : "var(--ind-warn)",
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold text-[var(--ind-ink)]">
              {result.status === "clean" ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" style={{ color: "var(--ind-ok)" }} />
              ) : result.status === "threat" ? (
                <ShieldAlert className="w-4 h-4 shrink-0" style={{ color: "var(--ind-bad)" }} />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0" style={{ color: "var(--ind-warn)" }} />
              )}
              <span>{result.summary}</span>
            </div>
            <span className="ind-mono text-[10.5px] text-[var(--ind-muted)]">
              {(result.durationMs / 1000).toFixed(1)} s
              {result.threatsFound > 0
                ? ` • ${result.threatsFound} ${en ? "threat(s)" : "ancaman"}`
                : ""}
            </span>
          </div>
          <div className="ind-mono text-[10.5px] text-[var(--ind-muted)] break-all">
            {en ? "Target" : "Target"}: {result.targetPath}
          </div>
          {result.detail && result.status !== "clean" && (
            <pre className="mt-1 p-2.5 rounded-[5px] bg-[var(--ind-mod)] border border-[var(--ind-line)] text-[10.5px] ind-mono text-[var(--ind-ink-2)] whitespace-pre-wrap break-all max-h-28 overflow-y-auto">
              {result.detail}
            </pre>
          )}
        </div>
      )}
    </div>
  );
};
