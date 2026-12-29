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
      className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
      onClick={onLater}
    >
      <div
        className="w-full max-w-md rounded-[8px] bg-[var(--ind-bg)] border border-[var(--ind-line-strong)] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 bg-[var(--ind-rail)] border-b border-[var(--ind-line)] flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-[5px] bg-[var(--ind-mod)] border border-[var(--ind-line-strong)] flex items-center justify-center shrink-0">
              <Coffee className="w-4 h-4" style={{ color: "var(--accent-hex)" }} />
            </div>
            <div>
              <div className="ind-mono text-[9.5px] font-bold tracking-[0.08em] uppercase text-[var(--ind-muted)]">
                SUPPORT
                <span className="mx-1.5" style={{ color: "var(--accent-hex)" }}>
                  /
                </span>
                OPEN SOURCE
              </div>
              <h3 className="text-[14px] font-bold text-[var(--ind-ink)] leading-snug mt-0.5">
                {en ? "Enjoying MyDevice?" : "Merasa MyDevice Bermanfaat?"}
              </h3>
              <p className="text-[11px] text-[var(--ind-muted)] mt-0.5">
                {en ? "100% free & open-source — forever" : "100% gratis & open-source selamanya"}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onLater}
            aria-label="Close"
            className="w-7 h-7 rounded-[4px] bg-[var(--ind-mod)] hover:bg-[var(--ind-mod-2)] border border-[var(--ind-line)] flex items-center justify-center text-[var(--ind-muted)] hover:text-[var(--ind-ink)] transition cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="px-5 py-4 space-y-3 text-[12px] text-[var(--ind-ink-2)] leading-relaxed">
          <p>
            {en
              ? "MyDevice has zero ads, zero tracking, and no paywalls. If this app saves you time, you can optionally support its developer on Saweria."
              : "MyDevice bebas iklan, bebas telemetri, dan gratis tanpa fitur terkunci. Jika aplikasi ini membantu aktivitas harianmu, dukungan sukarela lewat Saweria sangat berarti."}
          </p>
          <div
            className="ind-mod p-3 flex items-start gap-2.5 text-[11px] text-[var(--ind-muted)]"
            style={{ borderLeft: "2px solid var(--accent-hex)" }}
          >
            <Heart
              className="w-4 h-4 shrink-0 mt-0.5"
              style={{ color: "var(--accent-hex)" }}
            />
            <span>
              {en
                ? "Donations help fund an official Windows Code Signing certificate (so SmartScreen warnings disappear) and ongoing updates."
                : "Donasi membantu biaya sertifikat Windows Code Signing resmi (agar peringatan SmartScreen hilang) dan pengembangan fitur baru."}
            </span>
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-[var(--ind-line)] bg-[var(--ind-rail)] flex flex-col gap-2">
          <button
            type="button"
            onClick={() => {
              openUrl("https://saweria.co/mosyahi").catch(() => {});
              onLater();
            }}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-[4px] ind-mono text-[11px] font-bold uppercase tracking-[0.05em] text-white hover:opacity-90 cursor-pointer transition"
            style={{ backgroundColor: "var(--accent-hex)" }}
          >
            <Coffee className="w-3.5 h-3.5" />
            {en ? "Support on Saweria" : "Dukung di Saweria"}
            <ExternalLink className="w-3.5 h-3.5" />
          </button>
          <div className="flex items-center justify-between gap-2 pt-0.5">
            <button
              type="button"
              onClick={onNever}
              className="ind-mono text-[10.5px] text-[var(--ind-muted)] hover:text-[var(--ind-ink)] cursor-pointer transition"
            >
              {en ? "Don't show again" : "Jangan tampilkan lagi"}
            </button>
            <button
              type="button"
              onClick={onLater}
              className="ind-act-btn px-3 py-1 ind-mono text-[10.5px] font-semibold cursor-pointer"
            >
              {en ? "Maybe later" : "Nanti saja"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
