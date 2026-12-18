//! Linux (stub skeleton) implementation of the system tools backend.
//! The Windows implementation lives in `tools.rs`.

use crate::models::{
    ActionResponse, BatteryHealthReport, DiskHealthInfo, GithubCommunityStats, HardwareSpec,
    PowerPlanInfo, PrivacyTweakItem, UpdateCheckResult, WakeLockReport,
};
use crate::monitor::MonitorState;
use std::sync::Mutex;

pub fn get_hardware_spec() -> Result<HardwareSpec, String> {
    Err("Belum diimplementasikan di Linux.".into())
}

pub fn get_disk_health() -> Result<Vec<DiskHealthInfo>, String> {
    Ok(Vec::new())
}

pub fn get_power_plans() -> Result<Vec<PowerPlanInfo>, String> {
    Ok(Vec::new())
}

pub fn set_power_plan(_guid: &str) -> Result<String, String> {
    Err("Belum diimplementasikan di Linux.".into())
}

pub fn get_autostart_enabled() -> bool {
    false
}

pub fn set_autostart_enabled(_enabled: bool) -> Result<String, String> {
    Err("Belum diimplementasikan di Linux.".into())
}

pub fn export_health_report(_state: &Mutex<MonitorState>) -> Result<String, String> {
    Err("Belum diimplementasikan di Linux.".into())
}

pub fn get_battery_health() -> Result<BatteryHealthReport, String> {
    Ok(BatteryHealthReport {
        has_battery: false,
        name: String::new(),
        status: String::new(),
        charge_percent: 0,
        design_capacity_mwh: None,
        full_charge_capacity_mwh: None,
        health_percent: None,
        cycle_count: None,
        power_plan: String::new(),
        discharge_rate_mw: None,
        charge_rate_mw: None,
        voltage_mv: None,
        remaining_capacity_mwh: None,
        power_watts: None,
        drain_level: String::new(),
    })
}

pub fn get_wake_locks() -> WakeLockReport {
    WakeLockReport {
        is_admin: false,
        requires_admin: false,
        active_count: 0,
        elapsed_ms: 0,
        message: String::new(),
        entries: Vec::new(),
    }
}

pub fn get_privacy_tweaks() -> Vec<PrivacyTweakItem> {
    Vec::new()
}

pub fn set_privacy_tweak(_id: &str, _harden: bool) -> Result<String, String> {
    Err("Pengaturan privasi Registry Windows tidak tersedia di Linux.".into())
}

pub fn restore_privacy_defaults() -> Result<String, String> {
    Err("Pengaturan privasi Registry Windows tidak tersedia di Linux.".into())
}

pub async fn check_github_updates() -> Result<UpdateCheckResult, String> {
    Err("Belum diimplementasikan di Linux.".into())
}

pub async fn get_github_community_stats() -> Result<GithubCommunityStats, String> {
    Err("Belum diimplementasikan di Linux.".into())
}

pub fn open_path_in_explorer(path_str: &str) -> Result<String, String> {
    crate::win_telemetry::shell_execute_open(path_str)?;
    Ok(format!("Membuka {} di file manager.", path_str))
}

pub fn run_quick_action(_action: &str) -> Result<ActionResponse, String> {
    Err("Belum diimplementasikan di Linux.".into())
}
