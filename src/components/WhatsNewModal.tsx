import React, { useEffect } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { CheckCircle2, ExternalLink, Sparkles, X } from "lucide-react";
import type { AppLanguage } from "../types";

interface WhatsNewModalProps {
  open: boolean;
  version: string;
  customNotes?: string;
  language: AppLanguage;
  onClose: () => void;
}

export const WhatsNewModal: React.FC<WhatsNewModalProps> = ({
  open,
  version,
  customNotes,
  language,
  onClose,
}) => {
  const en = language === "en";

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const trimmedNotes = (customNotes ?? "").trim();
  const parsedNoteLines = trimmedNotes
    ? trimmedNotes
        .split(/\r?\n/)
        .map((line) => line.replace(/^[-*#]+\s*/, "").trim())
        .filter((line) => line.length > 0 && !line.startsWith("["))
    : [];

  const defaultHighlights = en
    ? [
        {
          title: "Smarter Active Shield & Alert Deduplication (v3.3.2)",
          desc: "Caches Windows Authenticode checks so trusted signed updaters in Temp/Downloads no longer trigger false alarms, groups multi-IP alerts per PID, and cleans up matching alerts in one whitelist click.",
        },
        {
          title: "System Tray Pro Menu",
          desc: "Live checkmarks, Taskbar Icon Mode submenu (Temp °C / CPU % / Logo), adaptive Power & OEM Thermal menu, Quick Clean, Active Shield Scan, and quick page navigation.",
        },
        {
          title: "Custom Keyboard Shortcuts",
          desc: "New Shortcuts tab in Settings with a Click-to-Record editor for Global and In-App hotkeys, live OS re-registration, and duplicate/reserved guards.",
        },
        {
          title: "Windows Defender Custom Scan & Update",
          desc: "On-demand Folder, File, or USB scans and 1-click Defender signature updates directly inside Security → Audit.",
        },
        {
          title: "Active Shield Whitelist & Reliability",
          desc: "Manage trusted processes/fingerprints directly in Security → Active Shield, plus live scan pulse and async background stability fixes.",
        },
        {
          title: "Low-RAM Mode (Lite Mode)",
          desc: "Toggle Lite Mode from the Titlebar, Status Bar, or Settings to throttle polling (≥ 3.5s), simplify visual effects, and trim WebView2 memory.",
        },
        {
          title: "Live Status Bar & UI Polish",
          desc: "Desktop-native bottom bar showing Active Shield, Lite Mode, temperature, free RAM, CPU %, battery, and version with refined Dark/Light contrast.",
        },
      ]
    : [
        {
          title: "Active Shield Lebih Pintar & Anti-Spam Alert (v3.3.2)",
          desc: "Verifikasi Authenticode ter-cache agar updater resmi bertanda tangan valid di Temp/Downloads tidak kena false-positive, menggabungkan multi-IP per PID ke 1 kartu alert, dan membersihkan alert terkait dalam 1 klik whitelist.",
        },
        {
          title: "System Tray Pro",
          desc: "Indikator centang live, submenu Mode Ikon Taskbar (Suhu °C / CPU % / Logo), Power & Thermal OEM, Quick Clean, Pindai Active Shield, dan navigasi cepat.",
        },
        {
          title: "Pintasan Keyboard Kustom",
          desc: "Tab Shortcuts baru di Pengaturan dengan editor Klik-untuk-Rekam untuk hotkey Global & In-App, registrasi ulang real-time, serta proteksi duplikat.",
        },
        {
          title: "Pindai Kustom & Update Defender",
          desc: "Pindai Folder, File, atau USB sesuai pilihan dan perbarui definisi Windows Defender 1-klik langsung dari Security → Audit.",
        },
        {
          title: "Whitelist Active Shield & Stabilitas",
          desc: "Kelola daftar proses/fingerprint tepercaya langsung di Security → Active Shield, lengkap dengan pulse scan live dan perbaikan state async.",
        },
        {
          title: "Mode Hemat RAM (Lite Mode)",
          desc: "Aktifkan dari Titlebar, Status Bar, atau Pengaturan untuk membatasi polling (≥ 3,5 dtk), meringankan efek visual, dan memangkas memori WebView2.",
        },
        {
          title: "Live Status Bar & Poles UI",
          desc: "Bar status desktop di bagian bawah menampilkan Active Shield, Lite Mode, suhu, RAM bebas, CPU %, baterai, dan versi dengan kontras Dark/Light lebih rapi.",
        },
      ];

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 bg-gradient-to-r from-cyan-500/12 via-slate-900 to-emerald-500/12 border-b border-slate-800 flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-cyan-500/15 border border-cyan-500/35 flex items-center justify-center shrink-0">
              <Sparkles className="w-5 h-5 text-cyan-400" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-100">
                {en
                  ? `Welcome to MyDevice v${version}`
                  : `Selamat Datang di MyDevice v${version}`}
              </h3>
              <p className="text-[11px] text-slate-400 mt-0.5">
                {en
                  ? "Here is a quick summary of what changed in this update."
                  : "Ringkasan perubahan terbaru yang baru saja terpasang."}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="px-5 py-4 max-h-80 overflow-y-auto space-y-2.5">
          {parsedNoteLines.length > 0
            ? parsedNoteLines.slice(0, 18).map((line, i) => (
                <div
                  key={i}
                  className="flex items-start gap-2.5 text-xs text-slate-200 leading-relaxed"
                >
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                  <span>{line}</span>
                </div>
              ))
            : defaultHighlights.map((item, i) => (
                <div
                  key={i}
                  className="rounded-xl bg-slate-950/70 border border-slate-800 p-3 flex items-start gap-2.5"
                >
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  <div className="text-xs">
                    <div className="font-semibold text-slate-100">{item.title}</div>
                    <p className="text-[11px] text-slate-400 mt-0.5 leading-snug">{item.desc}</p>
                  </div>
                </div>
              ))}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-800 bg-slate-950/50 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() =>
              openUrl("https://github.com/mosyahi/mydevice/releases/latest").catch(() => {})
            }
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-200 cursor-pointer transition"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            {en ? "View on GitHub" : "Lihat di GitHub"}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white cursor-pointer transition"
          >
            {en ? "Got it" : "Tutup"}
          </button>
        </div>
      </div>
    </div>
  );
};
