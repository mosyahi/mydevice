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
          title: "1-Click Signed Auto-Updater",
          desc: "Future releases show a 'Restart to Update' button right in the Titlebar with Ed25519 signature verification.",
        },
        {
          title: "Adaptive Power Mode & OEM Thermal",
          desc: "Universal Windows Power Mode Overlays (Best Efficiency / Balanced / Best Performance) plus auto-detected Lenovo LOQ/Legion thermal control.",
        },
        {
          title: "Active Shield & Titlebar Alert Center",
          desc: "5 local real-time sensors (LOLBins, Outbound C2, Hosts hash, ARP/MITM, Cam/Mic) with 1-click containment and unified alert history.",
        },
        {
          title: "Privacy Hardening (14 Safe Tweaks)",
          desc: "Expanded reversible HKCU privacy controls with live Privacy Score and 1-click Apply All Safe.",
        },
        {
          title: "Hardware Health+ & Optimize Now",
          desc: "Unified Health Score banner, NVMe Deep S.M.A.R.T. (TBW, Media Errors, TRIM), Battery Wear History, Device Driver Checker, and 1-click Overview optimization.",
        },
        {
          title: "Native Win32 Turbo Performance",
          desc: "Direct Win32 calls for battery polling, parallel file scanning, and TCP/UDP tables — dramatically faster and lighter.",
        },
      ]
    : [
        {
          title: "Auto-Updater Resmi 1-Klik (Signed)",
          desc: "Rilis berikutnya otomatis memunculkan tombol 'Restart to Update' di Titlebar dengan verifikasi tanda tangan kriptografi Ed25519.",
        },
        {
          title: "Mode Daya Adaptif & Thermal OEM",
          desc: "Overlay Mode Daya Windows universal (Hemat Daya / Seimbang / Performa Maks) ditambah deteksi otomatis kontrol termal Lenovo LOQ/Legion.",
        },
        {
          title: "Active Shield & Alert Center di Titlebar",
          desc: "5 sensor lokal real-time (LOLBins, Outbound C2, hash file hosts, ARP/MITM, Kamera/Mic) lengkap dengan aksi cepat 1-klik dan riwayat peringatan.",
        },
        {
          title: "Privacy Hardening (14 Tweak Aman)",
          desc: "Kontrol privasi HKCU diperluas dengan Skor Privasi dan tombol Terapkan Semua Aman.",
        },
        {
          title: "Hardware Health+ & Optimalkan 1-Klik",
          desc: "Skor Kesehatan terpadu, NVMe Deep S.M.A.R.T. (TBW, Media Errors, TRIM), Riwayat Kesehatan Baterai, Pengecekan Driver, dan tombol Optimalkan di Overview.",
        },
        {
          title: "Performa Turbo Native Win32",
          desc: "Migrasi polling baterai, scan folder paralel, dan inspeksi jaringan ke Win32 native agar jauh lebih cepat dan ringan.",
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
