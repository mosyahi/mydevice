use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GpuMetric {
    pub name: String,
    pub utilization_percent: Option<f32>,
    pub memory_used_mb: Option<u64>,
    pub memory_total_mb: Option<u64>,
    pub temperature_c: Option<f32>,
    pub source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemSnapshot {
    pub timestamp: i64,
    pub hostname: String,
    pub os_version: String,
    pub kernel_version: String,
    pub uptime_secs: u64,
    pub username: String,
    pub is_admin: bool,
    pub cpu_brand: String,
    pub cpu_usage: f32,
    pub cpu_frequency_mhz: u64,
    pub cpu_cores: Vec<f32>,
    pub physical_cores: usize,
    pub memory_total: u64,
    pub memory_used: u64,
    pub memory_available: u64,
    pub memory_percent: f32,
    pub swap_total: u64,
    pub swap_used: u64,
    pub disks: Vec<DiskEntry>,
    pub disk_read_bytes_per_sec: u64,
    pub disk_write_bytes_per_sec: u64,
    pub net_rx_bytes_per_sec: u64,
    pub net_tx_bytes_per_sec: u64,
    pub net_total_rx: u64,
    pub net_total_tx: u64,
    pub process_count: usize,
    pub battery: Option<BatteryQuickInfo>,
    pub gpu: Option<GpuMetric>,
    pub temperatures: Vec<TempReading>,
    pub top_processes: Vec<ProcessEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskEntry {
    pub name: String,
    pub mount_point: String,
    pub file_system: String,
    pub kind: String,
    pub total_space: u64,
    pub available_space: u64,
    pub used_space: u64,
    pub used_percent: f32,
    pub is_removable: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatteryQuickInfo {
    pub percent: u8,
    pub status: String,
    pub is_charging: bool,
    pub estimated_minutes: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TempReading {
    pub label: String,
    pub celsius: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessEntry {
    pub pid: u32,
    pub parent_pid: Option<u32>,
    pub name: String,
    pub cpu_usage: f32,
    pub memory_bytes: u64,
    pub disk_read_bytes: u64,
    pub disk_written_bytes: u64,
    pub exe_path: String,
    pub status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanerCategory {
    pub id: String,
    pub name: String,
    pub description: String,
    pub paths: Vec<String>,
    pub size_bytes: u64,
    pub file_count: usize,
    pub requires_admin: bool,
    pub risk_level: String,
    pub group: String, // "system" | "developer"
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanResult {
    pub freed_bytes: u64,
    pub deleted_files: usize,
    pub skipped_files: usize,
    pub details: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageEntry {
    pub name: String,
    pub path: String,
    pub size_bytes: u64,
    pub file_count: usize,
    pub is_dir: bool,
    pub percent: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageAnalysis {
    pub root_path: String,
    pub total_bytes: u64,
    pub total_files: usize,
    pub total_dirs: usize,
    pub elapsed_ms: u128,
    pub top_children: Vec<StorageEntry>,
    pub largest_files: Vec<StorageEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateGroup {
    pub hash: String,
    pub file_size: u64,
    pub wasted_bytes: u64,
    pub files: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateScanResult {
    pub root_path: String,
    pub scanned_files: usize,
    pub total_wasted_bytes: u64,
    pub elapsed_ms: u128,
    pub groups: Vec<DuplicateGroup>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DevJunkItem {
    pub path: String,
    pub project_name: String,
    pub kind: String, // "node_modules" | "target" | ".venv" | ".next" | "dist"
    pub size_bytes: u64,
    pub modified_days_ago: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DevJunkScanResult {
    pub root_path: String,
    pub total_bytes: u64,
    pub elapsed_ms: u128,
    pub items: Vec<DevJunkItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledApp {
    pub name: String,
    pub publisher: String,
    pub version: String,
    pub install_date: String,
    pub size_kb: u64,
    pub uninstall_string: String,
    pub install_location: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SecurityCheckItem {
    pub id: String,
    pub title: String,
    pub status: String, // "ok" | "warning" | "critical" | "unknown"
    pub summary: String,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SecurityAuditReport {
    pub score: u8,
    pub is_admin: bool,
    pub checked_at: String,
    pub checks: Vec<SecurityCheckItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartupItem {
    pub id: String,
    pub name: String,
    pub command: String,
    pub location: String,
    pub scope: String,
    pub can_delete: bool,
    pub impact: String,        // "High" | "Medium" | "Low"
    pub impact_reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NetworkConnection {
    pub protocol: String,
    pub local_address: String,
    pub local_port: String,
    pub remote_address: String,
    pub remote_port: String,
    pub state: String,
    pub pid: u32,
    pub process_name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SuspiciousProcess {
    pub pid: u32,
    pub name: String,
    pub exe_path: String,
    pub risk_level: String, // "high" | "medium"
    pub reasons: Vec<String>,
    pub signature_status: String,
    pub has_external_connection: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScheduledTaskItem {
    pub name: String,
    pub task_path: String,
    pub state: String,
    pub execute: String,
    pub arguments: String,
    pub author: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrivacyAccessEntry {
    pub device: String, // "Camera" | "Microphone"
    pub app_name: String,
    pub app_path: String,
    pub is_active_now: bool,
    pub last_used_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NetworkDiagnostics {
    pub wifi_connected: bool,
    pub ssid: String,
    pub signal_percent: Option<u8>,
    pub radio_type: String,
    pub rx_mbps: String,
    pub tx_mbps: String,
    pub gateway: String,
    pub dns_servers: Vec<String>,
    pub ping_cloudflare_ms: Option<u32>,
    pub ping_google_ms: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemEventItem {
    pub time: String,
    pub log_name: String,
    pub level: String,
    pub provider: String,
    pub event_id: u32,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileSecurityReport {
    pub path: String,
    pub file_name: String,
    pub size_bytes: u64,
    pub md5: String,
    pub sha1: String,
    pub sha256: String,
    pub blake3: String,
    pub signature_status: String,
    pub signer: string_alias::Str,
    pub virustotal_url: String,
    pub vt_result: Option<VirusTotalSummary>,
}

mod string_alias {
    pub type Str = String;
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VirusTotalSummary {
    pub found: bool,
    pub malicious: u64,
    pub suspicious: u64,
    pub harmless: u64,
    pub undetected: u64,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HardwareSpec {
    pub computer_name: String,
    pub manufacturer: String,
    pub model: String,
    pub cpu: String,
    pub gpu: Vec<String>,
    pub motherboard: String,
    pub bios: String,
    pub ram_summary: String,
    pub os_name: String,
    pub os_build: String,
    pub ipv4_addresses: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskHealthInfo {
    pub friendly_name: String,
    pub media_type: String,
    pub bus_type: String,
    pub health_status: String,
    pub size_gb: f64,
    pub temperature_c: Option<i32>,
    pub wear_percent: Option<u32>,
    pub power_on_hours: Option<u64>,
    pub read_errors: Option<u64>,
    pub write_errors: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PowerPlanInfo {
    pub guid: String,
    pub name: String,
    pub is_active: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatteryHealthReport {
    pub has_battery: bool,
    pub name: String,
    pub status: String,
    pub charge_percent: u8,
    pub design_capacity_mwh: Option<u64>,
    pub full_charge_capacity_mwh: Option<u64>,
    pub health_percent: Option<f32>,
    pub cycle_count: Option<u32>,
    pub power_plan: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActionResponse {
    pub ok: bool,
    pub message: String,
    pub output: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FirewallRuleItem {
    pub display_name: String,
    pub program: String,
    pub direction: String,
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LanDevice {
    pub ip: String,
    pub mac: String,
    pub entry_type: String,
    pub interface_ip: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrivacyTweakItem {
    pub id: String,
    pub title: String,
    pub description: String,
    pub is_hardened: bool,
    pub status_label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub current_version: String,
    pub latest_version: String,
    pub has_update: bool,
    pub release_url: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RamTrimResult {
    pub freed_bytes: u64,
    pub trimmed_processes: usize,
    pub before_percent: f32,
    pub after_percent: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppBandwidthEntry {
    pub name: String,
    pub exe_path: String,
    pub pids: Vec<u32>,
    pub active_connections: usize,
    pub bytes_per_sec: u64,
    pub total_bytes: u64,
    pub remote_hosts: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryPoint {
    pub timestamp: i64,
    pub cpu_percent: f32,
    pub ram_percent: f32,
    pub gpu_percent: f32,
    pub net_bytes_per_sec: u64,
    pub disk_bytes_per_sec: u64,
}
