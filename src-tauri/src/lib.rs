mod active_shield;
mod defender;
mod diagnostics;
mod file_lock;
mod history;
mod i18n;
mod models;
mod monitor;
mod network_shield;
mod cred_store;
mod security;
mod shortcuts;
mod storage;
mod sysbin;
mod tools;
mod tray_icon;
mod win_telemetry;

use models::{
    ActionResponse, ActiveShieldConfig, ActiveShieldScanResult, AppBandwidthEntry,
    BatteryHealthReport, CleanResult, CleanerCategory, DefenderScanResult, DeviceDriverHealthReport,
    DevJunkScanResult, DiagnosticReport, DiskHealthInfo, DnsStatusReport, DuplicateScanResult,
    FileLockReport, FileSecurityReport, FirewallRuleItem, GithubCommunityStats, HardwareSpec,
    HistoryPoint, HostsReport,
    InstalledApp, LanDevice, NetworkConnection, NetworkDiagnostics, OemThermalState, PowerPlanInfo,
    PrivacyAccessEntry, PrivacyTweakItem, ProcessEntry, RamHealthReport, RamTrimResult, ScheduledTaskItem,
    SecurityAuditReport, StabilityHealthReport, StartupItem, StorageAnalysis, SuspiciousProcess,
    SystemEventItem, SystemSnapshot, ThermalGpuHealthReport, UpdateCheckResult, WakeLockReport,
    WidgetRuntimeConfig, WingetUpgradeList,
};
use monitor::{MonitorState, TrayLiveMetric};
use shortcuts::{format_label_with_shortcut, GlobalShortcutsConfig, GlobalShortcutsState};
use std::sync::{
    atomic::{AtomicBool, AtomicU8, Ordering},
    Arc, Mutex,
};
use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder, WindowEvent, Wry,
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use tauri_plugin_notification::NotificationExt;

#[derive(Clone)]
struct TrayMenuItems {
    show: MenuItem<Wry>,
    diagnose: MenuItem<Wry>,
    trim_ram: MenuItem<Wry>,
    flush_dns: MenuItem<Wry>,
    quick_clean: MenuItem<Wry>,
    shield_scan: MenuItem<Wry>,
    widget: CheckMenuItem<Wry>,
    unlock_widget: MenuItem<Wry>,
    focus_mode: CheckMenuItem<Wry>,
    tray_icon_submenu: Submenu<Wry>,
    mode_temp: CheckMenuItem<Wry>,
    mode_cpu: CheckMenuItem<Wry>,
    mode_logo: CheckMenuItem<Wry>,
    power_submenu: Submenu<Wry>,
    plan_saver: CheckMenuItem<Wry>,
    plan_balanced: CheckMenuItem<Wry>,
    plan_high: CheckMenuItem<Wry>,
    nav_submenu: Submenu<Wry>,
    nav_health: MenuItem<Wry>,
    nav_storage: MenuItem<Wry>,
    nav_security: MenuItem<Wry>,
    nav_settings: MenuItem<Wry>,
    sys_submenu: Submenu<Wry>,
    sys_defender: MenuItem<Wry>,
    sys_restart_explorer: MenuItem<Wry>,
    quit: MenuItem<Wry>,
}

struct TrayMenuState {
    items: Mutex<Option<TrayMenuItems>>,
}

impl TrayMenuState {
    fn new() -> Self {
        Self {
            items: Mutex::new(None),
        }
    }

    fn snapshot_items(&self) -> Option<TrayMenuItems> {
        self.items.lock().ok().and_then(|g| g.clone())
    }

    fn apply_language(&self, en: bool, sc: &GlobalShortcutsConfig) {
        let Some(items) = self.snapshot_items() else {
            return;
        };
        let _ = items.show.set_text(format_label_with_shortcut(
            if en { "Open MyDevice" } else { "Buka MyDevice" },
            &sc.toggle_window,
        ));
        let _ = items.diagnose.set_text(format_label_with_shortcut(
            if en { "Quick Diagnose" } else { "Diagnosa Cepat" },
            &sc.quick_diagnose,
        ));
        let _ = items.trim_ram.set_text(format_label_with_shortcut(
            if en { "Safe RAM Trim" } else { "Trim RAM Aman" },
            &sc.trim_ram,
        ));
        let _ = items.flush_dns.set_text("Flush DNS Cache");
        let _ = items.quick_clean.set_text(if en {
            "Quick Clean (%TEMP% + Recycle Bin)"
        } else {
            "Quick Clean (%TEMP% + Recycle Bin)"
        });
        let _ = items.shield_scan.set_text(if en {
            "Run Active Shield Scan"
        } else {
            "Pindai Active Shield Sekarang"
        });
        let _ = items.widget.set_text(format_label_with_shortcut(
            "Mini HUD Widget",
            &sc.toggle_widget,
        ));
        let _ = items.unlock_widget.set_text(if en {
            "Unlock Widget (Click-Through)"
        } else {
            "Buka Kunci Widget"
        });
        let _ = items.focus_mode.set_text(if en {
            "Focus Mode (Mute Alerts)"
        } else {
            "Focus Mode (Redam Notifikasi)"
        });
        let _ = items.tray_icon_submenu.set_text(if en {
            "Taskbar Icon Mode"
        } else {
            "Mode Taskbar Icon"
        });
        let _ = items.mode_temp.set_text(if en {
            "Temperature (°C)"
        } else {
            "Suhu (°C)"
        });
        let _ = items.mode_cpu.set_text(if en {
            "CPU Load (%)"
        } else {
            "Beban CPU (%)"
        });
        let _ = items.mode_logo.set_text("Logo MyDevice");
        let _ = items.power_submenu.set_text("Power & Thermal Mode");
        let _ = items.plan_saver.set_text(if en {
            "Best Efficiency (Power Saver)"
        } else {
            "Hemat Daya (Best Efficiency)"
        });
        let _ = items.plan_balanced.set_text(if en {
            "Balanced"
        } else {
            "Seimbang (Balanced)"
        });
        let _ = items.plan_high.set_text(if en {
            "Best Performance"
        } else {
            "Performa Maks (Best Performance)"
        });
        let _ = items.nav_submenu.set_text(if en {
            "Quick Jump"
        } else {
            "Buka Halaman Cepat"
        });
        let _ = items.nav_health.set_text("Hardware Health");
        let _ = items.nav_storage.set_text("Storage & Clean");
        let _ = items.nav_security.set_text("Security & Active Shield");
        let _ = items.nav_settings.set_text(if en {
            "Settings"
        } else {
            "Pengaturan"
        });
        let _ = items.sys_submenu.set_text(if en {
            "System Actions"
        } else {
            "Aksi Sistem"
        });
        let _ = items.sys_defender.set_text("Defender Quick Scan");
        let _ = items.sys_restart_explorer.set_text("Restart Windows Explorer");
        let _ = items.quit.set_text(if en { "Quit" } else { "Keluar" });
    }

    fn set_widget_checked(&self, visible: bool) {
        let Some(items) = self.snapshot_items() else {
            return;
        };
        let _ = items.widget.set_checked(visible);
    }

    fn set_focus_checked(&self, active: bool) {
        let Some(items) = self.snapshot_items() else {
            return;
        };
        let _ = items.focus_mode.set_checked(active);
    }

    fn set_tray_mode_checked(&self, mode: TrayIconMode) {
        let Some(items) = self.snapshot_items() else {
            return;
        };
        let _ = items.mode_temp.set_checked(mode == TrayIconMode::Temp);
        let _ = items.mode_cpu.set_checked(mode == TrayIconMode::Cpu);
        let _ = items.mode_logo.set_checked(mode == TrayIconMode::Logo);
    }

    fn set_power_checked(&self, plan_id: &str) {
        let Some(items) = self.snapshot_items() else {
            return;
        };
        let _ = items.plan_saver.set_checked(plan_id == "saver");
        let _ = items.plan_balanced.set_checked(plan_id == "balanced");
        let _ = items.plan_high.set_checked(plan_id == "high");
    }
}

fn run_tray_trim_ram_bg(app: AppHandle) {
    let mon = Arc::clone(app.state::<Arc<Mutex<MonitorState>>>().inner());
    std::thread::spawn(move || match monitor::trim_ram_safe(&mon) {
        Ok(res) => {
            let mb = res.freed_bytes as f64 / 1_048_576.0;
            let body = if i18n::is_en() {
                format!(
                    "Freed {:.0} MB ({:.0}% -> {:.0}% RAM, {} processes).",
                    mb, res.before_percent, res.after_percent, res.trimmed_processes
                )
            } else {
                format!(
                    "Membebaskan {:.0} MB ({:.0}% -> {:.0}% RAM, {} proses).",
                    mb, res.before_percent, res.after_percent, res.trimmed_processes
                )
            };
            let _ = app
                .notification()
                .builder()
                .title("MyDevice RAM Trim")
                .body(body)
                .show();
        }
        Err(err) => {
            let _ = app
                .notification()
                .builder()
                .title("MyDevice RAM Trim")
                .body(err)
                .show();
        }
    });
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum TrayIconMode {
    Logo = 0,
    Temp = 1,
    Cpu = 2,
}

pub(crate) fn parse_tray_icon_mode(raw: &str) -> TrayIconMode {
    match raw.trim().to_ascii_lowercase().as_str() {
        "temp" | "temperature" => TrayIconMode::Temp,
        "cpu" => TrayIconMode::Cpu,
        "logo" | "default" => TrayIconMode::Logo,
        _ => TrayIconMode::Temp,
    }
}

impl TrayIconMode {
    fn from_u8(v: u8) -> Self {
        match v {
            0 => TrayIconMode::Logo,
            2 => TrayIconMode::Cpu,
            _ => TrayIconMode::Temp,
        }
    }
}

pub(crate) fn widget_dimensions_for_style(style: &str) -> (f64, f64) {
    match style.trim().to_ascii_lowercase().as_str() {
        "pill" => (476.0, 48.0),
        "classic" => (332.0, 186.0),
        "gamer" => (352.0, 228.0),
        "power" => (326.0, 204.0),
        "clock" => (320.0, 156.0),
        "gauges" => (368.0, 178.0),
        "net" => (336.0, 198.0),
        "vertical" => (184.0, 324.0),
        _ => (332.0, 186.0),
    }
}

pub(crate) fn scaled_widget_dimensions(style: &str, scale: u8) -> (f64, f64) {
    let (bw, bh) = widget_dimensions_for_style(style);
    let factor = scale.clamp(80, 125) as f64 / 100.0;
    ((bw * factor).round(), (bh * factor).round())
}

fn normalize_widget_layer(layer: &str, always_on_top: bool) -> &'static str {
    match layer.trim().to_ascii_lowercase().as_str() {
        "desktop" => "desktop",
        "normal" => "normal",
        "top" => "top",
        _ => {
            if always_on_top {
                "top"
            } else {
                "desktop"
            }
        }
    }
}

fn apply_widget_layer(win: &tauri::WebviewWindow, cfg: &WidgetRuntimeConfig) {
    match normalize_widget_layer(&cfg.layer, cfg.always_on_top) {
        "desktop" => {
            let _ = win.set_always_on_top(false);
            let _ = win.set_always_on_bottom(true);
        }
        "normal" => {
            let _ = win.set_always_on_top(false);
            let _ = win.set_always_on_bottom(false);
        }
        _ => {
            let _ = win.set_always_on_bottom(false);
            let _ = win.set_always_on_top(true);
        }
    }
}

struct CloseToTrayState(AtomicBool);

struct WidgetConfigState(Mutex<WidgetRuntimeConfig>);

struct WidgetPositionState(Mutex<Option<(i32, i32)>>);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum TrayIconRenderKey {
    DefaultLogo,
    TempC(i32),
    CpuPct(i32),
}

struct TrayTempState {
    mode: AtomicU8,
    last_key: Mutex<Option<TrayIconRenderKey>>,
}

impl TrayTempState {
    fn new(enabled: bool) -> Self {
        let mode = if enabled {
            TrayIconMode::Temp
        } else {
            TrayIconMode::Logo
        };
        Self {
            mode: AtomicU8::new(mode as u8),
            last_key: Mutex::new(None),
        }
    }

    fn get_mode(&self) -> TrayIconMode {
        TrayIconMode::from_u8(self.mode.load(Ordering::Relaxed))
    }

    fn set_mode(&self, mode: TrayIconMode) {
        self.mode.store(mode as u8, Ordering::Relaxed);
    }
}

fn apply_tray_live_metric(
    app: &AppHandle,
    tray_state: &TrayTempState,
    metric: &TrayLiveMetric,
    force_icon: bool,
) {
    let Some(tray) = app.tray_by_id("main_tray") else {
        return;
    };

    let temp_part = metric
        .primary_temp_c
        .map(|t| {
            if metric.temp_label.is_empty() {
                format!("{:.0}°C · ", t)
            } else {
                let short_lbl: String = metric.temp_label.chars().take(22).collect();
                format!("{:.0}°C ({}) · ", t, short_lbl)
            }
        })
        .unwrap_or_default();
    let gpu_part = metric
        .gpu_percent
        .map(|u| format!(" · GPU {:.0}%", u))
        .unwrap_or_default();
    let bat_part = metric
        .battery_percent
        .map(|b| format!(" · Bat {}%", b))
        .unwrap_or_default();
    let raw_tip = format!(
        "MyDevice — {}CPU {:.0}% · RAM {:.0}% ({:.1}/{:.1} GB){}{}",
        temp_part,
        metric.cpu_percent,
        metric.ram_percent,
        metric.mem_used_gb,
        metric.mem_total_gb,
        gpu_part,
        bat_part
    );
    // Windows NOTIFYICONDATAW.szTip holds at most 127 UTF-16 code units + null terminator
    let mut tip = String::new();
    let mut utf16_len = 0usize;
    for ch in raw_tip.chars() {
        let clen = ch.len_utf16();
        if utf16_len + clen > 127 {
            break;
        }
        tip.push(ch);
        utf16_len += clen;
    }
    let _ = tray.set_tooltip(Some(tip));

    let mode = tray_state.get_mode();
    let desired_key = match mode {
        TrayIconMode::Logo => TrayIconRenderKey::DefaultLogo,
        TrayIconMode::Cpu => TrayIconRenderKey::CpuPct(metric.cpu_percent.round() as i32),
        TrayIconMode::Temp => {
            if let Some(temp_c) = metric.primary_temp_c {
                TrayIconRenderKey::TempC(temp_c.round() as i32)
            } else {
                TrayIconRenderKey::CpuPct(metric.cpu_percent.round() as i32)
            }
        }
    };

    let should_update = if let Ok(mut guard) = tray_state.last_key.lock() {
        if force_icon || *guard != Some(desired_key) {
            *guard = Some(desired_key);
            true
        } else {
            false
        }
    } else {
        force_icon
    };

    if should_update {
        match desired_key {
            TrayIconRenderKey::DefaultLogo => {
                if let Some(icon) = app.default_window_icon() {
                    let _ = tray.set_icon(Some(icon.clone()));
                }
            }
            TrayIconRenderKey::TempC(v) => {
                let _ = tray.set_icon(Some(tray_icon::build_temperature_tray_image(v as f32)));
            }
            TrayIconRenderKey::CpuPct(v) => {
                let _ = tray.set_icon(Some(tray_icon::build_cpu_fallback_tray_image(v as f32)));
            }
        }
    }
}

fn attach_main_window_handlers(win: &tauri::WebviewWindow) {
    let win_clone = win.clone();
    let was_minimized = AtomicBool::new(false);
    win.on_window_event(move |event| match event {
        WindowEvent::CloseRequested { api, .. } => {
            let close_to_tray = win_clone
                .app_handle()
                .try_state::<Arc<CloseToTrayState>>()
                .map(|s| s.0.load(Ordering::Relaxed))
                .unwrap_or(true);
            if close_to_tray {
                // Keep MyDevice & live taskbar metric running cleanly in System Tray on X / Alt+F4
                api.prevent_close();
                let _ = win_clone.hide();
                let _ = win_clone.emit("mydevice://visibility", false);
                schedule_background_memory_trim();
            } else {
                win_clone.app_handle().exit(0);
            }
        }
        WindowEvent::Resized(_) | WindowEvent::Focused(_) => {
            let is_min = win_clone.is_minimized().unwrap_or(false);
            let visible = win_clone.is_visible().unwrap_or(true) && !is_min;
            let _ = win_clone.emit("mydevice://visibility", visible);
            let prev_min = was_minimized.swap(is_min, Ordering::Relaxed);
            if is_min && !prev_min {
                schedule_background_memory_trim();
            }
        }
        _ => {}
    });
}

fn show_main_window_internal(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
        let _ = win.emit("mydevice://visibility", true);
        return;
    }

    // Defensive recovery: if the main window was ever destroyed unexpectedly, recreate it off the UI thread
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        if let Some(win) = handle.get_webview_window("main") {
            let _ = win.show();
            let _ = win.unminimize();
            let _ = win.set_focus();
            let _ = win.emit("mydevice://visibility", true);
            return;
        }
        let mut builder =
            WebviewWindowBuilder::new(&handle, "main", WebviewUrl::App("index.html".into()))
                .title("MyDevice — System Monitor, Cleaner & Security")
                .inner_size(1340.0, 860.0)
                .min_inner_size(1024.0, 680.0)
                .resizable(true)
                .decorations(false)
                .center();
        if let Some(icon) = handle.default_window_icon() {
            if let Ok(b) = builder.icon(icon.clone()) {
                builder = b;
            } else {
                return;
            }
        }
        if let Ok(win) = builder.build() {
            attach_main_window_handlers(&win);
            let _ = win.show();
            let _ = win.set_focus();
            let _ = win.emit("mydevice://visibility", true);
        }
    });
}

fn schedule_background_memory_trim() {
    std::thread::spawn(|| {
        std::thread::sleep(std::time::Duration::from_millis(180));
        let _ = win_telemetry::trim_self_and_webview_memory();
    });
}

fn hide_main_window_internal(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.hide();
        let _ = win.emit("mydevice://visibility", false);
        schedule_background_memory_trim();
    }
}

fn toggle_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let visible = win.is_visible().unwrap_or(true);
        let minimized = win.is_minimized().unwrap_or(false);
        if visible && !minimized {
            hide_main_window_internal(app);
        } else {
            show_main_window_internal(app);
        }
    } else {
        show_main_window_internal(app);
    }
}

fn set_widget_visible_internal(app: &AppHandle, visible: bool) -> Result<bool, String> {
    if !visible {
        if let Some(win) = app.get_webview_window("widget") {
            let _ = win.emit("mydevice://widget-visibility", false);
            let _ = win.hide();
        }
        if let Some(tm) = app.try_state::<Arc<TrayMenuState>>() {
            tm.set_widget_checked(false);
        }
        return Ok(false);
    }

    let cfg = app
        .try_state::<Arc<WidgetConfigState>>()
        .and_then(|s| s.0.lock().ok().map(|g| g.clone()))
        .unwrap_or_default();
    let resolved_layer = normalize_widget_layer(&cfg.layer, cfg.always_on_top);
    let (w, h) = scaled_widget_dimensions(&cfg.style, cfg.scale);
    let saved_pos = app
        .try_state::<Arc<WidgetPositionState>>()
        .and_then(|s| s.0.lock().ok().and_then(|g| *g));

    if let Some(win) = app.get_webview_window("widget") {
        let _ = win.set_size(tauri::LogicalSize::new(w, h));
        apply_widget_layer(&win, &cfg);
        let _ = win.set_ignore_cursor_events(cfg.click_through);
        if let Some((x, y)) = saved_pos {
            let _ = win.set_position(tauri::PhysicalPosition::new(x, y));
        }
        let _ = win.show();
        if !cfg.click_through && resolved_layer != "desktop" {
            let _ = win.set_focus();
        }
        let _ = win.emit("mydevice://widget-config", &cfg);
        let _ = win.emit("mydevice://widget-visibility", true);
        if let Some(tm) = app.try_state::<Arc<TrayMenuState>>() {
            tm.set_widget_checked(true);
        }
        return Ok(true);
    }

    // IMPORTANT: Must be invoked off the main Win32 UI thread (from async command or spawned task)
    // to avoid Windows WebView2 CreateCoreWebView2Controller deadlock.
    let mut builder = WebviewWindowBuilder::new(app, "widget", WebviewUrl::App("index.html".into()))
        .title("MyDevice HUD")
        .inner_size(w, h)
        .resizable(false)
        .decorations(false)
        .always_on_top(resolved_layer == "top")
        .always_on_bottom(resolved_layer == "desktop")
        .skip_taskbar(true)
        .transparent(true)
        .shadow(false)
        .initialization_script("window.__MYDEVICE_WIDGET__ = true;");

    if saved_pos.is_none() {
        builder = builder.center();
    }

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone()).map_err(|e| e.to_string())?;
    }

    let win = builder.build().map_err(|e| {
        if i18n::is_en() {
            format!("Failed to create Mini Widget: {e}")
        } else {
            format!("Gagal membuat Mini Widget: {e}")
        }
    })?;
    if let Some((x, y)) = saved_pos {
        let _ = win.set_position(tauri::PhysicalPosition::new(x, y));
    }
    let widget_clone = win.clone();
    let app_for_pos = app.clone();
    win.on_window_event(move |event| match event {
        WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            let _ = widget_clone.emit("mydevice://widget-visibility", false);
            let _ = widget_clone.hide();
        }
        WindowEvent::Moved(pos) => {
            if let Some(ps) = app_for_pos.try_state::<Arc<WidgetPositionState>>() {
                if let Ok(mut guard) = ps.0.lock() {
                    *guard = Some((pos.x, pos.y));
                }
            }
        }
        _ => {}
    });
    let _ = win.show();
    apply_widget_layer(&win, &cfg);
    if !cfg.click_through && resolved_layer != "desktop" {
        let _ = win.set_focus();
    }
    let _ = win.set_ignore_cursor_events(cfg.click_through);
    let _ = win.emit("mydevice://widget-config", &cfg);
    let _ = win.emit("mydevice://widget-visibility", true);
    if let Some(tm) = app.try_state::<Arc<TrayMenuState>>() {
        tm.set_widget_checked(true);
    }
    Ok(true)
}

fn toggle_widget_internal(app: &AppHandle) -> Result<bool, String> {
    let currently_visible = app
        .get_webview_window("widget")
        .and_then(|w| w.is_visible().ok())
        .unwrap_or(false);
    set_widget_visible_internal(app, !currently_visible)
}

#[tauri::command]
async fn get_system_snapshot(
    app: AppHandle,
    state: State<'_, Arc<Mutex<MonitorState>>>,
    tray_state: State<'_, Arc<TrayTempState>>,
) -> Result<SystemSnapshot, String> {
    let st = Arc::clone(state.inner());
    let snap = tauri::async_runtime::spawn_blocking(move || monitor::capture_snapshot(&st))
        .await
        .map_err(|e| i18n::err("Gagal mengambil snapshot", "Failed to capture snapshot", e))??;

    // Keep live System Tray temperature icon & tooltip in sync immediately on dashboard ticks
    let live_metric = TrayLiveMetric {
        primary_temp_c: snap.temperatures.first().map(|t| t.celsius),
        temp_label: snap
            .temperatures
            .first()
            .map(|t| t.label.clone())
            .unwrap_or_default(),
        cpu_percent: snap.cpu_usage,
        ram_percent: snap.memory_percent,
        mem_used_gb: snap.memory_used as f64 / 1_073_741_824.0,
        mem_total_gb: snap.memory_total as f64 / 1_073_741_824.0,
        gpu_percent: snap.gpu.as_ref().and_then(|g| g.utilization_percent),
        battery_percent: snap.battery.as_ref().map(|b| b.percent),
    };
    apply_tray_live_metric(&app, tray_state.inner(), &live_metric, false);

    Ok(snap)
}

fn ensure_main_window(window: &tauri::WebviewWindow) -> Result<(), String> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err(i18n::tr(
            "Aksi ini hanya diizinkan dari jendela utama MyDevice.",
            "This action is only allowed from the main MyDevice window.",
        )
        .to_string())
    }
}

fn ensure_app_window(window: &tauri::WebviewWindow) -> Result<(), String> {
    if window.label() == "main" || window.label() == "widget" {
        Ok(())
    } else {
        Err(i18n::tr(
            "Aksi ini hanya diizinkan dari jendela aplikasi MyDevice.",
            "This action is only allowed from MyDevice application windows.",
        )
        .to_string())
    }
}

#[tauri::command]
async fn set_tray_temp_mode(
    window: tauri::WebviewWindow,
    app: AppHandle,
    enabled: bool,
    state: State<'_, Arc<Mutex<MonitorState>>>,
    tray_state: State<'_, Arc<TrayTempState>>,
) -> Result<bool, String> {
    ensure_main_window(&window)?;
    let mode = if enabled {
        TrayIconMode::Temp
    } else {
        TrayIconMode::Logo
    };
    tray_state.set_mode(mode);
    if let Some(tm) = app.try_state::<Arc<TrayMenuState>>() {
        tm.set_tray_mode_checked(mode);
    }
    let st = Arc::clone(state.inner());
    let ts = Arc::clone(tray_state.inner());
    if let Ok(Ok(metric)) =
        tauri::async_runtime::spawn_blocking(move || monitor::sample_tray_live_metric(&st)).await
    {
        apply_tray_live_metric(&app, &ts, &metric, true);
    } else if !enabled {
        if let Some(tray) = app.tray_by_id("main_tray") {
            if let Some(icon) = app.default_window_icon() {
                let _ = tray.set_icon(Some(icon.clone()));
            }
        }
    }
    Ok(enabled)
}

#[tauri::command]
async fn set_tray_icon_mode(
    window: tauri::WebviewWindow,
    app: AppHandle,
    mode: String,
    state: State<'_, Arc<Mutex<MonitorState>>>,
    tray_state: State<'_, Arc<TrayTempState>>,
) -> Result<String, String> {
    ensure_main_window(&window)?;
    let parsed = parse_tray_icon_mode(&mode);
    tray_state.set_mode(parsed);
    if let Some(tm) = app.try_state::<Arc<TrayMenuState>>() {
        tm.set_tray_mode_checked(parsed);
    }
    let normalized = match parsed {
        TrayIconMode::Temp => "temp",
        TrayIconMode::Cpu => "cpu",
        TrayIconMode::Logo => "logo",
    };
    let st = Arc::clone(state.inner());
    let ts = Arc::clone(tray_state.inner());
    if let Ok(Ok(metric)) =
        tauri::async_runtime::spawn_blocking(move || monitor::sample_tray_live_metric(&st)).await
    {
        apply_tray_live_metric(&app, &ts, &metric, true);
    } else if parsed == TrayIconMode::Logo {
        if let Some(tray) = app.tray_by_id("main_tray") {
            if let Some(icon) = app.default_window_icon() {
                let _ = tray.set_icon(Some(icon.clone()));
            }
        }
    }
    Ok(normalized.to_string())
}

#[tauri::command]
fn get_tray_temp_mode(tray_state: State<'_, Arc<TrayTempState>>) -> bool {
    tray_state.get_mode() != TrayIconMode::Logo
}

#[tauri::command]
fn set_close_to_tray(
    window: tauri::WebviewWindow,
    enabled: bool,
    state: State<'_, Arc<CloseToTrayState>>,
) -> Result<bool, String> {
    ensure_main_window(&window)?;
    state.0.store(enabled, Ordering::Relaxed);
    Ok(enabled)
}

#[tauri::command]
fn configure_widget(
    window: tauri::WebviewWindow,
    app: AppHandle,
    mut config: WidgetRuntimeConfig,
    state: State<'_, Arc<WidgetConfigState>>,
) -> Result<bool, String> {
    ensure_main_window(&window)?;
    config.opacity = config.opacity.clamp(40, 100);
    config.scale = config.scale.clamp(80, 125);
    let resolved_layer = normalize_widget_layer(&config.layer, config.always_on_top);
    config.layer = resolved_layer.to_string();
    config.always_on_top = resolved_layer == "top";
    let (w, h) = scaled_widget_dimensions(&config.style, config.scale);
    if let Ok(mut guard) = state.0.lock() {
        *guard = config.clone();
    }
    if let Some(win) = app.get_webview_window("widget") {
        let _ = win.set_size(tauri::LogicalSize::new(w, h));
        apply_widget_layer(&win, &config);
        let _ = win.set_ignore_cursor_events(config.click_through);
        let _ = win.emit("mydevice://widget-config", &config);
    }
    Ok(true)
}

#[tauri::command]
async fn snap_widget_position(
    window: tauri::WebviewWindow,
    app: AppHandle,
    corner: String,
    pos_state: State<'_, Arc<WidgetPositionState>>,
    cfg_state: State<'_, Arc<WidgetConfigState>>,
) -> Result<bool, String> {
    ensure_main_window(&window)?;
    let needs_show = app
        .get_webview_window("widget")
        .and_then(|w| w.is_visible().ok())
        .map(|v| !v)
        .unwrap_or(true);
    if needs_show {
        set_widget_visible_internal(&app, true)?;
    }
    let cfg = cfg_state
        .0
        .lock()
        .map(|g| g.clone())
        .unwrap_or_default();
    let Some(win) = app.get_webview_window("widget") else {
        return Ok(false);
    };
    let monitor = win
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| win.primary_monitor().ok().flatten())
        .ok_or_else(|| "Unable to detect monitor geometry".to_string())?;
    let wa = monitor.work_area();
    let sf = monitor.scale_factor();
    let (lw, lh) = scaled_widget_dimensions(&cfg.style, cfg.scale);
    let pw = (lw * sf).round() as i32;
    let ph = (lh * sf).round() as i32;
    let margin = (16.0 * sf).round() as i32;
    let wa_x = wa.position.x;
    let wa_y = wa.position.y;
    let wa_w = wa.size.width as i32;
    let wa_h = wa.size.height as i32;

    let (raw_x, raw_y) = match corner.trim().to_ascii_lowercase().as_str() {
        "top-left" => (wa_x + margin, wa_y + margin),
        "top-right" => (wa_x + wa_w - pw - margin, wa_y + margin),
        "bottom-left" => (wa_x + margin, wa_y + wa_h - ph - margin),
        "bottom-right" => (wa_x + wa_w - pw - margin, wa_y + wa_h - ph - margin),
        _ => (wa_x + (wa_w - pw) / 2, wa_y + (wa_h - ph) / 2),
    };
    let max_x = (wa_x + wa_w - pw).max(wa_x);
    let max_y = (wa_y + wa_h - ph).max(wa_y);
    let x = raw_x.clamp(wa_x, max_x);
    let y = raw_y.clamp(wa_y, max_y);

    let _ = win.set_position(tauri::PhysicalPosition::new(x, y));
    if let Ok(mut guard) = pos_state.0.lock() {
        *guard = Some((x, y));
    }
    Ok(true)
}

#[tauri::command]
fn set_widget_layer_from_widget(
    app: AppHandle,
    layer: String,
    state: State<'_, Arc<WidgetConfigState>>,
) -> Result<String, String> {
    let normalized = normalize_widget_layer(&layer, layer == "top");
    let updated = {
        let mut guard = state.0.lock().map_err(|e| e.to_string())?;
        guard.layer = normalized.to_string();
        guard.always_on_top = normalized == "top";
        guard.clone()
    };
    if let Some(win) = app.get_webview_window("widget") {
        apply_widget_layer(&win, &updated);
        let _ = win.emit("mydevice://widget-config", &updated);
    }
    let _ = app.emit("mydevice://widget-layer-changed", normalized);
    Ok(normalized.to_string())
}

#[tauri::command]
fn get_widget_config(state: State<'_, Arc<WidgetConfigState>>) -> WidgetRuntimeConfig {
    state
        .0
        .lock()
        .map(|g| g.clone())
        .unwrap_or_default()
}

#[tauri::command]
async fn get_processes(
    state: State<'_, Arc<Mutex<MonitorState>>>,
) -> Result<Vec<ProcessEntry>, String> {
    let st = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || monitor::list_processes(&st))
        .await
        .map_err(|e| i18n::err("Gagal membaca proses", "Failed to list processes", e))?
}

#[tauri::command]
async fn kill_process(
    window: tauri::WebviewWindow,
    state: State<'_, Arc<Mutex<MonitorState>>>,
    pid: u32,
    kill_tree: Option<bool>,
) -> Result<String, String> {
    ensure_main_window(&window)?;
    let st = Arc::clone(state.inner());
    let tree = kill_tree.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || monitor::kill_process_by_pid(&st, pid, tree))
        .await
        .map_err(|e| i18n::err("Gagal menghentikan proses", "Failed to terminate process", e))?
}

#[tauri::command]
async fn kill_app_by_name(
    window: tauri::WebviewWindow,
    state: State<'_, Arc<Mutex<MonitorState>>>,
    name: String,
) -> Result<String, String> {
    ensure_main_window(&window)?;
    let st = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || monitor::kill_all_processes_by_name(&st, &name))
        .await
        .map_err(|e| i18n::err("Gagal menutup aplikasi", "Failed to close application", e))?
}

#[tauri::command]
async fn trim_ram(
    window: tauri::WebviewWindow,
    state: State<'_, Arc<Mutex<MonitorState>>>,
) -> Result<RamTrimResult, String> {
    ensure_app_window(&window)?;
    let st = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || monitor::trim_ram_safe(&st))
        .await
        .map_err(|e| i18n::err("Gagal melakukan RAM Trim", "Failed to trim RAM", e))?
}

#[tauri::command]
async fn get_app_bandwidth(
    state: State<'_, Arc<Mutex<MonitorState>>>,
) -> Result<Vec<AppBandwidthEntry>, String> {
    let st = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || security::get_app_bandwidth(&st))
        .await
        .map_err(|e| i18n::err("Gagal membaca bandwidth per aplikasi", "Failed to read per-app bandwidth", e))?
}

#[tauri::command]
async fn get_telemetry_history(
    state: State<'_, Arc<Mutex<MonitorState>>>,
    hours: Option<u32>,
) -> Result<Vec<HistoryPoint>, String> {
    let st = Arc::clone(state.inner());
    let h = hours.unwrap_or(24);
    tauri::async_runtime::spawn_blocking(move || monitor::get_telemetry_history(&st, h))
        .await
        .map_err(|e| {
            if i18n::is_en() {
                format!("Failed to read telemetry history: {e}")
            } else {
                format!("Gagal membaca riwayat telemetri: {e}")
            }
        })?
}

#[tauri::command]
async fn clear_telemetry_history(
    window: tauri::WebviewWindow,
    state: State<'_, Arc<Mutex<MonitorState>>>,
) -> Result<String, String> {
    ensure_main_window(&window)?;
    let st = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || monitor::clear_telemetry_history(&st))
        .await
        .map_err(|e| {
            if i18n::is_en() {
                format!("Failed to clear telemetry history: {e}")
            } else {
                format!("Gagal menghapus riwayat telemetri: {e}")
            }
        })?
}

#[tauri::command]
async fn scan_cleaner() -> Result<Vec<CleanerCategory>, String> {
    tauri::async_runtime::spawn_blocking(storage::scan_cleaner_targets)
        .await
        .map_err(|e| i18n::err("Scan cleaner gagal", "Cleaner scan failed", e))
}

#[tauri::command]
async fn scan_quick_cleaner_bytes() -> Result<u64, String> {
    tauri::async_runtime::spawn_blocking(storage::scan_quick_cleaner_bytes)
        .await
        .map_err(|e| i18n::err("Gagal menghitung estimasi cache", "Failed to estimate cache size", e))
}

#[tauri::command]
async fn run_cleaner(
    window: tauri::WebviewWindow,
    category_ids: Vec<String>,
) -> Result<CleanResult, String> {
    ensure_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || storage::execute_clean(category_ids))
        .await
        .map_err(|e| i18n::err("Proses pembersihan gagal", "Cleanup failed", e))
}

#[tauri::command]
async fn analyze_storage(path: String) -> Result<StorageAnalysis, String> {
    tauri::async_runtime::spawn_blocking(move || storage::analyze_storage_path(&path))
        .await
        .map_err(|e| i18n::err("Analisis storage gagal", "Storage analysis failed", e))?
}

#[tauri::command]
async fn find_duplicates(path: String, min_size_kb: u64) -> Result<DuplicateScanResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        storage::find_duplicate_files(&path, min_size_kb.saturating_mul(1024))
    })
    .await
    .map_err(|e| i18n::err("Pencarian duplikat gagal", "Duplicate scan failed", e))?
}

#[tauri::command]
async fn scan_dev_junk(path: String) -> Result<DevJunkScanResult, String> {
    tauri::async_runtime::spawn_blocking(move || storage::scan_dev_project_junk(&path))
        .await
        .map_err(|e| i18n::err("Scan project dev gagal", "Dev junk scan failed", e))?
}

#[tauri::command]
async fn get_installed_apps() -> Result<Vec<InstalledApp>, String> {
    tauri::async_runtime::spawn_blocking(storage::list_installed_apps)
        .await
        .map_err(|e| i18n::err("Gagal membaca daftar aplikasi terpasang", "Failed to list installed apps", e))
}

#[tauri::command]
async fn uninstall_app(
    window: tauri::WebviewWindow,
    uninstall_string: String,
) -> Result<String, String> {
    ensure_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || storage::launch_uninstaller(&uninstall_string))
        .await
        .map_err(|e| i18n::err("Gagal membuka uninstaller", "Failed to launch uninstaller", e))?
}

#[tauri::command]
async fn move_to_trash(
    window: tauri::WebviewWindow,
    paths: Vec<String>,
) -> Result<CleanResult, String> {
    ensure_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || storage::move_paths_to_trash(paths))
        .await
        .map_err(|e| i18n::err("Gagal memindahkan file ke Recycle Bin", "Failed to move files to Recycle Bin", e))?
}

#[tauri::command]
async fn find_file_locks(path: String) -> Result<FileLockReport, String> {
    tauri::async_runtime::spawn_blocking(move || file_lock::find_file_locks(&path))
        .await
        .map_err(|e| i18n::err("Gagal mendeteksi pengunci file", "Failed to detect file locks", e))?
}

#[tauri::command]
async fn check_winget_updates() -> Result<WingetUpgradeList, String> {
    tauri::async_runtime::spawn_blocking(storage::check_winget_updates)
        .await
        .map_err(|e| i18n::err("Gagal memeriksa pembaruan Winget", "Failed to check Winget updates", e))
}

#[tauri::command]
async fn upgrade_winget_app(
    window: tauri::WebviewWindow,
    package_id: String,
) -> Result<ActionResponse, String> {
    ensure_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || storage::upgrade_winget_app(&package_id))
        .await
        .map_err(|e| i18n::err("Gagal memperbarui aplikasi via Winget", "Failed to upgrade app via Winget", e))?
}

#[tauri::command]
async fn inspect_hosts_file() -> Result<HostsReport, String> {
    tauri::async_runtime::spawn_blocking(network_shield::inspect_hosts_file)
        .await
        .map_err(|e| i18n::err("Gagal memeriksa file hosts", "Failed to inspect hosts file", e))?
}

#[tauri::command]
async fn clean_suspicious_hosts(window: tauri::WebviewWindow) -> Result<ActionResponse, String> {
    ensure_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(network_shield::clean_suspicious_hosts)
        .await
        .map_err(|e| i18n::err("Gagal membersihkan file hosts", "Failed to clean hosts file", e))?
}

#[tauri::command]
async fn get_dns_status(run_benchmark: Option<bool>) -> Result<DnsStatusReport, String> {
    let bench = run_benchmark.unwrap_or(true);
    tauri::async_runtime::spawn_blocking(move || {
        network_shield::get_dns_status_and_benchmark(bench)
    })
    .await
    .map_err(|e| i18n::err("Gagal memeriksa DNS", "Failed to check DNS", e))
}

#[tauri::command]
async fn apply_dns_preset(
    window: tauri::WebviewWindow,
    interface_alias: String,
    preset_id: String,
) -> Result<ActionResponse, String> {
    ensure_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        network_shield::apply_dns_preset(&interface_alias, &preset_id)
    })
    .await
    .map_err(|e| i18n::err("Gagal mengubah DNS", "Failed to update DNS", e))?
}

#[tauri::command]
async fn get_wake_locks() -> Result<WakeLockReport, String> {
    tauri::async_runtime::spawn_blocking(tools::get_wake_locks)
        .await
        .map_err(|e| i18n::err("Gagal memeriksa wake-lock", "Failed to inspect wake-locks", e))
}

#[tauri::command]
async fn run_security_audit() -> Result<SecurityAuditReport, String> {
    tauri::async_runtime::spawn_blocking(security::run_security_audit)
        .await
        .map_err(|e| i18n::err("Audit keamanan gagal", "Security audit failed", e))
}

#[tauri::command]
async fn get_startup_items() -> Result<Vec<StartupItem>, String> {
    tauri::async_runtime::spawn_blocking(security::list_startup_items)
        .await
        .map_err(|e| i18n::err("Gagal membaca daftar startup", "Failed to list startup items", e))
}

#[tauri::command]
async fn set_startup_item_enabled(
    window: tauri::WebviewWindow,
    id: String,
    enabled: bool,
) -> Result<String, String> {
    ensure_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || security::set_startup_item_enabled(&id, enabled))
        .await
        .map_err(|e| {
            i18n::err(
                "Gagal mengubah status startup",
                "Failed to update startup item status",
                e,
            )
        })?
}

#[tauri::command]
async fn delete_startup_item(
    window: tauri::WebviewWindow,
    id: String,
) -> Result<String, String> {
    ensure_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || security::remove_startup_item(&id))
        .await
        .map_err(|e| i18n::err("Gagal menghapus startup", "Failed to remove startup item", e))?
}

#[tauri::command]
async fn get_network_connections(
    state: State<'_, Arc<Mutex<MonitorState>>>,
) -> Result<Vec<NetworkConnection>, String> {
    let st = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || security::list_network_connections(&st))
        .await
        .map_err(|e| i18n::err("Gagal membaca koneksi jaringan", "Failed to list network connections", e))?
}

#[tauri::command]
async fn scan_suspicious_processes(
    state: State<'_, Arc<Mutex<MonitorState>>>,
) -> Result<Vec<SuspiciousProcess>, String> {
    let st = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || security::scan_suspicious_processes(&st))
        .await
        .map_err(|e| i18n::err("Scan proses mencurigakan gagal", "Suspicious process scan failed", e))?
}

#[tauri::command]
async fn get_scheduled_tasks() -> Result<Vec<ScheduledTaskItem>, String> {
    tauri::async_runtime::spawn_blocking(security::list_scheduled_tasks)
        .await
        .map_err(|e| i18n::err("Gagal membaca Scheduled Tasks", "Failed to list scheduled tasks", e))?
}

#[tauri::command]
async fn set_scheduled_task_enabled(
    window: tauri::WebviewWindow,
    task_path: String,
    task_name: String,
    enabled: bool,
) -> Result<String, String> {
    ensure_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        security::set_scheduled_task_enabled(&task_path, &task_name, enabled)
    })
    .await
    .map_err(|e| {
        i18n::err(
            "Gagal mengubah status Scheduled Task",
            "Failed to update Scheduled Task status",
            e,
        )
    })?
}

#[tauri::command]
async fn get_privacy_access(
    state: State<'_, Arc<Mutex<MonitorState>>>,
) -> Result<Vec<PrivacyAccessEntry>, String> {
    let st = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || security::list_privacy_access(&st))
        .await
        .map_err(|e| i18n::err("Gagal membaca log privasi", "Failed to read privacy access log", e))
}

#[tauri::command]
async fn get_network_diagnostics() -> Result<NetworkDiagnostics, String> {
    tauri::async_runtime::spawn_blocking(security::get_network_diagnostics)
        .await
        .map_err(|e| i18n::err("Gagal membaca diagnosa Wi-Fi/Ping", "Failed to read Wi-Fi/Ping diagnostics", e))
}

#[tauri::command]
async fn get_system_events() -> Result<Vec<SystemEventItem>, String> {
    tauri::async_runtime::spawn_blocking(security::list_system_events)
        .await
        .map_err(|e| i18n::err("Gagal membaca Event Log", "Failed to read Event Log", e))?
}

#[tauri::command]
async fn scan_file_security(path: String) -> Result<FileSecurityReport, String> {
    security::inspect_file_security(path).await
}

#[tauri::command]
async fn run_defender_custom_scan(
    window: tauri::WebviewWindow,
    path: String,
) -> Result<DefenderScanResult, String> {
    ensure_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || defender::run_defender_custom_scan(&path))
        .await
        .map_err(|e| {
            i18n::err(
                "Pemindaian kustom Defender gagal",
                "Defender custom scan failed",
                e,
            )
        })?
}

#[tauri::command]
async fn run_defender_signature_update(
    window: tauri::WebviewWindow,
) -> Result<ActionResponse, String> {
    ensure_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(defender::run_defender_signature_update)
        .await
        .map_err(|e| {
            i18n::err(
                "Pembaruan definisi Defender gagal",
                "Defender definition update failed",
                e,
            )
        })?
}

#[tauri::command]
fn save_vt_api_key(window: tauri::WebviewWindow, key: String) -> Result<String, String> {
    ensure_main_window(&window)?;
    cred_store::save_vt_api_key(&key)
}

#[tauri::command]
fn has_vt_api_key() -> bool {
    cred_store::has_vt_api_key()
}

#[tauri::command]
fn clear_vt_api_key(window: tauri::WebviewWindow) -> Result<String, String> {
    ensure_main_window(&window)?;
    cred_store::clear_vt_api_key()
}

#[tauri::command]
async fn list_firewall_blocks() -> Result<Vec<FirewallRuleItem>, String> {
    tauri::async_runtime::spawn_blocking(security::list_firewall_blocks)
        .await
        .map_err(|e| i18n::err("Gagal membaca Firewall", "Failed to list firewall rules", e))?
}

#[tauri::command]
async fn block_app_firewall(
    window: tauri::WebviewWindow,
    exe_path: String,
) -> Result<String, String> {
    ensure_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || security::block_app_firewall(&exe_path))
        .await
        .map_err(|e| i18n::err("Gagal memblokir aplikasi", "Failed to block application", e))?
}

#[tauri::command]
async fn unblock_app_firewall(
    window: tauri::WebviewWindow,
    display_name: String,
) -> Result<String, String> {
    ensure_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || security::unblock_app_firewall(&display_name))
        .await
        .map_err(|e| i18n::err("Gagal membuka blokir", "Failed to unblock application", e))?
}

#[tauri::command]
async fn scan_lan_devices() -> Result<Vec<LanDevice>, String> {
    tauri::async_runtime::spawn_blocking(security::scan_lan_devices)
        .await
        .map_err(|e| i18n::err("Gagal memindai perangkat LAN", "Failed to scan LAN devices", e))?
}

#[tauri::command]
async fn get_privacy_tweaks() -> Result<Vec<PrivacyTweakItem>, String> {
    tauri::async_runtime::spawn_blocking(tools::get_privacy_tweaks)
        .await
        .map_err(|e| i18n::err("Gagal membaca pengaturan privasi", "Failed to read privacy settings", e))
}

#[tauri::command]
async fn set_privacy_tweak(
    window: tauri::WebviewWindow,
    id: String,
    harden: bool,
) -> Result<String, String> {
    ensure_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || tools::set_privacy_tweak(&id, harden))
        .await
        .map_err(|e| i18n::err("Gagal mengubah pengaturan privasi", "Failed to update privacy setting", e))?
}

#[tauri::command]
async fn restore_privacy_defaults(window: tauri::WebviewWindow) -> Result<String, String> {
    ensure_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(tools::restore_privacy_defaults)
        .await
        .map_err(|e| i18n::err("Gagal mereset privasi", "Failed to reset privacy settings", e))?
}

#[tauri::command]
async fn apply_all_privacy_tweaks(window: tauri::WebviewWindow) -> Result<String, String> {
    ensure_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(tools::apply_all_privacy_tweaks)
        .await
        .map_err(|e| i18n::err("Gagal menerapkan privasi", "Failed to apply privacy settings", e))?
}

#[tauri::command]
async fn check_github_updates() -> Result<UpdateCheckResult, String> {
    tools::check_github_updates().await
}

#[tauri::command]
async fn get_github_community_stats() -> Result<GithubCommunityStats, String> {
    tools::get_github_community_stats().await
}

#[tauri::command]
async fn get_hardware_spec() -> Result<HardwareSpec, String> {
    tauri::async_runtime::spawn_blocking(tools::get_hardware_spec)
        .await
        .map_err(|e| i18n::err("Gagal membaca spesifikasi hardware", "Failed to read hardware specs", e))?
}

#[tauri::command]
async fn get_disk_health() -> Result<Vec<DiskHealthInfo>, String> {
    tauri::async_runtime::spawn_blocking(tools::get_disk_health)
        .await
        .map_err(|e| i18n::err("Gagal membaca kesehatan SSD/HDD", "Failed to read SSD/HDD health", e))?
}

#[tauri::command]
async fn get_ram_health(refresh: Option<bool>) -> Result<RamHealthReport, String> {
    let do_refresh = refresh.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || tools::get_ram_health(do_refresh))
        .await
        .map_err(|e| i18n::err("Gagal membaca kesehatan RAM", "Failed to read RAM health", e))?
}

#[tauri::command]
async fn get_power_plans() -> Result<Vec<PowerPlanInfo>, String> {
    tauri::async_runtime::spawn_blocking(tools::get_power_plans)
        .await
        .map_err(|e| i18n::err("Gagal membaca Power Plan", "Failed to read Power Plans", e))?
}

#[tauri::command]
async fn set_power_plan(
    window: tauri::WebviewWindow,
    guid: String,
) -> Result<String, String> {
    ensure_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || tools::set_power_plan(&guid))
        .await
        .map_err(|e| i18n::err("Gagal mengganti Power Plan", "Failed to switch Power Plan", e))?
}

#[tauri::command]
async fn get_oem_thermal_mode() -> Result<Option<OemThermalState>, String> {
    tauri::async_runtime::spawn_blocking(tools::get_oem_thermal_mode)
        .await
        .map_err(|e| i18n::err("Gagal membaca mode termal OEM", "Failed to read OEM thermal mode", e))
}

#[tauri::command]
async fn set_oem_thermal_mode(
    window: tauri::WebviewWindow,
    mode_id: u32,
) -> Result<String, String> {
    ensure_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || tools::set_oem_thermal_mode(mode_id))
        .await
        .map_err(|e| i18n::err("Gagal mengganti mode termal OEM", "Failed to switch OEM thermal mode", e))?
}

#[tauri::command]
async fn run_active_shield_scan(
    window: tauri::WebviewWindow,
    state: State<'_, Arc<Mutex<MonitorState>>>,
    config: ActiveShieldConfig,
    manual_scan: bool,
) -> Result<ActiveShieldScanResult, String> {
    ensure_main_window(&window)?;
    let st = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || {
        active_shield::run_active_shield_scan(&st, &config, manual_scan)
    })
    .await
    .map_err(|e| {
        i18n::err(
            "Pindai Active Shield gagal",
            "Active Shield scan failed",
            e,
        )
    })?
}

#[tauri::command]
async fn get_device_driver_health(
    refresh: Option<bool>,
) -> Result<DeviceDriverHealthReport, String> {
    let force = refresh.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || tools::get_device_driver_health(force))
        .await
        .map_err(|e| i18n::err("Gagal membaca status driver", "Failed to read driver status", e))?
}

#[tauri::command]
fn get_autostart() -> bool {
    tools::get_autostart_enabled()
}

#[tauri::command]
fn set_autostart(window: tauri::WebviewWindow, enabled: bool) -> Result<String, String> {
    ensure_main_window(&window)?;
    tools::set_autostart_enabled(enabled)
}

#[tauri::command]
async fn export_health_report(
    window: tauri::WebviewWindow,
    state: State<'_, Arc<Mutex<MonitorState>>>,
) -> Result<String, String> {
    ensure_main_window(&window)?;
    let st = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || tools::export_health_report(&st))
        .await
        .map_err(|e| i18n::err("Gagal membuat laporan kesehatan", "Failed to export health report", e))?
}

#[tauri::command]
async fn get_battery_health(refresh: Option<bool>) -> Result<BatteryHealthReport, String> {
    let do_refresh = refresh.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || tools::get_battery_health(do_refresh))
        .await
        .map_err(|e| i18n::err("Gagal membaca laporan baterai", "Failed to read battery health", e))?
}

#[tauri::command]
async fn get_thermal_gpu_health() -> Result<ThermalGpuHealthReport, String> {
    tauri::async_runtime::spawn_blocking(tools::get_thermal_gpu_health)
        .await
        .map_err(|e| i18n::err("Gagal membaca info Thermal & GPU", "Failed to read Thermal & GPU info", e))?
}

#[tauri::command]
async fn get_stability_report() -> Result<StabilityHealthReport, String> {
    tauri::async_runtime::spawn_blocking(tools::get_stability_report)
        .await
        .map_err(|e| i18n::err("Gagal membaca laporan stabilitas", "Failed to read stability report", e))?
}

#[tauri::command]
fn open_in_explorer(window: tauri::WebviewWindow, path: String) -> Result<String, String> {
    ensure_main_window(&window)?;
    tools::open_path_in_explorer(&path)
}

#[tauri::command]
async fn run_quick_action(
    window: tauri::WebviewWindow,
    app: AppHandle,
    action: String,
) -> Result<ActionResponse, String> {
    ensure_main_window(&window)?;
    let is_restart = action == "restart_as_admin";
    let res = tauri::async_runtime::spawn_blocking(move || tools::run_quick_action(&action))
        .await
        .map_err(|e| i18n::err("Aksi gagal dijalankan", "Action failed", e))??;
    if is_restart && res.ok {
        // Exit cleanly via Tauri AppHandle so the tray icon drops cleanly and releases the single-instance lock
        let handle = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(120));
            handle.exit(0);
        });
    }
    Ok(res)
}

#[tauri::command]
fn get_user_home() -> String {
    std::env::var("USERPROFILE").unwrap_or_else(|_| "C:\\".to_string())
}

#[tauri::command]
fn hide_to_tray(window: tauri::Window) -> Result<(), String> {
    let _ = window.emit("mydevice://visibility", false);
    let res = window.hide().map_err(|e| e.to_string());
    if res.is_ok() {
        schedule_background_memory_trim();
    }
    res
}

#[tauri::command]
fn trim_app_memory(window: tauri::WebviewWindow) -> Result<(), String> {
    ensure_main_window(&window)?;
    schedule_background_memory_trim();
    Ok(())
}

#[tauri::command]
async fn toggle_widget(window: tauri::WebviewWindow, app: AppHandle) -> Result<bool, String> {
    ensure_main_window(&window)?;
    toggle_widget_internal(&app)
}

#[tauri::command]
async fn set_widget_visible(app: AppHandle, visible: bool) -> Result<bool, String> {
    set_widget_visible_internal(&app, visible)
}

#[tauri::command]
fn is_widget_visible(app: AppHandle) -> bool {
    app.get_webview_window("widget")
        .and_then(|w| w.is_visible().ok())
        .unwrap_or(false)
}

#[tauri::command]
fn show_main_window(app: AppHandle) {
    show_main_window_internal(&app);
}

#[tauri::command]
async fn run_quick_diagnostics(
    state: State<'_, Arc<Mutex<MonitorState>>>,
) -> Result<DiagnosticReport, String> {
    let st = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || diagnostics::run_quick_diagnostics(&st))
        .await
        .map_err(|e| i18n::err("Gagal menjalankan diagnosa", "Failed to run diagnostics", e))?
}

#[tauri::command]
async fn find_running_matching_app(
    state: State<'_, Arc<Mutex<MonitorState>>>,
    exe_names: Vec<String>,
) -> Result<Option<String>, String> {
    let st = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || monitor::find_running_matching_app(&st, &exe_names))
        .await
        .map_err(|e| i18n::err("Gagal memeriksa proses Auto-Booster", "Failed to inspect Auto-Booster processes", e))?
}

#[tauri::command]
async fn set_app_language(
    window: tauri::WebviewWindow,
    app: AppHandle,
    tray_menu: State<'_, Arc<TrayMenuState>>,
    shortcuts_state: State<'_, Arc<GlobalShortcutsState>>,
    language: String,
) -> Result<bool, String> {
    ensure_main_window(&window)?;
    let en = i18n::set_language(&language);
    let sc_cfg = shortcuts_state.get_config();
    tray_menu.apply_language(en, &sc_cfg);
    let _ = app.emit("mydevice://language-changed", if en { "en" } else { "id" });
    Ok(en)
}

#[tauri::command]
async fn update_global_shortcuts(
    window: tauri::WebviewWindow,
    app: AppHandle,
    shortcuts_state: State<'_, Arc<GlobalShortcutsState>>,
    tray_menu: State<'_, Arc<TrayMenuState>>,
    config: GlobalShortcutsConfig,
) -> Result<shortcuts::GlobalShortcutsUpdateResult, String> {
    ensure_main_window(&window)?;
    let (normalized, new_bindings) = shortcuts::validate_and_parse_config(&config)?;

    let gs = app.global_shortcut();
    let _ = gs.unregister_all();

    let mut active_bindings = Vec::new();
    let mut registered = Vec::new();
    let mut failed = Vec::new();

    for (sc, action_id) in new_bindings {
        let camel = shortcuts::action_id_to_camel(action_id);
        let shortcut_label = match action_id {
            "toggle_window" => normalized.toggle_window.clone(),
            "toggle_widget" => normalized.toggle_widget.clone(),
            "trim_ram" => normalized.trim_ram.clone(),
            "quick_diagnose" => normalized.quick_diagnose.clone(),
            _ => String::new(),
        };
        match gs.register(sc) {
            Ok(()) => {
                active_bindings.push((sc, action_id));
                registered.push(camel.to_string());
            }
            Err(e) => {
                failed.push(shortcuts::GlobalShortcutFailure {
                    action: camel.to_string(),
                    shortcut: shortcut_label,
                    reason: if i18n::is_en() {
                        format!("Already in use by another app or blocked by Windows ({e})")
                    } else {
                        format!("Sudah dipakai aplikasi lain atau diblokir Windows ({e})")
                    },
                });
            }
        }
    }

    shortcuts_state.set_paused(false);
    shortcuts_state.set_bindings(normalized.clone(), active_bindings);
    tray_menu.apply_language(i18n::is_en(), &normalized);
    Ok(shortcuts::GlobalShortcutsUpdateResult {
        config: normalized,
        registered,
        failed,
    })
}

#[tauri::command]
async fn set_global_shortcuts_paused(
    window: tauri::WebviewWindow,
    app: AppHandle,
    shortcuts_state: State<'_, Arc<GlobalShortcutsState>>,
    paused: bool,
) -> Result<(), String> {
    ensure_main_window(&window)?;
    let was_paused = shortcuts_state.set_paused(paused);
    let gs = app.global_shortcut();
    if paused {
        let _ = gs.unregister_all();
    } else if was_paused {
        let _ = gs.unregister_all();
        for (sc, _) in shortcuts_state.get_bindings() {
            let _ = gs.register(sc);
        }
    }
    Ok(())
}

#[tauri::command]
async fn sync_tray_focus_state(
    window: tauri::WebviewWindow,
    tray_menu: State<'_, Arc<TrayMenuState>>,
    active: bool,
) -> Result<(), String> {
    ensure_main_window(&window)?;
    tray_menu.set_focus_checked(active);
    Ok(())
}

#[tauri::command]
fn send_desktop_notification(
    window: tauri::WebviewWindow,
    app: AppHandle,
    title: String,
    body: String,
) -> Result<(), String> {
    ensure_main_window(&window)?;
    app.notification()
        .builder()
        .title(&title)
        .body(&body)
        .show()
        .map_err(|e| {
            if i18n::is_en() {
                format!("Notification failed: {e}")
            } else {
                format!("Notifikasi gagal: {e}")
            }
        })
}

fn wait_for_previous_instance_if_requested() {
    let args: Vec<String> = std::env::args().collect();
    if let Some(pos) = args.iter().position(|a| a == "--wait-pid") {
        if let Some(pid_str) = args.get(pos + 1) {
            if let Ok(old_pid) = pid_str.parse::<u32>() {
                let target = sysinfo::Pid::from_u32(old_pid);
                if let Ok(mut sys) = sysinfo::System::new() {
                    for _ in 0..40 {
                        sys.refresh_processes_specifics(
                            sysinfo::ProcessesToUpdate::Some(&[target]),
                            true,
                            sysinfo::ProcessRefreshKind::nothing(),
                        );
                        if sys.process(target).is_none() {
                            break;
                        }
                        std::thread::sleep(std::time::Duration::from_millis(100));
                    }
                }
            }
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    wait_for_previous_instance_if_requested();
    let default_sc_cfg = GlobalShortcutsConfig::default();
    let (norm_sc_cfg, default_sc_bindings) =
        shortcuts::validate_and_parse_config(&default_sc_cfg).unwrap_or_else(|_| (GlobalShortcutsConfig::default(), Vec::new()));
    let gs_state = Arc::new(GlobalShortcutsState::new());
    gs_state.set_bindings(norm_sc_cfg.clone(), default_sc_bindings.clone());
    let gs_state_manage = Arc::clone(&gs_state);

    let mut builder = tauri::Builder::default();
    if !cfg!(debug_assertions) {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main_window_internal(app);
        }));
    }

    builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(move |app, sc, event| {
                    if event.state() != ShortcutState::Pressed {
                        return;
                    }
                    let Some(action) = app
                        .try_state::<Arc<GlobalShortcutsState>>()
                        .and_then(|st| if st.is_paused() { None } else { st.action_for(sc) })
                    else {
                        return;
                    };
                    match action {
                        "toggle_window" => toggle_main_window(app),
                        "toggle_widget" => {
                            let handle = app.clone();
                            tauri::async_runtime::spawn(async move {
                                let _ = toggle_widget_internal(&handle);
                            });
                        }
                        "trim_ram" => run_tray_trim_ram_bg(app.clone()),
                        "quick_diagnose" => {
                            show_main_window_internal(app);
                            if let Some(win) = app.get_webview_window("main") {
                                let _ = win.emit("mydevice://open-diagnose", true);
                            }
                        }
                        _ => {}
                    }
                })
                .build(),
        )
        .manage(Arc::new(Mutex::new(MonitorState::new())))
        .manage(Arc::new(TrayTempState::new(true)))
        .manage(Arc::new(TrayMenuState::new()))
        .manage(Arc::new(CloseToTrayState(AtomicBool::new(true))))
        .manage(Arc::new(WidgetConfigState(Mutex::new(WidgetRuntimeConfig::default()))))
        .manage(Arc::new(WidgetPositionState(Mutex::new(None))))
        .manage(gs_state_manage)
        .setup(move |app| {
            // Register default global shortcuts individually (ignore any taken by another app)
            let mut active_bindings = Vec::new();
            for (sc, action_id) in default_sc_bindings {
                if app.global_shortcut().register(sc).is_ok() {
                    active_bindings.push((sc, action_id));
                }
            }
            gs_state.set_bindings(norm_sc_cfg.clone(), active_bindings);

            // Ensure main window explicitly uses the latest bundled icon & emits visibility transitions
            if let Some(win) = app.get_webview_window("main") {
                if let Some(icon) = app.default_window_icon() {
                    let _ = win.set_icon(icon.clone());
                }
                if std::env::args().any(|a| a == "--minimized") {
                    let _ = win.hide();
                    let _ = win.emit("mydevice://visibility", false);
                }
                attach_main_window_handlers(&win);
            }

            let en = i18n::is_en();
            let show_i = MenuItem::with_id(
                app,
                "show",
                format_label_with_shortcut(
                    if en { "Open MyDevice" } else { "Buka MyDevice" },
                    &norm_sc_cfg.toggle_window,
                ),
                true,
                None::<&str>,
            )?;
            let sep1 = PredefinedMenuItem::separator(app)?;
            let diagnose_i = MenuItem::with_id(
                app,
                "quick_diagnose",
                format_label_with_shortcut(
                    if en { "Quick Diagnose" } else { "Diagnosa Cepat" },
                    &norm_sc_cfg.quick_diagnose,
                ),
                true,
                None::<&str>,
            )?;
            let trim_ram_i = MenuItem::with_id(
                app,
                "tray_trim_ram",
                format_label_with_shortcut(
                    if en { "Safe RAM Trim" } else { "Trim RAM Aman" },
                    &norm_sc_cfg.trim_ram,
                ),
                true,
                None::<&str>,
            )?;
            let flush_dns_i = MenuItem::with_id(
                app,
                "tray_flush_dns",
                "Flush DNS Cache",
                true,
                None::<&str>,
            )?;
            let quick_clean_i = MenuItem::with_id(
                app,
                "quick_clean",
                "Quick Clean (%TEMP% + Recycle Bin)",
                true,
                None::<&str>,
            )?;
            let shield_scan_i = MenuItem::with_id(
                app,
                "shield_scan",
                if en {
                    "Run Active Shield Scan"
                } else {
                    "Pindai Active Shield Sekarang"
                },
                true,
                None::<&str>,
            )?;
            let sep2 = PredefinedMenuItem::separator(app)?;
            let widget_i = CheckMenuItem::with_id(
                app,
                "widget",
                format_label_with_shortcut("Mini HUD Widget", &norm_sc_cfg.toggle_widget),
                true,
                false,
                None::<&str>,
            )?;
            let unlock_widget_i = MenuItem::with_id(
                app,
                "unlock_widget",
                if en {
                    "Unlock Widget (Click-Through)"
                } else {
                    "Buka Kunci Widget"
                },
                true,
                None::<&str>,
            )?;
            let focus_mode_i = CheckMenuItem::with_id(
                app,
                "focus_mode",
                if en {
                    "Focus Mode (Mute Alerts)"
                } else {
                    "Focus Mode (Redam Notifikasi)"
                },
                true,
                false,
                None::<&str>,
            )?;
            let mode_temp_i = CheckMenuItem::with_id(
                app,
                "mode_temp",
                if en { "Temperature (°C)" } else { "Suhu (°C)" },
                true,
                true,
                None::<&str>,
            )?;
            let mode_cpu_i = CheckMenuItem::with_id(
                app,
                "mode_cpu",
                if en { "CPU Load (%)" } else { "Beban CPU (%)" },
                true,
                false,
                None::<&str>,
            )?;
            let mode_logo_i = CheckMenuItem::with_id(
                app,
                "mode_logo",
                "Logo MyDevice",
                true,
                false,
                None::<&str>,
            )?;
            let tray_icon_submenu = Submenu::with_id_and_items(
                app,
                "tray_icon_submenu",
                if en { "Taskbar Icon Mode" } else { "Mode Taskbar Icon" },
                true,
                &[&mode_temp_i, &mode_cpu_i, &mode_logo_i],
            )?;
            let sep3 = PredefinedMenuItem::separator(app)?;
            let saver_i = CheckMenuItem::with_id(
                app,
                "plan_saver",
                if en {
                    "Best Efficiency (Power Saver)"
                } else {
                    "Hemat Daya (Best Efficiency)"
                },
                true,
                false,
                None::<&str>,
            )?;
            let balanced_i = CheckMenuItem::with_id(
                app,
                "plan_balanced",
                if en { "Balanced" } else { "Seimbang (Balanced)" },
                true,
                true,
                None::<&str>,
            )?;
            let high_i = CheckMenuItem::with_id(
                app,
                "plan_high",
                if en {
                    "Best Performance"
                } else {
                    "Performa Maks (Best Performance)"
                },
                true,
                false,
                None::<&str>,
            )?;
            let power_submenu = if tools::is_lenovo_oem_fast() {
                let oem_sep = PredefinedMenuItem::separator(app)?;
                let oem_q = MenuItem::with_id(app, "oem_quiet", "OEM Lenovo: Quiet", true, None::<&str>)?;
                let oem_b = MenuItem::with_id(app, "oem_balance", "OEM Lenovo: Balance", true, None::<&str>)?;
                let oem_p = MenuItem::with_id(app, "oem_perf", "OEM Lenovo: Performance", true, None::<&str>)?;
                Submenu::with_id_and_items(
                    app,
                    "power_plan_menu",
                    "Power & Thermal Mode",
                    true,
                    &[&saver_i, &balanced_i, &high_i, &oem_sep, &oem_q, &oem_b, &oem_p],
                )?
            } else {
                Submenu::with_id_and_items(
                    app,
                    "power_plan_menu",
                    "Power & Thermal Mode",
                    true,
                    &[&saver_i, &balanced_i, &high_i],
                )?
            };
            let nav_health_i = MenuItem::with_id(app, "nav_health", "Hardware Health", true, None::<&str>)?;
            let nav_storage_i = MenuItem::with_id(app, "nav_storage", "Storage & Clean", true, None::<&str>)?;
            let nav_security_i = MenuItem::with_id(app, "nav_security", "Security & Active Shield", true, None::<&str>)?;
            let nav_settings_i = MenuItem::with_id(
                app,
                "nav_settings",
                if en { "Settings" } else { "Pengaturan" },
                true,
                None::<&str>,
            )?;
            let nav_submenu = Submenu::with_id_and_items(
                app,
                "nav_submenu",
                if en { "Quick Jump" } else { "Buka Halaman Cepat" },
                true,
                &[&nav_health_i, &nav_storage_i, &nav_security_i, &nav_settings_i],
            )?;
            let sys_defender_i = MenuItem::with_id(app, "sys_defender", "Defender Quick Scan", true, None::<&str>)?;
            let sys_explorer_i = MenuItem::with_id(app, "sys_restart_explorer", "Restart Windows Explorer", true, None::<&str>)?;
            let sys_submenu = Submenu::with_id_and_items(
                app,
                "sys_submenu",
                if en { "System Actions" } else { "Aksi Sistem" },
                true,
                &[&sys_defender_i, &sys_explorer_i],
            )?;
            let sep4 = PredefinedMenuItem::separator(app)?;
            let quit_i = MenuItem::with_id(app, "quit", i18n::tr("Keluar", "Quit"), true, None::<&str>)?;
            if let Ok(mut guard) = app.state::<Arc<TrayMenuState>>().items.lock() {
                *guard = Some(TrayMenuItems {
                    show: show_i.clone(),
                    diagnose: diagnose_i.clone(),
                    trim_ram: trim_ram_i.clone(),
                    flush_dns: flush_dns_i.clone(),
                    quick_clean: quick_clean_i.clone(),
                    shield_scan: shield_scan_i.clone(),
                    widget: widget_i.clone(),
                    unlock_widget: unlock_widget_i.clone(),
                    focus_mode: focus_mode_i.clone(),
                    tray_icon_submenu: tray_icon_submenu.clone(),
                    mode_temp: mode_temp_i.clone(),
                    mode_cpu: mode_cpu_i.clone(),
                    mode_logo: mode_logo_i.clone(),
                    power_submenu: power_submenu.clone(),
                    plan_saver: saver_i.clone(),
                    plan_balanced: balanced_i.clone(),
                    plan_high: high_i.clone(),
                    nav_submenu: nav_submenu.clone(),
                    nav_health: nav_health_i.clone(),
                    nav_storage: nav_storage_i.clone(),
                    nav_security: nav_security_i.clone(),
                    nav_settings: nav_settings_i.clone(),
                    sys_submenu: sys_submenu.clone(),
                    sys_defender: sys_defender_i.clone(),
                    sys_restart_explorer: sys_explorer_i.clone(),
                    quit: quit_i.clone(),
                });
            }
            let menu = Menu::with_items(
                app,
                &[
                    &show_i,
                    &sep1,
                    &diagnose_i,
                    &trim_ram_i,
                    &flush_dns_i,
                    &quick_clean_i,
                    &shield_scan_i,
                    &sep2,
                    &widget_i,
                    &unlock_widget_i,
                    &focus_mode_i,
                    &tray_icon_submenu,
                    &sep3,
                    &power_submenu,
                    &nav_submenu,
                    &sys_submenu,
                    &sep4,
                    &quit_i,
                ],
            )?;

            let mut tray_builder = TrayIconBuilder::with_id("main_tray")
                .menu(&menu)
                .tooltip("MyDevice — Monitor, Cleaner & Security")
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => show_main_window_internal(app),
                    "quick_diagnose" => {
                        show_main_window_internal(app);
                        if let Some(win) = app.get_webview_window("main") {
                            let _ = win.emit("mydevice://open-diagnose", true);
                        }
                    }
                    "tray_trim_ram" => run_tray_trim_ram_bg(app.clone()),
                    "tray_flush_dns" => {
                        let handle = app.clone();
                        std::thread::spawn(move || {
                            let body = match tools::run_quick_action("flush_dns") {
                                Ok(res) => res.message,
                                Err(err) => err,
                            };
                            let _ = handle
                                .notification()
                                .builder()
                                .title("MyDevice DNS")
                                .body(body)
                                .show();
                        });
                    }
                    "quick_clean" => {
                        let handle = app.clone();
                        std::thread::spawn(move || {
                            let res = storage::execute_clean(vec![
                                "user_temp".to_string(),
                                "recycle_bin".to_string(),
                            ]);
                            let mb = res.freed_bytes as f64 / 1_048_576.0;
                            let body = if i18n::is_en() {
                                format!(
                                    "Quick Clean finished: {:.1} MB freed ({} files removed).",
                                    mb, res.deleted_files
                                )
                            } else {
                                format!(
                                    "Quick Clean selesai: {:.1} MB dibebaskan ({} file dihapus).",
                                    mb, res.deleted_files
                                )
                            };
                            let _ = handle
                                .notification()
                                .builder()
                                .title("MyDevice Quick Clean")
                                .body(body)
                                .show();
                        });
                    }
                    "shield_scan" => {
                        let handle = app.clone();
                        let mon = Arc::clone(app.state::<Arc<Mutex<MonitorState>>>().inner());
                        std::thread::spawn(move || {
                            let cfg = ActiveShieldConfig {
                                lolbins_guard: true,
                                outbound_c2_guard: true,
                                hosts_persistence_guard: true,
                                arp_mitm_guard: true,
                                whitelist: Vec::new(),
                                trusted_scripts: Vec::new(),
                            };
                            let body = match active_shield::run_active_shield_scan(&mon, &cfg, true) {
                                Ok(res) => {
                                    let _ = handle.emit("mydevice://tray-shield-scan", res.alerts.len());
                                    if res.alerts.is_empty() {
                                        if i18n::is_en() {
                                            format!(
                                                "Clean ({} ms, {} processes scanned).",
                                                res.scan_duration_ms, res.scanned_processes
                                            )
                                        } else {
                                            format!(
                                                "Aman ({} ms, {} proses dipindai).",
                                                res.scan_duration_ms, res.scanned_processes
                                            )
                                        }
                                    } else if i18n::is_en() {
                                        format!(
                                            "{} finding(s) detected ({} ms). Open Security → Active Shield.",
                                            res.alerts.len(),
                                            res.scan_duration_ms
                                        )
                                    } else {
                                        format!(
                                            "Ditemukan {} temuan ({} ms). Buka Security → Active Shield.",
                                            res.alerts.len(),
                                            res.scan_duration_ms
                                        )
                                    }
                                }
                                Err(err) => err,
                            };
                            let _ = handle
                                .notification()
                                .builder()
                                .title("MyDevice Active Shield")
                                .body(body)
                                .show();
                        });
                    }
                    "widget" => {
                        let handle = app.clone();
                        tauri::async_runtime::spawn(async move {
                            let _ = toggle_widget_internal(&handle);
                        });
                    }
                    "unlock_widget" => {
                        if let Some(cfg_state) = app.try_state::<Arc<WidgetConfigState>>() {
                            let updated = if let Ok(mut g) = cfg_state.0.lock() {
                                g.click_through = false;
                                Some(g.clone())
                            } else {
                                None
                            };
                            if let Some(win) = app.get_webview_window("widget") {
                                let _ = win.set_ignore_cursor_events(false);
                                if let Some(ref cfg) = updated {
                                    let _ = win.emit("mydevice://widget-config", cfg);
                                }
                            }
                            let _ = app.emit("mydevice://widget-clickthrough-changed", false);
                        }
                    }
                    "focus_mode" => {
                        let _ = app.emit("mydevice://tray-focus-toggle", true);
                    }
                    "mode_temp" | "mode_cpu" | "mode_logo" => {
                        let next_mode = match event.id.as_ref() {
                            "mode_cpu" => TrayIconMode::Cpu,
                            "mode_logo" => TrayIconMode::Logo,
                            _ => TrayIconMode::Temp,
                        };
                        let mode_str = match next_mode {
                            TrayIconMode::Temp => "temp",
                            TrayIconMode::Cpu => "cpu",
                            TrayIconMode::Logo => "logo",
                        };
                        let handle = app.clone();
                        let tray_st = Arc::clone(app.state::<Arc<TrayTempState>>().inner());
                        tray_st.set_mode(next_mode);
                        if let Some(tm) = app.try_state::<Arc<TrayMenuState>>() {
                            tm.set_tray_mode_checked(next_mode);
                        }
                        let _ = app.emit("mydevice://tray-icon-mode-changed", mode_str);
                        let _ = app.emit("mydevice://tray-temp-changed", next_mode != TrayIconMode::Logo);
                        let mon = Arc::clone(app.state::<Arc<Mutex<MonitorState>>>().inner());
                        std::thread::spawn(move || {
                            if let Ok(metric) = monitor::sample_tray_live_metric(&mon) {
                                apply_tray_live_metric(&handle, &tray_st, &metric, true);
                            }
                        });
                    }
                    "plan_balanced" | "plan_saver" | "plan_high" => {
                        let (guid, plan_key, label_id, label_en) = match event.id.as_ref() {
                            "plan_saver" => (
                                "a1841308-3541-4fab-bc81-f71556f20b4a",
                                "saver",
                                "Hemat Daya (Best Efficiency)",
                                "Best Efficiency",
                            ),
                            "plan_high" => (
                                "8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c",
                                "high",
                                "Performa Maks (Best Performance)",
                                "Best Performance",
                            ),
                            _ => (
                                "381b4222-f694-41f0-9685-ff5bb260df2e",
                                "balanced",
                                "Seimbang (Balanced)",
                                "Balanced",
                            ),
                        };
                        let handle = app.clone();
                        std::thread::spawn(move || {
                            let body = match tools::set_power_plan(guid) {
                                Ok(_) => {
                                    if let Some(tm) = handle.try_state::<Arc<TrayMenuState>>() {
                                        tm.set_power_checked(plan_key);
                                    }
                                    if i18n::is_en() {
                                        format!("Power Mode switched to {label_en}.")
                                    } else {
                                        format!("Mode daya diganti ke {label_id}.")
                                    }
                                }
                                Err(err) => err,
                            };
                            let _ = handle
                                .notification()
                                .builder()
                                .title("MyDevice Power Mode")
                                .body(body)
                                .show();
                        });
                    }
                    "oem_quiet" | "oem_balance" | "oem_perf" => {
                        let mode_id = match event.id.as_ref() {
                            "oem_quiet" => 1u32,
                            "oem_perf" => 3u32,
                            _ => 2u32,
                        };
                        let handle = app.clone();
                        std::thread::spawn(move || {
                            let body = match tools::set_oem_thermal_mode(mode_id) {
                                Ok(msg) => msg,
                                Err(err) => err,
                            };
                            let _ = handle
                                .notification()
                                .builder()
                                .title("MyDevice Thermal Mode")
                                .body(body)
                                .show();
                        });
                    }
                    "nav_health" => {
                        show_main_window_internal(app);
                        let _ = app.emit("mydevice://navigate", "health");
                    }
                    "nav_storage" => {
                        show_main_window_internal(app);
                        let _ = app.emit("mydevice://navigate", "storage");
                    }
                    "nav_security" => {
                        show_main_window_internal(app);
                        let _ = app.emit("mydevice://navigate", "security");
                    }
                    "nav_settings" => {
                        show_main_window_internal(app);
                        let _ = app.emit("mydevice://navigate", "settings");
                    }
                    "sys_defender" => {
                        let handle = app.clone();
                        std::thread::spawn(move || {
                            let body = match tools::run_quick_action("defender_quick_scan") {
                                Ok(res) => res.message,
                                Err(err) => err,
                            };
                            let _ = handle
                                .notification()
                                .builder()
                                .title("MyDevice Security")
                                .body(body)
                                .show();
                        });
                    }
                    "sys_restart_explorer" => {
                        let handle = app.clone();
                        std::thread::spawn(move || {
                            let body = match tools::run_quick_action("restart_explorer") {
                                Ok(res) => res.message,
                                Err(err) => err,
                            };
                            let _ = handle
                                .notification()
                                .builder()
                                .title("MyDevice System")
                                .body(body)
                                .show();
                        });
                    }
                    "quit" => {
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        let app = tray.app_handle();
                        show_main_window_internal(app);
                    }
                });

            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }

            let _tray = tray_builder.build(app)?;

            // Continuous ultra-lightweight native background loop (runs every 3s even when minimized to tray)
            let bg_handle = app.handle().clone();
            let bg_mon = Arc::clone(app.state::<Arc<Mutex<MonitorState>>>().inner());
            let bg_tray = Arc::clone(app.state::<Arc<TrayTempState>>().inner());
            let _ = std::thread::Builder::new()
                .name("mydevice-tray-temp".to_string())
                .spawn(move || {
                    // Initial quick update right after launch
                    std::thread::sleep(std::time::Duration::from_millis(650));
                    loop {
                        if let Ok(metric) = monitor::sample_tray_live_metric(&bg_mon) {
                            apply_tray_live_metric(&bg_handle, &bg_tray, &metric, false);
                        }
                        std::thread::sleep(std::time::Duration::from_secs(3));
                    }
                });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_system_snapshot,
            set_tray_temp_mode,
            set_tray_icon_mode,
            get_tray_temp_mode,
            set_close_to_tray,
            configure_widget,
            snap_widget_position,
            set_widget_layer_from_widget,
            get_widget_config,
            get_processes,
            kill_process,
            kill_app_by_name,
            trim_ram,
            get_app_bandwidth,
            get_telemetry_history,
            clear_telemetry_history,
            scan_cleaner,
            scan_quick_cleaner_bytes,
            run_cleaner,
            analyze_storage,
            find_duplicates,
            scan_dev_junk,
            get_installed_apps,
            uninstall_app,
            move_to_trash,
            run_security_audit,
            get_startup_items,
            set_startup_item_enabled,
            delete_startup_item,
            get_network_connections,
            scan_suspicious_processes,
            get_scheduled_tasks,
            set_scheduled_task_enabled,
            get_privacy_access,
            get_network_diagnostics,
            get_system_events,
            scan_file_security,
            run_defender_custom_scan,
            run_defender_signature_update,
            save_vt_api_key,
            has_vt_api_key,
            clear_vt_api_key,
            list_firewall_blocks,
            block_app_firewall,
            unblock_app_firewall,
            scan_lan_devices,
            get_privacy_tweaks,
            set_privacy_tweak,
            restore_privacy_defaults,
            apply_all_privacy_tweaks,
            check_github_updates,
            get_github_community_stats,
            get_hardware_spec,
            get_disk_health,
            get_ram_health,
            get_power_plans,
            set_power_plan,
            get_oem_thermal_mode,
            set_oem_thermal_mode,
            run_active_shield_scan,
            get_device_driver_health,
            get_autostart,
            set_autostart,
            export_health_report,
            get_battery_health,
            get_thermal_gpu_health,
            get_stability_report,
            open_in_explorer,
            run_quick_action,
            get_user_home,
            hide_to_tray,
            trim_app_memory,
            toggle_widget,
            set_widget_visible,
            is_widget_visible,
            show_main_window,
            send_desktop_notification,
            set_app_language,
            update_global_shortcuts,
            set_global_shortcuts_paused,
            sync_tray_focus_state,
            run_quick_diagnostics,
            find_running_matching_app,
            find_file_locks,
            check_winget_updates,
            upgrade_winget_app,
            inspect_hosts_file,
            clean_suspicious_hosts,
            get_dns_status,
            apply_dns_preset,
            get_wake_locks
        ])
        .run(tauri::generate_context!())
        .expect("error while running MyDevice application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_tray_icon_modes() {
        assert_eq!(parse_tray_icon_mode("temp"), TrayIconMode::Temp);
        assert_eq!(parse_tray_icon_mode("TEMPERATURE"), TrayIconMode::Temp);
        assert_eq!(parse_tray_icon_mode("cpu"), TrayIconMode::Cpu);
        assert_eq!(parse_tray_icon_mode("logo"), TrayIconMode::Logo);
        assert_eq!(parse_tray_icon_mode("default"), TrayIconMode::Logo);
        assert_eq!(parse_tray_icon_mode("unknown"), TrayIconMode::Temp);
    }

    #[test]
    fn returns_expected_widget_dimensions() {
        assert_eq!(widget_dimensions_for_style("pill"), (476.0, 48.0));
        assert_eq!(widget_dimensions_for_style("classic"), (332.0, 186.0));
        assert_eq!(widget_dimensions_for_style("gamer"), (352.0, 228.0));
        assert_eq!(widget_dimensions_for_style("power"), (326.0, 204.0));
        assert_eq!(widget_dimensions_for_style("clock"), (320.0, 156.0));
        assert_eq!(widget_dimensions_for_style("gauges"), (368.0, 178.0));
        assert_eq!(widget_dimensions_for_style("net"), (336.0, 198.0));
        assert_eq!(widget_dimensions_for_style("vertical"), (184.0, 324.0));
        assert_eq!(widget_dimensions_for_style("other"), (332.0, 186.0));
        assert_eq!(scaled_widget_dimensions("clock", 115), (368.0, 179.0));
        assert_eq!(scaled_widget_dimensions("clock", 50), (256.0, 125.0));
    }

    #[test]
    fn tray_menu_state_is_non_blocking_before_init() {
        let state = TrayMenuState::new();
        assert!(state.snapshot_items().is_none());
        let sc = GlobalShortcutsConfig::default();
        state.apply_language(true, &sc);
        state.set_widget_checked(true);
        state.set_focus_checked(true);
        state.set_tray_mode_checked(TrayIconMode::Temp);
        state.set_power_checked("balanced");
    }
}
