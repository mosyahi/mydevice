import React, { useCallback, useEffect, useRef, useState } from "react";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { api } from "./api";
import type { AppSettings, NavTab, SystemSnapshot, ToastMessage } from "./types";
import { Sidebar } from "./components/Sidebar";
import { ToastContainer } from "./components/Toast";
import { SettingsModal } from "./components/SettingsModal";
import { WidgetHud } from "./components/WidgetHud";
import { DashboardPage } from "./pages/DashboardPage";
import { ProcessesPage } from "./pages/ProcessesPage";
import { StoragePage } from "./pages/StoragePage";
import { SecurityPage } from "./pages/SecurityPage";
import { ToolsPage } from "./pages/ToolsPage";

const HISTORY_LIMIT = 45;
const SETTINGS_KEY = "mydevice_settings_v2";

const DEFAULT_SETTINGS: AppSettings = {
  theme: "cyan",
  lightMode: false,
  pollIntervalMs: 1500,
  alertsEnabled: true,
  ramAlertThreshold: 90,
  diskLowGbThreshold: 15,
  cpuAlertThreshold: 95,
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

function isWidgetWindow(): boolean {
  try {
    return getCurrentWebviewWindow().label === "widget";
  } catch {
    return window.location.hash === "#widget";
  }
}

export default function App() {
  if (isWidgetWindow()) {
    return <WidgetHud />;
  }

  const [activeTab, setActiveTab] = useState<NavTab>("dashboard");
  const [settings, setSettings] = useState<AppSettings>(loadSettings);
  const [showSettings, setShowSettings] = useState(false);

  const [snapshot, setSnapshot] = useState<SystemSnapshot | null>(null);
  const [cpuHistory, setCpuHistory] = useState<number[]>([]);
  const [ramHistory, setRamHistory] = useState<number[]>([]);
  const [gpuHistory, setGpuHistory] = useState<number[]>([]);
  const [netDownHistory, setNetDownHistory] = useState<number[]>([]);
  const [netUpHistory, setNetUpHistory] = useState<number[]>([]);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const toastIdRef = useRef(1);
  const alertCooldownRef = useRef<Record<string, number>>({});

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
      const now = Date.now();
      const last = alertCooldownRef.current[key] || 0;
      if (now - last < 5 * 60 * 1000) return;
      alertCooldownRef.current[key] = now;
      pushToast("error", `${title}: ${body}`);
      api.sendNotification(title, body).catch(() => {});
    },
    [pushToast]
  );

  useEffect(() => {
    let active = true;
    const poll = async () => {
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
      }
    };

    poll();
    const interval = setInterval(poll, settings.pollIntervalMs);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [settings, fireSmartAlert]);

  const handleRestartAdmin = async () => {
    try {
      const res = await api.runQuickAction("restart_as_admin");
      pushToast("info", res.message);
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

  return (
    <div className="h-screen w-screen flex bg-slate-950 text-slate-100 overflow-hidden">
      <Sidebar
        activeTab={activeTab}
        onSelect={setActiveTab}
        hostname={snapshot?.hostname}
        username={snapshot?.username}
        isAdmin={snapshot?.isAdmin}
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
              cpuHistory={cpuHistory}
              ramHistory={ramHistory}
              gpuHistory={gpuHistory}
              netDownHistory={netDownHistory}
              netUpHistory={netUpHistory}
              onNavigate={setActiveTab}
              onToast={pushToast}
            />
          )}
          {activeTab === "processes" && <ProcessesPage onToast={pushToast} />}
          {activeTab === "storage" && <StoragePage onToast={pushToast} />}
          {activeTab === "security" && <SecurityPage onToast={pushToast} />}
          {activeTab === "tools" && <ToolsPage onToast={pushToast} />}
        </div>
      </main>

      {showSettings && (
        <SettingsModal
          settings={settings}
          onChange={updateSettings}
          onClose={() => setShowSettings(false)}
          onToast={pushToast}
        />
      )}

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
