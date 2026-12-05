use crate::models::{
    BatteryQuickInfo, DiskEntry, GpuMetric, ProcessEntry, SystemSnapshot, TempReading,
};
use chrono::Utc;
use std::process::Command;
use std::sync::Mutex;
use std::time::Instant;
use sysinfo::{Components, Disks, Networks, Pid, ProcessesToUpdate, System};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

pub struct MonitorState {
    pub sys: System,
    pub disks: Disks,
    pub networks: Networks,
    pub components: Components,
    pub last_net_refresh: Instant,
    pub last_battery_check: Instant,
    pub last_gpu_check: Instant,
    pub cached_battery: Option<BatteryQuickInfo>,
    pub cached_gpu: Option<GpuMetric>,
    pub has_nvidia_smi: Option<bool>,
    pub is_admin: bool,
    pub initialized: bool,
}

impl MonitorState {
    /// Lightweight constructor safe to run on the main thread without touching Windows COM/WMI.
    pub fn new() -> Self {
        Self {
            sys: System::new(),
            disks: Disks::new(),
            networks: Networks::new(),
            components: Components::new(),
            last_net_refresh: Instant::now(),
            last_battery_check: Instant::now(),
            last_gpu_check: Instant::now(),
            cached_battery: None,
            cached_gpu: None,
            has_nvidia_smi: None,
            is_admin: false,
            initialized: false,
        }
    }

    pub fn ensure_initialized(&mut self) {
        if !self.initialized {
            self.sys.refresh_all();
            self.disks.refresh(true);
            self.networks.refresh(true);
            self.components.refresh(true);
            self.is_admin = check_is_admin();
            self.cached_battery = fetch_battery_quick();
            self.cached_gpu = fetch_gpu_metric(&mut self.has_nvidia_smi);
            self.last_net_refresh = Instant::now();
            self.last_battery_check = Instant::now();
            self.last_gpu_check = Instant::now();
            self.initialized = true;
        }
    }
}

pub fn check_is_admin() -> bool {
    #[cfg(windows)]
    {
        let output = Command::new("net")
            .args(["session"])
            .creation_flags(CREATE_NO_WINDOW)
            .output();
        match output {
            Ok(out) => out.status.success(),
            Err(_) => false,
        }
    }
    #[cfg(not(windows))]
    {
        false
    }
}

pub fn run_hidden_powershell(script: &str) -> Result<String, String> {
    let mut cmd = Command::new("powershell");
    cmd.args([
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-Command",
        script,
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
            "PowerShell gagal tanpa pesan error".to_string()
        } else {
            stderr
        })
    }
}

fn fetch_gpu_metric(has_nvidia_cache: &mut Option<bool>) -> Option<GpuMetric> {
    // 1. Try nvidia-smi first (super fast, exact VRAM & Temp)
    if has_nvidia_cache.unwrap_or(true) {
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
            }
            _ => {
                *has_nvidia_cache = Some(false);
            }
        }
    }

    // 2. Fallback to Windows GPU Engine / VideoController (Intel/AMD/Integrated)
    let script = r#"
$vc = Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue | Sort-Object AdapterRAM -Descending | Select-Object -First 1
$name = if ($vc) { [string]$vc.Name } else { "Integrated GPU" }
$vramTotal = if ($vc -and $vc.AdapterRAM -gt 0) { [int64]([math]::Round($vc.AdapterRAM / 1MB)) } else { 0 }
$util = -1
try {
    $samples = (Get-Counter '\GPU Engine(*engtype_3D)\Utilization Percentage' -ErrorAction Stop).CounterSamples
    if ($samples) {
        $sum = ($samples | Measure-Object -Property CookedValue -Sum).Sum
        $util = [math]::Min(100, [math]::Round($sum, 1))
    }
} catch {}
$vramUsed = -1
try {
    $memSamples = (Get-Counter '\GPU Adapter Memory(*)\Dedicated Usage' -ErrorAction Stop).CounterSamples
    if ($memSamples) {
        $usedBytes = ($memSamples | Measure-Object -Property CookedValue -Sum).Sum
        $vramUsed = [int64]([math]::Round($usedBytes / 1MB))
    }
} catch {}
Write-Output "$name|$util|$vramUsed|$vramTotal"
"#;
    let out = run_hidden_powershell(script).ok()?;
    let line = out.lines().last()?.trim();
    let parts: Vec<&str> = line.split('|').collect();
    if parts.len() < 4 {
        return None;
    }
    let util = parts[1].parse::<f32>().ok().filter(|v| *v >= 0.0);
    let used_mb = parts[2].parse::<i64>().ok().filter(|v| *v >= 0).map(|v| v as u64);
    let total_mb = parts[3].parse::<u64>().ok().filter(|v| *v > 0);
    Some(GpuMetric {
        name: parts[0].to_string(),
        utilization_percent: util,
        memory_used_mb: used_mb,
        memory_total_mb: total_mb,
        temperature_c: None,
        source: "Windows GPU".into(),
    })
}

fn fetch_battery_quick() -> Option<BatteryQuickInfo> {
    let script = r#"
$b = Get-CimInstance -ClassName Win32_Battery -ErrorAction SilentlyContinue | Select-Object -First 1
if ($null -ne $b) {
    $pct = [int]$b.EstimatedChargeRemaining
    $st = [int]$b.BatteryStatus
    $mins = if ($b.EstimatedRunTime -and $b.EstimatedRunTime -lt 10000) { [int]$b.EstimatedRunTime } else { -1 }
    Write-Output "$pct|$st|$mins"
}
"#;
    let out = run_hidden_powershell(script).ok()?;
    let line = out.lines().next()?.trim();
    if line.is_empty() {
        return None;
    }
    let parts: Vec<&str> = line.split('|').collect();
    if parts.len() < 3 {
        return None;
    }
    let percent = parts[0].parse::<u8>().unwrap_or(0).min(100);
    let status_code = parts[1].parse::<u16>().unwrap_or(0);
    let mins_raw = parts[2].parse::<i32>().unwrap_or(-1);

    let (status, is_charging) = match status_code {
        1 => ("Discharging (Battery)".to_string(), false),
        2 => ("AC Power / Connected".to_string(), true),
        3 => ("Fully Charged".to_string(), true),
        4 => ("Low Battery".to_string(), false),
        5 => ("Critical Battery".to_string(), false),
        6 | 7 | 8 | 9 => ("Charging".to_string(), true),
        _ => ("Active".to_string(), false),
    };

    Some(BatteryQuickInfo {
        percent,
        status,
        is_charging,
        estimated_minutes: if mins_raw > 0 && !is_charging {
            Some(mins_raw as u32)
        } else {
            None
        },
    })
}

pub fn capture_snapshot(state: &Mutex<MonitorState>) -> Result<SystemSnapshot, String> {
    let mut guard = state
        .lock()
        .map_err(|_| "Gagal mengunci state monitor".to_string())?;

    guard.ensure_initialized();
    guard.sys.refresh_cpu_usage();
    guard.sys.refresh_memory();
    guard
        .sys
        .refresh_processes(ProcessesToUpdate::All, false);
    guard.disks.refresh(true);
    guard.components.refresh(true);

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

    // Live Disk Read / Write aggregate across active processes
    let mut disk_read_delta: u64 = 0;
    let mut disk_write_delta: u64 = 0;
    for proc_ in guard.sys.processes().values() {
        let d = proc_.disk_usage();
        disk_read_delta = disk_read_delta.saturating_add(d.read_bytes);
        disk_write_delta = disk_write_delta.saturating_add(d.written_bytes);
    }
    let disk_read_bytes_per_sec = ((disk_read_delta as f64) / elapsed) as u64;
    let disk_write_bytes_per_sec = ((disk_write_delta as f64) / elapsed) as u64;

    if guard.last_battery_check.elapsed().as_secs() >= 20 {
        guard.cached_battery = fetch_battery_quick();
        guard.last_battery_check = Instant::now();
    }

    let gpu_interval = if guard.has_nvidia_smi == Some(true) { 3 } else { 8 };
    if guard.last_gpu_check.elapsed().as_secs() >= gpu_interval {
        let mut flag = guard.has_nvidia_smi;
        guard.cached_gpu = fetch_gpu_metric(&mut flag);
        guard.has_nvidia_smi = flag;
        guard.last_gpu_check = Instant::now();
    }

    let cpus = guard.sys.cpus();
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

    let temperatures: Vec<TempReading> = guard
        .components
        .iter()
        .filter_map(|c| {
            c.temperature().map(|t| TempReading {
                label: c.label().to_string(),
                celsius: t,
            })
        })
        .filter(|t| t.celsius > 0.0 && t.celsius < 150.0)
        .collect();

    let username = std::env::var("USERNAME")
        .or_else(|_| std::env::var("USER"))
        .unwrap_or_else(|_| "User".to_string());

    Ok(SystemSnapshot {
        timestamp: Utc::now().timestamp_millis(),
        hostname: System::host_name().unwrap_or_else(|| "Windows-PC".to_string()),
        os_version: System::long_os_version().unwrap_or_else(|| "Windows".to_string()),
        kernel_version: System::kernel_version().unwrap_or_else(|| "-".to_string()),
        uptime_secs: System::uptime(),
        username,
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
    })
}

pub fn list_processes(state: &Mutex<MonitorState>) -> Result<Vec<ProcessEntry>, String> {
    let mut guard = state
        .lock()
        .map_err(|_| "Gagal mengunci state monitor".to_string())?;

    guard.ensure_initialized();
    guard
        .sys
        .refresh_processes(ProcessesToUpdate::All, true);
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

pub fn kill_process_by_pid(state: &Mutex<MonitorState>, pid: u32, kill_tree: bool) -> Result<String, String> {
    if pid <= 4 {
        return Err("Proses sistem kritis Windows tidak boleh dihentikan.".to_string());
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

    let mut guard = state
        .lock()
        .map_err(|_| "Gagal mengunci state monitor".to_string())?;
    guard.ensure_initialized();
    guard
        .sys
        .refresh_processes(ProcessesToUpdate::All, true);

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
    let lower = name.trim().to_lowercase();
    let protected = [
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
    ];
    if protected.contains(&lower.as_str()) {
        return Err(format!(
            "'{}' adalah proses sistem penting Windows dan dilindungi agar tidak dimatikan massal.",
            name
        ));
    }

    let mut cmd = Command::new("taskkill");
    cmd.args(["/F", "/T", "/IM", name]);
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
            name, killed_count
        ));
    }

    // Fallback via sysinfo if taskkill returned partial failure
    let mut guard = state
        .lock()
        .map_err(|_| "Gagal mengunci state monitor".to_string())?;
    guard.ensure_initialized();
    guard
        .sys
        .refresh_processes(ProcessesToUpdate::All, true);

    let mut killed = 0usize;
    for proc_ in guard.sys.processes().values() {
        if proc_.name().to_string_lossy().eq_ignore_ascii_case(name) && proc_.kill() {
            killed += 1;
        }
    }

    if killed > 0 {
        Ok(format!(
            "Aplikasi '{}' berhasil ditutup ({} proses dihentikan).",
            name, killed
        ))
    } else {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        Err(if stderr.is_empty() {
            format!(
                "Gagal menutup '{}'. Mungkin memerlukan hak Administrator.",
                name
            )
        } else {
            stderr
        })
    }
}
