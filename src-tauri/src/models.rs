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
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub can_toggle: bool,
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
    #[serde(default)]
    pub cpu_cores: Option<u32>,
    #[serde(default)]
    pub cpu_threads: Option<u32>,
    #[serde(default)]
    pub cpu_base_mhz: Option<u32>,
    #[serde(default)]
    pub cpu_l2_kb: Option<u32>,
    #[serde(default)]
    pub cpu_l3_kb: Option<u32>,
    #[serde(default)]
    pub cpu_socket: String,
    #[serde(default)]
    pub virtualization_enabled: Option<bool>,
    #[serde(default)]
    pub bios_release_date: String,
    #[serde(default)]
    pub serial_number: String,
    #[serde(default)]
    pub boot_mode: String,
    #[serde(default)]
    pub secure_boot: Option<bool>,
    #[serde(default)]
    pub tpm_present: Option<bool>,
    #[serde(default)]
    pub os_display_version: String,
    #[serde(default)]
    pub os_install_date: String,
    #[serde(default)]
    pub ram_max_capacity_gb: Option<f64>,
    #[serde(default)]
    pub ram_slots_total: Option<u32>,
    #[serde(default)]
    pub ram_slots_used: u32,
    #[serde(default)]
    pub mac_addresses: Vec<String>,
    #[serde(default)]
    pub audio_devices: Vec<String>,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WidgetMetricsConfig {
    #[serde(default = "default_true")]
    pub cpu: bool,
    #[serde(default = "default_true")]
    pub ram: bool,
    #[serde(default = "default_true")]
    pub gpu: bool,
    #[serde(default = "default_true")]
    pub temp: bool,
    #[serde(default = "default_true")]
    pub net: bool,
    #[serde(default = "default_true")]
    pub disk: bool,
    #[serde(default = "default_true")]
    pub bat: bool,
}

impl Default for WidgetMetricsConfig {
    fn default() -> Self {
        Self {
            cpu: true,
            ram: true,
            gpu: true,
            temp: true,
            net: true,
            disk: true,
            bat: true,
        }
    }
}

fn default_widget_layer() -> String {
    "desktop".to_string()
}

fn default_widget_scale() -> u8 {
    100
}

fn default_surface_preset() -> String {
    "default".to_string()
}

fn default_ui_radius() -> String {
    "standard".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WidgetRuntimeConfig {
    pub style: String,
    pub opacity: u8,
    pub always_on_top: bool,
    pub click_through: bool,
    pub temp_unit: String,
    pub theme: String,
    pub light_mode: bool,
    pub language: String,
    #[serde(default)]
    pub metrics: WidgetMetricsConfig,
    #[serde(default)]
    pub privacy_mask: bool,
    #[serde(default = "default_widget_layer")]
    pub layer: String,
    #[serde(default)]
    pub lock_position: bool,
    #[serde(default = "default_widget_scale")]
    pub scale: u8,
    #[serde(default = "default_true")]
    pub show_header: bool,
    #[serde(default)]
    pub custom_accent_hex: Option<String>,
    #[serde(default = "default_surface_preset")]
    pub surface_preset: String,
    #[serde(default = "default_ui_radius")]
    pub ui_radius: String,
}

impl Default for WidgetRuntimeConfig {
    fn default() -> Self {
        Self {
            style: "classic".to_string(),
            opacity: 94,
            always_on_top: false,
            click_through: false,
            temp_unit: "C".to_string(),
            theme: "cyan".to_string(),
            light_mode: false,
            language: "id".to_string(),
            metrics: WidgetMetricsConfig::default(),
            privacy_mask: false,
            layer: "desktop".to_string(),
            lock_position: false,
            scale: 100,
            show_header: true,
            custom_accent_hex: None,
            surface_preset: "default".to_string(),
            ui_radius: "standard".to_string(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SmartAttributeItem {
    pub id: String,
    pub name: String,
    pub value: String,
    pub threshold: String,
    pub status: String, // "ok" | "warn" | "bad" | "info"
    pub hint_id: String,
    pub hint_en: String,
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
    #[serde(default)]
    pub total_bytes_written: Option<u64>,
    #[serde(default)]
    pub total_bytes_read: Option<u64>,
    #[serde(default)]
    pub available_spare_percent: Option<u8>,
    #[serde(default)]
    pub unsafe_shutdowns: Option<u64>,
    #[serde(default)]
    pub media_errors: Option<u64>,
    #[serde(default)]
    pub trim_enabled: Option<bool>,
    #[serde(default)]
    pub health_percent: Option<u8>,
    #[serde(default)]
    pub data_source: String,
    #[serde(default)]
    pub firmware_version: Option<String>,
    #[serde(default)]
    pub serial_number: Option<String>,
    #[serde(default)]
    pub power_cycles: Option<u64>,
    #[serde(default)]
    pub available_spare_threshold: Option<u8>,
    #[serde(default)]
    pub critical_warning: Option<u8>,
    #[serde(default)]
    pub reallocated_sectors: Option<u64>,
    #[serde(default)]
    pub pending_sectors: Option<u64>,
    #[serde(default)]
    pub uncorrectable_sectors: Option<u64>,
    #[serde(default)]
    pub smart_attributes: Vec<SmartAttributeItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PowerPlanInfo {
    pub guid: String,
    pub name: String,
    pub is_active: bool,
    #[serde(default)]
    pub kind: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OemThermalOption {
    pub id: u32,
    pub label: String,
    pub subtitle: String,
    pub accent: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OemThermalState {
    pub vendor: String,
    pub model_hint: String,
    pub active_mode_id: u32,
    pub requires_admin: bool,
    pub modes: Vec<OemThermalOption>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatteryWearPoint {
    pub date: String,
    pub health_percent: f32,
    pub full_charge_mwh: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceDriverIssue {
    pub name: String,
    pub device_class: String,
    pub manufacturer: String,
    pub error_code: u32,
    pub error_summary: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceDriverHealthReport {
    pub total_devices: usize,
    pub error_count: usize,
    pub issues: Vec<DeviceDriverIssue>,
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
    #[serde(default)]
    pub discharge_rate_mw: Option<u32>,
    #[serde(default)]
    pub charge_rate_mw: Option<u32>,
    #[serde(default)]
    pub voltage_mv: Option<u32>,
    #[serde(default)]
    pub remaining_capacity_mwh: Option<u64>,
    #[serde(default)]
    pub power_watts: Option<f32>,
    #[serde(default)]
    pub drain_level: String,
    #[serde(default)]
    pub wear_history: Vec<BatteryWearPoint>,
    #[serde(default)]
    pub manufacturer: Option<String>,
    #[serde(default)]
    pub chemistry: Option<String>,
    #[serde(default)]
    pub serial_number: Option<String>,
    #[serde(default)]
    pub design_voltage_mv: Option<u32>,
    #[serde(default)]
    pub estimated_runtime_mins: Option<u32>,
    #[serde(default)]
    pub capacity_loss_mwh: Option<u64>,
    #[serde(default)]
    pub data_source: String,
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
    #[serde(default)]
    pub category: String,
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
pub struct GithubCommunityStats {
    pub total_downloads: u64,
    pub latest_release_downloads: u64,
    pub latest_tag: String,
    pub releases_count: usize,
    pub stars: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RamSlotInfo {
    pub device_locator: String,
    pub capacity_bytes: u64,
    pub speed_mhz: Option<u32>,
    pub memory_type: String,
    pub form_factor: String,
    pub manufacturer: String,
    pub part_number: String,
    pub voltage_mv: Option<u32>,
    #[serde(default)]
    pub max_speed_mhz: Option<u32>,
    #[serde(default)]
    pub data_width_bits: Option<u32>,
    #[serde(default)]
    pub total_width_bits: Option<u32>,
    #[serde(default)]
    pub serial_number: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RamHealthReport {
    pub total_physical_bytes: u64,
    pub used_physical_bytes: u64,
    pub available_physical_bytes: u64,
    pub standby_cache_bytes: u64,
    pub free_bytes: u64,
    pub used_percent: f32,
    pub commit_total_bytes: u64,
    pub commit_limit_bytes: u64,
    pub commit_percent: f32,
    pub kernel_paged_bytes: u64,
    pub kernel_nonpaged_bytes: u64,
    pub total_slots: Option<u32>,
    pub used_slots: usize,
    pub channel_mode: String,
    pub speed_mhz: Option<u32>,
    pub memory_type: String,
    pub pressure_level: String,
    pub whea_error_count: u32,
    pub slots: Vec<RamSlotInfo>,
    #[serde(default)]
    pub installed_physical_bytes: u64,
    #[serde(default)]
    pub hardware_reserved_bytes: u64,
    #[serde(default)]
    pub max_capacity_gb: Option<u64>,
    #[serde(default)]
    pub ecc_enabled: bool,
    #[serde(default)]
    pub xmp_likely_inactive: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GpuDriverInfo {
    pub name: String,
    pub driver_version: String,
    pub driver_date: Option<String>,
    pub driver_age_days: Option<i64>,
    pub is_outdated: bool,
    pub vram_mb: Option<u64>,
    #[serde(default)]
    pub shared_vram_mb: Option<u64>,
    #[serde(default)]
    pub video_processor: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DisplayModeInfo {
    pub adapter_name: String,
    pub width: u32,
    pub height: u32,
    pub current_refresh_hz: u32,
    pub max_refresh_hz: u32,
    pub can_increase_hz: bool,
    #[serde(default)]
    pub bits_per_pixel: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThermalGpuHealthReport {
    pub cpu_name: String,
    pub cpu_base_mhz: Option<u32>,
    pub cpu_current_mhz: Option<u32>,
    pub gpus: Vec<GpuDriverInfo>,
    pub displays: Vec<DisplayModeInfo>,
    #[serde(default)]
    pub cpu_cores: Option<u32>,
    #[serde(default)]
    pub cpu_threads: Option<u32>,
    #[serde(default)]
    pub cpu_l2_kb: Option<u64>,
    #[serde(default)]
    pub cpu_l3_kb: Option<u64>,
    #[serde(default)]
    pub virtualization_enabled: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrashingAppSummary {
    pub app_name: String,
    pub crash_count: u32,
    pub hang_count: u32,
    pub total_count: u32,
    pub last_seen: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StabilityEventItem {
    pub time: String,
    pub kind: String,
    pub source: String,
    pub event_id: u32,
    pub app_name: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StabilityHealthReport {
    pub score: u32,
    pub bsod_count: u32,
    pub unexpected_shutdown_count: u32,
    pub app_crash_count: u32,
    pub app_hang_count: u32,
    pub period_days: u32,
    pub top_apps: Vec<CrashingAppSummary>,
    pub recent_events: Vec<StabilityEventItem>,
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

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticFinding {
    pub id: String,
    pub severity: String, // "critical" | "warning" | "ok"
    pub category: String, // "cpu" | "thermal" | "ram" | "disk" | "startup"
    pub title: String,
    pub explanation: String,
    pub action_id: Option<String>,
    pub action_label: Option<String>,
    pub action_target: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticReport {
    pub health_score: u8,
    pub verdict: String,
    pub summary: String,
    pub cpu_usage: f32,
    pub ram_percent: f32,
    pub max_temp_c: Option<f32>,
    pub disk_io_mbps: f64,
    pub generated_at: String,
    pub findings: Vec<DiagnosticFinding>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileLockerProcess {
    pub pid: u32,
    pub name: String,
    pub app_name: String,
    pub service_name: String,
    pub app_type: String,
    pub exe_path: String,
    pub is_critical: bool,
    pub restartable: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileLockReport {
    pub target_path: String,
    pub is_dir: bool,
    pub scanned_files: usize,
    pub truncated: bool,
    pub elapsed_ms: u128,
    pub lockers: Vec<FileLockerProcess>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WingetOutdatedApp {
    pub name: String,
    pub id: String,
    pub installed_version: String,
    pub available_version: String,
    pub source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WingetUpgradeList {
    pub winget_available: bool,
    pub winget_version: String,
    pub elapsed_ms: u128,
    pub message: String,
    pub apps: Vec<WingetOutdatedApp>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostsEntry {
    pub line_number: usize,
    pub ip: String,
    pub domains: Vec<String>,
    pub classification: String, // "local" | "adblock" | "suspicious"
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostsReport {
    pub hosts_path: String,
    pub total_entries: usize,
    pub local_count: usize,
    pub adblock_count: usize,
    pub suspicious_count: usize,
    pub is_admin: bool,
    pub entries: Vec<HostsEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DnsPresetBenchmark {
    pub id: String,
    pub name: String,
    pub tagline: String,
    pub primary: String,
    pub secondary: String,
    pub latency_ms: Option<u32>,
    pub is_fastest: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NetworkAdapterDns {
    pub alias: String,
    pub description: String,
    pub current_dns: Vec<String>,
    pub active_preset_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DnsStatusReport {
    pub is_admin: bool,
    pub elapsed_ms: u128,
    pub adapters: Vec<NetworkAdapterDns>,
    pub presets: Vec<DnsPresetBenchmark>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WakeLockEntry {
    pub category: String,
    pub caller_type: String,
    pub name: String,
    pub path: String,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WakeLockReport {
    pub is_admin: bool,
    pub requires_admin: bool,
    pub active_count: usize,
    pub elapsed_ms: u128,
    pub message: String,
    pub entries: Vec<WakeLockEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TrustedScriptRule {
    pub id: String,
    pub label: String,
    pub exe_path: String,
    pub parent_exe_path: String,
    pub parent_name: String,
    pub launch_options: String,
    pub script_sha256: String,
    pub script_preview: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ScriptTrustContext {
    pub exe_path: String,
    pub parent_exe_path: String,
    pub parent_name: String,
    pub launch_options: String,
    pub script_sha256: String,
    pub decoded_script: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActiveShieldConfig {
    pub lolbins_guard: bool,
    pub outbound_c2_guard: bool,
    pub hosts_persistence_guard: bool,
    pub arp_mitm_guard: bool,
    #[serde(default)]
    pub whitelist: Vec<String>,
    #[serde(default)]
    pub trusted_scripts: Vec<TrustedScriptRule>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActiveShieldAlert {
    pub fingerprint: String,
    pub sensor: String,
    pub severity: String,
    pub title: String,
    pub detail: String,
    pub pid: Option<u32>,
    pub process_name: Option<String>,
    pub exe_path: Option<String>,
    pub remote_addr: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub script_trust_context: Option<ScriptTrustContext>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActiveShieldScanResult {
    pub alerts: Vec<ActiveShieldAlert>,
    pub gateway_ip: Option<String>,
    pub gateway_mac: Option<String>,
    pub hosts_hash: String,
    pub scanned_processes: usize,
    pub scanned_connections: usize,
    pub scan_duration_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DefenderScanResult {
    pub target_path: String,
    pub status: String,
    pub threats_found: u32,
    pub exit_code: i32,
    pub duration_ms: u64,
    pub summary: String,
    pub detail: String,
}
