import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { relaunch } from "@tauri-apps/plugin-process";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { X } from "lucide-react";
import { api } from "./api";
import type {
  ActiveShieldConfig,
  ActiveShieldMeta,
  AlertHistoryItem,
  AppSettings,
  AutoBoosterConfig,
  GlobalShortcutsConfig,
  NavTab,
  SystemSnapshot,
  ToastMessage,
  WatchdogEvent,
} from "./types";
import { Titlebar } from "./components/Titlebar";
import { Sidebar } from "./components/Sidebar";
import { StatusBar } from "./components/StatusBar";
import { ToastContainer } from "./components/Toast";
import { WhatsNewModal } from "./components/WhatsNewModal";
import { SaweriaPromptModal } from "./components/SaweriaPromptModal";
import { DEFAULT_SHORTCUTS, formatShortcutFromEvent } from "./components/ShortcutsSettings";
import { DashboardPage } from "./pages/DashboardPage";
import { formatBytes, formatTemp } from "./utils/format";
import { applyCustomAccent, playAlertChime } from "./utils/sound";

// Lazy-load secondary pages & modals to keep startup JS heap & WebView2 memory lean
const ProcessesPage = lazy(() =>
  import("./pages/ProcessesPage").then((m) => ({ default: m.ProcessesPage }))
);
const StoragePage = lazy(() =>
  import("./pages/StoragePage").then((m) => ({ default: m.StoragePage }))
);
const SecurityPage = lazy(() =>
  import("./pages/SecurityPage").then((m) => ({ default: m.SecurityPage }))
);
const ToolsPage = lazy(() =>
  import("./pages/ToolsPage").then((m) => ({ default: m.ToolsPage }))
);
const HardwareHealthPage = lazy(() =>
  import("./pages/HardwareHealthPage").then((m) => ({ default: m.HardwareHealthPage }))
);
const HelpPage = lazy(() =>
  import("./pages/HelpPage").then((m) => ({ default: m.HelpPage }))
);
const SettingsPage = lazy(() =>
  import("./pages/SettingsPage").then((m) => ({ default: m.SettingsPage }))
);
const CommandPalette = lazy(() =>
  import("./components/CommandPalette").then((m) => ({ default: m.CommandPalette }))
);
const DiagnoseModal = lazy(() =>
  import("./components/DiagnoseModal").then((m) => ({ default: m.DiagnoseModal }))
);

const HISTORY_LIMIT = 45;
const SETTINGS_KEY = "mydevice_settings_v25";
const BOOSTER_KEY = "mydevice_booster_v30";

const DEFAULT_BOOSTER_CONFIG: AutoBoosterConfig = {
  enabled: false,
  autoHighPerformance: true,
  autoTrimRam: true,
  autoShowHud: true,
  muteAlerts: true,
  rules: [],
};

const LEGACY_PRESET_BOOSTER_IDS = new Set([
  "valorant",
  "cs2",
  "dota2",
  "genshin",
  "gtav",
  "pubg",
  "premiere",
  "afterfx",
  "blender",
  "android_studio",
  "vs",
  "obs",
]);

function loadBoosterConfig(): AutoBoosterConfig {
  try {
    const raw = localStorage.getItem(BOOSTER_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const rawRules = Array.isArray(parsed?.rules) ? parsed.rules : [];
      // Remove legacy hardcoded preset apps that the user did not manually add
      const cleanedRules = rawRules.filter(
        (r: { id?: string; category?: string }) =>
          r && (r.category === "custom" || !LEGACY_PRESET_BOOSTER_IDS.has(String(r.id || "")))
      );
      return {
        ...DEFAULT_BOOSTER_CONFIG,
        ...parsed,
        rules: cleanedRules,
      };
    }
  } catch {
    // ignore
  }
  return DEFAULT_BOOSTER_CONFIG;
}

const DEFAULT_SETTINGS: AppSettings = {
  theme: "cyan",
  lightMode: false,
  language: "id",
  pollIntervalMs: 1500,
  alertsEnabled: true,
  watchdogEnabled: true,
  ramAlertThreshold: 90,
  diskLowGbThreshold: 15,
  cpuAlertThreshold: 95,
  compactMode: false,
  liteMode: false,
  autoCleanEnabled: false,
  autoCleanIntervalDays: 7,
  autoCleanLowDiskGb: 20,
  lastAutoCleanAt: null,
  lastAutoCleanFreed: 0,
  trayTempIcon: true,
  defaultStartupPage: "dashboard",
  tempUnit: "C",
  defaultPrivacyMask: false,
  closeToTray: true,
  trayIconMode: "temp",
  autoEcoOnLowBattery: false,
  tempAlertThreshold: 85,
  batteryLowAlertThreshold: 20,
  widgetStyle: "classic",
  widgetOpacity: 94,
  widgetAlwaysOnTop: false,
  widgetClickThrough: false,
  widgetAutoShow: false,
  widgetMetrics: {
    cpu: true,
    ram: true,
    gpu: true,
    temp: true,
    net: true,
    disk: true,
    bat: true,
  },
  widgetLayer: "desktop",
  widgetLockPosition: false,
  widgetScale: 100,
  widgetShowHeader: true,
  surfacePreset: "default",
  customAccentHex: null,
  uiRadius: "standard",
  uiFont: "default",
  uiScale: 100,
  sidebarCompact: false,
  showStatusBar: true,
  showInstrumentTicks: true,
  reducedMotion: false,
  alertSoundEnabled: false,
  shortcuts: DEFAULT_SHORTCUTS,
};

function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      let resolvedTheme = parsed?.theme || DEFAULT_SETTINGS.theme;
      let resolvedSurface = parsed?.surfacePreset || DEFAULT_SETTINGS.surfacePreset;
      let resolvedFont = parsed?.uiFont || DEFAULT_SETTINGS.uiFont;
      if (!localStorage.getItem("mydevice_native_identity_v341")) {
        resolvedTheme = "cyan";
        resolvedSurface = "default";
        resolvedFont = "default";
        try {
          localStorage.setItem("mydevice_native_identity_v341", "1");
        } catch {
          // ignore
        }
      }
      const trayIconMode =
        parsed?.trayIconMode === "temp" ||
        parsed?.trayIconMode === "cpu" ||
        parsed?.trayIconMode === "logo"
          ? parsed.trayIconMode
          : parsed?.trayTempIcon === false
          ? "logo"
          : "temp";
      const resolvedLayer =
        parsed?.widgetLayer === "desktop" ||
        parsed?.widgetLayer === "normal" ||
        parsed?.widgetLayer === "top"
          ? parsed.widgetLayer
          : "desktop";
      return {
        ...DEFAULT_SETTINGS,
        ...parsed,
        theme: resolvedTheme,
        surfacePreset: resolvedSurface,
        uiFont: resolvedFont,
        liteMode: Boolean(parsed?.liteMode),
        trayIconMode,
        widgetLayer: resolvedLayer,
        widgetAlwaysOnTop: resolvedLayer === "top",
        widgetOpacity:
          typeof parsed?.widgetOpacity === "number"
            ? Math.min(100, Math.max(40, parsed.widgetOpacity))
            : DEFAULT_SETTINGS.widgetOpacity,
        widgetScale:
          typeof parsed?.widgetScale === "number"
            ? Math.min(125, Math.max(80, parsed.widgetScale))
            : DEFAULT_SETTINGS.widgetScale,
        widgetLockPosition: Boolean(parsed?.widgetLockPosition),
        widgetShowHeader: parsed?.widgetShowHeader ?? true,
        widgetMetrics: {
          ...DEFAULT_SETTINGS.widgetMetrics,
          ...(parsed?.widgetMetrics || {}),
        },
        shortcuts: {
          global: {
            ...DEFAULT_SHORTCUTS.global,
            ...(parsed?.shortcuts?.global || {}),
          },
          inApp: {
            ...DEFAULT_SHORTCUTS.inApp,
            ...(parsed?.shortcuts?.inApp || {}),
          },
        },
      };
    }
  } catch {
    // ignore
  }
  return DEFAULT_SETTINGS;
}

export default function App() {
  const [settings, setSettings] = useState<AppSettings>(loadSettings);
  const [activeTab, setActiveTab] = useState<NavTab>(() => settings.defaultStartupPage || "dashboard");
  const [healthTab, setHealthTab] = useState<"battery" | "ssd" | "ram" | "thermal" | "stability" | "specs">("battery");
  const [storageSubTab, setStorageSubTab] = useState<"cleaner" | "analyzer" | "duplicates" | "devjunk" | "locks" | "apps">("cleaner");
  const [securitySubTab, setSecuritySubTab] = useState<"audit" | "watchdog" | "firewall" | "dns" | "lan" | "threats" | "privacy" | "startup" | "network" | "events" | "scanner">("audit");
  const [toolsSubTab, setToolsSubTab] = useState<"power" | "booster" | "utils" | "privacy">("power");
  const [settingsSubTab, setSettingsSubTab] = useState<"general" | "startup" | "shortcuts" | "widget" | "alerts" | "data">("general");

  const handleNavigate = useCallback((tab: NavTab, subTab?: string) => {
    setActiveTab(tab);
    if (tab === "health" && subTab) {
      setHealthTab(subTab as "battery" | "ssd" | "ram" | "thermal" | "stability" | "specs");
    } else if (tab === "storage" && subTab) {
      setStorageSubTab(subTab as "cleaner" | "analyzer" | "duplicates" | "devjunk" | "locks" | "apps");
    } else if (tab === "security" && subTab) {
      setSecuritySubTab(subTab as "audit" | "watchdog" | "firewall" | "dns" | "lan" | "threats" | "privacy" | "startup" | "network" | "events" | "scanner");
    } else if (tab === "tools" && subTab) {
      setToolsSubTab(subTab as "power" | "booster" | "utils" | "privacy");
    } else if (tab === "settings" && subTab) {
      setSettingsSubTab(subTab as "general" | "startup" | "shortcuts" | "widget" | "alerts" | "data");
    }
  }, []);
  const [showPalette, setShowPalette] = useState(false);
  const [showDiagnose, setShowDiagnose] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const [globalShortcutErrors, setGlobalShortcutErrors] = useState<
    Partial<Record<keyof GlobalShortcutsConfig, string>>
  >({});
  const shortcutsSyncedOnceRef = useRef(false);
  const [boosterConfig, setBoosterConfig] = useState<AutoBoosterConfig>(loadBoosterConfig);
  const [activeBoostApp, setActiveBoostApp] = useState<string | null>(null);
  const [windowVisible, setWindowVisible] = useState(() => !document.hidden);
  const prevPowerGuidRef = useRef<string | null>(null);
  const prevWidgetVisibleRef = useRef<boolean>(false);
  const focusToggleRef = useRef<() => void>(() => {});
  const boostPrevPowerGuidRef = useRef<string | null>(null);
  const boostPrevWidgetVisibleRef = useRef<boolean>(false);
  const cpuHighStreakRef = useRef<number>(0);
  const ramHighStreakRef = useRef<number>(0);
  const tempHighStreakRef = useRef<number>(0);
  const autoEcoTriggeredRef = useRef<boolean>(false);
  const boostMissCountRef = useRef<number>(0);
  const activeBoostAppRef = useRef<string | null>(null);
  activeBoostAppRef.current = activeBoostApp;
  const boosterConfigRef = useRef<AutoBoosterConfig>(boosterConfig);
  boosterConfigRef.current = boosterConfig;
  const focusBusyRef = useRef<boolean>(false);
  const settingsRef = useRef<AppSettings>(settings);
  settingsRef.current = settings;
  const focusModeRef = useRef<boolean>(false);

  const [snapshot, setSnapshot] = useState<SystemSnapshot | null>(null);
  const [cpuHistory, setCpuHistory] = useState<number[]>([]);
  const [ramHistory, setRamHistory] = useState<number[]>([]);
  const [gpuHistory, setGpuHistory] = useState<number[]>([]);
  const [netDownHistory, setNetDownHistory] = useState<number[]>([]);
  const [netUpHistory, setNetUpHistory] = useState<number[]>([]);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [watchdogEvents, setWatchdogEvents] = useState<WatchdogEvent[]>([]);
  const [alertHistory, setAlertHistory] = useState<AlertHistoryItem[]>([]);
  const [shieldConfig, setShieldConfig] = useState<ActiveShieldConfig>(() => {
    try {
      const raw = localStorage.getItem("mydevice_active_shield_v1");
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<ActiveShieldConfig>;
        return {
          lolbinsGuard: parsed.lolbinsGuard ?? true,
          outboundC2Guard: parsed.outboundC2Guard ?? true,
          hostsPersistenceGuard: parsed.hostsPersistenceGuard ?? true,
          arpMitmGuard: parsed.arpMitmGuard ?? true,
          privacyGuard: parsed.privacyGuard ?? true,
          whitelist: Array.isArray(parsed.whitelist) ? parsed.whitelist : [],
          trustedScripts: Array.isArray(parsed.trustedScripts) ? parsed.trustedScripts : [],
        };
      }
    } catch {
      // ignore
    }
    return {
      lolbinsGuard: true,
      outboundC2Guard: true,
      hostsPersistenceGuard: true,
      arpMitmGuard: true,
      privacyGuard: true,
      whitelist: [],
      trustedScripts: [],
    };
  });
  const [shieldMeta, setShieldMeta] = useState<ActiveShieldMeta>({
    gatewayIp: null,
    gatewayMac: null,
    hostsHash: "",
    scannedProcesses: 0,
    scannedConnections: 0,
    scanDurationMs: 0,
    lastScanTime: null,
  });
  const [shieldScanning, setShieldScanning] = useState(false);

  // Official Tauri v2 Auto-Updater state
  const pendingUpdateRef = useRef<Update | null>(null);
  const [updateAvailableVersion, setUpdateAvailableVersion] = useState<string | null>(null);
  const [updateStage, setUpdateStage] = useState<
    "idle" | "available" | "downloading" | "installing"
  >("idle");
  const [updateProgressPct, setUpdateProgressPct] = useState(0);

  // Post-Update "What's New" Banner & Modal state
  const [appVersion, setAppVersion] = useState("3.5.1");
  const [postUpdateNotes, setPostUpdateNotes] = useState("");
  const [showPostUpdateBanner, setShowPostUpdateBanner] = useState(false);
  const [showWhatsNewModal, setShowWhatsNewModal] = useState(false);

  // Occasional Saweria Support Prompt state
  const [showSaweriaPrompt, setShowSaweriaPrompt] = useState(false);

  const toastIdRef = useRef(1);
  const watchdogIdRef = useRef(1);
  const alertHistoryIdRef = useRef(1);
  const shieldConfigRef = useRef<ActiveShieldConfig>(shieldConfig);
  shieldConfigRef.current = shieldConfig;
  const alertCooldownRef = useRef<Record<string, number>>({});
  const knownStartupsRef = useRef<Set<string> | null>(null);
  const knownActivePrivacyRef = useRef<Set<string> | null>(null);

  const updateShieldConfig = useCallback(
    (updater: ActiveShieldConfig | ((prev: ActiveShieldConfig) => ActiveShieldConfig)) => {
      setShieldConfig((prev) => {
        const next = typeof updater === "function" ? updater(prev) : updater;
        try {
          localStorage.setItem("mydevice_active_shield_v1", JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
    },
    []
  );

  const pushAlertHistory = useCallback(
    (
      severity: "high" | "warning" | "info",
      source: "shield" | "system",
      title: string,
      detail: string
    ) => {
      const isEn = settingsRef.current.language === "en";
      const time = new Date().toLocaleTimeString(isEn ? "en-US" : "id-ID", { hour12: false });
      setAlertHistory((prev) => {
        if (
          source === "shield" &&
          prev.some((item) => !item.read && item.source === "shield" && item.title === title && item.detail === detail)
        ) {
          return prev;
        }
        if (settingsRef.current.alertSoundEnabled && !focusModeRef.current) {
          playAlertChime(severity);
        }
        return [
          { id: alertHistoryIdRef.current++, time, severity, source, title, detail, read: false },
          ...prev.slice(0, 39),
        ];
      });
    },
    []
  );

  const updateSettings = useCallback(
    (updater: AppSettings | ((prev: AppSettings) => AppSettings)) => {
      setSettings((prev) => {
        const next = typeof updater === "function" ? updater(prev) : updater;
        try {
          localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
    },
    []
  );

  const updateBoosterConfig = useCallback(
    (updater: AutoBoosterConfig | ((prev: AutoBoosterConfig) => AutoBoosterConfig)) => {
      setBoosterConfig((prev) => {
        const next = typeof updater === "function" ? updater(prev) : updater;
        try {
          localStorage.setItem(BOOSTER_KEY, JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
    },
    []
  );

  const prevLiteModeRef = useRef(settings.liteMode);

  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute("data-accent", settings.theme);
    root.setAttribute("data-surface", settings.surfacePreset || "default");
    root.setAttribute("data-radius", settings.uiRadius || "standard");
    root.setAttribute("data-font", settings.uiFont || "default");
    root.classList.toggle("light-theme", settings.lightMode);
    root.classList.toggle("lite-mode", settings.liteMode);
    root.classList.toggle("no-ticks", settings.showInstrumentTicks === false);
    root.classList.toggle("reduced-motion", Boolean(settings.reducedMotion));
    root.style.fontSize = `${settings.uiScale || 100}%`;
    applyCustomAccent(settings.customAccentHex);
  }, [
    settings.theme,
    settings.lightMode,
    settings.liteMode,
    settings.surfacePreset,
    settings.uiRadius,
    settings.uiFont,
    settings.uiScale,
    settings.showInstrumentTicks,
    settings.reducedMotion,
    settings.customAccentHex,
  ]);

  // Trim WebView2 & app working set whenever Lite Mode transitions OFF -> ON
  useEffect(() => {
    if (settings.liteMode && !prevLiteModeRef.current) {
      api.trimAppMemory().catch(() => {});
    }
    prevLiteModeRef.current = settings.liteMode;
  }, [settings.liteMode]);

  // Sync live System Tray icon mode with Rust backend
  useEffect(() => {
    api.setTrayIconMode(settings.trayIconMode).catch(() => {});
  }, [settings.trayIconMode]);

  // Sync Close button behavior (Minimize to Tray vs Quit) with Rust backend
  useEffect(() => {
    api.setCloseToTray(settings.closeToTray).catch(() => {});
  }, [settings.closeToTray]);

  // Sync Mini HUD Widget Studio config with Rust backend & widget webview
  useEffect(() => {
    api
      .configureWidget({
        style: settings.widgetStyle,
        opacity: settings.widgetOpacity,
        alwaysOnTop: settings.widgetLayer === "top",
        clickThrough: settings.widgetClickThrough,
        tempUnit: settings.tempUnit,
        theme: settings.theme,
        lightMode: settings.lightMode,
        language: settings.language,
        metrics: settings.widgetMetrics,
        privacyMask: settings.defaultPrivacyMask,
        layer: settings.widgetLayer,
        lockPosition: settings.widgetLockPosition,
        scale: settings.widgetScale,
        showHeader: settings.widgetShowHeader,
        customAccentHex: settings.customAccentHex,
        surfacePreset: settings.surfacePreset,
        uiRadius: settings.uiRadius,
      })
      .catch(() => {});
  }, [
    settings.widgetStyle,
    settings.widgetOpacity,
    settings.widgetAlwaysOnTop,
    settings.widgetClickThrough,
    settings.widgetLayer,
    settings.widgetLockPosition,
    settings.widgetScale,
    settings.widgetShowHeader,
    settings.tempUnit,
    settings.theme,
    settings.lightMode,
    settings.language,
    settings.widgetMetrics,
    settings.defaultPrivacyMask,
    settings.customAccentHex,
    settings.surfacePreset,
    settings.uiRadius,
  ]);

  // Auto-show Mini HUD widget on startup when enabled (configure first to avoid default-config race)
  useEffect(() => {
    const cur = settingsRef.current;
    if (cur.widgetAutoShow) {
      api
        .configureWidget({
          style: cur.widgetStyle,
          opacity: cur.widgetOpacity,
          alwaysOnTop: cur.widgetLayer === "top",
          clickThrough: cur.widgetClickThrough,
          tempUnit: cur.tempUnit,
          theme: cur.theme,
          lightMode: cur.lightMode,
          language: cur.language,
          metrics: cur.widgetMetrics,
          privacyMask: cur.defaultPrivacyMask,
          layer: cur.widgetLayer,
          lockPosition: cur.widgetLockPosition,
          scale: cur.widgetScale,
          showHeader: cur.widgetShowHeader,
          customAccentHex: cur.customAccentHex,
          surfacePreset: cur.surfacePreset,
          uiRadius: cur.uiRadius,
        })
        .catch(() => {})
        .finally(() => {
          api.setWidgetVisible(true).catch(() => {});
        });
    }
  }, []);

  // Sync active language with Rust backend (Tray menu, Audit/Cleaner descriptions, HTML reports, Mini HUD)
  useEffect(() => {
    document.documentElement.lang = settings.language;
    api.setAppLanguage(settings.language).catch(() => {});
  }, [settings.language]);

  // Sync customizable global shortcuts to Rust backend & Tray labels
  useEffect(() => {
    let cancelled = false;
    api
      .updateGlobalShortcuts(settings.shortcuts.global)
      .then((res) => {
        if (cancelled) return;
        const errMap: Partial<Record<keyof GlobalShortcutsConfig, string>> = {};
        for (const item of res.failed) {
          if (
            item.action === "toggleWindow" ||
            item.action === "toggleWidget" ||
            item.action === "trimRam" ||
            item.action === "quickDiagnose"
          ) {
            errMap[item.action] = item.reason;
          }
        }
        setGlobalShortcutErrors(errMap);
        const isEn = settingsRef.current.language === "en";
        if (shortcutsSyncedOnceRef.current) {
          if (res.failed.length > 0) {
            const list = res.failed.map((f) => f.shortcut).join(", ");
            pushToast(
              "error",
              isEn
                ? `Conflict: ${list} could not be registered (already used by another app). Other shortcuts remain active.`
                : `Bentrok: ${list} gagal didaftarkan (dipakai aplikasi lain). Pintasan lain tetap aktif.`
            );
          } else {
            pushToast(
              "success",
              isEn
                ? "Global shortcuts updated & active."
                : "Pintasan global berhasil didaftarkan & aktif."
            );
          }
        }
        shortcutsSyncedOnceRef.current = true;
      })
      .catch((e) => {
        if (cancelled) return;
        const isEn = settingsRef.current.language === "en";
        pushToast(
          "error",
          isEn ? `Shortcut error: ${String(e)}` : `Gagal mendaftarkan pintasan: ${String(e)}`
        );
        shortcutsSyncedOnceRef.current = true;
      });
    return () => {
      cancelled = true;
    };
  }, [
    settings.shortcuts.global.toggleWindow,
    settings.shortcuts.global.toggleWidget,
    settings.shortcuts.global.trimRam,
    settings.shortcuts.global.quickDiagnose,
  ]);

  // Keep Focus Mode checkmark synced with System Tray
  useEffect(() => {
    focusModeRef.current = focusMode;
    api.syncTrayFocusState(focusMode).catch(() => {});
  }, [focusMode]);

  // Stay in sync when user interacts with System Tray menu items
  useEffect(() => {
    let disposed = false;
    const unlisteners: (() => void)[] = [];
    const bind = <T,>(event: string, handler: (payload: T) => void) => {
      listen<T>(event, (ev) => {
        if (!disposed) handler(ev.payload);
      })
        .then((fn) => {
          if (disposed) fn();
          else unlisteners.push(fn);
        })
        .catch(() => {});
    };

    bind<boolean>("mydevice://tray-temp-changed", (enabled) => {
      updateSettings((prev) => ({
        ...prev,
        trayTempIcon: Boolean(enabled),
        trayIconMode: enabled ? (prev.trayIconMode === "logo" ? "temp" : prev.trayIconMode) : "logo",
      }));
    });
    bind<string>("mydevice://tray-icon-mode-changed", (mode) => {
      if (mode === "temp" || mode === "cpu" || mode === "logo") {
        updateSettings((prev) => ({
          ...prev,
          trayIconMode: mode,
          trayTempIcon: mode !== "logo",
        }));
      }
    });
    bind<boolean>("mydevice://widget-clickthrough-changed", (locked) => {
      const b = Boolean(locked);
      updateSettings((prev) =>
        prev.widgetClickThrough === b ? prev : { ...prev, widgetClickThrough: b }
      );
    });
    bind<string>("mydevice://widget-layer-changed", (layer) => {
      if (layer === "desktop" || layer === "normal" || layer === "top") {
        updateSettings((prev) =>
          prev.widgetLayer === layer
            ? prev
            : { ...prev, widgetLayer: layer, widgetAlwaysOnTop: layer === "top" }
        );
      }
    });
    bind<boolean>("mydevice://tray-focus-toggle", () => {
      focusToggleRef.current();
    });
    bind<string>("mydevice://navigate", (tab) => {
      if (
        tab === "dashboard" ||
        tab === "processes" ||
        tab === "health" ||
        tab === "storage" ||
        tab === "security" ||
        tab === "tools" ||
        tab === "help" ||
        tab === "settings"
      ) {
        handleNavigate(tab);
      }
    });
    bind<number>("mydevice://tray-shield-scan", (count) => {
      const isEn = settingsRef.current.language === "en";
      pushToast(
        count > 0 ? "error" : "success",
        count > 0
          ? isEn
            ? `Active Shield found ${count} alert(s). Opening Security.`
            : `Active Shield menemukan ${count} temuan. Membuka Security.`
          : isEn
          ? "Active Shield scan clean."
          : "Pindai Active Shield aman."
      );
      if (count > 0) handleNavigate("security", "watchdog");
    });

    return () => {
      disposed = true;
      for (const fn of unlisteners) fn();
    };
  }, [updateSettings, handleNavigate]);

  // Centralized customizable In-App Shortcuts listener
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (window.__MYDEVICE_RECORDING_SHORTCUT__) return;
      const combo = formatShortcutFromEvent(e);
      if (!combo || combo === "META_BLOCKED") return;
      const target = e.target as HTMLElement | null;
      const isTyping =
        target != null &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);

      const sc = settings.shortcuts.inApp;
      const matches = (configured: string) =>
        configured.trim().length > 0 && configured.toLowerCase() === combo.toLowerCase();

      if (matches(sc.commandPalette)) {
        e.preventDefault();
        setShowPalette((prev) => !prev);
        return;
      }
      if (isTyping) return;

      if (matches(sc.navOverview)) {
        e.preventDefault();
        handleNavigate("dashboard");
      } else if (matches(sc.navProcesses)) {
        e.preventDefault();
        handleNavigate("processes");
      } else if (matches(sc.navHealth)) {
        e.preventDefault();
        handleNavigate("health");
      } else if (matches(sc.navStorage)) {
        e.preventDefault();
        handleNavigate("storage");
      } else if (matches(sc.navSecurity)) {
        e.preventDefault();
        handleNavigate("security");
      } else if (matches(sc.navTools)) {
        e.preventDefault();
        handleNavigate("tools");
      } else if (matches(sc.navSettings)) {
        e.preventDefault();
        handleNavigate("settings");
      } else if (matches(sc.toggleFocus)) {
        e.preventDefault();
        focusToggleRef.current();
      } else if (matches(sc.toggleScreenshotMask)) {
        e.preventDefault();
        updateSettings((prev) => {
          const next = !prev.defaultPrivacyMask;
          const isEn = prev.language === "en";
          pushToast(
            "info",
            next
              ? isEn
                ? "Screenshot Mode ON (sensitive data masked)."
                : "Mode Screenshot AKTIF (data sensitif disensor)."
              : isEn
              ? "Screenshot Mode OFF."
              : "Mode Screenshot NONAKTIF."
          );
          return { ...prev, defaultPrivacyMask: next };
        });
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [settings.shortcuts.inApp, handleNavigate, updateSettings]);

  const pushToast = useCallback((type: "success" | "error" | "info", text: string) => {
    const id = toastIdRef.current++;
    setToasts((prev) => [...prev.slice(-3), { id, type, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const dismissPostUpdateBanner = useCallback(() => {
    setShowPostUpdateBanner(false);
    try {
      localStorage.removeItem("mydevice_post_update_v1");
      localStorage.setItem("mydevice_last_seen_version", appVersion);
    } catch {
      // ignore
    }
  }, [appVersion]);

  const handleTriggerUpdate = useCallback(async () => {
    const upd = pendingUpdateRef.current;
    if (!upd || updateStage === "downloading" || updateStage === "installing") return;
    const isEn = settingsRef.current.language === "en";
    setUpdateStage("downloading");
    setUpdateProgressPct(0);
    let totalBytes = 0;
    let downloadedBytes = 0;
    const persistPostUpdate = () => {
      try {
        localStorage.setItem(
          "mydevice_post_update_v1",
          JSON.stringify({
            version: upd.version,
            notes: upd.body || "",
            updatedAt: Date.now(),
          })
        );
      } catch {
        // ignore
      }
    };
    try {
      await upd.downloadAndInstall((event) => {
        if (event.event === "Started") {
          totalBytes = event.data.contentLength ?? 0;
          downloadedBytes = 0;
          setUpdateProgressPct(0);
        } else if (event.event === "Progress") {
          downloadedBytes += event.data.chunkLength;
          if (totalBytes > 0) {
            setUpdateProgressPct(Math.min(100, Math.round((downloadedBytes / totalBytes) * 100)));
          }
        } else if (event.event === "Finished") {
          // Persist here because Windows NSIS passive mode may terminate the process before relaunch()
          persistPostUpdate();
          setUpdateProgressPct(100);
          setUpdateStage("installing");
        }
      });
      persistPostUpdate();
      setUpdateStage("installing");
      await relaunch();
    } catch (e) {
      try {
        localStorage.removeItem("mydevice_post_update_v1");
      } catch {
        // ignore
      }
      setUpdateStage("available");
      pushToast(
        "error",
        isEn ? `Auto-update failed: ${String(e)}` : `Gagal mengunduh/memasang update: ${String(e)}`
      );
    }
  }, [updateStage, pushToast]);

  // Post-Update "What's New" detection + occasional Saweria support prompt
  useEffect(() => {
    let active = true;
    let saweriaTimer: number | null = null;

    getVersion()
      .then((ver) => {
        if (!active || !ver) return;
        setAppVersion(ver);
        try {
          const postRaw = localStorage.getItem("mydevice_post_update_v1");
          const lastSeen = localStorage.getItem("mydevice_last_seen_version");
          if (postRaw) {
            const parsed = JSON.parse(postRaw) as { version?: string; notes?: string };
            if (parsed.version === ver) {
              setPostUpdateNotes(parsed.notes || "");
              setShowPostUpdateBanner(true);
              return;
            }
          }
          if (lastSeen && lastSeen !== ver) {
            setShowPostUpdateBanner(true);
          } else if (!lastSeen) {
            localStorage.setItem("mydevice_last_seen_version", ver);
          }
        } catch {
          // ignore
        }
      })
      .catch(() => {});

    // Track opens & show respectful Saweria popup at most once every 30 days after 5+ opens
    try {
      const key = "mydevice_saweria_prompt_v1";
      const raw = localStorage.getItem(key);
      const data = raw
        ? (JSON.parse(raw) as { openCount?: number; lastShownAt?: number; dismissedForever?: boolean })
        : {};
      const nextCount = (data.openCount ?? 0) + 1;
      localStorage.setItem(
        key,
        JSON.stringify({
          openCount: nextCount,
          lastShownAt: data.lastShownAt ?? 0,
          dismissedForever: Boolean(data.dismissedForever),
        })
      );
      const thirtyDays = 30 * 24 * 60 * 60 * 1000;
      const eligible =
        !data.dismissedForever &&
        nextCount >= 5 &&
        (!data.lastShownAt || Date.now() - data.lastShownAt >= thirtyDays);
      if (eligible) {
        saweriaTimer = window.setTimeout(() => {
          if (!active) return;
          if (activeBoostAppRef.current) return;
          setShowSaweriaPrompt(true);
          try {
            localStorage.setItem(
              key,
              JSON.stringify({
                openCount: nextCount,
                lastShownAt: Date.now(),
                dismissedForever: false,
              })
            );
          } catch {
            // ignore
          }
        }, 25000);
      }
    } catch {
      // ignore
    }

    return () => {
      active = false;
      if (saweriaTimer != null) window.clearTimeout(saweriaTimer);
    };
  }, []);

  const lastUpdateCheckAtRef = useRef(0);
  const updateCheckInFlightRef = useRef(false);

  const checkForUpdates = useCallback(async (force = false) => {
    if (updateCheckInFlightRef.current) return;
    if (!force && pendingUpdateRef.current) return;
    updateCheckInFlightRef.current = true;
    lastUpdateCheckAtRef.current = Date.now();
    try {
      const upd = await check();
      if (upd) {
        const isNew = pendingUpdateRef.current?.version !== upd.version;
        pendingUpdateRef.current = upd;
        setUpdateAvailableVersion(upd.version);
        setUpdateStage((prev) => (prev === "idle" ? "available" : prev));
        if (isNew) {
          const isEn = settingsRef.current.language === "en";
          pushAlertHistory(
            "info",
            "system",
            isEn ? `Update Available: v${upd.version}` : `Pembaruan Tersedia: v${upd.version}`,
            isEn
              ? "Click 'Restart to Update' in the Titlebar to install and restart automatically."
              : "Klik 'Restart untuk Update' di Titlebar untuk memasang dan restart otomatis."
          );
        }
      }
    } catch {
      // Offline, dev build, or endpoint unavailable — fail silently
    } finally {
      updateCheckInFlightRef.current = false;
    }
  }, [pushAlertHistory]);

  // Smart Signed Tauri v2 Auto-Updater check:
  //   1. 6s after startup
  //   2. Every 1 hour in background (stops once an update is already found)
  //   3. On window focus / visibility restore with a 30-minute cooldown
  useEffect(() => {
    const CHECK_INTERVAL_MS = 60 * 60 * 1000;
    const FOCUS_COOLDOWN_MS = 30 * 60 * 1000;
    const startTimer = window.setTimeout(() => {
      checkForUpdates(false).catch(() => {});
    }, 6000);
    const intervalTimer = window.setInterval(() => {
      if (!pendingUpdateRef.current) {
        checkForUpdates(false).catch(() => {});
      }
    }, CHECK_INTERVAL_MS);
    const maybeCheckOnResume = () => {
      if (document.hidden || pendingUpdateRef.current) return;
      if (Date.now() - lastUpdateCheckAtRef.current >= FOCUS_COOLDOWN_MS) {
        checkForUpdates(false).catch(() => {});
      }
    };
    window.addEventListener("focus", maybeCheckOnResume);
    document.addEventListener("visibilitychange", maybeCheckOnResume);
    return () => {
      window.clearTimeout(startTimer);
      window.clearInterval(intervalTimer);
      window.removeEventListener("focus", maybeCheckOnResume);
      document.removeEventListener("visibilitychange", maybeCheckOnResume);
    };
  }, [checkForUpdates]);

  useEffect(() => {
    if (!windowVisible || pendingUpdateRef.current) return;
    if (Date.now() - lastUpdateCheckAtRef.current >= 30 * 60 * 1000) {
      checkForUpdates(false).catch(() => {});
    }
  }, [windowVisible, checkForUpdates]);

  const fireSmartAlert = useCallback(
    (key: string, title: string, body: string) => {
      if (focusMode || (activeBoostAppRef.current && boosterConfigRef.current.muteAlerts)) return;
      const now = Date.now();
      const last = alertCooldownRef.current[key] || 0;
      if (now - last < 5 * 60 * 1000) return;
      alertCooldownRef.current[key] = now;
      pushToast("error", `${title}: ${body}`);
      pushAlertHistory("warning", "system", title, body);
      api.sendNotification(title, body).catch(() => {});
    },
    [pushToast, pushAlertHistory, focusMode]
  );

  // Track window visibility & Tray quick-diagnose trigger
  useEffect(() => {
    let disposed = false;
    let unlistenVis: (() => void) | null = null;
    let unlistenDiag: (() => void) | null = null;

    const win = getCurrentWebviewWindow();
    Promise.all([win.isVisible(), win.isMinimized()])
      .then(([vis, min]) => {
        if (!disposed) setWindowVisible(vis && !min && !document.hidden);
      })
      .catch(() => {});

    const onDocVis = () => setWindowVisible(!document.hidden);
    document.addEventListener("visibilitychange", onDocVis);

    listen<boolean>("mydevice://visibility", (event) => {
      if (!disposed) setWindowVisible(Boolean(event.payload));
    })
      .then((fn) => {
        if (disposed) fn();
        else unlistenVis = fn;
      })
      .catch(() => {});

    listen<boolean>("mydevice://open-diagnose", () => {
      if (!disposed) setShowDiagnose(true);
    })
      .then((fn) => {
        if (disposed) fn();
        else unlistenDiag = fn;
      })
      .catch(() => {});

    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", onDocVis);
      if (unlistenVis) unlistenVis();
      if (unlistenDiag) unlistenDiag();
    };
  }, []);

  // Main System Telemetry Polling (auto-throttles in System Tray / minimized state)
  useEffect(() => {
    // When hidden in tray & both Smart Alerts and Auto-Clean are disabled, pause polling completely (0% background wakeups)
    if (!windowVisible && !settings.alertsEnabled && !settings.autoCleanEnabled) {
      return;
    }

    let active = true;
    let inFlight = false;
    const effectiveIntervalMs = windowVisible
      ? settings.liteMode
        ? Math.max(settings.pollIntervalMs, 3500)
        : settings.pollIntervalMs
      : settings.alertsEnabled
      ? Math.max(settings.pollIntervalMs, settings.liteMode ? 15000 : 10000)
      : 60000;

    const poll = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const snap = await api.getSystemSnapshot();
        if (!active) return;
        setSnapshot(snap);
        setCpuHistory((prev) => [...prev.slice(-(HISTORY_LIMIT - 1)), snap.cpuUsage]);
        setRamHistory((prev) => [...prev.slice(-(HISTORY_LIMIT - 1)), snap.memoryPercent]);
        setGpuHistory((prev) => [
          ...prev.slice(-(HISTORY_LIMIT - 1)),
          snap.gpu?.utilizationPercent ?? 0,
        ]);
        setNetDownHistory((prev) => [
          ...prev.slice(-(HISTORY_LIMIT - 1)),
          snap.netRxBytesPerSec,
        ]);
        setNetUpHistory((prev) => [...prev.slice(-(HISTORY_LIMIT - 1)), snap.netTxBytesPerSec]);

        const cur = settingsRef.current;
        const isEn = cur.language === "en";
        if (cur.alertsEnabled) {
          // Require sustained high usage (2+ ticks RAM, 3+ ticks CPU) so momentary spikes never spam false 100% alerts
          if (snap.memoryPercent >= cur.ramAlertThreshold) {
            ramHighStreakRef.current += 1;
            if (ramHighStreakRef.current >= 2) {
              fireSmartAlert(
                "ram",
                isEn ? "High RAM Warning" : "Peringatan RAM Tinggi",
                isEn
                  ? `RAM usage stayed at ${snap.memoryPercent.toFixed(0)}%.`
                  : `Penggunaan RAM bertahan di ${snap.memoryPercent.toFixed(0)}%.`
              );
            }
          } else {
            ramHighStreakRef.current = 0;
          }
          if (snap.cpuUsage >= cur.cpuAlertThreshold) {
            cpuHighStreakRef.current += 1;
            if (cpuHighStreakRef.current >= 3) {
              fireSmartAlert(
                "cpu",
                isEn ? "Sustained High CPU Warning" : "Peringatan CPU Tinggi Berkelanjutan",
                isEn
                  ? `CPU load stayed at ${snap.cpuUsage.toFixed(0)}%.`
                  : `Beban CPU terus tinggi di ${snap.cpuUsage.toFixed(0)}%.`
              );
            }
          } else {
            cpuHighStreakRef.current = 0;
          }
          const cDrive = snap.disks.find((d) =>
            d.mountPoint.toUpperCase().startsWith("C:")
          );
          if (cDrive) {
            const freeGb = cDrive.availableSpace / 1073741824;
            if (freeGb < cur.diskLowGbThreshold) {
              fireSmartAlert(
                "disk_c",
                isEn ? "Drive C: Running Low" : "Storage Drive C: Hampir Penuh",
                isEn
                  ? `Only ${freeGb.toFixed(1)} GB free remaining on Drive C:.`
                  : `Sisa ruang C: tinggal ${freeGb.toFixed(1)} GB.`
              );
            }
          }
          const primaryTemp = snap.temperatures?.[0]?.celsius ?? null;
          if (primaryTemp != null && primaryTemp >= cur.tempAlertThreshold) {
            tempHighStreakRef.current += 1;
            if (tempHighStreakRef.current >= 3) {
              fireSmartAlert(
                "temp",
                isEn ? "High Temperature Warning" : "Peringatan Suhu Tinggi",
                isEn
                  ? `Primary temperature stayed at ${formatTemp(primaryTemp, cur.tempUnit)}.`
                  : `Suhu utama bertahan di ${formatTemp(primaryTemp, cur.tempUnit)}.`
              );
            }
          } else {
            tempHighStreakRef.current = 0;
          }
          if (
            snap.battery &&
            !snap.battery.isCharging &&
            snap.battery.percent <= cur.batteryLowAlertThreshold
          ) {
            fireSmartAlert(
              "battery",
              isEn ? "Low Battery Warning" : "Peringatan Baterai Lemah",
              isEn
                ? `Battery at ${snap.battery.percent}%. Plug in your charger soon.`
                : `Sisa baterai ${snap.battery.percent}%. Segera sambungkan charger.`
            );
          }
        }
        // Auto Eco Mode when discharging below 20%
        if (cur.autoEcoOnLowBattery && snap.battery) {
          if (snap.battery.isCharging || snap.battery.percent > 20) {
            autoEcoTriggeredRef.current = false;
          } else if (!autoEcoTriggeredRef.current && snap.battery.percent <= 20) {
            autoEcoTriggeredRef.current = true;
            api.setPowerPlan("a1841308-3541-4fab-bc81-f71556f20b4a").catch(() => {});
            pushToast(
              "info",
              isEn
                ? "Auto Eco Mode enabled (Power Saver) — battery ≤ 20%."
                : "Auto Eco Mode aktif (Power Saver) — baterai ≤ 20%."
            );
          }
        }
      } catch {
        // ignore transient polling errors
      } finally {
        inFlight = false;
      }
    };

    if (windowVisible) {
      poll();
    }
    const interval = setInterval(poll, effectiveIntervalMs);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [
    settings.pollIntervalMs,
    settings.liteMode,
    settings.alertsEnabled,
    settings.autoCleanEnabled,
    fireSmartAlert,
    windowVisible,
  ]);

  const runShieldScanNow = useCallback(
    async (manual = true) => {
      const cfg = shieldConfigRef.current;
      const isEn = settingsRef.current.language === "en";
      const nowTime = new Date().toLocaleTimeString(isEn ? "en-US" : "id-ID", { hour12: false });
      if (manual) setShieldScanning(true);
      try {
        const res = await api.runActiveShieldScan(cfg, manual);
        setShieldMeta({
          gatewayIp: res.gatewayIp,
          gatewayMac: res.gatewayMac,
          hostsHash: res.hostsHash,
          scannedProcesses: res.scannedProcesses,
          scannedConnections: res.scannedConnections,
          scanDurationMs: res.scanDurationMs,
          lastScanTime: nowTime,
        });
        if (res.alerts.length > 0) {
          const mapped: WatchdogEvent[] = res.alerts.map((a) => ({
            id: watchdogIdRef.current++,
            time: nowTime,
            severity: a.severity,
            title: a.title,
            detail: a.detail,
            sensor: (a.sensor as WatchdogEvent["sensor"]) ?? "system",
            pid: a.pid ?? undefined,
            processName: a.processName ?? undefined,
            exePath: a.exePath ?? undefined,
            remoteAddr: a.remoteAddr ?? undefined,
            fingerprint: a.fingerprint,
            scriptTrustContext: a.scriptTrustContext ?? undefined,
          }));
          setWatchdogEvents((prev) => {
            const existingFps = new Set(prev.map((p) => p.fingerprint).filter(Boolean));
            const fresh = mapped.filter((m) => !m.fingerprint || !existingFps.has(m.fingerprint));
            return fresh.length > 0 ? [...fresh, ...prev].slice(0, 40) : prev;
          });
          for (const a of res.alerts) {
            // Quiet activity-log entries (e.g. matched trusted PowerShell scripts) stay in log only
            if (a.severity === "info") continue;
            if (!manual || a.severity === "high") {
              pushAlertHistory(a.severity, "shield", a.title, a.detail);
              pushToast(a.severity === "high" ? "error" : "info", `${a.title}`);
              if (a.severity === "high") {
                api.sendNotification(a.title, a.detail).catch(() => {});
              }
            }
          }
        }
        if (manual) {
          pushToast(
            res.alerts.some((a) => a.severity === "high") ? "error" : "success",
            res.alerts.length > 0
              ? isEn
                ? `Active Shield scan complete (${res.scanDurationMs} ms): ${res.alerts.length} finding(s).`
                : `Pindai Active Shield selesai (${res.scanDurationMs} ms): ${res.alerts.length} temuan.`
              : isEn
              ? `Active Shield scan clean (${res.scanDurationMs} ms, ${res.scannedProcesses} procs).`
              : `Pindai Active Shield aman (${res.scanDurationMs} ms, ${res.scannedProcesses} proses).`
          );
        }
      } catch (e) {
        if (manual) pushToast("error", String(e));
      } finally {
        if (manual) setShieldScanning(false);
      }
    },
    [pushAlertHistory, pushToast]
  );

  // Live Active Shield & Privacy Watchdog (20s interval)
  useEffect(() => {
    if (!settings.watchdogEnabled) {
      knownActivePrivacyRef.current = null;
      knownStartupsRef.current = null;
      return;
    }
    let active = true;
    let inFlight = false;

    const tickWatchdog = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const cfg = shieldConfigRef.current;
        const [priv, startups] = await Promise.all([
          cfg.privacyGuard !== false ? api.getPrivacyAccess().catch(() => null) : Promise.resolve(null),
          cfg.hostsPersistenceGuard ? api.getStartupItems().catch(() => null) : Promise.resolve(null),
          runShieldScanNow(false),
        ]);
        if (!active) return;

        const isEn = settingsRef.current.language === "en";
        const nowTime = new Date().toLocaleTimeString(isEn ? "en-US" : "id-ID", { hour12: false });

        // Only update privacy baseline & diff when the IPC call actually succeeded
        if (priv !== null) {
          const activePrivKeys = new Set(
            priv.filter((p) => p.isActiveNow).map((p) => `${p.device}:${p.appName}`)
          );
          if (knownActivePrivacyRef.current !== null) {
            for (const key of activePrivKeys) {
              if (!knownActivePrivacyRef.current.has(key)) {
                const sep = key.indexOf(":");
                const dev = sep >= 0 ? key.slice(0, sep) : key;
                const appName = sep >= 0 ? key.slice(sep + 1) : key;
                const title = isEn ? `Active Shield: ${dev} Activated` : `Active Shield: ${dev} Diaktifkan`;
                const detail = isEn
                  ? `Application ${appName} just started using ${dev}.`
                  : `Aplikasi ${appName} baru saja mulai menggunakan ${dev}.`;
                setWatchdogEvents((prev) => [
                  {
                    id: watchdogIdRef.current++,
                    time: nowTime,
                    severity: "warning",
                    sensor: "privacy",
                    title,
                    detail,
                  },
                  ...prev.slice(0, 39),
                ]);
                pushAlertHistory("warning", "shield", title, detail);
                pushToast("info", `${title} — ${appName}`);
                api.sendNotification(title, detail).catch(() => {});
              }
            }
          }
          knownActivePrivacyRef.current = activePrivKeys;
        }

        // Only update startup baseline & diff when the IPC call actually succeeded
        if (startups !== null) {
          const startupKeys = new Set(startups.map((s) => `${s.name}|${s.command}`));
          if (knownStartupsRef.current !== null) {
            for (const s of startups) {
              // Ignore MyDevice's own Auto-Start entry so toggling Auto-Start never false-alerts
              if (s.name.trim().toLowerCase() === "mydevice") continue;
              const k = `${s.name}|${s.command}`;
              if (!knownStartupsRef.current.has(k)) {
                const title = isEn
                  ? "Active Shield: New Startup Item"
                  : "Active Shield: Item Startup Baru";
                const detail = isEn
                  ? `${s.name} (${s.scope}) was added to ${s.location}`
                  : `${s.name} (${s.scope}) ditambahkan ke ${s.location}`;
                setWatchdogEvents((prev) => [
                  {
                    id: watchdogIdRef.current++,
                    time: nowTime,
                    severity: "warning",
                    sensor: "startup",
                    title,
                    detail,
                  },
                  ...prev.slice(0, 39),
                ]);
                pushAlertHistory("warning", "shield", title, detail);
                pushToast("error", `${title}: ${s.name}`);
                api.sendNotification(title, detail).catch(() => {});
              }
            }
          }
          knownStartupsRef.current = startupKeys;
        }
      } catch {
        // ignore
      } finally {
        inFlight = false;
      }
    };

    tickWatchdog();
    const id = setInterval(tickWatchdog, 20000);
    return () => {
      active = false;
      clearInterval(id);
    };
  }, [settings.watchdogEnabled, pushToast, pushAlertHistory, runShieldScanNow]);

  // Auto-Booster / Smart App Rules (6s ultra-lightweight check; zero overhead when disabled)
  useEffect(() => {
    const enabledRules = boosterConfig.rules.filter((r) => r.enabled && r.exeName.trim().length > 0);
    const restoreBoost = async () => {
      if (!activeBoostAppRef.current) return;
      const prevApp = activeBoostAppRef.current;
      activeBoostAppRef.current = null;
      setActiveBoostApp(null);
      boostMissCountRef.current = 0;
      if (boostPrevPowerGuidRef.current) {
        await api.setPowerPlan(boostPrevPowerGuidRef.current).catch(() => {});
        boostPrevPowerGuidRef.current = null;
      }
      if (!boostPrevWidgetVisibleRef.current) {
        await api.setWidgetVisible(false).catch(() => {});
      }
      const isEn = settingsRef.current.language === "en";
      pushToast(
        "info",
        isEn
          ? `Auto-Booster ended (${prevApp} closed) — Power Plan & HUD restored.`
          : `Auto-Booster selesai (${prevApp} ditutup) — Power Plan & HUD dikembalikan.`
      );
    };

    if (!boosterConfig.enabled || enabledRules.length === 0) {
      if (activeBoostAppRef.current) {
        restoreBoost();
      }
      return;
    }

    let active = true;
    let busy = false;
    const exeList = enabledRules.map((r) => r.exeName.trim());

    const tickBooster = async () => {
      if (busy || !active) return;
      busy = true;
      try {
        const matchedExe = await api.findRunningMatchingApp(exeList);
        if (!active) return;

        if (matchedExe) {
          boostMissCountRef.current = 0;
          if (!activeBoostAppRef.current) {
            const matchedRule = enabledRules.find(
              (r) => r.exeName.trim().toLowerCase() === matchedExe.toLowerCase()
            );
            const displayLabel = matchedRule?.label || matchedExe;
            activeBoostAppRef.current = displayLabel;
            setActiveBoostApp(displayLabel);

            const cfg = boosterConfigRef.current;
            const [plans, wasWidgetOpen] = await Promise.all([
              cfg.autoHighPerformance ? api.getPowerPlans().catch(() => []) : Promise.resolve([]),
              cfg.autoShowHud ? api.isWidgetVisible().catch(() => false) : Promise.resolve(true),
            ]);
            if (!active) return;
            boostPrevWidgetVisibleRef.current = wasWidgetOpen;

            if (cfg.autoHighPerformance && plans.length > 0) {
              const curr = plans.find((p) => p.isActive);
              if (curr) boostPrevPowerGuidRef.current = curr.guid;
              const high =
                plans.find((p) => p.guid.toLowerCase() === "ded574b5-45a0-4f42-8737-46345c09c238") ||
                plans.find((p) => p.guid.toLowerCase() === "8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c") ||
                plans.find((p) => p.guid.toLowerCase() === "e9a42b02-d5df-448d-aa00-03f14749eb61") ||
                plans.find((p) => p.name.toLowerCase().includes("high"));
              if (high && !high.isActive) {
                await api.setPowerPlan(high.guid).catch(() => {});
                if (!active) return;
              }
            }
            if (cfg.autoTrimRam) {
              await api.trimRam().catch(() => {});
              if (!active) return;
            }
            if (cfg.autoShowHud) {
              await api.setWidgetVisible(true).catch(() => {});
              if (!active) return;
            }

            const isEn = settingsRef.current.language === "en";
            const msg = isEn
              ? `Auto-Booster activated for ${displayLabel}!`
              : `Auto-Booster aktif otomatis untuk ${displayLabel}!`;
            pushToast("success", msg);
            api.sendNotification("MyDevice Auto-Booster", msg).catch(() => {});
          }
        } else if (activeBoostAppRef.current) {
          // 2 consecutive misses (~12s grace period) avoids flickering during game launcher handoff
          boostMissCountRef.current += 1;
          if (boostMissCountRef.current >= 2) {
            await restoreBoost();
          }
        }
      } catch {
        // ignore transient IPC errors
      } finally {
        busy = false;
      }
    };

    tickBooster();
    const timer = setInterval(tickBooster, 6000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [boosterConfig.enabled, boosterConfig.rules, pushToast]);

  const handleRestartAdmin = async () => {
    try {
      const res = await api.runQuickAction("restart_as_admin");
      pushToast(res.ok ? "info" : "error", res.message);
    } catch (e) {
      pushToast("error", String(e));
    }
  };

  const handleHideToTray = async () => {
    try {
      await api.hideToTray();
    } catch (e) {
      pushToast("error", String(e));
    }
  };

  const handleToggleLiteMode = useCallback(() => {
    const next = !settingsRef.current.liteMode;
    const isEn = settingsRef.current.language === "en";
    updateSettings((prev) => ({ ...prev, liteMode: next }));
    pushToast(
      "info",
      next
        ? isEn
          ? "Low-RAM Lite Mode enabled — polling ≥ 3.5s, visuals simplified & WebView2 memory trimmed."
          : "Mode Hemat RAM (Lite) aktif — polling ≥ 3.5 dtk, efek visual diringankan & memori WebView2 dipangkas."
        : isEn
        ? "Low-RAM Lite Mode disabled — full visual mode restored."
        : "Mode Hemat RAM (Lite) dimatikan — mode tampilan penuh aktif."
    );
  }, [updateSettings, pushToast]);

  const handleToggleWidget = async () => {
    try {
      const open = await api.toggleWidget();
      const isEn = settingsRef.current.language === "en";
      pushToast(
        "info",
        open
          ? isEn
            ? "Mini HUD Widget shown."
            : "Mini HUD Widget ditampilkan."
          : isEn
          ? "Mini HUD Widget hidden."
          : "Mini HUD Widget disembunyikan."
      );
    } catch (e) {
      pushToast("error", String(e));
    }
  };

  const handleToggleFocusMode = async () => {
    if (focusBusyRef.current) return;
    focusBusyRef.current = true;
    const isEn = settingsRef.current.language === "en";
    try {
      if (!focusMode) {
        const [plans, wasWidgetOpen] = await Promise.all([
          api.getPowerPlans().catch(() => []),
          api.isWidgetVisible().catch(() => false),
        ]);
        prevWidgetVisibleRef.current = wasWidgetOpen;
        const current = plans.find((p) => p.isActive);
        if (current) prevPowerGuidRef.current = current.guid;
        // Match official Best Performance / High Performance / Ultimate Performance GUIDs first
        const high =
          plans.find((p) => p.guid.toLowerCase() === "ded574b5-45a0-4f42-8737-46345c09c238") ||
          plans.find((p) => p.guid.toLowerCase() === "8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c") ||
          plans.find((p) => p.guid.toLowerCase() === "e9a42b02-d5df-448d-aa00-03f14749eb61") ||
          plans.find((p) => p.name.toLowerCase().includes("high"));
        let switchedHigh = false;
        if (high) {
          await api
            .setPowerPlan(high.guid)
            .then(() => {
              switchedHigh = true;
            })
            .catch(() => {});
        }
        await api.setWidgetVisible(true).catch(() => {});
        setFocusMode(true);
        pushToast(
          "success",
          switchedHigh
            ? isEn
              ? "Focus / Gaming Mode enabled: High Performance, Mini HUD open, non-critical alerts muted."
              : "Focus / Gaming Mode aktif: High Performance, Mini HUD terbuka, alert non-kritis diredam."
            : isEn
            ? "Focus / Gaming Mode enabled: Mini HUD open & non-critical alerts muted (High Performance plan not available on this device)."
            : "Focus / Gaming Mode aktif: Mini HUD terbuka & alert non-kritis diredam (Power Plan High Performance tidak tersedia di perangkat ini)."
        );
      } else {
        if (prevPowerGuidRef.current) {
          await api.setPowerPlan(prevPowerGuidRef.current).catch(() => {});
          prevPowerGuidRef.current = null;
        }
        if (!prevWidgetVisibleRef.current) {
          await api.setWidgetVisible(false).catch(() => {});
        }
        setFocusMode(false);
        pushToast(
          "info",
          isEn
            ? "Focus / Gaming Mode disabled; Power Plan & Mini HUD restored."
            : "Focus / Gaming Mode dimatikan, Power Plan & Mini HUD dikembalikan."
        );
      }
    } catch (e) {
      pushToast("error", String(e));
    } finally {
      focusBusyRef.current = false;
    }
  };

  focusToggleRef.current = handleToggleFocusMode;

  const handleQuickAction = async (action: string) => {
    try {
      const res = await api.runQuickAction(action);
      pushToast(res.ok ? "success" : "error", res.message);
    } catch (e) {
      pushToast("error", String(e));
    }
  };

  const handleTrimRam = async () => {
    try {
      const res = await api.trimRam();
      const freed = formatBytes(res.freedBytes);
      const msg =
        settingsRef.current.language === "en"
          ? `RAM Trim complete: ${freed} freed across ${res.trimmedProcesses} processes (${res.beforePercent.toFixed(1)}% → ${res.afterPercent.toFixed(1)}%)`
          : `RAM Trim selesai: ${freed} dibebaskan dari ${res.trimmedProcesses} proses (${res.beforePercent.toFixed(1)}% → ${res.afterPercent.toFixed(1)}%)`;
      pushToast("success", msg);
    } catch (e) {
      pushToast("error", String(e));
    }
  };

  const autoCleanInFlightRef = useRef(false);
  const handleRunAutoClean = useCallback(
    async (reason?: string) => {
      if (autoCleanInFlightRef.current) return;
      autoCleanInFlightRef.current = true;
      try {
        const res = await api.runCleaner(["user_temp", "browser_cache"]);
        updateSettings((prev) => ({
          ...prev,
          lastAutoCleanAt: Date.now(),
          lastAutoCleanFreed: res.freedBytes,
        }));
        const lang = settingsRef.current.language;
        const label =
          lang === "en"
            ? `Auto-Clean${reason ? ` (${reason})` : ""}: freed ${formatBytes(res.freedBytes)} (${res.deletedFiles} files)`
            : `Auto-Clean${reason ? ` (${reason})` : ""}: ${formatBytes(res.freedBytes)} dibebaskan (${res.deletedFiles} file)`;
        pushToast("success", label);
        if (reason) {
          api.sendNotification("MyDevice Auto-Clean", label).catch(() => {});
        }
      } catch (e) {
        if (!reason) pushToast("error", String(e));
      } finally {
        autoCleanInFlightRef.current = false;
      }
    },
    [updateSettings, pushToast]
  );

  // Scheduled Auto-Clean background trigger (re-evaluates over multi-day tray uptime, 24h cooldown)
  useEffect(() => {
    if (!settings.autoCleanEnabled || !snapshot || autoCleanInFlightRef.current) return;
    const now = Date.now();
    // On first enable (lastAutoCleanAt === null), set baseline timestamp rather than cleaning immediately
    if (settings.lastAutoCleanAt === null) {
      updateSettings((prev) =>
        prev.lastAutoCleanAt === null ? { ...prev, lastAutoCleanAt: now } : prev
      );
      return;
    }
    const hoursSinceLast = (now - settings.lastAutoCleanAt) / 3_600_000;
    if (hoursSinceLast < 24) return;

    const intervalDue = hoursSinceLast >= settings.autoCleanIntervalDays * 24;
    const cDrive = snapshot.disks.find((d) => d.mountPoint.toUpperCase().startsWith("C:"));
    const freeGb = cDrive ? cDrive.availableSpace / 1_073_741_824 : 999;
    const lowDiskDue = freeGb < settings.autoCleanLowDiskGb;

    if (intervalDue || lowDiskDue) {
      const reason = lowDiskDue
        ? `Drive C: < ${settings.autoCleanLowDiskGb} GB`
        : settings.language === "en"
        ? "scheduled"
        : "terjadwal";
      handleRunAutoClean(reason);
    }
  }, [
    settings.autoCleanEnabled,
    settings.lastAutoCleanAt,
    settings.autoCleanIntervalDays,
    settings.autoCleanLowDiskGb,
    settings.language,
    snapshot,
    handleRunAutoClean,
    updateSettings,
  ]);

  return (
    <div className="h-screen w-screen flex flex-col bg-[var(--ind-bg)] text-[var(--ind-ink)] overflow-hidden border border-[var(--ind-line-strong)]">
      <Titlebar
        language={settings.language}
        onToggleLanguage={() =>
          updateSettings((prev) => ({
            ...prev,
            language: prev.language === "id" ? "en" : "id",
          }))
        }
        focusMode={focusMode}
        onToggleFocusMode={handleToggleFocusMode}
        lightMode={settings.lightMode}
        onToggleLightMode={() =>
          updateSettings((prev) => ({
            ...prev,
            lightMode: !prev.lightMode,
          }))
        }
        liteMode={settings.liteMode}
        onToggleLiteMode={handleToggleLiteMode}
        watchdogEnabled={settings.watchdogEnabled}
        activeBoostApp={activeBoostApp}
        alertHistory={alertHistory}
        unreadAlertCount={alertHistory.filter((a) => !a.read).length}
        onMarkAlertsRead={() => setAlertHistory((prev) => prev.map((a) => ({ ...a, read: true })))}
        onClearAlerts={() => setAlertHistory([])}
        onOpenActiveShield={() => handleNavigate("security", "watchdog")}
        updateAvailableVersion={updateAvailableVersion}
        updateStage={updateStage}
        updateProgressPct={updateProgressPct}
        commandPaletteShortcut={settings.shortcuts.inApp.commandPalette}
        onTriggerUpdate={handleTriggerUpdate}
        onOpenCommandPalette={() => setShowPalette(true)}
      />

      {showPostUpdateBanner && (
        <div
          className="shrink-0 px-4 py-1.5 flex items-center justify-between gap-3 text-xs border-b"
          style={{
            backgroundColor: "var(--ind-mod)",
            borderColor: "var(--ind-line)",
          }}
        >
          <button
            type="button"
            onClick={() => setShowWhatsNewModal(true)}
            className="flex items-center gap-2 font-medium cursor-pointer truncate hover:opacity-85 transition"
            style={{ color: "var(--ind-ink)" }}
          >
            <span
              className="w-2 h-2 rounded-[1.5px] shrink-0"
              style={{ backgroundColor: "var(--accent-hex)" }}
            />
            <span className="truncate ind-mono text-[11px]">
              {settings.language === "en"
                ? `UPDATED TO v${appVersion} — Click to see what's new →`
                : `BERHASIL DIPERBARUI KE v${appVersion} — Klik untuk melihat catatan rilis →`}
            </span>
          </button>
          <button
            type="button"
            onClick={dismissPostUpdateBanner}
            aria-label="Dismiss"
            className="p-0.5 rounded hover:bg-[var(--ind-mod-2)] text-[var(--ind-muted)] hover:text-[var(--ind-ink)] cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <div className="flex-1 min-h-0 flex overflow-hidden">
        <Sidebar
          activeTab={activeTab}
          onSelect={(tab) => handleNavigate(tab)}
          language={settings.language}
          hostname={snapshot?.hostname}
          username={snapshot?.username}
          isAdmin={snapshot?.isAdmin}
          watchdogCount={watchdogEvents.length}
          appVersion={appVersion}
          toggleWindowShortcut={settings.shortcuts.global.toggleWindow}
          onRestartAdmin={handleRestartAdmin}
          onHideToTray={handleHideToTray}
          onToggleWidget={handleToggleWidget}
          onOpenSettings={() => handleNavigate("settings")}
          compact={settings.sidebarCompact}
        />

        <main className="flex-1 min-w-0 h-full overflow-y-auto bg-[var(--ind-bg)]">
          <div className="max-w-[1600px] mx-auto px-5 py-4 h-full">
            {activeTab === "dashboard" && (
              <DashboardPage
                snapshot={snapshot}
                accentTheme={settings.theme}
                language={settings.language}
                tempUnit={settings.tempUnit}
                focusMode={focusMode}
                cpuHistory={cpuHistory}
                ramHistory={ramHistory}
                gpuHistory={gpuHistory}
                netDownHistory={netDownHistory}
                netUpHistory={netUpHistory}
                onNavigate={handleNavigate}
                onToggleFocusMode={handleToggleFocusMode}
                onTrimRam={handleTrimRam}
                onOpenDiagnose={() => setShowDiagnose(true)}
                compactMode={settings.compactMode}
                onToggleCompactMode={() =>
                  updateSettings((prev) => ({ ...prev, compactMode: !prev.compactMode }))
                }
                onToast={pushToast}
              />
            )}
            <Suspense
              fallback={
                <div className="h-full flex items-center justify-center text-xs ind-mono text-[var(--ind-muted)]">
                  {settings.language === "en" ? "Loading module..." : "Memuat modul..."}
                </div>
              }
            >
              {activeTab === "processes" && (
                <ProcessesPage
                  isVisible={windowVisible}
                  language={settings.language}
                  onToast={pushToast}
                />
              )}
              {activeTab === "health" && (
                <HardwareHealthPage
                  initialTab={healthTab}
                  snapshot={snapshot}
                  isVisible={windowVisible}
                  language={settings.language}
                  tempUnit={settings.tempUnit}
                  defaultPrivacyMask={settings.defaultPrivacyMask}
                  onTrimRam={handleTrimRam}
                  onToast={pushToast}
                />
              )}
              {activeTab === "storage" && (
                <StoragePage
                  language={settings.language}
                  initialSubTab={storageSubTab}
                  onToast={pushToast}
                />
              )}
              {activeTab === "security" && (
                <SecurityPage
                  language={settings.language}
                  initialSubTab={securitySubTab}
                  watchdogEvents={watchdogEvents}
                  onClearWatchdog={() => setWatchdogEvents([])}
                  shieldEnabled={settings.watchdogEnabled}
                  onToggleShieldEnabled={() =>
                    updateSettings((prev) => ({ ...prev, watchdogEnabled: !prev.watchdogEnabled }))
                  }
                  shieldConfig={shieldConfig}
                  onUpdateShieldConfig={updateShieldConfig}
                  shieldMeta={shieldMeta}
                  shieldScanning={shieldScanning}
                  onManualShieldScan={() => runShieldScanNow(true)}
                  onWhitelistAlert={(fp, evId) => {
                    const keyLower = fp.trim().toLowerCase();
                    updateShieldConfig((prev) => ({
                      ...prev,
                      whitelist: prev.whitelist.some((w) => w.toLowerCase() === keyLower)
                        ? prev.whitelist
                        : [...prev.whitelist, fp],
                    }));
                    setWatchdogEvents((prev) =>
                      prev.filter((e) => {
                        if (e.id === evId) return false;
                        if (!keyLower) return true;
                        const matchesProc = e.processName?.toLowerCase() === keyLower;
                        const matchesPath = e.exePath?.toLowerCase() === keyLower;
                        const matchesFp = e.fingerprint?.toLowerCase() === keyLower;
                        return !(matchesProc || matchesPath || matchesFp);
                      })
                    );
                    if (keyLower) {
                      setAlertHistory((prev) =>
                        prev.map((item) => {
                          if (!item.read && item.source === "shield") {
                            const hit =
                              item.title.toLowerCase().includes(keyLower) ||
                              item.detail.toLowerCase().includes(keyLower);
                            if (hit) return { ...item, read: true };
                          }
                          return item;
                        })
                      );
                    }
                  }}
                  onTrustScriptRule={(rule, evId) => {
                    const matchedEv = watchdogEvents.find((e) => e.id === evId);
                    const ruleKey = `${rule.scriptSha256}|${rule.exePath}|${rule.parentExePath}|${rule.launchOptions}`.toLowerCase();
                    updateShieldConfig((prev) => {
                      const existing = prev.trustedScripts ?? [];
                      const dup = existing.some(
                        (r) =>
                          `${r.scriptSha256}|${r.exePath}|${r.parentExePath}|${r.launchOptions}`.toLowerCase() ===
                          ruleKey
                      );
                      return {
                        ...prev,
                        trustedScripts: dup ? existing : [...existing, rule],
                      };
                    });
                    const shaLower = rule.scriptSha256.toLowerCase();
                    setWatchdogEvents((prev) =>
                      prev.filter((e) => {
                        if (e.id === evId) return false;
                        if (e.scriptTrustContext?.scriptSha256.toLowerCase() === shaLower) {
                          return false;
                        }
                        return true;
                      })
                    );
                    if (matchedEv) {
                      setAlertHistory((prev) =>
                        prev.map((item) => {
                          if (
                            !item.read &&
                            item.source === "shield" &&
                            item.title === matchedEv.title &&
                            item.detail === matchedEv.detail
                          ) {
                            return { ...item, read: true };
                          }
                          return item;
                        })
                      );
                    }
                  }}
                  onDismissWatchdogEvent={(evId) =>
                    setWatchdogEvents((prev) => prev.filter((e) => e.id !== evId))
                  }
                  onToast={pushToast}
                />
              )}
              {activeTab === "tools" && (
                <ToolsPage
                  initialTab={toolsSubTab}
                  language={settings.language}
                  boosterConfig={boosterConfig}
                  activeBoostApp={activeBoostApp}
                  onUpdateBooster={updateBoosterConfig}
                  onToast={pushToast}
                />
              )}
              {activeTab === "help" && (
                <HelpPage
                  language={settings.language}
                  appVersion={appVersion}
                  shortcuts={settings.shortcuts}
                  globalShortcutErrors={globalShortcutErrors}
                  osVersion={snapshot?.osVersion}
                  cpuBrand={snapshot?.cpuBrand}
                  isAdmin={snapshot?.isAdmin}
                  onNavigate={handleNavigate}
                  onOpenSettingsShortcuts={() => handleNavigate("settings", "shortcuts")}
                  onOpenWhatsNew={() => setShowWhatsNewModal(true)}
                  onToast={pushToast}
                  onCheckAutoUpdater={() => checkForUpdates(true)}
                />
              )}
              {activeTab === "settings" && (
                <SettingsPage
                  settings={settings}
                  snapshot={snapshot}
                  initialTab={settingsSubTab}
                  globalShortcutErrors={globalShortcutErrors}
                  onChange={updateSettings}
                  onResetDefaults={() => {
                    updateSettings(DEFAULT_SETTINGS);
                    pushToast(
                      "success",
                      settings.language === "en"
                        ? "Settings reset to defaults."
                        : "Pengaturan dikembalikan ke bawaan."
                    );
                  }}
                  onRunAutoCleanNow={() => handleRunAutoClean()}
                  onToggleWidget={handleToggleWidget}
                  onToast={pushToast}
                />
              )}
            </Suspense>
          </div>
        </main>
      </div>

      {settings.showStatusBar !== false && (
        <StatusBar
          language={settings.language}
          snapshot={snapshot}
          tempUnit={settings.tempUnit}
          watchdogEnabled={settings.watchdogEnabled}
          shieldScanning={shieldScanning}
          watchdogCount={watchdogEvents.length}
          liteMode={settings.liteMode}
          focusMode={focusMode}
          activeBoostApp={activeBoostApp}
          appVersion={appVersion}
          onOpenActiveShield={() => handleNavigate("security", "watchdog")}
          onToggleLiteMode={handleToggleLiteMode}
          onOpenHealth={() => handleNavigate("health", "thermal")}
          onOpenProcesses={() => handleNavigate("processes")}
        />
      )}

      {showPalette && (
        <Suspense fallback={null}>
          <CommandPalette
            language={settings.language}
            onClose={() => setShowPalette(false)}
            onNavigate={handleNavigate}
            onQuickAction={handleQuickAction}
            onTrimRam={handleTrimRam}
            onOpenDiagnose={() => setShowDiagnose(true)}
            onExportReport={() =>
              api
                .exportHealthReport()
                .then((p) =>
                  pushToast(
                    "success",
                    settings.language === "en"
                      ? `HTML report saved: ${p}`
                      : `Laporan HTML dibuat: ${p}`
                  )
                )
                .catch((e) => pushToast("error", String(e)))
            }
            onToggleFocus={handleToggleFocusMode}
            onToggleWidget={handleToggleWidget}
            onToggleLightMode={() =>
              updateSettings((prev) => ({ ...prev, lightMode: !prev.lightMode }))
            }
          />
        </Suspense>
      )}

      {showDiagnose && (
        <Suspense fallback={null}>
          <DiagnoseModal
            language={settings.language}
            onClose={() => setShowDiagnose(false)}
            onNavigate={handleNavigate}
            onTrimRam={handleTrimRam}
            onToast={pushToast}
          />
        </Suspense>
      )}

      <WhatsNewModal
        open={showWhatsNewModal}
        version={appVersion}
        customNotes={postUpdateNotes}
        language={settings.language}
        onClose={() => {
          setShowWhatsNewModal(false);
          dismissPostUpdateBanner();
        }}
      />

      <SaweriaPromptModal
        open={showSaweriaPrompt && !focusMode && !showWhatsNewModal && !showPalette && !showDiagnose}
        language={settings.language}
        onLater={() => setShowSaweriaPrompt(false)}
        onNever={() => {
          setShowSaweriaPrompt(false);
          try {
            const key = "mydevice_saweria_prompt_v1";
            const raw = localStorage.getItem(key);
            const data = raw ? JSON.parse(raw) : {};
            localStorage.setItem(
              key,
              JSON.stringify({
                ...data,
                dismissedForever: true,
                lastShownAt: Date.now(),
              })
            );
          } catch {
            // ignore
          }
        }}
      />

      <ToastContainer toasts={toasts} language={settings.language} onDismiss={dismissToast} />
    </div>
  );
}
