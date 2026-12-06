import React, { useId } from "react";

interface SparklineProps {
  data: number[];
  max?: number;
  color?: string;
  height?: number;
}

export const Sparkline: React.FC<SparklineProps> = React.memo(({
  data,
  max = 100,
  color = "#22d3ee",
  height = 56,
}) => {
  const gradId = useId();
  const width = 240;
  const points = data.length > 1 ? data : [0, ...data];
  const dynamicMax = Math.max(max, ...points, 1);

  const coords = points.map((val, idx) => {
    const x = (idx / Math.max(points.length - 1, 1)) * width;
    const clamped = Math.max(0, Math.min(val, dynamicMax));
    const y = height - (clamped / dynamicMax) * (height - 8) - 4;
    return { x, y };
  });

  const linePath = coords
    .map((pt, i) => `${i === 0 ? "M" : "L"} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
    .join(" ");

  const areaPath = `${linePath} L ${width} ${height} L 0 ${height} Z`;

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      className="w-full overflow-visible"
      style={{ height }}
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.32" />
          <stop offset="100%" stopColor={color} stopOpacity="0.0" />
        </linearGradient>
      </defs>
      <path d={areaPath} fill={`url(#${gradId})`} />
      <path
        d={linePath}
        fill="none"
        stroke={color}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
});
