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

type ReleaseNoteBlock =
  | { kind: "section"; text: string }
  | { kind: "item"; text: string };

function parseReleaseNotes(raw: string): ReleaseNoteBlock[] {
  const blocks: ReleaseNoteBlock[] = [];
  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || /^##\s+/.test(line) || line.startsWith("[")) continue;
    if (/^###\s+/.test(line)) {
      const heading = line.replace(/^###\s+/, "").trim();
      if (heading) blocks.push({ kind: "section", text: heading });
      continue;
    }
    const itemText = line.replace(/^[-*]\s+/, "").trim();
    if (itemText) blocks.push({ kind: "item", text: itemText });
  }
  return blocks;
}

function renderInlineCodeAndItalic(text: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const regex = /(`[^`]+`|\*[^*]+\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let part = 0;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith("`") && token.endsWith("`")) {
      nodes.push(
        <code
          key={`${keyPrefix}-c-${part++}`}
          className="px-1 py-[0.5px] rounded-[3px] bg-[var(--ind-rail)] border border-[var(--ind-line)] ind-mono text-[10.5px] text-[var(--ind-ink)]"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith("*") && token.endsWith("*")) {
      nodes.push(
        <em key={`${keyPrefix}-i-${part++}`} className="italic">
          {token.slice(1, -1)}
        </em>
      );
    }
    lastIndex = match.index + token.length;
  }
  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

function renderInlineMarkdown(text: string, keyPrefix = "rn"): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const boldRegex = /\*\*((?:(?!\*\*).)+)\*\*/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let part = 0;

  while ((match = boldRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(
        ...renderInlineCodeAndItalic(
          text.slice(lastIndex, match.index),
          `${keyPrefix}-p-${part++}`
        )
      );
    }
    nodes.push(
      <strong
        key={`${keyPrefix}-b-${part++}`}
        className="font-bold text-[var(--ind-ink)]"
      >
        {renderInlineCodeAndItalic(match[1], `${keyPrefix}-bi-${part}`)}
      </strong>
    );
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < text.length) {
    nodes.push(
      ...renderInlineCodeAndItalic(text.slice(lastIndex), `${keyPrefix}-tail`)
    );
  }
  return nodes;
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
  const parsedNoteBlocks = trimmedNotes ? parseReleaseNotes(trimmedNotes) : [];

  const defaultHighlights = en
    ? [
        {
          title: "Per-Script PowerShell Trust in Active Shield (v3.5.1)",
          desc: "Adds 'Trust Exact Script' for unambiguous encoded PowerShell alerts (#47): review the locally decoded script before approving, match strictly by full SHA-256 + executable + launch options + verified parent app, log allowed matches quietly, revoke rules individually, and disable risky 1-click global powershell.exe whitelisting.",
        },
        {
          title: "Smart Auto-Updater Check & Security Hardening (v3.5.1)",
          desc: "Shortens background update polling to 1 hour (stopping once an update is found), checks on window focus/tray restore with a 30-minute cooldown, hardens trim_ram with an app-window IPC guard, and upgrades GitHub Actions workflows off Node.js 20.",
        },
        {
          title: "Deep Hardware Health Diagnostics (v3.5.0)",
          desc: "Fixed NVMe Log Page 0x02 priority and added raw ATA S.M.A.R.T. parsing with honest health scoring (no fake 100% when wear is unavailable) and collapsible S.M.A.R.T. tables. Expanded Battery (manufacturer, chemistry, design voltage, capacity loss), RAM (hardware reserved, max capacity/speed, ECC & XMP hints), Thermal/GPU (cores/threads, cache, VT-x/AMD-V, shared VRAM), and Stability explanations.",
        },
        {
          title: "Redesigned Help & Guide Center (v3.5.0)",
          desc: "Rebuilt HelpPage in the clean MyDevice instrument style with 4 tabs (Start Guide, FAQ & Solutions, Live Shortcuts, About & Version), instant FAQ search, live synced shortcuts linking to Settings, and anonymized system info copy.",
        },
        {
          title: "Smarter Startup & Scheduled Tasks Control (v3.5.0)",
          desc: "Added Windows Task Manager-compatible Enable/Disable toggles (StartupApproved) so apps stay disabled without re-adding themselves, MSIX/Microsoft Store & HKCU\\WOW6432Node startup scanning, non-Microsoft Scheduled Tasks toggle & filter chips, and formatted Markdown release notes.",
        },
        {
          title: "Reliable Custom Keyboard Shortcuts (v3.4.2)",
          desc: "Global shortcuts now register independently so a conflict with another app never blocks your other bindings, with live ACTIVE/CONFLICT badges. Fixed Shift+Number/Symbol recording via physical key codes (e.code), paused global hotkeys while recording, moved in-app shortcuts to capture phase, and synced Titlebar/Sidebar shortcut labels.",
        },
        {
          title: "MyDevice Native Windows Identity (v3.4.1)",
          desc: "Refreshed default theme to Cool Titanium (Dark) / Cool Aluminum (Light) with Cobalt Blue accent matching the MyDevice logo and Windows Native Segoe UI Variable typography. Signal Orange, Warm Graphite/Paper, and Mono remain selectable in Settings.",
        },
        {
          title: "Beginner-Safety Guards & Clearer Confirmations",
          desc: "Added explicit confirmation dialogs before cleaning Recycle Bin / dev caches, bulk-trashing Duplicates or Dev Projects, blocking apps in Firewall, ending flagged processes, restarting Explorer, or launching Memory Diagnostic. Protected essential Windows security, audio, and Wi-Fi processes from accidental termination, plus added unlock guidance for Click-Through widgets and captive-portal hints on DNS presets.",
        },
        {
          title: "Design D · Industrial Hardware Instrument (v3.4.0)",
          desc: "Complete matte Dark (Obsidian) & Light (Pale Aluminum) redesign across all 8 pages, modals, and Titlebar with zero blur/glassmorphism, plus an icon-only Light/Dark switch and Alert button.",
        },
        {
          title: "Desktop-Pinned Widgets & 8 HUD Styles",
          desc: "Pin widgets behind active apps via native always-on-bottom desktop mode, 1-click corner snap, saved position, separate Lock Position vs Click-Through, opacity (40–100%), scale (85–115%), and 4 new widgets: Desktop Clock, Analog Gauges, Network & Disk Radar, and Vertical Dock.",
        },
        {
          title: "Appearance & Aesthetics Studio",
          desc: "Customize 3 surface materials (Obsidian/Aluminum, Carbon OLED/Pure White, Warm Graphite/Paper), 8 accent presets + Custom Hex Color Picker, corner radius, UI scale (90–110%), typography, compact icon-only Sidebar, ruler ticks, status bar visibility, reduced motion, and alert audio chime.",
        },
        {
          title: "4-Tab System Tools & Tactical Active Shield",
          desc: "Cleaner 4-tab System Tools (Power & Performance, Auto-Booster with guided Add App modal, Quick Utilities with impact badges, Privacy with filters & search) and a redesigned 2-column Active Shield console with severity filters, horizontal sensor rows, and a standalone Whitelist card.",
        },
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
          title: "Whitelist PowerShell Per-Skrip di Active Shield (v3.5.1)",
          desc: "Menambahkan opsi 'Percayai Skrip Ini' khusus alert PowerShell encoded (#47): tinjau skrip hasil decode lokal sebelum disetujui, pencocokan ketat memakai SHA-256 penuh + executable + opsi peluncuran + aplikasi induk terverifikasi, log aktivitas senyap, pencabutan aturan per item, serta menonaktifkan whitelist global powershell.exe 1-klik.",
        },
        {
          title: "Smart Auto-Updater & Penguatan Keamanan (v3.5.1)",
          desc: "Interval cek pembaruan otomatis dipercepat jadi 1 jam (berhenti setelah update ditemukan), otomatis cek saat dibuka dari tray / kembali fokus dengan jeda 30 menit, hardening guard IPC trim_ram, serta pembaruan GitHub Actions dari Node.js 20.",
        },
        {
          title: "Diagnostik Kesehatan Hardware Mendalam (v3.5.0)",
          desc: "Memperbaiki prioritas pembacaan NVMe Log Page 0x02 dan menambahkan pembacaan raw ATA S.M.A.R.T. dengan skor kesehatan jujur (tidak lagi memalsukan 100% saat data keausan tidak tersedia) serta tabel S.M.A.R.T. yang bisa dibuka-tutup. Memperkaya detail Baterai, RAM (reserved, kapasitas/kecepatan maks, ECC & indikasi XMP), Thermal/GPU (core/thread, cache, VT-x/AMD-V, shared VRAM), dan penjelasan Stabilitas.",
        },
        {
          title: "Perombakan Pusat Bantuan & Panduan (v3.5.0)",
          desc: "Halaman Bantuan dirancang ulang selaras dengan gaya instrumen MyDevice dalam 4 tab (Panduan, FAQ & Solusi, Pintasan Live, Tentang & Versi), lengkap dengan pencarian FAQ instan, tautan ke Pengaturan Pintasan, dan salin info sistem tersamarkan.",
        },
        {
          title: "Kontrol Startup & Scheduled Tasks Lebih Cerdas (v3.5.0)",
          desc: "Menambahkan toggle Aktifkan/Nonaktifkan yang kompatibel dengan Windows Task Manager (StartupApproved) agar aplikasi tidak otomatis muncul lagi saat dihapus, pemindaian Startup Store/MSIX & HKCU\\WOW6432Node, toggle & filter Scheduled Tasks non-Microsoft, serta perenderan Markdown rapi di modal What's New.",
        },
        {
          title: "Perbaikan Pintasan Keyboard Kustom (v3.4.2)",
          desc: "Pintasan global kini didaftarkan satu per satu agar bentrok dengan aplikasi lain tidak menggagalkan pintasan lainnya, lengkap dengan status AKTIF/BENTROK langsung. Perekaman Shift+Angka/Simbol diperbaiki memakai e.code, pintasan global dijeda sementara saat merekam, listener in-app memakai capture phase, dan label Titlebar/Sidebar tersinkron otomatis.",
        },
        {
          title: "Identitas Visual Native Windows MyDevice (v3.4.1)",
          desc: "Tema bawaan diperbarui ke Cool Titanium (Gelap) / Cool Aluminum (Terang) dengan aksen Cobalt Blue senada logo MyDevice serta tipografi Windows Native Segoe UI Variable. Pilihan Signal Orange, Warm Graphite/Paper, dan Mono tetap tersedia di Pengaturan.",
        },
        {
          title: "Pengaman Fitur untuk Pengguna Awam",
          desc: "Menambahkan dialog konfirmasi yang jelas sebelum mengosongkan Recycle Bin / cache dev, membuang massal file Duplikat atau Dev Projects, memblokir app di Firewall, menghentikan proses bertanda, me-restart Explorer, atau membuka Memory Diagnostic. Proses penting Windows (keamanan, audio, Wi-Fi) kini dilindungi dari terminasi tak sengaja, plus panduan buka kunci widget Tembus Klik dan catatan captive portal pada preset DNS.",
        },
        {
          title: "Design D · Industrial Hardware Instrument (v3.4.0)",
          desc: "Perombakan penuh ke tema matte Gelap (Obsidian) & Terang (Pale Aluminum) di seluruh 8 halaman, modal, dan Titlebar tanpa blur/gradasi, lengkap dengan tombol ikon Light/Dark & Alert.",
        },
        {
          title: "Widget Diam di Desktop & 8 Gaya HUD",
          desc: "Widget kini bisa diam di belakang aplikasi (always-on-bottom), snap 1-klik ke sudut layar, posisi tersimpan, kontrol terpisah Kunci Posisi vs Tembus Klik, transparansi 40–100%, skala 85–115%, dan 4 widget baru: Jam Desktop, Panel Analog, Radar Jaringan & Disk, dan Dock Vertikal.",
        },
        {
          title: "Studio Tampilan & Estetika Aplikasi",
          desc: "Pilih 3 material permukaan (Obsidian/Aluminum, Carbon OLED/Pure White, Warm Graphite/Paper), 8 preset aksen + Color Picker Hex Kustom, gaya sudut kartu, skala UI (90–110%), tipografi, Sidebar mode ikon, skala penggaris, status bar, kurangi animasi, dan bunyi chime alert.",
        },
        {
          title: "System Tools 4-Tab & Konsol Active Shield Baru",
          desc: "System Tools lebih rapi jadi 4 tab (Power & Performa, Auto-Booster dengan modal tambah app, Utilitas Cepat berlabel dampak, Privasi dengan filter & pencarian) serta Active Shield 2 kolom dengan filter severity, baris sensor horizontal, dan kartu Whitelist mandiri.",
        },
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
      className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-[8px] bg-[var(--ind-bg)] border border-[var(--ind-line-strong)] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 bg-[var(--ind-rail)] border-b border-[var(--ind-line)] flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-[5px] bg-[var(--ind-mod)] border border-[var(--ind-line-strong)] flex items-center justify-center shrink-0">
              <Sparkles className="w-4 h-4" style={{ color: "var(--accent-hex)" }} />
            </div>
            <div>
              <div className="ind-mono text-[9.5px] font-bold tracking-[0.08em] uppercase text-[var(--ind-muted)]">
                RELEASE NOTES
                <span className="mx-1.5" style={{ color: "var(--accent-hex)" }}>
                  /
                </span>
                v{version}
              </div>
              <h3 className="text-[14px] font-bold text-[var(--ind-ink)] leading-snug mt-0.5">
                {en
                  ? `Welcome to MyDevice v${version}`
                  : `Selamat Datang di MyDevice v${version}`}
              </h3>
              <p className="text-[11px] text-[var(--ind-muted)] mt-0.5">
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
            className="w-7 h-7 rounded-[4px] bg-[var(--ind-mod)] hover:bg-[var(--ind-mod-2)] border border-[var(--ind-line)] flex items-center justify-center text-[var(--ind-muted)] hover:text-[var(--ind-ink)] transition cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Body */}
        <div className="px-5 py-4 max-h-80 overflow-y-auto space-y-2">
          {parsedNoteBlocks.length > 0
            ? parsedNoteBlocks.slice(0, 24).map((block, i) =>
                block.kind === "section" ? (
                  <div
                    key={i}
                    className={`flex items-center gap-2 ind-mono text-[10px] font-bold uppercase tracking-[0.08em] ${
                      i > 0 ? "pt-2" : ""
                    }`}
                    style={{ color: "var(--accent-hex)" }}
                  >
                    <span className="shrink-0">{block.text}</span>
                    <span className="flex-1 h-px bg-[var(--ind-line)]" />
                  </div>
                ) : (
                  <div
                    key={i}
                    className="ind-mod px-3 py-2 flex items-start gap-2.5 text-[12px] text-[var(--ind-ink-2)] leading-relaxed"
                    style={{
                      borderLeft: `2px solid ${
                        i <= 1 ? "var(--accent-hex)" : "var(--ind-line-strong)"
                      }`,
                    }}
                  >
                    <CheckCircle2
                      className="w-3.5 h-3.5 shrink-0 mt-0.5"
                      style={{ color: "var(--ind-ok)" }}
                    />
                    <span className="min-w-0 break-words">
                      {renderInlineMarkdown(block.text, `blk-${i}`)}
                    </span>
                  </div>
                )
              )
            : defaultHighlights.map((item, i) => (
                <div
                  key={i}
                  className="ind-mod p-3 flex items-start gap-2.5"
                  style={{
                    borderLeft: `2px solid ${
                      i === 0 ? "var(--accent-hex)" : "var(--ind-line-strong)"
                    }`,
                  }}
                >
                  <CheckCircle2
                    className="w-4 h-4 shrink-0 mt-0.5"
                    style={{ color: "var(--ind-ok)" }}
                  />
                  <div className="text-[12px]">
                    <div className="font-bold text-[var(--ind-ink)]">{item.title}</div>
                    <p className="text-[11px] text-[var(--ind-muted)] mt-0.5 leading-snug">
                      {item.desc}
                    </p>
                  </div>
                </div>
              ))}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-[var(--ind-line)] bg-[var(--ind-rail)] flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() =>
              openUrl("https://github.com/mosyahi/mydevice/releases/latest").catch(() => {})
            }
            className="ind-act-btn inline-flex items-center gap-1.5 px-3 py-1.5 ind-mono text-[11px] font-semibold cursor-pointer"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            {en ? "View on GitHub" : "Lihat di GitHub"}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-[4px] ind-mono text-[11px] font-bold uppercase tracking-[0.05em] text-white hover:opacity-90 cursor-pointer transition"
            style={{ backgroundColor: "var(--accent-hex)" }}
          >
            {en ? "Got it" : "Tutup"}
          </button>
        </div>
      </div>
    </div>
  );
};
