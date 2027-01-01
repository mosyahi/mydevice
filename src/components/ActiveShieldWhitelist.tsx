import React, { useState } from "react";
import { ChevronDown, ChevronRight, FileCode2, Plus, ShieldCheck, Trash2, X } from "lucide-react";
import type { AppLanguage, TrustedScriptRule } from "../types";

interface ActiveShieldWhitelistProps {
  whitelist: string[];
  trustedScripts?: TrustedScriptRule[];
  language: AppLanguage;
  onChange: (nextList: string[]) => void;
  onRemoveTrustedScript?: (id: string) => void;
  onToast: (type: "success" | "error" | "info", text: string) => void;
}

export const ActiveShieldWhitelist: React.FC<ActiveShieldWhitelistProps> = ({
  whitelist,
  trustedScripts = [],
  language,
  onChange,
  onRemoveTrustedScript,
  onToast,
}) => {
  const en = language === "en";
  const [newEntry, setNewEntry] = useState("");
  const [expandedScriptId, setExpandedScriptId] = useState<string | null>(null);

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
            {whitelist.length + trustedScripts.length} {en ? "ITEMS" : "ITEM"}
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

      {trustedScripts.length > 0 && (
        <div className="pt-2.5 border-t border-[var(--ind-line)] space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 ind-head text-[10px] text-[var(--ind-ink-2)]">
              <FileCode2 className="w-3 h-3 shrink-0" style={{ color: "var(--ind-ok)" }} />
              {en ? "Trusted PowerShell Scripts" : "Skrip PowerShell Tepercaya"}
            </div>
            <span className="ind-mono text-[10px] text-[var(--ind-muted)]">
              {trustedScripts.length}
            </span>
          </div>
          <div className="space-y-1.5">
            {trustedScripts.map((rule) => {
              const isOpen = expandedScriptId === rule.id;
              return (
                <div
                  key={rule.id}
                  className="rounded-[5px] bg-[var(--ind-rail)] border border-[var(--ind-line)] overflow-hidden"
                >
                  <div className="flex items-center gap-2 px-2.5 py-1.5">
                    <button
                      type="button"
                      onClick={() => setExpandedScriptId(isOpen ? null : rule.id)}
                      className="flex-1 min-w-0 flex items-center gap-1.5 text-left cursor-pointer"
                    >
                      {isOpen ? (
                        <ChevronDown className="w-3 h-3 shrink-0 text-[var(--ind-muted)]" />
                      ) : (
                        <ChevronRight className="w-3 h-3 shrink-0 text-[var(--ind-muted)]" />
                      )}
                      <span className="ind-mono text-[10.5px] font-semibold text-[var(--ind-ink)] truncate">
                        {rule.label || rule.parentName || "PowerShell"}
                      </span>
                      <span className="ind-mono text-[9.5px] text-[var(--ind-muted)] shrink-0">
                        {rule.scriptSha256.slice(0, 12)}
                      </span>
                    </button>
                    {onRemoveTrustedScript && (
                      <button
                        type="button"
                        onClick={() => onRemoveTrustedScript(rule.id)}
                        title={en ? "Revoke script rule" : "Cabut aturan skrip"}
                        aria-label={en ? "Revoke script rule" : "Cabut aturan skrip"}
                        className="text-[var(--ind-muted)] hover:text-[var(--ind-bad)] cursor-pointer transition p-0.5 shrink-0"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                  {isOpen && (
                    <div className="px-2.5 pb-2.5 pt-1 border-t border-[var(--ind-line)] space-y-1.5 text-[10px] ind-mono text-[var(--ind-muted)]">
                      <div className="break-all">
                        <span className="text-[var(--ind-ink-2)]">Parent:</span>{" "}
                        {rule.parentExePath}
                      </div>
                      <div className="break-all">
                        <span className="text-[var(--ind-ink-2)]">Exe:</span> {rule.exePath}
                      </div>
                      <div className="break-all">
                        <span className="text-[var(--ind-ink-2)]">Opts:</span>{" "}
                        {rule.launchOptions || "-"}
                      </div>
                      <div className="break-all">
                        <span className="text-[var(--ind-ink-2)]">SHA-256:</span>{" "}
                        {rule.scriptSha256}
                      </div>
                      <pre className="mt-1 max-h-[120px] overflow-auto rounded-[4px] bg-[var(--ind-mod)] border border-[var(--ind-line)] p-2 text-[10px] text-[var(--ind-ink-2)] whitespace-pre-wrap break-all">
                        {rule.scriptPreview}
                      </pre>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
