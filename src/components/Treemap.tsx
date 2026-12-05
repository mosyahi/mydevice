import React from "react";
import type { StorageEntry } from "../types";
import { formatBytes } from "../utils/format";

interface TreemapProps {
  items: StorageEntry[];
  onDrillDown: (path: string) => void;
}

const PALETTE = [
  "from-cyan-600/80 to-cyan-800/80 border-cyan-400/40",
  "from-emerald-600/80 to-emerald-800/80 border-emerald-400/40",
  "from-violet-600/80 to-violet-800/80 border-violet-400/40",
  "from-amber-600/80 to-amber-800/80 border-amber-400/40",
  "from-sky-600/80 to-sky-800/80 border-sky-400/40",
  "from-rose-600/80 to-rose-800/80 border-rose-400/40",
  "from-teal-600/80 to-teal-800/80 border-teal-400/40",
  "from-indigo-600/80 to-indigo-800/80 border-indigo-400/40",
];

export const StorageTreemap: React.FC<TreemapProps> = ({ items, onDrillDown }) => {
  const visible = items.filter((i) => i.sizeBytes > 0).slice(0, 14);
  if (visible.length === 0) return null;

  const total = visible.reduce((sum, i) => sum + i.sizeBytes, 0) || 1;
  // Split into 2 balanced rows for a clean interactive treemap layout
  const row1: StorageEntry[] = [];
  const row2: StorageEntry[] = [];
  let row1Sum = 0;
  for (const item of visible) {
    if (row1Sum < total * 0.55 || row1.length < 3) {
      row1.push(item);
      row1Sum += item.sizeBytes;
    } else {
      row2.push(item);
    }
  }

  const renderRow = (row: StorageEntry[], offset: number, heightClass: string) => {
    const rowSum = row.reduce((s, i) => s + i.sizeBytes, 0) || 1;
    return (
      <div className={`flex w-full gap-1.5 ${heightClass}`}>
        {row.map((item, idx) => {
          const widthPct = Math.max(6, (item.sizeBytes / rowSum) * 100);
          const color = PALETTE[(idx + offset) % PALETTE.length];
          return (
            <button
              key={item.path}
              type="button"
              onClick={() => item.isDir && onDrillDown(item.path)}
              title={`${item.name} — ${formatBytes(item.sizeBytes)} (${item.percent.toFixed(1)}%)${
                item.isDir ? "\nKlik untuk membuka folder ini" : ""
              }`}
              style={{ flexGrow: widthPct, flexBasis: `${Math.min(widthPct, 40)}%` }}
              className={`min-w-[54px] rounded-xl border bg-gradient-to-br p-2.5 text-left overflow-hidden flex flex-col justify-between transition hover:brightness-115 ${color} ${
                item.isDir ? "cursor-pointer" : "cursor-default"
              }`}
            >
              <div className="text-[11px] font-bold text-white truncate drop-shadow-sm">
                {item.isDir ? "📁 " : "📄 "}
                {item.name}
              </div>
              <div>
                <div className="text-xs font-extrabold text-white/95 tabular-nums truncate">
                  {formatBytes(item.sizeBytes)}
                </div>
                <div className="text-[10px] text-white/75 tabular-nums">
                  {item.percent.toFixed(1)}%
                </div>
              </div>
            </button>
          );
        })}
      </div>
    );
  };

  return (
    <div className="rounded-2xl bg-slate-900/75 border border-slate-800/80 p-4 space-y-2">
      <div className="flex items-center justify-between text-xs">
        <span className="font-semibold text-slate-200">Visual Storage Treemap</span>
        <span className="text-[11px] text-slate-500">Klik kotak folder untuk drill-down</span>
      </div>
      <div className="space-y-1.5">
        {renderRow(row1, 0, "h-28")}
        {row2.length > 0 && renderRow(row2, row1.length, "h-22")}
      </div>
    </div>
  );
};
