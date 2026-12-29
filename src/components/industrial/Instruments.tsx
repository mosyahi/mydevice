import React from "react";

interface RulerTicksProps {
  ticks?: number;
  majorEvery?: number;
  position?: "top" | "bottom";
}

export const RulerTicks: React.FC<RulerTicksProps> = React.memo(
  ({ ticks = 17, majorEvery = 4, position = "top" }) => {
    const width = 320;
    const height = 8;
    const step = width / Math.max(ticks - 1, 1);

    return (
      <svg
        width="100%"
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        className="ind-ticks block shrink-0"
        aria-hidden="true"
      >
        {Array.from({ length: ticks }).map((_, i) => {
          const x = i === 0 ? 0.5 : i === ticks - 1 ? width - 0.5 : i * step;
          const isMajor = i % majorEvery === 0;
          const tickH = isMajor ? 7 : 4;
          const y1 = position === "top" ? height - tickH : 0;
          const y2 = position === "top" ? height : tickH;
          return (
            <line
              key={i}
              x1={x.toFixed(1)}
              y1={y1}
              x2={x.toFixed(1)}
              y2={y2}
              stroke="var(--ind-line-strong)"
              strokeWidth={1}
              vectorEffect="non-scaling-stroke"
              opacity={isMajor ? 0.85 : 0.5}
            />
          );
        })}
      </svg>
    );
  }
);

interface InstrumentBezelCardProps {
  children: React.ReactNode;
  className?: string;
}

export const InstrumentBezelCard: React.FC<InstrumentBezelCardProps> = React.memo(
  ({ children, className = "" }) => {
    const hTicks = 25;
    const vTicks = 13;

    return (
      <div
        className={`relative rounded-[10px] border border-[var(--ind-line-strong)] bg-[var(--ind-mod)] overflow-hidden ${className}`}
      >
        {/* Perimeter calibration tick bezel */}
        <div className="ind-ticks pointer-events-none absolute inset-0 z-0" aria-hidden="true">
          {/* Top edge */}
          <svg
            className="absolute top-0 left-3 right-3 h-[7px] w-[calc(100%-24px)]"
            viewBox="0 0 240 7"
            preserveAspectRatio="none"
          >
            {Array.from({ length: hTicks }).map((_, i) => {
              const x = (i / (hTicks - 1)) * 240;
              const maj = i % 4 === 0;
              return (
                <line
                  key={i}
                  x1={x.toFixed(1)}
                  y1={0}
                  x2={x.toFixed(1)}
                  y2={maj ? 6.5 : 3.5}
                  stroke="var(--ind-line-strong)"
                  strokeWidth={1}
                  vectorEffect="non-scaling-stroke"
                  opacity={maj ? 0.72 : 0.38}
                />
              );
            })}
          </svg>
          {/* Bottom edge */}
          <svg
            className="absolute bottom-0 left-3 right-3 h-[7px] w-[calc(100%-24px)]"
            viewBox="0 0 240 7"
            preserveAspectRatio="none"
          >
            {Array.from({ length: hTicks }).map((_, i) => {
              const x = (i / (hTicks - 1)) * 240;
              const maj = i % 4 === 0;
              return (
                <line
                  key={i}
                  x1={x.toFixed(1)}
                  y1={maj ? 0.5 : 3.5}
                  x2={x.toFixed(1)}
                  y2={7}
                  stroke="var(--ind-line-strong)"
                  strokeWidth={1}
                  vectorEffect="non-scaling-stroke"
                  opacity={maj ? 0.72 : 0.38}
                />
              );
            })}
          </svg>
          {/* Left edge */}
          <svg
            className="absolute left-0 top-3 bottom-3 w-[7px] h-[calc(100%-24px)]"
            viewBox="0 0 7 120"
            preserveAspectRatio="none"
          >
            {Array.from({ length: vTicks }).map((_, i) => {
              const y = (i / (vTicks - 1)) * 120;
              const maj = i % 4 === 0;
              return (
                <line
                  key={i}
                  x1={0}
                  y1={y.toFixed(1)}
                  x2={maj ? 6.5 : 3.5}
                  y2={y.toFixed(1)}
                  stroke="var(--ind-line-strong)"
                  strokeWidth={1}
                  vectorEffect="non-scaling-stroke"
                  opacity={maj ? 0.72 : 0.38}
                />
              );
            })}
          </svg>
          {/* Right edge */}
          <svg
            className="absolute right-0 top-3 bottom-3 w-[7px] h-[calc(100%-24px)]"
            viewBox="0 0 7 120"
            preserveAspectRatio="none"
          >
            {Array.from({ length: vTicks }).map((_, i) => {
              const y = (i / (vTicks - 1)) * 120;
              const maj = i % 4 === 0;
              return (
                <line
                  key={i}
                  x1={maj ? 0.5 : 3.5}
                  y1={y.toFixed(1)}
                  x2={7}
                  y2={y.toFixed(1)}
                  stroke="var(--ind-line-strong)"
                  strokeWidth={1}
                  vectorEffect="non-scaling-stroke"
                  opacity={maj ? 0.72 : 0.38}
                />
              );
            })}
          </svg>
        </div>

        <div className="relative z-10 h-full flex flex-col justify-between px-5 py-4">
          {children}
        </div>
      </div>
    );
  }
);

interface SegmentedBarProps {
  percent: number;
  segments?: number;
  height?: number;
  capAccent?: boolean;
  hot?: boolean;
  tone?: "neutral" | "ok" | "warn" | "bad";
  framedRuler?: boolean;
  rounded?: number;
}

export const SegmentedBar: React.FC<SegmentedBarProps> = React.memo(
  ({
    percent,
    segments = 20,
    height = 14,
    capAccent = true,
    hot = false,
    tone = "neutral",
    framedRuler = false,
    rounded = 2,
  }) => {
    const clamped = Math.max(0, Math.min(100, Number.isFinite(percent) ? percent : 0));
    const filled =
      clamped <= 0 ? 0 : Math.min(segments, Math.max(1, Math.round((clamped / 100) * segments)));

    const fillColor =
      tone === "ok"
        ? "var(--ind-ok)"
        : tone === "warn"
        ? "var(--ind-warn)"
        : tone === "bad"
        ? "var(--ind-bad)"
        : "var(--ind-seg-on)";

    const bar = (
      <div
        className="grid w-full"
        style={{
          gridTemplateColumns: `repeat(${segments}, minmax(0, 1fr))`,
          gap: framedRuler ? "4px" : segments >= 24 ? "3px" : "3px",
          height,
        }}
        aria-valuenow={Math.round(clamped)}
        aria-valuemin={0}
        aria-valuemax={100}
        role="progressbar"
      >
        {Array.from({ length: segments }).map((_, i) => {
          const isLit = i < filled;
          const isCap = isLit && i === filled - 1 && (capAccent || hot);
          return (
            <span
              key={i}
              className="block"
              style={{
                borderRadius: `${framedRuler ? 2.5 : rounded}px`,
                backgroundColor: isCap
                  ? "var(--accent-hex)"
                  : isLit
                  ? fillColor
                  : "var(--ind-seg-off)",
              }}
            />
          );
        })}
      </div>
    );

    if (!framedRuler) return bar;

    return (
      <div className="flex flex-col gap-1.5 w-full">
        <RulerTicks ticks={segments + 1} majorEvery={4} position="top" />
        {bar}
        <RulerTicks ticks={segments + 1} majorEvery={4} position="bottom" />
      </div>
    );
  }
);

interface StepWaveformProps {
  data: number[];
  max?: number;
  height?: number;
}

export const StepWaveform: React.FC<StepWaveformProps> = React.memo(
  ({ data, max = 100, height = 54 }) => {
    const width = 320;
    const padTop = 5;
    const padBottom = 4;
    const usableH = Math.max(height - padTop - padBottom, 1);

    const safe = data.length > 1 ? data : [0, ...(data.length ? data : [0])];
    const peak = safe.reduce((m, v) => (v > m ? v : m), 0);
    const dynamicMax = Math.max(max, peak, 1);
    const stepX = width / Math.max(safe.length - 1, 1);

    const pts = safe.map((raw, idx) => {
      const val = Math.max(0, Math.min(Number.isFinite(raw) ? raw : 0, dynamicMax));
      const x = idx * stepX;
      const y = height - padBottom - (val / dynamicMax) * usableH;
      const yFloor = height - padBottom - ((val * 0.56) / dynamicMax) * usableH;
      return { x, y, yFloor };
    });

    let primaryD = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
    let floorD = `M ${pts[0].x.toFixed(1)} ${pts[0].yFloor.toFixed(1)}`;
    for (let i = 1; i < pts.length; i++) {
      primaryD += ` H ${pts[i].x.toFixed(1)} V ${pts[i].y.toFixed(1)}`;
      floorD += ` H ${pts[i].x.toFixed(1)} V ${pts[i].yFloor.toFixed(1)}`;
    }
    const floorAreaD = `${floorD} V ${height} H 0 Z`;

    return (
      <div
        className="w-full rounded-[4px] overflow-hidden"
        style={{
          border: "1px solid var(--ind-line)",
          backgroundColor: "var(--ind-rail)",
        }}
      >
        <svg
          width="100%"
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          preserveAspectRatio="none"
          className="block"
        >
          {/* Oscilloscope millimeter grid */}
          {[0.25, 0.5, 0.75].map((r) => (
            <line
              key={`h-${r}`}
              x1={0}
              y1={(height * r).toFixed(1)}
              x2={width}
              y2={(height * r).toFixed(1)}
              stroke="var(--ind-line)"
              strokeWidth={1}
              opacity={0.55}
              vectorEffect="non-scaling-stroke"
            />
          ))}
          {Array.from({ length: 9 }).map((_, idx) => {
            const x = ((idx + 1) / 10) * width;
            return (
              <line
                key={`v-${idx}`}
                x1={x.toFixed(1)}
                y1={0}
                x2={x.toFixed(1)}
                y2={height}
                stroke="var(--ind-line)"
                strokeWidth={1}
                opacity={0.5}
                vectorEffect="non-scaling-stroke"
              />
            );
          })}

          {/* Secondary offset floor trace in Signal Orange */}
          <path d={floorAreaD} fill="var(--accent-hex)" fillOpacity={0.14} />
          <path
            d={floorD}
            fill="none"
            stroke="var(--accent-hex)"
            strokeWidth={1.35}
            strokeLinejoin="miter"
          />

          {/* Primary stepped waveform */}
          <path
            d={primaryD}
            fill="none"
            stroke="var(--ind-seg-on)"
            strokeWidth={1.6}
            strokeLinejoin="miter"
          />
        </svg>
      </div>
    );
  }
);

interface GpuArcGaugeProps {
  percent: number | null;
}

export const GpuArcGauge: React.FC<GpuArcGaugeProps> = React.memo(({ percent }) => {
  const cx = 130;
  const cy = 210;
  const rOuter = 190;
  const rGroove = 179;
  const startDeg = 120;
  const endDeg = 60;
  const clamped =
    percent == null ? 0 : Math.max(0, Math.min(100, Number.isFinite(percent) ? percent : 0));

  const pt = (r: number, deg: number) => {
    const rad = (deg * Math.PI) / 180;
    return {
      x: cx + r * Math.cos(rad),
      y: cy - r * Math.sin(rad),
    };
  };

  const degNow = startDeg - (clamped / 100) * (startDeg - endDeg);
  const oStart = pt(rOuter, startDeg);
  const oEnd = pt(rOuter, endDeg);
  const gStart = pt(rGroove, startDeg);
  const gEnd = pt(rGroove, endDeg);
  const gCur = pt(rGroove, degNow);

  const nIn = pt(173, degNow);
  const nOut = pt(203, degNow);

  return (
    <div className="flex items-center justify-center h-[60px] w-full">
      <svg viewBox="0 0 260 64" className="w-full h-[62px] block overflow-visible">
        {/* Outer curved hairline rim */}
        <path
          d={`M ${oStart.x.toFixed(1)} ${oStart.y.toFixed(1)} A ${rOuter} ${rOuter} 0 0 1 ${oEnd.x.toFixed(1)} ${oEnd.y.toFixed(1)}`}
          fill="none"
          stroke="var(--ind-line-strong)"
          strokeWidth={1.2}
        />

        {/* 21 outward radial tick marks */}
        {Array.from({ length: 21 }).map((_, i) => {
          const deg = startDeg - (i / 20) * (startDeg - endDeg);
          const isMajor = i % 5 === 0;
          const p1 = pt(rOuter, deg);
          const p2 = pt(rOuter + (isMajor ? 11 : 6), deg);
          return (
            <line
              key={i}
              x1={p1.x.toFixed(1)}
              y1={p1.y.toFixed(1)}
              x2={p2.x.toFixed(1)}
              y2={p2.y.toFixed(1)}
              stroke="var(--ind-muted)"
              strokeWidth={isMajor ? 1.3 : 1}
              opacity={isMajor ? 0.9 : 0.5}
            />
          );
        })}

        {/* Inner recessed curved groove */}
        <path
          d={`M ${gStart.x.toFixed(1)} ${gStart.y.toFixed(1)} A ${rGroove} ${rGroove} 0 0 1 ${gEnd.x.toFixed(1)} ${gEnd.y.toFixed(1)}`}
          fill="none"
          stroke="var(--ind-seg-off)"
          strokeWidth={7}
          strokeLinecap="round"
        />

        {/* Active filled arc segment */}
        {clamped > 0.5 && (
          <path
            d={`M ${gStart.x.toFixed(1)} ${gStart.y.toFixed(1)} A ${rGroove} ${rGroove} 0 0 1 ${gCur.x.toFixed(1)} ${gCur.y.toFixed(1)}`}
            fill="none"
            stroke="var(--ind-seg-on)"
            strokeWidth={7}
            strokeLinecap="round"
          />
        )}

        {/* Signal Orange radial needle crossing groove & outer rim */}
        <line
          x1={nIn.x.toFixed(1)}
          y1={nIn.y.toFixed(1)}
          x2={nOut.x.toFixed(1)}
          y2={nOut.y.toFixed(1)}
          stroke="var(--accent-hex)"
          strokeWidth={2.6}
          strokeLinecap="butt"
        />
      </svg>
    </div>
  );
});

interface NetWaveIndicatorProps {
  rxData: number[];
  txData: number[];
  height?: number;
}

function buildSmoothWavePath(pts: { x: number; y: number }[]): string {
  if (pts.length === 0) return "";
  if (pts.length === 1) return `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i];
    const p1 = pts[i + 1];
    const midX = ((p0.x + p1.x) / 2).toFixed(1);
    d += ` C ${midX} ${p0.y.toFixed(1)}, ${midX} ${p1.y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
  }
  return d;
}

export const NetWaveIndicator: React.FC<NetWaveIndicatorProps> = React.memo(
  ({ rxData, txData, height = 54 }) => {
    const width = 320;
    const centerY = 30;
    const maxUp = 24;
    const maxDown = 20;

    const sampleCount = 24;
    const padArray = (arr: number[]) => {
      if (arr.length >= sampleCount) return arr.slice(-sampleCount);
      return [...Array(sampleCount - arr.length).fill(0), ...arr];
    };

    const rx = padArray(rxData);
    const tx = padArray(txData);
    const sharedPeak = Math.max(...rx, ...tx, 1024);
    const stepX = width / Math.max(sampleCount - 1, 1);

    const rxPts = rx.map((v, i) => {
      const ratio = Math.max(0, Math.min(1, v / sharedPeak));
      const gentle = Math.sin(i * 0.85) * 1.1;
      const y = Math.max(3, centerY - 2 - ratio * maxUp - gentle);
      return { x: i * stepX, y };
    });

    const txPts = tx.map((v, i) => {
      const ratio = Math.max(0, Math.min(1, v / sharedPeak));
      const gentle = Math.cos(i * 0.85) * 0.9;
      const y = Math.min(height - 3, centerY + 2 + ratio * maxDown + gentle);
      return { x: i * stepX, y };
    });

    const rxLine = buildSmoothWavePath(rxPts);
    const txLine = buildSmoothWavePath(txPts);
    const rxArea = `${rxLine} L ${width} ${centerY} L 0 ${centerY} Z`;
    const txArea = `${txLine} L ${width} ${centerY} L 0 ${centerY} Z`;

    return (
      <svg
        width="100%"
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        className="block"
      >
        <path d={rxArea} fill="var(--ind-seg-on)" fillOpacity={0.14} />
        <path d={txArea} fill="var(--accent-hex)" fillOpacity={0.16} />
        <line
          x1={0}
          y1={centerY}
          x2={width}
          y2={centerY}
          stroke="var(--ind-line-strong)"
          strokeWidth={1}
          opacity={0.55}
        />
        <path d={rxLine} fill="none" stroke="var(--ind-seg-on)" strokeWidth={1.8} />
        <path d={txLine} fill="none" stroke="var(--ind-muted)" strokeWidth={1.35} />
      </svg>
    );
  }
);
