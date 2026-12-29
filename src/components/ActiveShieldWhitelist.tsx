import React, { useState } from "react";
import { Plus, ShieldCheck, Trash2, X } from "lucide-react";
import type { AppLanguage } from "../types";

interface ActiveShieldWhitelistProps {
  whitelist: string[];
  language: AppLanguage;
  onChange: (nextList: string[]) => void;
  onToast: (type: "success" | "error" | "info", text: string) => void;
}

export const ActiveShieldWhitelist: React.FC<ActiveShieldWhitelistProps> = ({
  whitelist,
  language,
  onChange,
  onToast,
}) => {
  const en = language === "en";
  const [newEntry, setNewEntry] = useState("");

  const handleAdd = () => {
    const clean = newEntry.trim();
    if (!clean) return;
    if (whitelist.some((item) => item.toLowerCase() === clean.toLowerCase())) {
      onToast(
        "info",
        en ? `'${clean}' is already in the whitelist.` : `'${clean}' sudah ada di whitelist.`
      );
      return;
    }
    onChange([...whitelist, clean]);
    setNewEntry("");
    onToast(
      "success",
      en
        ? `Added '${clean}' to Active Shield whitelist.`
        : `'${clean}' ditambahkan ke whitelist Active Shield.`
    );
  };

  const handleRemove = (entry: string) => {
    onChange(whitelist.filter((item) => item !== entry));
  };

  return (
    <div className="ind-mod p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--ind-ok)" }} />
          <span className="ind-head text-[var(--ind-ink)]">
            {en ? "Trusted Whitelist" : "Whitelist Pengecualian"}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <span className="ind-led-badge">
            {whitelist.length} {en ? "ITEMS" : "ITEM"}
          </span>
          {whitelist.length > 0 && (
            <button
              type="button"
              onClick={() => onChange([])}
              className="ind-act-danger inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] ind-mono text-[10px] font-semibold cursor-pointer"
            >
              <Trash2 className="w-3 h-3" />
              {en ? "Clear" : "Hapus"}
            </button>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2">
        <input
          type="text"
          value={newEntry}
          onChange={(e) => setNewEntry(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && handleAdd()}
          placeholder={
            en
              ? "Add process name or path..."
              : "Tambah nama proses atau path..."
          }
          className="flex-1 min-w-0 rounded-[5px] bg-[var(--ind-rail)] border border-[var(--ind-line-strong)] focus:border-[var(--accent-hex)] outline-none px-3 py-1.5 ind-mono text-[11px] text-[var(--ind-ink)] placeholder:text-[var(--ind-muted)]"
        />
        <button
          type="button"
          onClick={handleAdd}
          disabled={!newEntry.trim()}
          className="ind-act-btn inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[5px] ind-mono text-[10.5px] font-semibold disabled:opacity-40 cursor-pointer shrink-0"
        >
          <Plus className="w-3 h-3" />
          {en ? "Add" : "Tambah"}
        </button>
      </div>

      {whitelist.length === 0 ? (
        <p className="text-[11px] text-[var(--ind-muted)] leading-snug">
          {en
            ? "No excluded apps yet. Click '+ Trust' on any alert card or add a process name above."
            : "Belum ada pengecualian. Klik '+ Percayai' pada kartu alert atau tambah nama proses di atas."}
        </p>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {whitelist.map((entry) => (
            <span
              key={entry}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[4px] bg-[var(--ind-rail)] border border-[var(--ind-line)] ind-mono text-[10.5px] text-[var(--ind-ink-2)]"
            >
              <span className="truncate max-w-[190px]" title={entry}>
                {entry}
              </span>
              <button
                type="button"
                onClick={() => handleRemove(entry)}
                title={en ? "Remove from whitelist" : "Hapus dari whitelist"}
                className="text-[var(--ind-muted)] hover:text-[var(--ind-bad)] cursor-pointer transition"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
};
