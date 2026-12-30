use crate::i18n::{is_en, tr};
use crate::models::{
    ActionResponse, BatteryHealthReport, BatteryWearPoint, CrashingAppSummary,
    DeviceDriverHealthReport, DeviceDriverIssue, DiskHealthInfo, DisplayModeInfo,
    GithubCommunityStats, GpuDriverInfo, HardwareSpec, OemThermalOption, OemThermalState,
    PowerPlanInfo, PrivacyTweakItem, RamHealthReport, RamSlotInfo, SmartAttributeItem,
    StabilityEventItem, StabilityHealthReport, ThermalGpuHealthReport, UpdateCheckResult,
    WakeLockEntry, WakeLockReport,
};
use std::collections::HashMap;
use crate::monitor::{capture_snapshot, check_is_admin, run_hidden_powershell, MonitorState};
use crate::sysbin;
use crate::win_telemetry::{
    get_memory_counters_native, parse_ata_smart_vendor_data, query_ata_smart_native,
    query_nvme_smart_native, shell_execute_open, shell_execute_runas_with_args,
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
    firmware_version: Option<String>,
    serial_number: Option<String>,
    ata_vendor_data: Option<Vec<u8>>,
}

#[allow(clippy::too_many_arguments)]
pub fn compute_disk_health_score_and_attrs(
    data_source: &str,
    is_ssd: bool,
    temperature_c: Option<i32>,
    wear_percent: Option<u32>,
    power_on_hours: Option<u64>,
    power_cycles: Option<u64>,
    available_spare_percent: Option<u8>,
    available_spare_threshold: Option<u8>,
    critical_warning: Option<u8>,
    unsafe_shutdowns: Option<u64>,
    media_errors: Option<u64>,
    reallocated_sectors: Option<u64>,
    pending_sectors: Option<u64>,
    uncorrectable_sectors: Option<u64>,
) -> (Option<u8>, Vec<SmartAttributeItem>) {
    let mut attrs = Vec::new();
    let mut health: Option<i32> = None;

    if data_source == "NVMe Native" {
        let mut score = 100i32 - wear_percent.unwrap_or(0).min(100) as i32;
        if let Some(me) = media_errors {
            score -= (me.min(20) * 3) as i32;
        }
        if let Some(cw) = critical_warning {
            if cw > 0 {
                score = score.min(40);
            }
        }
        if let (Some(sp), Some(th)) = (available_spare_percent, available_spare_threshold) {
            if sp < th {
                score = score.min(30);
            }
        }
        health = Some(score.clamp(0, 100));

        if let Some(cw) = critical_warning {
            attrs.push(SmartAttributeItem {
                id: "0x00".into(),
                name: "Critical Warning Flag".into(),
                value: format!("0x{cw:02X}"),
                threshold: "0x00".into(),
                status: if cw == 0 { "ok" } else { "bad" }.into(),
                hint_id: if cw == 0 {
                    "Tidak ada peringatan firmware/read-only".into()
                } else {
                    "Firmware menandai kondisi kritis — segera backup data".into()
                },
                hint_en: if cw == 0 {
                    "No firmware or read-only warning".into()
                } else {
                    "Firmware flagged a critical warning — back up data now".into()
                },
            });
        }
        if let Some(sp) = available_spare_percent {
            let th = available_spare_threshold.unwrap_or(10);
            attrs.push(SmartAttributeItem {
                id: "0x03".into(),
                name: "Available Spare".into(),
                value: format!("{sp}%"),
                threshold: format!("≥ {th}%"),
                status: if sp < th {
                    "bad"
                } else if sp <= th.saturating_add(15) {
                    "warn"
                } else {
                    "ok"
                }
                .into(),
                hint_id: if sp >= th.saturating_add(15) {
                    "Cadangan blok sehat masih memadai".into()
                } else {
                    "Cadangan blok mulai menipis".into()
                },
                hint_en: if sp >= th.saturating_add(15) {
                    "Reserve healthy blocks remain ample".into()
                } else {
                    "Reserve healthy blocks are running low".into()
                },
            });
        }
        if let Some(w) = wear_percent {
            attrs.push(SmartAttributeItem {
                id: "0x05".into(),
                name: "Percentage Used (Wear)".into(),
                value: format!("{w}%"),
                threshold: "< 90%".into(),
                status: if w >= 90 {
                    "bad"
                } else if w >= 70 {
                    "warn"
                } else {
                    "ok"
                }
                .into(),
                hint_id: if w < 70 {
                    "Estimasi umur SSD masih panjang".into()
                } else {
                    "Pemakaian sel NAND sudah tinggi".into()
                },
                hint_en: if w < 70 {
                    "Estimated SSD endurance remains healthy".into()
                } else {
                    "NAND cell wear is elevated".into()
                },
            });
        }
        if let Some(me) = media_errors {
            attrs.push(SmartAttributeItem {
                id: "0x0E".into(),
                name: "Media & Data Integrity Errors".into(),
                value: me.to_string(),
                threshold: "0".into(),
                status: if me == 0 { "ok" } else { "bad" }.into(),
                hint_id: if me == 0 {
                    "Tidak ada korupsi data di chip flash".into()
                } else {
                    "Terdeteksi error integritas data — backup segera".into()
                },
                hint_en: if me == 0 {
                    "No data corruption detected on flash".into()
                } else {
                    "Media integrity errors detected — back up soon".into()
                },
            });
        }
        if let Some(us) = unsafe_shutdowns {
            attrs.push(SmartAttributeItem {
                id: "0x0D".into(),
                name: "Unsafe Shutdowns".into(),
                value: format!("{us}×"),
                threshold: "Info".into(),
                status: "info".into(),
                hint_id: "Jumlah mati paksa / baterai habis tanpa shutdown".into(),
                hint_en: "Count of forced power loss without clean shutdown".into(),
            });
        }
        if let Some(pc) = power_cycles {
            attrs.push(SmartAttributeItem {
                id: "0x0C".into(),
                name: "Power Cycles".into(),
                value: format!("{pc}×"),
                threshold: "Info".into(),
                status: "info".into(),
                hint_id: "Jumlah siklus nyala-mati perangkat".into(),
                hint_en: "Total power on/off cycles".into(),
            });
        }
        if let Some(poh) = power_on_hours {
            attrs.push(SmartAttributeItem {
                id: "0x09".into(),
                name: "Power-On Hours".into(),
                value: format!("{poh}h"),
                threshold: "Info".into(),
                status: "info".into(),
                hint_id: "Total akumulasi jam aktif penyimpanan".into(),
                hint_en: "Cumulative powered-on operating hours".into(),
            });
        }
    } else if data_source == "ATA S.M.A.R.T." {
        let mut score = 100i32 - wear_percent.unwrap_or(0).min(100) as i32;
        if let Some(r) = reallocated_sectors {
            score -= (r.min(10) * 6) as i32;
        }
        if let Some(p) = pending_sectors {
            score -= (p.min(10) * 10) as i32;
        }
        if let Some(u) = uncorrectable_sectors {
            score -= (u.min(10) * 12) as i32;
        }
        health = Some(score.clamp(0, 100));

        if let Some(r) = reallocated_sectors {
            attrs.push(SmartAttributeItem {
                id: "0x05".into(),
                name: "Reallocated Sectors Count".into(),
                value: r.to_string(),
                threshold: "0".into(),
                status: if r == 0 { "ok" } else if r < 5 { "warn" } else { "bad" }.into(),
                hint_id: if r == 0 {
                    "Tidak ada sektor rusak yang dipindahkan".into()
                } else {
                    "Ada bad sector yang direlokasi — pantau & backup rutin".into()
                },
                hint_en: if r == 0 {
                    "No damaged sectors have been remapped".into()
                } else {
                    "Bad sectors were remapped — monitor & back up regularly".into()
                },
            });
        }
        if let Some(p) = pending_sectors {
            attrs.push(SmartAttributeItem {
                id: "0xC5".into(),
                name: "Current Pending Sectors".into(),
                value: p.to_string(),
                threshold: "0".into(),
                status: if p == 0 { "ok" } else { "warn" }.into(),
                hint_id: if p == 0 {
                    "Tidak ada sektor tidak stabil menunggu perbaikan".into()
                } else {
                    "Sektor sulit dibaca — segera backup data penting".into()
                },
                hint_en: if p == 0 {
                    "No unstable sectors awaiting reallocation".into()
                } else {
                    "Unstable sectors detected — back up important data".into()
                },
            });
        }
        if let Some(u) = uncorrectable_sectors {
            attrs.push(SmartAttributeItem {
                id: "0xC6".into(),
                name: "Offline Uncorrectable Sectors".into(),
                value: u.to_string(),
                threshold: "0".into(),
                status: if u == 0 { "ok" } else { "bad" }.into(),
                hint_id: if u == 0 {
                    "Tidak ada sektor rusak permanen".into()
                } else {
                    "Sektor rusak permanen — pertimbangkan ganti drive".into()
                },
                hint_en: if u == 0 {
                    "No permanently uncorrectable sectors".into()
                } else {
                    "Permanent sector errors — consider replacing drive".into()
                },
            });
        }
        if let Some(t) = temperature_c {
            attrs.push(SmartAttributeItem {
                id: "0xC2".into(),
                name: "Temperature".into(),
                value: format!("{t}°C"),
                threshold: "< 55°C".into(),
                status: if t >= 60 { "bad" } else if t >= 50 { "warn" } else { "ok" }.into(),
                hint_id: if t < 50 {
                    "Suhu kerja penyimpanan aman".into()
                } else {
                    "Suhu agak tinggi — cek aliran udara".into()
                },
                hint_en: if t < 50 {
                    "Operating temperature is safe".into()
                } else {
                    "Temperature is warm — check airflow".into()
                },
            });
        }
        if let Some(poh) = power_on_hours {
            attrs.push(SmartAttributeItem {
                id: "0x09".into(),
                name: "Power-On Hours".into(),
                value: format!("{poh}h"),
                threshold: "Info".into(),
                status: "info".into(),
                hint_id: "Total akumulasi jam aktif penyimpanan".into(),
                hint_en: "Cumulative powered-on operating hours".into(),
            });
        }
        if let Some(pc) = power_cycles {
            attrs.push(SmartAttributeItem {
                id: "0x0C".into(),
                name: "Power Cycles".into(),
                value: format!("{pc}×"),
                threshold: "Info".into(),
                status: "info".into(),
                hint_id: "Jumlah siklus nyala-mati perangkat".into(),
                hint_en: "Total power on/off cycles".into(),
            });
        }
        if is_ssd {
            if let Some(w) = wear_percent {
                attrs.push(SmartAttributeItem {
                    id: "0xE7".into(),
                    name: "SSD Wear / Life Used".into(),
                    value: format!("{w}%"),
                    threshold: "< 90%".into(),
                    status: if w >= 90 { "bad" } else if w >= 70 { "warn" } else { "ok" }.into(),
                    hint_id: "Estimasi pemakaian umur sel flash SATA SSD".into(),
                    hint_en: "Estimated SATA SSD flash endurance used".into(),
                });
            }
        }
    } else if let Some(w) = wear_percent {
        health = Some(100i32 - w.min(100) as i32);
    }

    (health.map(|v| v as u8), attrs)
}

pub fn get_disk_health() -> Result<Vec<DiskHealthInfo>, String> {
    let script = r#"
$wmiSmart = @()
try {
    $wmiSmart = @(Get-CimInstance -Namespace root\wmi -ClassName MSStorageDriver_FailurePredictData -ErrorAction Stop)
} catch {
    $wmiSmart = @()
}
$disks = Get-PhysicalDisk -ErrorAction SilentlyContinue | ForEach-Object {
    $rel = $_ | Get-StorageReliabilityCounter -ErrorAction SilentlyContinue
    $idx = 0
    if ($_.DeviceId -match '^\d+$') { $idx = [int]$_.DeviceId }
    $vendorBytes = $null
    if ($wmiSmart.Count -gt 0 -and $_.BusType -ne 'NVMe') {
        $matchName = ([string]$_.FriendlyName).Trim()
        $hit = $wmiSmart | Where-Object { $matchName -and $_.InstanceName -like "*$($matchName.Split(' ')[0])*" } | Select-Object -First 1
        if (-not $hit -and $idx -lt $wmiSmart.Count) { $hit = $wmiSmart[$idx] }
        if ($hit -and $hit.VendorSpecific) {
            $vendorBytes = @($hit.VendorSpecific | ForEach-Object { [byte]$_ })
        }
    }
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
        firmwareVersion = if ($_.FirmwareVersion) { ([string]$_.FirmwareVersion).Trim() } else { $null }
        serialNumber = if ($_.SerialNumber) { ([string]$_.SerialNumber).Trim() } else { $null }
        ataVendorData = $vendorBytes
    }
}
if ($null -eq $disks) { Write-Output "[]" } else { ConvertTo-Json -Depth 4 -Compress -InputObject @($disks) }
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

    let trim_state = is_ntfs_trim_enabled();
    Ok(raw_disks
        .into_iter()
        .map(|mut d| {
            let mut total_bytes_written: Option<u64> = None;
            let mut total_bytes_read: Option<u64> = None;
            let mut available_spare_percent: Option<u8> = None;
            let mut available_spare_threshold: Option<u8> = None;
            let mut critical_warning: Option<u8> = None;
            let mut unsafe_shutdowns: Option<u64> = None;
            let mut media_errors: Option<u64> = None;
            let mut power_cycles: Option<u64> = None;
            let mut reallocated_sectors: Option<u64> = None;
            let mut pending_sectors: Option<u64> = None;
            let mut uncorrectable_sectors: Option<u64> = None;
            let mut data_source = "Windows WMI".to_string();

            let is_nvme = d.bus_type.eq_ignore_ascii_case("NVMe");
            let is_ssd = is_nvme || d.media_type.eq_ignore_ascii_case("SSD");
            let disk_idx = d
                .device_id
                .as_deref()
                .and_then(|s| s.trim().parse::<u32>().ok());

            // Prioritize native Win32 NVMe Health Log Page 0x02 over WMI (prevents WMI Wear=0 masking real wear)
            if is_nvme {
                if let Some(idx) = disk_idx {
                    if let Some(nvme) = query_nvme_smart_native(idx) {
                        data_source = "NVMe Native".to_string();
                        if let Some(t) = nvme.temperature_c {
                            d.temperature_c = Some(t);
                        }
                        if let Some(w) = nvme.wear_percent {
                            d.wear_percent = Some(w);
                        }
                        if let Some(poh) = nvme.power_on_hours {
                            d.power_on_hours = Some(poh);
                        }
                        total_bytes_written = nvme
                            .data_units_written
                            .filter(|v| *v > 0)
                            .map(|v| v.saturating_mul(512_000));
                        total_bytes_read = nvme
                            .data_units_read
                            .filter(|v| *v > 0)
                            .map(|v| v.saturating_mul(512_000));
                        available_spare_percent = nvme.available_spare_percent;
                        available_spare_threshold = nvme.available_spare_threshold;
                        critical_warning = nvme.critical_warning;
                        unsafe_shutdowns = nvme.unsafe_shutdowns;
                        media_errors = nvme.media_errors;
                        power_cycles = nvme.power_cycles;
                    }
                }
            } else {
                // Non-NVMe (HDD / SATA SSD): try native ATA S.M.A.R.T. first, then WMI FailurePredictData bytes
                let ata = disk_idx.and_then(query_ata_smart_native).or_else(|| {
                    d.ata_vendor_data
                        .as_deref()
                        .and_then(parse_ata_smart_vendor_data)
                });
                if let Some(a) = ata {
                    data_source = "ATA S.M.A.R.T.".to_string();
                    if let Some(t) = a.temperature_c {
                        d.temperature_c = Some(t);
                    }
                    if let Some(w) = a.wear_percent {
                        d.wear_percent = Some(w);
                    }
                    if let Some(poh) = a.power_on_hours {
                        d.power_on_hours = Some(poh);
                    }
                    if a.power_cycles.is_some() {
                        power_cycles = a.power_cycles;
                    }
                    reallocated_sectors = a.reallocated_sectors;
                    pending_sectors = a.pending_sectors;
                    uncorrectable_sectors = a.uncorrectable_sectors;
                    if let Some(lbas) = a.total_lbas_written {
                        total_bytes_written = Some(lbas.saturating_mul(512));
                    }
                }
            }

            let (health_percent, smart_attributes) = compute_disk_health_score_and_attrs(
                &data_source,
                is_ssd,
                d.temperature_c,
                d.wear_percent,
                d.power_on_hours,
                power_cycles,
                available_spare_percent,
                available_spare_threshold,
                critical_warning,
                unsafe_shutdowns,
                media_errors,
                reallocated_sectors,
                pending_sectors,
                uncorrectable_sectors,
            );

            // Override overly optimistic WMI "Healthy" when raw S.M.A.R.T. indicates degradation
            let mut health_status = d.health_status;
            if let Some(hp) = health_percent {
                if hp < 50 {
                    health_status = "Critical".to_string();
                } else if hp < 80 && health_status.eq_ignore_ascii_case("healthy") {
                    health_status = "Warning".to_string();
                }
            }

            DiskHealthInfo {
                friendly_name: d.friendly_name,
                media_type: d.media_type,
                bus_type: d.bus_type,
                health_status,
                size_gb: d.size_gb,
                temperature_c: d.temperature_c,
                wear_percent: d.wear_percent,
                power_on_hours: d.power_on_hours,
                read_errors: d.read_errors,
                write_errors: d.write_errors,
                total_bytes_written,
                total_bytes_read,
                available_spare_percent,
                unsafe_shutdowns,
                media_errors,
                trim_enabled: if is_ssd { trim_state } else { None },
                health_percent,
                data_source,
                firmware_version: d.firmware_version.filter(|s| !s.is_empty()),
                serial_number: d.serial_number.filter(|s| !s.is_empty()),
                power_cycles,
                available_spare_threshold,
                critical_warning,
                reallocated_sectors,
                pending_sectors,
                uncorrectable_sectors,
                smart_attributes,
            }
        })
        .collect())
}

static TRIM_STATUS_CACHE: OnceLock<Option<bool>> = OnceLock::new();

pub fn parse_fsutil_trim_enabled(output: &str) -> Option<bool> {
    for line in output.lines() {
        let low = line.to_ascii_lowercase();
        if low.contains("ntfs disabledeletenotify") {
            if let Some((_, rhs)) = low.split_once('=') {
                let token = rhs.trim().split_whitespace().next().unwrap_or("");
                return match token {
                    "0" => Some(true),
                    "1" => Some(false),
                    _ => None,
                };
            }
        }
    }
    None
}

fn is_ntfs_trim_enabled() -> Option<bool> {
    *TRIM_STATUS_CACHE.get_or_init(|| {
        #[cfg(windows)]
        {
            let mut cmd = Command::new(sysbin::system32_exe("fsutil.exe"));
            cmd.args(["behavior", "query", "DisableDeleteNotify"]);
            cmd.creation_flags(CREATE_NO_WINDOW);
            cmd.output()
                .ok()
                .and_then(|o| parse_fsutil_trim_enabled(&String::from_utf8_lossy(&o.stdout)))
        }
        #[cfg(not(windows))]
        {
            None
        }
    })
}

static BATTERY_WEAR_CACHE: OnceLock<Mutex<Option<(String, Vec<BatteryWearPoint>)>>> =
    OnceLock::new();

fn battery_wear_history_path() -> Option<PathBuf> {
    std::env::var("LOCALAPPDATA")
        .ok()
        .map(|base| PathBuf::from(base).join("MyDevice").join("battery_wear_history.json"))
}

fn record_and_load_battery_wear_history(
    health_percent: Option<f32>,
    full_charge_mwh: Option<u64>,
) -> Vec<BatteryWearPoint> {
    let today = Local::now().format("%Y-%m-%d").to_string();
    let cell = BATTERY_WEAR_CACHE.get_or_init(|| Mutex::new(None));
    let valid_sample = match (health_percent, full_charge_mwh) {
        (Some(hp), Some(fc)) if hp > 0.0 && hp <= 110.0 && fc > 0 => Some((hp, fc)),
        _ => None,
    };

    if let Ok(mut guard) = cell.lock() {
        if let Some((ref cached_day, ref hist)) = *guard {
            if cached_day == &today && (valid_sample.is_none() || !hist.is_empty()) {
                return hist.clone();
            }
        }

        let mut hist: Vec<BatteryWearPoint> = battery_wear_history_path()
            .and_then(|p| fs::read_to_string(p).ok())
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();

        if let Some((hp, fc)) = valid_sample {
            let rounded_hp = (hp * 10.0).round() / 10.0;
            if let Some(last) = hist.iter_mut().find(|pt| pt.date == today) {
                last.health_percent = rounded_hp;
                last.full_charge_mwh = fc;
            } else {
                hist.push(BatteryWearPoint {
                    date: today.clone(),
                    health_percent: rounded_hp,
                    full_charge_mwh: fc,
                });
                hist.sort_by(|a, b| a.date.cmp(&b.date));
                if hist.len() > 90 {
                    let excess = hist.len() - 90;
                    hist.drain(0..excess);
                }
            }
            if let Some(path) = battery_wear_history_path() {
                if let Some(parent) = path.parent() {
                    let _ = fs::create_dir_all(parent);
                }
                if let Ok(json) = serde_json::to_string(&hist) {
                    let _ = fs::write(path, json);
                }
            }
        }
        *guard = Some((today, hist.clone()));
        return hist;
    }
    Vec::new()
}

pub fn describe_device_error_code(code: u32) -> &'static str {
    match code {
        1 => tr("Perangkat tidak dikonfigurasi dengan benar", "Device is not configured correctly"),
        10 => tr("Perangkat gagal dimulai (Code 10)", "Device cannot start (Code 10)"),
        12 => tr("Sumber daya sistem tidak cukup", "Not enough free system resources"),
        18 => tr("Install ulang driver diperlukan", "Reinstall drivers for this device"),
        22 => tr("Perangkat dinonaktifkan", "Device is disabled"),
        28 => tr("Driver belum terinstal", "Drivers are not installed"),
        31 => tr("Windows tidak dapat memuat driver", "Windows cannot load drivers"),
        43 => tr("Perangkat melaporkan masalah / driver rusak", "Device reported problems / driver error"),
        45 => tr("Perangkat tidak terhubung", "Device is currently not connected"),
        52 => tr("Tanda tangan digital driver tidak valid", "Unsigned or invalid driver signature"),
        _ => tr("Error driver / perangkat terdeteksi", "Driver or device error detected"),
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawDriverIssue {
    name: Option<String>,
    device_class: Option<String>,
    manufacturer: Option<String>,
    error_code: Option<u32>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawDriverHealthPayload {
    total_devices: Option<usize>,
    issues: Option<Vec<RawDriverIssue>>,
}

static DRIVER_HEALTH_CACHE: OnceLock<
    Mutex<Option<(std::time::Instant, bool, DeviceDriverHealthReport)>>,
> = OnceLock::new();

pub fn get_device_driver_health(refresh: bool) -> Result<DeviceDriverHealthReport, String> {
    let lang_en = is_en();
    let cache = DRIVER_HEALTH_CACHE.get_or_init(|| Mutex::new(None));
    if !refresh {
        if let Ok(guard) = cache.lock() {
            if let Some((ts, cached_en, ref report)) = *guard {
                if ts.elapsed().as_secs() < 60 && cached_en == lang_en {
                    return Ok(report.clone());
                }
            }
        }
    }

    let script = r#"
$all = @(Get-CimInstance Win32_PnPEntity -ErrorAction SilentlyContinue)
$bad = @($all | Where-Object { $_.ConfigManagerErrorCode -and $_.ConfigManagerErrorCode -gt 0 } | Select-Object -First 25 | ForEach-Object {
    [PSCustomObject]@{
        name = [string]$_.Name
        deviceClass = [string]$_.PNPClass
        manufacturer = [string]$_.Manufacturer
        errorCode = [uint32]$_.ConfigManagerErrorCode
    }
})
[PSCustomObject]@{
    totalDevices = $all.Count
    issues = $bad
} | ConvertTo-Json -Depth 4 -Compress
"#;
    let out = run_hidden_powershell(script)?;
    let trimmed = out.trim();
    if trimmed.is_empty() || trimmed == "null" {
        return Ok(DeviceDriverHealthReport {
            total_devices: 0,
            error_count: 0,
            issues: vec![],
        });
    }
    let parsed: RawDriverHealthPayload = serde_json::from_str(trimmed).map_err(|e| {
        crate::i18n::err(
            "Gagal membaca status driver perangkat",
            "Failed to read device driver status",
            e,
        )
    })?;

    let issues: Vec<DeviceDriverIssue> = parsed
        .issues
        .unwrap_or_default()
        .into_iter()
        .map(|it| {
            let code = it.error_code.unwrap_or(0);
            DeviceDriverIssue {
                name: it.name.filter(|s| !s.trim().is_empty()).unwrap_or_else(|| "Unknown Device".into()),
                device_class: it.device_class.unwrap_or_else(|| "Other".into()),
                manufacturer: it.manufacturer.unwrap_or_else(|| "-".into()),
                error_code: code,
                error_summary: describe_device_error_code(code).into(),
            }
        })
        .collect();

    let report = DeviceDriverHealthReport {
        total_devices: parsed.total_devices.unwrap_or(0),
        error_count: issues.len(),
        issues,
    };
    if let Ok(mut guard) = cache.lock() {
        *guard = Some((std::time::Instant::now(), lang_en, report.clone()));
    }
    Ok(report)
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
    data_width: Option<u32>,
    total_width: Option<u32>,
    serial_number: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawStaticRamPayload {
    slots: Vec<RawRamSlot>,
    total_slots: Option<u32>,
    max_capacity_gb: Option<u64>,
    whea_error_count: Option<u32>,
}

#[derive(Debug, Clone)]
struct StaticRamInfo {
    slots: Vec<RamSlotInfo>,
    total_slots: Option<u32>,
    max_capacity_gb: Option<u64>,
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
        dataWidth = if ($_.DataWidth) { [uint32]$_.DataWidth } else { $null }
        totalWidth = if ($_.TotalWidth) { [uint32]$_.TotalWidth } else { $null }
        serialNumber = ([string]$_.SerialNumber).Trim()
    }
})
$arr = @(Get-CimInstance Win32_PhysicalMemoryArray -ErrorAction SilentlyContinue)
$totalSlots = ($arr | Measure-Object -Property MemoryDevices -Sum).Sum
$maxKb = ($arr | Measure-Object -Property MaxCapacity -Sum).Sum
$maxGb = if ($maxKb -and $maxKb -gt 0) { [uint64][math]::Round($maxKb / 1048576.0, 0) } else { $null }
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
    maxCapacityGb = $maxGb
    wheaErrorCount = [uint32]$wheaCount
} | ConvertTo-Json -Depth 4 -Compress
"#;

    let Ok(out) = run_hidden_powershell(script) else {
        return StaticRamInfo {
            slots: Vec::new(),
            total_slots: None,
            max_capacity_gb: None,
            whea_error_count: 0,
        };
    };
    let Ok(payload) = serde_json::from_str::<RawStaticRamPayload>(out.trim()) else {
        return StaticRamInfo {
            slots: Vec::new(),
            total_slots: None,
            max_capacity_gb: None,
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
            let max_speed_mhz = s.speed.filter(|&v| v > 0);
            let speed_mhz = s.configured_clock_speed.filter(|&v| v > 0).or(max_speed_mhz);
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
            let serial_number = s
                .serial_number
                .as_deref()
                .map(str::trim)
                .filter(|v| {
                    !v.is_empty()
                        && !v.eq_ignore_ascii_case("unknown")
                        && !v.eq_ignore_ascii_case("none")
                        && *v != "00000000"
                })
                .map(str::to_string);
            RamSlotInfo {
                device_locator: loc,
                capacity_bytes: s.capacity.unwrap_or(0),
                speed_mhz,
                memory_type: map_smbios_memory_type(s.smbios_memory_type, s.memory_type),
                form_factor: map_ram_form_factor(s.form_factor),
                manufacturer,
                part_number,
                voltage_mv: s.configured_voltage.filter(|&v| v > 0),
                max_speed_mhz,
                data_width_bits: s.data_width.filter(|&v| v > 0),
                total_width_bits: s.total_width.filter(|&v| v > 0),
                serial_number,
            }
        })
        .collect();

    StaticRamInfo {
        slots,
        total_slots: payload.total_slots,
        max_capacity_gb: payload.max_capacity_gb,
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

    let installed_physical_bytes: u64 = static_info.slots.iter().map(|s| s.capacity_bytes).sum();
    let hardware_reserved_bytes = installed_physical_bytes.saturating_sub(mem.total_physical_bytes);
    let ecc_enabled = static_info.slots.iter().any(|s| {
        matches!((s.data_width_bits, s.total_width_bits), (Some(d), Some(t)) if t > d)
    });
    let xmp_likely_inactive = static_info.slots.iter().any(|s| {
        matches!((s.speed_mhz, s.max_speed_mhz), (Some(cur), Some(max)) if max >= cur.saturating_add(200))
    });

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
        installed_physical_bytes,
        hardware_reserved_bytes,
        max_capacity_gb: static_info.max_capacity_gb,
        ecc_enabled,
        xmp_likely_inactive,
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
                    kind: "plan".into(),
                });
            }
        }
    }
    plans
}

const OVERLAY_EFFICIENCY: &str = "961cc777-2547-4f9d-8174-7d86181b8a7a";
const OVERLAY_BALANCED: &str = "00000000-0000-0000-0000-000000000000";
const OVERLAY_PERFORMANCE: &str = "ded574b5-45a0-4f42-8737-46345c09c238";

fn is_overlay_guid(guid: &str) -> bool {
    matches!(
        guid,
        OVERLAY_EFFICIENCY | OVERLAY_BALANCED | OVERLAY_PERFORMANCE
    )
}

fn map_classic_guid_to_overlay(guid: &str) -> Option<&'static str> {
    match guid {
        "a1841308-3541-4fab-bc81-f71556f20b4a" => Some(OVERLAY_EFFICIENCY),
        "381b4222-f694-41f0-9685-ff5bb260df2e" => Some(OVERLAY_BALANCED),
        "8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c" | "e9a42b02-d5df-448d-aa00-03f14749eb61" => {
            Some(OVERLAY_PERFORMANCE)
        }
        _ => None,
    }
}

fn invalidate_battery_probe_cache() {
    if let Some(cache) = STATIC_BATTERY_CACHE.get() {
        if let Ok(mut g) = cache.lock() {
            if let Some(ref mut info) = *g {
                info.probed = false;
            }
        }
    }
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
    let plans = parse_powercfg_list(&text);
    if plans.len() <= 1 {
        if let Some(active_overlay) = crate::win_telemetry::get_power_overlay_scheme() {
            let active_lower = active_overlay.to_ascii_lowercase();
            let active_key = if active_lower == OVERLAY_EFFICIENCY
                || active_lower == OVERLAY_PERFORMANCE
            {
                active_lower.as_str()
            } else {
                OVERLAY_BALANCED
            };
            return Ok(vec![
                PowerPlanInfo {
                    guid: OVERLAY_EFFICIENCY.into(),
                    name: tr("Hemat Daya", "Best Power Efficiency").into(),
                    is_active: active_key == OVERLAY_EFFICIENCY,
                    kind: "overlay".into(),
                },
                PowerPlanInfo {
                    guid: OVERLAY_BALANCED.into(),
                    name: tr("Seimbang", "Balanced").into(),
                    is_active: active_key == OVERLAY_BALANCED,
                    kind: "overlay".into(),
                },
                PowerPlanInfo {
                    guid: OVERLAY_PERFORMANCE.into(),
                    name: tr("Performa Maks", "Best Performance").into(),
                    is_active: active_key == OVERLAY_PERFORMANCE,
                    kind: "overlay".into(),
                },
            ]);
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
    let clean = guid.trim().to_ascii_lowercase();
    if !is_valid_windows_guid(&clean) {
        return Err(tr("GUID Power Plan tidak valid.", "Invalid Power Plan GUID.").into());
    }
    if is_overlay_guid(&clean) {
        crate::win_telemetry::set_power_overlay_scheme(&clean).map_err(|e| {
            if is_en() {
                format!("Failed to switch Windows Power Mode: {e}")
            } else {
                format!("Gagal mengganti Mode Daya Windows: {e}")
            }
        })?;
        invalidate_battery_probe_cache();
        return Ok(tr(
            "Mode Daya Windows berhasil diubah!",
            "Windows Power Mode switched successfully!",
        )
        .into());
    }
    let mut cmd = Command::new(sysbin::system32_exe("powercfg.exe"));
    cmd.args(["/setactive", &clean]);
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
        invalidate_battery_probe_cache();
        Ok(tr("Power Plan berhasil diganti!", "Power Plan switched!").into())
    } else if let Some(overlay_guid) = map_classic_guid_to_overlay(&clean) {
        crate::win_telemetry::set_power_overlay_scheme(overlay_guid).map_err(|e| {
            if is_en() {
                format!("Failed to switch Windows Power Mode: {e}")
            } else {
                format!("Gagal mengganti Mode Daya Windows: {e}")
            }
        })?;
        invalidate_battery_probe_cache();
        Ok(tr(
            "Mode Daya Windows berhasil diubah!",
            "Windows Power Mode switched successfully!",
        )
        .into())
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

static HAS_LENOVO_GAMEZONE: OnceLock<bool> = OnceLock::new();

pub fn is_lenovo_oem_fast() -> bool {
    #[cfg(windows)]
    {
        if let Ok(key) =
            RegKey::predef(HKEY_LOCAL_MACHINE).open_subkey(r"HARDWARE\DESCRIPTION\System\BIOS")
        {
            if let Ok(mfg) = key.get_value::<String, _>("SystemManufacturer") {
                return mfg.to_ascii_lowercase().contains("lenovo");
            }
        }
        false
    }
    #[cfg(not(windows))]
    {
        false
    }
}

fn detect_lenovo_gamezone() -> bool {
    *HAS_LENOVO_GAMEZONE.get_or_init(|| {
        #[cfg(windows)]
        {
            let script = r#"if (Get-CimClass -Namespace root/WMI -ClassName LENOVO_GAMEZONE_DATA -ErrorAction SilentlyContinue) { '1' } else { '0' }"#;
            run_hidden_powershell(script)
                .map(|s| s.trim() == "1")
                .unwrap_or(false)
        }
        #[cfg(not(windows))]
        {
            false
        }
    })
}

pub fn get_oem_thermal_mode() -> Option<OemThermalState> {
    if !detect_lenovo_gamezone() {
        return None;
    }
    let modes = vec![
        OemThermalOption {
            id: 1,
            label: "Quiet".into(),
            subtitle: tr("Hening & Adem", "Quiet & Cool").into(),
            accent: "blue".into(),
        },
        OemThermalOption {
            id: 2,
            label: "Balance".into(),
            subtitle: tr("Seimbang", "Balanced").into(),
            accent: "slate".into(),
        },
        OemThermalOption {
            id: 3,
            label: "Performance".into(),
            subtitle: tr("Performa Turbo", "Turbo Performance").into(),
            accent: "red".into(),
        },
    ];
    let is_admin = crate::win_telemetry::is_process_elevated_native();
    if !is_admin {
        return Some(OemThermalState {
            vendor: "Lenovo".into(),
            model_hint: "Lenovo LOQ / Legion".into(),
            active_mode_id: 2,
            requires_admin: true,
            modes,
        });
    }
    let script = r#"
$gz = Get-CimInstance -Namespace root/WMI -ClassName LENOVO_GAMEZONE_DATA -ErrorAction SilentlyContinue | Select-Object -First 1
if ($gz) {
  $res = Invoke-CimMethod -InputObject $gz -MethodName GetSmartFanMode -ErrorAction SilentlyContinue
  if ($null -ne $res -and $null -ne $res.Data) { [int]$res.Data } else { 2 }
} else { 2 }
"#;
    let active_mode_id = run_hidden_powershell(script)
        .ok()
        .and_then(|s| s.trim().parse::<u32>().ok())
        .filter(|v| matches!(*v, 1 | 2 | 3))
        .unwrap_or(2);
    Some(OemThermalState {
        vendor: "Lenovo".into(),
        model_hint: "Lenovo LOQ / Legion".into(),
        active_mode_id,
        requires_admin: false,
        modes,
    })
}

pub fn set_oem_thermal_mode(mode_id: u32) -> Result<String, String> {
    if !matches!(mode_id, 1 | 2 | 3) {
        return Err(tr("Mode termal OEM tidak valid.", "Invalid OEM thermal mode.").into());
    }
    if !detect_lenovo_gamezone() {
        return Err(tr(
            "Perangkat ini tidak mendukung kontrol termal OEM Lenovo.",
            "This device does not support Lenovo OEM thermal control.",
        )
        .into());
    }
    if !crate::win_telemetry::is_process_elevated_native() {
        return Err(tr(
            "Jalankan MyDevice sebagai Admin untuk mengganti mode termal Lenovo.",
            "Run MyDevice as Admin to switch Lenovo thermal mode.",
        )
        .into());
    }
    let script = format!(
        r#"
$gz = Get-CimInstance -Namespace root/WMI -ClassName LENOVO_GAMEZONE_DATA -ErrorAction Stop | Select-Object -First 1
if (-not $gz) {{ throw 'LENOVO_GAMEZONE_DATA unavailable' }}
$null = Invoke-CimMethod -InputObject $gz -MethodName SetSmartFanMode -Arguments @{{ Data = {mode_id} }} -ErrorAction Stop
'OK'
"#
    );
    let out = run_hidden_powershell(&script).map_err(|e| {
        if is_en() {
            format!("Failed to switch Lenovo thermal mode: {e}")
        } else {
            format!("Gagal mengganti mode termal Lenovo: {e}")
        }
    })?;
    if !out.contains("OK") {
        return Err(tr(
            "Mode termal Lenovo gagal diterapkan.",
            "Failed to apply Lenovo thermal mode.",
        )
        .into());
    }
    invalidate_battery_probe_cache();
    let label = match mode_id {
        1 => "Quiet",
        2 => "Balance",
        _ => "Performance",
    };
    Ok(if is_en() {
        format!("Lenovo thermal mode switched to {label}!")
    } else {
        format!("Mode termal Lenovo diganti ke {label}!")
    })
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
<h1>MyDevice — {title_h1}</h1>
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
    probed: bool,
    has_battery: bool,
    name: String,
    power_plan: String,
    voltage_mv: Option<u32>,
    design_voltage_mv: Option<u32>,
    design_capacity_mwh: Option<u64>,
    full_charge_capacity_mwh: Option<u64>,
    cycle_count: Option<u32>,
    manufacturer: Option<String>,
    chemistry: Option<String>,
    serial_number: Option<String>,
    data_source: String,
}

fn estimate_battery_minutes(
    discharging: bool,
    charging: bool,
    remaining_mwh: Option<u64>,
    full_mwh: Option<u64>,
    discharge_mw: Option<u32>,
    charge_mw: Option<u32>,
) -> Option<u32> {
    if discharging {
        if let (Some(rem), Some(dmw)) = (remaining_mwh, discharge_mw) {
            if dmw >= 500 && rem > 0 {
                return Some(((rem.saturating_mul(60)) / (dmw as u64)).clamp(1, 1440) as u32);
            }
        }
    } else if charging {
        if let (Some(rem), Some(full), Some(cmw)) = (remaining_mwh, full_mwh, charge_mw) {
            if cmw >= 500 && full > rem {
                return Some((((full - rem).saturating_mul(60)) / (cmw as u64)).clamp(1, 600) as u32);
            }
        }
    }
    None
}

static STATIC_BATTERY_CACHE: OnceLock<Mutex<Option<StaticBatteryInfo>>> = OnceLock::new();

pub fn get_battery_health(refresh: bool) -> Result<BatteryHealthReport, String> {
    let cache = STATIC_BATTERY_CACHE.get_or_init(|| Mutex::new(None));
    let cached_static = if refresh {
        None
    } else {
        cache.lock().ok().and_then(|g| g.clone())
    };

    // Ultra-fast native Win32 path (< 0.2ms, zero PowerShell) after initial probe
    if !refresh {
        if let Some(ref prev) = cached_static {
            if prev.probed {
                if !prev.has_battery {
                    return Ok(BatteryHealthReport {
                        has_battery: false,
                        name: if prev.name.is_empty() {
                            "Desktop / No Battery".into()
                        } else {
                            prev.name.clone()
                        },
                        status: "AC Power".into(),
                        charge_percent: 100,
                        design_capacity_mwh: None,
                        full_charge_capacity_mwh: None,
                        health_percent: None,
                        cycle_count: None,
                        power_plan: prev.power_plan.clone(),
                        discharge_rate_mw: None,
                        charge_rate_mw: None,
                        voltage_mv: None,
                        remaining_capacity_mwh: None,
                        power_watts: None,
                        drain_level: "ac".into(),
                        wear_history: Vec::new(),
                        manufacturer: None,
                        chemistry: None,
                        serial_number: None,
                        design_voltage_mv: None,
                        estimated_runtime_mins: None,
                        capacity_loss_mwh: None,
                        data_source: "Win32 Power".into(),
                    });
                }
                if let Some(live) = crate::win_telemetry::get_battery_live_state_native() {
                    if live.battery_present {
                        let discharge_mw = if live.rate_mw < 0 && live.rate_mw > -300_000 {
                            Some((-live.rate_mw) as u32)
                        } else {
                            None
                        };
                        let charge_mw = if live.rate_mw > 0 && live.rate_mw < 300_000 {
                            Some(live.rate_mw as u32)
                        } else {
                            None
                        };
                        let is_discharging = live.discharging || discharge_mw.is_some();
                        let is_charging = !is_discharging && (live.charging || charge_mw.is_some());
                        let (power_watts, drain_level, status) =
                            if is_discharging {
                                if let Some(dmw) = discharge_mw {
                                    let w = ((dmw as f64 / 1000.0) * 100.0).round() / 100.0;
                                    let lvl = if w < 10.0 {
                                        "eco"
                                    } else if w <= 22.0 {
                                        "normal"
                                    } else {
                                        "heavy"
                                    };
                                    (Some(w as f32), lvl.to_string(), "Discharging".to_string())
                                } else {
                                    (None, "normal".to_string(), "Discharging".to_string())
                                }
                            } else if is_charging {
                                if let Some(cmw) = charge_mw {
                                    let w = ((cmw as f64 / 1000.0) * 100.0).round() / 100.0;
                                    (Some(w as f32), "charging".to_string(), "Charging".to_string())
                                } else {
                                    (None, "charging".to_string(), "Charging".to_string())
                                }
                            } else if live.ac_on_line {
                                (Some(0.0), "ac".to_string(), "AC Power".to_string())
                            } else {
                                (None, "normal".to_string(), "Active".to_string())
                            };
                        let full_cap = prev.full_charge_capacity_mwh.or_else(|| {
                            if live.max_capacity_mwh > 0 {
                                Some(live.max_capacity_mwh)
                            } else {
                                None
                            }
                        });
                        let rem_cap = if live.remaining_capacity_mwh > 0 {
                            Some(live.remaining_capacity_mwh)
                        } else {
                            None
                        };
                        let health_percent = match (prev.design_capacity_mwh, full_cap) {
                            (Some(d), Some(f)) if d > 0 => {
                                Some((((f as f64 / d as f64) * 1000.0).round() / 10.0) as f32)
                            }
                            _ => None,
                        };
                        let capacity_loss_mwh = match (prev.design_capacity_mwh, full_cap) {
                            (Some(d), Some(f)) if d >= f => Some(d - f),
                            _ => None,
                        };
                        let estimated_runtime_mins = estimate_battery_minutes(
                            is_discharging,
                            is_charging,
                            rem_cap,
                            full_cap,
                            discharge_mw,
                            charge_mw,
                        );
                        let wear_history =
                            record_and_load_battery_wear_history(health_percent, full_cap);
                        return Ok(BatteryHealthReport {
                            has_battery: true,
                            name: prev.name.clone(),
                            status,
                            charge_percent: live.charge_percent,
                            design_capacity_mwh: prev.design_capacity_mwh,
                            full_charge_capacity_mwh: full_cap,
                            health_percent,
                            cycle_count: prev.cycle_count,
                            power_plan: prev.power_plan.clone(),
                            discharge_rate_mw: discharge_mw,
                            charge_rate_mw: charge_mw,
                            voltage_mv: prev.voltage_mv,
                            remaining_capacity_mwh: rem_cap,
                            power_watts,
                            drain_level,
                            wear_history,
                            manufacturer: prev.manufacturer.clone(),
                            chemistry: prev.chemistry.clone(),
                            serial_number: prev.serial_number.clone(),
                            design_voltage_mv: prev.design_voltage_mv,
                            estimated_runtime_mins,
                            capacity_loss_mwh,
                            data_source: if prev.data_source.is_empty() {
                                "Win32 Power".into()
                            } else {
                                prev.data_source.clone()
                            },
                        });
                    }
                }
            }
        }
    }

    let skip_xml_fallback = cached_static
        .as_ref()
        .map(|c| c.design_capacity_mwh.is_some() && c.full_charge_capacity_mwh.is_some())
        .unwrap_or(false);

    let skip_xml_flag = if skip_xml_fallback { "$true" } else { "$false" };
    let script = format!(
        r#"
$skipXmlFallback = {skip_xml_flag}
$b = Get-CimInstance -ClassName Win32_Battery -ErrorAction SilentlyContinue | Select-Object -First 1
$planRaw = & "$env:SystemRoot\System32\powercfg.exe" /getactivescheme 2>$null | Out-String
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
$manufacturer = $null
$chemistry = $null
$serialNum = $null
$designVoltMv = if ($b.DesignVoltage -and [uint32]$b.DesignVoltage -gt 0) {{ [uint32]$b.DesignVoltage }} else {{ $null }}
$chemMap = @{{ 3="Lead Acid"; 4="NiCd"; 5="NiMH"; 6="Li-Ion"; 7="Zinc Air"; 8="Li-Poly" }}
if ($b.Chemistry -and $chemMap.ContainsKey([int]$b.Chemistry)) {{ $chemistry = $chemMap[[int]$b.Chemistry] }}

if (-not $skipXmlFallback) {{
    $staticData = Get-CimInstance -Namespace root\wmi -ClassName BatteryStaticData -ErrorAction SilentlyContinue | Select-Object -First 1
    $fullData = Get-CimInstance -Namespace root\wmi -ClassName BatteryFullChargedCapacity -ErrorAction SilentlyContinue | Select-Object -First 1
    $cycleData = Get-CimInstance -Namespace root\wmi -ClassName BatteryCycleCount -ErrorAction SilentlyContinue | Select-Object -First 1
    $design = if ($staticData -and $staticData.DesignedCapacity -gt 0) {{ [uint64]$staticData.DesignedCapacity }} else {{ $null }}
    $full = if ($fullData -and $fullData.FullChargedCapacity -gt 0) {{ [uint64]$fullData.FullChargedCapacity }} else {{ $null }}
    $cycles = if ($cycleData -and $null -ne $cycleData.CycleCount -and [int]$cycleData.CycleCount -ge 0) {{ [uint32]$cycleData.CycleCount }} else {{ $null }}
    if ($staticData -and $staticData.ManufactureName) {{ $manufacturer = ([string]$staticData.ManufactureName).Trim() }}
    if ($staticData -and $staticData.SerialNumber) {{ $serialNum = ([string]$staticData.SerialNumber).Trim() }}
    if ($staticData -and $staticData.Chemistry) {{ $chemistry = ([string]$staticData.Chemistry).Trim() }}
}}

$statusData = Get-CimInstance -Namespace root\wmi -ClassName BatteryStatus -ErrorAction SilentlyContinue | Select-Object -First 1

# Fallback when WMI root\wmi\BatteryStaticData returns Generic failure (common on Lenovo/modern ACPI laptops)
if (-not $skipXmlFallback -and ($null -eq $design -or $null -eq $full -or $null -eq $cycles -or -not $manufacturer)) {{
    $xmlPath = Join-Path $env:TEMP ("mydevice-bat-" + $PID + "-" + [guid]::NewGuid().ToString("N") + ".xml")
    try {{
        & "$env:SystemRoot\System32\powercfg.exe" /batteryreport /xml /output $xmlPath 2>$null | Out-Null
        if (Test-Path $xmlPath) {{
            [xml]$rep = Get-Content -Path $xmlPath -Raw -ErrorAction SilentlyContinue
            $batNode = @($rep.BatteryReport.Batteries.Battery) | Where-Object {{ $_.DesignCapacity -or $_.FullChargeCapacity }} | Select-Object -First 1
            if ($batNode) {{
                if ($null -eq $design -and $batNode.DesignCapacity -match '^\d+$' -and [uint64]$batNode.DesignCapacity -gt 0) {{ $design = [uint64]$batNode.DesignCapacity }}
                if ($null -eq $full -and $batNode.FullChargeCapacity -match '^\d+$' -and [uint64]$batNode.FullChargeCapacity -gt 0) {{ $full = [uint64]$batNode.FullChargeCapacity }}
                if ($null -eq $cycles -and $batNode.CycleCount -match '^\d+$' -and [int]$batNode.CycleCount -ge 0) {{ $cycles = [uint32]$batNode.CycleCount }}
                if (-not $manufacturer -and $batNode.Manufacturer) {{ $manufacturer = ([string]$batNode.Manufacturer).Trim() }}
                if (-not $chemistry -and $batNode.Chemistry) {{ $chemistry = ([string]$batNode.Chemistry).Trim() }}
                if (-not $serialNum -and $batNode.SerialNumber) {{ $serialNum = ([string]$batNode.SerialNumber).Trim() }}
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

$stCode = [int]$b.BatteryStatus
$watts = $null
$drainLevel = if ($stCode -in @(2, 3)) {{
    "ac"
}} elseif ($stCode -in @(6, 7, 8, 9)) {{
    "charging"
}} else {{
    "normal"
}}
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
}} elseif ($null -ne $statusData -and ($statusData.PowerOnline -or $stCode -in @(2, 3))) {{
    # AC Bypass / Conservation / Standby: WMI BatteryStatus confirmed AC online with 0 mW charge & discharge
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
    manufacturer = $manufacturer
    chemistry = $chemistry
    serialNumber = $serialNum
    designVoltageMv = $designVoltMv
    dataSource = "WMI + powercfg"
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
            if report.manufacturer.is_none() {
                report.manufacturer = prev.manufacturer;
            }
            if report.chemistry.is_none() {
                report.chemistry = prev.chemistry;
            }
            if report.serial_number.is_none() {
                report.serial_number = prev.serial_number;
            }
            if report.design_voltage_mv.is_none() {
                report.design_voltage_mv = prev.design_voltage_mv;
            }
        }
        // Normalize chemistry code/label
        report.chemistry = report.chemistry.map(|c| {
            let trimmed = c.trim();
            match trimmed {
                "LION" | "LI-ION" => "Li-Ion".into(),
                "LiP" | "LIP" => "Li-Poly".into(),
                _ => trimmed.to_string(),
            }
        }).filter(|c| !c.is_empty());
        report.manufacturer = report.manufacturer.filter(|m| !m.trim().is_empty());
        report.serial_number = report.serial_number.filter(|s| !s.trim().is_empty() && s.trim() != "0");

        if report.data_source.is_empty() {
            report.data_source = "Win32 Power".into();
        }
        // Cache static probe result (including probed = true) so subsequent polls take
        // the native powrprof.dll fast path (< 0.2ms, zero PowerShell).
        if let Ok(mut g) = cache.lock() {
            *g = Some(StaticBatteryInfo {
                probed: true,
                has_battery: true,
                name: report.name.clone(),
                power_plan: report.power_plan.clone(),
                voltage_mv: report.voltage_mv,
                design_voltage_mv: report.design_voltage_mv,
                design_capacity_mwh: report.design_capacity_mwh,
                full_charge_capacity_mwh: report.full_charge_capacity_mwh,
                cycle_count: report.cycle_count,
                manufacturer: report.manufacturer.clone(),
                chemistry: report.chemistry.clone(),
                serial_number: report.serial_number.clone(),
                data_source: report.data_source.clone(),
            });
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
        report.capacity_loss_mwh = match (report.design_capacity_mwh, report.full_charge_capacity_mwh) {
            (Some(d), Some(f)) if d >= f => Some(d - f),
            _ => None,
        };
        let is_discharging = report.status.eq_ignore_ascii_case("discharging")
            || report.drain_level == "eco"
            || report.drain_level == "normal"
            || report.drain_level == "heavy";
        let is_charging = !is_discharging && report.drain_level == "charging";
        report.estimated_runtime_mins = estimate_battery_minutes(
            is_discharging,
            is_charging,
            report.remaining_capacity_mwh,
            report.full_charge_capacity_mwh,
            report.discharge_rate_mw,
            report.charge_rate_mw,
        );
        report.wear_history = record_and_load_battery_wear_history(
            report.health_percent,
            report.full_charge_capacity_mwh,
        );
    } else if let Ok(mut g) = cache.lock() {
        *g = Some(StaticBatteryInfo {
            probed: true,
            has_battery: false,
            name: report.name.clone(),
            power_plan: report.power_plan.clone(),
            voltage_mv: None,
            design_voltage_mv: None,
            design_capacity_mwh: None,
            full_charge_capacity_mwh: None,
            cycle_count: None,
            manufacturer: None,
            chemistry: None,
            serial_number: None,
            data_source: "Win32 Power".into(),
        });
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
    video_processor: Option<String>,
    width: Option<u32>,
    height: Option<u32>,
    current_refresh_hz: Option<u32>,
    max_refresh_hz: Option<u32>,
    bits_per_pixel: Option<u32>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawThermalGpuPayload {
    cpu_name: Option<String>,
    cpu_base_mhz: Option<u32>,
    cpu_current_mhz: Option<u32>,
    cpu_cores: Option<u32>,
    cpu_threads: Option<u32>,
    cpu_l2_kb: Option<u64>,
    cpu_l3_kb: Option<u64>,
    virtualization_enabled: Option<bool>,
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
        videoProcessor = if ($_.VideoProcessor) { ([string]$_.VideoProcessor).Trim() } else { $null }
        width = if ($_.CurrentHorizontalResolution) { [uint32]$_.CurrentHorizontalResolution } else { [uint32]0 }
        height = if ($_.CurrentVerticalResolution) { [uint32]$_.CurrentVerticalResolution } else { [uint32]0 }
        currentRefreshHz = if ($_.CurrentRefreshRate) { [uint32]$_.CurrentRefreshRate } else { [uint32]0 }
        maxRefreshHz = if ($_.MaxRefreshRate) { [uint32]$_.MaxRefreshRate } else { [uint32]0 }
        bitsPerPixel = if ($_.CurrentBitsPerPixel) { [uint32]$_.CurrentBitsPerPixel } else { $null }
    }
})
[PSCustomObject]@{
    cpuName = if ($cpu) { [string]$cpu.Name } else { "" }
    cpuBaseMhz = if ($cpu -and $cpu.MaxClockSpeed) { [uint32]$cpu.MaxClockSpeed } else { $null }
    cpuCurrentMhz = if ($cpu -and $cpu.CurrentClockSpeed) { [uint32]$cpu.CurrentClockSpeed } else { $null }
    cpuCores = if ($cpu -and $cpu.NumberOfCores) { [uint32]$cpu.NumberOfCores } else { $null }
    cpuThreads = if ($cpu -and $cpu.NumberOfLogicalProcessors) { [uint32]$cpu.NumberOfLogicalProcessors } else { $null }
    cpuL2Kb = if ($cpu -and $cpu.L2CacheSize) { [uint64]$cpu.L2CacheSize } else { $null }
    cpuL3Kb = if ($cpu -and $cpu.L3CacheSize) { [uint64]$cpu.L3CacheSize } else { $null }
    virtualizationEnabled = if ($cpu -and $null -ne $cpu.VirtualizationFirmwareEnabled) { [bool]$cpu.VirtualizationFirmwareEnabled } else { $null }
    adapters = $adapters
} | ConvertTo-Json -Depth 4 -Compress
"#;

    let out = run_hidden_powershell(script)?;
    let raw: RawThermalGpuPayload = serde_json::from_str(out.trim())
        .map_err(|e| crate::i18n::err("Gagal mem-parsing info Thermal & GPU", "Failed to parse Thermal & GPU info", e))?;

    let mut gpus = Vec::new();
    let mut displays = Vec::new();
    let reg_vram = crate::win_telemetry::get_all_gpu_registry_vram_mb();
    let shared_vram_mb = get_memory_counters_native()
        .map(|m| m.total_physical_bytes / (2 * 1024 * 1024))
        .filter(|&v| v > 0);

    for a in raw.adapters {
        let name = a.name.unwrap_or_default().trim().to_string();
        if name.is_empty() {
            continue;
        }
        let lower_name = name.to_ascii_lowercase();
        let is_virtual = lower_name.contains("virtual") || lower_name.contains("remote display");
        if !is_virtual {
            let age_days = a.driver_age_days.filter(|&d| d >= 0);
            let reg_match = reg_vram.get(&lower_name).copied().or_else(|| {
                let matches: Vec<u64> = reg_vram
                    .iter()
                    .filter(|(k, _)| k.contains(&lower_name) || lower_name.contains(k.as_str()))
                    .map(|(_, &v)| v)
                    .collect();
                if matches.len() == 1 {
                    Some(matches[0])
                } else {
                    None
                }
            });
            let vram_mb = reg_match.filter(|&v| v > 0).or(a.vram_mb);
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
                vram_mb,
                shared_vram_mb,
                video_processor: a.video_processor.filter(|s| !s.is_empty()),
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
                bits_per_pixel: a.bits_per_pixel.filter(|&v| v > 0),
            });
        }
    }

    Ok(ThermalGpuHealthReport {
        cpu_name: raw.cpu_name.unwrap_or_default().trim().to_string(),
        cpu_base_mhz: raw.cpu_base_mhz.filter(|&v| v > 0),
        cpu_current_mhz: raw.cpu_current_mhz.filter(|&v| v > 0),
        gpus,
        displays,
        cpu_cores: raw.cpu_cores.filter(|&v| v > 0),
        cpu_threads: raw.cpu_threads.filter(|&v| v > 0),
        cpu_l2_kb: raw.cpu_l2_kb.filter(|&v| v > 0),
        cpu_l3_kb: raw.cpu_l3_kb.filter(|&v| v > 0),
        virtualization_enabled: raw.virtualization_enabled,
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
            if crate::win_telemetry::flush_dns_resolver_cache_native() {
                return Ok(ActionResponse {
                    ok: true,
                    message: tr(
                        "DNS Resolver Cache berhasil dibersihkan.",
                        "DNS Resolver Cache flushed successfully.",
                    )
                    .into(),
                    output: Some("dnsapi.dll::DnsFlushResolverCache OK".into()),
                });
            }
            let mut cmd = Command::new(sysbin::system32_exe("ipconfig.exe"));
            cmd.arg("/flushdns");
            #[cfg(windows)]
            cmd.creation_flags(CREATE_NO_WINDOW);
            let out = cmd.output().map_err(|e| crate::i18n::err("Gagal flush DNS", "Failed to flush DNS", e))?;
            let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
            let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
            let ok = out.status.success();
            let detail = if !stdout.is_empty() { stdout.clone() } else { stderr.clone() };
            let message = if ok {
                tr(
                    "DNS Resolver Cache berhasil dibersihkan.",
                    "DNS Resolver Cache flushed successfully.",
                )
                .into()
            } else if detail.to_ascii_lowercase().contains("elevation") {
                tr(
                    "Gagal membersihkan DNS: memerlukan hak Administrator.",
                    "Failed to flush DNS: Administrator privileges required.",
                )
                .into()
            } else if !detail.is_empty() {
                format!(
                    "{} ({})",
                    tr(
                        "Gagal membersihkan DNS Resolver Cache",
                        "Failed to flush DNS Resolver Cache",
                    ),
                    detail
                )
            } else {
                tr(
                    "Gagal membersihkan DNS Resolver Cache.",
                    "Failed to flush DNS Resolver Cache.",
                )
                .into()
            };
            Ok(ActionResponse {
                ok,
                message,
                output: Some(detail),
            })
        }
        "battery_report" => {
            let base = std::env::var("LOCALAPPDATA")
                .map(PathBuf::from)
                .unwrap_or_else(|_| std::env::temp_dir());
            let reports_dir = base.join("MyDevice").join("reports");
            let _ = fs::create_dir_all(&reports_dir);
            let stamp = Local::now().format("%Y%m%d-%H%M%S");
            let report_path = reports_dir
                .join(format!("battery-report-{}-{}.html", stamp, std::process::id()))
                .to_string_lossy()
                .to_string();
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
        "restart_explorer" => {
            let mut kill_cmd = Command::new(sysbin::system32_exe("taskkill.exe"));
            kill_cmd.args(["/F", "/IM", "explorer.exe"]);
            #[cfg(windows)]
            kill_cmd.creation_flags(CREATE_NO_WINDOW);
            let _ = kill_cmd.output();
            std::thread::sleep(std::time::Duration::from_millis(400));
            let _ = Command::new(sysbin::windows_exe("explorer.exe")).spawn();
            Ok(ActionResponse {
                ok: true,
                message: tr(
                    "Windows Explorer berhasil dimulai ulang.",
                    "Windows Explorer restarted successfully.",
                )
                .into(),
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

pub const ALL_PRIVACY_TWEAK_IDS: [&str; 14] = [
    // telemetry (6)
    "advertising_id",
    "tailored_experiences",
    "activity_history",
    "app_launch_tracking",
    "feedback_popups",
    "typing_personalization",
    // ads (5)
    "start_bing_search",
    "windows_tips",
    "lockscreen_ads",
    "silent_bloatware",
    "explorer_onedrive_ads",
    // security (3)
    "show_file_extensions",
    "clipboard_cloud_sync",
    "windows_recall_guard",
];

fn privacy_status_label(hardened: bool) -> String {
    if hardened {
        tr("Terlindungi", "Protected").into()
    } else {
        tr("Default Windows", "Windows Default").into()
    }
}

pub fn get_privacy_tweaks() -> Vec<PrivacyTweakItem> {
    let mut items = Vec::new();
    #[cfg(windows)]
    {
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);

        // --- Telemetry & Tracking (6) ---
        let adv_enabled: u32 = hkcu
            .open_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\AdvertisingInfo")
            .and_then(|k| k.get_value("Enabled"))
            .unwrap_or(1);
        let adv_h = adv_enabled == 0;
        items.push(PrivacyTweakItem {
            id: "advertising_id".into(),
            category: "telemetry".into(),
            title: tr("Matikan Windows Advertising ID", "Disable Windows Advertising ID").into(),
            description: tr(
                "Mencegah aplikasi melacak ID iklan lintas aplikasi di profil akun Windows Anda.",
                "Prevents apps from tracking your advertising ID across apps in your Windows profile.",
            )
            .into(),
            is_hardened: adv_h,
            status_label: privacy_status_label(adv_h),
        });

        let tailored: u32 = hkcu
            .open_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Privacy")
            .and_then(|k| k.get_value("TailoredExperiencesWithDiagnosticDataEnabled"))
            .unwrap_or(1);
        let tail_h = tailored == 0;
        items.push(PrivacyTweakItem {
            id: "tailored_experiences".into(),
            category: "telemetry".into(),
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
            is_hardened: tail_h,
            status_label: privacy_status_label(tail_h),
        });

        let cdp_key = hkcu.open_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\CDP").ok();
        let rome: u32 = cdp_key
            .as_ref()
            .and_then(|k| k.get_value("RomeSdkChannelUserAuthzPolicy").ok())
            .unwrap_or(1);
        let track_docs: u32 = hkcu
            .open_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced")
            .and_then(|k| k.get_value("Start_TrackDocs"))
            .unwrap_or(1);
        let act_h = rome == 0 && track_docs == 0;
        items.push(PrivacyTweakItem {
            id: "activity_history".into(),
            category: "telemetry".into(),
            title: tr(
                "Matikan Activity History & Timeline",
                "Disable Activity History & Timeline",
            )
            .into(),
            description: tr(
                "Mencegah Windows menyimpan dan menyinkronkan riwayat aktivitas/dokumen terakhir.",
                "Prevents Windows from storing and syncing recent activity/document history.",
            )
            .into(),
            is_hardened: act_h,
            status_label: privacy_status_label(act_h),
        });

        let track_progs: u32 = hkcu
            .open_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced")
            .and_then(|k| k.get_value("Start_TrackProgs"))
            .unwrap_or(1);
        let prog_h = track_progs == 0;
        items.push(PrivacyTweakItem {
            id: "app_launch_tracking".into(),
            category: "telemetry".into(),
            title: tr("Matikan App Launch Tracking", "Disable App Launch Tracking").into(),
            description: tr(
                "Menghentikan Windows melacak aplikasi yang paling sering Anda buka.",
                "Stops Windows from tracking which apps you launch most frequently.",
            )
            .into(),
            is_hardened: prog_h,
            status_label: privacy_status_label(prog_h),
        });

        let siuf: Option<u32> = hkcu
            .open_subkey("Software\\Microsoft\\Siuf\\Rules")
            .and_then(|k| k.get_value("NumberOfSIUFInPeriod"))
            .ok();
        let fb_h = siuf == Some(0);
        items.push(PrivacyTweakItem {
            id: "feedback_popups".into(),
            category: "telemetry".into(),
            title: tr("Matikan Feedback Popups", "Disable Feedback Popups").into(),
            description: tr(
                "Menghilangkan popup survei & permintaan umpan balik dari Microsoft.",
                "Removes periodic survey and feedback prompts from Microsoft.",
            )
            .into(),
            is_hardened: fb_h,
            status_label: privacy_status_label(fb_h),
        });

        let ip_key = hkcu.open_subkey("Software\\Microsoft\\InputPersonalization").ok();
        let r_text: u32 = ip_key
            .as_ref()
            .and_then(|k| k.get_value("RestrictImplicitTextCollection").ok())
            .unwrap_or(0);
        let r_ink: u32 = ip_key
            .as_ref()
            .and_then(|k| k.get_value("RestrictImplicitInkCollection").ok())
            .unwrap_or(0);
        let typ_h = r_text == 1 && r_ink == 1;
        items.push(PrivacyTweakItem {
            id: "typing_personalization".into(),
            category: "telemetry".into(),
            title: tr(
                "Matikan Typing & Ink Personalization",
                "Disable Typing & Ink Personalization",
            )
            .into(),
            description: tr(
                "Mencegah pengumpulan kamus ketikan dan tulisan tangan pribadi untuk telemetri.",
                "Prevents collection of personal typing and handwriting dictionaries for telemetry.",
            )
            .into(),
            is_hardened: typ_h,
            status_label: privacy_status_label(typ_h),
        });

        // --- Ads & UI Distractions (5) ---
        let bing_off: u32 = hkcu
            .open_subkey("Software\\Policies\\Microsoft\\Windows\\Explorer")
            .and_then(|k| k.get_value("DisableSearchBoxSuggestions"))
            .unwrap_or(0);
        let bing_h = bing_off == 1;
        items.push(PrivacyTweakItem {
            id: "start_bing_search".into(),
            category: "ads".into(),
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
            is_hardened: bing_h,
            status_label: privacy_status_label(bing_h),
        });

        let cdm_key = hkcu
            .open_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager")
            .ok();
        let tips_on: u32 = cdm_key
            .as_ref()
            .and_then(|k| k.get_value("SubscribedContent-338389Enabled").ok())
            .unwrap_or(1);
        let tips_h = tips_on == 0;
        items.push(PrivacyTweakItem {
            id: "windows_tips".into(),
            category: "ads".into(),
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
            is_hardened: tips_h,
            status_label: privacy_status_label(tips_h),
        });

        let lock_overlay: u32 = cdm_key
            .as_ref()
            .and_then(|k| k.get_value("RotatingLockScreenOverlayEnabled").ok())
            .unwrap_or(1);
        let lock_sub: u32 = cdm_key
            .as_ref()
            .and_then(|k| k.get_value("SubscribedContent-338387Enabled").ok())
            .unwrap_or(1);
        let lock_h = lock_overlay == 0 && lock_sub == 0;
        items.push(PrivacyTweakItem {
            id: "lockscreen_ads".into(),
            category: "ads".into(),
            title: tr(
                "Matikan Iklan Lock Screen Spotlight",
                "Disable Lock Screen Spotlight Ads",
            )
            .into(),
            description: tr(
                "Menghilangkan fun facts, tips, dan promosi game di layar kunci Windows.",
                "Removes fun facts, tips, and promotional suggestions from the Windows lock screen.",
            )
            .into(),
            is_hardened: lock_h,
            status_label: privacy_status_label(lock_h),
        });

        let silent_apps: u32 = cdm_key
            .as_ref()
            .and_then(|k| k.get_value("SilentInstalledAppsEnabled").ok())
            .unwrap_or(1);
        let oem_apps: u32 = cdm_key
            .as_ref()
            .and_then(|k| k.get_value("OemPreInstalledAppsEnabled").ok())
            .unwrap_or(1);
        let bloat_h = silent_apps == 0 && oem_apps == 0;
        items.push(PrivacyTweakItem {
            id: "silent_bloatware".into(),
            category: "ads".into(),
            title: tr(
                "Cegah Auto-Install Bloatware",
                "Block Silent Bloatware Auto-Install",
            )
            .into(),
            description: tr(
                "Memblokir instalasi diam-diam aplikasi promosi di latar belakang.",
                "Blocks silent background installation of promoted apps and bloatware.",
            )
            .into(),
            is_hardened: bloat_h,
            status_label: privacy_status_label(bloat_h),
        });

        let sync_notif: u32 = hkcu
            .open_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced")
            .and_then(|k| k.get_value("ShowSyncProviderNotifications"))
            .unwrap_or(1);
        let sync_h = sync_notif == 0;
        items.push(PrivacyTweakItem {
            id: "explorer_onedrive_ads".into(),
            category: "ads".into(),
            title: tr(
                "Matikan Iklan OneDrive di Explorer",
                "Disable OneDrive Ads in File Explorer",
            )
            .into(),
            description: tr(
                "Membersihkan banner promosi penyimpanan OneDrive di File Explorer.",
                "Removes promotional OneDrive storage notifications in File Explorer.",
            )
            .into(),
            is_hardened: sync_h,
            status_label: privacy_status_label(sync_h),
        });

        // --- Security & Extra Privacy (3) ---
        let hide_ext: u32 = hkcu
            .open_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced")
            .and_then(|k| k.get_value("HideFileExt"))
            .unwrap_or(1);
        let ext_h = hide_ext == 0;
        items.push(PrivacyTweakItem {
            id: "show_file_extensions".into(),
            category: "security".into(),
            title: tr(
                "Tampilkan Ekstensi File (.exe/.pdf)",
                "Show File Extensions (.exe/.pdf)",
            )
            .into(),
            description: tr(
                "Mencegah jebakan malware yang menyamar seperti invoice.pdf.exe.",
                "Helps prevent malware spoofing attacks like invoice.pdf.exe.",
            )
            .into(),
            is_hardened: ext_h,
            status_label: privacy_status_label(ext_h),
        });

        let clip_key = hkcu.open_subkey("Software\\Microsoft\\Clipboard").ok();
        let clip_cloud: u32 = clip_key
            .as_ref()
            .and_then(|k| k.get_value("EnableCloudClipboard").ok())
            .unwrap_or(1);
        let clip_auto: u32 = clip_key
            .as_ref()
            .and_then(|k| k.get_value("CloudClipboardAutomaticUpload").ok())
            .unwrap_or(1);
        let clip_h = clip_cloud == 0 && clip_auto == 0;
        items.push(PrivacyTweakItem {
            id: "clipboard_cloud_sync".into(),
            category: "security".into(),
            title: tr(
                "Matikan Clipboard Cloud Sync",
                "Disable Clipboard Cloud Sync",
            )
            .into(),
            description: tr(
                "Mencegah password atau teks sensitif hasil copy terkirim ke cloud Microsoft.",
                "Prevents copied passwords or sensitive text from syncing to the Microsoft cloud.",
            )
            .into(),
            is_hardened: clip_h,
            status_label: privacy_status_label(clip_h),
        });

        let recall_off: u32 = hkcu
            .open_subkey("Software\\Policies\\Microsoft\\Windows\\WindowsAI")
            .and_then(|k| k.get_value("DisableAIDataAnalysis"))
            .unwrap_or(0);
        let recall_h = recall_off == 1;
        items.push(PrivacyTweakItem {
            id: "windows_recall_guard".into(),
            category: "security".into(),
            title: tr(
                "Guard Windows Recall / AI Snapshot",
                "Guard Windows Recall / AI Snapshot",
            )
            .into(),
            description: tr(
                "Menonaktifkan perekaman snapshot layar AI (Windows 11 Copilot+ PC).",
                "Disables AI screen snapshot indexing (Windows 11 Copilot+ PCs).",
            )
            .into(),
            is_hardened: recall_h,
            status_label: privacy_status_label(recall_h),
        });
    }
    items
}

pub fn set_privacy_tweak(id: &str, harden: bool) -> Result<String, String> {
    #[cfg(windows)]
    {
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let reg_err = |e| crate::i18n::err("Gagal menulis Registry", "Failed to write Registry", e);
        match id {
            "advertising_id" => {
                let (k, _) = hkcu
                    .create_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\AdvertisingInfo")
                    .map_err(reg_err)?;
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
                    .map_err(reg_err)?;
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
            "activity_history" => {
                let v = if harden { 0u32 } else { 1u32 };
                let (cdp, _) = hkcu
                    .create_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\CDP")
                    .map_err(reg_err)?;
                cdp.set_value("RomeSdkChannelUserAuthzPolicy", &v).map_err(reg_err)?;
                let _ = cdp.set_value("CdpSessionUserAuthzPolicy", &v);
                let (adv, _) = hkcu
                    .create_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced")
                    .map_err(reg_err)?;
                adv.set_value("Start_TrackDocs", &v).map_err(reg_err)?;
                Ok(if harden {
                    tr("Activity History & Timeline dinonaktifkan.", "Activity History & Timeline disabled.").into()
                } else {
                    tr("Activity History & Timeline dikembalikan ke default.", "Activity History & Timeline restored to default.").into()
                })
            }
            "app_launch_tracking" => {
                let (adv, _) = hkcu
                    .create_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced")
                    .map_err(reg_err)?;
                adv.set_value("Start_TrackProgs", &(if harden { 0u32 } else { 1u32 }))
                    .map_err(reg_err)?;
                Ok(if harden {
                    tr("App Launch Tracking dinonaktifkan.", "App Launch Tracking disabled.").into()
                } else {
                    tr("App Launch Tracking dikembalikan ke default.", "App Launch Tracking restored to default.").into()
                })
            }
            "feedback_popups" => {
                if harden {
                    let (k, _) = hkcu
                        .create_subkey("Software\\Microsoft\\Siuf\\Rules")
                        .map_err(reg_err)?;
                    k.set_value("NumberOfSIUFInPeriod", &0u32).map_err(reg_err)?;
                    Ok(tr("Feedback Popups dinonaktifkan.", "Feedback Popups disabled.").into())
                } else {
                    if let Ok(k) = hkcu.open_subkey_with_flags(
                        "Software\\Microsoft\\Siuf\\Rules",
                        KEY_SET_VALUE,
                    ) {
                        let _ = k.delete_value("NumberOfSIUFInPeriod");
                    }
                    Ok(tr("Feedback Popups dikembalikan ke default.", "Feedback Popups restored to default.").into())
                }
            }
            "typing_personalization" => {
                let v = if harden { 1u32 } else { 0u32 };
                let (k, _) = hkcu
                    .create_subkey("Software\\Microsoft\\InputPersonalization")
                    .map_err(reg_err)?;
                k.set_value("RestrictImplicitTextCollection", &v).map_err(reg_err)?;
                k.set_value("RestrictImplicitInkCollection", &v).map_err(reg_err)?;
                Ok(if harden {
                    tr("Typing & Ink Personalization dibatasi.", "Typing & Ink Personalization restricted.").into()
                } else {
                    tr("Typing & Ink Personalization dikembalikan ke default.", "Typing & Ink Personalization restored to default.").into()
                })
            }
            "start_bing_search" => {
                if harden {
                    let (k, _) = hkcu
                        .create_subkey("Software\\Policies\\Microsoft\\Windows\\Explorer")
                        .map_err(reg_err)?;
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
                    .map_err(reg_err)?;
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
            "lockscreen_ads" => {
                let (k, _) = hkcu
                    .create_subkey(
                        "Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager",
                    )
                    .map_err(reg_err)?;
                let v = if harden { 0u32 } else { 1u32 };
                k.set_value("RotatingLockScreenOverlayEnabled", &v).map_err(reg_err)?;
                let _ = k.set_value("SubscribedContent-338387Enabled", &v);
                let _ = k.set_value("SubscribedContent-310093Enabled", &v);
                Ok(if harden {
                    tr("Iklan Lock Screen Spotlight dinonaktifkan.", "Lock Screen Spotlight ads disabled.").into()
                } else {
                    tr("Iklan Lock Screen Spotlight dikembalikan ke default.", "Lock Screen Spotlight ads restored to default.").into()
                })
            }
            "silent_bloatware" => {
                let (k, _) = hkcu
                    .create_subkey(
                        "Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager",
                    )
                    .map_err(reg_err)?;
                let v = if harden { 0u32 } else { 1u32 };
                k.set_value("SilentInstalledAppsEnabled", &v).map_err(reg_err)?;
                let _ = k.set_value("OemPreInstalledAppsEnabled", &v);
                Ok(if harden {
                    tr("Auto-install bloatware diblokir.", "Silent bloatware auto-install blocked.").into()
                } else {
                    tr("Auto-install bloatware dikembalikan ke default.", "Silent bloatware auto-install restored to default.").into()
                })
            }
            "explorer_onedrive_ads" => {
                let (adv, _) = hkcu
                    .create_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced")
                    .map_err(reg_err)?;
                adv.set_value("ShowSyncProviderNotifications", &(if harden { 0u32 } else { 1u32 }))
                    .map_err(reg_err)?;
                Ok(if harden {
                    tr("Iklan OneDrive di Explorer dinonaktifkan.", "OneDrive ads in Explorer disabled.").into()
                } else {
                    tr("Iklan OneDrive di Explorer dikembalikan ke default.", "OneDrive ads in Explorer restored to default.").into()
                })
            }
            "show_file_extensions" => {
                let (adv, _) = hkcu
                    .create_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced")
                    .map_err(reg_err)?;
                adv.set_value("HideFileExt", &(if harden { 0u32 } else { 1u32 }))
                    .map_err(reg_err)?;
                Ok(if harden {
                    tr("Ekstensi file (.exe/.pdf) sekarang selalu ditampilkan.", "File extensions (.exe/.pdf) are now always visible.").into()
                } else {
                    tr("Pengaturan ekstensi file dikembalikan ke default.", "File extension visibility restored to default.").into()
                })
            }
            "clipboard_cloud_sync" => {
                let (k, _) = hkcu
                    .create_subkey("Software\\Microsoft\\Clipboard")
                    .map_err(reg_err)?;
                let v = if harden { 0u32 } else { 1u32 };
                k.set_value("EnableCloudClipboard", &v).map_err(reg_err)?;
                let _ = k.set_value("CloudClipboardAutomaticUpload", &v);
                Ok(if harden {
                    tr("Clipboard Cloud Sync dinonaktifkan.", "Clipboard Cloud Sync disabled.").into()
                } else {
                    tr("Clipboard Cloud Sync dikembalikan ke default.", "Clipboard Cloud Sync restored to default.").into()
                })
            }
            "windows_recall_guard" => {
                if harden {
                    let (k, _) = hkcu
                        .create_subkey("Software\\Policies\\Microsoft\\Windows\\WindowsAI")
                        .map_err(reg_err)?;
                    k.set_value("DisableAIDataAnalysis", &1u32).map_err(reg_err)?;
                    Ok(tr("Guard Windows Recall / AI Snapshot diaktifkan.", "Windows Recall / AI Snapshot guard enabled.").into())
                } else {
                    if let Ok(k) = hkcu.open_subkey_with_flags(
                        "Software\\Policies\\Microsoft\\Windows\\WindowsAI",
                        KEY_SET_VALUE,
                    ) {
                        let _ = k.delete_value("DisableAIDataAnalysis");
                    }
                    Ok(tr("Guard Windows Recall / AI Snapshot dikembalikan ke default.", "Windows Recall / AI Snapshot guard restored to default.").into())
                }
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

pub fn apply_all_privacy_tweaks() -> Result<String, String> {
    let mut failures: Vec<String> = Vec::new();
    for id in ALL_PRIVACY_TWEAK_IDS {
        if let Err(e) = set_privacy_tweak(id, true) {
            failures.push(format!("{}: {}", id, e));
        }
    }
    if failures.is_empty() {
        Ok(tr(
            "Semua 14 pengaturan privasi aman berhasil diaktifkan.",
            "All 14 safe privacy settings enabled successfully.",
        )
        .into())
    } else {
        Err(if is_en() {
            format!("Some settings failed to apply: {}", failures.join("; "))
        } else {
            format!("Sebagian pengaturan gagal diterapkan: {}", failures.join("; "))
        })
    }
}

pub fn restore_privacy_defaults() -> Result<String, String> {
    let mut failures: Vec<String> = Vec::new();
    for id in ALL_PRIVACY_TWEAK_IDS {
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

pub(crate) fn extract_tag_from_release_url(url: &str) -> Option<String> {
    let trimmed = url.trim();
    let marker = "/releases/tag/";
    let idx = trimmed.find(marker)?;
    let after = &trimmed[idx + marker.len()..];
    let clean = after
        .split(['?', '#'])
        .next()
        .unwrap_or("")
        .trim_end_matches('/')
        .trim_start_matches(['v', 'V'])
        .trim();
    if clean.is_empty() {
        None
    } else {
        Some(clean.to_string())
    }
}

static COMMUNITY_STATS_CACHE: OnceLock<Mutex<Option<(std::time::Instant, GithubCommunityStats)>>> =
    OnceLock::new();
const COMMUNITY_STATS_TTL_SECS: u64 = 1800; // 30 min cache to avoid GitHub 60 req/hr IP limit

fn build_update_result(current: String, tag: String, url: String) -> UpdateCheckResult {
    let has_update = match (parse_semver_tuple(&tag), parse_semver_tuple(&current)) {
        (Some(latest_v), Some(curr_v)) => latest_v > curr_v,
        _ => !tag.is_empty() && tag != current,
    };
    let message = if has_update {
        if is_en() {
            format!("New version v{} is available on GitHub Releases!", tag)
        } else {
            format!("Versi baru v{} tersedia di GitHub Releases!", tag)
        }
    } else if is_en() {
        format!("MyDevice v{} is up to date.", current)
    } else {
        format!("MyDevice v{} sudah versi terbaru.", current)
    };
    UpdateCheckResult {
        current_version: current,
        latest_version: tag,
        has_update,
        release_url: url,
        message,
    }
}

async fn check_github_updates_via_redirect(current: &str, repo_url: &str) -> Option<UpdateCheckResult> {
    let client = reqwest::Client::builder()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .timeout(std::time::Duration::from_secs(8))
        .user_agent(format!("MyDevice/{}", current))
        .build()
        .ok()?;
    let resp = client
        .get("https://github.com/mosyahi/mydevice/releases/latest")
        .send()
        .await
        .ok()?;
    let status = resp.status().as_u16();
    if !(300..400).contains(&status) {
        return None;
    }
    let location = resp.headers().get(reqwest::header::LOCATION)?.to_str().ok()?;
    let tag = extract_tag_from_release_url(location)?;
    let url = sanitize_github_release_url(Some(location), repo_url);
    Some(build_update_result(current.to_string(), tag, url))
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

    match client
        .get(api_url)
        .header(reqwest::header::ACCEPT, "application/vnd.github+json")
        .send()
        .await
    {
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
                // Non-API fallback avoids GitHub's 60 req/hr unauthenticated IP rate limit (HTTP 403/429)
                if let Some(fallback_res) =
                    check_github_updates_via_redirect(&current, &repo_url).await
                {
                    return Ok(fallback_res);
                }
                return Err(if status == 403 || status == 429 {
                    tr(
                        "Batas cek API GitHub tercapai sementara (HTTP 403). Silakan buka halaman GitHub Releases secara langsung atau coba beberapa saat lagi.",
                        "GitHub API rate limit reached temporarily (HTTP 403). Please open GitHub Releases directly or try again later.",
                    )
                    .into()
                } else if is_en() {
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
            Ok(build_update_result(current, tag, url))
        }
        Err(e) => {
            if let Some(fallback_res) =
                check_github_updates_via_redirect(&current, &repo_url).await
            {
                return Ok(fallback_res);
            }
            Err(if is_en() {
                format!("Failed to check GitHub updates: {}", e)
            } else {
                crate::i18n::err("Gagal memeriksa pembaruan GitHub", "Failed to check GitHub updates", e)
            })
        }
    }
}

fn community_stats_cache_path() -> Option<PathBuf> {
    std::env::var("LOCALAPPDATA")
        .ok()
        .map(|base| PathBuf::from(base).join("MyDevice").join("community_stats_cache.json"))
}

fn load_community_stats_disk_cache() -> Option<GithubCommunityStats> {
    let path = community_stats_cache_path()?;
    let raw = fs::read_to_string(path).ok()?;
    serde_json::from_str::<GithubCommunityStats>(&raw).ok()
}

fn save_community_stats_disk_cache(stats: &GithubCommunityStats) {
    if let Some(path) = community_stats_cache_path() {
        if let Some(parent) = path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        if let Ok(json) = serde_json::to_string(stats) {
            let _ = fs::write(path, json);
        }
    }
}

fn parse_compact_count(raw: &str) -> u64 {
    let cleaned = raw.trim().replace(',', "").to_ascii_lowercase();
    if cleaned.is_empty() {
        return 0;
    }
    let (num_str, mult) = if let Some(s) = cleaned.strip_suffix('k') {
        (s.trim(), 1_000.0)
    } else if let Some(s) = cleaned.strip_suffix('m') {
        (s.trim(), 1_000_000.0)
    } else {
        (cleaned.as_str(), 1.0)
    };
    num_str
        .parse::<f64>()
        .ok()
        .filter(|v| v.is_finite() && *v >= 0.0)
        .map(|v| (v * mult).round() as u64)
        .unwrap_or(0)
}

async fn fetch_community_stats_via_shields(
    client: &reqwest::Client,
    disk_hint: Option<&GithubCommunityStats>,
) -> Option<GithubCommunityStats> {
    let dl_req = client
        .get("https://img.shields.io/github/downloads/mosyahi/mydevice/total.json")
        .send();
    let star_req = client
        .get("https://img.shields.io/github/stars/mosyahi/mydevice.json")
        .send();
    let (dl_res, star_res) = tokio::join!(dl_req, star_req);

    let mut total_downloads: u64 = 0;
    if let Ok(resp) = dl_res {
        if resp.status().is_success() {
            if let Ok(val) = resp.json::<serde_json::Value>().await {
                if let Some(s) = val["message"].as_str().or_else(|| val["value"].as_str()) {
                    total_downloads = parse_compact_count(s);
                }
            }
        }
    }

    let mut stars: u64 = 0;
    if let Ok(resp) = star_res {
        if resp.status().is_success() {
            if let Ok(val) = resp.json::<serde_json::Value>().await {
                if let Some(s) = val["message"].as_str().or_else(|| val["value"].as_str()) {
                    stars = parse_compact_count(s);
                }
            }
        }
    }

    if total_downloads == 0 && stars == 0 {
        return None;
    }

    let cached_dl = disk_hint.map(|d| d.total_downloads).unwrap_or(0);
    let cached_stars = disk_hint.map(|d| d.stars).unwrap_or(0);
    Some(GithubCommunityStats {
        total_downloads: if total_downloads > 0 {
            total_downloads.max(cached_dl)
        } else {
            cached_dl
        },
        latest_release_downloads: disk_hint.map(|d| d.latest_release_downloads).unwrap_or(0),
        latest_tag: disk_hint.map(|d| d.latest_tag.clone()).unwrap_or_default(),
        releases_count: disk_hint.map(|d| d.releases_count).unwrap_or(0),
        stars: if stars > 0 { stars } else { cached_stars },
    })
}

/// Fetches read-only public GitHub Releases download counts & repository stars (zero telemetry, 30-min cache + Shields.io CDN & disk fallback).
pub async fn get_github_community_stats() -> Result<GithubCommunityStats, String> {
    let cache = COMMUNITY_STATS_CACHE.get_or_init(|| Mutex::new(None));
    if let Ok(guard) = cache.lock() {
        if let Some((ts, ref cached)) = *guard {
            if ts.elapsed().as_secs() < COMMUNITY_STATS_TTL_SECS {
                return Ok(cached.clone());
            }
        }
    }

    let disk_cache = load_community_stats_disk_cache();
    let current = env!("CARGO_PKG_VERSION");
    let client = reqwest::Client::builder()
        .https_only(true)
        .timeout(std::time::Duration::from_secs(8))
        .user_agent(format!("MyDevice/{}", current))
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))?;

    let releases_req = client
        .get("https://api.github.com/repos/mosyahi/mydevice/releases?per_page=100")
        .header(reqwest::header::ACCEPT, "application/vnd.github+json")
        .send();
    let repo_req = client
        .get("https://api.github.com/repos/mosyahi/mydevice")
        .header(reqwest::header::ACCEPT, "application/vnd.github+json")
        .send();

    let (rel_res, repo_res) = tokio::join!(releases_req, repo_req);

    let mut total_downloads: u64 = 0;
    let mut latest_release_downloads: u64 = 0;
    let mut latest_tag = String::new();
    let mut releases_count: usize = 0;
    let mut api_ok = false;

    if let Ok(rel_resp) = rel_res {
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
                api_ok = total_downloads > 0;
            }
        }
    }

    let mut stars: u64 = 0;
    if let Ok(repo_resp) = repo_res {
        if repo_resp.status().is_success() {
            if let Ok(json) = repo_resp.json::<serde_json::Value>().await {
                stars = json["stargazers_count"].as_u64().unwrap_or(0);
            }
        }
    }

    if api_ok {
        let stats = GithubCommunityStats {
            total_downloads,
            latest_release_downloads,
            latest_tag,
            releases_count,
            stars: if stars > 0 {
                stars
            } else {
                disk_cache.as_ref().map(|d| d.stars).unwrap_or(0)
            },
        };
        save_community_stats_disk_cache(&stats);
        if let Ok(mut guard) = cache.lock() {
            *guard = Some((std::time::Instant::now(), stats.clone()));
        }
        return Ok(stats);
    }

    // Rate-limited or API unavailable: fall back to CDN-backed Shields.io JSON badges
    if let Some(fallback) = fetch_community_stats_via_shields(&client, disk_cache.as_ref()).await {
        save_community_stats_disk_cache(&fallback);
        if let Ok(mut guard) = cache.lock() {
            *guard = Some((std::time::Instant::now(), fallback.clone()));
        }
        return Ok(fallback);
    }

    // Offline fallback: return last saved disk cache if available
    if let Some(saved) = disk_cache {
        if saved.total_downloads > 0 || saved.stars > 0 {
            return Ok(saved);
        }
    }

    Err("GitHub community stats temporarily unavailable".into())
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
    fn computes_nvme_health_score_and_attrs_accurately() {
        let (hp, attrs) = compute_disk_health_score_and_attrs(
            "NVMe Native",
            true,
            Some(39),
            Some(3),
            Some(1842),
            Some(612),
            Some(100),
            Some(10),
            Some(0),
            Some(18),
            Some(0),
            None,
            None,
            None,
        );
        assert_eq!(hp, Some(97));
        assert!(attrs.iter().any(|a| a.id == "0x00" && a.status == "ok"));
        assert!(attrs.iter().any(|a| a.id == "0x05" && a.value == "3%"));

        let (hp_warn, _) = compute_disk_health_score_and_attrs(
            "NVMe Native",
            true,
            Some(55),
            Some(5),
            Some(2000),
            Some(800),
            Some(8),
            Some(10),
            Some(1),
            Some(20),
            Some(3),
            None,
            None,
            None,
        );
        assert_eq!(hp_warn, Some(30));
    }

    #[test]
    fn computes_ata_hdd_health_score_with_bad_sectors() {
        let (hp, attrs) = compute_disk_health_score_and_attrs(
            "ATA S.M.A.R.T.",
            false,
            Some(36),
            None,
            Some(8420),
            Some(1234),
            None,
            None,
            None,
            None,
            None,
            Some(2), // -12
            Some(1), // -10
            Some(0), // 0
        );
        assert_eq!(hp, Some(78));
        assert!(attrs.iter().any(|a| a.id == "0x05" && a.status == "warn"));
        assert!(attrs.iter().any(|a| a.id == "0xC5" && a.status == "warn"));
        assert!(attrs.iter().any(|a| a.id == "0xC6" && a.status == "ok"));
    }

    #[test]
    fn wmi_fallback_never_fakes_100_percent_when_wear_unknown() {
        let (hp, attrs) = compute_disk_health_score_and_attrs(
            "Windows WMI",
            false,
            Some(35),
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            None,
        );
        assert_eq!(hp, None);
        assert!(attrs.is_empty());
    }

    #[test]
    fn estimates_battery_runtime_safely() {
        assert_eq!(
            estimate_battery_minutes(true, false, Some(30_000), Some(50_000), Some(15_000), None),
            Some(120)
        );
        assert_eq!(
            estimate_battery_minutes(false, true, Some(30_000), Some(50_000), None, Some(20_000)),
            Some(60)
        );
        assert_eq!(
            estimate_battery_minutes(true, false, Some(30_000), Some(50_000), Some(0), None),
            None
        );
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

    #[test]
    fn extracts_tag_from_github_redirect_location() {
        assert_eq!(
            extract_tag_from_release_url(
                "https://github.com/mosyahi/mydevice/releases/tag/v3.1.0"
            )
            .as_deref(),
            Some("3.1.0")
        );
        assert_eq!(
            extract_tag_from_release_url(
                "https://github.com/mosyahi/mydevice/releases/tag/V3.2.1/?ref=main"
            )
            .as_deref(),
            Some("3.2.1")
        );
        assert_eq!(
            extract_tag_from_release_url("https://github.com/mosyahi/mydevice/releases"),
            None
        );
    }

    #[test]
    fn parses_compact_community_counts() {
        assert_eq!(parse_compact_count("95"), 95);
        assert_eq!(parse_compact_count("2.2k"), 2200);
        assert_eq!(parse_compact_count("2.5K"), 2500);
        assert_eq!(parse_compact_count("1.5M"), 1_500_000);
        assert_eq!(parse_compact_count("1,234"), 1234);
        assert_eq!(parse_compact_count("invalid"), 0);
    }

    #[test]
    fn privacy_tweak_registry_has_14_unique_entries() {
        assert_eq!(ALL_PRIVACY_TWEAK_IDS.len(), 14);
        let uniq: std::collections::HashSet<&str> =
            ALL_PRIVACY_TWEAK_IDS.iter().copied().collect();
        assert_eq!(uniq.len(), 14);
    }

    #[test]
    fn parses_fsutil_trim_status_output() {
        assert_eq!(
            parse_fsutil_trim_enabled("NTFS DisableDeleteNotify = 0  (Allows TRIM operations)"),
            Some(true)
        );
        assert_eq!(
            parse_fsutil_trim_enabled("NTFS DisableDeleteNotify = 1  (Disabled)"),
            Some(false)
        );
        assert_eq!(parse_fsutil_trim_enabled("unexpected output"), None);
    }

    #[test]
    fn maps_windows_device_error_codes_safely() {
        assert!(describe_device_error_code(43).contains("driver") || describe_device_error_code(43).contains("masalah"));
        assert!(describe_device_error_code(10).contains("10"));
        assert!(!describe_device_error_code(999).is_empty());
    }
}
