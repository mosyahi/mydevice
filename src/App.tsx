import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { api } from "./api";
import type {
  AppSettings,
  NavTab,
  SystemSnapshot,
  ToastMessage,
  WatchdogEvent,
} from "./types";
import { Titlebar } from "./components/Titlebar";
import { Sidebar } from "./components/Sidebar";
import { ToastContainer } from "./components/Toast";
import { DashboardPage } from "./pages/DashboardPage";
import { formatBytes } from "./utils/format";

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
const HelpPage = lazy(() =>
  import("./pages/HelpPage").then((m) => ({ default: m.HelpPage }))
);
const SettingsModal = lazy(() =>
  import("./components/SettingsModal").then((m) => ({ default: m.SettingsModal }))
);
const CommandPalette = lazy(() =>
  import("./components/CommandPalette").then((m) => ({ default: m.CommandPalette }))
);

const HISTORY_LIMIT = 45;
const SETTINGS_KEY = "mydevice_settings_v25";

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
  autoCleanEnabled: false,
  autoCleanIntervalDays: 7,
  autoCleanLowDiskGb: 20,
  lastAutoCleanAt: null,
  lastAutoCleanFreed: 0,
  trayTempIcon: true,
};

function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    // ignore
  }
  return DEFAULT_SETTINGS;
}

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>("dashboard");
  const [settings, setSettings] = useState<AppSettings>(loadSettings);
  const [showSettings, setShowSettings] = useState(false);
  const [showPalette, setShowPalette] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const [windowVisible, setWindowVisible] = useState(() => !document.hidden);
  const prevPowerGuidRef = useRef<string | null>(null);

  const [snapshot, setSnapshot] = useState<SystemSnapshot | null>(null);
  const [cpuHistory, setCpuHistory] = useState<number[]>([]);
  const [ramHistory, setRamHistory] = useState<number[]>([]);
  const [gpuHistory, setGpuHistory] = useState<number[]>([]);
  const [netDownHistory, setNetDownHistory] = useState<number[]>([]);
  const [netUpHistory, setNetUpHistory] = useState<number[]>([]);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [watchdogEvents, setWatchdogEvents] = useState<WatchdogEvent[]>([]);

  const toastIdRef = useRef(1);
  const watchdogIdRef = useRef(1);
  const alertCooldownRef = useRef<Record<string, number>>({});
  const knownStartupsRef = useRef<Set<string> | null>(null);
  const knownActivePrivacyRef = useRef<Set<string> | null>(null);

  const updateSettings = useCallback((next: AppSettings) => {
    setSettings(next);
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute("data-accent", settings.theme);
    document.documentElement.classList.toggle("light-theme", settings.lightMode);
  }, [settings.theme, settings.lightMode]);

  // Sync live taskbar temperature icon mode with Rust System Tray backend
  useEffect(() => {
    api.setTrayTempMode(settings.trayTempIcon).catch(() => {});
  }, [settings.trayTempIcon]);

  // Stay in sync when user toggles Core Temp mode from System Tray right-click menu
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    listen<boolean>("mydevice://tray-temp-changed", (event) => {
      const enabled = Boolean(event.payload);
      setSettings((prev) => {
        if (prev.trayTempIcon === enabled) return prev;
        const next = { ...prev, trayTempIcon: enabled };
        try {
          localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
    })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  // Ctrl+K Global In-App Command Palette Listener
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setShowPalette((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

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

  const fireSmartAlert = useCallback(
    (key: string, title: string, body: string) => {
      if (focusMode) return;
      const now = Date.now();
      const last = alertCooldownRef.current[key] || 0;
      if (now - last < 5 * 60 * 1000) return;
      alertCooldownRef.current[key] = now;
      pushToast("error", `${title}: ${body}`);
      api.sendNotification(title, body).catch(() => {});
    },
    [pushToast, focusMode]
  );

  // Track window visibility (taskbar minimize & System Tray hide) for automatic low-power throttling
  useEffect(() => {
    const onDocVis = () => setWindowVisible(!document.hidden);
    document.addEventListener("visibilitychange", onDocVis);

    let unlisten: (() => void) | null = null;
    listen<boolean>("mydevice://visibility", (event) => {
      setWindowVisible(Boolean(event.payload));
    })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});

    return () => {
      document.removeEventListener("visibilitychange", onDocVis);
      if (unlisten) unlisten();
    };
  }, []);

  // Main System Telemetry Polling (auto-throttles in System Tray / minimized state)
  useEffect(() => {
    // When hidden in tray & Smart Alerts disabled, pause polling completely (0% background wakeups)
    if (!windowVisible && !settings.alertsEnabled) {
      return;
    }

    let active = true;
    let inFlight = false;
    const effectiveIntervalMs = windowVisible
      ? settings.pollIntervalMs
      : Math.max(settings.pollIntervalMs, 10000);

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

        if (settings.alertsEnabled) {
          if (snap.memoryPercent >= settings.ramAlertThreshold) {
            fireSmartAlert(
              "ram",
              "Peringatan RAM Tinggi",
              `Penggunaan RAM mencapai ${snap.memoryPercent.toFixed(0)}%.`
            );
          }
          if (snap.cpuUsage >= settings.cpuAlertThreshold) {
            fireSmartAlert(
              "cpu",
              "Peringatan CPU Tinggi",
              `Beban CPU mencapai ${snap.cpuUsage.toFixed(0)}%.`
            );
          }
          const cDrive = snap.disks.find((d) =>
            d.mountPoint.toUpperCase().startsWith("C:")
          );
          if (cDrive) {
            const freeGb = cDrive.availableSpace / 1073741824;
            if (freeGb < settings.diskLowGbThreshold) {
              fireSmartAlert(
                "disk_c",
                "Storage Drive C: Hampir Penuh",
                `Sisa ruang C: tinggal ${freeGb.toFixed(1)} GB.`
              );
            }
          }
          if (snap.battery && !snap.battery.isCharging && snap.battery.percent <= 15) {
            fireSmartAlert(
              "battery",
              "Baterai Kritis",
              `Sisa baterai ${snap.battery.percent}%. Segera sambungkan charger.`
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
  }, [settings, fireSmartAlert, windowVisible]);

  // Live Security & Privacy Watchdog (20s interval)
  useEffect(() => {
    if (!settings.watchdogEnabled) return;
    let active = true;

    const tickWatchdog = async () => {
      try {
        const [priv, startups] = await Promise.all([
          api.getPrivacyAccess().catch(() => []),
          api.getStartupItems().catch(() => []),
        ]);
        if (!active) return;

        const nowTime = new Date().toLocaleTimeString("id-ID", { hour12: false });

        // Detect newly activated Camera / Microphone
        const activePrivKeys = new Set(
          priv.filter((p) => p.isActiveNow).map((p) => `${p.device}:${p.appName}`)
        );
        if (knownActivePrivacyRef.current !== null) {
          for (const key of activePrivKeys) {
            if (!knownActivePrivacyRef.current.has(key)) {
              const [dev, appName] = key.split(":");
              const title = `Watchdog: ${dev} Diaktifkan`;
              const detail = `Aplikasi ${appName} baru saja mulai menggunakan ${dev}.`;
              setWatchdogEvents((prev) => [
                { id: watchdogIdRef.current++, time: nowTime, severity: "warning", title, detail },
                ...prev.slice(0, 29),
              ]);
              pushToast("info", `${title} — ${appName}`);
              api.sendNotification(title, detail).catch(() => {});
            }
          }
        }
        knownActivePrivacyRef.current = activePrivKeys;

        // Detect newly added Startup Registry / Folder entries
        const startupKeys = new Set(startups.map((s) => `${s.name}|${s.command}`));
        if (knownStartupsRef.current !== null) {
          for (const s of startups) {
            const k = `${s.name}|${s.command}`;
            if (!knownStartupsRef.current.has(k)) {
              const title = "Watchdog: Item Startup Baru Terdeteksi";
              const detail = `${s.name} (${s.scope}) ditambahkan ke ${s.location}`;
              setWatchdogEvents((prev) => [
                { id: watchdogIdRef.current++, time: nowTime, severity: "warning", title, detail },
                ...prev.slice(0, 29),
              ]);
              pushToast("error", `${title}: ${s.name}`);
              api.sendNotification(title, detail).catch(() => {});
            }
          }
        }
        knownStartupsRef.current = startupKeys;
      } catch {
        // ignore
      }
    };

    tickWatchdog();
    const id = setInterval(tickWatchdog, 20000);
    return () => {
      active = false;
      clearInterval(id);
    };
  }, [settings.watchdogEnabled, pushToast]);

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

  const handleToggleWidget = async () => {
    try {
      const open = await api.toggleWidget();
      pushToast("info", open ? "Mini HUD Widget ditampilkan." : "Mini HUD Widget disembunyikan.");
    } catch (e) {
      pushToast("error", String(e));
    }
  };

  const handleToggleFocusMode = async () => {
    if (!focusMode) {
      try {
        const plans = await api.getPowerPlans().catch(() => []);
        const current = plans.find((p) => p.isActive);
        if (current) prevPowerGuidRef.current = current.guid;
        const high = plans.find((p) => p.name.toLowerCase().includes("high"));
        if (high) {
          await api.setPowerPlan(high.guid).catch(() => {});
        }
        await api.toggleWidget().catch(() => {});
        setFocusMode(true);
        pushToast(
          "success",
          "Focus / Gaming Mode aktif: High Performance, Mini HUD terbuka, alert non-kritis diredam."
        );
      } catch (e) {
        pushToast("error", String(e));
      }
    } else {
      if (prevPowerGuidRef.current) {
        await api.setPowerPlan(prevPowerGuidRef.current).catch(() => {});
      }
      setFocusMode(false);
      pushToast("info", "Focus / Gaming Mode dimatikan, Power Plan dikembalikan.");
    }
  };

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
        settings.language === "en"
          ? `RAM Trim complete: ${freed} freed across ${res.trimmedProcesses} processes (${res.beforePercent.toFixed(1)}% → ${res.afterPercent.toFixed(1)}%)`
          : `RAM Trim selesai: ${freed} dibebaskan dari ${res.trimmedProcesses} proses (${res.beforePercent.toFixed(1)}% → ${res.afterPercent.toFixed(1)}%)`;
      pushToast("success", msg);
    } catch (e) {
      pushToast("error", String(e));
    }
  };

  const handleRunAutoClean = useCallback(
    async (reason?: string) => {
      try {
        const res = await api.runCleaner(["user_temp", "browser_cache"]);
        updateSettings({
          ...settings,
          lastAutoCleanAt: Date.now(),
          lastAutoCleanFreed: res.freedBytes,
        });
        const label =
          settings.language === "en"
            ? `Auto-Clean${reason ? ` (${reason})` : ""}: freed ${formatBytes(res.freedBytes)} (${res.deletedFiles} files)`
            : `Auto-Clean${reason ? ` (${reason})` : ""}: ${formatBytes(res.freedBytes)} dibebaskan (${res.deletedFiles} file)`;
        pushToast("success", label);
        if (reason) {
          api.sendNotification("MyDevice Auto-Clean", label).catch(() => {});
        }
      } catch (e) {
        if (!reason) pushToast("error", String(e));
      }
    },
    [settings, updateSettings, pushToast]
  );

  // Scheduled Auto-Clean background trigger (checks schedule or low Drive C: free space, 24h cooldown)
  const autoCleanCheckedRef = useRef(false);
  useEffect(() => {
    if (!settings.autoCleanEnabled || !snapshot || autoCleanCheckedRef.current) return;
    const now = Date.now();
    const last = settings.lastAutoCleanAt ?? 0;
    const hoursSinceLast = (now - last) / 3_600_000;
    if (hoursSinceLast < 24) return;

    const intervalDue = hoursSinceLast >= settings.autoCleanIntervalDays * 24;
    const cDrive = snapshot.disks.find((d) => d.mountPoint.toUpperCase().startsWith("C:"));
    const freeGb = cDrive ? cDrive.availableSpace / 1_073_741_824 : 999;
    const lowDiskDue = freeGb < settings.autoCleanLowDiskGb;

    if (intervalDue || lowDiskDue) {
      autoCleanCheckedRef.current = true;
      const reason = lowDiskDue
        ? settings.language === "en"
          ? `Drive C: < ${settings.autoCleanLowDiskGb} GB`
          : `Drive C: < ${settings.autoCleanLowDiskGb} GB`
        : settings.language === "en"
        ? "scheduled"
        : "terjadwal";
      handleRunAutoClean(reason);
    }
  }, [settings, snapshot, handleRunAutoClean]);

  return (
    <div className="h-screen w-screen flex flex-col bg-slate-950 text-slate-100 overflow-hidden border border-slate-800/80">
      <Titlebar
        language={settings.language}
        onToggleLanguage={() =>
          updateSettings({
            ...settings,
            language: settings.language === "id" ? "en" : "id",
          })
        }
        focusMode={focusMode}
        onToggleFocusMode={handleToggleFocusMode}
        watchdogEnabled={settings.watchdogEnabled}
        onOpenCommandPalette={() => setShowPalette(true)}
      />

      <div className="flex-1 min-h-0 flex overflow-hidden">
        <Sidebar
          activeTab={activeTab}
          onSelect={setActiveTab}
          language={settings.language}
          hostname={snapshot?.hostname}
          username={snapshot?.username}
          isAdmin={snapshot?.isAdmin}
          watchdogCount={watchdogEvents.length}
          onRestartAdmin={handleRestartAdmin}
          onHideToTray={handleHideToTray}
          onToggleWidget={handleToggleWidget}
          onOpenSettings={() => setShowSettings(true)}
        />

        <main className="flex-1 min-w-0 h-full overflow-y-auto bg-slate-950">
          <div className="max-w-7xl mx-auto p-5 h-full">
            {activeTab === "dashboard" && (
              <DashboardPage
                snapshot={snapshot}
                accentTheme={settings.theme}
                language={settings.language}
                focusMode={focusMode}
                cpuHistory={cpuHistory}
                ramHistory={ramHistory}
                gpuHistory={gpuHistory}
                netDownHistory={netDownHistory}
                netUpHistory={netUpHistory}
                onNavigate={setActiveTab}
                onToggleFocusMode={handleToggleFocusMode}
                onTrimRam={handleTrimRam}
                compactMode={settings.compactMode}
                onToggleCompactMode={() =>
                  updateSettings({ ...settings, compactMode: !settings.compactMode })
                }
                onToast={pushToast}
              />
            )}
            <Suspense
              fallback={
                <div className="h-full flex items-center justify-center text-xs text-slate-500">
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
              {activeTab === "storage" && <StoragePage onToast={pushToast} />}
              {activeTab === "security" && (
                <SecurityPage
                  watchdogEvents={watchdogEvents}
                  onClearWatchdog={() => setWatchdogEvents([])}
                  onToast={pushToast}
                />
              )}
              {activeTab === "tools" && <ToolsPage onToast={pushToast} />}
              {activeTab === "help" && (
                <HelpPage language={settings.language} onToast={pushToast} />
              )}
            </Suspense>
          </div>
        </main>
      </div>

      {showSettings && (
        <Suspense fallback={null}>
          <SettingsModal
            settings={settings}
            onChange={updateSettings}
            onRunAutoCleanNow={() => handleRunAutoClean()}
            onClose={() => setShowSettings(false)}
            onToast={pushToast}
          />
        </Suspense>
      )}

      {showPalette && (
        <Suspense fallback={null}>
          <CommandPalette
            language={settings.language}
            onClose={() => setShowPalette(false)}
            onNavigate={setActiveTab}
            onQuickAction={handleQuickAction}
            onTrimRam={handleTrimRam}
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
              updateSettings({ ...settings, lightMode: !settings.lightMode })
            }
          />
        </Suspense>
      )}

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
