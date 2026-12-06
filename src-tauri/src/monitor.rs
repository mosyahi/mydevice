use crate::history::TelemetryHistoryStore;
use crate::models::{
    BatteryQuickInfo, DiskEntry, GpuMetric, HistoryPoint, ProcessEntry, RamTrimResult,
    SystemSnapshot, TempReading,
};
use crate::win_telemetry::{
    get_battery_native, get_gpu_adapter_static, is_process_elevated_native, trim_working_sets,
    PdhTelemetry,
};
use chrono::Utc;
use std::collections::HashMap;
use std::io::Write;
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::Instant;
use sysinfo::{
    Components, Disks, Networks, Pid, ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind,
};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

pub struct MonitorState {
    pub sys: System,
    pub disks: Disks,
    pub networks: Networks,
    pub components: Components,
    pub pdh: Option<PdhTelemetry>,
    pub history: TelemetryHistoryStore,
    pub prev_pid_other_io: HashMap<u32, u64>,
    pub last_bandwidth_sample: Instant,
    pub last_net_refresh: Instant,
    pub last_process_refresh: Instant,
    pub last_disk_list_refresh: Instant,
    pub last_components_refresh: Instant,
    pub last_battery_check: Instant,
    pub last_gpu_check: Instant,
    pub last_pdh_sample: Instant,
    pub initialized_at: Instant,
    pub cached_battery: Option<BatteryQuickInfo>,
    pub cached_gpu: Option<GpuMetric>,
    pub cached_gpu_static: Option<(String, Option<u64>)>,
    pub cached_pdh_temps: Vec<TempReading>,
    pub cached_disk_io: (u64, u64),
    pub cached_hostname: String,
    pub cached_os_version: String,
    pub cached_kernel_version: String,
    pub cached_username: String,
    pub has_nvidia_smi: Option<bool>,
    pub is_admin: bool,
    pub initialized: bool,
}

impl MonitorState {
    /// Lightweight constructor safe to run on the main thread without touching Windows COM/WMI.
    pub fn new() -> Self {
        let now = Instant::now();
        Self {
            sys: System::new(),
            disks: Disks::new(),
            networks: Networks::new(),
            components: Components::new(),
            pdh: None,
            history: TelemetryHistoryStore::load(),
            prev_pid_other_io: HashMap::new(),
            last_bandwidth_sample: now,
            last_net_refresh: now,
            last_process_refresh: now,
            last_disk_list_refresh: now,
            last_components_refresh: now,
            last_battery_check: now,
            last_gpu_check: now,
            last_pdh_sample: now,
            initialized_at: now,
            cached_battery: None,
            cached_gpu: None,
            cached_gpu_static: None,
            cached_pdh_temps: Vec::new(),
            cached_disk_io: (0, 0),
            cached_hostname: String::new(),
            cached_os_version: String::new(),
            cached_kernel_version: String::new(),
            cached_username: String::new(),
            has_nvidia_smi: None,
            is_admin: false,
            initialized: false,
        }
    }

    pub fn ensure_initialized(&mut self) {
        if !self.initialized {
            self.sys.refresh_cpu_all();
            self.sys.refresh_memory();
            self.sys.refresh_processes_specifics(
                ProcessesToUpdate::All,
                true,
                ProcessRefreshKind::nothing()
                    .with_cpu()
                    .with_memory()
                    .with_disk_usage()
                    .with_exe(UpdateKind::OnlyIfNotSet),
            );
            self.disks.refresh(true);
            self.networks.refresh(true);
            self.components.refresh(true);

            self.cached_hostname = System::host_name().unwrap_or_else(|| "Windows-PC".to_string());
            self.cached_os_version =
                System::long_os_version().unwrap_or_else(|| "Windows".to_string());
            self.cached_kernel_version =
                System::kernel_version().unwrap_or_else(|| "-".to_string());
            self.cached_username = std::env::var("USERNAME")
                .or_else(|_| std::env::var("USER"))
                .unwrap_or_else(|_| "User".to_string());

            self.is_admin = check_is_admin();
            self.pdh = PdhTelemetry::new();
            if let Some(sample) = self.pdh.as_mut().map(|p| p.sample()) {
                if !sample.thermal_zones_c.is_empty() {
                    self.cached_pdh_temps = sample
                        .thermal_zones_c
                        .into_iter()
                        .map(|(label, celsius)| TempReading { label, celsius })
                        .collect();
                }
            }
            self.cached_gpu_static = get_gpu_adapter_static();
            self.cached_battery = get_battery_native();
            self.cached_gpu = fetch_nvidia_gpu_metric(&mut self.has_nvidia_smi).or_else(|| {
                self.cached_gpu_static.as_ref().map(|(name, total_mb)| GpuMetric {
                    name: name.clone(),
                    utilization_percent: Some(0.0),
                    memory_used_mb: None,
                    memory_total_mb: *total_mb,
                    temperature_c: None,
                    source: "DirectX / WDDM".into(),
                })
            });
            self.cached_disk_io = (0, 0);

            let now = Instant::now();
            self.last_net_refresh = now;
            self.last_process_refresh = now;
            self.last_disk_list_refresh = now;
            self.last_components_refresh = now;
            self.last_battery_check = now;
            self.last_gpu_check = now;
            self.last_pdh_sample = now;
            self.initialized_at = now;
            self.initialized = true;
        }
    }
}

pub fn check_is_admin() -> bool {
    is_process_elevated_native()
}

pub fn sanitize_ps_error(raw: &str) -> String {
    let lower = raw.to_lowercase();
    if lower.contains("canceled by the user") || lower.contains("cancelled by the user") || lower.contains("1223") {
        return "Permintaan dibatalkan oleh pengguna.".to_string();
    }
    if lower.contains("access is denied") || lower.contains("unauthorizedaccess") {
        return "Akses ditolak. Jalankan MyDevice sebagai Administrator untuk tindakan ini.".to_string();
    }
    let first_line = raw
        .lines()
        .map(|l| l.trim())
        .find(|l| {
            !l.is_empty()
                && !l.starts_with("At line:")
                && !l.starts_with("+ ")
                && !l.starts_with("~~~")
        })
        .unwrap_or("Terjadi kesalahan saat menjalankan perintah sistem.");
    let cleaned = first_line
        .split_once(':')
        .map(|(_, rhs)| rhs.trim())
        .filter(|s| !s.is_empty())
        .unwrap_or(first_line);
    if cleaned.chars().count() > 160 {
        let truncated: String = cleaned.chars().take(157).collect();
        format!("{}...", truncated)
    } else {
        cleaned.to_string()
    }
}

const PS_UTF8_PREAMBLE: &str =
    "[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false); \
     [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); \
     $OutputEncoding = [System.Text.UTF8Encoding]::new($false); ";

pub fn run_hidden_powershell(script: &str) -> Result<String, String> {
    let full_script = format!("{PS_UTF8_PREAMBLE}{script}");
    let mut cmd = Command::new("powershell");
    cmd.args([
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-Command",
        &full_script,
    ]);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let output = cmd
        .output()
        .map_err(|e| format!("Gagal menjalankan PowerShell: {e}"))?;

    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();

    if output.status.success() || !stdout.is_empty() {
        Ok(stdout)
    } else {
        Err(if stderr.is_empty() {
            "Perintah sistem tidak mengembalikan hasil.".to_string()
        } else {
            sanitize_ps_error(&stderr)
        })
    }
}

/// Executes a PowerShell script safely passing untrusted data via stdin (zero string interpolation / injection risk).
pub fn run_hidden_powershell_with_stdin(script: &str, stdin_data: &str) -> Result<String, String> {
    let full_script = format!("{PS_UTF8_PREAMBLE}{script}");
    let mut cmd = Command::new("powershell");
    cmd.args([
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-Command",
        &full_script,
    ])
    .stdin(Stdio::piped())
    .stdout(Stdio::piped())
    .stderr(Stdio::piped());
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Gagal memulai PowerShell: {e}"))?;

    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(stdin_data.as_bytes());
    }

    let output = child
        .wait_with_output()
        .map_err(|e| format!("Gagal menunggu PowerShell: {e}"))?;

    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();

    if output.status.success() || !stdout.is_empty() {
        Ok(stdout)
    } else {
        Err(if stderr.is_empty() {
            "PowerShell gagal tanpa pesan error".to_string()
        } else {
            stderr
        })
    }
}

/// Queries NVIDIA discrete GPU via nvidia-smi when available (checked once, cached as false on non-NVIDIA PCs).
fn fetch_nvidia_gpu_metric(has_nvidia_cache: &mut Option<bool>) -> Option<GpuMetric> {
    if !has_nvidia_cache.unwrap_or(true) {
        return None;
    }

    let mut cmd = Command::new("nvidia-smi");
    cmd.args([
        "--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu",
        "--format=csv,noheader,nounits",
    ]);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    match cmd.output() {
        Ok(out) if out.status.success() => {
            *has_nvidia_cache = Some(true);
            let text = String::from_utf8_lossy(&out.stdout);
            if let Some(line) = text.lines().next() {
                let parts: Vec<&str> = line.split(',').map(|s| s.trim()).collect();
                if parts.len() >= 5 {
                    return Some(GpuMetric {
                        name: parts[0].to_string(),
                        utilization_percent: parts[1].parse::<f32>().ok(),
                        memory_used_mb: parts[2].parse::<u64>().ok(),
                        memory_total_mb: parts[3].parse::<u64>().ok(),
                        temperature_c: parts[4].parse::<f32>().ok(),
                        source: "NVIDIA-SMI".into(),
                    });
                }
            }
            None
        }
        _ => {
            *has_nvidia_cache = Some(false);
            None
        }
    }
}

pub fn capture_snapshot(state: &Mutex<MonitorState>) -> Result<SystemSnapshot, String> {
    // Check if an external NVIDIA GPU poll is due and run it OFF the MonitorState mutex lock
    let should_poll_nvidia = {
        let mut guard = state
            .lock()
            .map_err(|_| "Gagal mengunci state monitor".to_string())?;
        guard.ensure_initialized();
        if guard.has_nvidia_smi == Some(true) && guard.last_gpu_check.elapsed().as_secs() >= 3 {
            guard.last_gpu_check = Instant::now();
            true
        } else {
            false
        }
    };
    let polled_nvidia = if should_poll_nvidia {
        let mut flag = Some(true);
        let res = fetch_nvidia_gpu_metric(&mut flag);
        Some((res, flag))
    } else {
        None
    };

    let mut guard = state
        .lock()
        .map_err(|_| "Gagal mengunci state monitor".to_string())?;

    guard.ensure_initialized();
    if let Some((nv_opt, flag)) = polled_nvidia {
        if let Some(nv) = nv_opt {
            guard.cached_gpu = Some(nv);
        }
        guard.has_nvidia_smi = flag;
    }

    guard.sys.refresh_cpu_usage();
    guard.sys.refresh_memory();
    // Prune exited processes (prevents Windows HANDLE leak & stale process_count) and capture exe paths once
    guard.sys.refresh_processes_specifics(
        ProcessesToUpdate::All,
        true,
        ProcessRefreshKind::nothing()
            .with_cpu()
            .with_memory()
            .with_disk_usage()
            .with_exe(UpdateKind::OnlyIfNotSet),
    );
    guard.last_process_refresh = Instant::now();

    // Disk volume free space, CPU clock frequency, and thermal sensors change slowly; refresh every 5s
    if guard.last_disk_list_refresh.elapsed().as_secs() >= 5 {
        guard.sys.refresh_cpu_frequency();
        guard.disks.refresh(true);
        guard.components.refresh(true);
        let now = Instant::now();
        guard.last_disk_list_refresh = now;
        guard.last_components_refresh = now;
    }

    let elapsed = guard.last_net_refresh.elapsed().as_secs_f64().max(0.25);
    guard.networks.refresh(true);
    guard.last_net_refresh = Instant::now();

    let mut rx_delta: u64 = 0;
    let mut tx_delta: u64 = 0;
    let mut total_rx: u64 = 0;
    let mut total_tx: u64 = 0;

    for (_name, data) in guard.networks.iter() {
        rx_delta = rx_delta.saturating_add(data.received());
        tx_delta = tx_delta.saturating_add(data.transmitted());
        total_rx = total_rx.saturating_add(data.total_received());
        total_tx = total_tx.saturating_add(data.total_transmitted());
    }

    let net_rx_bytes_per_sec = ((rx_delta as f64) / elapsed) as u64;
    let net_tx_bytes_per_sec = ((tx_delta as f64) / elapsed) as u64;

    // Native PDH sample (< 1ms, zero PowerShell spawning) for Physical Disk I/O & DirectX/WDDM GPU
    if guard.last_pdh_sample.elapsed().as_millis() >= 900 {
        let pdh_sample = guard.pdh.as_mut().map(|p| p.sample());
        if let Some(sample) = pdh_sample {
            if let (Some(r), Some(w)) =
                (sample.disk_read_bytes_per_sec, sample.disk_write_bytes_per_sec)
            {
                guard.cached_disk_io = (r, w);
            }
            if !sample.thermal_zones_c.is_empty() {
                guard.cached_pdh_temps = sample
                    .thermal_zones_c
                    .into_iter()
                    .map(|(label, celsius)| TempReading { label, celsius })
                    .collect();
            }
            if guard.has_nvidia_smi == Some(false) {
                if let Some((name, total_mb)) = guard.cached_gpu_static.as_ref() {
                    let prev_util = guard
                        .cached_gpu
                        .as_ref()
                        .and_then(|g| g.utilization_percent);
                    let prev_used = guard.cached_gpu.as_ref().and_then(|g| g.memory_used_mb);
                    guard.cached_gpu = Some(GpuMetric {
                        name: name.clone(),
                        utilization_percent: sample.gpu_utilization_percent.or(prev_util),
                        memory_used_mb: sample.gpu_vram_used_mb.or(prev_used),
                        memory_total_mb: *total_mb,
                        temperature_c: None,
                        source: "DirectX / WDDM".into(),
                    });
                }
            }
        }
        guard.last_pdh_sample = Instant::now();
    }
    let (disk_read_bytes_per_sec, disk_write_bytes_per_sec) = guard.cached_disk_io;

    // Native Win32 GetSystemPowerStatus (< 0.01ms, zero PowerShell)
    if guard.last_battery_check.elapsed().as_secs() >= 5 {
        guard.cached_battery = get_battery_native();
        guard.last_battery_check = Instant::now();
    }

    let cpus = guard.sys.cpus();
    let logical_cpus = cpus.len().max(1) as f32;
    let cpu_brand = cpus
        .first()
        .map(|c| c.brand().trim().to_string())
        .unwrap_or_else(|| "Unknown CPU".to_string());
    let cpu_frequency_mhz = cpus.first().map(|c| c.frequency()).unwrap_or(0);
    let cpu_cores: Vec<f32> = cpus.iter().map(|c| c.cpu_usage()).collect();
    let cpu_usage = guard.sys.global_cpu_usage();
    let physical_cores = guard.sys.physical_core_count().unwrap_or(cpu_cores.len());

    let memory_total = guard.sys.total_memory();
    let memory_used = guard.sys.used_memory();
    let memory_available = guard.sys.available_memory();
    let memory_percent = if memory_total > 0 {
        (memory_used as f64 / memory_total as f64 * 100.0) as f32
    } else {
        0.0
    };

    let swap_total = guard.sys.total_swap();
    let swap_used = guard.sys.used_swap();

    // Aggregate top resource-consuming apps (grouped by exe name) for Dashboard summary
    let mut app_agg: std::collections::HashMap<String, ProcessEntry> = std::collections::HashMap::new();
    for (pid, proc_) in guard.sys.processes() {
        let name = proc_.name().to_string_lossy().to_string();
        let key = name.to_lowercase();
        let cpu = (proc_.cpu_usage() / logical_cpus).min(100.0);
        let mem = proc_.memory();
        let disk = proc_.disk_usage();
        app_agg
            .entry(key)
            .and_modify(|e| {
                e.cpu_usage = (e.cpu_usage + cpu).min(100.0);
                e.memory_bytes = e.memory_bytes.saturating_add(mem);
                e.disk_read_bytes = e.disk_read_bytes.saturating_add(disk.total_read_bytes);
                e.disk_written_bytes = e.disk_written_bytes.saturating_add(disk.total_written_bytes);
            })
            .or_insert_with(|| ProcessEntry {
                pid: pid.as_u32(),
                parent_pid: proc_.parent().map(|p| p.as_u32()),
                name,
                cpu_usage: cpu,
                memory_bytes: mem,
                disk_read_bytes: disk.total_read_bytes,
                disk_written_bytes: disk.total_written_bytes,
                exe_path: proc_
                    .exe()
                    .map(|p| p.to_string_lossy().to_string())
                    .unwrap_or_default(),
                status: format!("{:?}", proc_.status()),
            });
    }
    let all_apps: Vec<ProcessEntry> = app_agg.into_values().collect();
    let mut by_ram = all_apps.clone();
    by_ram.sort_by(|a, b| b.memory_bytes.cmp(&a.memory_bytes));
    let mut by_cpu = all_apps;
    by_cpu.sort_by(|a, b| {
        b.cpu_usage
            .partial_cmp(&a.cpu_usage)
            .unwrap_or(std::cmp::Ordering::Equal)
    });

    // Return union of top-8 RAM apps and top-6 CPU apps so Dashboard's Top CPU tab never misses low-RAM/high-CPU apps
    let mut top_processes: Vec<ProcessEntry> = by_ram.into_iter().take(8).collect();
    for entry in by_cpu.into_iter().take(6) {
        if !top_processes
            .iter()
            .any(|existing| existing.name.eq_ignore_ascii_case(&entry.name))
        {
            top_processes.push(entry);
        }
    }

    let disks: Vec<DiskEntry> = guard
        .disks
        .iter()
        .map(|d| {
            let total = d.total_space();
            let avail = d.available_space();
            let used = total.saturating_sub(avail);
            let pct = if total > 0 {
                (used as f64 / total as f64 * 100.0) as f32
            } else {
                0.0
            };
            DiskEntry {
                name: d.name().to_string_lossy().to_string(),
                mount_point: d.mount_point().to_string_lossy().to_string(),
                file_system: d.file_system().to_string_lossy().to_string(),
                kind: format!("{:?}", d.kind()),
                total_space: total,
                available_space: avail,
                used_space: used,
                used_percent: pct,
                is_removable: d.is_removable(),
            }
        })
        .collect();

    let temperatures = collect_merged_temperatures(&guard);

    // Record persistent 24-hour telemetry history sample (skip the initial 0ms-delta reading right after startup)
    let gpu_pct = guard
        .cached_gpu
        .as_ref()
        .and_then(|g| g.utilization_percent)
        .unwrap_or(0.0);
    if guard.initialized_at.elapsed().as_secs() >= 1 {
        guard.history.maybe_record(
            cpu_usage,
            memory_percent,
            gpu_pct,
            net_rx_bytes_per_sec.saturating_add(net_tx_bytes_per_sec),
            disk_read_bytes_per_sec.saturating_add(disk_write_bytes_per_sec),
        );
    }

    Ok(SystemSnapshot {
        timestamp: Utc::now().timestamp_millis(),
        hostname: guard.cached_hostname.clone(),
        os_version: guard.cached_os_version.clone(),
        kernel_version: guard.cached_kernel_version.clone(),
        uptime_secs: System::uptime(),
        username: guard.cached_username.clone(),
        is_admin: guard.is_admin,
        cpu_brand,
        cpu_usage,
        cpu_frequency_mhz,
        cpu_cores,
        physical_cores,
        memory_total,
        memory_used,
        memory_available,
        memory_percent,
        swap_total,
        swap_used,
        disks,
        disk_read_bytes_per_sec,
        disk_write_bytes_per_sec,
        net_rx_bytes_per_sec,
        net_tx_bytes_per_sec,
        net_total_rx: total_rx,
        net_total_tx: total_tx,
        process_count: guard.sys.processes().len(),
        battery: guard.cached_battery.clone(),
        gpu: guard.cached_gpu.clone(),
        temperatures,
        top_processes,
    })
}

pub fn list_processes(state: &Mutex<MonitorState>) -> Result<Vec<ProcessEntry>, String> {
    let mut guard = state
        .lock()
        .map_err(|_| "Gagal mengunci state monitor".to_string())?;

    guard.ensure_initialized();
    guard.sys.refresh_processes_specifics(
        ProcessesToUpdate::All,
        true,
        ProcessRefreshKind::nothing()
            .with_cpu()
            .with_memory()
            .with_disk_usage()
            .with_exe(UpdateKind::OnlyIfNotSet),
    );
    let logical_cpus = guard.sys.cpus().len().max(1) as f32;

    let mut items: Vec<ProcessEntry> = guard
        .sys
        .processes()
        .iter()
        .map(|(pid, proc_)| {
            let disk = proc_.disk_usage();
            ProcessEntry {
                pid: pid.as_u32(),
                parent_pid: proc_.parent().map(|p| p.as_u32()),
                name: proc_.name().to_string_lossy().to_string(),
                cpu_usage: (proc_.cpu_usage() / logical_cpus).min(100.0),
                memory_bytes: proc_.memory(),
                disk_read_bytes: disk.total_read_bytes,
                disk_written_bytes: disk.total_written_bytes,
                exe_path: proc_
                    .exe()
                    .map(|p| p.to_string_lossy().to_string())
                    .unwrap_or_default(),
                status: format!("{:?}", proc_.status()),
            }
        })
        .collect();

    items.sort_by(|a, b| b.memory_bytes.cmp(&a.memory_bytes));
    Ok(items)
}

const PROTECTED_SYSTEM_PROCS: &[&str] = &[
    "system",
    "registry",
    "smss.exe",
    "csrss.exe",
    "wininit.exe",
    "services.exe",
    "lsass.exe",
    "winlogon.exe",
    "dwm.exe",
    "svchost.exe",
    "explorer.exe",
];

fn is_protected_system_proc(name: &str) -> bool {
    let lower = name.trim().to_lowercase();
    PROTECTED_SYSTEM_PROCS.contains(&lower.as_str())
}

pub fn kill_process_by_pid(state: &Mutex<MonitorState>, pid: u32, kill_tree: bool) -> Result<String, String> {
    if pid <= 4 {
        return Err("Proses sistem kritis Windows tidak boleh dihentikan.".to_string());
    }

    // Look up the process name first to prevent killing critical Windows system processes even as Administrator
    let resolved_name = {
        let mut guard = state
            .lock()
            .map_err(|_| "Gagal mengunci state monitor".to_string())?;
        guard.ensure_initialized();
        guard.sys.refresh_processes_specifics(
            ProcessesToUpdate::All,
            true,
            ProcessRefreshKind::nothing()
                .with_cpu()
                .with_memory()
                .with_disk_usage()
                .with_exe(UpdateKind::OnlyIfNotSet),
        );
        guard
            .sys
            .process(Pid::from_u32(pid))
            .map(|p| p.name().to_string_lossy().to_string())
    };

    if let Some(ref name) = resolved_name {
        if is_protected_system_proc(name) {
            return Err(format!(
                "'{}' (PID {}) adalah proses sistem kritis Windows dan dilindungi agar tidak dimatikan.",
                name, pid
            ));
        }
    }

    if kill_tree {
        let mut cmd = Command::new("taskkill");
        cmd.args(["/F", "/T", "/PID", &pid.to_string()]);
        #[cfg(windows)]
        cmd.creation_flags(CREATE_NO_WINDOW);
        let out = cmd
            .output()
            .map_err(|e| format!("Gagal menjalankan taskkill: {e}"))?;
        if out.status.success() {
            return Ok(format!(
                "Proses PID {} beserta seluruh sub-prosesnya berhasil dihentikan.",
                pid
            ));
        } else {
            let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
            return Err(if err.is_empty() {
                format!("Gagal menghentikan tree PID {}. Coba jalankan sebagai Admin.", pid)
            } else {
                err
            });
        }
    }

    let guard = state
        .lock()
        .map_err(|_| "Gagal mengunci state monitor".to_string())?;
    let target_pid = Pid::from_u32(pid);
    if let Some(proc_) = guard.sys.process(target_pid) {
        let name = proc_.name().to_string_lossy().to_string();
        if proc_.kill() {
            Ok(format!("Proses '{}' (PID {}) berhasil dihentikan.", name, pid))
        } else {
            Err(format!(
                "Gagal menghentikan '{}' (PID {}). Mungkin memerlukan hak Administrator.",
                name, pid
            ))
        }
    } else {
        Err(format!("Proses dengan PID {} tidak ditemukan.", pid))
    }
}

/// Closes ALL processes matching an application executable name (e.g. all brave.exe processes).
pub fn kill_all_processes_by_name(state: &Mutex<MonitorState>, name: &str) -> Result<String, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() || trimmed.contains(['&', '|', ';', '"', '\'', '\n', '\r', '*', '?']) {
        return Err("Nama proses tidak valid.".into());
    }
    if is_protected_system_proc(trimmed) {
        return Err(format!(
            "'{}' adalah proses sistem penting Windows dan dilindungi agar tidak dimatikan massal.",
            trimmed
        ));
    }

    let mut cmd = Command::new("taskkill");
    cmd.args(["/F", "/T", "/IM", trimmed]);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let out = cmd
        .output()
        .map_err(|e| format!("Gagal menjalankan taskkill: {e}"))?;

    if out.status.success() {
        let stdout = String::from_utf8_lossy(&out.stdout);
        let killed_count = stdout.lines().filter(|l| !l.trim().is_empty()).count().max(1);
        return Ok(format!(
            "Aplikasi '{}' berhasil ditutup total ({} proses dihentikan).",
            trimmed, killed_count
        ));
    }

    let mut guard = state
        .lock()
        .map_err(|_| "Gagal mengunci state monitor".to_string())?;
    guard.ensure_initialized();
    guard.sys.refresh_processes_specifics(
        ProcessesToUpdate::All,
        true,
        ProcessRefreshKind::nothing()
            .with_cpu()
            .with_memory()
            .with_disk_usage()
            .with_exe(UpdateKind::OnlyIfNotSet),
    );

    let mut killed = 0usize;
    for proc_ in guard.sys.processes().values() {
        if proc_.name().to_string_lossy().eq_ignore_ascii_case(trimmed) && proc_.kill() {
            killed += 1;
        }
    }

    if killed > 0 {
        Ok(format!(
            "Aplikasi '{}' berhasil ditutup ({} proses dihentikan).",
            trimmed, killed
        ))
    } else {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        Err(if stderr.is_empty() {
            format!(
                "Gagal menutup '{}'. Mungkin memerlukan hak Administrator.",
                trimmed
            )
        } else {
            stderr
        })
    }
}

/// Safely trims working sets of accessible user processes using native Win32 K32EmptyWorkingSet.
pub fn trim_ram_safe(state: &Mutex<MonitorState>) -> Result<RamTrimResult, String> {
    let (before_used, total, pids) = {
        let mut guard = state
            .lock()
            .map_err(|_| "Gagal mengunci state monitor".to_string())?;
        guard.ensure_initialized();
        guard.sys.refresh_memory();
        let total = guard.sys.total_memory().max(1);
        let used = guard.sys.used_memory();
        let pids: Vec<u32> = guard.sys.processes().keys().map(|p| p.as_u32()).collect();
        (used, total, pids)
    };

    let trimmed_processes = trim_working_sets(&pids);
    std::thread::sleep(std::time::Duration::from_millis(120));

    let after_used = {
        let mut guard = state
            .lock()
            .map_err(|_| "Gagal mengunci state monitor".to_string())?;
        guard.sys.refresh_memory();
        guard.sys.used_memory()
    };

    let before_percent = (before_used as f64 / total as f64 * 100.0) as f32;
    let after_percent = (after_used as f64 / total as f64 * 100.0) as f32;
    let freed_bytes = before_used.saturating_sub(after_used);

    Ok(RamTrimResult {
        freed_bytes,
        trimmed_processes,
        before_percent,
        after_percent,
    })
}

pub fn get_telemetry_history(state: &Mutex<MonitorState>, hours: u32) -> Result<Vec<HistoryPoint>, String> {
    let guard = state
        .lock()
        .map_err(|_| "Gagal mengunci state monitor".to_string())?;
    Ok(guard.history.query_hours(hours))
}

fn collect_merged_temperatures(guard: &MonitorState) -> Vec<TempReading> {
    let mut temps: Vec<TempReading> = guard
        .components
        .iter()
        .filter_map(|c| {
            c.temperature().map(|t| TempReading {
                label: c.label().to_string(),
                celsius: (t * 10.0).round() / 10.0,
            })
        })
        .filter(|t| t.celsius > 5.0 && t.celsius < 125.0)
        .collect();

    for pt in &guard.cached_pdh_temps {
        if pt.celsius > 5.0
            && pt.celsius < 125.0
            && !temps.iter().any(|e| e.label.eq_ignore_ascii_case(&pt.label))
        {
            temps.push(pt.clone());
        }
    }

    if let Some(gpu_t) = guard.cached_gpu.as_ref().and_then(|g| g.temperature_c) {
        if gpu_t > 5.0
            && gpu_t < 125.0
            && !temps.iter().any(|e| e.label.to_lowercase().contains("gpu"))
        {
            temps.push(TempReading {
                label: "GPU".to_string(),
                celsius: (gpu_t * 10.0).round() / 10.0,
            });
        }
    }

    temps.sort_by(|a, b| {
        b.celsius
            .partial_cmp(&a.celsius)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    temps
}

#[derive(Debug, Clone)]
pub struct TrayLiveMetric {
    pub primary_temp_c: Option<f32>,
    pub temp_label: String,
    pub cpu_percent: f32,
    pub ram_percent: f32,
    pub mem_used_gb: f64,
    pub mem_total_gb: f64,
    pub gpu_percent: Option<f32>,
    pub battery_percent: Option<u8>,
}

/// Ultra-lightweight (< 1ms) background telemetry tick for continuous System Tray temperature icon & tooltip.
/// Never enumerates processes and never spawns PowerShell; safe to call every 3s even while hidden in tray.
pub fn sample_tray_live_metric(state: &Mutex<MonitorState>) -> Result<TrayLiveMetric, String> {
    // Poll NVIDIA discrete GPU off-lock every 6s in tray mode so NVIDIA-only thermal systems stay live
    let should_poll_nvidia = {
        let mut guard = state
            .lock()
            .map_err(|_| "Gagal mengunci state monitor".to_string())?;
        guard.ensure_initialized();
        if guard.has_nvidia_smi == Some(true) && guard.last_gpu_check.elapsed().as_secs() >= 6 {
            guard.last_gpu_check = Instant::now();
            true
        } else {
            false
        }
    };
    let polled_nvidia = if should_poll_nvidia {
        let mut flag = Some(true);
        Some((fetch_nvidia_gpu_metric(&mut flag), flag))
    } else {
        None
    };

    let mut guard = state
        .lock()
        .map_err(|_| "Gagal mengunci state monitor".to_string())?;
    guard.ensure_initialized();
    if let Some((nv_opt, flag)) = polled_nvidia {
        if let Some(nv) = nv_opt {
            guard.cached_gpu = Some(nv);
        }
        guard.has_nvidia_smi = flag;
    }

    // Only refresh PDH & CPU/RAM if dashboard isn't already refreshing them faster
    let refreshed_in_tray = if guard.last_pdh_sample.elapsed().as_millis() >= 2200 {
        guard.sys.refresh_cpu_usage();
        guard.sys.refresh_memory();
        let pdh_sample = guard.pdh.as_mut().map(|p| p.sample());
        if let Some(sample) = pdh_sample {
            if !sample.thermal_zones_c.is_empty() {
                guard.cached_pdh_temps = sample
                    .thermal_zones_c
                    .into_iter()
                    .map(|(label, celsius)| TempReading { label, celsius })
                    .collect();
            }
            if let (Some(r), Some(w)) =
                (sample.disk_read_bytes_per_sec, sample.disk_write_bytes_per_sec)
            {
                guard.cached_disk_io = (r, w);
            }
            if guard.has_nvidia_smi == Some(false) {
                if let Some((name, total_mb)) = guard.cached_gpu_static.as_ref() {
                    let prev_util = guard.cached_gpu.as_ref().and_then(|g| g.utilization_percent);
                    let prev_used = guard.cached_gpu.as_ref().and_then(|g| g.memory_used_mb);
                    guard.cached_gpu = Some(GpuMetric {
                        name: name.clone(),
                        utilization_percent: sample.gpu_utilization_percent.or(prev_util),
                        memory_used_mb: sample.gpu_vram_used_mb.or(prev_used),
                        memory_total_mb: *total_mb,
                        temperature_c: None,
                        source: "DirectX / WDDM".into(),
                    });
                }
            }
        }
        guard.last_pdh_sample = Instant::now();
        true
    } else {
        false
    };

    if guard.last_components_refresh.elapsed().as_secs() >= 6 {
        guard.components.refresh(true);
        guard.last_components_refresh = Instant::now();
    }

    if guard.last_battery_check.elapsed().as_secs() >= 10 {
        guard.cached_battery = get_battery_native();
        guard.last_battery_check = Instant::now();
    }

    let temps = collect_merged_temperatures(&guard);
    let (primary_temp_c, temp_label) = temps
        .first()
        .map(|t| (Some(t.celsius), t.label.clone()))
        .unwrap_or((None, String::new()));

    let memory_total = guard.sys.total_memory();
    let memory_used = guard.sys.used_memory();
    let ram_percent = if memory_total > 0 {
        (memory_used as f64 / memory_total as f64 * 100.0) as f32
    } else {
        0.0
    };
    let cpu_percent = guard.sys.global_cpu_usage();
    let gpu_percent = guard.cached_gpu.as_ref().and_then(|g| g.utilization_percent);

    // Keep 24-hour telemetry history recording even while minimized/hidden in System Tray
    if refreshed_in_tray && guard.initialized_at.elapsed().as_secs() >= 2 {
        let (dr, dw) = guard.cached_disk_io;
        guard.history.maybe_record(
            cpu_percent,
            ram_percent,
            gpu_percent.unwrap_or(0.0),
            0,
            dr.saturating_add(dw),
        );
    }

    Ok(TrayLiveMetric {
        primary_temp_c,
        temp_label,
        cpu_percent,
        ram_percent,
        mem_used_gb: memory_used as f64 / 1_073_741_824.0,
        mem_total_gb: memory_total as f64 / 1_073_741_824.0,
        gpu_percent,
        battery_percent: guard.cached_battery.as_ref().map(|b| b.percent),
    })
}
