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
    <div className="pt-3 border-t border-slate-800 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
          <span className="text-xs font-bold text-slate-200">
            {en ? "Trusted Whitelist" : "Daftar Whitelist Pengecualian"}
          </span>
          <span className="px-1.5 py-0.5 rounded-full bg-slate-800 border border-slate-700 text-[10px] font-mono text-slate-300">
            {whitelist.length}
          </span>
        </div>
        {whitelist.length > 0 && (
          <button
            type="button"
            onClick={() => onChange([])}
            className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-rose-400 cursor-pointer transition"
          >
            <Trash2 className="w-3 h-3" />
            {en ? "Clear All" : "Hapus Semua"}
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <input
          type="text"
          value={newEntry}
          onChange={(e) => setNewEntry(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && handleAdd()}
          placeholder={
            en
              ? "Add trusted process name or path (e.g. dev-server.exe)"
              : "Tambah nama proses atau path terpercaya (mis. dev-server.exe)"
          }
          className="flex-1 min-w-[200px] rounded-lg bg-slate-950 border border-slate-800 focus:border-emerald-500 outline-none px-3 py-1.5 text-[11.5px] font-mono text-slate-100"
        />
        <button
          type="button"
          onClick={handleAdd}
          disabled={!newEntry.trim()}
          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 disabled:opacity-40 border border-emerald-500/35 text-[11.5px] font-semibold text-emerald-300 cursor-pointer transition"
        >
          <Plus className="w-3.5 h-3.5" />
          {en ? "Add" : "Tambah"}
        </button>
      </div>

      {whitelist.length === 0 ? (
        <p className="text-[11px] text-slate-500">
          {en
            ? "No excluded apps yet. Click '+ Trust (Whitelist)' on any alert card or add a process name above."
            : "Belum ada pengecualian. Klik '+ Percayai (Whitelist)' pada kartu peringatan atau tambahkan nama proses di atas."}
        </p>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {whitelist.map((entry) => (
            <span
              key={entry}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800 text-[11px] font-mono text-slate-200"
            >
              <span className="truncate max-w-[220px]" title={entry}>
                {entry}
              </span>
              <button
                type="button"
                onClick={() => handleRemove(entry)}
                title={en ? "Remove from whitelist" : "Hapus dari whitelist"}
                className="text-slate-500 hover:text-rose-400 cursor-pointer"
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
