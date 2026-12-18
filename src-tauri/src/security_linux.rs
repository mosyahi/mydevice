//! Linux (stub skeleton) implementation of the security & network audit backend.
//! The Windows implementation lives in `security.rs`.

use crate::models::{
    AppBandwidthEntry, FileSecurityReport, FirewallRuleItem, LanDevice, NetworkConnection,
    NetworkDiagnostics, PrivacyAccessEntry, ScheduledTaskItem, SecurityAuditReport, StartupItem,
    SuspiciousProcess, SystemEventItem,
};
use crate::monitor::MonitorState;
use std::sync::Mutex;

pub fn run_security_audit() -> SecurityAuditReport {
    SecurityAuditReport {
        score: 0,
        is_admin: false,
        checked_at: String::new(),
        checks: Vec::new(),
    }
}

pub fn list_startup_items() -> Vec<StartupItem> {
    Vec::new()
}

pub fn remove_startup_item(_id: &str) -> Result<String, String> {
    Err("Belum diimplementasikan di Linux.".into())
}

pub fn list_network_connections(
    _state: &Mutex<MonitorState>,
) -> Result<Vec<NetworkConnection>, String> {
    Ok(Vec::new())
}

pub fn get_app_bandwidth(
    _state: &Mutex<MonitorState>,
) -> Result<Vec<AppBandwidthEntry>, String> {
    Ok(Vec::new())
}

pub fn scan_suspicious_processes(
    _state: &Mutex<MonitorState>,
) -> Result<Vec<SuspiciousProcess>, String> {
    Ok(Vec::new())
}

pub fn list_scheduled_tasks() -> Result<Vec<ScheduledTaskItem>, String> {
    Ok(Vec::new())
}

pub fn list_privacy_access(_state: &Mutex<MonitorState>) -> Vec<PrivacyAccessEntry> {
    Vec::new()
}

pub fn get_network_diagnostics() -> NetworkDiagnostics {
    NetworkDiagnostics {
        wifi_connected: false,
        ssid: String::new(),
        signal_percent: None,
        radio_type: String::new(),
        rx_mbps: String::new(),
        tx_mbps: String::new(),
        gateway: String::new(),
        dns_servers: Vec::new(),
        ping_cloudflare_ms: None,
        ping_google_ms: None,
    }
}

pub fn list_system_events() -> Result<Vec<SystemEventItem>, String> {
    Ok(Vec::new())
}

pub async fn inspect_file_security(
    _path_str: String,
    _vt_api_key: Option<String>,
) -> Result<FileSecurityReport, String> {
    Err("Belum diimplementasikan di Linux.".into())
}

pub fn list_firewall_blocks() -> Result<Vec<FirewallRuleItem>, String> {
    Ok(Vec::new())
}

pub fn block_app_firewall(_exe_path: &str) -> Result<String, String> {
    Err("Belum diimplementasikan di Linux.".into())
}

pub fn unblock_app_firewall(_display_name: &str) -> Result<String, String> {
    Err("Belum diimplementasikan di Linux.".into())
}

pub fn scan_lan_devices() -> Result<Vec<LanDevice>, String> {
    Ok(Vec::new())
}
