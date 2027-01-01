import React, { useEffect, useMemo, useState } from "react";
import {
  Activity,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Coffee,
  Copy,
  Cpu,
  ExternalLink,
  HardDrive,
  HelpCircle,
  Info,
  Keyboard,
  RefreshCw,
  Search,
  ShieldCheck,
  Star,
  X,
} from "lucide-react";
import { getVersion } from "@tauri-apps/api/app";
import { api } from "../api";
import { DEFAULT_SHORTCUTS } from "../components/ShortcutsSettings";
import type {
  AppLanguage,
  GithubCommunityStats,
  GlobalShortcutsConfig,
  NavTab,
  ShortcutsConfig,
  UpdateCheckResult,
} from "../types";

const LedDot: React.FC<{ color: string }> = ({ color }) => (
  <span
    className="w-1.5 h-1.5 rounded-[1px] shrink-0"
    style={{ backgroundColor: color }}
  />
);

type HelpTab = "start" | "faq" | "shortcuts" | "about";
type FaqCategory = "all" | "general" | "security" | "hardware" | "storage" | "widget";

interface FaqItem {
  id: string;
  category: Exclude<FaqCategory, "all">;
  qId: string;
  qEn: string;
  aId: string;
  aEn: string;
  keywords: string;
}

const FAQ_ITEMS: FaqItem[] = [
  {
    id: "smartscreen-malware",
    category: "security",
    qId: "Apakah MyDevice aman dan bebas malware? Kenapa kadang muncul Windows SmartScreen?",
    qEn: "Is MyDevice safe and malware-free? Why does Windows SmartScreen sometimes appear?",
    aId: "Seluruh kode sumber MyDevice terbuka di GitHub dan di-build otomatis lewat GitHub Actions dengan checksum SHA-256 serta tanda tangan Ed25519 untuk auto-updater. Peringatan Windows SmartScreen muncul normal pada aplikasi gratis yang belum menggunakan sertifikat EV code-signing berbayar.",
    aEn: "All MyDevice source code is public on GitHub and built transparently via GitHub Actions with SHA-256 checksums and Ed25519-signed auto-updates. Windows SmartScreen warnings are normal for free open-source apps without an expensive EV code-signing certificate.",
    keywords: "malware virus aman smartscreen defender trojan github sha256 ed25519",
  },
  {
    id: "ssd-vs-sentinel",
    category: "hardware",
    qId: "Kenapa angka kesehatan SSD/HDD bisa berbeda dengan Hard Disk Sentinel?",
    qEn: "Why can SSD/HDD health percentages differ from Hard Disk Sentinel?",
    aId: "Saat dijalankan sebagai Administrator, MyDevice membaca langsung NVMe Health Log Page 0x02 dan Raw ATA S.M.A.R.T. (Reallocated, Pending, Uncorrectable Sectors). Perbedaan kecil tetap wajar karena HD Sentinel memakai bobot rumus sendiri, sedangkan MyDevice menampilkan perhitungan standar transparan pada tabel atribut S.M.A.R.T.",
    aEn: "When run as Administrator, MyDevice reads NVMe Health Log Page 0x02 and raw ATA S.M.A.R.T. attributes (Reallocated, Pending, Uncorrectable Sectors) directly. Small differences are expected because HD Sentinel uses a proprietary weighting formula, while MyDevice shows transparent standard calculations in the S.M.A.R.T. table.",
    keywords: "ssd hdd nvme sata smart sentinel crystaldiskinfo bad sector kesehatan wear",
  },
  {
    id: "widget-clickthrough",
    category: "widget",
    qId: "Bagaimana cara membuka kunci Widget HUD saat mode Tembus Klik (Click-Through) aktif?",
    qEn: "How do I unlock the Widget HUD when Click-Through mode is enabled?",
    aId: "Buka jendela utama MyDevice lalu masuk ke Config → Widget & Mini HUD dan matikan toggle Tembus Klik (Click-Through), atau klik kanan ikon MyDevice di System Tray lalu nonaktifkan kunci tembus klik dari menu tray.",
    aEn: "Open the main MyDevice window, go to Config → Widget & Mini HUD, and turn off Click-Through — or right-click the MyDevice System Tray icon to unlock it quickly.",
    keywords: "widget hud tembus klik click-through lock kunci mouse geser",
  },
  {
    id: "cleaner-safe",
    category: "storage",
    qId: "Apakah aman menghapus cache browser, Temp (>24 jam), dan file duplikat lewat MyDevice?",
    qEn: "Is it safe to delete browser caches, Temp (>24h), and duplicate files with MyDevice?",
    aId: "Ya. Pembersih default hanya menghapus cache gambar/skrip (cookie, password, dan bookmark tetap aman) serta file Temp yang sudah lebih dari 24 jam. Penghapusan massal Duplikat dan Dev Projects memindahkan file ke Recycle Bin agar bisa dipulihkan, sementara mengosongkan Recycle Bin selalu meminta konfirmasi tambahan.",
    aEn: "Yes. Default cleaning only targets image/script caches (cookies, logins, and bookmarks stay intact) and Temp files older than 24 hours. Bulk cleanup for Duplicates and Dev Projects sends items to the Recycle Bin for recovery, and emptying the Recycle Bin always asks for confirmation.",
    keywords: "cache browser temp recycle bin duplikat hapus aman storage cleaner",
  },
  {
    id: "registry-bloatware",
    category: "general",
    qId: "Apakah MyDevice menyediakan pembersih Registry atau Debloat otomatis?",
    qEn: "Does MyDevice include a Registry cleaner or automatic Debloat tool?",
    aId: "Belum tersedia. MyDevice sengaja tidak menyertakan pembersih Registry otomatis karena berisiko merusak Windows pada pengguna awam. Untuk bloatware, saat ini tersedia toggle Cegah Auto-Install Bloatware di System Tools → Privasi dan daftar uninstall manual di Storage → Installed Apps.",
    aEn: "Not yet. MyDevice intentionally avoids automated Registry cleaning because it can break Windows for everyday users. For bloatware, you can toggle Block Auto-Installed Bloatware under System Tools → Privacy and manage apps in Storage → Installed Apps.",
    keywords: "registry bloatware debloat windows tweak uninstall",
  },
  {
    id: "when-admin",
    category: "hardware",
    qId: "Kapan tombol ADMIN di sisi kiri bawah perlu digunakan?",
    qEn: "When should I use the ADMIN button in the bottom-left sidebar?",
    aId: "Hanya saat dibutuhkan untuk akses tingkat sistem seperti pembacaan penuh NVMe/ATA S.M.A.R.T., pembersihan C:\\Windows\\Temp & cache Windows Update, ganti DNS, pembersihan file hosts, aturan Firewall, mode termal OEM, dan pemindaian Wake-Lock.",
    aEn: "Only when you need system-level access such as full raw NVMe/ATA S.M.A.R.T. reads, cleaning C:\\Windows\\Temp and Windows Update caches, switching DNS, cleaning hosts, Firewall rules, OEM thermal mode, and Wake-Lock checks.",
    keywords: "admin administrator uac permission hak akses elevasi",
  },
  {
    id: "shield-fp",
    category: "security",
    qId: "Bagaimana cara menangani false-positive pada Active Shield?",
    qEn: "How should I handle a false-positive alert in Active Shield?",
    aId: "Active Shield memverifikasi tanda tangan Authenticode secara otomatis agar updater resmi (seperti Microsoft) tidak memicu alarm palsu. Jika ada alat kerja atau utilitas tepercaya yang tetap ditandai, periksa path file-nya lalu klik + Percayai (Whitelist) untuk menyembunyikan alert serupa.",
    aEn: "Active Shield automatically checks Windows Authenticode signatures so trusted updaters (like Microsoft) do not trigger false alarms. If a known trusted utility is still flagged, verify its path and click + Trust (Whitelist) to dismiss matching alerts.",
    keywords: "active shield false positive whitelist alert merah blokir authenticode",
  },
  {
    id: "widget-desktop-layer",
    category: "widget",
    qId: "Kenapa Widget HUD bisa diam di desktop tanpa menutupi jendela aplikasi lain?",
    qEn: "How does the Widget HUD stay on the desktop without covering other windows?",
    aId: "Secara default lapisan widget diatur ke Mode Desktop (always-on-bottom) sehingga berada rapi di belakang aplikasi aktif. Anda bisa memilih mode Normal atau Always on Top kapan saja dari header widget atau di Config → Widget & Mini HUD.",
    aEn: "By default, the widget layer uses Desktop mode (always-on-bottom) so it stays behind active windows. You can switch between Desktop, Normal, and Always on Top from the widget header or Config → Widget & Mini HUD.",
    keywords: "widget desktop mengambang always on bottom top layer posisi",
  },
  {
    id: "file-lock-hunter",
    category: "storage",
    qId: "Apa fungsi File Lock Hunter dan bagaimana cara kerjanya tanpa restart?",
    qEn: "What does File Lock Hunter do and how does it work without rebooting?",
    aId: "Fitur ini memakai API native Windows Restart Manager (rstrtmgr.dll) untuk menemukan aplikasi atau proses latar yang sedang mengunci sebuah file/folder sehingga Anda bisa menutup proses penguncinya dengan aman tanpa perlu restart komputer.",
    aEn: "It uses the native Windows Restart Manager API (rstrtmgr.dll) to identify which process is holding a lock on a file or folder, letting you release it safely without restarting your PC.",
    keywords: "file lock hunter terkunci tidak bisa dihapus rstrtmgr restart manager",
  },
  {
    id: "auto-update-ed25519",
    category: "general",
    qId: "Bagaimana cara kerja Auto-Update (Restart to Update) dan shortcut yang bentrok?",
    qEn: "How does Auto-Update (Restart to Update) and shortcut conflict detection work?",
    aId: "Saat rilis baru tersedia di GitHub Releases, tombol Restart to Update muncul di kanan atas. Installer diverifikasi secara kriptografi dengan tanda tangan Ed25519 sebelum dipasang. Untuk pintasan keyboard, setiap hotkey global didaftarkan terpisah — jika satu bentrok dengan aplikasi lain, pintasan lain tetap aktif.",
    aEn: "When a new GitHub Release is published, the Restart to Update button appears in the top-right titlebar. Updates are cryptographically verified with Ed25519 signatures before installing. For keyboard shortcuts, each global hotkey registers independently so one conflict never blocks the rest.",
    keywords: "update restart ed25519 shortcut bentrok pintasan keyboard github",
  },
];

interface HelpPageProps {
  language: AppLanguage;
  appVersion?: string;
  shortcuts?: ShortcutsConfig;
  globalShortcutErrors?: Partial<Record<keyof GlobalShortcutsConfig, string>>;
  osVersion?: string;
  cpuBrand?: string;
  isAdmin?: boolean;
  onNavigate?: (tab: NavTab, subTab?: string) => void;
  onOpenSettingsShortcuts?: () => void;
  onOpenWhatsNew?: () => void;
  onToast: (type: "success" | "error" | "info", text: string) => void;
  onCheckAutoUpdater?: () => Promise<void>;
}

export const HelpPage: React.FC<HelpPageProps> = ({
  language,
  appVersion: propVersion,
  shortcuts: propShortcuts,
  globalShortcutErrors,
  osVersion,
  cpuBrand,
  isAdmin,
  onNavigate,
  onOpenSettingsShortcuts,
  onOpenWhatsNew,
  onToast,
  onCheckAutoUpdater,
}) => {
  const en = language === "en";
  const [activeTab, setActiveTab] = useState<HelpTab>("start");
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const [communityStats, setCommunityStats] = useState<GithubCommunityStats | null>(null);
  const [localVersion, setLocalVersion] = useState<string>(propVersion || "3.5.1");
  const [showSupportModal, setShowSupportModal] = useState(false);

  // Search & FAQ state
  const [searchDraft, setSearchDraft] = useState("");
  const [faqQuery, setFaqQuery] = useState("");
  const [faqCategory, setFaqCategory] = useState<FaqCategory>("all");
  const [openFaqIds, setOpenFaqIds] = useState<Record<string, boolean>>({
    "smartscreen-malware": true,
    "ssd-vs-sentinel": true,
  });

  const appVersion = propVersion || localVersion;
  const shortcuts = propShortcuts || DEFAULT_SHORTCUTS;
  const saweriaUrl = "https://saweria.co/mosyahi";

  useEffect(() => {
    if (!showSupportModal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowSupportModal(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showSupportModal]);

  useEffect(() => {
    let active = true;
    if (!propVersion) {
      getVersion()
        .then((v) => {
          if (active && v) setLocalVersion(v);
        })
        .catch(() => {});
    }
    api
      .getGithubCommunityStats()
      .then((stats) => {
        if (active && (stats.totalDownloads > 0 || stats.stars > 0)) {
          setCommunityStats(stats);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [propVersion]);

  const handleCheckUpdate = async () => {
    setCheckingUpdate(true);
    try {
      onCheckAutoUpdater?.().catch(() => {});
      const res = await api.checkGithubUpdates();
      setUpdateInfo(res);
      onToast(res.hasUpdate ? "info" : "success", res.message);
    } catch (e) {
      onToast("error", String(e));
    } finally {
      setCheckingUpdate(false);
    }
  };

  const jumpToFaqTopic = (query: string) => {
    setFaqCategory("all");
    setFaqQuery(query);
    setActiveTab("faq");
  };

  const toggleFaq = (id: string) => {
    setOpenFaqIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleCopySysInfo = () => {
    const info = [
      `MyDevice v${appVersion}`,
      `OS: ${osVersion || "Windows"}`,
      `CPU: ${cpuBrand || "-"}`,
      `Mode: ${isAdmin ? "Administrator" : "Standard User"}`,
      `UI Language: ${en ? "EN" : "ID"}`,
    ].join("\n");
    navigator.clipboard
      .writeText(info)
      .then(() =>
        onToast(
          "success",
          en ? "Anonymized system info copied!" : "Info sistem (tanpa data pribadi) disalin!"
        )
      )
      .catch(() => onToast("error", en ? "Failed to copy." : "Gagal menyalin."));
  };

  const filteredFaqs = useMemo(() => {
    const q = faqQuery.trim().toLowerCase();
    return FAQ_ITEMS.filter((item) => {
      if (faqCategory !== "all" && item.category !== faqCategory) return false;
      if (!q) return true;
      const hay = `${item.qId} ${item.qEn} ${item.aId} ${item.aEn} ${item.keywords}`.toLowerCase();
      return hay.includes(q);
    });
  }, [faqCategory, faqQuery]);

  const categoryLabel = (cat: FaqCategory) => {
    switch (cat) {
      case "all":
        return en ? `ALL (${FAQ_ITEMS.length})` : `SEMUA (${FAQ_ITEMS.length})`;
      case "general":
        return en ? "GENERAL" : "UMUM";
      case "security":
        return en ? "SECURITY" : "KEAMANAN";
      case "hardware":
        return "HARDWARE";
      case "storage":
        return "STORAGE";
      case "widget":
        return "WIDGET";
    }
  };

  const totalShortcutCount =
    Object.keys(shortcuts.global).length + Object.keys(shortcuts.inApp).length;

  const tabs: { id: HelpTab; label: string; icon: React.FC<{ className?: string }>; count?: number }[] = [
    { id: "start", label: en ? "Guide" : "Panduan", icon: BookOpen },
    { id: "faq", label: en ? "FAQ & Solutions" : "FAQ & Solusi", icon: HelpCircle, count: FAQ_ITEMS.length },
    { id: "shortcuts", label: en ? "Shortcuts" : "Pintasan", icon: Keyboard, count: totalShortcutCount },
    { id: "about", label: en ? "About & Version" : "Tentang & Versi", icon: Info },
  ];

  const routeCards: {
    title: string;
    desc: string;
    action: string;
    icon: React.FC<{ className?: string }>;
    primary?: boolean;
    onClick: () => void;
  }[] = [
    {
      title: en ? "Diagnose Slow Laptop" : "Diagnosa Laptop Lambat",
      desc: en
        ? "Identify CPU, RAM, temperature, and heavy app bottlenecks in < 50 ms with safe fixes."
        : "Identifikasi beban CPU, RAM, suhu, dan aplikasi berat dalam <50 ms beserta tindakan aman.",
      action: en ? "OPEN OVERVIEW" : "BUKA OVERVIEW",
      icon: Activity,
      primary: true,
      onClick: () => onNavigate?.("dashboard"),
    },
    {
      title: en ? "Inspect Hardware Health" : "Periksa Kesehatan Hardware",
      desc: en
        ? "Read raw NVMe/ATA S.M.A.R.T., battery wear, free RAM slots, temps, and stability logs."
        : "Baca S.M.A.R.T. NVMe/ATA asli, sisa umur baterai, slot RAM kosong, suhu, dan log stabilitas.",
      action: en ? "OPEN HARDWARE" : "BUKA HARDWARE",
      icon: Cpu,
      onClick: () => onNavigate?.("health", "ssd"),
    },
    {
      title: en ? "Free Up Drive C: Space" : "Bersihkan Ruang Drive C:",
      desc: en
        ? "Clean safe caches (>24h), analyze Treemap, find BLAKE3 duplicates, and unlock files."
        : "Hapus cache aman (>24 jam), analisis Treemap, cari duplikat BLAKE3, dan buka file terkunci.",
      action: en ? "OPEN STORAGE" : "BUKA STORAGE",
      icon: HardDrive,
      onClick: () => onNavigate?.("storage", "cleaner"),
    },
    {
      title: en ? "Security & Network Audit" : "Audit Keamanan & Jaringan",
      desc: en
        ? "Check Defender/Firewall status, Active Shield, DNS benchmark, Hosts Shield, and scanner."
        : "Cek status Defender/Firewall, Active Shield, DNS benchmark, Hosts Shield, dan pemindai file.",
      action: en ? "OPEN SECURITY" : "BUKA SECURITY",
      icon: ShieldCheck,
      onClick: () => onNavigate?.("security", "audit"),
    },
  ];

  const globalShortcutRows: { key: keyof GlobalShortcutsConfig; label: string }[] = [
    { key: "toggleWindow", label: en ? "Show / Hide MyDevice" : "Tampilkan / Sembunyikan MyDevice" },
    { key: "toggleWidget", label: en ? "Toggle Mini HUD Widget" : "Toggle Mini HUD Widget" },
    { key: "trimRam", label: en ? "Safe RAM Trim" : "Safe RAM Trim" },
    { key: "quickDiagnose", label: en ? "Open & Quick Diagnose" : "Buka & Diagnosa Cepat" },
  ];

  return (
    <div className="space-y-4 pb-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3 pb-3 border-b border-[var(--ind-line)]">
        <div>
          <div className="ind-mono text-[10px] font-bold tracking-[0.12em] uppercase text-[var(--ind-muted)]">
            MYDEVICE / HELP &amp; DOCUMENTATION
          </div>
          <h2 className="text-[20px] font-bold text-[var(--ind-ink)] tracking-tight mt-0.5">
            {en ? "Help & Guide" : "Bantuan & Panduan"}
          </h2>
          <p className="text-[12px] text-[var(--ind-muted)] mt-0.5">
            {en
              ? "Usage documentation, common troubleshooting, live shortcuts, and official release info."
              : "Dokumentasi penggunaan, pemecahan masalah umum, daftar pintasan aktif, dan informasi rilis resmi."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleCheckUpdate}
            disabled={checkingUpdate}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[5px] ind-mono text-[11px] font-semibold text-white hover:brightness-110 transition disabled:opacity-40 cursor-pointer"
            style={{ backgroundColor: "var(--accent-hex)" }}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checkingUpdate ? "animate-spin" : ""}`} />
            {en ? "CHECK UPDATES" : "CEK UPDATE"}
          </button>
          <button
            type="button"
            onClick={() =>
              api
                .openExternalUrl("https://github.com/mosyahi/mydevice")
                .catch((e) => onToast("error", String(e)))
            }
            className="ind-act-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[5px] ind-mono text-[11px] font-semibold cursor-pointer"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            GITHUB
          </button>
        </div>
      </div>

      {/* Underline Tab Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ind-line)]">
        <div className="flex flex-wrap items-center gap-0.5">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`relative px-3.5 py-2 text-[12px] font-semibold inline-flex items-center gap-2 border-b-2 transition cursor-pointer ${
                  active
                    ? "text-[var(--ind-ink)]"
                    : "border-transparent text-[var(--ind-muted)] hover:text-[var(--ind-ink-2)]"
                }`}
                style={active ? { borderBottomColor: "var(--accent-hex)" } : undefined}
              >
                <Icon
                  className="w-3.5 h-3.5"
                />
                <span>{tab.label}</span>
                {tab.count != null && (
                  <span className="px-1.5 py-[1px] rounded-[3px] bg-[var(--ind-rail)] border border-[var(--ind-line)] ind-mono text-[10px] text-[var(--ind-ink-2)]">
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
        <span className="ind-led-badge mb-1.5">
          <LedDot color="var(--ind-ok)" />
          REV {appVersion} · OPEN SOURCE (MIT)
        </span>
      </div>

      {updateInfo && (
        <div
          className="ind-mod border-l-[3px] p-3.5 flex flex-wrap items-center justify-between gap-3 text-[12px]"
          style={{
            borderLeftColor: updateInfo.hasUpdate ? "var(--accent-hex)" : "var(--ind-ok)",
          }}
        >
          <div className="flex items-center gap-2.5">
            <CheckCircle2
              className="w-4 h-4 shrink-0"
              style={{
                color: updateInfo.hasUpdate ? "var(--accent-hex)" : "var(--ind-ok)",
              }}
            />
            <div>
              <div className="font-semibold text-[var(--ind-ink)]">{updateInfo.message}</div>
              <div className="ind-mono text-[var(--ind-muted)] text-[11px] mt-0.5">
                {en ? "Installed" : "Terpasang"}: v{updateInfo.currentVersion} ·{" "}
                {en ? "Latest" : "Terbaru"}: v{updateInfo.latestVersion}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() =>
              api.openExternalUrl(updateInfo.releaseUrl).catch((e) => onToast("error", String(e)))
            }
            className="ind-act-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[5px] ind-mono text-[11px] font-semibold cursor-pointer"
          >
            {en ? "Open Releases" : "Buka Releases"}
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* ==================== TAB 1: PANDUAN ==================== */}
      {activeTab === "start" && (
        <div className="space-y-4">
          {/* Search + Topic Chips */}
          <div className="ind-mod p-3 flex flex-wrap items-center justify-between gap-3">
            <form
              className="flex-1 min-w-[240px] max-w-xl flex items-center gap-2 h-9 px-3 rounded-[5px] bg-[var(--ind-rail)] border border-[var(--ind-line-strong)]"
              onSubmit={(e) => {
                e.preventDefault();
                jumpToFaqTopic(searchDraft);
              }}
            >
              <Search className="w-3.5 h-3.5 text-[var(--ind-muted)] shrink-0" />
              <input
                type="text"
                value={searchDraft}
                onChange={(e) => setSearchDraft(e.target.value)}
                placeholder={
                  en
                    ? "Search guides, terms, or issues (e.g. bad sector, shortcut, admin)..."
                    : "Cari panduan, istilah, atau masalah (mis. bad sector, shortcut, admin)..."
                }
                className="w-full bg-transparent text-[12px] text-[var(--ind-ink)] placeholder:text-[var(--ind-muted)] outline-none"
              />
            </form>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="ind-head mr-1">{en ? "TOPICS:" : "TOPIK:"}</span>
              {[
                { label: en ? "SmartScreen" : "SmartScreen", q: "smartscreen" },
                { label: "SSD S.M.A.R.T.", q: "smart" },
                { label: "Widget HUD", q: "widget" },
                { label: en ? "Shortcuts" : "Pintasan", q: "shortcut" },
              ].map((chip) => (
                <button
                  key={chip.label}
                  type="button"
                  onClick={() => jumpToFaqTopic(chip.q)}
                  className="px-2.5 py-1 rounded-[4px] border border-[var(--ind-line)] bg-[var(--ind-rail)] hover:bg-[var(--ind-mod-2)] hover:border-[var(--ind-line-strong)] ind-mono text-[10.5px] font-semibold text-[var(--ind-ink-2)] transition cursor-pointer"
                >
                  {chip.label}
                </button>
              ))}
            </div>
          </div>

          {/* 4 Quick-Route Cards */}
          <div className="space-y-2">
            <div className="ind-head">
              {en ? "QUICK ACCESS BY TASK" : "AKSES CEPAT BERDASARKAN KEBUTUHAN"}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {routeCards.map((card) => {
                const Icon = card.icon;
                return (
                  <button
                    key={card.title}
                    type="button"
                    onClick={card.onClick}
                    className="ind-mod p-3.5 text-left flex flex-col justify-between gap-3 border-t-2 hover:border-[var(--ind-line-strong)] transition cursor-pointer"
                    style={{
                      borderTopColor: card.primary ? "var(--accent-hex)" : "var(--ind-line)",
                    }}
                  >
                    <div>
                      <div className="w-8 h-8 rounded-[5px] bg-[var(--ind-rail)] border border-[var(--ind-line-strong)] flex items-center justify-center text-[var(--ind-ink-2)]">
                        <Icon className="w-4 h-4" />
                      </div>
                      <div className="text-[13px] font-bold text-[var(--ind-ink)] mt-2.5">
                        {card.title}
                      </div>
                      <p className="text-[11.5px] text-[var(--ind-muted)] mt-1 leading-relaxed">
                        {card.desc}
                      </p>
                    </div>
                    <div
                      className="pt-2.5 border-t border-[var(--ind-line)] flex items-center justify-between ind-mono text-[10.5px] font-bold"
                      style={{ color: "var(--accent-hex)" }}
                    >
                      <span>{card.action}</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2-Col: Basic Flow & Standard vs Admin */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
            <div className="ind-mod overflow-hidden">
              <div className="px-3.5 py-2.5 bg-[var(--ind-mod-2)] border-b border-[var(--ind-line)] ind-head">
                {en ? "BASIC WORKFLOW (3 STEPS)" : "ALUR PEMAKAIAN DASAR (3 LANGKAH)"}
              </div>
              <div className="divide-y divide-[var(--ind-line)]">
                {(en
                  ? [
                      [
                        "01",
                        "Run Quick Diagnose",
                        "Open Overview and click Diagnose to pinpoint heavy processes, RAM load, or thermal issues.",
                      ],
                      [
                        "02",
                        "Clean Safe Caches",
                        "Use Storage → Cleaner. Browser logins and cookies remain safe; Recycle Bin always asks first.",
                      ],
                      [
                        "03",
                        "Customize Widgets & Admin Mode",
                        "Pick from 8 desktop HUD styles in Config. Use Admin only for full S.M.A.R.T. reads or Firewall rules.",
                      ],
                    ]
                  : [
                      [
                        "01",
                        "Jalankan Diagnosa Cepat",
                        "Buka Overview lalu tekan tombol Diagnosa untuk melihat penyebab utama beban atau panas.",
                      ],
                      [
                        "02",
                        "Bersihkan Cache Terpilih",
                        "Gunakan Storage → Cleaner. Cookies dan login browser tetap aman; Recycle Bin wajib konfirmasi.",
                      ],
                      [
                        "03",
                        "Atur Tema, Widget & Mode Admin",
                        "Sesuaikan tampilan dan 8 gaya Mini HUD di Config. Aktifkan Admin hanya untuk bacaan S.M.A.R.T. penuh atau Firewall.",
                      ],
                    ]
                ).map(([num, title, desc]) => (
                  <div key={num} className="px-3.5 py-3 flex items-start gap-3">
                    <span
                      className="ind-mono text-[11px] font-bold w-6 shrink-0 pt-0.5"
                      style={{ color: "var(--accent-hex)" }}
                    >
                      {num}
                    </span>
                    <div className="min-w-0">
                      <div className="text-[12px] font-semibold text-[var(--ind-ink)]">{title}</div>
                      <p className="text-[11px] text-[var(--ind-muted)] mt-0.5 leading-relaxed">
                        {desc}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="ind-mod overflow-hidden">
              <div className="px-3.5 py-2.5 bg-[var(--ind-mod-2)] border-b border-[var(--ind-line)] ind-head">
                {en
                  ? "STANDARD USER VS ADMINISTRATOR ACCESS"
                  : "PERBEDAAN AKSES USER BIASA VS ADMINISTRATOR"}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[12px]">
                  <thead>
                    <tr className="bg-[var(--ind-rail)] border-b border-[var(--ind-line)] ind-mono text-[10px] uppercase tracking-[0.06em] text-[var(--ind-muted)]">
                      <th className="py-2 px-3.5 font-bold">{en ? "Feature" : "Fitur"}</th>
                      <th className="py-2 px-3 font-bold">{en ? "Standard" : "User Biasa"}</th>
                      <th className="py-2 px-3 font-bold">Admin</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--ind-line)] text-[var(--ind-ink-2)]">
                    {(en
                      ? [
                          ["CPU/RAM/GPU Monitor & RAM Trim", "full", "FULL", "FULL"],
                          ["Temp & Browser Cache Cleaner", "full", "FULL", "FULL"],
                          ["Raw NVMe / ATA S.M.A.R.T.", "limited", "LIMITED", "FULL"],
                          ["Windows Temp, DNS, Hosts & Firewall", "readonly", "READ-ONLY", "FULL"],
                        ]
                      : [
                          ["Monitor CPU/RAM/GPU & Trim RAM", "full", "PENUH", "PENUH"],
                          ["Pembersih Temp & Cache Browser", "full", "PENUH", "PENUH"],
                          ["NVMe / ATA S.M.A.R.T. Mentah", "limited", "TERBATAS", "PENUH"],
                          ["Windows Temp, DNS, Hosts & Firewall", "readonly", "BACA SAJA", "PENUH"],
                        ]
                    ).map(([label, state, userLbl, adminLbl]) => (
                      <tr key={label}>
                        <td className="py-2.5 px-3.5">{label}</td>
                        <td className="py-2.5 px-3">
                          <span className="ind-led-badge">
                            <LedDot
                              color={
                                state === "full"
                                  ? "var(--ind-ok)"
                                  : state === "limited"
                                  ? "var(--ind-warn)"
                                  : "var(--ind-muted)"
                              }
                            />
                            {userLbl}
                          </span>
                        </td>
                        <td className="py-2.5 px-3">
                          <span className="ind-led-badge">
                            <LedDot color="var(--ind-ok)" />
                            {adminLbl}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Guarantee Strip */}
          <div
            className="ind-mod border-l-[3px] px-4 py-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5"
            style={{ borderLeftColor: "var(--ind-ok)" }}
          >
            {(en
              ? [
                  ["Free Forever", "No ads, subscriptions, or locked features."],
                  ["Local & Zero Telemetry", "No usage data leaves your PC."],
                  ["Open Source (MIT)", "Full source code auditable on GitHub."],
                  ["Ed25519 Verified", "Every auto-update is cryptographically signed."],
                ]
              : [
                  ["Gratis Selamanya", "Tanpa iklan, langganan, atau fitur terkunci."],
                  ["Lokal & Tanpa Telemetri", "Tidak ada data penggunaan dikirim keluar PC."],
                  ["Kode Terbuka (MIT)", "Seluruh sumber kode publik di GitHub."],
                  ["Verifikasi Ed25519", "Setiap pembaruan otomatis divalidasi tanda tangannya."],
                ]
            ).map(([title, desc]) => (
              <div key={title}>
                <div className="text-[11.5px] font-bold text-[var(--ind-ink)] flex items-center gap-1.5">
                  <LedDot color="var(--ind-ok)" />
                  {title}
                </div>
                <p className="text-[11px] text-[var(--ind-muted)] mt-0.5">{desc}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ==================== TAB 2: FAQ & SOLUSI ==================== */}
      {activeTab === "faq" && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {(["all", "general", "security", "hardware", "storage", "widget"] as FaqCategory[]).map(
                (cat) => {
                  const active = faqCategory === cat;
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setFaqCategory(cat)}
                      className={`px-2.5 py-1 rounded-[4px] border ind-mono text-[10.5px] font-semibold transition cursor-pointer ${
                        active
                          ? "text-white border-transparent"
                          : "bg-[var(--ind-mod)] border-[var(--ind-line)] text-[var(--ind-ink-2)] hover:border-[var(--ind-line-strong)]"
                      }`}
                      style={active ? { backgroundColor: "var(--accent-hex)" } : undefined}
                    >
                      {categoryLabel(cat)}
                    </button>
                  );
                }
              )}
            </div>
            <div className="flex items-center gap-2 h-8 px-2.5 rounded-[5px] bg-[var(--ind-mod)] border border-[var(--ind-line-strong)] min-w-[230px]">
              <Search className="w-3.5 h-3.5 text-[var(--ind-muted)] shrink-0" />
              <input
                type="text"
                value={faqQuery}
                onChange={(e) => setFaqQuery(e.target.value)}
                placeholder={en ? "Filter questions..." : "Filter pertanyaan..."}
                className="w-full bg-transparent text-[12px] text-[var(--ind-ink)] placeholder:text-[var(--ind-muted)] outline-none"
              />
              {faqQuery && (
                <button
                  type="button"
                  onClick={() => setFaqQuery("")}
                  className="text-[var(--ind-muted)] hover:text-[var(--ind-ink)] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {filteredFaqs.length === 0 ? (
            <div className="ind-mod p-6 text-center space-y-2.5">
              <p className="text-[12.5px] text-[var(--ind-muted)]">
                {en
                  ? `No FAQ entries match "${faqQuery}".`
                  : `Tidak ada pertanyaan yang cocok dengan "${faqQuery}".`}
              </p>
              <button
                type="button"
                onClick={() => {
                  setFaqQuery("");
                  setFaqCategory("all");
                }}
                className="ind-act-btn px-3 py-1.5 rounded-[5px] ind-mono text-[11px] font-semibold cursor-pointer"
              >
                {en ? "Reset Filter" : "Reset Filter"}
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              {filteredFaqs.map((item) => {
                const isOpen =
                  Boolean(openFaqIds[item.id]) ||
                  (faqQuery.trim().length > 0 && filteredFaqs.length <= 3);
                return (
                  <div
                    key={item.id}
                    className="ind-mod overflow-hidden"
                    style={
                      isOpen
                        ? { borderLeftWidth: "3px", borderLeftColor: "var(--accent-hex)" }
                        : undefined
                    }
                  >
                    <button
                      type="button"
                      onClick={() => toggleFaq(item.id)}
                      className="w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-[var(--ind-mod-2)] transition cursor-pointer"
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <span className="px-1.5 py-[1px] rounded-[3px] bg-[var(--ind-rail)] border border-[var(--ind-line-strong)] ind-mono text-[9.5px] font-bold text-[var(--ind-ink-2)] shrink-0">
                          {categoryLabel(item.category)}
                        </span>
                        <span className="text-[12.5px] font-semibold text-[var(--ind-ink)]">
                          {en ? item.qEn : item.qId}
                        </span>
                      </span>
                      {isOpen ? (
                        <ChevronDown className="w-4 h-4 text-[var(--ind-ink-2)] shrink-0" />
                      ) : (
                        <ChevronRight className="w-4 h-4 text-[var(--ind-muted)] shrink-0" />
                      )}
                    </button>
                    {isOpen && (
                      <div className="px-3.5 py-3 bg-[var(--ind-mod-2)] border-t border-[var(--ind-line)] text-[12px] text-[var(--ind-ink-2)] leading-relaxed">
                        {en ? item.aEn : item.aId}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB 3: PINTASAN ==================== */}
      {activeTab === "shortcuts" && (
        <div className="space-y-3.5">
          <div
            className="ind-mod border-l-[3px] px-4 py-3 flex flex-wrap items-center justify-between gap-3"
            style={{ borderLeftColor: "var(--accent-hex)" }}
          >
            <div>
              <div className="text-[12.5px] font-bold text-[var(--ind-ink)]">
                {en
                  ? "Synced Live from Application Settings"
                  : "Sinkronisasi Langsung dari Pengaturan Aplikasi"}
              </div>
              <p className="text-[11.5px] text-[var(--ind-muted)] mt-0.5">
                {en
                  ? "If a binding is marked CONFLICT, that key combo is currently reserved by another Windows app."
                  : "Jika status bertanda BENTROK, kombinasi tombol sedang dipakai aplikasi lain di Windows."}
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                onOpenSettingsShortcuts
                  ? onOpenSettingsShortcuts()
                  : onNavigate?.("settings")
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[5px] ind-mono text-[11px] font-semibold text-white hover:brightness-110 transition cursor-pointer"
              style={{ backgroundColor: "var(--accent-hex)" }}
            >
              {en ? "EDIT SHORTCUTS" : "UBAH PINTASAN"}
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
            <div className="ind-mod overflow-hidden">
              <div className="px-3.5 py-2.5 bg-[var(--ind-mod-2)] border-b border-[var(--ind-line)] ind-head">
                {en
                  ? "GLOBAL SHORTCUTS (ACTIVE IN SYSTEM TRAY)"
                  : "PINTASAN GLOBAL (AKTIF DI SYSTEM TRAY)"}
              </div>
              <div className="divide-y divide-[var(--ind-line)]">
                {globalShortcutRows.map((row) => {
                  const val = shortcuts.global[row.key];
                  const conflict = Boolean(val && globalShortcutErrors?.[row.key]);
                  return (
                    <div
                      key={row.key}
                      className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-[12px]"
                    >
                      <span className="text-[var(--ind-ink-2)] truncate">{row.label}</span>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="ind-led-badge">
                          <LedDot
                            color={
                              !val
                                ? "var(--ind-muted)"
                                : conflict
                                ? "var(--ind-bad)"
                                : "var(--ind-ok)"
                            }
                          />
                          {!val
                            ? en
                              ? "OFF"
                              : "NONAKTIF"
                            : conflict
                            ? en
                              ? "CONFLICT"
                              : "BENTROK"
                            : en
                            ? "ACTIVE"
                            : "AKTIF"}
                        </span>
                        <kbd
                          className="px-2 py-0.5 rounded-[4px] border ind-mono text-[10.5px] font-semibold"
                          style={{
                            backgroundColor: val ? "var(--accent-soft)" : "var(--ind-rail)",
                            borderColor: val ? "var(--accent-border)" : "var(--ind-line)",
                            color: val ? "var(--accent-hex)" : "var(--ind-muted)",
                          }}
                        >
                          {val || "-"}
                        </kbd>
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="px-3.5 py-2.5 bg-[var(--ind-mod-2)] border-t border-[var(--ind-line)] text-[11px] text-[var(--ind-muted)]">
                {en
                  ? "Note: While recording a new key combo in Settings, global hotkeys pause temporarily so they do not trigger."
                  : "Catatan: Saat mode rekam tombol aktif di Pengaturan, seluruh pintasan global dijeda sementara agar tidak ikut terpicu."}
              </div>
            </div>

            <div className="ind-mod overflow-hidden">
              <div className="px-3.5 py-2.5 bg-[var(--ind-mod-2)] border-b border-[var(--ind-line)] ind-head">
                {en
                  ? "IN-APP SHORTCUTS (WHEN FOCUSED)"
                  : "PINTASAN DALAM APLIKASI (SAAT FOKUS)"}
              </div>
              <div className="divide-y divide-[var(--ind-line)] text-[12px]">
                {[
                  ["Command Palette", [shortcuts.inApp.commandPalette]],
                  [
                    "Overview / Processes",
                    [shortcuts.inApp.navOverview, shortcuts.inApp.navProcesses],
                  ],
                  [
                    "Hardware / Storage",
                    [shortcuts.inApp.navHealth, shortcuts.inApp.navStorage],
                  ],
                  [
                    "Security / Tools",
                    [shortcuts.inApp.navSecurity, shortcuts.inApp.navTools],
                  ],
                  [en ? "Settings (Config)" : "Pengaturan (Config)", [shortcuts.inApp.navSettings]],
                  [
                    en ? "Focus Mode / Screenshot Mode" : "Focus Mode / Mode Screenshot",
                    [shortcuts.inApp.toggleFocus, shortcuts.inApp.toggleScreenshotMask],
                  ],
                ].map(([label, keys]) => (
                  <div
                    key={label as string}
                    className="px-3.5 py-2.5 flex items-center justify-between gap-2"
                  >
                    <span className="text-[var(--ind-ink-2)]">{label as string}</span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {(keys as string[]).map((k, idx) => (
                        <kbd
                          key={`${label}-${idx}`}
                          className="px-2 py-0.5 rounded-[4px] bg-[var(--ind-rail)] border border-[var(--ind-line-strong)] ind-mono text-[10.5px] font-semibold text-[var(--ind-ink)]"
                        >
                          {k || (en ? "Off" : "Off")}
                        </kbd>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB 4: TENTANG & VERSI ==================== */}
      {activeTab === "about" && (
        <div className="space-y-3.5">
          <div className="ind-mod p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3.5 min-w-0">
              <img
                src="/logo.png"
                alt="MyDevice"
                className="w-11 h-11 rounded-[8px] object-contain shrink-0"
              />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[17px] font-bold text-[var(--ind-ink)]">MyDevice</span>
                  <span className="ind-led-badge">
                    <LedDot color="var(--accent-hex)" />v{appVersion}
                  </span>
                  <span className="ind-led-badge">
                    <LedDot
                      color={updateInfo?.hasUpdate ? "var(--ind-warn)" : "var(--ind-ok)"}
                    />
                    {updateInfo?.hasUpdate
                      ? en
                        ? "UPDATE AVAILABLE"
                        : "UPDATE TERSEDIA"
                      : en
                      ? "UP TO DATE"
                      : "TERBARU"}
                  </span>
                </div>
                <p className="text-[12px] text-[var(--ind-muted)] mt-0.5">
                  {en
                    ? "System monitor, safe cleaner, hardware diagnostics, and local security for Windows · Rust + Tauri v2 · by Mosyahi."
                    : "Monitor sistem, pembersih aman, diagnostik hardware, dan keamanan lokal untuk Windows · Rust + Tauri v2 · oleh Mosyahi."}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleCheckUpdate}
                disabled={checkingUpdate}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[5px] ind-mono text-[11px] font-semibold text-white hover:brightness-110 transition cursor-pointer disabled:opacity-40"
                style={{ backgroundColor: "var(--accent-hex)" }}
              >
                <RefreshCw className={`w-3.5 h-3.5 ${checkingUpdate ? "animate-spin" : ""}`} />
                {en ? "CHECK UPDATE" : "CEK UPDATE"}
              </button>
              {onOpenWhatsNew && (
                <button
                  type="button"
                  onClick={onOpenWhatsNew}
                  className="ind-act-btn px-3 py-1.5 rounded-[5px] ind-mono text-[11px] font-semibold cursor-pointer"
                >
                  {en ? "RELEASE NOTES" : "CATATAN RILIS"}
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="ind-mod p-3.5">
              <div className="ind-head">{en ? "TOTAL DOWNLOADS" : "TOTAL UNDUHAN"}</div>
              <div
                className="ind-mono text-[22px] font-bold mt-1"
                style={{ color: "var(--accent-hex)" }}
              >
                {communityStats && communityStats.totalDownloads > 0
                  ? communityStats.totalDownloads.toLocaleString()
                  : "4,000+"}
              </div>
              <div className="text-[11px] text-[var(--ind-muted)] mt-0.5">GitHub Releases</div>
            </div>
            <div className="ind-mod p-3.5">
              <div className="ind-head">GITHUB STARS</div>
              <div className="ind-mono text-[22px] font-bold text-[var(--ind-ink)] mt-1">
                {communityStats && communityStats.stars > 0
                  ? communityStats.stars.toLocaleString()
                  : "100+"}
              </div>
              <div className="text-[11px] text-[var(--ind-muted)] mt-0.5">
                {en ? "Public repository" : "Repository publik"}
              </div>
            </div>
            <div className="ind-mod p-3.5">
              <div className="ind-head">{en ? "INSTALLER SIZE" : "UKURAN INSTALLER"}</div>
              <div
                className="ind-mono text-[22px] font-bold mt-1"
                style={{ color: "var(--ind-ok)" }}
              >
                ~4.2 MB
              </div>
              <div className="text-[11px] text-[var(--ind-muted)] mt-0.5">
                {en ? "0 telemetry · 0 ads" : "0 telemetri · 0 iklan"}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
            <div className="ind-mod p-4 flex flex-col justify-between gap-3">
              <div>
                <div className="ind-head text-[var(--ind-ink)] mb-1">
                  {en ? "REPORT BUG & FEATURE REQUEST" : "LAPOR BUG & PERMINTAAN FITUR"}
                </div>
                <p className="text-[12px] text-[var(--ind-muted)] leading-relaxed">
                  {en
                    ? "Found an issue or have an idea? Open a GitHub Issue and attach anonymized system info for faster diagnosis."
                    : "Temukan kendala atau usulkan fitur baru lewat GitHub Issues. Sertakan info sistem agar reproduksi masalah lebih cepat."}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() =>
                    api
                      .openExternalUrl(
                        "https://github.com/mosyahi/mydevice/issues/new?template=bug_report.md"
                      )
                      .catch((e) => onToast("error", String(e)))
                  }
                  className="ind-act-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[5px] ind-mono text-[11px] font-semibold cursor-pointer"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  {en ? "REPORT BUG" : "GITHUB ISSUES"}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    api
                      .openExternalUrl(
                        "https://github.com/mosyahi/mydevice/issues/new?template=feature_request.md"
                      )
                      .catch((e) => onToast("error", String(e)))
                  }
                  className="ind-act-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[5px] ind-mono text-[11px] font-semibold cursor-pointer"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  {en ? "REQUEST FEATURE" : "USULKAN FITUR"}
                </button>
                <button
                  type="button"
                  onClick={handleCopySysInfo}
                  className="ind-act-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[5px] ind-mono text-[11px] font-semibold cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  {en ? "COPY SYS INFO" : "SALIN INFO SISTEM"}
                </button>
              </div>
            </div>

            <div
              className="ind-mod p-4 border-l-[3px] flex flex-col justify-between gap-3"
              style={{ borderLeftColor: "var(--ind-warn)" }}
            >
              <div>
                <div className="ind-head text-[var(--ind-ink)] mb-1">
                  {en ? "SUPPORT DEVELOPMENT" : "DUKUNG PENGEMBANGAN"}
                </div>
                <p className="text-[12px] text-[var(--ind-muted)] leading-relaxed">
                  {en
                    ? "MyDevice stays free without ads. Optional support via Saweria or starring on GitHub helps ongoing maintenance."
                    : "MyDevice selalu gratis tanpa iklan. Dukungan sukarela melalui Saweria atau bintang di GitHub membantu pengembangan lanjutan."}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setShowSupportModal(true)}
                  className="ind-act-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[5px] ind-mono text-[11px] font-semibold cursor-pointer"
                >
                  <Coffee className="w-3.5 h-3.5" style={{ color: "var(--ind-warn)" }} />
                  SAWERIA.CO/MOSYAHI
                </button>
                <button
                  type="button"
                  onClick={() =>
                    api
                      .openExternalUrl("https://github.com/mosyahi/mydevice")
                      .catch((e) => onToast("error", String(e)))
                  }
                  className="ind-act-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[5px] ind-mono text-[11px] font-semibold cursor-pointer"
                >
                  <Star className="w-3.5 h-3.5" />
                  STAR GITHUB
                </button>
              </div>
            </div>
          </div>

          <div className="ind-mod px-4 py-2.5 text-[11.5px] text-[var(--ind-muted)] flex flex-wrap items-center justify-between gap-2">
            <span>
              {en ? "License:" : "Lisensi:"}{" "}
              <strong className="text-[var(--ind-ink)]">MIT License</strong> · Rust · Tauri v2 ·
              React 18 · Win32 Native API
            </span>
            <span className="ind-mono">github.com/mosyahi/mydevice</span>
          </div>
        </div>
      )}

      {/* Optional Saweria Support Modal */}
      {showSupportModal && (
        <div
          onClick={() => setShowSupportModal(false)}
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md ind-mod border-[var(--ind-line-strong)] border-l-[3px] p-5 shadow-2xl space-y-4"
            style={{ borderLeftColor: "var(--accent-hex)" }}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div
                  className="w-9 h-9 rounded-[5px] bg-[var(--ind-rail)] border border-[var(--ind-line-strong)] flex items-center justify-center shrink-0"
                  style={{ color: "var(--ind-warn)" }}
                >
                  <Coffee className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-[14px] font-bold text-[var(--ind-ink)]">
                    {en ? "Support MyDevice Development" : "Dukung Pengembangan MyDevice"}
                  </h3>
                  <p className="text-[11px] text-[var(--ind-muted)]">
                    {en
                      ? "100% optional · Zero ads, always open source"
                      : "100% opsional · Tanpa iklan, selamanya open source"}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowSupportModal(false)}
                className="ind-act-btn p-1.5 rounded-[5px] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-[12px] text-[var(--ind-ink-2)] leading-relaxed">
              {en
                ? "MyDevice will always remain free, local, and telemetry-free. If this app helps your daily workflow, your support via Saweria goes toward:"
                : "MyDevice akan selalu gratis, lokal, dan tanpa telemetri. Jika aplikasi ini membantu aktivitas harianmu, dukunganmu lewat Saweria membantu:"}
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[12px]">
              <div className="rounded-[5px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-3">
                <div className="font-semibold text-[var(--ind-ink)]">
                  {en ? "Windows Code Signing" : "Sertifikat Code Signing"}
                </div>
                <div className="text-[11px] text-[var(--ind-muted)] mt-0.5 leading-relaxed">
                  {en
                    ? "So future installers open cleanly without SmartScreen warnings."
                    : "Agar installer berikutnya bebas peringatan SmartScreen Windows."}
                </div>
              </div>
              <div className="rounded-[5px] bg-[var(--ind-rail)] border border-[var(--ind-line)] p-3">
                <div className="font-semibold text-[var(--ind-ink)]">
                  {en ? "Ongoing Maintenance" : "Pembaruan Rutin"}
                </div>
                <div className="text-[11px] text-[var(--ind-muted)] mt-0.5 leading-relaxed">
                  {en
                    ? "Hardware sensor improvements, new utilities, and bug fixes."
                    : "Riset sensor hardware baru, fitur utilitas, dan perbaikan bug."}
                </div>
              </div>
            </div>

            <div className="rounded-[5px] bg-[var(--ind-rail)] border border-[var(--ind-line)] px-3 py-2 flex items-center justify-between gap-2 text-[12px]">
              <span className="ind-mono truncate" style={{ color: "var(--accent-hex)" }}>
                {saweriaUrl}
              </span>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard
                    .writeText(saweriaUrl)
                    .then(() =>
                      onToast(
                        "success",
                        en ? "Saweria link copied!" : "Link Saweria berhasil disalin!"
                      )
                    )
                    .catch(() => {});
                }}
                className="ind-act-btn inline-flex items-center gap-1 px-2 py-1 rounded-[4px] ind-mono text-[10.5px] font-semibold cursor-pointer shrink-0"
              >
                <Copy className="w-3 h-3" />
                {en ? "Copy" : "Salin"}
              </button>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowSupportModal(false)}
                className="ind-act-btn px-3.5 py-1.5 rounded-[5px] ind-mono text-[11px] font-semibold cursor-pointer"
              >
                {en ? "Maybe Later" : "Nanti Saja"}
              </button>
              <button
                type="button"
                onClick={() => {
                  api.openExternalUrl(saweriaUrl).catch((e) => onToast("error", String(e)));
                  setShowSupportModal(false);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-[5px] ind-mono text-[11px] font-semibold text-white hover:brightness-110 transition cursor-pointer"
                style={{ backgroundColor: "var(--accent-hex)" }}
              >
                <ExternalLink className="w-3.5 h-3.5" />
                {en ? "Open Saweria" : "Buka Saweria"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
