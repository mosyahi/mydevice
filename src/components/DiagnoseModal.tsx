import React, { useEffect, useRef, useState } from "react";
import { Loader2, RefreshCw, X } from "lucide-react";
import { api } from "../api";
import { SegmentedBar } from "./industrial/Instruments";
import type { AppLanguage, DiagnosticFinding, DiagnosticReport, NavTab } from "../types";
import { formatBytes } from "../utils/format";

interface DiagnoseModalProps {
  language: AppLanguage;
  onClose: () => void;
  onNavigate: (tab: NavTab) => void;
  onTrimRam: () => Promise<void> | void;
  onToast: (type: "success" | "error" | "info", text: string) => void;
}

export const DiagnoseModal: React.FC<DiagnoseModalProps> = ({
  language,
  onClose,
  onNavigate,
  onTrimRam,
  onToast,
}) => {
  const en = language === "en";
  const [report, setReport] = useState<DiagnosticReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [runningActionId, setRunningActionId] = useState<string | null>(null);
  const [confirmKillFinding, setConfirmKillFinding] = useState<DiagnosticFinding | null>(null);
  const mountedRef = useRef(true);
  const rescanTimerRef = useRef<number | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (rescanTimerRef.current != null) {
        window.clearTimeout(rescanTimerRef.current);
      }
    };
  }, []);

  const runDiagnose = async () => {
    setLoading(true);
    try {
      const res = await api.runQuickDiagnostics();
      if (mountedRef.current) setReport(res);
    } catch (e) {
      if (mountedRef.current) onToast("error", String(e));
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  };

  useEffect(() => {
    runDiagnose();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !runningActionId) {
        if (confirmKillFinding) {
          setConfirmKillFinding(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, runningActionId, confirmKillFinding]);

  const executeKillApp = async (f: DiagnosticFinding) => {
    if (!f.actionTarget || runningActionId) return;
    setRunningActionId(f.id);
    try {
      const msg = await api.killAppByName(f.actionTarget);
      if (mountedRef.current) {
        onToast("success", msg);
        setConfirmKillFinding(null);
        rescanTimerRef.current = window.setTimeout(() => {
          if (mountedRef.current) runDiagnose();
        }, 450);
      }
    } catch (e) {
      if (mountedRef.current) onToast("error", String(e));
    } finally {
      if (mountedRef.current) setRunningActionId(null);
    }
  };

  const handleFindingAction = async (f: DiagnosticFinding) => {
    if (!f.actionId || runningActionId) return;
    if (f.actionId === "kill_app" && f.actionTarget) {
      setConfirmKillFinding(f);
      return;
    }
    setRunningActionId(f.id);
    try {
      if (f.actionId === "trim_ram") {
        await onTrimRam();
        await runDiagnose();
      } else if (f.actionId === "quick_clean") {
        const res = await api.runCleaner(["user_temp", "browser_cache"]);
        onToast(
          "success",
          en
            ? `Quick Clean freed ${formatBytes(res.freedBytes)} (${res.deletedFiles} files).`
            : `Quick Clean membebaskan ${formatBytes(res.freedBytes)} (${res.deletedFiles} file).`
        );
        await runDiagnose();
      } else if (f.actionId === "power_saver") {
        const plans = await api.getPowerPlans().catch(() => []);
        const saver =
          plans.find((p) => p.guid.toLowerCase() === "a1841308-3541-4fab-bc81-f71556f20b4a") ||
          plans.find(
            (p) =>
              p.name.toLowerCase().includes("saver") ||
              p.name.toLowerCase().includes("hemat")
          ) ||
          plans.find((p) => p.guid.toLowerCase() === "381b4222-f694-41f0-9685-ff5bb260df2e");
        if (saver) {
          const msg = await api.setPowerPlan(saver.guid);
          onToast("success", `${msg} (${saver.name})`);
        } else {
          onToast(
            "info",
            en
              ? "Power Saver plan is not exposed on this Modern Standby device."
              : "Power Saver tidak tersedia pada laptop Modern Standby ini."
          );
        }
        await runDiagnose();
      } else if (f.actionId === "open_startup") {
        onClose();
        onNavigate("security");
      } else if (f.actionId === "open_processes") {
        onClose();
        onNavigate("processes");
      }
    } catch (e) {
      if (mountedRef.current) onToast("error", String(e));
    } finally {
      if (mountedRef.current) setRunningActionId(null);
    }
  };

  const scoreTone: "ok" | "warn" | "bad" = !report
    ? "ok"
    : report.healthScore >= 85
    ? "ok"
    : report.healthScore >= 60
    ? "warn"
    : "bad";

  const scoreColor =
    scoreTone === "ok"
      ? "var(--ind-ok)"
      : scoreTone === "warn"
      ? "var(--ind-warn)"
      : "var(--ind-bad)";

  return (
    <div
      onClick={() => !runningActionId && onClose()}
      className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl rounded-[10px] bg-[var(--ind-bg)] border border-[var(--ind-line-strong)] shadow-2xl overflow-hidden flex flex-col max-h-[88vh]"
      >
        {/* Header */}
        <div className="px-5 py-3.5 bg-[var(--ind-rail)] border-b border-[var(--ind-line)] flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h3 className="text-[15px] font-bold ind-mono tracking-[0.04em] text-[var(--ind-ink)] whitespace-nowrap">
                MYDEVICE<span style={{ color: "var(--accent-hex)" }} className="mx-1.5">/</span>
                {en ? "INSTANT DIAGNOSTIC" : "DIAGNOSA INSTAN"}
              </h3>
              <span className="px-2 py-[2px] rounded-[3px] border border-[var(--ind-line)] bg-[var(--ind-mod)] ind-mono text-[9.5px] font-semibold tracking-[0.06em] text-[var(--ind-muted)]">
                &lt; 50 MS · 100% {en ? "LOCAL" : "LOKAL"}
              </span>
            </div>
            <p className="text-[11.5px] text-[var(--ind-muted)] mt-0.5 truncate">
              {en
                ? '"Why Is My PC Slow / Hot?" — correlates CPU, Thermal, RAM, Disk I/O, C: & Startup'
                : '"Kenapa Laptop Lemot / Panas?" — korelasi CPU, Suhu, RAM, Disk I/O, Ruang C: & Startup'}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={runDiagnose}
              disabled={loading || !!runningActionId}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[5px] border border-[var(--ind-line-strong)] bg-[var(--ind-mod)] hover:bg-[var(--ind-mod-2)] disabled:opacity-50 ind-mono text-[10.5px] font-bold tracking-[0.06em] text-[var(--ind-ink)] transition cursor-pointer"
            >
              <RefreshCw className={`w-3 h-3 ${loading ? "animate-spin" : ""}`} />
              {en ? "RE-CHECK" : "CEK ULANG"}
            </button>
            <button
              type="button"
              onClick={onClose}
              disabled={!!runningActionId}
              aria-label={en ? "Close diagnostic" : "Tutup diagnosa"}
              className="w-8 h-8 flex items-center justify-center rounded-[5px] border border-transparent hover:border-[var(--ind-line)] hover:bg-[var(--ind-mod)] text-[var(--ind-muted)] hover:text-[var(--ind-ink)] transition cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-3.5">
          {loading && !report ? (
            <div className="py-12 flex flex-col items-center justify-center gap-2.5 ind-mono text-[11px] font-semibold tracking-[0.06em] text-[var(--ind-muted)] uppercase">
              <Loader2
                className="w-5 h-5 animate-spin"
                style={{ color: "var(--accent-hex)" }}
              />
              {en ? "ANALYZING LIVE HARDWARE SENSORS..." : "MENGANALISIS SENSOR HARDWARE..."}
            </div>
          ) : report ? (
            <>
              {/* Score & Verdict Module */}
              <div className="ind-mod p-4 space-y-3">
                <div className="flex items-start justify-between gap-4">
                  <div className="flex items-baseline gap-2.5 min-w-0">
                    <div className="flex items-baseline shrink-0">
                      <span
                        className="ind-mono text-[38px] font-bold leading-none tracking-[-0.03em]"
                        style={{ color: scoreColor }}
                      >
                        {report.healthScore}
                      </span>
                      <span className="ind-mono text-[12px] font-semibold text-[var(--ind-muted)] ml-1">
                        /100
                      </span>
                    </div>
                    <div className="min-w-0 pl-3 border-l border-[var(--ind-line)]">
                      <div className="text-[14px] font-bold text-[var(--ind-ink)]">
                        {report.verdict}
                      </div>
                      <p className="text-[11.5px] text-[var(--ind-ink-2)] mt-0.5 leading-relaxed">
                        {report.summary}
                      </p>
                    </div>
                  </div>
                  <span className="ind-mono text-[10px] font-semibold text-[var(--ind-muted)] shrink-0">
                    {report.generatedAt}
                  </span>
                </div>
                <SegmentedBar
                  percent={report.healthScore}
                  segments={20}
                  height={10}
                  capAccent={false}
                  tone={scoreTone}
                />
              </div>

              {/* 4 Sensor Snapshot Modules */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="ind-mod p-3 space-y-2">
                  <div className="flex items-center justify-between ind-head">
                    <span>CPU</span>
                    <span
                      className="w-[6px] h-[6px] rounded-[1.5px]"
                      style={{
                        backgroundColor:
                          report.cpuUsage >= 85
                            ? "var(--ind-bad)"
                            : report.cpuUsage >= 60
                            ? "var(--ind-warn)"
                            : "var(--ind-ok)",
                      }}
                    />
                  </div>
                  <div className="ind-mono text-[18px] font-bold text-[var(--ind-ink)] leading-none">
                    {report.cpuUsage.toFixed(1)}%
                  </div>
                  <SegmentedBar
                    percent={report.cpuUsage}
                    segments={10}
                    height={6}
                    capAccent={report.cpuUsage >= 60}
                  />
                </div>

                <div className="ind-mod p-3 space-y-2">
                  <div className="flex items-center justify-between ind-head">
                    <span>RAM</span>
                    <span
                      className="w-[6px] h-[6px] rounded-[1.5px]"
                      style={{
                        backgroundColor:
                          report.ramPercent >= 90
                            ? "var(--ind-bad)"
                            : report.ramPercent >= 78
                            ? "var(--ind-warn)"
                            : "var(--ind-ok)",
                      }}
                    />
                  </div>
                  <div className="ind-mono text-[18px] font-bold text-[var(--ind-ink)] leading-none">
                    {report.ramPercent.toFixed(1)}%
                  </div>
                  <SegmentedBar
                    percent={report.ramPercent}
                    segments={10}
                    height={6}
                    capAccent={report.ramPercent >= 78}
                  />
                </div>

                <div className="ind-mod p-3 space-y-2">
                  <div className="flex items-center justify-between ind-head">
                    <span>{en ? "MAX TEMP" : "SUHU MAKS"}</span>
                    <span
                      className="w-[6px] h-[6px] rounded-[1.5px]"
                      style={{
                        backgroundColor:
                          report.maxTempC == null
                            ? "var(--ind-muted)"
                            : report.maxTempC >= 85
                            ? "var(--ind-bad)"
                            : report.maxTempC >= 72
                            ? "var(--ind-warn)"
                            : "var(--ind-ok)",
                      }}
                    />
                  </div>
                  <div className="ind-mono text-[18px] font-bold text-[var(--ind-ink)] leading-none">
                    {report.maxTempC != null ? `${report.maxTempC.toFixed(0)}°C` : "N/A"}
                  </div>
                  <SegmentedBar
                    percent={report.maxTempC ?? 0}
                    segments={10}
                    height={6}
                    capAccent={report.maxTempC != null && report.maxTempC >= 72}
                    tone={
                      report.maxTempC != null && report.maxTempC >= 85
                        ? "bad"
                        : report.maxTempC != null && report.maxTempC >= 72
                        ? "warn"
                        : "neutral"
                    }
                  />
                </div>

                <div className="ind-mod p-3 space-y-2">
                  <div className="flex items-center justify-between ind-head">
                    <span>DISK I/O</span>
                    <span
                      className="w-[6px] h-[6px] rounded-[1.5px]"
                      style={{
                        backgroundColor:
                          report.diskIoMbps >= 150
                            ? "var(--ind-warn)"
                            : "var(--ind-ok)",
                      }}
                    />
                  </div>
                  <div className="ind-mono text-[18px] font-bold text-[var(--ind-ink)] leading-none truncate">
                    {report.diskIoMbps.toFixed(1)}
                    <span className="text-[10px] font-medium text-[var(--ind-muted)] ml-1">
                      MB/s
                    </span>
                  </div>
                  <SegmentedBar
                    percent={Math.min(100, (report.diskIoMbps / 200) * 100)}
                    segments={10}
                    height={6}
                    capAccent={report.diskIoMbps >= 100}
                  />
                </div>
              </div>

              {/* Actionable Findings List */}
              <div className="space-y-2.5">
                {report.findings.map((f) => {
                  const isCrit = f.severity === "critical";
                  const isWarn = f.severity === "warning";
                  const accent = isCrit
                    ? "var(--ind-bad)"
                    : isWarn
                    ? "var(--ind-warn)"
                    : "var(--ind-ok)";
                  const tagLabel = isCrit
                    ? en
                      ? "CRITICAL"
                      : "KRITIS"
                    : isWarn
                    ? en
                      ? "WARNING"
                      : "PERHATIAN"
                    : en
                    ? "NOMINAL"
                    : "AMAN";
                  const busy = runningActionId === f.id;
                  return (
                    <div
                      key={f.id}
                      className="ind-mod p-4 flex flex-wrap items-start justify-between gap-3"
                      style={{ borderLeft: `3px solid ${accent}` }}
                    >
                      <div className="flex-1 min-w-[220px] space-y-1">
                        <div className="flex items-center gap-2">
                          <span
                            className="inline-flex items-center gap-1.5 px-1.5 py-[2px] rounded-[3px] border ind-mono text-[9.5px] font-bold tracking-[0.07em]"
                            style={{
                              borderColor: accent,
                              color: accent,
                              backgroundColor: "var(--ind-rail)",
                            }}
                          >
                            <span
                              className="w-[6px] h-[6px] rounded-[1px]"
                              style={{ backgroundColor: accent }}
                            />
                            {tagLabel}
                          </span>
                          <span className="text-[12.5px] font-bold text-[var(--ind-ink)]">
                            {f.title}
                          </span>
                        </div>
                        <p className="text-[11.5px] text-[var(--ind-ink-2)] leading-relaxed">
                          {f.explanation}
                        </p>
                      </div>
                      {f.actionId && f.actionLabel && (
                        <button
                          type="button"
                          disabled={!!runningActionId}
                          onClick={() => handleFindingAction(f)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[5px] border ind-mono text-[10px] font-bold tracking-[0.06em] shrink-0 disabled:opacity-50 transition cursor-pointer hover:opacity-90"
                          style={
                            isCrit
                              ? {
                                  backgroundColor: "var(--ind-bad)",
                                  borderColor: "var(--ind-bad)",
                                  color: "#ffffff",
                                }
                              : isWarn
                              ? {
                                  backgroundColor: "var(--accent-hex)",
                                  borderColor: "var(--accent-hex)",
                                  color: "#ffffff",
                                }
                              : {
                                  backgroundColor: "var(--ind-rail)",
                                  borderColor: "var(--ind-line-strong)",
                                  color: "var(--ind-ink)",
                                }
                          }
                        >
                          {busy && <Loader2 className="w-3 h-3 animate-spin" />}
                          {f.actionLabel.toUpperCase()}
                          {!busy && <span>→</span>}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          ) : null}
        </div>

        {/* Confirm Kill App Strip */}
        {confirmKillFinding && (
          <div
            className="px-5 py-3.5 bg-[var(--ind-rail)] border-t flex flex-wrap items-center justify-between gap-3 text-xs"
            style={{ borderTopColor: "var(--ind-bad)" }}
          >
            <div className="text-[var(--ind-ink-2)] leading-relaxed flex-1 min-w-[220px]">
              {en ? (
                <>
                  Force-close all windows of{" "}
                  <strong className="text-[var(--ind-ink)] ind-mono">
                    {confirmKillFinding.actionTarget}
                  </strong>
                  ? Any unsaved work in this app may be lost.
                </>
              ) : (
                <>
                  Tutup paksa semua jendela{" "}
                  <strong className="text-[var(--ind-ink)] ind-mono">
                    {confirmKillFinding.actionTarget}
                  </strong>
                  ? Pekerjaan yang belum disimpan di aplikasi ini bisa hilang.
                </>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={runningActionId !== null}
                onClick={() => setConfirmKillFinding(null)}
                className="px-3 py-1.5 rounded-[5px] border border-[var(--ind-line-strong)] bg-[var(--ind-mod)] hover:bg-[var(--ind-mod-2)] disabled:opacity-50 ind-mono text-[10.5px] font-bold tracking-[0.06em] text-[var(--ind-ink-2)] cursor-pointer"
              >
                {en ? "CANCEL" : "BATAL"}
              </button>
              <button
                type="button"
                disabled={runningActionId !== null}
                onClick={() => executeKillApp(confirmKillFinding)}
                className="px-3 py-1.5 rounded-[5px] border disabled:opacity-50 ind-mono text-[10.5px] font-bold tracking-[0.06em] text-white cursor-pointer hover:opacity-90"
                style={{
                  backgroundColor: "var(--ind-bad)",
                  borderColor: "var(--ind-bad)",
                }}
              >
                {runningActionId
                  ? en
                    ? "CLOSING..."
                    : "MENUTUP..."
                  : en
                  ? "CONFIRM CLOSE APP"
                  : "YA, TUTUP APP"}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
