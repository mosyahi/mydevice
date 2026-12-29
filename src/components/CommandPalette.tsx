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
  MemoryStick,
  Stethoscope,
  BatteryCharging,
  Monitor,
  Lock,
  Package,
  FileSearch,
  EyeOff,
  Settings,
} from "lucide-react";
import type { AppLanguage, NavTab } from "../types";

export interface PaletteCommand {
  id: string;
  label: string;
  category: string;
  keywords: string;
  icon: React.ComponentType<{ className?: string; style?: React.CSSProperties }>;
  run: () => void;
}

interface CommandPaletteProps {
  language: AppLanguage;
  onClose: () => void;
  onNavigate: (tab: NavTab, subTab?: string) => void;
  onQuickAction: (action: string) => void;
  onTrimRam: () => void;
  onOpenDiagnose: () => void;
  onExportReport: () => void;
  onToggleFocus: () => void;
  onToggleWidget: () => void;
  onToggleLightMode: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  language,
  onClose,
  onNavigate,
  onQuickAction,
  onTrimRam,
  onOpenDiagnose,
  onExportReport,
  onToggleFocus,
  onToggleWidget,
  onToggleLightMode,
}) => {
  const en = language === "en";
  const [query, setQuery] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const commands = useMemo<PaletteCommand[]>(
    () => [
      { id: "nav_dash", label: en ? "Open System Overview (Dashboard)" : "Buka System Overview (Dashboard)", category: en ? "Navigation" : "Navigasi", keywords: "home dashboard overview cpu ram", icon: Activity, run: () => onNavigate("dashboard") },
      { id: "nav_proc", label: en ? "Open Process Manager & Dev Port Killer" : "Buka Process Manager & Dev Port Killer", category: en ? "Navigation" : "Navigasi", keywords: "task manager kill port 3000 5173 brave chrome ram", icon: Cpu, run: () => onNavigate("processes") },
      { id: "nav_bat", label: en ? "Open Battery Health & Live Power" : "Buka Battery Health & Daya Real-Time", category: "Hardware Health", keywords: "battery baterai watt voltage cycle health wake lock sleep power plan", icon: BatteryCharging, run: () => onNavigate("health", "battery") },
      { id: "nav_ssd", label: en ? "Open SSD / Storage Health (S.M.A.R.T.)" : "Buka SSD / Storage Health (S.M.A.R.T.)", category: "Hardware Health", keywords: "ssd hdd nvme sata smart wear temp suhu disk health", icon: HardDrive, run: () => onNavigate("health", "ssd") },
      { id: "nav_ram", label: en ? "Open RAM Health & DIMM Slots" : "Buka RAM Health & Detail Slot DIMM", category: "Hardware Health", keywords: "ram memory dimm ddr5 ddr4 commit charge whea mdsched pressure", icon: MemoryStick, run: () => onNavigate("health", "ram") },
      { id: "nav_therm", label: en ? "Open Thermal, GPU Driver & Refresh Rate" : "Buka Thermal, Driver GPU & Refresh Rate", category: "Hardware Health", keywords: "thermal suhu throttling gpu driver refresh rate hz 60 144 display", icon: Flame, run: () => onNavigate("health", "thermal") },
      { id: "nav_stab", label: en ? "Open System Stability & Crash History" : "Buka Stabilitas Sistem & Riwayat Crash", category: "Hardware Health", keywords: "stability stabilitas crash hang bsod bugcheck kernel power 41", icon: Shield, run: () => onNavigate("health", "stability") },
      { id: "nav_specs", label: en ? "Open Device Specifications" : "Buka Spesifikasi Perangkat", category: "Hardware Health", keywords: "specs spesifikasi hardware cpu gpu bios motherboard os", icon: Monitor, run: () => onNavigate("health", "specs") },
      { id: "nav_stor", label: en ? "Open Safe Cleaner" : "Buka Safe Cleaner", category: "Storage & Clean", keywords: "disk cleaner sampah temp recycle bin", icon: HardDrive, run: () => onNavigate("storage", "cleaner") },
      { id: "nav_locks", label: en ? "Open File Lock Hunter" : "Buka File Lock Hunter", category: "Storage & Clean", keywords: "file lock unlock pengunci restart manager", icon: Lock, run: () => onNavigate("storage", "locks") },
      { id: "nav_apps", label: en ? "Open Installed Apps & Winget Updater" : "Buka Installed Apps & Winget Updater", category: "Storage & Clean", keywords: "installed apps uninstall winget update", icon: Package, run: () => onNavigate("storage", "apps") },
      { id: "nav_sec", label: en ? "Open Security Audit & Watchdog" : "Buka Audit Keamanan & Watchdog", category: "Security", keywords: "security defender audit watchdog threat startup", icon: ShieldCheck, run: () => onNavigate("security", "audit") },
      { id: "nav_dns", label: en ? "Open DNS Speed Switcher & Hosts Shield" : "Buka DNS Speed Switcher & Hosts Shield", category: "Security", keywords: "dns cloudflare adguard hosts hijack", icon: Globe, run: () => onNavigate("security", "dns") },
      { id: "nav_scan", label: en ? "Open File Scanner (VirusTotal)" : "Buka File Scanner (VirusTotal)", category: "Security", keywords: "virustotal vt hash sha256 blake3 scanner", icon: FileSearch, run: () => onNavigate("security", "scanner") },
      { id: "nav_tools", label: en ? "Open Auto-Booster & Quick Actions" : "Buka Auto-Booster & Aksi Cepat", category: "System Tools", keywords: "auto booster game rules power plan quick action", icon: Wrench, run: () => onNavigate("tools", "booster") },
      { id: "nav_priv", label: en ? "Open Privacy Hardening Tweaker" : "Buka Privacy Hardening Tweaker", category: "System Tools", keywords: "privacy telemetry hardening windows", icon: EyeOff, run: () => onNavigate("tools", "privacy") },
      { id: "nav_help", label: en ? "Open Help, Guide & Tutorial" : "Buka Bantuan, Panduan & Tutorial", category: en ? "Navigation" : "Navigasi", keywords: "help tutorial faq guide shortcut github", icon: HelpCircle, run: () => onNavigate("help") },
      { id: "nav_settings", label: en ? "Open Application Settings & Widget Studio" : "Buka Pengaturan Aplikasi & Widget Studio", category: en ? "Navigation" : "Navigasi", keywords: "settings pengaturan tema widget hud opacity tray alert startup", icon: Settings, run: () => onNavigate("settings") },
      { id: "act_diag", label: en ? 'Quick Diagnose: "Why Is My Laptop Slow / Hot?"' : 'Diagnosa Cepat: "Kenapa Laptop Lemot / Panas?"', category: en ? "Quick Action" : "Aksi Cepat", keywords: "diagnose diagnosa lemot panas slow hot lag bottleneck", icon: Stethoscope, run: onOpenDiagnose },
      { id: "act_ram", label: en ? "Safe RAM Trim (Free Idle Working Sets)" : "Trim RAM Aman (Bebaskan Memori Mengendap)", category: en ? "Quick Action" : "Aksi Cepat", keywords: "ram trim memory free clean boost working set", icon: MemoryStick, run: onTrimRam },
      { id: "act_mdsched", label: en ? "Open Windows Memory Diagnostic (mdsched)" : "Buka Windows Memory Diagnostic (mdsched)", category: en ? "Quick Action" : "Aksi Cepat", keywords: "mdsched memory test tes ram diagnostic bsod", icon: MemoryStick, run: () => onQuickAction("open_memory_diagnostic") },
      { id: "act_focus", label: en ? "Toggle Focus / Gaming Mode" : "Toggle Focus / Gaming Mode", category: en ? "Quick Action" : "Aksi Cepat", keywords: "focus gaming high performance hud", icon: Flame, run: onToggleFocus },
      { id: "act_widget", label: en ? "Toggle Mini Floating HUD Widget" : "Toggle Mini Floating HUD Widget", category: en ? "Quick Action" : "Aksi Cepat", keywords: "widget hud overlay floating", icon: PictureInPicture2, run: onToggleWidget },
      { id: "act_dns", label: en ? "Flush Windows DNS Cache" : "Flush DNS Cache Windows", category: en ? "Quick Action" : "Aksi Cepat", keywords: "dns flush internet jaringan network", icon: Globe, run: () => onQuickAction("flush_dns") },
      { id: "act_def", label: en ? "Run Windows Defender Quick Scan" : "Jalankan Windows Defender Quick Scan", category: en ? "Quick Action" : "Aksi Cepat", keywords: "defender antivirus scan virus", icon: Shield, run: () => onQuickAction("defender_quick_scan") },
      { id: "act_rep", label: en ? "Export Device Health Report (HTML)" : "Export Device Health Report (HTML)", category: en ? "Quick Action" : "Aksi Cepat", keywords: "export report html laporan kesehatan", icon: FileDown, run: onExportReport },
      { id: "act_theme", label: en ? "Switch Dark Mode / Light Mode" : "Ganti Dark Mode / Light Mode", category: en ? "Appearance" : "Tampilan", keywords: "theme dark light mode warna", icon: Sun, run: onToggleLightMode },
    ],
    [en, onNavigate, onQuickAction, onTrimRam, onOpenDiagnose, onExportReport, onToggleFocus, onToggleWidget, onToggleLightMode]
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

  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);

  useEffect(() => {
    setSelectedIdx(0);
  }, [query]);

  useEffect(() => {
    itemRefs.current[selectedIdx]?.scrollIntoView({ block: "nearest" });
  }, [selectedIdx]);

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
      className="fixed inset-0 z-50 bg-black/70 flex items-start justify-center pt-20 p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl rounded-[8px] bg-[var(--ind-bg)] border border-[var(--ind-line-strong)] shadow-2xl overflow-hidden"
      >
        <div className="flex items-center gap-2.5 px-4 py-3 bg-[var(--ind-rail)] border-b border-[var(--ind-line)]">
          <Search className="w-4 h-4 shrink-0" style={{ color: "var(--accent-hex)" }} />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              en
                ? "Type a command, feature, or page (e.g. diagnose, lock, winget, dns, hosts, booster, sleep)..."
                : "Ketik perintah, fitur, atau halaman (misal: diagnosa, lock, winget, dns, hosts, booster, tidur)..."
            }
            className="flex-1 bg-transparent text-[13px] text-[var(--ind-ink)] placeholder:text-[var(--ind-muted)] focus:outline-none"
          />
          <kbd className="px-1.5 py-0.5 rounded-[3px] bg-[var(--ind-mod)] border border-[var(--ind-line-strong)] ind-mono text-[10px] font-bold text-[var(--ind-muted)]">
            ESC
          </kbd>
        </div>

        <div className="max-h-80 overflow-y-auto p-1.5 space-y-0.5">
          {filtered.map((cmd, idx) => {
            const Icon = cmd.icon;
            const active = idx === selectedIdx;
            return (
              <button
                key={cmd.id}
                ref={(el) => {
                  itemRefs.current[idx] = el;
                }}
                onMouseEnter={() => setSelectedIdx(idx)}
                onClick={() => {
                  cmd.run();
                  onClose();
                }}
                className={`w-full flex items-center justify-between gap-3 px-3 py-2 rounded-[4px] border text-left text-[12px] transition cursor-pointer ${
                  active
                    ? "font-semibold"
                    : "border-transparent text-[var(--ind-ink-2)] hover:bg-[var(--ind-mod)]"
                }`}
                style={
                  active
                    ? {
                        backgroundColor: "var(--ind-mod-2)",
                        borderColor: "var(--ind-line-strong)",
                        borderLeftWidth: "2px",
                        borderLeftColor: "var(--accent-hex)",
                        color: "var(--ind-ink)",
                      }
                    : undefined
                }
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon
                    className="w-3.5 h-3.5 shrink-0"
                    style={active ? { color: "var(--accent-hex)" } : undefined}
                  />
                  <span className="truncate">{cmd.label}</span>
                </span>
                <span className="flex items-center gap-2 shrink-0">
                  <span className="ind-mono text-[9.5px] uppercase tracking-[0.06em] px-1.5 py-[1px] rounded-[3px] bg-[var(--ind-rail)] border border-[var(--ind-line)] text-[var(--ind-muted)]">
                    {cmd.category}
                  </span>
                  {active && (
                    <CornerDownLeft
                      className="w-3 h-3 shrink-0"
                      style={{ color: "var(--accent-hex)" }}
                    />
                  )}
                </span>
              </button>
            );
          })}
          {filtered.length === 0 && (
            <div className="py-8 text-center text-[12px] text-[var(--ind-muted)] ind-mono">
              {en
                ? `No commands matching "${query}".`
                : `Tidak ada perintah yang cocok dengan "${query}".`}
            </div>
          )}
        </div>

        <div className="px-3.5 py-2 border-t border-[var(--ind-line)] bg-[var(--ind-rail)] flex items-center justify-between ind-mono text-[9.5px] tracking-[0.06em] uppercase text-[var(--ind-muted)]">
          <span>
            {en
              ? "↑↓ NAVIGATE · ↵ RUN · ESC CLOSE"
              : "↑↓ PILIH · ↵ JALANKAN · ESC TUTUP"}
          </span>
          <span>
            {filtered.length} {en ? "COMMANDS" : "PERINTAH"}
          </span>
        </div>
      </div>
    </div>
  );
};
