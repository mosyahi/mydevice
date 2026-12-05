import React from "react";
import { CheckCircle2, AlertCircle, Info, X } from "lucide-react";
import type { ToastMessage } from "../types";

interface ToastContainerProps {
  toasts: ToastMessage[];
  onDismiss: (id: number) => void;
}

export const ToastContainer: React.FC<ToastContainerProps> = ({ toasts, onDismiss }) => {
  if (toasts.length === 0) return null;

  return (
    <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 w-[360px] max-w-[calc(100vw-2rem)]">
      {toasts.map((t) => {
        const styles =
          t.type === "success"
            ? "bg-slate-900 border-emerald-500/45 text-slate-100"
            : t.type === "error"
            ? "bg-slate-900 border-rose-500/50 text-slate-100"
            : "bg-slate-900 border-slate-700 text-slate-100";
        const iconColor =
          t.type === "success"
            ? "text-emerald-400"
            : t.type === "error"
            ? "text-rose-400"
            : "text-cyan-400";
        const Icon =
          t.type === "success"
            ? CheckCircle2
            : t.type === "error"
            ? AlertCircle
            : Info;
        return (
          <div
            key={t.id}
            className={`flex items-start gap-2.5 px-3.5 py-3 rounded-xl border shadow-2xl text-xs overflow-hidden ${styles}`}
          >
            <Icon className={`w-4 h-4 shrink-0 mt-0.5 ${iconColor}`} />
            <span className="leading-relaxed flex-1 min-w-0 break-words line-clamp-3">
              {t.text}
            </span>
            <button
              onClick={() => onDismiss(t.id)}
              className="opacity-60 hover:opacity-100 cursor-pointer shrink-0 p-0.5"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
};
