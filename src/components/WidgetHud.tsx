import React, { useEffect, useState } from "react";
import { Cpu, MemoryStick, ArrowDown, ArrowUp, Maximize2, X, Monitor } from "lucide-react";
import { api } from "../api";
import type { SystemSnapshot } from "../types";
import { formatSpeed } from "../utils/format";

export const WidgetHud: React.FC = () => {
  const [snap, setSnap] = useState<SystemSnapshot | null>(null);

  useEffect(() => {
    let active = true;
    const poll = async () => {
      try {
        const s = await api.getSystemSnapshot();
        if (active) setSnap(s);
      } catch {
        // ignore
      }
    };
    poll();
    const id = setInterval(poll, 1500);
    return () => {
      active = false;
      clearInterval(id);
    };
  }, []);

  return (
    <div className="h-screen w-screen bg-slate-950/95 text-slate-100 border border-cyan-500/35 rounded-xl flex flex-col justify-between p-3 select-none overflow-hidden shadow-2xl">
      {/* Draggable Top Bar */}
      <div
        data-tauri-drag-region
        className="flex items-center justify-between cursor-move pb-1.5 border-b border-slate-800/80"
      >
        <div data-tauri-drag-region className="flex items-center gap-1.5 text-[11px] font-bold text-cyan-300">
          <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
          MyDevice HUD
        </div>
        <div className="flex items-center gap-1">
          <button
            onClick={() => api.showMainWindow()}
            title="Buka Jendela Utama"
            className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-cyan-300 cursor-pointer"
          >
            <Maximize2 className="w-3 h-3" />
          </button>
          <button
            onClick={() => api.toggleWidget()}
            title="Tutup HUD"
            className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-rose-400 cursor-pointer"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* Metrics */}
      <div className="grid grid-cols-3 gap-2 pt-2">
        <div className="rounded-lg bg-slate-900/90 border border-slate-800 px-2 py-1.5">
          <div className="flex items-center gap-1 text-[10px] text-slate-400">
            <Cpu className="w-3 h-3 text-cyan-400" /> CPU
          </div>
          <div className="text-sm font-bold text-cyan-300 tabular-nums">
            {snap ? `${snap.cpuUsage.toFixed(0)}%` : "--"}
          </div>
        </div>
        <div className="rounded-lg bg-slate-900/90 border border-slate-800 px-2 py-1.5">
          <div className="flex items-center gap-1 text-[10px] text-slate-400">
            <MemoryStick className="w-3 h-3 text-emerald-400" /> RAM
          </div>
          <div className="text-sm font-bold text-emerald-300 tabular-nums">
            {snap ? `${snap.memoryPercent.toFixed(0)}%` : "--"}
          </div>
        </div>
        <div className="rounded-lg bg-slate-900/90 border border-slate-800 px-2 py-1.5">
          <div className="flex items-center gap-1 text-[10px] text-slate-400">
            <Monitor className="w-3 h-3 text-amber-400" /> GPU
          </div>
          <div className="text-sm font-bold text-amber-300 tabular-nums">
            {snap?.gpu?.utilizationPercent != null
              ? `${snap.gpu.utilizationPercent.toFixed(0)}%`
              : "N/A"}
          </div>
        </div>
      </div>

      {/* Network strip */}
      <div className="flex items-center justify-between text-[10px] text-slate-400 pt-1.5">
        <span className="flex items-center gap-1 text-sky-300 font-mono">
          <ArrowDown className="w-3 h-3" />
          {snap ? formatSpeed(snap.netRxBytesPerSec) : "0 B/s"}
        </span>
        <span className="flex items-center gap-1 text-violet-300 font-mono">
          <ArrowUp className="w-3 h-3" />
          {snap ? formatSpeed(snap.netTxBytesPerSec) : "0 B/s"}
        </span>
      </div>
    </div>
  );
};
