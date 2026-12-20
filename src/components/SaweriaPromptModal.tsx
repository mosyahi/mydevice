import React, { useEffect } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Coffee, ExternalLink, Heart, X } from "lucide-react";
import type { AppLanguage } from "../types";

interface SaweriaPromptModalProps {
  open: boolean;
  language: AppLanguage;
  onLater: () => void;
  onNever: () => void;
}

export const SaweriaPromptModal: React.FC<SaweriaPromptModalProps> = ({
  open,
  language,
  onLater,
  onNever,
}) => {
  const en = language === "en";

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onLater();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onLater]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onLater}
    >
      <div
        className="w-full max-w-md rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 bg-gradient-to-r from-amber-500/12 via-slate-900 to-rose-500/10 border-b border-slate-800 flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/35 flex items-center justify-center shrink-0">
              <Coffee className="w-5 h-5 text-amber-400" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-100">
                {en ? "Enjoying MyDevice?" : "Merasa MyDevice Bermanfaat?"}
              </h3>
              <p className="text-[11px] text-slate-400 mt-0.5">
                {en ? "100% free & open-source — forever" : "100% gratis & open-source selamanya"}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onLater}
            aria-label="Close"
            className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 py-4 space-y-3 text-xs text-slate-300 leading-relaxed">
          <p>
            {en
              ? "MyDevice has zero ads, zero tracking, and no paywalls. If this app saves you time, you can optionally support its developer on Saweria."
              : "MyDevice bebas iklan, bebas telemetri, dan gratis tanpa fitur terkunci. Jika aplikasi ini membantu aktivitas harianmu, dukungan sukarela lewat Saweria sangat berarti."}
          </p>
          <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3 flex items-start gap-2.5 text-[11px] text-slate-400">
            <Heart className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <span>
              {en
                ? "Donations help fund an official Windows Code Signing certificate (so SmartScreen warnings disappear) and ongoing updates."
                : "Donasi membantu biaya sertifikat Windows Code Signing resmi (agar peringatan SmartScreen hilang) dan pengembangan fitur baru."}
            </span>
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-slate-800 bg-slate-950/50 flex flex-col gap-2">
          <button
            type="button"
            onClick={() => {
              openUrl("https://saweria.co/mosyahi").catch(() => {});
              onLater();
            }}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-xs font-bold text-[#0b0e14] cursor-pointer transition"
          >
            <Coffee className="w-4 h-4" />
            {en ? "Support on Saweria" : "Dukung di Saweria"}
            <ExternalLink className="w-3.5 h-3.5" />
          </button>
          <div className="flex items-center justify-between gap-2 pt-0.5">
            <button
              type="button"
              onClick={onNever}
              className="text-[11px] text-slate-500 hover:text-slate-300 cursor-pointer"
            >
              {en ? "Don't show again" : "Jangan tampilkan lagi"}
            </button>
            <button
              type="button"
              onClick={onLater}
              className="px-3 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] font-medium text-slate-200 cursor-pointer transition"
            >
              {en ? "Maybe later" : "Nanti saja"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
