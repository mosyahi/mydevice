use crate::models::{
    ActionResponse, BatteryHealthReport, DiskHealthInfo, HardwareSpec, PowerPlanInfo,
    PrivacyTweakItem, UpdateCheckResult,
};
use crate::monitor::{capture_snapshot, run_hidden_powershell, MonitorState};
use crate::win_telemetry::{shell_execute_open, shell_execute_runas_with_args};
use crate::security::run_security_audit;
use chrono::Local;
use std::fs;
use std::path::Path;
use std::process::Command;
use std::sync::Mutex;

#[cfg(windows)]
use std::os::windows::process::CommandExt;
#[cfg(windows)]
use winreg::enums::*;
#[cfg(windows)]
use winreg::RegKey;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

pub fn get_hardware_spec() -> Result<HardwareSpec, String> {
    let script = r#"
$cs = Get-CimInstance Win32_ComputerSystem -ErrorAction SilentlyContinue | Select-Object -First 1
$cpu = Get-CimInstance Win32_Processor -ErrorAction SilentlyContinue | Select-Object -First 1
$gpus = @(Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue | ForEach-Object { $_.Name })
$mb = Get-CimInstance Win32_BaseBoard -ErrorAction SilentlyContinue | Select-Object -First 1
$bios = Get-CimInstance Win32_BIOS -ErrorAction SilentlyContinue | Select-Object -First 1
$os = Get-CimInstance Win32_OperatingSystem -ErrorAction SilentlyContinue | Select-Object -First 1
$ramSticks = @(Get-CimInstance Win32_PhysicalMemory -ErrorAction SilentlyContinue)
$ramTotalGB = [math]::Round(($ramSticks | Measure-Object -Property Capacity -Sum).Sum / 1GB, 1)
$ramSpeed = ($ramSticks | Select-Object -First 1).Speed
$ramDesc = "$ramTotalGB GB ($($ramSticks.Count) slot" + $(if ($ramSpeed) { ", $ramSpeed MHz)" } else { ")" })
$ips = @(Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } | Select-Object -ExpandProperty IPAddress)

$obj = [PSCustomObject]@{
    computerName = [string]$env:COMPUTERNAME
    manufacturer = [string]$cs.Manufacturer
    model = [string]$cs.Model
    cpu = [string]$cpu.Name
    gpu = $gpus
    motherboard = ([string]$mb.Manufacturer + " " + [string]$mb.Product).Trim()
    bios = ([string]$bios.Manufacturer + " " + [string]$bios.SMBIOSBIOSVersion).Trim()
    ramSummary = $ramDesc
    osName = [string]$os.Caption
    osBuild = ("Build " + [string]$os.BuildNumber + " (" + [string]$os.OSArchitecture + ")")
    ipv4Addresses = $ips
}
$obj | ConvertTo-Json -Compress
"#;

    let out = run_hidden_powershell(script)?;
    serde_json::from_str::<HardwareSpec>(&out)
        .map_err(|e| format!("Gagal mem-parsing info hardware: {e}"))
}

pub fn get_disk_health() -> Result<Vec<DiskHealthInfo>, String> {
    let script = r#"
$disks = Get-PhysicalDisk -ErrorAction SilentlyContinue | ForEach-Object {
    $rel = $_ | Get-StorageReliabilityCounter -ErrorAction SilentlyContinue
    [PSCustomObject]@{
        friendlyName = [string]$_.FriendlyName
        mediaType = [string]$_.MediaType
        busType = [string]$_.BusType
        healthStatus = [string]$_.HealthStatus
        sizeGb = [math]::Round($_.Size / 1GB, 1)
        temperatureC = if ($rel -and $null -ne $rel.Temperature -and $rel.Temperature -gt 0) { [int]$rel.Temperature } else { $null }
        wearPercent = if ($rel -and $null -ne $rel.Wear) { [uint32]$rel.Wear } else { $null }
        powerOnHours = if ($rel -and $null -ne $rel.PowerOnHours -and $rel.PowerOnHours -gt 0) { [uint64]$rel.PowerOnHours } else { $null }
        readErrors = if ($rel -and $null -ne $rel.ReadErrorsTotal) { [uint64]$rel.ReadErrorsTotal } else { $null }
        writeErrors = if ($rel -and $null -ne $rel.WriteErrorsTotal) { [uint64]$rel.WriteErrorsTotal } else { $null }
    }
}
if ($null -eq $disks) { Write-Output "[]" } else { ConvertTo-Json -Compress -InputObject @($disks) }
"#;
    let out = run_hidden_powershell(script)?;
    let trimmed = out.trim();
    if trimmed.is_empty() || trimmed == "[]" || trimmed == "null" {
        return Ok(vec![]);
    }
    if trimmed.starts_with('[') {
        serde_json::from_str::<Vec<DiskHealthInfo>>(trimmed)
    } else {
        serde_json::from_str::<DiskHealthInfo>(trimmed).map(|single| vec![single])
    }
    .map_err(|e| format!("Gagal membaca status kesehatan SSD/HDD: {e}"))
}

pub fn get_power_plans() -> Result<Vec<PowerPlanInfo>, String> {
    let mut cmd = Command::new("powercfg");
    cmd.arg("/list");
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let out = cmd
        .output()
        .map_err(|e| format!("Gagal membaca daftar Power Plan: {e}"))?;
    let text = String::from_utf8_lossy(&out.stdout);

    let mut plans = Vec::new();
    for line in text.lines() {
        let trimmed = line.trim();
        if let Some(guid_pos) = trimmed.find("GUID:") {
            let rest = trimmed[guid_pos + 5..].trim();
            let mut parts = rest.splitn(2, ' ');
            let guid = parts.next().unwrap_or("").trim().to_string();
            let tail = parts.next().unwrap_or("").trim();
            let is_active = tail.ends_with('*');
            let name = if let (Some(l), Some(r)) = (tail.find('('), tail.rfind(')')) {
                if r > l {
                    tail[l + 1..r].to_string()
                } else {
                    tail.trim_end_matches('*').trim().to_string()
                }
            } else {
                tail.trim_end_matches('*').trim().to_string()
            };
            if !guid.is_empty() {
                plans.push(PowerPlanInfo {
                    guid,
                    name,
                    is_active,
                });
            }
        }
    }
    Ok(plans)
}

/// Strictly validates standard 36-char Windows Power Plan UUID/GUID (8-4-4-4-12 hex digits).
fn is_valid_windows_guid(s: &str) -> bool {
    let bytes = s.as_bytes();
    if bytes.len() != 36 {
        return false;
    }
    for (i, &b) in bytes.iter().enumerate() {
        let is_dash = i == 8 || i == 13 || i == 18 || i == 23;
        if is_dash {
            if b != b'-' {
                return false;
            }
        } else if !b.is_ascii_hexdigit() {
            return false;
        }
    }
    true
}

pub fn set_power_plan(guid: &str) -> Result<String, String> {
    let clean = guid.trim();
    if !is_valid_windows_guid(clean) {
        return Err("GUID Power Plan tidak valid.".into());
    }
    let mut cmd = Command::new("powercfg");
    cmd.args(["/setactive", clean]);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let out = cmd
        .output()
        .map_err(|e| format!("Gagal mengganti Power Plan: {e}"))?;
    if out.status.success() {
        Ok("Power Plan berhasil diganti!".into())
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

pub fn get_autostart_enabled() -> bool {
    #[cfg(windows)]
    {
        RegKey::predef(HKEY_CURRENT_USER)
            .open_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Run")
            .and_then(|k| k.get_value::<String, _>("MyDevice"))
            .is_ok()
    }
    #[cfg(not(windows))]
    {
        false
    }
}

pub fn set_autostart_enabled(enabled: bool) -> Result<String, String> {
    #[cfg(windows)]
    {
        let key = RegKey::predef(HKEY_CURRENT_USER)
            .open_subkey_with_flags(
                "Software\\Microsoft\\Windows\\CurrentVersion\\Run",
                KEY_SET_VALUE,
            )
            .map_err(|e| format!("Gagal membuka Registry Startup: {e}"))?;
        if enabled {
            let exe = std::env::current_exe()
                .map_err(|e| format!("Gagal membaca lokasi aplikasi: {e}"))?;
            let val = format!("\"{}\" --minimized", exe.to_string_lossy());
            key.set_value("MyDevice", &val)
                .map_err(|e| format!("Gagal mengaktifkan Auto-Start: {e}"))?;
            Ok("Auto-Start diaktifkan! MyDevice akan otomatis berjalan di tray saat Windows menyala.".into())
        } else {
            let _ = key.delete_value("MyDevice");
            Ok("Auto-Start dinonaktifkan.".into())
        }
    }
    #[cfg(not(windows))]
    {
        let _ = enabled;
        Err("Hanya didukung di Windows.".into())
    }
}

fn html_escape(input: &str) -> String {
    input
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

pub fn export_health_report(state: &Mutex<MonitorState>) -> Result<String, String> {
    let snap = capture_snapshot(state)?;
    let hw = get_hardware_spec().ok();
    let battery = get_battery_health().ok();
    let disks_health = get_disk_health().unwrap_or_default();
    let sec = run_security_audit();

    let now_str = Local::now().format("%Y-%m-%d %H:%M:%S").to_string();
    let file_stamp = Local::now().format("%Y%m%d-%H%M%S").to_string();

    let desktop = std::env::var("USERPROFILE")
        .map(|u| format!("{}\\Desktop", u))
        .unwrap_or_else(|_| std::env::var("TEMP").unwrap_or_else(|_| "C:\\".into()));
    let target_dir = if Path::new(&desktop).exists() {
        desktop
    } else {
        std::env::var("TEMP").unwrap_or_else(|_| "C:\\".into())
    };
    let report_path = format!("{}\\MyDevice-Health-Report-{}.html", target_dir, file_stamp);

    let disk_rows: String = snap
        .disks
        .iter()
        .map(|d| {
            format!(
                "<tr><td><strong>{}</strong> ({})</td><td>{} / {}</td><td>{:.1} GB / {:.1} GB ({:.1}%)</td></tr>",
                html_escape(&d.mount_point),
                html_escape(&d.name),
                html_escape(&d.file_system),
                html_escape(&d.kind),
                d.used_space as f64 / 1073741824.0,
                d.total_space as f64 / 1073741824.0,
                d.used_percent
            )
        })
        .collect();

    let smart_rows: String = disks_health
        .iter()
        .map(|d| {
            format!(
                "<tr><td>{}</td><td>{} ({})</td><td>{}</td><td>{}</td><td>{}</td></tr>",
                html_escape(&d.friendly_name),
                html_escape(&d.media_type),
                html_escape(&d.bus_type),
                html_escape(&d.health_status),
                d.temperature_c
                    .map(|t| format!("{}°C", t))
                    .unwrap_or_else(|| "-".into()),
                d.wear_percent
                    .map(|w| format!("{}% wear", w))
                    .unwrap_or_else(|| "-".into())
            )
        })
        .collect();

    let sec_rows: String = sec
        .checks
        .iter()
        .map(|c| {
            format!(
                "<tr><td><strong>{}</strong></td><td><span class='badge {}'>{}</span></td><td>{} — {}</td></tr>",
                html_escape(&c.title),
                html_escape(&c.status),
                html_escape(&c.status.to_uppercase()),
                html_escape(&c.summary),
                html_escape(&c.detail)
            )
        })
        .collect();

    let gpu_text = snap
        .gpu
        .as_ref()
        .map(|g| {
            format!(
                "{} (Load: {} | Temp: {})",
                g.name,
                g.utilization_percent
                    .map(|u| format!("{:.0}%", u))
                    .unwrap_or_else(|| "-".into()),
                g.temperature_c
                    .map(|t| format!("{:.0}°C", t))
                    .unwrap_or_else(|| "-".into())
            )
        })
        .unwrap_or_else(|| "-".into());

    let bat_text = battery
        .as_ref()
        .map(|b| {
            if b.has_battery {
                format!(
                    "{}% ({}) | Health: {} | Cycles: {} | Plan: {}",
                    b.charge_percent,
                    b.status,
                    b.health_percent
                        .map(|h| format!("{:.1}%", h))
                        .unwrap_or_else(|| "N/A".into()),
                    b.cycle_count
                        .map(|c| c.to_string())
                        .unwrap_or_else(|| "-".into()),
                    b.power_plan
                )
            } else {
                format!("Desktop / AC Power | Plan: {}", b.power_plan)
            }
        })
        .unwrap_or_else(|| "-".into());

    let html = format!(
        r#"<!doctype html>
<html lang="id"><head><meta charset="utf-8"><title>MyDevice Health Report — {host}</title>
<style>
body{{font-family:'Segoe UI',system-ui,sans-serif;background:#0f172a;color:#e2e8f0;margin:0;padding:32px;line-height:1.5}}
.wrap{{max-width:960px;margin:0 auto}}
h1{{margin:0 0 6px;color:#38bdf8}} .sub{{color:#94a3b8;font-size:13px;margin-bottom:24px}}
.card{{background:#1e293b;border:1px solid #334155;border-radius:14px;padding:20px;margin-bottom:18px}}
h2{{margin:0 0 12px;font-size:16px;color:#f8fafc;border-bottom:1px solid #334155;padding-bottom:8px}}
table{{width:100%;border-collapse:collapse;font-size:13px}}
th,td{{text-align:left;padding:8px 10px;border-bottom:1px solid #334155}}
th{{color:#94a3b8;font-size:11px;text-transform:uppercase}}
.kpi{{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-bottom:18px}}
.kpi div{{background:#1e293b;border:1px solid #334155;border-radius:12px;padding:14px}}
.kpi small{{color:#94a3b8;display:block;font-size:11px}} .kpi strong{{font-size:20px;color:#34d399}}
.badge{{padding:2px 8px;border-radius:99px;font-size:11px;font-weight:700}}
.ok{{background:#064e3b;color:#34d399}} .warning{{background:#78350f;color:#fbbf24}}
.critical{{background:#7f1d1d;color:#f87171}} .unknown{{background:#334155;color:#cbd5e1}}
@media print{{body{{background:#fff;color:#0f172a}} .card,.kpi div{{background:#fff;border-color:#cbd5e1}}}}
</style></head><body><div class="wrap">
<h1>MyDevice Pro — Laporan Kesehatan Perangkat</h1>
<div class="sub">Host: <strong>{host}</strong> &middot; User: {user} &middot; Dibuat: {now}</div>
<div class="kpi">
<div><small>Skor Keamanan</small><strong>{score}/100</strong></div>
<div><small>CPU Load</small><strong>{cpu:.1}%</strong></div>
<div><small>RAM Terpakai</small><strong>{ram:.1}%</strong></div>
<div><small>Proses Aktif</small><strong>{procs}</strong></div>
</div>
<div class="card"><h2>Spesifikasi Perangkat</h2>
<table>
<tr><th>Sistem Operasi</th><td>{os} (Kernel {kernel})</td></tr>
<tr><th>Model Perangkat</th><td>{model}</td></tr>
<tr><th>Processor</th><td>{cpu_brand} ({cores} logical)</td></tr>
<tr><th>GPU</th><td>{gpu}</td></tr>
<tr><th>RAM</th><td>{ram_spec}</td></tr>
<tr><th>Baterai & Power Plan</th><td>{bat}</td></tr>
</table></div>
<div class="card"><h2>Storage Partisi</h2>
<table><thead><tr><th>Drive</th><th>Format</th><th>Penggunaan</th></tr></thead><tbody>{disk_rows}</tbody></table></div>
<div class="card"><h2>Kesehatan SSD / HDD (S.M.A.R.T.)</h2>
<table><thead><tr><th>Model</th><th>Tipe</th><th>Status</th><th>Suhu</th><th>Wear</th></tr></thead><tbody>{smart_rows}</tbody></table></div>
<div class="card"><h2>Audit Keamanan Windows</h2>
<table><thead><tr><th>Pemeriksaan</th><th>Status</th><th>Detail</th></tr></thead><tbody>{sec_rows}</tbody></table></div>
</div></body></html>"#,
        host = html_escape(&snap.hostname),
        user = html_escape(&snap.username),
        now = html_escape(&now_str),
        score = sec.score,
        cpu = snap.cpu_usage,
        ram = snap.memory_percent,
        procs = snap.process_count,
        os = html_escape(&snap.os_version),
        kernel = html_escape(&snap.kernel_version),
        model = html_escape(
            &hw.as_ref()
                .map(|h| format!("{} {}", h.manufacturer, h.model))
                .unwrap_or_else(|| "-".into())
        ),
        cpu_brand = html_escape(&snap.cpu_brand),
        cores = snap.cpu_cores.len(),
        gpu = html_escape(&gpu_text),
        ram_spec = html_escape(
            &hw.as_ref()
                .map(|h| h.ram_summary.clone())
                .unwrap_or_else(|| format!("{:.1} GB", snap.memory_total as f64 / 1073741824.0))
        ),
        bat = html_escape(&bat_text),
        disk_rows = disk_rows,
        smart_rows = if smart_rows.is_empty() {
            "<tr><td colspan='5'>Sensor S.M.A.R.T. tidak tersedia / memerlukan hak Administrator</td></tr>".into()
        } else {
            smart_rows
        },
        sec_rows = sec_rows,
    );

    fs::write(&report_path, html)
        .map_err(|e| format!("Gagal menyimpan laporan HTML: {e}"))?;

    // Open report cleanly via native Win32 ShellExecuteW (no cmd.exe)
    let _ = shell_execute_open(&report_path);

    Ok(report_path)
}

pub fn get_battery_health() -> Result<BatteryHealthReport, String> {
    let script = r#"
$b = Get-CimInstance -ClassName Win32_Battery -ErrorAction SilentlyContinue | Select-Object -First 1
$planRaw = powercfg /getactivescheme 2>$null | Out-String
$plan = if ($planRaw -match '\((.+)\)') { $Matches[1] } else { "Default" }

if ($null -eq $b) {
    $obj = [PSCustomObject]@{
        hasBattery = $false
        name = "Desktop / No Battery"
        status = "AC Power"
        chargePercent = 100
        designCapacityMwh = $null
        fullChargeCapacityMwh = $null
        healthPercent = $null
        cycleCount = $null
        powerPlan = $plan
    }
    $obj | ConvertTo-Json -Compress
    exit 0
}

$staticData = Get-CimInstance -Namespace root\wmi -ClassName BatteryStaticData -ErrorAction SilentlyContinue | Select-Object -First 1
$fullData = Get-CimInstance -Namespace root\wmi -ClassName BatteryFullChargedCapacity -ErrorAction SilentlyContinue | Select-Object -First 1
$cycleData = Get-CimInstance -Namespace root\wmi -ClassName BatteryCycleCount -ErrorAction SilentlyContinue | Select-Object -First 1

$design = if ($staticData -and $staticData.DesignedCapacity -gt 0) { [uint64]$staticData.DesignedCapacity } else { $null }
$full = if ($fullData -and $fullData.FullChargedCapacity -gt 0) { [uint64]$fullData.FullChargedCapacity } else { $null }
$cycles = if ($cycleData -and $cycleData.CycleCount -gt 0) { [uint32]$cycleData.CycleCount } else { $null }
$health = if ($design -and $full -and $design -gt 0) { [math]::Round(($full / $design) * 100, 1) } else { $null }

$stMap = @{ 1="Discharging"; 2="AC Power"; 3="Fully Charged"; 4="Low"; 5="Critical"; 6="Charging"; 7="Charging High"; 8="Charging Low"; 9="Charging Critical" }
$stText = $stMap[[int]$b.BatteryStatus]
if (-not $stText) { $stText = "Active" }

$obj = [PSCustomObject]@{
    hasBattery = $true
    name = [string]$b.Name
    status = $stText
    chargePercent = [math]::Min(100, [math]::Max(0, [int]$b.EstimatedChargeRemaining))
    designCapacityMwh = $design
    fullChargeCapacityMwh = $full
    healthPercent = $health
    cycleCount = $cycles
    powerPlan = $plan
}
$obj | ConvertTo-Json -Compress
"#;

    let out = run_hidden_powershell(script)?;
    serde_json::from_str::<BatteryHealthReport>(&out)
        .map_err(|e| format!("Gagal mem-parsing laporan baterai: {e}"))
}

pub fn open_path_in_explorer(path_str: &str) -> Result<String, String> {
    let normalized = path_str.trim().replace('/', "\\");
    let p = Path::new(&normalized);
    if !p.exists() {
        return Err(format!("Path tidak ditemukan: {}", path_str));
    }
    let mut cmd = Command::new("explorer");
    if p.is_file() {
        // Passing "/select," and the path as separate args works reliably even when path contains spaces
        cmd.args(["/select,", &normalized]);
    } else {
        cmd.arg(&normalized);
    }
    cmd.spawn()
        .map_err(|e| format!("Gagal membuka Windows Explorer: {e}"))?;
    Ok("Windows Explorer dibuka.".into())
}

pub fn run_quick_action(action: &str) -> Result<ActionResponse, String> {
    match action {
        "flush_dns" => {
            let mut cmd = Command::new("ipconfig");
            cmd.arg("/flushdns");
            #[cfg(windows)]
            cmd.creation_flags(CREATE_NO_WINDOW);
            let out = cmd.output().map_err(|e| format!("Gagal flush DNS: {e}"))?;
            let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
            let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
            let ok = out.status.success();
            Ok(ActionResponse {
                ok,
                message: if ok {
                    "DNS Resolver Cache berhasil dibersihkan.".into()
                } else {
                    "Gagal membersihkan DNS Resolver Cache.".into()
                },
                output: Some(if !stdout.is_empty() { stdout } else { stderr }),
            })
        }
        "battery_report" => {
            let temp = std::env::var("TEMP").unwrap_or_else(|_| "C:\\Windows\\Temp".into());
            let report_path = format!("{}\\mydevice-battery-report.html", temp);
            let mut cmd = Command::new("powercfg");
            cmd.args(["/batteryreport", "/output", &report_path]);
            #[cfg(windows)]
            cmd.creation_flags(CREATE_NO_WINDOW);
            let out = cmd
                .output()
                .map_err(|e| format!("Gagal membuat battery report: {e}"))?;
            if out.status.success() {
                let _ = shell_execute_open(&report_path);
                Ok(ActionResponse {
                    ok: true,
                    message: format!("Battery Report dibuat dan dibuka: {}", report_path),
                    output: Some(report_path),
                })
            } else {
                let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
                Ok(ActionResponse {
                    ok: false,
                    message: "Gagal membuat laporan baterai (mungkin perangkat tidak memiliki baterai).".into(),
                    output: Some(err),
                })
            }
        }
        "defender_quick_scan" => {
            let pf = std::env::var("ProgramFiles").unwrap_or_else(|_| r"C:\Program Files".into());
            let mpcmd = format!(r"{}\Windows Defender\MpCmdRun.exe", pf);
            if Path::new(&mpcmd).is_file() {
                let mut cmd = Command::new(&mpcmd);
                cmd.args(["-Scan", "-ScanType", "1"]);
                #[cfg(windows)]
                cmd.creation_flags(CREATE_NO_WINDOW);
                cmd.spawn()
                    .map_err(|e| format!("Gagal memulai Windows Defender Quick Scan: {e}"))?;
                Ok(ActionResponse {
                    ok: true,
                    message: "Quick Scan Windows Defender dimulai di latar belakang!".into(),
                    output: Some(mpcmd),
                })
            } else {
                let mut cmd = Command::new("powershell");
                cmd.args([
                    "-NoProfile",
                    "-NonInteractive",
                    "-ExecutionPolicy",
                    "Bypass",
                    "-Command",
                    "Start-MpScan -ScanType QuickScan",
                ]);
                #[cfg(windows)]
                cmd.creation_flags(CREATE_NO_WINDOW);
                cmd.spawn()
                    .map_err(|e| format!("Gagal memulai Windows Defender Quick Scan: {e}"))?;
                Ok(ActionResponse {
                    ok: true,
                    message: "Quick Scan Windows Defender dimulai di latar belakang!".into(),
                    output: None,
                })
            }
        }
        "open_windows_security" => {
            let _ = Command::new("explorer").arg("windowsdefender:").spawn();
            Ok(ActionResponse {
                ok: true,
                message: "Windows Security dibuka.".into(),
                output: None,
            })
        }
        "open_windows_update" => {
            let _ = Command::new("explorer").arg("ms-settings:windowsupdate").spawn();
            Ok(ActionResponse {
                ok: true,
                message: "Windows Update dibuka.".into(),
                output: None,
            })
        }
        "open_task_manager" => {
            let _ = shell_execute_open("taskmgr.exe");
            Ok(ActionResponse {
                ok: true,
                message: "Task Manager dibuka.".into(),
                output: None,
            })
        }
        "open_resource_monitor" => {
            let _ = Command::new("perfmon").arg("/res").spawn();
            Ok(ActionResponse {
                ok: true,
                message: "Resource Monitor dibuka.".into(),
                output: None,
            })
        }
        "restart_as_admin" => {
            let exe = std::env::current_exe()
                .map_err(|e| format!("Gagal mendapatkan path aplikasi: {e}"))?;
            let exe_str = exe.to_string_lossy().to_string();
            // Pass --wait-pid so the new elevated process waits for this instance to release the single-instance lock
            let wait_arg = format!("--wait-pid {}", std::process::id());
            match shell_execute_runas_with_args(&exe_str, Some(&wait_arg)) {
                Ok(_) => Ok(ActionResponse {
                    ok: true,
                    message: "Membuka ulang MyDevice dengan hak Administrator...".into(),
                    output: None,
                }),
                Err(msg) => Ok(ActionResponse {
                    ok: false,
                    message: msg,
                    output: None,
                }),
            }
        }
        _ => Err(format!("Aksi tidak dikenal: {}", action)),
    }
}

pub fn get_privacy_tweaks() -> Vec<PrivacyTweakItem> {
    let mut items = Vec::new();
    #[cfg(windows)]
    {
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);

        // 1. Advertising ID
        let adv_enabled: u32 = hkcu
            .open_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\AdvertisingInfo")
            .and_then(|k| k.get_value("Enabled"))
            .unwrap_or(1);
        items.push(PrivacyTweakItem {
            id: "advertising_id".into(),
            title: "Matikan Windows Advertising ID".into(),
            description: "Mencegah aplikasi melacak ID iklan lintas aplikasi di profil akun Windows Anda.".into(),
            is_hardened: adv_enabled == 0,
            status_label: if adv_enabled == 0 { "Terlindungi".into() } else { "Default Windows".into() },
        });

        // 2. Tailored Experiences
        let tailored: u32 = hkcu
            .open_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Privacy")
            .and_then(|k| k.get_value("TailoredExperiencesWithDiagnosticDataEnabled"))
            .unwrap_or(1);
        items.push(PrivacyTweakItem {
            id: "tailored_experiences".into(),
            title: "Matikan Tailored Experiences (Rekomendasi Diagnostik)".into(),
            description: "Menghentikan Microsoft menggunakan data diagnostik untuk menampilkan iklan & saran personal.".into(),
            is_hardened: tailored == 0,
            status_label: if tailored == 0 { "Terlindungi".into() } else { "Default Windows".into() },
        });

        // 3. Start Menu Bing Web Search Suggestions
        let bing_off: u32 = hkcu
            .open_subkey("Software\\Policies\\Microsoft\\Windows\\Explorer")
            .and_then(|k| k.get_value("DisableSearchBoxSuggestions"))
            .unwrap_or(0);
        items.push(PrivacyTweakItem {
            id: "start_bing_search".into(),
            title: "Matikan Saran Web/Bing di Start Menu".into(),
            description: "Membuat pencarian Start Menu lebih cepat & lokal tanpa mengirim ketikan ke Bing.".into(),
            is_hardened: bing_off == 1,
            status_label: if bing_off == 1 { "Terlindungi".into() } else { "Default Windows".into() },
        });

        // 4. Windows Tips & Suggested Content
        let tips_on: u32 = hkcu
            .open_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager")
            .and_then(|k| k.get_value("SubscribedContent-338389Enabled"))
            .unwrap_or(1);
        items.push(PrivacyTweakItem {
            id: "windows_tips".into(),
            title: "Matikan Tips & Saran Promosi Windows".into(),
            description: "Menonaktifkan notifikasi saran fitur dan konten promosi di Settings & Start Menu.".into(),
            is_hardened: tips_on == 0,
            status_label: if tips_on == 0 { "Terlindungi".into() } else { "Default Windows".into() },
        });
    }
    items
}

pub fn set_privacy_tweak(id: &str, harden: bool) -> Result<String, String> {
    #[cfg(windows)]
    {
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        match id {
            "advertising_id" => {
                let (k, _) = hkcu
                    .create_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\AdvertisingInfo")
                    .map_err(|e| format!("Gagal menulis Registry: {e}"))?;
                k.set_value("Enabled", &(if harden { 0u32 } else { 1u32 }))
                    .map_err(|e| format!("Gagal mengubah Advertising ID: {e}"))?;
                Ok(if harden {
                    "Windows Advertising ID dinonaktifkan.".into()
                } else {
                    "Windows Advertising ID dikembalikan ke default.".into()
                })
            }
            "tailored_experiences" => {
                let (k, _) = hkcu
                    .create_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Privacy")
                    .map_err(|e| format!("Gagal menulis Registry: {e}"))?;
                k.set_value(
                    "TailoredExperiencesWithDiagnosticDataEnabled",
                    &(if harden { 0u32 } else { 1u32 }),
                )
                .map_err(|e| format!("Gagal mengubah Tailored Experiences: {e}"))?;
                Ok(if harden {
                    "Tailored Experiences dinonaktifkan.".into()
                } else {
                    "Tailored Experiences dikembalikan ke default.".into()
                })
            }
            "start_bing_search" => {
                let (k, _) = hkcu
                    .create_subkey("Software\\Policies\\Microsoft\\Windows\\Explorer")
                    .map_err(|e| format!("Gagal menulis Registry: {e}"))?;
                k.set_value("DisableSearchBoxSuggestions", &(if harden { 1u32 } else { 0u32 }))
                    .map_err(|e| format!("Gagal mengubah Start Search: {e}"))?;
                Ok(if harden {
                    "Saran web Start Menu dinonaktifkan (efektif setelah restart Explorer/sign-in).".into()
                } else {
                    "Saran web Start Menu dikembalikan ke default.".into()
                })
            }
            "windows_tips" => {
                let (k, _) = hkcu
                    .create_subkey(
                        "Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager",
                    )
                    .map_err(|e| format!("Gagal menulis Registry: {e}"))?;
                let v = if harden { 0u32 } else { 1u32 };
                k.set_value("SubscribedContent-338389Enabled", &v)
                    .map_err(|e| format!("Gagal mengubah Windows Tips: {e}"))?;
                let _ = k.set_value("SubscribedContent-338393Enabled", &v);
                Ok(if harden {
                    "Tips & saran promosi Windows dinonaktifkan.".into()
                } else {
                    "Tips & saran promosi Windows dikembalikan ke default.".into()
                })
            }
            _ => Err(format!("Pengaturan privasi tidak dikenal: {}", id)),
        }
    }
    #[cfg(not(windows))]
    {
        let _ = (id, harden);
        Err("Hanya didukung di Windows.".into())
    }
}

pub fn restore_privacy_defaults() -> Result<String, String> {
    let mut failures: Vec<String> = Vec::new();
    for id in [
        "advertising_id",
        "tailored_experiences",
        "start_bing_search",
        "windows_tips",
    ] {
        if let Err(e) = set_privacy_tweak(id, false) {
            failures.push(format!("{}: {}", id, e));
        }
    }
    if failures.is_empty() {
        Ok("Semua pengaturan privasi Windows berhasil dikembalikan ke default.".into())
    } else {
        Err(format!(
            "Sebagian pengaturan gagal dikembalikan: {}",
            failures.join("; ")
        ))
    }
}

fn parse_semver_tuple(v: &str) -> Option<(u64, u64, u64)> {
    let clean = v
        .trim()
        .trim_start_matches(['v', 'V'])
        .split(['-', '+'])
        .next()?;
    let mut parts = clean.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    let patch = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    Some((major, minor, patch))
}

pub async fn check_github_updates() -> Result<UpdateCheckResult, String> {
    let current = env!("CARGO_PKG_VERSION").to_string();
    let repo_url = "https://github.com/mosyahi/mydevice/releases".to_string();
    let api_url = "https://api.github.com/repos/mosyahi/mydevice/releases/latest";

    let client = reqwest::Client::builder()
        .https_only(true)
        .timeout(std::time::Duration::from_secs(10))
        .user_agent(format!("MyDevice/{}", current))
        .build()
        .map_err(|e| format!("Gagal membuat HTTP client: {e}"))?;

    match client.get(api_url).send().await {
        Ok(resp) => {
            let status = resp.status().as_u16();
            if status == 404 {
                return Ok(UpdateCheckResult {
                    current_version: current.clone(),
                    latest_version: current,
                    has_update: false,
                    release_url: repo_url,
                    message: "Anda menggunakan versi terbaru (belum ada tag rilis resmi di GitHub Releases).".into(),
                });
            }
            if status != 200 {
                return Err(format!("GitHub API mengembalikan status HTTP {}.", status));
            }
            let json = resp
                .json::<serde_json::Value>()
                .await
                .map_err(|e| format!("Gagal membaca respons GitHub: {e}"))?;
            let tag = json["tag_name"]
                .as_str()
                .unwrap_or(&current)
                .trim()
                .trim_start_matches(['v', 'V'])
                .to_string();
            let url = json["html_url"]
                .as_str()
                .map(|s| s.to_string())
                .unwrap_or(repo_url);
            let has_update = match (parse_semver_tuple(&tag), parse_semver_tuple(&current)) {
                (Some(latest_v), Some(curr_v)) => latest_v > curr_v,
                _ => !tag.is_empty() && tag != current,
            };
            Ok(UpdateCheckResult {
                current_version: current.clone(),
                latest_version: tag.clone(),
                has_update,
                release_url: url,
                message: if has_update {
                    format!("Versi baru v{} tersedia di GitHub Releases!", tag)
                } else {
                    format!("MyDevice v{} sudah versi terbaru.", current)
                },
            })
        }
        Err(e) => Err(format!("Gagal memeriksa pembaruan GitHub: {}", e)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_windows_power_plan_guids_strictly() {
        assert!(is_valid_windows_guid("381b4222-f694-41f0-9685-ff5bb260df2e"));
        assert!(!is_valid_windows_guid("381b4222-f694-41f0-9685-ff5bb260df2e;calc"));
        assert!(!is_valid_windows_guid("short-guid"));
        assert!(!is_valid_windows_guid("zzzzzzzz-zzzz-zzzz-zzzz-zzzzzzzzzzzz"));
    }

    #[test]
    fn compares_semver_versions_correctly() {
        assert!(parse_semver_tuple("v2.8.1") > parse_semver_tuple("2.8.0"));
        assert!(parse_semver_tuple("V2.10.0") > parse_semver_tuple("2.9.9"));
        assert!(!(parse_semver_tuple("v2.7.0") > parse_semver_tuple("2.8.0")));
        assert_eq!(parse_semver_tuple("v2.8.0"), parse_semver_tuple("2.8.0"));
    }
}
