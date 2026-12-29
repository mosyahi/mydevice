import React from "react";
import { Folder, File } from "lucide-react";
import type { AppLanguage, StorageEntry } from "../types";
import { formatBytes } from "../utils/format";

interface TreemapProps {
  items: StorageEntry[];
  disabled?: boolean;
  language?: AppLanguage;
  onDrillDown: (path: string) => void;
}

const STRIPE_COLORS = [
  "var(--accent-hex)",
  "var(--ind-ink-2)",
  "var(--ind-warn)",
  "var(--ind-ok)",
  "#64748b",
  "var(--ind-bad)",
  "#94a3b8",
  "var(--ind-muted)",
];

export const StorageTreemap: React.FC<TreemapProps> = ({
  items,
  disabled = false,
  language = "id",
  onDrillDown,
}) => {
  const visible = items.filter((i) => i.sizeBytes > 0).slice(0, 14);
  if (visible.length === 0) return null;

  const total = visible.reduce((sum, i) => sum + i.sizeBytes, 0) || 1;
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
          const stripe = STRIPE_COLORS[(idx + offset) % STRIPE_COLORS.length];
          return (
            <button
              key={item.path}
              type="button"
              disabled={disabled}
              onClick={() => !disabled && item.isDir && onDrillDown(item.path)}
              title={`${item.name} — ${formatBytes(item.sizeBytes)} (${item.percent.toFixed(1)}%)`}
              style={{
                flexGrow: widthPct,
                flexBasis: `${Math.min(widthPct, 40)}%`,
                borderTopColor: stripe,
              }}
              className={`min-w-[58px] rounded-[5px] bg-[var(--ind-mod)] hover:bg-[var(--ind-mod-2)] border border-[var(--ind-line-strong)] hover:border-[var(--accent-hex)] border-t-[3px] p-2.5 text-left overflow-hidden flex flex-col justify-between transition disabled:opacity-60 ${
                item.isDir && !disabled ? "cursor-pointer" : "cursor-default"
              }`}
            >
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--ind-ink)] truncate">
                {item.isDir ? (
                  <Folder className="w-3.5 h-3.5 shrink-0" style={{ color: stripe }} />
                ) : (
                  <File className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--ind-muted)" }} />
                )}
                <span className="truncate">{item.name}</span>
              </div>
              <div>
                <div className="ind-mono text-[12px] font-bold text-[var(--ind-ink)] truncate">
                  {formatBytes(item.sizeBytes)}
                </div>
                <div className="ind-mono text-[10px] text-[var(--ind-muted)]">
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
    <div className="ind-mod p-4 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="ind-head text-[var(--ind-ink)]">Visual Storage Treemap</span>
        <span className="ind-mono text-[10.5px] text-[var(--ind-muted)]">
          {language === "en" ? "Click a folder to drill down" : "Klik folder untuk masuk ke dalamnya"}
        </span>
      </div>
      <div className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-1.5 space-y-1.5">
        {renderRow(row1, 0, "h-26")}
        {row2.length > 0 && renderRow(row2, row1.length, "h-20")}
      </div>
    </div>
  );
};
