import type { AccentTheme, AppLanguage } from "../types";
import { IS_LINUX } from "./platform";

export const ACCENT_HEX_MAP: Record<AccentTheme, string> = {
  cyan: "#3b82f6",
  emerald: "#10b981",
  amber: "#f59e0b",
  violet: "#6366f1",
};

const STRINGS = {
  id: {
    navOverview: "Overview",
    navProcesses: "Processes",
    navStorage: "Storage & Clean",
    navSecurity: "Security",
    navTools: "System Tools",
    navHelp: "Bantuan & Panduan",
    searchPlaceholder: "Perintah cepat, cari halaman, atau aksi...",
    focusMode: "Focus Mode",
    focusOn: "Focus Aktif",
    widget: "Widget",
    toTray: "Ke Tray",
    runAdmin: IS_LINUX ? "Jalankan Admin (polkit)" : "Jalankan sebagai Admin",
    overviewTitle: "System Overview",
    quickActions: "Aksi Cepat",
    topApps: "Top Aplikasi Aktif",
    storageHealth: "Storage & SSD Health",
    secPrivacy: "Keamanan & Privasi",
    perThreadCpu: "Distribusi Beban Per-Thread CPU",
    netBattery: "Jaringan, Latensi & Baterai",
    settingsTitle: "Pengaturan Aplikasi",
  },
  en: {
    navOverview: "Overview",
    navProcesses: "Processes",
    navStorage: "Storage & Clean",
    navSecurity: "Security",
    navTools: "System Tools",
    navHelp: "Help & Guide",
    searchPlaceholder: "Quick command, jump to page, or run action...",
    focusMode: "Focus Mode",
    focusOn: "Focus Active",
    widget: "Widget",
    toTray: "To Tray",
    runAdmin: IS_LINUX ? "Run as Admin (polkit)" : "Run as Administrator",
    overviewTitle: "System Overview",
    quickActions: "Quick Actions",
    topApps: "Top Active Applications",
    storageHealth: "Storage & SSD Health",
    secPrivacy: "Security & Privacy",
    perThreadCpu: "Per-Thread CPU Distribution",
    netBattery: "Network, Latency & Battery",
    settingsTitle: "Application Settings",
  },
} as const;

export function t(lang: AppLanguage, key: keyof typeof STRINGS.id): string {
  return STRINGS[lang][key];
}
