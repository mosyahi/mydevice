use crate::i18n::{is_en, tr};
use crate::models::{
    ActionResponse, BatteryHealthReport, CrashingAppSummary, DiskHealthInfo, DisplayModeInfo,
    GithubCommunityStats, GpuDriverInfo, HardwareSpec, PowerPlanInfo, PrivacyTweakItem,
    RamHealthReport, RamSlotInfo, StabilityEventItem, StabilityHealthReport,
    ThermalGpuHealthReport, UpdateCheckResult, WakeLockEntry, WakeLockReport,
};
use std::collections::HashMap;
use crate::monitor::{capture_snapshot, check_is_admin, run_hidden_powershell, MonitorState};
use crate::sysbin;
use crate::win_telemetry::{
    get_memory_counters_native, query_nvme_smart_native, shell_execute_open,
    shell_execute_runas_with_args,
};
use crate::security::run_security_audit;
use chrono::Local;
use serde::Deserialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Mutex, OnceLock};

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
$gpus = @(Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue | Where-Object { $_.Name } | ForEach-Object { [string]$_.Name })
$mb = Get-CimInstance Win32_BaseBoard -ErrorAction SilentlyContinue | Select-Object -First 1
$bios = Get-CimInstance Win32_BIOS -ErrorAction SilentlyContinue | Select-Object -First 1
$os = Get-CimInstance Win32_OperatingSystem -ErrorAction SilentlyContinue | Select-Object -First 1
$ramSticks = @(Get-CimInstance Win32_PhysicalMemory -ErrorAction SilentlyContinue)
$ramTotalGB = [math]::Round(($ramSticks | Measure-Object -Property Capacity -Sum).Sum / 1GB, 1)
$ramSpeed = ($ramSticks | Select-Object -First 1).Speed
$ramDesc = "$ramTotalGB GB ($($ramSticks.Count) slot" + $(if ($ramSpeed) { ", $ramSpeed MHz)" } else { ")" })
$memArrays = @(Get-CimInstance Win32_PhysicalMemoryArray -ErrorAction SilentlyContinue)
$ramMaxKb = ($memArrays | Measure-Object -Property MaxCapacity -Sum).Sum
$ramMaxGb = if ($ramMaxKb -and $ramMaxKb -gt 0) { [math]::Round(($ramMaxKb / 1048576.0), 0) } else { $null }
$ramSlotsTotalRaw = ($memArrays | Measure-Object -Property MemoryDevices -Sum).Sum
$ramSlotsTotal = if ($ramSlotsTotalRaw -and $ramSlotsTotalRaw -gt 0) { [uint32]$ramSlotsTotalRaw } else { $null }
$ips = @(Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } | Select-Object -ExpandProperty IPAddress | Select-Object -Unique)
$macs = @(Get-NetAdapter -ErrorAction SilentlyContinue | Where-Object { $_.Status -eq 'Up' -and $_.MacAddress -and -not $_.Virtual } | Select-Object -ExpandProperty MacAddress | Select-Object -Unique)
$audio = @(Get-CimInstance Win32_SoundDevice -ErrorAction SilentlyContinue | Where-Object { $_.Status -eq 'OK' -and $_.Name } | Select-Object -ExpandProperty Name | Select-Object -Unique)

$biosDate = ""
if ($bios -and $bios.ReleaseDate) {
    try { $biosDate = ([datetime]$bios.ReleaseDate).ToString("yyyy-MM-dd") } catch { $biosDate = "" }
}
$serialRaw = ""
if ($bios -and $bios.SerialNumber) { $serialRaw = [string]$bios.SerialNumber.Trim() }
if (-not $serialRaw -or $serialRaw -match '^(To be filled|Default string|None|System Serial|O\.E\.M\.|Not Applicable)') {
    $mbSer = if ($mb -and $mb.SerialNumber) { [string]$mb.SerialNumber.Trim() } else { "" }
    if ($mbSer -and $mbSer -notmatch '^(To be filled|Default string|None|System Serial|O\.E\.M\.|Not Applicable)') {
        $serialRaw = $mbSer
    } else {
        $serialRaw = ""
    }
}

$secureBoot = $null
try { $secureBoot = [bool](Confirm-SecureBootUEFI -ErrorAction Stop) } catch { $secureBoot = $null }

$bootMode = ""
if ($env:firmware_type) {
    $bootMode = [string]$env:firmware_type
} elseif ($null -ne $secureBoot) {
    $bootMode = "UEFI"
} else {
    try {
        $peType = (Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control' -Name 'PEFirmwareType' -ErrorAction Stop).PEFirmwareType
        if ($peType -eq 2) { $bootMode = "UEFI" } elseif ($peType -eq 1) { $bootMode = "Legacy BIOS" }
    } catch { $bootMode = "" }
}
if (-not $bootMode) { $bootMode = "UEFI" }

$tpmPresent = $null
try {
    $tpmObj = Get-Tpm -ErrorAction Stop
    if ($null -ne $tpmObj) { $tpmPresent = [bool]$tpmObj.TpmReady }
} catch { $tpmPresent = $null }

$osInstallDate = ""
if ($os -and $os.InstallDate) {
    try { $osInstallDate = ([datetime]$os.InstallDate).ToString("yyyy-MM-dd") } catch { $osInstallDate = "" }
}
$osDisplayVersion = ""
try {
    $dv = (Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion' -ErrorAction SilentlyContinue).DisplayVersion
    if ($dv) { $osDisplayVersion = [string]$dv }
} catch { $osDisplayVersion = "" }

$cpuCores = if ($cpu -and $cpu.NumberOfCores) { [uint32]$cpu.NumberOfCores } else { $null }
$cpuThreads = if ($cpu -and $cpu.NumberOfLogicalProcessors) { [uint32]$cpu.NumberOfLogicalProcessors } else { $null }
$cpuBaseMhz = if ($cpu -and $cpu.MaxClockSpeed) { [uint32]$cpu.MaxClockSpeed } else { $null }
$cpuL2Kb = if ($cpu -and $cpu.L2CacheSize) { [uint32]$cpu.L2CacheSize } else { $null }
$cpuL3Kb = if ($cpu -and $cpu.L3CacheSize) { [uint32]$cpu.L3CacheSize } else { $null }
$cpuSocket = if ($cpu -and $cpu.SocketDesignation) { [string]$cpu.SocketDesignation.Trim() } else { "" }
$virtEnabled = if ($cpu -and $null -ne $cpu.VirtualizationFirmwareEnabled) { [bool]$cpu.VirtualizationFirmwareEnabled } else { $null }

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
    cpuCores = $cpuCores
    cpuThreads = $cpuThreads
    cpuBaseMhz = $cpuBaseMhz
    cpuL2Kb = $cpuL2Kb
    cpuL3Kb = $cpuL3Kb
    cpuSocket = $cpuSocket
    virtualizationEnabled = $virtEnabled
    biosReleaseDate = $biosDate
    serialNumber = $serialRaw
    bootMode = $bootMode
    secureBoot = $secureBoot
    tpmPresent = $tpmPresent
    osDisplayVersion = $osDisplayVersion
    osInstallDate = $osInstallDate
    ramMaxCapacityGb = $ramMaxGb
    ramSlotsTotal = $ramSlotsTotal
    ramSlotsUsed = [uint32]$ramSticks.Count
    macAddresses = $macs
    audioDevices = $audio
}
$obj | ConvertTo-Json -Compress
"#;

    let out = run_hidden_powershell(script)?;
    serde_json::from_str::<HardwareSpec>(&out).map_err(|e| {
        if is_en() {
            format!("Failed to parse hardware info: {e}")
        } else {
            format!("Gagal mem-parsing info hardware: {e}")
        }
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawDiskHealthInfo {
    device_id: Option<String>,
    friendly_name: String,
    media_type: String,
    bus_type: String,
    health_status: String,
    size_gb: f64,
    temperature_c: Option<i32>,
    wear_percent: Option<u32>,
    power_on_hours: Option<u64>,
    read_errors: Option<u64>,
    write_errors: Option<u64>,
}

pub fn get_disk_health() -> Result<Vec<DiskHealthInfo>, String> {
    let script = r#"
$disks = Get-PhysicalDisk -ErrorAction SilentlyContinue | ForEach-Object {
    $rel = $_ | Get-StorageReliabilityCounter -ErrorAction SilentlyContinue
    [PSCustomObject]@{
        deviceId = [string]$_.DeviceId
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
    let raw_disks: Vec<RawDiskHealthInfo> = if trimmed.starts_with('[') {
        serde_json::from_str::<Vec<RawDiskHealthInfo>>(trimmed)
    } else {
        serde_json::from_str::<RawDiskHealthInfo>(trimmed).map(|single| vec![single])
    }
    .map_err(|e| crate::i18n::err("Gagal membaca status kesehatan SSD/HDD", "Failed to read SSD/HDD health status", e))?;

    Ok(raw_disks
        .into_iter()
        .map(|mut d| {
            // Native Win32 NVMe SMART Log Page 0x02 fallback when Windows stornvme WMI omits PowerOnHours/Temp/Wear
            if (d.power_on_hours.is_none()
                || d.temperature_c.is_none()
                || d.wear_percent.is_none())
                && d.bus_type.eq_ignore_ascii_case("NVMe")
            {
                if let Some(idx) = d
                    .device_id
                    .as_deref()
                    .and_then(|s| s.trim().parse::<u32>().ok())
                {
                    if let Some(nvme) = query_nvme_smart_native(idx) {
                        if d.temperature_c.is_none() {
                            d.temperature_c = nvme.temperature_c;
                        }
                        if d.wear_percent.is_none() {
                            d.wear_percent = nvme.wear_percent;
                        }
                        if d.power_on_hours.is_none() {
                            d.power_on_hours = nvme.power_on_hours;
                        }
                    }
                }
            }
            DiskHealthInfo {
                friendly_name: d.friendly_name,
                media_type: d.media_type,
                bus_type: d.bus_type,
                health_status: d.health_status,
                size_gb: d.size_gb,
                temperature_c: d.temperature_c,
                wear_percent: d.wear_percent,
                power_on_hours: d.power_on_hours,
                read_errors: d.read_errors,
                write_errors: d.write_errors,
            }
        })
        .collect())
}

pub fn map_smbios_memory_type(smbios: Option<u32>, legacy: Option<u32>) -> String {
    match smbios {
        Some(34) => "DDR5".into(),
        Some(35) => "LPDDR5".into(),
        Some(26) => "DDR4".into(),
        Some(30) => "LPDDR4".into(),
        Some(24) => "DDR3".into(),
        Some(29) => "LPDDR3".into(),
        Some(21) => "DDR2".into(),
        Some(20) => "DDR".into(),
        _ => match legacy {
            Some(26) => "DDR4".into(),
            Some(24) => "DDR3".into(),
            Some(21) => "DDR2".into(),
            Some(20) => "DDR".into(),
            _ => "RAM".into(),
        },
    }
}

pub fn map_ram_form_factor(code: Option<u32>) -> String {
    match code {
        Some(8) => "DIMM".into(),
        Some(12) => "SO-DIMM".into(),
        Some(13) => "RIMM".into(),
        Some(15) => "FB-DIMM".into(),
        Some(16) => "Die".into(),
        _ => "Onboard / Standard".into(),
    }
}

pub fn infer_channel_mode(used_slots: usize) -> String {
    match used_slots {
        0 => "Unknown".into(),
        1 => "Single-Channel".into(),
        2 => "Dual-Channel".into(),
        4 => "Quad-Channel".into(),
        n => format!("{}-Slot Active", n),
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawRamSlot {
    device_locator: Option<String>,
    bank_label: Option<String>,
    capacity: Option<u64>,
    configured_clock_speed: Option<u32>,
    speed: Option<u32>,
    smbios_memory_type: Option<u32>,
    memory_type: Option<u32>,
    form_factor: Option<u32>,
    manufacturer: Option<String>,
    part_number: Option<String>,
    configured_voltage: Option<u32>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawStaticRamPayload {
    slots: Vec<RawRamSlot>,
    total_slots: Option<u32>,
    whea_error_count: Option<u32>,
}

#[derive(Debug, Clone)]
struct StaticRamInfo {
    slots: Vec<RamSlotInfo>,
    total_slots: Option<u32>,
    whea_error_count: u32,
}

static STATIC_RAM_CACHE: OnceLock<Mutex<Option<StaticRamInfo>>> = OnceLock::new();

fn fetch_static_ram_info() -> StaticRamInfo {
    let script = r#"
$sticks = @(Get-CimInstance Win32_PhysicalMemory -ErrorAction SilentlyContinue | ForEach-Object {
    [PSCustomObject]@{
        deviceLocator = [string]$_.DeviceLocator
        bankLabel = [string]$_.BankLabel
        capacity = if ($_.Capacity) { [uint64]$_.Capacity } else { [uint64]0 }
        configuredClockSpeed = if ($_.ConfiguredClockSpeed) { [uint32]$_.ConfiguredClockSpeed } else { $null }
        speed = if ($_.Speed) { [uint32]$_.Speed } else { $null }
        smbiosMemoryType = if ($_.SMBIOSMemoryType) { [uint32]$_.SMBIOSMemoryType } else { $null }
        memoryType = if ($_.MemoryType) { [uint32]$_.MemoryType } else { $null }
        formFactor = if ($_.FormFactor) { [uint32]$_.FormFactor } else { $null }
        manufacturer = ([string]$_.Manufacturer).Trim()
        partNumber = ([string]$_.PartNumber).Trim()
        configuredVoltage = if ($_.ConfiguredVoltage) { [uint32]$_.ConfiguredVoltage } else { $null }
    }
})
$arr = @(Get-CimInstance Win32_PhysicalMemoryArray -ErrorAction SilentlyContinue)
$totalSlots = ($arr | Measure-Object -Property MemoryDevices -Sum).Sum
$wheaCount = 0
try {
    $events = @(Get-WinEvent -FilterHashtable @{
        LogName = 'System'
        ProviderName = 'Microsoft-Windows-WHEA-Logger'
        StartTime = (Get-Date).AddDays(-30)
    } -ErrorAction SilentlyContinue | Where-Object { $_.Message -match 'Memory|ECC|DRAM' })
    $wheaCount = $events.Count
} catch {
    $wheaCount = 0
}
[PSCustomObject]@{
    slots = $sticks
    totalSlots = if ($totalSlots -and $totalSlots -gt 0) { [uint32]$totalSlots } else { $null }
    wheaErrorCount = [uint32]$wheaCount
} | ConvertTo-Json -Depth 4 -Compress
"#;

    let Ok(out) = run_hidden_powershell(script) else {
        return StaticRamInfo {
            slots: Vec::new(),
            total_slots: None,
            whea_error_count: 0,
        };
    };
    let Ok(payload) = serde_json::from_str::<RawStaticRamPayload>(out.trim()) else {
        return StaticRamInfo {
            slots: Vec::new(),
            total_slots: None,
            whea_error_count: 0,
        };
    };

    let slots = payload
        .slots
        .into_iter()
        .enumerate()
        .map(|(idx, s)| {
            let loc = s
                .device_locator
                .as_deref()
                .map(str::trim)
                .filter(|v| !v.is_empty())
                .or_else(|| {
                    s.bank_label
                        .as_deref()
                        .map(str::trim)
                        .filter(|v| !v.is_empty())
                })
                .map(str::to_string)
                .unwrap_or_else(|| format!("DIMM {}", idx + 1));
            let speed_mhz = s.configured_clock_speed.filter(|&v| v > 0).or(s.speed.filter(|&v| v > 0));
            let manufacturer = s
                .manufacturer
                .as_deref()
                .map(str::trim)
                .filter(|v| !v.is_empty() && !v.eq_ignore_ascii_case("unknown"))
                .map(str::to_string)
                .unwrap_or_else(|| "-".into());
            let part_number = s
                .part_number
                .as_deref()
                .map(str::trim)
                .filter(|v| !v.is_empty() && !v.eq_ignore_ascii_case("unknown"))
                .map(str::to_string)
                .unwrap_or_else(|| "-".into());
            RamSlotInfo {
                device_locator: loc,
                capacity_bytes: s.capacity.unwrap_or(0),
                speed_mhz,
                memory_type: map_smbios_memory_type(s.smbios_memory_type, s.memory_type),
                form_factor: map_ram_form_factor(s.form_factor),
                manufacturer,
                part_number,
                voltage_mv: s.configured_voltage.filter(|&v| v > 0),
            }
        })
        .collect();

    StaticRamInfo {
        slots,
        total_slots: payload.total_slots,
        whea_error_count: payload.whea_error_count.unwrap_or(0),
    }
}

pub fn get_ram_health(refresh: bool) -> Result<RamHealthReport, String> {
    let mem = get_memory_counters_native().ok_or_else(|| {
        tr(
            "Gagal membaca counter memori Windows.",
            "Failed to read Windows memory counters.",
        )
        .to_string()
    })?;

    let cache = STATIC_RAM_CACHE.get_or_init(|| Mutex::new(None));
    let static_info = {
        let existing = cache.lock().ok().and_then(|g| g.clone());
        if !refresh {
            if let Some(info) = existing {
                info
            } else {
                let fetched = fetch_static_ram_info();
                if let Ok(mut g) = cache.lock() {
                    *g = Some(fetched.clone());
                }
                fetched
            }
        } else {
            let fetched = fetch_static_ram_info();
            if let Ok(mut g) = cache.lock() {
                *g = Some(fetched.clone());
            }
            fetched
        }
    };

    let used_percent = if mem.total_physical_bytes > 0 {
        (mem.used_physical_bytes as f64 / mem.total_physical_bytes as f64 * 100.0) as f32
    } else {
        0.0
    };
    let commit_percent = if mem.commit_limit_bytes > 0 {
        (mem.commit_total_bytes as f64 / mem.commit_limit_bytes as f64 * 100.0) as f32
    } else {
        0.0
    };
    let pressure_level = if used_percent >= 85.0 || commit_percent >= 90.0 {
        "high"
    } else if used_percent >= 70.0 || commit_percent >= 75.0 {
        "moderate"
    } else {
        "normal"
    }
    .to_string();

    let used_slots = static_info.slots.len();
    let speed_mhz = static_info.slots.iter().find_map(|s| s.speed_mhz);
    let memory_type = static_info
        .slots
        .first()
        .map(|s| s.memory_type.clone())
        .unwrap_or_else(|| "RAM".into());

    Ok(RamHealthReport {
        total_physical_bytes: mem.total_physical_bytes,
        used_physical_bytes: mem.used_physical_bytes,
        available_physical_bytes: mem.available_physical_bytes,
        standby_cache_bytes: mem.standby_cache_bytes,
        free_bytes: mem.free_bytes,
        used_percent,
        commit_total_bytes: mem.commit_total_bytes,
        commit_limit_bytes: mem.commit_limit_bytes,
        commit_percent,
        kernel_paged_bytes: mem.kernel_paged_bytes,
        kernel_nonpaged_bytes: mem.kernel_nonpaged_bytes,
        total_slots: static_info.total_slots,
        used_slots,
        channel_mode: infer_channel_mode(used_slots),
        speed_mhz,
        memory_type,
        pressure_level,
        whea_error_count: static_info.whea_error_count,
        slots: static_info.slots,
    })
}

fn extract_guid_from_line(line: &str) -> Option<(String, String)> {
    let bytes = line.as_bytes();
    if bytes.len() < 36 {
        return None;
    }
    for i in 0..=bytes.len() - 36 {
        if !line.is_char_boundary(i) || !line.is_char_boundary(i + 36) {
            continue;
        }
        let candidate = &line[i..i + 36];
        if is_valid_windows_guid(candidate) {
            let tail = line[i + 36..].trim().to_string();
            return Some((candidate.to_string(), tail));
        }
    }
    None
}

pub fn parse_powercfg_list(text: &str) -> Vec<PowerPlanInfo> {
    let mut plans = Vec::new();
    for line in text.lines() {
        let trimmed = line.trim();
        if let Some((guid, tail)) = extract_guid_from_line(trimmed) {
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
    plans
}

pub fn get_power_plans() -> Result<Vec<PowerPlanInfo>, String> {
    let mut cmd = Command::new(sysbin::system32_exe("powercfg.exe"));
    cmd.arg("/list");
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let out = cmd
        .output()
        .map_err(|e| crate::i18n::err("Gagal membaca daftar Power Plan", "Failed to read Power Plan list", e))?;
    let text = String::from_utf8_lossy(&out.stdout);
    Ok(parse_powercfg_list(&text))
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
        return Err(tr("GUID Power Plan tidak valid.", "Invalid Power Plan GUID.").into());
    }
    let mut cmd = Command::new(sysbin::system32_exe("powercfg.exe"));
    cmd.args(["/setactive", clean]);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let out = cmd.output().map_err(|e| {
        if is_en() {
            format!("Failed to switch Power Plan: {e}")
        } else {
            crate::i18n::err("Gagal mengganti Power Plan", "Failed to switch Power Plan", e)
        }
    })?;
    if out.status.success() {
        Ok(tr("Power Plan berhasil diganti!", "Power Plan switched!").into())
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

pub fn get_autostart_enabled() -> bool {
    #[cfg(windows)]
    {
        let has_run_key = RegKey::predef(HKEY_CURRENT_USER)
            .open_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Run")
            .and_then(|k| k.get_value::<String, _>("MyDevice"))
            .is_ok();
        if !has_run_key {
            return false;
        }
        // Respect Windows Task Manager StartupApproved\Run disabled state (odd first byte = disabled)
        if let Ok(approved) = RegKey::predef(HKEY_CURRENT_USER)
            .open_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run")
        {
            if let Ok(raw) = approved.get_raw_value("MyDevice") {
                if let Some(&first) = raw.bytes.first() {
                    if first % 2 == 1 {
                        return false;
                    }
                }
            }
        }
        true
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
            .map_err(|e| crate::i18n::err("Gagal membuka Registry Startup", "Failed to open Startup Registry", e))?;
        if enabled {
            let exe = std::env::current_exe()
                .map_err(|e| crate::i18n::err("Gagal membaca lokasi aplikasi", "Failed to read application path", e))?;
            let val = format!("\"{}\" --minimized", exe.to_string_lossy());
            key.set_value("MyDevice", &val)
                .map_err(|e| crate::i18n::err("Gagal mengaktifkan Auto-Start", "Failed to enable Auto-Start", e))?;
            // Clear any prior Task Manager StartupApproved disabled marker so Auto-Start truly activates
            if let Ok(approved) = RegKey::predef(HKEY_CURRENT_USER).open_subkey_with_flags(
                "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run",
                KEY_SET_VALUE,
            ) {
                let _ = approved.delete_value("MyDevice");
            }
            Ok(tr(
                "Auto-Start diaktifkan! MyDevice akan otomatis berjalan di tray saat Windows menyala.",
                "Auto-Start enabled! MyDevice will automatically start in the tray when Windows boots.",
            )
            .into())
        } else {
            let _ = key.delete_value("MyDevice");
            Ok(tr("Auto-Start dinonaktifkan.", "Auto-Start disabled.").into())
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

fn resolve_desktop_dir() -> String {
    #[cfg(windows)]
    {
        if let Ok(key) = RegKey::predef(HKEY_CURRENT_USER)
            .open_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders")
        {
            if let Ok(raw) = key.get_value::<String, _>("Desktop") {
                let mut expanded = raw.trim().to_string();
                if let Ok(profile) = std::env::var("USERPROFILE") {
                    expanded = expanded.replace("%USERPROFILE%", &profile);
                    expanded = expanded.replace("%userprofile%", &profile);
                }
                if !expanded.is_empty() && Path::new(&expanded).is_dir() {
                    return expanded;
                }
            }
        }
    }
    if let Ok(profile) = std::env::var("USERPROFILE") {
        let onedrive = format!("{}\\OneDrive\\Desktop", profile);
        if Path::new(&onedrive).is_dir() {
            return onedrive;
        }
        let classic = format!("{}\\Desktop", profile);
        if Path::new(&classic).is_dir() {
            return classic;
        }
    }
    std::env::var("TEMP").unwrap_or_else(|_| "C:\\".into())
}

pub fn export_health_report(state: &Mutex<MonitorState>) -> Result<String, String> {
    let snap = capture_snapshot(state)?;
    // Gather slow PowerShell telemetry panels concurrently (~3-4x faster export!)
    let (hw, battery, disks_health, sec) = std::thread::scope(|s| {
        let h_hw = s.spawn(|| get_hardware_spec().ok());
        let h_bat = s.spawn(|| get_battery_health(false).ok());
        let h_disk = s.spawn(|| get_disk_health().unwrap_or_default());
        let h_sec = s.spawn(run_security_audit);
        (
            h_hw.join().ok().flatten(),
            h_bat.join().ok().flatten(),
            h_disk.join().unwrap_or_default(),
            h_sec.join().unwrap_or_else(|_| run_security_audit()),
        )
    });

    let now_str = Local::now().format("%Y-%m-%d %H:%M:%S").to_string();
    let file_stamp = Local::now().format("%Y%m%d-%H%M%S").to_string();

    let target_dir = resolve_desktop_dir();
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
<html lang="{lang_code}"><head><meta charset="utf-8"><title>MyDevice Health Report — {host}</title>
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
<h1>MyDevice Pro — {title_h1}</h1>
<div class="sub">Host: <strong>{host}</strong> &middot; User: {user} &middot; {generated_lbl}: {now}</div>
<div class="kpi">
<div><small>{kpi_sec}</small><strong>{score}/100</strong></div>
<div><small>CPU Load</small><strong>{cpu:.1}%</strong></div>
<div><small>{kpi_ram}</small><strong>{ram:.1}%</strong></div>
<div><small>{kpi_procs}</small><strong>{procs}</strong></div>
</div>
<div class="card"><h2>{sec_specs}</h2>
<table>
<tr><th>{th_os}</th><td>{os} (Kernel {kernel})</td></tr>
<tr><th>{th_model}</th><td>{model}</td></tr>
<tr><th>Processor</th><td>{cpu_brand} ({cores} logical)</td></tr>
<tr><th>GPU</th><td>{gpu}</td></tr>
<tr><th>RAM</th><td>{ram_spec}</td></tr>
<tr><th>{th_bat}</th><td>{bat}</td></tr>
</table></div>
<div class="card"><h2>{sec_parts}</h2>
<table><thead><tr><th>Drive</th><th>Format</th><th>{th_usage}</th></tr></thead><tbody>{disk_rows}</tbody></table></div>
<div class="card"><h2>{sec_smart}</h2>
<table><thead><tr><th>Model</th><th>{th_type}</th><th>Status</th><th>{th_temp}</th><th>Wear</th></tr></thead><tbody>{smart_rows}</tbody></table></div>
<div class="card"><h2>{sec_audit}</h2>
<table><thead><tr><th>{th_check}</th><th>Status</th><th>Detail</th></tr></thead><tbody>{sec_rows}</tbody></table></div>
</div></body></html>"#,
        lang_code = tr("id", "en"),
        title_h1 = tr("Laporan Kesehatan Perangkat", "Device Health Report"),
        generated_lbl = tr("Dibuat", "Generated"),
        kpi_sec = tr("Skor Keamanan", "Security Score"),
        kpi_ram = tr("RAM Terpakai", "RAM Usage"),
        kpi_procs = tr("Proses Aktif", "Active Processes"),
        sec_specs = tr("Spesifikasi Perangkat", "Hardware Specifications"),
        th_os = tr("Sistem Operasi", "Operating System"),
        th_model = tr("Model Perangkat", "Device Model"),
        th_bat = tr("Baterai & Power Plan", "Battery & Power Plan"),
        sec_parts = tr("Storage Partisi", "Storage Partitions"),
        th_usage = tr("Penggunaan", "Usage"),
        sec_smart = tr("Kesehatan SSD / HDD (S.M.A.R.T.)", "SSD / HDD Health (S.M.A.R.T.)"),
        th_type = tr("Tipe", "Type"),
        th_temp = tr("Suhu", "Temp"),
        sec_audit = tr("Audit Keamanan Windows", "Windows Security Audit"),
        th_check = tr("Pemeriksaan", "Check"),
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
            tr(
                "<tr><td colspan='5'>Sensor S.M.A.R.T. tidak tersedia / memerlukan hak Administrator</td></tr>",
                "<tr><td colspan='5'>S.M.A.R.T. sensors unavailable / requires Administrator privileges</td></tr>",
            )
            .into()
        } else {
            smart_rows
        },
        sec_rows = sec_rows,
    );

    fs::write(&report_path, html)
        .map_err(|e| crate::i18n::err("Gagal menyimpan laporan HTML", "Failed to save HTML report", e))?;

    // Open report cleanly via native Win32 ShellExecuteW (no cmd.exe)
    let _ = shell_execute_open(&report_path);

    Ok(report_path)
}

#[derive(Debug, Clone, Default)]
struct StaticBatteryInfo {
    design_capacity_mwh: Option<u64>,
    full_charge_capacity_mwh: Option<u64>,
    cycle_count: Option<u32>,
}

static STATIC_BATTERY_CACHE: OnceLock<Mutex<Option<StaticBatteryInfo>>> = OnceLock::new();

pub fn get_battery_health(refresh: bool) -> Result<BatteryHealthReport, String> {
    let cache = STATIC_BATTERY_CACHE.get_or_init(|| Mutex::new(None));
    let cached_static = if refresh {
        None
    } else {
        cache.lock().ok().and_then(|g| g.clone())
    };
    let has_full_cache = cached_static
        .as_ref()
        .map(|c| {
            c.design_capacity_mwh.is_some()
                && c.full_charge_capacity_mwh.is_some()
                && c.cycle_count.is_some()
        })
        .unwrap_or(false);

    let skip_xml_flag = if has_full_cache { "$true" } else { "$false" };
    let script = format!(
        r#"
$skipXmlFallback = {skip_xml_flag}
$b = Get-CimInstance -ClassName Win32_Battery -ErrorAction SilentlyContinue | Select-Object -First 1
$planRaw = powercfg /getactivescheme 2>$null | Out-String
$plan = if ($planRaw -match '\((.+)\)') {{ $Matches[1] }} else {{ "Default" }}

if ($null -eq $b) {{
    $obj = [PSCustomObject]@{{
        hasBattery = $false
        name = "Desktop / No Battery"
        status = "AC Power"
        chargePercent = 100
        designCapacityMwh = $null
        fullChargeCapacityMwh = $null
        healthPercent = $null
        cycleCount = $null
        powerPlan = $plan
        dischargeRateMw = $null
        chargeRateMw = $null
        voltageMv = $null
        remainingCapacityMwh = $null
        powerWatts = $null
        drainLevel = "ac"
    }}
    $obj | ConvertTo-Json -Compress
    exit 0
}}

$design = $null
$full = $null
$cycles = $null
if (-not $skipXmlFallback) {{
    $staticData = Get-CimInstance -Namespace root\wmi -ClassName BatteryStaticData -ErrorAction SilentlyContinue | Select-Object -First 1
    $fullData = Get-CimInstance -Namespace root\wmi -ClassName BatteryFullChargedCapacity -ErrorAction SilentlyContinue | Select-Object -First 1
    $cycleData = Get-CimInstance -Namespace root\wmi -ClassName BatteryCycleCount -ErrorAction SilentlyContinue | Select-Object -First 1
    $design = if ($staticData -and $staticData.DesignedCapacity -gt 0) {{ [uint64]$staticData.DesignedCapacity }} else {{ $null }}
    $full = if ($fullData -and $fullData.FullChargedCapacity -gt 0) {{ [uint64]$fullData.FullChargedCapacity }} else {{ $null }}
    $cycles = if ($cycleData -and $cycleData.CycleCount -gt 0) {{ [uint32]$cycleData.CycleCount }} else {{ $null }}
}}

$statusData = Get-CimInstance -Namespace root\wmi -ClassName BatteryStatus -ErrorAction SilentlyContinue | Select-Object -First 1

# Fallback when WMI root\wmi\BatteryStaticData returns Generic failure (common on Lenovo/modern ACPI laptops)
if (-not $skipXmlFallback -and ($null -eq $design -or $null -eq $full -or $null -eq $cycles)) {{
    $xmlPath = Join-Path $env:TEMP ("mydevice-bat-" + $PID + "-" + [guid]::NewGuid().ToString("N") + ".xml")
    try {{
        powercfg /batteryreport /xml /output $xmlPath 2>$null | Out-Null
        if (Test-Path $xmlPath) {{
            [xml]$rep = Get-Content -Path $xmlPath -Raw -ErrorAction SilentlyContinue
            $batNode = @($rep.BatteryReport.Batteries.Battery) | Where-Object {{ $_.DesignCapacity -or $_.FullChargeCapacity }} | Select-Object -First 1
            if ($batNode) {{
                if ($null -eq $design -and [uint64]$batNode.DesignCapacity -gt 0) {{ $design = [uint64]$batNode.DesignCapacity }}
                if ($null -eq $full -and [uint64]$batNode.FullChargeCapacity -gt 0) {{ $full = [uint64]$batNode.FullChargeCapacity }}
                if ($null -eq $cycles -and [uint32]$batNode.CycleCount -gt 0) {{ $cycles = [uint32]$batNode.CycleCount }}
            }}
        }}
    }} catch {{ }} finally {{
        if (Test-Path $xmlPath) {{ Remove-Item -Path $xmlPath -Force -ErrorAction SilentlyContinue }}
    }}
}}

$health = if ($design -and $full -and $design -gt 0) {{ [math]::Round(($full / $design) * 100, 1) }} else {{ $null }}

$dischargeMw = if ($statusData -and $statusData.DischargeRate -gt 0 -and $statusData.DischargeRate -lt 300000) {{ [uint32]$statusData.DischargeRate }} else {{ $null }}
$chargeMw = if ($statusData -and $statusData.ChargeRate -gt 0 -and $statusData.ChargeRate -lt 300000) {{ [uint32]$statusData.ChargeRate }} else {{ $null }}
$voltageMv = if ($statusData -and $statusData.Voltage -gt 0 -and $statusData.Voltage -lt 50000) {{ [uint32]$statusData.Voltage }} else {{ $null }}
$remMwh = if ($statusData -and $statusData.RemainingCapacity -gt 0 -and $statusData.RemainingCapacity -lt 1000000) {{ [uint64]$statusData.RemainingCapacity }} else {{ $null }}

$stMap = @{{ 1="Discharging"; 2="AC Power"; 3="Fully Charged"; 4="Low"; 5="Critical"; 6="Charging"; 7="Charging High"; 8="Charging Low"; 9="Charging Critical" }}
$stText = $stMap[[int]$b.BatteryStatus]
if (-not $stText) {{ $stText = "Active" }}

$watts = $null
$drainLevel = "ac"
if ($statusData -and $statusData.Discharging -and $dischargeMw) {{
    $watts = [math]::Round($dischargeMw / 1000.0, 2)
    if ($watts -lt 10) {{ $drainLevel = "eco" }}
    elseif ($watts -le 22) {{ $drainLevel = "normal" }}
    else {{ $drainLevel = "heavy" }}
}} elseif ($statusData -and $statusData.Charging -and $chargeMw) {{
    $watts = [math]::Round($chargeMw / 1000.0, 2)
    $drainLevel = "charging"
}} elseif ($dischargeMw) {{
    $watts = [math]::Round($dischargeMw / 1000.0, 2)
    if ($watts -lt 10) {{ $drainLevel = "eco" }}
    elseif ($watts -le 22) {{ $drainLevel = "normal" }}
    else {{ $drainLevel = "heavy" }}
}} elseif ($chargeMw) {{
    $watts = [math]::Round($chargeMw / 1000.0, 2)
    $drainLevel = "charging"
}} elseif ($null -ne $statusData) {{
    # AC Bypass / Conservation / Standby: WMI BatteryStatus succeeded with 0 mW charge & discharge
    $watts = 0.0
    $drainLevel = "ac"
}}

$obj = [PSCustomObject]@{{
    hasBattery = $true
    name = [string]$b.Name
    status = $stText
    chargePercent = [math]::Min(100, [math]::Max(0, [int]$b.EstimatedChargeRemaining))
    designCapacityMwh = $design
    fullChargeCapacityMwh = $full
    healthPercent = $health
    cycleCount = $cycles
    powerPlan = $plan
    dischargeRateMw = $dischargeMw
    chargeRateMw = $chargeMw
    voltageMv = $voltageMv
    remainingCapacityMwh = $remMwh
    powerWatts = $watts
    drainLevel = $drainLevel
}}
$obj | ConvertTo-Json -Compress
"#
    );

    let out = run_hidden_powershell(&script)?;
    let mut report = serde_json::from_str::<BatteryHealthReport>(&out)
        .map_err(|e| crate::i18n::err("Gagal mem-parsing laporan baterai", "Failed to parse battery report", e))?;

    if report.has_battery {
        // Fill missing static fields from cache (fast 3s live polling without running powercfg /xml)
        if let Some(prev) = cached_static {
            if report.design_capacity_mwh.is_none() {
                report.design_capacity_mwh = prev.design_capacity_mwh;
            }
            if report.full_charge_capacity_mwh.is_none() {
                report.full_charge_capacity_mwh = prev.full_charge_capacity_mwh;
            }
            if report.cycle_count.is_none() {
                report.cycle_count = prev.cycle_count;
            }
        }
        // Save freshly read non-null static fields to cache
        if report.design_capacity_mwh.is_some()
            || report.full_charge_capacity_mwh.is_some()
            || report.cycle_count.is_some()
        {
            if let Ok(mut g) = cache.lock() {
                *g = Some(StaticBatteryInfo {
                    design_capacity_mwh: report.design_capacity_mwh,
                    full_charge_capacity_mwh: report.full_charge_capacity_mwh,
                    cycle_count: report.cycle_count,
                });
            }
        }
        if report.health_percent.is_none() {
            if let (Some(design), Some(full)) =
                (report.design_capacity_mwh, report.full_charge_capacity_mwh)
            {
                if design > 0 {
                    report.health_percent =
                        Some((((full as f64 / design as f64) * 1000.0).round() / 10.0) as f32);
                }
            }
        }
    }

    Ok(report)
}

pub fn is_driver_outdated(age_days: Option<i64>) -> bool {
    age_days.map(|d| d > 365).unwrap_or(false)
}

pub fn can_increase_refresh_rate(current_hz: u32, max_hz: u32) -> bool {
    current_hz > 0 && max_hz > current_hz
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawGpuItem {
    name: Option<String>,
    driver_version: Option<String>,
    driver_date: Option<String>,
    driver_age_days: Option<i64>,
    vram_mb: Option<u64>,
    width: Option<u32>,
    height: Option<u32>,
    current_refresh_hz: Option<u32>,
    max_refresh_hz: Option<u32>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawThermalGpuPayload {
    cpu_name: Option<String>,
    cpu_base_mhz: Option<u32>,
    cpu_current_mhz: Option<u32>,
    adapters: Vec<RawGpuItem>,
}

pub fn get_thermal_gpu_health() -> Result<ThermalGpuHealthReport, String> {
    let script = r#"
$cpu = Get-CimInstance Win32_Processor -ErrorAction SilentlyContinue | Select-Object -First 1
$now = Get-Date
$adapters = @(Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue | Where-Object { $_.Name } | ForEach-Object {
    $dDate = $null
    $dAge = $null
    if ($_.DriverDate) {
        try {
            $dt = [datetime]$_.DriverDate
            $dDate = $dt.ToString("yyyy-MM-dd")
            $dAge = [int](($now - $dt).TotalDays)
        } catch { }
    }
    $vram = if ($_.AdapterRAM -and $_.AdapterRAM -gt 0) { [uint64]([math]::Round($_.AdapterRAM / 1MB)) } else { $null }
    [PSCustomObject]@{
        name = [string]$_.Name
        driverVersion = [string]$_.DriverVersion
        driverDate = $dDate
        driverAgeDays = $dAge
        vramMb = $vram
        width = if ($_.CurrentHorizontalResolution) { [uint32]$_.CurrentHorizontalResolution } else { [uint32]0 }
        height = if ($_.CurrentVerticalResolution) { [uint32]$_.CurrentVerticalResolution } else { [uint32]0 }
        currentRefreshHz = if ($_.CurrentRefreshRate) { [uint32]$_.CurrentRefreshRate } else { [uint32]0 }
        maxRefreshHz = if ($_.MaxRefreshRate) { [uint32]$_.MaxRefreshRate } else { [uint32]0 }
    }
})
[PSCustomObject]@{
    cpuName = if ($cpu) { [string]$cpu.Name } else { "" }
    cpuBaseMhz = if ($cpu -and $cpu.MaxClockSpeed) { [uint32]$cpu.MaxClockSpeed } else { $null }
    cpuCurrentMhz = if ($cpu -and $cpu.CurrentClockSpeed) { [uint32]$cpu.CurrentClockSpeed } else { $null }
    adapters = $adapters
} | ConvertTo-Json -Depth 4 -Compress
"#;

    let out = run_hidden_powershell(script)?;
    let raw: RawThermalGpuPayload = serde_json::from_str(out.trim())
        .map_err(|e| crate::i18n::err("Gagal mem-parsing info Thermal & GPU", "Failed to parse Thermal & GPU info", e))?;

    let mut gpus = Vec::new();
    let mut displays = Vec::new();

    for a in raw.adapters {
        let name = a.name.unwrap_or_default().trim().to_string();
        if name.is_empty() {
            continue;
        }
        let lower_name = name.to_ascii_lowercase();
        let is_virtual = lower_name.contains("virtual") || lower_name.contains("remote display");
        if !is_virtual {
            let age_days = a.driver_age_days.filter(|&d| d >= 0);
            gpus.push(GpuDriverInfo {
                name: name.clone(),
                driver_version: a
                    .driver_version
                    .unwrap_or_else(|| "-".into())
                    .trim()
                    .to_string(),
                driver_date: a.driver_date,
                driver_age_days: age_days,
                is_outdated: is_driver_outdated(age_days),
                vram_mb: a.vram_mb,
            });
        }
        let width = a.width.unwrap_or(0);
        let height = a.height.unwrap_or(0);
        let cur_hz = a.current_refresh_hz.unwrap_or(0);
        let max_hz = a.max_refresh_hz.unwrap_or(0).max(cur_hz);
        if width > 0 && height > 0 && cur_hz > 0 {
            displays.push(DisplayModeInfo {
                adapter_name: name,
                width,
                height,
                current_refresh_hz: cur_hz,
                max_refresh_hz: max_hz,
                can_increase_hz: can_increase_refresh_rate(cur_hz, max_hz),
            });
        }
    }

    Ok(ThermalGpuHealthReport {
        cpu_name: raw.cpu_name.unwrap_or_default().trim().to_string(),
        cpu_base_mhz: raw.cpu_base_mhz.filter(|&v| v > 0),
        cpu_current_mhz: raw.cpu_current_mhz.filter(|&v| v > 0),
        gpus,
        displays,
    })
}

pub fn compute_stability_score(
    bsod_count: u32,
    unexpected_shutdowns: u32,
    app_crashes: u32,
    app_hangs: u32,
) -> u32 {
    let penalty = bsod_count
        .saturating_mul(20)
        .saturating_add(unexpected_shutdowns.saturating_mul(10))
        .saturating_add(app_crashes.saturating_mul(3))
        .saturating_add(app_hangs.saturating_mul(2));
    100u32.saturating_sub(penalty)
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawStabilityEvent {
    time: String,
    kind: String,
    source: String,
    event_id: u32,
    app_name: String,
    message: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawStabilityPayload {
    bsod_count: u32,
    unexpected_shutdown_count: u32,
    app_crash_count: u32,
    app_hang_count: u32,
    events: Vec<RawStabilityEvent>,
}

pub fn get_stability_report() -> Result<StabilityHealthReport, String> {
    let script = r#"
$since = (Get-Date).AddDays(-30)
$events = New-Object System.Collections.Generic.List[object]

$kp = @(Get-WinEvent -FilterHashtable @{ LogName='System'; ProviderName='Microsoft-Windows-Kernel-Power'; Id=41; StartTime=$since } -MaxEvents 20 -ErrorAction SilentlyContinue)
foreach ($e in $kp) {
    $events.Add([PSCustomObject]@{
        time = $e.TimeCreated.ToString("yyyy-MM-dd HH:mm")
        kind = "shutdown"
        source = "Kernel-Power (41)"
        eventId = [uint32]$e.Id
        appName = "Windows System"
        message = (($e.Message -replace '\s+', ' ').Trim() | ForEach-Object { if ($_.Length -gt 160) { $_.Substring(0, 160) + '...' } else { $_ } })
    })
}

$bc = @(Get-WinEvent -FilterHashtable @{ LogName='System'; ProviderName=@('Microsoft-Windows-WER-SystemErrorReporting','BugCheck'); Id=1001; StartTime=$since } -MaxEvents 20 -ErrorAction SilentlyContinue)
foreach ($e in $bc) {
    $events.Add([PSCustomObject]@{
        time = $e.TimeCreated.ToString("yyyy-MM-dd HH:mm")
        kind = "bsod"
        source = "BugCheck (1001)"
        eventId = [uint32]$e.Id
        appName = "Windows Kernel"
        message = (($e.Message -replace '\s+', ' ').Trim() | ForEach-Object { if ($_.Length -gt 160) { $_.Substring(0, 160) + '...' } else { $_ } })
    })
}

$crashes = 0
$hangs = 0
$ae = @(Get-WinEvent -FilterHashtable @{ LogName='Application'; ProviderName=@('Application Error','Application Hang'); Id=@(1000,1002); StartTime=$since } -MaxEvents 60 -ErrorAction SilentlyContinue)
foreach ($e in $ae) {
    $isHang = ($e.Id -eq 1002 -or $e.ProviderName -eq 'Application Hang')
    if ($isHang) { $hangs++ } else { $crashes++ }
    $app = if ($e.Properties -and $e.Properties.Count -gt 0 -and $e.Properties[0].Value) {
        [string]$e.Properties[0].Value
    } else {
        "Unknown"
    }
    $appShort = ($app -split '[\\/]')[-1]
    $events.Add([PSCustomObject]@{
        time = $e.TimeCreated.ToString("yyyy-MM-dd HH:mm")
        kind = if ($isHang) { "hang" } else { "crash" }
        source = if ($isHang) { "AppHang (1002)" } else { "AppError (1000)" }
        eventId = [uint32]$e.Id
        appName = $appShort
        message = (($e.Message -replace '\s+', ' ').Trim() | ForEach-Object { if ($_.Length -gt 160) { $_.Substring(0, 160) + '...' } else { $_ } })
    })
}

$sorted = @($events | Sort-Object -Property time -Descending)
[PSCustomObject]@{
    bsodCount = [uint32]$bc.Count
    unexpectedShutdownCount = [uint32]$kp.Count
    appCrashCount = [uint32]$crashes
    appHangCount = [uint32]$hangs
    events = $sorted
} | ConvertTo-Json -Depth 4 -Compress
"#;

    let out = run_hidden_powershell(script)?;
    let raw: RawStabilityPayload = serde_json::from_str(out.trim())
        .map_err(|e| crate::i18n::err("Gagal mem-parsing log stabilitas Windows", "Failed to parse Windows stability logs", e))?;

    let mut app_map: HashMap<String, CrashingAppSummary> = HashMap::new();
    for ev in &raw.events {
        if ev.kind == "crash" || ev.kind == "hang" {
            let key = ev.app_name.trim().to_ascii_lowercase();
            if key.is_empty() || key == "unknown" {
                continue;
            }
            let entry = app_map.entry(key).or_insert_with(|| CrashingAppSummary {
                app_name: ev.app_name.trim().to_string(),
                crash_count: 0,
                hang_count: 0,
                total_count: 0,
                last_seen: ev.time.clone(),
            });
            if ev.kind == "hang" {
                entry.hang_count += 1;
            } else {
                entry.crash_count += 1;
            }
            entry.total_count += 1;
            if ev.time > entry.last_seen {
                entry.last_seen = ev.time.clone();
            }
        }
    }
    let mut top_apps: Vec<CrashingAppSummary> = app_map.into_values().collect();
    top_apps.sort_by(|a, b| b.total_count.cmp(&a.total_count).then(b.last_seen.cmp(&a.last_seen)));
    top_apps.truncate(6);

    let recent_events = raw
        .events
        .into_iter()
        .take(15)
        .map(|ev| StabilityEventItem {
            time: ev.time,
            kind: ev.kind,
            source: ev.source,
            event_id: ev.event_id,
            app_name: ev.app_name,
            message: ev.message,
        })
        .collect();

    let score = compute_stability_score(
        raw.bsod_count,
        raw.unexpected_shutdown_count,
        raw.app_crash_count,
        raw.app_hang_count,
    );

    Ok(StabilityHealthReport {
        score,
        bsod_count: raw.bsod_count,
        unexpected_shutdown_count: raw.unexpected_shutdown_count,
        app_crash_count: raw.app_crash_count,
        app_hang_count: raw.app_hang_count,
        period_days: 30,
        top_apps,
        recent_events,
    })
}

fn extract_wakelock_name(raw_path: &str) -> String {
    let trimmed = raw_path.trim().trim_matches('"');
    if let Some(last) = trimmed.rsplit(['\\', '/']).next() {
        if !last.is_empty() {
            return last.to_string();
        }
    }
    trimmed.to_string()
}

pub fn parse_powercfg_requests(raw: &str) -> Vec<WakeLockEntry> {
    const CATEGORIES: &[&str] = &[
        "DISPLAY",
        "SYSTEM",
        "AWAYMODE",
        "EXECUTION",
        "PERFBOOST",
        "ACTIVELOCKSCREEN",
    ];

    let mut entries: Vec<WakeLockEntry> = Vec::new();
    let mut current_category = String::new();
    let mut pending: Option<WakeLockEntry> = None;

    for raw_line in raw.lines() {
        let trimmed = raw_line.trim();
        if trimmed.is_empty() {
            if let Some(item) = pending.take() {
                entries.push(item);
            }
            continue;
        }

        // Category headers look like `DISPLAY:`, `SYSTEM:`, `EXECUTION:` (also resilient to trailing spaces)
        if let Some(cat_raw) = trimmed.strip_suffix(':') {
            let upper = cat_raw.trim().to_ascii_uppercase();
            if CATEGORIES.contains(&upper.as_str()) {
                if let Some(item) = pending.take() {
                    entries.push(item);
                }
                current_category = upper;
                continue;
            }
        }

        if current_category.is_empty() {
            continue;
        }

        // Localized "None." lines (English, Indonesian, German, French, Spanish)
        let lower = trimmed.to_ascii_lowercase();
        if matches!(
            lower.as_str(),
            "none." | "none" | "tidak ada." | "tidak ada" | "keine." | "aucun." | "ninguno."
        ) {
            continue;
        }

        // Active caller line starts with `[PROCESS]`, `[DRIVER]`, `[SERVICE]`, `[LEGACY KERNEL CALLER]`
        if trimmed.starts_with('[') {
            if let Some(close_idx) = trimmed.find(']') {
                if let Some(item) = pending.take() {
                    entries.push(item);
                }
                let caller_type = trimmed[1..close_idx].trim().to_string();
                let path = trimmed[close_idx + 1..].trim().to_string();
                let name = extract_wakelock_name(&path);
                pending = Some(WakeLockEntry {
                    category: current_category.clone(),
                    caller_type,
                    name: if name.is_empty() {
                        trimmed[1..close_idx].trim().to_string()
                    } else {
                        name
                    },
                    path,
                    reason: String::new(),
                });
                continue;
            }
        }

        // Subsequent indented line is the reason description for the current pending entry
        if let Some(ref mut item) = pending {
            if item.reason.is_empty() {
                item.reason = trimmed.to_string();
            } else {
                item.reason.push_str(" — ");
                item.reason.push_str(trimmed);
            }
        }
    }

    if let Some(item) = pending.take() {
        entries.push(item);
    }

    entries
}

pub fn get_wake_locks() -> WakeLockReport {
    let start = std::time::Instant::now();
    let is_admin = check_is_admin();

    let mut cmd = Command::new(sysbin::system32_exe("powercfg.exe"));
    cmd.arg("/requests");
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    match cmd.output() {
        Ok(out) => {
            let stdout = String::from_utf8_lossy(&out.stdout).to_string();
            let stderr = String::from_utf8_lossy(&out.stderr).to_string();
            let combined_lower = format!("{} {}", stdout, stderr).to_ascii_lowercase();
            let denied = !out.status.success()
                && (combined_lower.contains("administrator")
                    || combined_lower.contains("elevated")
                    || combined_lower.contains("privileg")
                    || combined_lower.contains("access")
                    || !is_admin);

            if denied {
                return WakeLockReport {
                    is_admin,
                    requires_admin: true,
                    active_count: 0,
                    elapsed_ms: start.elapsed().as_millis(),
                    message: tr(
                        "Deteksi penghalang tidur (powercfg /requests) memerlukan hak Administrator. Klik 'Jalankan sebagai Admin' di sidebar.",
                        "Sleep-blocker detection (powercfg /requests) requires Administrator privileges. Click 'Run as Admin' in the sidebar.",
                    )
                    .into(),
                    entries: Vec::new(),
                };
            }

            let entries = parse_powercfg_requests(&stdout);
            let active_count = entries.len();
            let message = if active_count == 0 {
                tr(
                    "Aman! Tidak ada aplikasi atau driver yang menahan laptop untuk tidur (Sleep).",
                    "All clear! No apps or drivers are currently preventing your device from sleeping.",
                )
                .into()
            } else if is_en() {
                format!(
                    "Found {} active wake-lock(s) keeping your screen or laptop awake.",
                    active_count
                )
            } else {
                format!(
                    "Ditemukan {} wake-lock aktif yang menahan layar atau laptop agar tidak tidur.",
                    active_count
                )
            };

            WakeLockReport {
                is_admin,
                requires_admin: false,
                active_count,
                elapsed_ms: start.elapsed().as_millis(),
                message,
                entries,
            }
        }
        Err(e) => WakeLockReport {
            is_admin,
            requires_admin: false,
            active_count: 0,
            elapsed_ms: start.elapsed().as_millis(),
            message: if is_en() {
                format!("Failed to query powercfg /requests: {}", e)
            } else {
                crate::i18n::err("Gagal menjalankan powercfg /requests", "Failed to run powercfg /requests", e)
            },
            entries: Vec::new(),
        },
    }
}

fn validate_local_explorer_path(path_str: &str) -> Result<PathBuf, String> {
    if path_str.chars().any(|c| c.is_control()) {
        return Err(tr(
            "Path tidak valid.",
            "Invalid path.",
        )
        .into());
    }
    let trimmed = path_str.trim();
    if trimmed.is_empty() {
        return Err(tr(
            "Path tidak valid.",
            "Invalid path.",
        )
        .into());
    }
    let normalized = trimmed.replace('/', "\\");
    // Block UNC network shares (\\server\share) and device paths (\\.\, \\?\) to prevent outbound SMB/NTLM leaks
    if normalized.starts_with(r"\\") {
        return Err(tr(
            "Path jaringan (UNC) diblokir demi keamanan.",
            "Network (UNC) paths are blocked for security.",
        )
        .into());
    }
    let p = Path::new(&normalized);
    if !p.exists() {
        return Err(if is_en() {
            format!("Path not found: {}", path_str)
        } else {
            format!("Path tidak ditemukan: {}", path_str)
        });
    }
    let canonical = fs::canonicalize(p).map_err(|e| {
        if is_en() {
            format!("Failed to resolve path: {e}")
        } else {
            crate::i18n::err("Gagal memverifikasi path", "Failed to verify path", e)
        }
    })?;
    let canon_str = canonical.to_string_lossy();
    let clean = if canon_str.to_ascii_uppercase().starts_with(r"\\?\UNC\") {
        return Err(tr(
            "Path yang mengarah ke jaringan (UNC) diblokir demi keamanan.",
            "Paths resolving to a network (UNC) location are blocked for security.",
        )
        .into());
    } else if let Some(stripped) = canon_str.strip_prefix(r"\\?\") {
        PathBuf::from(stripped)
    } else {
        canonical
    };
    Ok(clean)
}

pub fn open_path_in_explorer(path_str: &str) -> Result<String, String> {
    let clean_path = validate_local_explorer_path(path_str)?;
    let clean_str = clean_path.to_string_lossy().to_string();
    let mut cmd = Command::new(sysbin::windows_exe("explorer.exe"));
    if clean_path.is_file() {
        // Passing "/select," and the path as separate args works reliably even when path contains spaces
        cmd.args(["/select,", &clean_str]);
    } else {
        cmd.arg(&clean_str);
    }
    cmd.spawn().map_err(|e| {
        if is_en() {
            format!("Failed to open Windows Explorer: {e}")
        } else {
            crate::i18n::err("Gagal membuka Windows Explorer", "Failed to open Windows Explorer", e)
        }
    })?;
    Ok(tr("Windows Explorer dibuka.", "Windows Explorer opened.").into())
}

pub fn run_quick_action(action: &str) -> Result<ActionResponse, String> {
    match action {
        "flush_dns" => {
            let mut cmd = Command::new(sysbin::system32_exe("ipconfig.exe"));
            cmd.arg("/flushdns");
            #[cfg(windows)]
            cmd.creation_flags(CREATE_NO_WINDOW);
            let out = cmd.output().map_err(|e| crate::i18n::err("Gagal flush DNS", "Failed to flush DNS", e))?;
            let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
            let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
            let ok = out.status.success();
            Ok(ActionResponse {
                ok,
                message: if ok {
                    tr(
                        "DNS Resolver Cache berhasil dibersihkan.",
                        "DNS Resolver Cache flushed successfully.",
                    )
                    .into()
                } else {
                    tr(
                        "Gagal membersihkan DNS Resolver Cache.",
                        "Failed to flush DNS Resolver Cache.",
                    )
                    .into()
                },
                output: Some(if !stdout.is_empty() { stdout } else { stderr }),
            })
        }
        "battery_report" => {
            let temp = std::env::var("TEMP").unwrap_or_else(|_| "C:\\Windows\\Temp".into());
            let report_path = format!("{}\\mydevice-battery-report.html", temp);
            let mut cmd = Command::new(sysbin::system32_exe("powercfg.exe"));
            cmd.args(["/batteryreport", "/output", &report_path]);
            #[cfg(windows)]
            cmd.creation_flags(CREATE_NO_WINDOW);
            let out = cmd
                .output()
                .map_err(|e| crate::i18n::err("Gagal membuat battery report", "Failed to generate battery report", e))?;
            if out.status.success() {
                let _ = shell_execute_open(&report_path);
                Ok(ActionResponse {
                    ok: true,
                    message: if is_en() {
                        format!("Battery Report generated and opened: {}", report_path)
                    } else {
                        format!("Battery Report dibuat dan dibuka: {}", report_path)
                    },
                    output: Some(report_path),
                })
            } else {
                let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
                Ok(ActionResponse {
                    ok: false,
                    message: tr(
                        "Gagal membuat laporan baterai (mungkin perangkat tidak memiliki baterai).",
                        "Failed to generate battery report (this device may not have a battery).",
                    )
                    .into(),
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
                    .map_err(|e| crate::i18n::err("Gagal memulai Windows Defender Quick Scan", "Failed to start Windows Defender Quick Scan", e))?;
                Ok(ActionResponse {
                    ok: true,
                    message: tr(
                        "Quick Scan Windows Defender dimulai di latar belakang!",
                        "Windows Defender Quick Scan started in the background!",
                    )
                    .into(),
                    output: Some(mpcmd),
                })
            } else {
                let mut cmd = Command::new(sysbin::powershell_exe());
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
                cmd.spawn().map_err(|e| {
                    if is_en() {
                        format!("Failed to start Windows Defender Quick Scan: {e}")
                    } else {
                        crate::i18n::err("Gagal memulai Windows Defender Quick Scan", "Failed to start Windows Defender Quick Scan", e)
                    }
                })?;
                Ok(ActionResponse {
                    ok: true,
                    message: tr(
                        "Quick Scan Windows Defender dimulai di latar belakang!",
                        "Windows Defender Quick Scan started in the background!",
                    )
                    .into(),
                    output: None,
                })
            }
        }
        "open_windows_security" => {
            let _ = Command::new(sysbin::windows_exe("explorer.exe"))
                .arg("windowsdefender:")
                .spawn();
            Ok(ActionResponse {
                ok: true,
                message: tr("Windows Security dibuka.", "Windows Security opened.").into(),
                output: None,
            })
        }
        "open_windows_update" => {
            let _ = Command::new(sysbin::windows_exe("explorer.exe"))
                .arg("ms-settings:windowsupdate")
                .spawn();
            Ok(ActionResponse {
                ok: true,
                message: tr("Windows Update dibuka.", "Windows Update opened.").into(),
                output: None,
            })
        }
        "open_display_settings" => {
            let _ = Command::new(sysbin::windows_exe("explorer.exe"))
                .arg("ms-settings:display")
                .spawn();
            Ok(ActionResponse {
                ok: true,
                message: tr(
                    "Pengaturan Layar Windows dibuka.",
                    "Windows Display Settings opened.",
                )
                .into(),
                output: None,
            })
        }
        "open_task_manager" => {
            let taskmgr = sysbin::system32_exe("taskmgr.exe");
            let _ = shell_execute_open(&taskmgr.to_string_lossy());
            Ok(ActionResponse {
                ok: true,
                message: tr("Task Manager dibuka.", "Task Manager opened.").into(),
                output: None,
            })
        }
        "open_resource_monitor" => {
            let _ = Command::new(sysbin::system32_exe("perfmon.exe"))
                .arg("/res")
                .spawn();
            Ok(ActionResponse {
                ok: true,
                message: tr("Resource Monitor dibuka.", "Resource Monitor opened.").into(),
                output: None,
            })
        }
        "open_memory_diagnostic" => {
            let mdsched = sysbin::system32_exe("mdsched.exe");
            shell_execute_open(&mdsched.to_string_lossy()).map_err(|e| {
                if is_en() {
                    format!("Failed to open Windows Memory Diagnostic: {e}")
                } else {
                    crate::i18n::err("Gagal membuka Windows Memory Diagnostic", "Failed to open Windows Memory Diagnostic", e)
                }
            })?;
            Ok(ActionResponse {
                ok: true,
                message: tr(
                    "Windows Memory Diagnostic (mdsched.exe) dibuka.",
                    "Windows Memory Diagnostic (mdsched.exe) opened.",
                )
                .into(),
                output: None,
            })
        }
        "restart_as_admin" => {
            let exe = std::env::current_exe().map_err(|e| {
                if is_en() {
                    format!("Failed to get application path: {e}")
                } else {
                    crate::i18n::err("Gagal mendapatkan path aplikasi", "Failed to resolve application path", e)
                }
            })?;
            let exe_str = exe.to_string_lossy().to_string();
            // Pass --wait-pid so the new elevated process waits for this instance to release the single-instance lock
            let wait_arg = format!("--wait-pid {}", std::process::id());
            match shell_execute_runas_with_args(&exe_str, Some(&wait_arg)) {
                Ok(_) => Ok(ActionResponse {
                    ok: true,
                    message: tr(
                        "Membuka ulang MyDevice dengan hak Administrator...",
                        "Relaunching MyDevice with Administrator privileges...",
                    )
                    .into(),
                    output: None,
                }),
                Err(msg) => Ok(ActionResponse {
                    ok: false,
                    message: msg,
                    output: None,
                }),
            }
        }
        _ => Err(if is_en() {
            format!("Unknown action: {}", action)
        } else {
            format!("Aksi tidak dikenal: {}", action)
        }),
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
            title: tr("Matikan Windows Advertising ID", "Disable Windows Advertising ID").into(),
            description: tr(
                "Mencegah aplikasi melacak ID iklan lintas aplikasi di profil akun Windows Anda.",
                "Prevents apps from tracking your advertising ID across apps in your Windows profile.",
            )
            .into(),
            is_hardened: adv_enabled == 0,
            status_label: if adv_enabled == 0 {
                tr("Terlindungi", "Protected").into()
            } else {
                tr("Default Windows", "Windows Default").into()
            },
        });

        // 2. Tailored Experiences
        let tailored: u32 = hkcu
            .open_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Privacy")
            .and_then(|k| k.get_value("TailoredExperiencesWithDiagnosticDataEnabled"))
            .unwrap_or(1);
        items.push(PrivacyTweakItem {
            id: "tailored_experiences".into(),
            title: tr(
                "Matikan Tailored Experiences (Rekomendasi Diagnostik)",
                "Disable Tailored Experiences (Diagnostic Recommendations)",
            )
            .into(),
            description: tr(
                "Menghentikan Microsoft menggunakan data diagnostik untuk menampilkan iklan & saran personal.",
                "Stops Microsoft from using diagnostic data to show personalized ads & suggestions.",
            )
            .into(),
            is_hardened: tailored == 0,
            status_label: if tailored == 0 {
                tr("Terlindungi", "Protected").into()
            } else {
                tr("Default Windows", "Windows Default").into()
            },
        });

        // 3. Start Menu Bing Web Search Suggestions
        let bing_off: u32 = hkcu
            .open_subkey("Software\\Policies\\Microsoft\\Windows\\Explorer")
            .and_then(|k| k.get_value("DisableSearchBoxSuggestions"))
            .unwrap_or(0);
        items.push(PrivacyTweakItem {
            id: "start_bing_search".into(),
            title: tr(
                "Matikan Saran Web/Bing di Start Menu",
                "Disable Start Menu Web/Bing Search Suggestions",
            )
            .into(),
            description: tr(
                "Membuat pencarian Start Menu lebih cepat & lokal tanpa mengirim ketikan ke Bing.",
                "Makes Start Menu search faster & local without sending keystrokes to Bing.",
            )
            .into(),
            is_hardened: bing_off == 1,
            status_label: if bing_off == 1 {
                tr("Terlindungi", "Protected").into()
            } else {
                tr("Default Windows", "Windows Default").into()
            },
        });

        // 4. Windows Tips & Suggested Content
        let tips_on: u32 = hkcu
            .open_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager")
            .and_then(|k| k.get_value("SubscribedContent-338389Enabled"))
            .unwrap_or(1);
        items.push(PrivacyTweakItem {
            id: "windows_tips".into(),
            title: tr(
                "Matikan Tips & Saran Promosi Windows",
                "Disable Windows Tips & Promotional Suggestions",
            )
            .into(),
            description: tr(
                "Menonaktifkan notifikasi saran fitur dan konten promosi di Settings & Start Menu.",
                "Disables promotional tips and suggested content in Settings & Start Menu.",
            )
            .into(),
            is_hardened: tips_on == 0,
            status_label: if tips_on == 0 {
                tr("Terlindungi", "Protected").into()
            } else {
                tr("Default Windows", "Windows Default").into()
            },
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
                    .map_err(|e| crate::i18n::err("Gagal menulis Registry", "Failed to write Registry", e))?;
                k.set_value("Enabled", &(if harden { 0u32 } else { 1u32 }))
                    .map_err(|e| crate::i18n::err("Gagal mengubah Advertising ID", "Failed to update Advertising ID", e))?;
                Ok(if harden {
                    tr("Windows Advertising ID dinonaktifkan.", "Windows Advertising ID disabled.").into()
                } else {
                    tr("Windows Advertising ID dikembalikan ke default.", "Windows Advertising ID restored to default.").into()
                })
            }
            "tailored_experiences" => {
                let (k, _) = hkcu
                    .create_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Privacy")
                    .map_err(|e| crate::i18n::err("Gagal menulis Registry", "Failed to write Registry", e))?;
                k.set_value(
                    "TailoredExperiencesWithDiagnosticDataEnabled",
                    &(if harden { 0u32 } else { 1u32 }),
                )
                .map_err(|e| crate::i18n::err("Gagal mengubah Tailored Experiences", "Failed to update Tailored Experiences", e))?;
                Ok(if harden {
                    tr("Tailored Experiences dinonaktifkan.", "Tailored Experiences disabled.").into()
                } else {
                    tr("Tailored Experiences dikembalikan ke default.", "Tailored Experiences restored to default.").into()
                })
            }
            "start_bing_search" => {
                if harden {
                    let (k, _) = hkcu
                        .create_subkey("Software\\Policies\\Microsoft\\Windows\\Explorer")
                        .map_err(|e| crate::i18n::err("Gagal menulis Registry", "Failed to write Registry", e))?;
                    k.set_value("DisableSearchBoxSuggestions", &1u32)
                        .map_err(|e| crate::i18n::err("Gagal mengubah Start Search", "Failed to update Start Search", e))?;
                    Ok(tr(
                        "Saran web Start Menu dinonaktifkan (efektif setelah restart Explorer/sign-in).",
                        "Start Menu web suggestions disabled (takes effect after Explorer restart / sign-in).",
                    )
                    .into())
                } else {
                    // Delete policy value cleanly instead of writing 0 (avoids "Managed by your organization" notice)
                    if let Ok(k) = hkcu.open_subkey_with_flags(
                        "Software\\Policies\\Microsoft\\Windows\\Explorer",
                        KEY_SET_VALUE,
                    ) {
                        let _ = k.delete_value("DisableSearchBoxSuggestions");
                    }
                    Ok(tr(
                        "Saran web Start Menu dikembalikan ke default.",
                        "Start Menu web suggestions restored to default.",
                    )
                    .into())
                }
            }
            "windows_tips" => {
                let (k, _) = hkcu
                    .create_subkey(
                        "Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager",
                    )
                    .map_err(|e| crate::i18n::err("Gagal menulis Registry", "Failed to write Registry", e))?;
                let v = if harden { 0u32 } else { 1u32 };
                k.set_value("SubscribedContent-338389Enabled", &v)
                    .map_err(|e| crate::i18n::err("Gagal mengubah Windows Tips", "Failed to update Windows Tips", e))?;
                let _ = k.set_value("SubscribedContent-338393Enabled", &v);
                Ok(if harden {
                    tr(
                        "Tips & saran promosi Windows dinonaktifkan.",
                        "Windows tips & promotional suggestions disabled.",
                    )
                    .into()
                } else {
                    tr(
                        "Tips & saran promosi Windows dikembalikan ke default.",
                        "Windows tips & promotional suggestions restored to default.",
                    )
                    .into()
                })
            }
            _ => Err(if is_en() {
                format!("Unknown privacy setting: {}", id)
            } else {
                format!("Pengaturan privasi tidak dikenal: {}", id)
            }),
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
        Ok(tr(
            "Semua pengaturan privasi Windows berhasil dikembalikan ke default.",
            "All Windows privacy settings restored to default.",
        )
        .into())
    } else {
        Err(if is_en() {
            format!("Some settings failed to restore: {}", failures.join("; "))
        } else {
            format!(
                "Sebagian pengaturan gagal dikembalikan: {}",
                failures.join("; ")
            )
        })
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

fn sanitize_github_release_url(candidate: Option<&str>, fallback: &str) -> String {
    const ALLOWED_PREFIX: &str = "https://github.com/mosyahi/mydevice/";
    const ALLOWED_EXACT: &str = "https://github.com/mosyahi/mydevice";
    if let Some(raw) = candidate {
        let trimmed = raw.trim();
        if !trimmed.chars().any(|c| c.is_control() || c.is_whitespace())
            && (trimmed == ALLOWED_EXACT || trimmed.starts_with(ALLOWED_PREFIX))
        {
            return trimmed.to_string();
        }
    }
    fallback.to_string()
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
        .map_err(|e| crate::i18n::err("Gagal membuat HTTP client", "Failed to create HTTP client", e))?;

    match client.get(api_url).send().await {
        Ok(resp) => {
            let status = resp.status().as_u16();
            if status == 404 {
                return Ok(UpdateCheckResult {
                    current_version: current.clone(),
                    latest_version: current,
                    has_update: false,
                    release_url: repo_url,
                    message: tr(
                        "Anda menggunakan versi terbaru (belum ada tag rilis resmi di GitHub Releases).",
                        "You are using the latest version (no official release tag on GitHub Releases yet).",
                    )
                    .into(),
                });
            }
            if status != 200 {
                return Err(if is_en() {
                    format!("GitHub API returned HTTP {}.", status)
                } else {
                    format!("GitHub API mengembalikan status HTTP {}.", status)
                });
            }
            let json = resp
                .json::<serde_json::Value>()
                .await
                .map_err(|e| {
                    if is_en() {
                        format!("Failed to read GitHub response: {e}")
                    } else {
                        crate::i18n::err("Gagal membaca respons GitHub", "Failed to read GitHub response", e)
                    }
                })?;
            let tag = json["tag_name"]
                .as_str()
                .unwrap_or(&current)
                .trim()
                .trim_start_matches(['v', 'V'])
                .to_string();
            let url = sanitize_github_release_url(json["html_url"].as_str(), &repo_url);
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
                    if is_en() {
                        format!("New version v{} is available on GitHub Releases!", tag)
                    } else {
                        format!("Versi baru v{} tersedia di GitHub Releases!", tag)
                    }
                } else if is_en() {
                    format!("MyDevice v{} is up to date.", current)
                } else {
                    format!("MyDevice v{} sudah versi terbaru.", current)
                },
            })
        }
        Err(e) => Err(if is_en() {
            format!("Failed to check GitHub updates: {}", e)
        } else {
            crate::i18n::err("Gagal memeriksa pembaruan GitHub", "Failed to check GitHub updates", e)
        }),
    }
}

/// Fetches read-only public GitHub Releases download counts & repository stars (zero telemetry).
pub async fn get_github_community_stats() -> Result<GithubCommunityStats, String> {
    let current = env!("CARGO_PKG_VERSION");
    let client = reqwest::Client::builder()
        .https_only(true)
        .timeout(std::time::Duration::from_secs(8))
        .user_agent(format!("MyDevice/{}", current))
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))?;

    let releases_req = client
        .get("https://api.github.com/repos/mosyahi/mydevice/releases?per_page=100")
        .send();
    let repo_req = client
        .get("https://api.github.com/repos/mosyahi/mydevice")
        .send();

    let (rel_res, repo_res) = tokio::join!(releases_req, repo_req);

    let mut total_downloads: u64 = 0;
    let mut latest_release_downloads: u64 = 0;
    let mut latest_tag = String::new();
    let mut releases_count: usize = 0;

    let rel_resp = rel_res.map_err(|e| format!("GitHub releases request failed: {e}"))?;
    if rel_resp.status().is_success() {
        if let Ok(serde_json::Value::Array(arr)) = rel_resp.json::<serde_json::Value>().await {
            releases_count = arr.len();
            for (idx, rel) in arr.iter().enumerate() {
                let mut rel_dl: u64 = 0;
                if let Some(assets) = rel["assets"].as_array() {
                    for asset in assets {
                        rel_dl = rel_dl.saturating_add(asset["download_count"].as_u64().unwrap_or(0));
                    }
                }
                total_downloads = total_downloads.saturating_add(rel_dl);
                if idx == 0 {
                    latest_release_downloads = rel_dl;
                    latest_tag = rel["tag_name"].as_str().unwrap_or("").to_string();
                }
            }
        }
    } else {
        return Err(format!("GitHub API HTTP {}", rel_resp.status().as_u16()));
    }

    let mut stars: u64 = 0;
    if let Ok(repo_resp) = repo_res {
        if repo_resp.status().is_success() {
            if let Ok(json) = repo_resp.json::<serde_json::Value>().await {
                stars = json["stargazers_count"].as_u64().unwrap_or(0);
            }
        }
    }

    Ok(GithubCommunityStats {
        total_downloads,
        latest_release_downloads,
        latest_tag,
        releases_count,
        stars,
    })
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

    #[test]
    fn parses_non_english_powercfg_list() {
        let sample = "\
Существующие схемы управления питанием (* Активна)
-----------------------------------
GUID Skema Daya: 381b4222-f694-41f0-9685-ff5bb260df2e  (Seimbang) *
GUID des Energieschemas: 8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c  (Höchstleistung)
電源設定 GUID: a1841308-3541-4fab-bc81-f71556f20b4a  (省電力)
";
        let plans = parse_powercfg_list(sample);
        assert_eq!(plans.len(), 3);
        assert_eq!(plans[0].guid, "381b4222-f694-41f0-9685-ff5bb260df2e");
        assert_eq!(plans[0].name, "Seimbang");
        assert!(plans[0].is_active);
        assert_eq!(plans[1].guid, "8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c");
        assert_eq!(plans[1].name, "Höchstleistung");
        assert!(!plans[1].is_active);
        assert_eq!(plans[2].guid, "a1841308-3541-4fab-bc81-f71556f20b4a");
        assert_eq!(plans[2].name, "省電力");
    }

    #[test]
    fn parses_powercfg_requests_across_categories() {
        let sample = "\
DISPLAY:
[PROCESS] \\Device\\HarddiskVolume3\\Program Files\\Google\\Chrome\\Application\\chrome.exe
Video Wake Lock

SYSTEM:
[DRIVER] Realtek High Definition Audio (HDAUDIO\\FUNC_01)
An audio stream is currently in use.
[PROCESS] \\Device\\HarddiskVolume3\\Users\\Demo\\AppData\\Local\\Discord\\app\\Discord.exe
Voice Call Active

AWAYMODE:
None.

EXECUTION:
Tidak ada.

PERFBOOST:
None.

ACTIVELOCKSCREEN:
None.
";
        let entries = parse_powercfg_requests(sample);
        assert_eq!(entries.len(), 3);
        assert_eq!(entries[0].category, "DISPLAY");
        assert_eq!(entries[0].caller_type, "PROCESS");
        assert_eq!(entries[0].name, "chrome.exe");
        assert_eq!(entries[0].reason, "Video Wake Lock");

        assert_eq!(entries[1].category, "SYSTEM");
        assert_eq!(entries[1].caller_type, "DRIVER");
        assert!(entries[1].reason.contains("audio stream"));

        assert_eq!(entries[2].category, "SYSTEM");
        assert_eq!(entries[2].name, "Discord.exe");
        assert_eq!(entries[2].reason, "Voice Call Active");
    }

    #[test]
    fn sanitizes_github_release_urls_strictly() {
        let fallback = "https://github.com/mosyahi/mydevice/releases";
        assert_eq!(
            sanitize_github_release_url(
                Some("https://github.com/mosyahi/mydevice/releases/tag/v3.0.1"),
                fallback
            ),
            "https://github.com/mosyahi/mydevice/releases/tag/v3.0.1"
        );
        assert_eq!(
            sanitize_github_release_url(Some("https://github.com/mosyahi/mydevice"), fallback),
            "https://github.com/mosyahi/mydevice"
        );
        assert_eq!(
            sanitize_github_release_url(Some("https://evil.example/payload"), fallback),
            fallback
        );
        assert_eq!(
            sanitize_github_release_url(Some("http://github.com/mosyahi/mydevice/releases"), fallback),
            fallback
        );
        assert_eq!(
            sanitize_github_release_url(Some("https://github.com/mosyahi/mydevice-evil/releases"), fallback),
            fallback
        );
        assert_eq!(
            sanitize_github_release_url(Some("javascript:alert(1)"), fallback),
            fallback
        );
    }

    #[test]
    fn blocks_unc_and_control_char_explorer_paths() {
        assert!(validate_local_explorer_path(r"\\attacker-host\share\file.txt").is_err());
        assert!(validate_local_explorer_path("//attacker-host/share").is_err());
        assert!(validate_local_explorer_path(r"\\?\C:\Windows").is_err());
        assert!(validate_local_explorer_path("C:\\Windows\n").is_err());
        assert!(validate_local_explorer_path("   ").is_err());
        let tmp = std::env::temp_dir();
        assert!(validate_local_explorer_path(&tmp.to_string_lossy()).is_ok());
    }

    #[test]
    fn maps_smbios_ram_types_and_channel_mode() {
        assert_eq!(map_smbios_memory_type(Some(34), None), "DDR5");
        assert_eq!(map_smbios_memory_type(Some(35), None), "LPDDR5");
        assert_eq!(map_smbios_memory_type(Some(26), None), "DDR4");
        assert_eq!(map_smbios_memory_type(None, Some(24)), "DDR3");
        assert_eq!(map_smbios_memory_type(Some(0), Some(0)), "RAM");
        assert_eq!(map_ram_form_factor(Some(8)), "DIMM");
        assert_eq!(map_ram_form_factor(Some(12)), "SO-DIMM");
        assert_eq!(infer_channel_mode(1), "Single-Channel");
        assert_eq!(infer_channel_mode(2), "Dual-Channel");
        assert_eq!(infer_channel_mode(4), "Quad-Channel");
        assert_eq!(infer_channel_mode(3), "3-Slot Active");
    }

    #[test]
    fn computes_stability_score_accurately() {
        assert_eq!(compute_stability_score(0, 0, 0, 0), 100);
        assert_eq!(compute_stability_score(0, 1, 0, 0), 90);
        assert_eq!(compute_stability_score(1, 1, 2, 3), 58);
        assert_eq!(compute_stability_score(10, 5, 10, 10), 0);
    }

    #[test]
    fn evaluates_driver_age_and_refresh_hint() {
        assert!(!is_driver_outdated(None));
        assert!(!is_driver_outdated(Some(180)));
        assert!(!is_driver_outdated(Some(365)));
        assert!(is_driver_outdated(Some(366)));
        assert!(!can_increase_refresh_rate(144, 144));
        assert!(!can_increase_refresh_rate(0, 144));
        assert!(can_increase_refresh_rate(60, 144));
    }
}
