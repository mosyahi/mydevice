import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Search,
  Activity,
  Cpu,
  HardDrive,
  ShieldCheck,
  Wrench,
  HelpCircle,
  Globe,
  FileDown,
  Flame,
  PictureInPicture2,
  Sun,
  Shield,
  CornerDownLeft,
} from "lucide-react";
import type { NavTab } from "../types";

export interface PaletteCommand {
  id: string;
  label: string;
  category: string;
  keywords: string;
  icon: React.ComponentType<{ className?: string; style?: React.CSSProperties }>;
  run: () => void;
}

interface CommandPaletteProps {
  onClose: () => void;
  onNavigate: (tab: NavTab) => void;
  onQuickAction: (action: string) => void;
  onExportReport: () => void;
  onToggleFocus: () => void;
  onToggleWidget: () => void;
  onToggleLightMode: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  onClose,
  onNavigate,
  onQuickAction,
  onExportReport,
  onToggleFocus,
  onToggleWidget,
  onToggleLightMode,
}) => {
  const [query, setQuery] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const commands = useMemo<PaletteCommand[]>(
    () => [
      { id: "nav_dash", label: "Buka System Overview (Dashboard)", category: "Navigasi", keywords: "home dashboard overview cpu ram", icon: Activity, run: () => onNavigate("dashboard") },
      { id: "nav_proc", label: "Buka Process Manager", category: "Navigasi", keywords: "task manager kill brave chrome ram", icon: Cpu, run: () => onNavigate("processes") },
      { id: "nav_stor", label: "Buka Storage, Treemap & Cleaner", category: "Navigasi", keywords: "disk cleaner treemap duplicate node_modules apps", icon: HardDrive, run: () => onNavigate("storage") },
      { id: "nav_sec", label: "Buka Security Center, Firewall & LAN", category: "Navigasi", keywords: "security defender firewall port wifi lan privacy", icon: ShieldCheck, run: () => onNavigate("security") },
      { id: "nav_tools", label: "Buka System Tools, SSD & Privacy Tweaker", category: "Navigasi", keywords: "ssd smart battery power plan privacy telemetry", icon: Wrench, run: () => onNavigate("tools") },
      { id: "nav_help", label: "Buka Bantuan, Panduan & Tutorial", category: "Navigasi", keywords: "help tutorial faq guide shortcut github", icon: HelpCircle, run: () => onNavigate("help") },
      { id: "act_focus", label: "Toggle Focus / Gaming Mode", category: "Aksi Cepat", keywords: "focus gaming high performance hud", icon: Flame, run: onToggleFocus },
      { id: "act_widget", label: "Toggle Mini Floating HUD Widget", category: "Aksi Cepat", keywords: "widget hud overlay floating", icon: PictureInPicture2, run: onToggleWidget },
      { id: "act_dns", label: "Flush DNS Cache Windows", category: "Aksi Cepat", keywords: "dns flush internet jaringan", icon: Globe, run: () => onQuickAction("flush_dns") },
      { id: "act_def", label: "Jalankan Windows Defender Quick Scan", category: "Aksi Cepat", keywords: "defender antivirus scan virus", icon: Shield, run: () => onQuickAction("defender_quick_scan") },
      { id: "act_rep", label: "Export Device Health Report (HTML)", category: "Aksi Cepat", keywords: "export report html laporan kesehatan", icon: FileDown, run: onExportReport },
      { id: "act_theme", label: "Ganti Dark Mode / Light Mode", category: "Tampilan", keywords: "theme dark light mode warna", icon: Sun, run: onToggleLightMode },
    ],
    [onNavigate, onQuickAction, onExportReport, onToggleFocus, onToggleWidget, onToggleLightMode]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    return commands.filter(
      (c) =>
        c.label.toLowerCase().includes(q) ||
        c.category.toLowerCase().includes(q) ||
        c.keywords.toLowerCase().includes(q)
    );
  }, [commands, query]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    setSelectedIdx(0);
  }, [query]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedIdx((prev) => (prev + 1) % Math.max(filtered.length, 1));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedIdx((prev) => (prev - 1 + Math.max(filtered.length, 1)) % Math.max(filtered.length, 1));
      } else if (e.key === "Enter" && filtered[selectedIdx]) {
        e.preventDefault();
        filtered[selectedIdx].run();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [filtered, selectedIdx, onClose]);

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-start justify-center pt-20 p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl rounded-xl bg-slate-900 border border-slate-700 shadow-2xl overflow-hidden"
      >
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-slate-800">
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Ketik perintah, fitur, atau halaman (misal: flush, focus, firewall, help)..."
            className="flex-1 bg-transparent text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none"
          />
          <kbd className="px-1.5 py-0.5 rounded bg-slate-800 text-[10px] font-mono text-slate-400">
            ESC
          </kbd>
        </div>

        <div className="max-h-80 overflow-y-auto p-1.5">
          {filtered.map((cmd, idx) => {
            const Icon = cmd.icon;
            const active = idx === selectedIdx;
            return (
              <button
                key={cmd.id}
                onMouseEnter={() => setSelectedIdx(idx)}
                onClick={() => {
                  cmd.run();
                  onClose();
                }}
                className={`w-full flex items-center justify-between gap-3 px-3 py-2 rounded-lg text-left text-xs transition cursor-pointer ${
                  active
                    ? "bg-slate-800 text-slate-50 font-semibold"
                    : "text-slate-300 hover:bg-slate-800/50"
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon
                    className="w-4 h-4 shrink-0"
                    style={active ? { color: "var(--accent-hex)" } : undefined}
                  />
                  <span className="truncate">{cmd.label}</span>
                </span>
                <span className="flex items-center gap-2 shrink-0 text-[10px] text-slate-500">
                  <span>{cmd.category}</span>
                  {active && <CornerDownLeft className="w-3 h-3 text-slate-400" />}
                </span>
              </button>
            );
          })}
          {filtered.length === 0 && (
            <div className="py-8 text-center text-xs text-slate-500">
              Tidak ada perintah yang cocok dengan "{query}".
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
