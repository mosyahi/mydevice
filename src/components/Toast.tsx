import React from "react";
import { X } from "lucide-react";
import type { AppLanguage, ToastMessage } from "../types";

interface ToastContainerProps {
  toasts: ToastMessage[];
  language?: AppLanguage;
  onDismiss: (id: number) => void;
}

export const ToastContainer: React.FC<ToastContainerProps> = ({
  toasts,
  language = "id",
  onDismiss,
}) => {
  if (toasts.length === 0) return null;
  const en = language === "en";

  return (
    <div className="fixed bottom-10 right-4 z-50 flex flex-col gap-2 w-[360px] max-w-[calc(100vw-2rem)]">
      {toasts.map((t) => {
        const accent =
          t.type === "success"
            ? "var(--ind-ok)"
            : t.type === "error"
            ? "var(--ind-bad)"
            : "var(--accent-hex)";

        const tag =
          t.type === "success"
            ? en
              ? "OK · SUCCESS"
              : "OK · BERHASIL"
            : t.type === "error"
            ? en
              ? "ALERT · ERROR"
              : "ALERT · GAGAL"
            : "SYS · INFO";

        return (
          <div
            key={t.id}
            role="status"
            className="rounded-[6px] border border-[var(--ind-line-strong)] bg-[var(--ind-mod)] shadow-2xl overflow-hidden"
            style={{ borderLeft: `3.5px solid ${accent}` }}
          >
            <div className="px-3 py-1.5 bg-[var(--ind-rail)] border-b border-[var(--ind-line)] flex items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1.5 ind-mono text-[9.5px] font-bold tracking-[0.08em] uppercase">
                <span
                  className="w-[6px] h-[6px] rounded-[1.5px] shrink-0"
                  style={{ backgroundColor: accent }}
                />
                <span style={{ color: accent }}>{tag}</span>
              </div>
              <button
                type="button"
                onClick={() => onDismiss(t.id)}
                aria-label={en ? "Dismiss notification" : "Tutup notifikasi"}
                className="w-5 h-5 flex items-center justify-center rounded-[3px] hover:bg-[var(--ind-mod-2)] text-[var(--ind-muted)] hover:text-[var(--ind-ink)] transition cursor-pointer shrink-0"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
            <div className="px-3 py-2.5 text-[12px] leading-relaxed text-[var(--ind-ink)] break-words line-clamp-3">
              {t.text}
            </div>
          </div>
        );
      })}
    </div>
  );
};
