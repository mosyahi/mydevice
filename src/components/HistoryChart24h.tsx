import React, { useEffect, useMemo, useState } from "react";
import { api } from "../api";
import type { AppLanguage, HistoryPoint } from "../types";

interface HistoryChart24hProps {
  language: AppLanguage;
  accentHex: string;
  liveCpu?: number;
  liveRam?: number;
}

export const HistoryChart24h: React.FC<HistoryChart24hProps> = React.memo(
  ({ language, accentHex, liveCpu, liveRam }) => {
    const en = language === "en";
    const [hours, setHours] = useState<1 | 6 | 24>(24);
    const [points, setPoints] = useState<HistoryPoint[]>([]);

    useEffect(() => {
      let active = true;
      const load = () => {
        api
          .getTelemetryHistory(hours)
          .then((res) => {
            if (active) setPoints(res);
          })
          .catch(() => {});
      };
      load();
      const timer = setInterval(load, 60_000);
      return () => {
        active = false;
        clearInterval(timer);
      };
    }, [hours]);

    const width = 720;
    const height = 108;
    const padX = 6;
    const padY = 8;

    const fallbackCpu = points.length < 2 ? liveCpu : undefined;
    const fallbackRam = points.length < 2 ? liveRam : undefined;

    const { displayPoints, cpuPoly, ramPoly, avgCpu, peakCpu, peakRam } = useMemo(() => {
      const dp: HistoryPoint[] =
        points.length >= 2
          ? points
          : points.length === 1
          ? [
              points[0],
              {
                timestamp: Date.now(),
                cpuPercent: fallbackCpu ?? points[0].cpuPercent,
                ramPercent: fallbackRam ?? points[0].ramPercent,
                gpuPercent: points[0].gpuPercent,
                netBytesPerSec: points[0].netBytesPerSec,
                diskBytesPerSec: points[0].diskBytesPerSec,
              },
            ]
          : fallbackCpu != null && fallbackRam != null
          ? [
              {
                timestamp: Date.now() - 60_000,
                cpuPercent: fallbackCpu,
                ramPercent: fallbackRam,
                gpuPercent: 0,
                netBytesPerSec: 0,
                diskBytesPerSec: 0,
              },
              {
                timestamp: Date.now(),
                cpuPercent: fallbackCpu,
                ramPercent: fallbackRam,
                gpuPercent: 0,
                netBytesPerSec: 0,
                diskBytesPerSec: 0,
              },
            ]
          : [];

      const toPolyline = (getter: (p: HistoryPoint) => number) => {
        if (dp.length < 2) return "";
        const step = (width - padX * 2) / (dp.length - 1);
        return dp
          .map((p, i) => {
            const x = padX + i * step;
            const pct = Math.max(0, Math.min(100, getter(p)));
            const y = height - padY - (pct / 100) * (height - padY * 2);
            return `${x.toFixed(1)},${y.toFixed(1)}`;
          })
          .join(" ");
      };

      let sumCpu = 0;
      let maxCpu = 0;
      let maxRam = 0;
      for (const p of dp) {
        sumCpu += p.cpuPercent;
        if (p.cpuPercent > maxCpu) maxCpu = p.cpuPercent;
        if (p.ramPercent > maxRam) maxRam = p.ramPercent;
      }

      return {
        displayPoints: dp,
        cpuPoly: toPolyline((p) => p.cpuPercent),
        ramPoly: toPolyline((p) => p.ramPercent),
        avgCpu: dp.length > 0 ? sumCpu / dp.length : 0,
        peakCpu: maxCpu,
        peakRam: maxRam,
      };
    }, [points, fallbackCpu, fallbackRam]);

    const fmtTime = (ts: number) =>
      new Date(ts).toLocaleTimeString(en ? "en-US" : "id-ID", {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      });

    return (
      <section className="ind-mod px-5 py-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="ind-head">
              {en ? "HISTORICAL TELEMETRY TREND" : "RIWAYAT TREN TELEMETRI"}
            </span>
            <span className="ind-mono text-[10.5px] text-[var(--ind-muted)]">
              ({points.length} {en ? "SAMPLES" : "SAMPEL"})
            </span>
          </div>

          <div className="flex items-center gap-3.5">
            <div className="hidden sm:flex items-center gap-3.5 ind-mono text-[10.5px] text-[var(--ind-ink-2)]">
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="w-2.5 h-[2px] inline-block"
                  style={{ backgroundColor: accentHex }}
                />
                CPU {en ? "AVG" : "RATA"} {avgCpu.toFixed(0)}% · {en ? "PK" : "MAX"}{" "}
                {peakCpu.toFixed(0)}%
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="w-2.5 h-[2px] inline-block"
                  style={{ backgroundColor: "var(--ind-seg-on)" }}
                />
                RAM {en ? "PK" : "MAX"} {peakRam.toFixed(0)}%
              </span>
            </div>

            <div className="inline-flex border border-[var(--ind-line)] rounded-[4px] overflow-hidden bg-[var(--ind-rail)]">
              {([1, 6, 24] as const).map((h) => (
                <button
                  key={h}
                  type="button"
                  onClick={() => setHours(h)}
                  className={`relative px-2.5 py-[3px] ind-mono text-[10px] font-bold tracking-[0.06em] cursor-pointer transition ${
                    hours === h
                      ? "bg-[var(--ind-mod-2)] text-[var(--ind-ink)]"
                      : "text-[var(--ind-muted)] hover:text-[var(--ind-ink-2)]"
                  }`}
                >
                  {h}H
                  {hours === h && (
                    <span
                      className="absolute left-0 right-0 bottom-0 h-[2px]"
                      style={{ backgroundColor: "var(--accent-hex)" }}
                    />
                  )}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-3">
          <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-[108px] block">
            {[25, 50, 75].map((lvl) => {
              const y = height - padY - (lvl / 100) * (height - padY * 2);
              return (
                <line
                  key={lvl}
                  x1={padX}
                  x2={width - padX}
                  y1={y}
                  y2={y}
                  stroke="var(--ind-line)"
                  strokeDasharray="3 4"
                  strokeWidth={1}
                />
              );
            })}
            {ramPoly && (
              <polyline
                fill="none"
                stroke="var(--ind-seg-on)"
                strokeWidth={1.6}
                strokeLinejoin="round"
                strokeLinecap="round"
                points={ramPoly}
                opacity={0.85}
              />
            )}
            {cpuPoly && (
              <polyline
                fill="none"
                stroke={accentHex}
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
                points={cpuPoly}
              />
            )}
          </svg>

          <div className="flex items-center justify-between ind-mono text-[10px] text-[var(--ind-muted)] mt-1.5 px-1">
            <span>
              {displayPoints.length > 0 ? fmtTime(displayPoints[0].timestamp) : "--:--"}
            </span>
            <span className="hidden md:inline">
              {en
                ? "AUTO-RECORDED EVERY 1 MIN · LOCAL 24H RING BUFFER"
                : "TEREKAM OTOMATIS TIAP 1 MENIT · RING BUFFER LOKAL 24 JAM"}
            </span>
            <span>
              {displayPoints.length > 0
                ? fmtTime(displayPoints[displayPoints.length - 1].timestamp)
                : "--:--"}
            </span>
          </div>
        </div>
      </section>
    );
  }
);
