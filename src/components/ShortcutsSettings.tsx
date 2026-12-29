import React, { useEffect, useRef, useState } from "react";
import { AlertTriangle, Keyboard, RotateCcw, X } from "lucide-react";
import { api } from "../api";
import type {
  AppLanguage,
  GlobalShortcutsConfig,
  InAppShortcutsConfig,
  ShortcutsConfig,
} from "../types";

export const DEFAULT_SHORTCUTS: ShortcutsConfig = {
  global: {
    toggleWindow: "Ctrl+Shift+M",
    toggleWidget: "Ctrl+Shift+W",
    trimRam: "Ctrl+Shift+R",
    quickDiagnose: "Ctrl+Shift+D",
  },
  inApp: {
    commandPalette: "Ctrl+K",
    navOverview: "Ctrl+1",
    navProcesses: "Ctrl+2",
    navHealth: "Ctrl+3",
    navStorage: "Ctrl+4",
    navSecurity: "Ctrl+5",
    navTools: "Ctrl+6",
    navSettings: "Ctrl+,",
    toggleFocus: "Ctrl+Shift+F",
    toggleScreenshotMask: "Ctrl+Shift+S",
  },
};

const RESERVED_COMBOS = new Set([
  "Alt+F4",
  "Ctrl+C",
  "Ctrl+V",
  "Ctrl+X",
  "Ctrl+A",
  "Ctrl+Z",
  "Ctrl+Y",
  "Ctrl+W",
  "Ctrl+Q",
  "Ctrl+S",
  "Ctrl+P",
  "Ctrl+F",
  "Alt+Tab",
  "Ctrl+Shift+Esc",
  "Ctrl+Alt+Delete",
]);

const CODE_KEY_LABELS: Record<string, string> = {
  Comma: ",",
  Period: ".",
  Slash: "/",
  Minus: "-",
  Equal: "=",
  Backquote: "`",
  BracketLeft: "[",
  BracketRight: "]",
  Semicolon: ";",
  Quote: "'",
  Backslash: "\\",
  Space: "Space",
  Tab: "Tab",
  Escape: "Esc",
  Delete: "Delete",
  Insert: "Insert",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
};

export function formatShortcutFromEvent(e: KeyboardEvent): string | null {
  const key = e.key;
  const code = e.code || "";
  if (
    key === "Control" ||
    key === "Shift" ||
    key === "Alt" ||
    key === "Meta" ||
    code.startsWith("Control") ||
    code.startsWith("Shift") ||
    code.startsWith("Alt") ||
    code.startsWith("Meta")
  ) {
    return null;
  }
  const hasCtrl = e.ctrlKey;
  const hasAlt = e.altKey;
  const hasShift = e.shiftKey;
  if (!hasCtrl && !hasAlt && !hasShift) {
    return null;
  }
  if (e.metaKey) {
    return "META_BLOCKED";
  }

  let keyLabel = "";
  if (code) {
    const keyMatch = /^Key([A-Z])$/.exec(code);
    const digitMatch = /^Digit([0-9])$/.exec(code);
    const fMatch = /^F([1-9]|1[0-2])$/.exec(code);
    const numpadMatch = /^Numpad([0-9])$/.exec(code);
    if (keyMatch) {
      keyLabel = keyMatch[1];
    } else if (digitMatch) {
      keyLabel = digitMatch[1];
    } else if (fMatch) {
      keyLabel = `F${fMatch[1]}`;
    } else if (numpadMatch) {
      keyLabel = `Numpad${numpadMatch[1]}`;
    } else if (CODE_KEY_LABELS[code]) {
      keyLabel = CODE_KEY_LABELS[code];
    }
  }

  // Fallback to e.key when e.code is empty or unrecognized
  if (!keyLabel) {
    if (key.length === 1) {
      const ch = key.toUpperCase();
      if (/^[A-Z0-9,./\-=`\[\];'\\]$/.test(ch)) {
        keyLabel = ch;
      } else {
        return null;
      }
    } else if (/^F([1-9]|1[0-2])$/i.test(key)) {
      keyLabel = key.toUpperCase();
    } else if (key === " ") {
      keyLabel = "Space";
    } else if (key === "Escape") {
      keyLabel = "Esc";
    } else if (key === "Delete") {
      keyLabel = "Delete";
    } else if (key === "Tab") {
      keyLabel = "Tab";
    } else {
      return null;
    }
  }

  const parts: string[] = [];
  if (hasCtrl) parts.push("Ctrl");
  if (hasAlt) parts.push("Alt");
  if (hasShift) parts.push("Shift");
  parts.push(keyLabel);
  return parts.join("+");
}

interface ShortcutsSettingsProps {
  shortcuts: ShortcutsConfig;
  language: AppLanguage;
  globalShortcutErrors?: Partial<Record<keyof GlobalShortcutsConfig, string>>;
  onUpdate: (next: ShortcutsConfig) => void;
  onToast: (type: "success" | "error" | "info", text: string) => void;
}

type RecordingTarget =
  | { scope: "global"; key: keyof GlobalShortcutsConfig }
  | { scope: "inApp"; key: keyof InAppShortcutsConfig };

declare global {
  interface Window {
    __MYDEVICE_RECORDING_SHORTCUT__?: boolean;
  }
}

export const ShortcutsSettings: React.FC<ShortcutsSettingsProps> = ({
  shortcuts,
  language,
  globalShortcutErrors,
  onUpdate,
  onToast,
}) => {
  const en = language === "en";
  const [recording, setRecording] = useState<RecordingTarget | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const wasPausedRef = useRef(false);

  useEffect(() => {
    window.__MYDEVICE_RECORDING_SHORTCUT__ = recording !== null;
    if (recording !== null) {
      wasPausedRef.current = true;
      api.setGlobalShortcutsPaused(true).catch(() => {});
    } else if (wasPausedRef.current) {
      wasPausedRef.current = false;
      api.setGlobalShortcutsPaused(false).catch(() => {});
    }
    return () => {
      window.__MYDEVICE_RECORDING_SHORTCUT__ = false;
    };
  }, [recording]);

  useEffect(() => {
    return () => {
      window.__MYDEVICE_RECORDING_SHORTCUT__ = false;
      if (wasPausedRef.current) {
        wasPausedRef.current = false;
        api.setGlobalShortcutsPaused(false).catch(() => {});
      }
    };
  }, []);

  useEffect(() => {
    if (!recording) return;

    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();

      if (e.key === "Escape" && !e.ctrlKey && !e.altKey && !e.shiftKey) {
        setRecording(null);
        setErrorMsg(null);
        return;
      }

      const combo = formatShortcutFromEvent(e);
      if (combo === null) {
        return;
      }
      if (combo === "META_BLOCKED") {
        const msg = en
          ? "Windows/Meta key is not allowed for safety."
          : "Tombol Windows/Meta tidak diizinkan demi keamanan.";
        setErrorMsg(msg);
        onToast("error", msg);
        return;
      }
      if (RESERVED_COMBOS.has(combo)) {
        const msg = en
          ? `'${combo}' is reserved by Windows or standard apps.`
          : `'${combo}' dicadangkan oleh Windows atau aplikasi standar.`;
        setErrorMsg(msg);
        onToast("error", msg);
        return;
      }

      // Check duplicates across both global and in-app bindings
      const norm = combo.toLowerCase();
      for (const [k, v] of Object.entries(shortcuts.global)) {
        if (
          !(recording.scope === "global" && recording.key === k) &&
          v &&
          v.toLowerCase() === norm
        ) {
          const msg = en
            ? `'${combo}' is already assigned to another shortcut.`
            : `'${combo}' sudah digunakan oleh pintasan lain.`;
          setErrorMsg(msg);
          onToast("error", msg);
          return;
        }
      }
      for (const [k, v] of Object.entries(shortcuts.inApp)) {
        if (
          !(recording.scope === "inApp" && recording.key === k) &&
          v &&
          v.toLowerCase() === norm
        ) {
          const msg = en
            ? `'${combo}' is already assigned to another shortcut.`
            : `'${combo}' sudah digunakan oleh pintasan lain.`;
          setErrorMsg(msg);
          onToast("error", msg);
          return;
        }
      }

      const next: ShortcutsConfig =
        recording.scope === "global"
          ? {
              ...shortcuts,
              global: { ...shortcuts.global, [recording.key]: combo },
            }
          : {
              ...shortcuts,
              inApp: { ...shortcuts.inApp, [recording.key]: combo },
            };
      if (recording.scope === "global") {
        wasPausedRef.current = false;
      }
      onUpdate(next);
      setRecording(null);
      setErrorMsg(null);
      if (recording.scope === "inApp") {
        onToast(
          "success",
          en ? `Shortcut updated to ${combo}.` : `Pintasan diperbarui ke ${combo}.`
        );
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [recording, shortcuts, en, onUpdate, onToast]);

  const clearBinding = (target: RecordingTarget) => {
    if (target.scope === "global") {
      wasPausedRef.current = false;
    }
    const next: ShortcutsConfig =
      target.scope === "global"
        ? { ...shortcuts, global: { ...shortcuts.global, [target.key]: "" } }
        : { ...shortcuts, inApp: { ...shortcuts.inApp, [target.key]: "" } };
    onUpdate(next);
    setErrorMsg(null);
  };

  const resetDefaults = () => {
    wasPausedRef.current = false;
    onUpdate({
      global: { ...DEFAULT_SHORTCUTS.global },
      inApp: { ...DEFAULT_SHORTCUTS.inApp },
    });
    setRecording(null);
    setErrorMsg(null);
    onToast(
      "info",
      en
        ? "All keyboard shortcuts reset to defaults."
        : "Semua pintasan keyboard dikembalikan ke bawaan."
    );
  };

  const globalRows: { key: keyof GlobalShortcutsConfig; title: string; desc: string }[] = [
    {
      key: "toggleWindow",
      title: en ? "Show / Hide MyDevice" : "Tampilkan / Sembunyikan MyDevice",
      desc: en
        ? "Syncs automatically with the System Tray label."
        : "Tersinkron otomatis dengan label menu System Tray.",
    },
    {
      key: "toggleWidget",
      title: en ? "Toggle Mini HUD Widget" : "Toggle Mini HUD Widget",
      desc: en
        ? "Shows or hides the floating telemetry overlay."
        : "Tampilkan atau sembunyikan widget HUD melayang.",
    },
    {
      key: "trimRam",
      title: en ? "Safe RAM Trim" : "Trim RAM Aman",
      desc: en
        ? "Releases idle working sets from anywhere."
        : "Bebaskan RAM menganggur langsung dari mana saja.",
    },
    {
      key: "quickDiagnose",
      title: en ? "Quick Diagnose" : "Diagnosa Cepat",
      desc: en
        ? "Opens MyDevice and runs instant bottleneck diagnostics."
        : "Buka MyDevice dan jalankan diagnosa cepat.",
    },
  ];

  const inAppRows: { key: keyof InAppShortcutsConfig; title: string; desc: string }[] = [
    {
      key: "commandPalette",
      title: "Command Palette",
      desc: en ? "Search pages and run quick actions." : "Cari halaman dan jalankan aksi cepat.",
    },
    {
      key: "navOverview",
      title: en ? "Go to Overview" : "Buka Overview",
      desc: en ? "Jump to System Overview." : "Langsung ke halaman System Overview.",
    },
    {
      key: "navProcesses",
      title: en ? "Go to Processes" : "Buka Processes",
      desc: en ? "Jump to Process Manager." : "Langsung ke halaman Process Manager.",
    },
    {
      key: "navHealth",
      title: en ? "Go to Hardware Health" : "Buka Hardware Health",
      desc: en ? "Battery, SSD, RAM, thermal & specs." : "Baterai, SSD, RAM, suhu & spesifikasi.",
    },
    {
      key: "navStorage",
      title: en ? "Go to Storage & Clean" : "Buka Storage & Clean",
      desc: en ? "Cleaner, treemap, duplicates & apps." : "Cleaner, treemap, duplikat & aplikasi.",
    },
    {
      key: "navSecurity",
      title: en ? "Go to Security" : "Buka Security",
      desc: en ? "Audit, Active Shield, DNS & Firewall." : "Audit, Active Shield, DNS & Firewall.",
    },
    {
      key: "navTools",
      title: en ? "Go to System Tools" : "Buka System Tools",
      desc: en ? "Power mode, Auto-Booster & privacy." : "Mode daya, Auto-Booster & privasi.",
    },
    {
      key: "navSettings",
      title: en ? "Go to Settings" : "Buka Pengaturan",
      desc: en ? "Open application preferences." : "Buka pengaturan aplikasi.",
    },
    {
      key: "toggleFocus",
      title: en ? "Toggle Focus Mode" : "Toggle Focus Mode",
      desc: en ? "Mute non-critical alerts & boost." : "Redam notifikasi non-kritis & boost.",
    },
    {
      key: "toggleScreenshotMask",
      title: en ? "Toggle Screenshot Mode" : "Toggle Mode Screenshot",
      desc: en
        ? "Mask hostname, serial, IP & MAC address."
        : "Sensor hostname, serial, IP & alamat MAC.",
    },
  ];

  const renderRow = (
    target: RecordingTarget,
    title: string,
    desc: string,
    value: string
  ) => {
    const isRec = recording?.scope === target.scope && recording?.key === target.key;
    const conflictReason =
      target.scope === "global" && value ? globalShortcutErrors?.[target.key] : undefined;
    return (
      <div
        key={`${target.scope}-${target.key}`}
        className="group flex flex-wrap items-center justify-between gap-3 rounded-[6px] bg-[var(--ind-rail)] border px-3.5 py-2.5"
        style={{
          borderColor: conflictReason ? "var(--ind-bad)" : "var(--ind-line)",
        }}
      >
        <div className="min-w-[180px] flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[12px] font-semibold text-[var(--ind-ink)]">{title}</span>
            {target.scope === "global" && value && (
              <span
                className="px-1.5 py-[1px] rounded-[3px] ind-mono text-[9px] font-bold tracking-[0.06em] border"
                style={
                  conflictReason
                    ? {
                        color: "var(--ind-bad)",
                        borderColor: "var(--ind-bad)",
                        backgroundColor: "var(--ind-mod)",
                      }
                    : {
                        color: "var(--ind-ok)",
                        borderColor: "var(--ind-line-strong)",
                        backgroundColor: "var(--ind-mod)",
                      }
                }
              >
                {conflictReason
                  ? en
                    ? "CONFLICT"
                    : "BENTROK"
                  : en
                  ? "ACTIVE"
                  : "AKTIF"}
              </span>
            )}
          </div>
          <div className="text-[11px] text-[var(--ind-muted)]">{desc}</div>
          {conflictReason && (
            <div className="text-[10.5px] mt-0.5" style={{ color: "var(--ind-bad)" }}>
              {conflictReason}
            </div>
          )}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              setErrorMsg(null);
              setRecording(isRec ? null : target);
            }}
            className={`min-w-[132px] px-3 py-1.5 rounded-[5px] border ind-mono text-[11px] font-semibold cursor-pointer transition text-center ${
              isRec
                ? "bg-[var(--ind-mod-2)]"
                : value
                ? "bg-[var(--ind-mod)] border-[var(--ind-line-strong)] text-[var(--ind-ink)] hover:border-[var(--accent-hex)]"
                : "bg-[var(--ind-mod)] border-[var(--ind-line)] text-[var(--ind-muted)] hover:text-[var(--ind-ink)]"
            }`}
            style={
              isRec
                ? { borderColor: "var(--accent-hex)", color: "var(--accent-hex)" }
                : undefined
            }
          >
            {isRec
              ? en
                ? "Press keys..."
                : "Tekan tombol..."
              : value || (en ? "Disabled" : "Nonaktif")}
          </button>
          {value && !isRec && (
            <button
              type="button"
              onClick={() => clearBinding(target)}
              title={en ? "Disable shortcut" : "Nonaktifkan pintasan"}
              className="ind-act-danger p-1.5 rounded-[5px] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      <div className="ind-mod p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="ind-head text-[var(--ind-ink)] flex items-center gap-2">
              <Keyboard className="w-4 h-4" style={{ color: "var(--accent-hex)" }} />
              {en ? "Customizable Keyboard Shortcuts" : "Pintasan Keyboard Kustom"}
            </h2>
            <p className="text-[12px] text-[var(--ind-muted)] mt-0.5">
              {en
                ? "Click any badge and press a new Ctrl/Alt/Shift combo (Esc to cancel). Reserved Windows shortcuts and duplicates are blocked automatically."
                : "Klik tombol kombinasi lalu tekan tombol Ctrl/Alt/Shift baru (Esc untuk batal). Pintasan wajib Windows & duplikat otomatis ditolak."}
            </p>
          </div>
          <button
            type="button"
            onClick={resetDefaults}
            className="ind-act-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] ind-mono text-[11px] font-semibold cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            {en ? "Reset Defaults" : "Reset Bawaan"}
          </button>
        </div>

        {errorMsg && (
          <div
            className="rounded-[6px] bg-[var(--ind-rail)] border border-[var(--ind-line)] border-l-[3px] px-3.5 py-2.5 flex items-center gap-2 text-[12px] text-[var(--ind-ink)]"
            style={{ borderLeftColor: "var(--ind-bad)" }}
          >
            <AlertTriangle className="w-4 h-4 shrink-0" style={{ color: "var(--ind-bad)" }} />
            <span>{errorMsg}</span>
          </div>
        )}

        <div className="space-y-2">
          <div className="ind-head">
            {en ? "Global Shortcuts (works even in Tray)" : "Pintasan Global (aktif saat di Tray)"}
          </div>
          {globalRows.map((row) =>
            renderRow(
              { scope: "global", key: row.key },
              row.title,
              row.desc,
              shortcuts.global[row.key]
            )
          )}
        </div>

        <div className="space-y-2 pt-2 border-t border-[var(--ind-line)]">
          <div className="ind-head">
            {en ? "In-App Shortcuts (when window is focused)" : "Pintasan Dalam Aplikasi (saat fokus)"}
          </div>
          {inAppRows.map((row) =>
            renderRow(
              { scope: "inApp", key: row.key },
              row.title,
              row.desc,
              shortcuts.inApp[row.key]
            )
          )}
        </div>
      </div>
    </div>
  );
};
