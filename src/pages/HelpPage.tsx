import React, { useState } from "react";
import {
  BookOpen,
  Keyboard,
  ShieldCheck,
  HardDrive,
  Cpu,
  Wrench,
  ExternalLink,
  Bug,
  Sparkles,
  RefreshCw,
  HelpCircle,
  CheckCircle2,
} from "lucide-react";
import { api } from "../api";
import type { AppLanguage, UpdateCheckResult } from "../types";

interface HelpPageProps {
  language: AppLanguage;
  onToast: (type: "success" | "error" | "info", text: string) => void;
}

export const HelpPage: React.FC<HelpPageProps> = ({ language, onToast }) => {
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const isEn = language === "en";

  const handleCheckUpdate = async () => {
    setCheckingUpdate(true);
    try {
      const res = await api.checkGithubUpdates();
      setUpdateInfo(res);
      onToast(res.hasUpdate ? "info" : "success", res.message);
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setCheckingUpdate(false);
    }
  };

  const modules = isEn
    ? [
        {
          icon: Cpu,
          title: "Overview & Process Manager",
          desc: "Monitor real-time CPU, RAM, 64-bit GPU VRAM, Physical Disk I/O, and Network speed. In Processes, multi-process apps (like Brave/Chrome) are grouped automatically so 'Close App' closes all tabs & windows cleanly.",
        },
        {
          icon: HardDrive,
          title: "Storage, Treemap & Dev Cleaner",
          desc: "Safely preview and clean Temp, Recycle Bin, browser caches (never touches passwords/cookies), and developer caches. Use Visual Treemap to spot large folders, BLAKE3 Duplicate Finder, and Dev Projects scanner.",
        },
        {
          icon: ShieldCheck,
          title: "Security Center, Watchdog & Firewall",
          desc: "Run a full Windows security audit (Defender, Firewall, UAC, BitLocker, SmartScreen, RDP), inspect Camera/Mic privacy logs, block any app's internet via Windows Firewall, scan LAN devices, and hash files with optional VirusTotal v3.",
        },
        {
          icon: Wrench,
          title: "System Tools & Privacy Tweaker",
          desc: "Check SSD S.M.A.R.T. health, Battery wear & cycle count, switch Power Plans in 1 click, toggle reversible Windows Privacy tweaks (Advertising ID, Bing Search, Tips), and export an HTML Health Report.",
        },
      ]
    : [
        {
          icon: Cpu,
          title: "Overview & Process Manager",
          desc: "Pantau CPU, RAM, GPU VRAM 64-bit, Disk I/O fisik, dan Network secara live. Di Processes, aplikasi multi-proses (seperti Brave/Chrome) otomatis dikelompokkan sehingga tombol 'Tutup App' menutup seluruh jendela dengan tuntas.",
        },
        {
          icon: HardDrive,
          title: "Storage, Treemap & Dev Cleaner",
          desc: "Pindai & bersihkan Temp, Recycle Bin, cache browser (login/cookies tetap 100% aman), dan cache developer. Gunakan Treemap interaktif, Duplicate Finder BLAKE3, dan pemindai folder node_modules/target.",
        },
        {
          icon: ShieldCheck,
          title: "Security Center, Watchdog & Firewall",
          desc: "Audit keamanan Windows (Defender, Firewall, UAC, BitLocker, SmartScreen, RDP), pantau akses Kamera/Mikrofon real-time (Watchdog), blokir internet aplikasi via Firewall, pindai perangkat LAN, dan cek hash file / VirusTotal.",
        },
        {
          icon: Wrench,
          title: "System Tools & Privacy Tweaker",
          desc: "Cek kesehatan SSD (S.M.A.R.T.), kesehatan baterai, ganti Power Plan 1-klik, atur Privacy Tweaker Windows yang aman & bisa dikembalikan ke default, serta export Laporan Kesehatan HTML.",
        },
      ];

  const glossary = isEn
    ? [
        ["Grouped App vs PID", "Modern browsers run 15–30 PIDs at once. Grouped mode lets you end the entire app cleanly instead of killing only one background tab."],
        ["BLAKE3 Hashing", "Ultra-fast cryptographic hash used by Rust to verify byte-for-byte duplicate files and file integrity."],
        ["Authenticode Signature", "Windows digital certificate proving an executable comes from a verified publisher and hasn't been tampered with."],
        ["Administrator Mode", "Required only for system-wide actions like C:\\Windows\\Temp, BitLocker, HKLM Startup deletion, and Windows Firewall rules."],
      ]
    : [
        ["Grup Aplikasi vs PID", "Browser modern (Brave/Chrome) menjalankan 15–30 PID sekaligus. Mode Grup menutup seluruh jendela aplikasi sekaligus, bukan cuma 1 tab."],
        ["BLAKE3 Hashing", "Algoritma hash kriptografi super cepat di Rust untuk memastikan file duplikat benar-benar identik 100%."],
        ["Authenticode Signature", "Tanda tangan digital Windows yang membuktikan file `.exe` berasal dari penerbit resmi dan tidak dimodifikasi."],
        ["Mode Administrator", "Hanya dibutuhkan untuk aksi sistem seperti membersihkan C:\\Windows\\Temp, cek BitLocker, hapus startup HKLM, dan blokir Firewall."],
      ];

  const shortcuts = [
    ["Ctrl + K", isEn ? "Open Command Palette (jump to any page or run quick action)" : "Buka Command Palette (cari halaman atau jalankan aksi cepat)"],
    ["Ctrl + Shift + M", isEn ? "Global hotkey to show / hide MyDevice from anywhere" : "Shortcut global untuk menampilkan / menyembunyikan MyDevice dari mana saja"],
    ["Esc", isEn ? "Close modal or Command Palette" : "Tutup modal atau Command Palette"],
  ];

  return (
    <div className="space-y-5 pb-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-800">
        <div>
          <h2 className="text-lg font-bold text-slate-50 tracking-tight flex items-center gap-2">
            <BookOpen className="w-5 h-5 text-cyan-400" />
            {isEn ? "Help, Guide & About MyDevice" : "Bantuan, Panduan & Tentang MyDevice"}
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            {isEn
              ? "Quick tutorial, keyboard shortcuts, glossary, and open-source project links"
              : "Tutorial singkat, daftar shortcut, kamus istilah, dan tautan open-source resmi"}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={handleCheckUpdate}
            disabled={checkingUpdate}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-semibold text-white cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checkingUpdate ? "animate-spin" : ""}`} />
            {isEn ? "Check for Updates" : "Cek Pembaruan (GitHub)"}
          </button>
          <button
            onClick={() =>
              api
                .openExternalUrl("https://github.com/mosyahi/mydevice")
                .catch((e) => onToast("error", String(e)))
            }
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-medium text-slate-200 cursor-pointer"
          >
            <ExternalLink className="w-3.5 h-3.5" /> GitHub Repo
          </button>
        </div>
      </div>

      {updateInfo && (
        <div className="rounded-xl bg-slate-900 border border-slate-700 p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <div>
              <div className="font-semibold text-slate-100">{updateInfo.message}</div>
              <div className="text-slate-400 text-[11px]">
                Terpasang: v{updateInfo.currentVersion} &middot; Terbaru: v{updateInfo.latestVersion}
              </div>
            </div>
          </div>
          <button
            onClick={() =>
              api.openExternalUrl(updateInfo.releaseUrl).catch((e) => onToast("error", String(e)))
            }
            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-cyan-300 font-semibold cursor-pointer"
          >
            Buka Releases &rarr;
          </button>
        </div>
      )}

      {/* Module Guide Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        {modules.map((m) => {
          const Icon = m.icon;
          return (
            <div key={m.title} className="rounded-xl bg-slate-900 border border-slate-800 p-4 space-y-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                <Icon className="w-4 h-4 text-cyan-400 shrink-0" />
                {m.title}
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">{m.desc}</p>
            </div>
          );
        })}
      </div>

      {/* Shortcuts & Glossary */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-xl bg-slate-900 border border-slate-800 p-4 space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-100 uppercase tracking-wider">
            <Keyboard className="w-4 h-4 text-cyan-400" />
            {isEn ? "Keyboard Shortcuts" : "Shortcut Keyboard"}
          </div>
          <div className="divide-y divide-slate-800 rounded-lg bg-slate-950 border border-slate-800 px-3 text-xs">
            {shortcuts.map(([key, desc]) => (
              <div key={key} className="py-2.5 flex items-center justify-between gap-3">
                <span className="text-slate-300">{desc}</span>
                <kbd className="px-2 py-0.5 rounded bg-slate-800 border border-slate-700 font-mono text-[11px] text-cyan-300 shrink-0">
                  {key}
                </kbd>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-xl bg-slate-900 border border-slate-800 p-4 space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-100 uppercase tracking-wider">
            <HelpCircle className="w-4 h-4 text-cyan-400" />
            {isEn ? "Key Concepts & FAQ" : "Kamus Istilah & FAQ"}
          </div>
          <div className="space-y-2.5">
            {glossary.map(([term, exp]) => (
              <div key={term} className="rounded-lg bg-slate-950 border border-slate-800 p-3 text-xs">
                <div className="font-semibold text-slate-100">{term}</div>
                <div className="text-[11px] text-slate-400 mt-0.5 leading-relaxed">{exp}</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Open Source Links Footer */}
      <div className="rounded-xl bg-slate-900 border border-slate-800 p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-3">
          <img src="/logo.png" alt="MyDevice" className="w-8 h-8 object-contain" />
          <div>
            <div className="font-bold text-slate-100">MyDevice v2.8.1 — Open Source (MIT License)</div>
            <div className="text-[11px] text-slate-400">
              Built with Rust &amp; Tauri v2 by Mosyahi &middot; 100% local, zero telemetry
            </div>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() =>
              api
                .openExternalUrl(
                  "https://github.com/mosyahi/mydevice/issues/new?template=bug_report.md"
                )
                .catch((e) => onToast("error", String(e)))
            }
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-200 cursor-pointer"
          >
            <Bug className="w-3.5 h-3.5 text-rose-400" />
            {isEn ? "Report Bug" : "Laporkan Bug"}
          </button>
          <button
            onClick={() =>
              api
                .openExternalUrl(
                  "https://github.com/mosyahi/mydevice/issues/new?template=feature_request.md"
                )
                .catch((e) => onToast("error", String(e)))
            }
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-200 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5 text-amber-400" />
            {isEn ? "Request Feature" : "Usulkan Fitur"}
          </button>
        </div>
      </div>
    </div>
  );
};
