//! Linux implementation of the system tools backend.
//! The Windows implementation lives in `tools.rs`.

use crate::i18n::{is_en, tr};
use crate::models::{
    ActionResponse, BatteryHealthReport, DiskHealthInfo, GithubCommunityStats, HardwareSpec,
    PowerPlanInfo, PrivacyTweakItem, SecurityAuditReport, SystemSnapshot, UpdateCheckResult,
    WakeLockEntry, WakeLockReport,
};
use crate::monitor::{capture_snapshot, check_is_admin, MonitorState};
use crate::security::run_security_audit;
use chrono::Local;
use std::collections::HashSet;
use std::fs;
use std::io::Read;
use std::net::Ipv4Addr;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::{Output, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

const GUID_HIGH_PERF: &str = "8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c";
const GUID_BALANCED: &str = "381b4222-f694-41f0-9685-ff5bb260df2e";
const GUID_POWER_SAVER: &str = "a1841308-3541-4fab-bc81-f71556f20b4a";

// ---------------------------------------------------------------------------
// Shared helpers (process execution, sysfs, paths, HTML escaping)
// ---------------------------------------------------------------------------

fn is_executable_file(path: &Path) -> bool {
    fs::metadata(path)
        .map(|m| m.is_file() && (m.permissions().mode() & 0o111) != 0)
        .unwrap_or(false)
}

/// Resolves a binary from PATH and standard sbin/bin directories (e.g. `smartctl`, `cpupower`).
fn find_binary(name: &str) -> Option<PathBuf> {
    if let Ok(path_env) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path_env) {
            let candidate = dir.join(name);
            if is_executable_file(&candidate) {
                return Some(candidate);
            }
        }
    }
    for fallback_dir in ["/usr/bin", "/bin", "/usr/sbin", "/sbin", "/usr/local/bin"] {
        let candidate = Path::new(fallback_dir).join(name);
        if is_executable_file(&candidate) {
            return Some(candidate);
        }
    }
    None
}

/// Runs a non-interactive command with an argv array and a bounded timeout.
/// Drains stdout/stderr on helper threads so large output never deadlocks the pipe.
fn run_command_with_timeout(
    program: &Path,
    args: &[&str],
    timeout: Duration,
) -> Result<Output, String> {
    let mut child = crate::system_command(program)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Gagal menjalankan {}: {e}", program.display()))?;

    let stdout_pipe = child.stdout.take();
    let stderr_pipe = child.stderr.take();

    let stdout_handle = std::thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(mut p) = stdout_pipe {
            let _ = p.read_to_end(&mut buf);
        }
        buf
    });
    let stderr_handle = std::thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(mut p) = stderr_pipe {
            let _ = p.read_to_end(&mut buf);
        }
        buf
    });

    let deadline = Instant::now() + timeout;
    let status = loop {
        match child.try_wait() {
            Ok(Some(st)) => break st,
            Ok(None) => {
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    let _ = stdout_handle.join();
                    let _ = stderr_handle.join();
                    return Err(format!("Timeout menjalankan {}", program.display()));
                }
                std::thread::sleep(Duration::from_millis(15));
            }
            Err(e) => {
                let _ = child.kill();
                let _ = child.wait();
                let _ = stdout_handle.join();
                let _ = stderr_handle.join();
                return Err(format!("Gagal menunggu {}: {e}", program.display()));
            }
        }
    };

    let stdout = stdout_handle.join().unwrap_or_default();
    let stderr = stderr_handle.join().unwrap_or_default();

    Ok(Output {
        status,
        stdout,
        stderr,
    })
}

fn spawn_detached(program: &Path, args: &[&str]) -> Result<(), String> {
    crate::system_command(program)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Gagal menjalankan {}: {e}", program.display()))?;
    Ok(())
}

fn read_trimmed(path: &Path) -> Option<String> {
    let raw = fs::read_to_string(path).ok()?;
    let cleaned = raw.trim_matches(|c: char| c.is_whitespace() || c == '\0');
    if cleaned.is_empty() {
        None
    } else {
        Some(cleaned.to_string())
    }
}

fn read_u64(path: &Path) -> Option<u64> {
    read_trimmed(path)?.parse::<u64>().ok()
}

fn read_i64(path: &Path) -> Option<i64> {
    read_trimmed(path)?.parse::<i64>().ok()
}

fn home_dir() -> Option<PathBuf> {
    std::env::var("HOME")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
}

fn html_escape(input: &str) -> String {
    input
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

fn resolve_desktop_dir() -> PathBuf {
    if let Some(bin) = find_binary("xdg-user-dir") {
        if let Ok(out) = run_command_with_timeout(&bin, &["DESKTOP"], Duration::from_secs(2)) {
            if out.status.success() {
                let raw = String::from_utf8_lossy(&out.stdout).trim().to_string();
                if !raw.is_empty() && raw.starts_with('/') {
                    return PathBuf::from(raw);
                }
            }
        }
    }
    if let Some(home) = home_dir() {
        let desktop = home.join("Desktop");
        if desktop.is_dir() || fs::create_dir_all(&desktop).is_ok() {
            return desktop;
        }
        return home;
    }
    std::env::temp_dir()
}

// ---------------------------------------------------------------------------
// 1. Hardware Specifications
// ---------------------------------------------------------------------------

fn strip_trailing_pci_id(s: &str) -> String {
    let trimmed = s.trim();
    if let Some(open) = trimmed.rfind('[') {
        if trimmed.ends_with(']') {
            let inside = &trimmed[open + 1..trimmed.len() - 1];
            if inside.len() == 4 && inside.bytes().all(|b| b.is_ascii_hexdigit()) {
                return trimmed[..open].trim().to_string();
            }
        }
    }
    trimmed.to_string()
}

fn normalize_gpu_vendor(vendor: &str) -> String {
    let clean = strip_trailing_pci_id(vendor);
    let lower = clean.to_ascii_lowercase();
    if lower.starts_with("advanced micro devices") || lower.contains("[amd/ati]") {
        "AMD".to_string()
    } else if lower.starts_with("nvidia") {
        "NVIDIA".to_string()
    } else if lower.starts_with("intel") {
        "Intel".to_string()
    } else {
        clean
    }
}

fn parse_lspci_mm_quoted_fields(line: &str) -> Vec<String> {
    let mut fields = Vec::new();
    let mut chars = line.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '"' {
            let mut buf = String::new();
            while let Some(ch) = chars.next() {
                if ch == '\\' {
                    if let Some(next_ch) = chars.next() {
                        buf.push(next_ch);
                    }
                } else if ch == '"' {
                    break;
                } else {
                    buf.push(ch);
                }
            }
            fields.push(buf);
        }
    }
    fields
}

fn parse_lspci_gpus(text: &str) -> Vec<String> {
    let mut gpus = Vec::new();
    let mut seen = HashSet::new();
    for line in text.lines() {
        let fields = parse_lspci_mm_quoted_fields(line);
        if fields.len() < 3 {
            continue;
        }
        let class_lower = fields[0].to_ascii_lowercase();
        let is_gpu = class_lower.contains("vga")
            || class_lower.contains("3d controller")
            || class_lower.contains("display controller");
        if !is_gpu {
            continue;
        }
        let vendor = normalize_gpu_vendor(&fields[1]);
        let device = strip_trailing_pci_id(&fields[2]);
        let formatted = if vendor.is_empty() {
            device
        } else if device.is_empty() {
            vendor
        } else if device
            .to_ascii_lowercase()
            .starts_with(&vendor.to_ascii_lowercase())
        {
            device
        } else {
            format!("{} {}", vendor, device)
        };
        let formatted = formatted.trim().to_string();
        if !formatted.is_empty() && seen.insert(formatted.clone()) {
            gpus.push(formatted);
        }
    }
    gpus
}

fn read_drm_gpus_fallback() -> Vec<String> {
    let mut gpus = Vec::new();
    let mut seen = HashSet::new();
    let Ok(rd) = fs::read_dir("/sys/class/drm") else {
        return gpus;
    };
    let mut cards: Vec<PathBuf> = rd
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            let name = p
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_default();
            name.starts_with("card")
                && !name.contains('-')
                && name[4..].bytes().all(|b| b.is_ascii_digit())
        })
        .collect();
    cards.sort();

    for card in cards {
        let Ok(uevent) = fs::read_to_string(card.join("device/uevent")) else {
            continue;
        };
        let mut driver = String::new();
        let mut pci_id = String::new();
        for line in uevent.lines() {
            if let Some(v) = line.strip_prefix("DRIVER=") {
                driver = v.trim().to_string();
            } else if let Some(v) = line.strip_prefix("PCI_ID=") {
                pci_id = v.trim().to_string();
            }
        }
        let vendor_name = pci_id
            .split(':')
            .next()
            .map(|vid| match vid.to_ascii_uppercase().as_str() {
                "10DE" => "NVIDIA",
                "1002" => "AMD",
                "8086" => "Intel",
                _ => "",
            })
            .unwrap_or("");
        let label = match (vendor_name.is_empty(), pci_id.is_empty(), driver.is_empty()) {
            (false, false, false) => format!("{} GPU ({}, {})", vendor_name, pci_id, driver),
            (false, false, true) => format!("{} GPU ({})", vendor_name, pci_id),
            (true, false, false) => format!("GPU ({}, {})", pci_id, driver),
            (true, true, false) => format!("GPU ({})", driver),
            _ => continue,
        };
        if seen.insert(label.clone()) {
            gpus.push(label);
        }
    }
    gpus
}

fn parse_os_release_pretty_name(text: &str) -> Option<String> {
    let mut pretty = None;
    let mut name = None;
    let mut version = None;

    for raw_line in text.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let Some((k, v)) = line.split_once('=') else {
            continue;
        };
        let unquoted = v
            .trim()
            .trim_matches('"')
            .trim_matches('\'')
            .replace("\\\"", "\"")
            .replace("\\\\", "\\");
        if unquoted.is_empty() {
            continue;
        }
        match k.trim() {
            "PRETTY_NAME" => pretty = Some(unquoted),
            "NAME" => name = Some(unquoted),
            "VERSION" => version = Some(unquoted),
            _ => {}
        }
    }

    pretty.or_else(|| match (name, version) {
        (Some(n), Some(v)) => Some(format!("{} {}", n, v)),
        (Some(n), None) => Some(n),
        _ => None,
    })
}

fn is_virtual_interface(iface: &str) -> bool {
    let lower = iface.to_ascii_lowercase();
    lower.starts_with("docker")
        || lower.starts_with("podman")
        || lower.starts_with("veth")
        || lower.starts_with("br-")
        || lower.starts_with("virbr")
        || lower.starts_with("cni")
        || lower.starts_with("flannel")
        || lower.starts_with("cali")
        || lower.starts_with("lxc")
}

fn parse_ip_addr_show(text: &str) -> Vec<String> {
    let mut primary = Vec::new();
    let mut virtual_ips = Vec::new();
    let mut seen_primary = HashSet::new();
    let mut seen_virtual = HashSet::new();

    for line in text.lines() {
        let tokens: Vec<&str> = line.split_whitespace().collect();
        if tokens.len() < 4 {
            continue;
        }
        let iface = tokens[1].trim_end_matches(':');
        if iface == "lo" {
            continue;
        }
        let Some(inet_pos) = tokens.iter().position(|&t| t == "inet") else {
            continue;
        };
        let Some(cidr) = tokens.get(inet_pos + 1) else {
            continue;
        };
        let ip_str = cidr.split('/').next().unwrap_or("").trim();
        let Ok(addr) = ip_str.parse::<Ipv4Addr>() else {
            continue;
        };
        if addr.is_loopback() || addr.is_link_local() {
            continue;
        }
        let ip = addr.to_string();
        if is_virtual_interface(iface) {
            if seen_virtual.insert(ip.clone()) {
                virtual_ips.push(ip);
            }
        } else if seen_primary.insert(ip.clone()) {
            primary.push(ip);
        }
    }

    if !primary.is_empty() {
        primary
    } else {
        virtual_ips
    }
}

fn collect_ipv4_addresses() -> Vec<String> {
    if let Some(ip_bin) = find_binary("ip") {
        if let Ok(out) = run_command_with_timeout(
            &ip_bin,
            &["-4", "-o", "addr", "show"],
            Duration::from_secs(3),
        ) {
            if out.status.success() {
                let parsed = parse_ip_addr_show(&String::from_utf8_lossy(&out.stdout));
                if !parsed.is_empty() {
                    return parsed;
                }
            }
        }
    }

    if let Some(hostname_bin) = find_binary("hostname") {
        if let Ok(out) =
            run_command_with_timeout(&hostname_bin, &["-I"], Duration::from_secs(2))
        {
            if out.status.success() {
                let mut ips = Vec::new();
                let mut seen = HashSet::new();
                for token in String::from_utf8_lossy(&out.stdout).split_whitespace() {
                    if let Ok(addr) = token.parse::<Ipv4Addr>() {
                        if !addr.is_loopback() && !addr.is_link_local() {
                            let s = addr.to_string();
                            if seen.insert(s.clone()) {
                                ips.push(s);
                            }
                        }
                    }
                }
                return ips;
            }
        }
    }

    Vec::new()
}

pub fn get_hardware_spec() -> Result<HardwareSpec, String> {
    let sys = sysinfo::System::new_with_specifics(
        sysinfo::RefreshKind::nothing()
            .with_cpu(sysinfo::CpuRefreshKind::nothing())
            .with_memory(sysinfo::MemoryRefreshKind::nothing().with_ram()),
    );

    let computer_name = sysinfo::System::host_name()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| read_trimmed(Path::new("/etc/hostname")))
        .unwrap_or_else(|| "Unknown".to_string());

    let dmi = Path::new("/sys/class/dmi/id");
    let manufacturer = read_trimmed(&dmi.join("sys_vendor")).unwrap_or_else(|| "Unknown".into());
    let model = read_trimmed(&dmi.join("product_name")).unwrap_or_else(|| "Unknown".into());

    let cpu_brand = sys
        .cpus()
        .first()
        .map(|c| c.brand().split_whitespace().collect::<Vec<_>>().join(" "))
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "Unknown CPU".to_string());
    let physical_cores = sys.physical_core_count().unwrap_or(0);
    let logical_threads = sys.cpus().len();
    let cpu = if physical_cores > 0 && logical_threads > 0 {
        format!("{} ({}C/{}T)", cpu_brand, physical_cores, logical_threads)
    } else if logical_threads > 0 {
        format!("{} ({}T)", cpu_brand, logical_threads)
    } else {
        cpu_brand
    };

    let mut gpu = find_binary("lspci")
        .and_then(|bin| {
            run_command_with_timeout(&bin, &["-mm", "-nn"], Duration::from_secs(3)).ok()
        })
        .filter(|out| out.status.success())
        .map(|out| parse_lspci_gpus(&String::from_utf8_lossy(&out.stdout)))
        .unwrap_or_default();
    if gpu.is_empty() {
        gpu = read_drm_gpus_fallback();
    }

    let board_vendor = read_trimmed(&dmi.join("board_vendor")).unwrap_or_default();
    let board_name = read_trimmed(&dmi.join("board_name")).unwrap_or_default();
    let motherboard = match (board_vendor.is_empty(), board_name.is_empty()) {
        (false, false) => format!("{} {}", board_vendor, board_name),
        (false, true) => board_vendor,
        (true, false) => board_name,
        (true, true) => "Unknown".to_string(),
    };

    let bios_vendor = read_trimmed(&dmi.join("bios_vendor")).unwrap_or_default();
    let bios_version = read_trimmed(&dmi.join("bios_version")).unwrap_or_default();
    let bios_date = read_trimmed(&dmi.join("bios_date")).unwrap_or_default();
    let mut bios_parts = Vec::new();
    if !bios_vendor.is_empty() {
        bios_parts.push(bios_vendor);
    }
    if !bios_version.is_empty() {
        bios_parts.push(bios_version);
    }
    let bios = if bios_parts.is_empty() && bios_date.is_empty() {
        "Unknown".to_string()
    } else if !bios_date.is_empty() && !bios_parts.is_empty() {
        format!("{} ({})", bios_parts.join(" "), bios_date)
    } else if !bios_parts.is_empty() {
        bios_parts.join(" ")
    } else {
        bios_date
    };

    let total_gib = sys.total_memory() as f64 / 1_073_741_824.0;
    let ram_summary = format!("{:.1} GB", total_gib);

    let os_name = fs::read_to_string("/etc/os-release")
        .or_else(|_| fs::read_to_string("/usr/lib/os-release"))
        .ok()
        .and_then(|txt| parse_os_release_pretty_name(&txt))
        .or_else(|| {
            sysinfo::System::long_os_version()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
        })
        .unwrap_or_else(|| "Linux".to_string());

    let kernel = sysinfo::System::kernel_version()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| read_trimmed(Path::new("/proc/sys/kernel/osrelease")))
        .unwrap_or_else(|| "unknown".to_string());
    let os_build = format!("{} ({})", kernel, std::env::consts::ARCH);

    let ipv4_addresses = collect_ipv4_addresses();

    Ok(HardwareSpec {
        computer_name,
        manufacturer,
        model,
        cpu,
        gpu,
        motherboard,
        bios,
        ram_summary,
        os_name,
        os_build,
        ipv4_addresses,
    })
}

// ---------------------------------------------------------------------------
// 2. Disk Health (sysfs + optional non-privileged smartctl JSON)
// ---------------------------------------------------------------------------

fn is_physical_block_device(name: &str) -> bool {
    if name.starts_with("loop")
        || name.starts_with("ram")
        || name.starts_with("zram")
        || name.starts_with("dm-")
        || name.starts_with("md")
        || name.starts_with("sr")
    {
        return false;
    }
    if name.starts_with("mmcblk") {
        // Exclude eMMC hardware sub-partitions (mmcblk0boot0, mmcblk0rpmb)
        return !name.contains("boot") && !name.contains("rpmb");
    }
    name.starts_with("sd")
        || name.starts_with("nvme")
        || name.starts_with("hd")
        || name.starts_with("vd")
}

fn nvme_controller_name(dev: &str) -> Option<String> {
    if !dev.starts_with("nvme") {
        return None;
    }
    // Map `nvme0n1` -> `nvme0`, `nvme12n2` -> `nvme12`
    let after_prefix = &dev[4..];
    let n_pos = after_prefix.find('n')?;
    let ctrl_num = &after_prefix[..n_pos];
    if !ctrl_num.is_empty() && ctrl_num.bytes().all(|b| b.is_ascii_digit()) {
        Some(format!("nvme{}", ctrl_num))
    } else {
        None
    }
}

fn detect_disk_bus_and_media(dev: &str, block_dir: &Path) -> (String, String) {
    if dev.starts_with("nvme") {
        return ("NVMe".to_string(), "NVMe".to_string());
    }
    if dev.starts_with("mmcblk") {
        return ("SSD".to_string(), "MMC".to_string());
    }

    let rotational = read_trimmed(&block_dir.join("queue/rotational"));
    let media_type = match rotational.as_deref() {
        Some("0") => "SSD".to_string(),
        Some("1") => "HDD".to_string(),
        _ => "Unknown".to_string(),
    };

    if dev.starts_with("vd") {
        return (media_type, "VirtIO".to_string());
    }

    let dev_link = block_dir.join("device");
    let canonical = fs::canonicalize(&dev_link)
        .unwrap_or_else(|_| dev_link.clone())
        .to_string_lossy()
        .to_ascii_lowercase();
    let uevent = fs::read_to_string(dev_link.join("uevent"))
        .unwrap_or_default()
        .to_ascii_lowercase();

    let bus_type = if canonical.contains("/usb") || uevent.contains("id_bus=usb") {
        "USB"
    } else if canonical.contains("/ata")
        || canonical.contains("/sata")
        || uevent.contains("id_bus=ata")
        || dev.starts_with("hd")
    {
        "SATA"
    } else if canonical.contains("/nvme") {
        "NVMe"
    } else if canonical.contains("/mmc") {
        "MMC"
    } else if canonical.contains("/virtio") {
        "VirtIO"
    } else if uevent.contains("devtype=scsi_device") || canonical.contains("/target") {
        "SCSI"
    } else {
        "SATA"
    };

    (media_type, bus_type.to_string())
}

fn read_hwmon_temp_in_dir(dir: &Path) -> Option<i32> {
    if let Some(raw) = read_i64(&dir.join("temp1_input")) {
        if (1_000..=150_000).contains(&raw) {
            return Some((raw as f64 / 1000.0).round() as i32);
        }
    }
    let rd = fs::read_dir(dir).ok()?;
    let mut subdirs: Vec<PathBuf> = rd
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            p.file_name()
                .map(|n| n.to_string_lossy().starts_with("hwmon"))
                .unwrap_or(false)
        })
        .collect();
    subdirs.sort();
    for sub in subdirs {
        if let Some(raw) = read_i64(&sub.join("temp1_input")) {
            if (1_000..=150_000).contains(&raw) {
                return Some((raw as f64 / 1000.0).round() as i32);
            }
        }
    }
    None
}

fn read_disk_hwmon_temp(dev: &str, block_dir: &Path) -> Option<i32> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Some(ctrl) = nvme_controller_name(dev) {
        let nvme_dir = Path::new("/sys/class/nvme").join(&ctrl);
        candidates.push(nvme_dir.clone());
        candidates.push(nvme_dir.join("hwmon"));
        candidates.push(nvme_dir.join("device/hwmon"));
    }
    let dev_dir = block_dir.join("device");
    candidates.push(dev_dir.clone());
    candidates.push(dev_dir.join("hwmon"));

    for dir in candidates {
        if let Some(temp) = read_hwmon_temp_in_dir(&dir) {
            return Some(temp);
        }
    }
    None
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct SmartctlParsed {
    health_status: String,
    temperature_c: Option<i32>,
    wear_percent: Option<u32>,
    power_on_hours: Option<u64>,
    read_errors: Option<u64>,
    write_errors: Option<u64>,
}

fn parse_smartctl_json(json_str: &str, is_admin: bool) -> Option<SmartctlParsed> {
    let val: serde_json::Value = serde_json::from_str(json_str).ok()?;

    let nvme_log = val.get("nvme_smart_health_information_log");
    let ata_table = val
        .get("ata_smart_attributes")
        .and_then(|a| a.get("table"))
        .and_then(|t| t.as_array());

    // Temperature (°C)
    let mut temperature_c = val
        .get("temperature")
        .and_then(|t| t.get("current"))
        .and_then(|v| v.as_i64())
        .or_else(|| {
            nvme_log
                .and_then(|n| n.get("temperature"))
                .and_then(|v| v.as_i64())
        })
        .filter(|&t| (-20..=150).contains(&t))
        .map(|t| t as i32);

    // Wear percentage (0..=100% used)
    let mut wear_percent = nvme_log
        .and_then(|n| n.get("percentage_used"))
        .and_then(|v| v.as_u64())
        .map(|w| w.min(100) as u32);

    // Power-on hours
    let mut power_on_hours = val
        .get("power_on_time")
        .and_then(|p| p.get("hours"))
        .and_then(|v| v.as_u64())
        .or_else(|| {
            nvme_log
                .and_then(|n| n.get("power_on_hours"))
                .and_then(|v| v.as_u64())
        });

    // Read errors (NVMe media_errors or ATA Reallocated_Sector_Ct surrogate)
    let mut read_errors = nvme_log
        .and_then(|n| n.get("media_errors"))
        .and_then(|v| v.as_u64());

    if let Some(attrs) = ata_table {
        for attr in attrs {
            let name = attr.get("name").and_then(|n| n.as_str()).unwrap_or("");
            let id = attr.get("id").and_then(|n| n.as_u64()).unwrap_or(0);
            let raw_val = attr
                .get("raw")
                .and_then(|r| r.get("value"))
                .and_then(|v| v.as_u64());
            let raw_str = attr
                .get("raw")
                .and_then(|r| r.get("string"))
                .and_then(|s| s.as_str());

            if power_on_hours.is_none() && (name == "Power_On_Hours" || id == 9) {
                power_on_hours = raw_str
                    .and_then(|s| s.split_whitespace().next())
                    .and_then(|tok| tok.split(['h', '+', ':']).next())
                    .and_then(|tok| tok.parse::<u64>().ok())
                    .or_else(|| raw_val.map(|v| v & 0xFFFF_FFFF));
            }

            if temperature_c.is_none()
                && (name == "Temperature_Celsius"
                    || name == "Airflow_Temperature_Cel"
                    || id == 194
                    || id == 190)
            {
                let temp_candidate = raw_str
                    .and_then(|s| s.split_whitespace().next())
                    .and_then(|tok| tok.parse::<i64>().ok())
                    .or_else(|| raw_val.map(|v| (v & 0xFF) as i64));
                if let Some(t) = temp_candidate.filter(|&t| (-20..=150).contains(&t)) {
                    temperature_c = Some(t as i32);
                }
            }

            if read_errors.is_none() && (name == "Reallocated_Sector_Ct" || id == 5) {
                read_errors = raw_val;
            }

            if wear_percent.is_none() {
                if name == "Percent_Lifetime_Used" || name == "Percentage_Used" {
                    if let Some(v) = raw_val {
                        wear_percent = Some(v.min(100) as u32);
                    }
                } else if name == "Media_Wearout_Indicator"
                    || name == "SSD_Life_Left"
                    || name == "Percent_Lifetime_Remain"
                {
                    if let Some(norm) = attr.get("value").and_then(|v| v.as_u64()) {
                        if norm <= 100 {
                            wear_percent = Some((100 - norm) as u32);
                        }
                    }
                }
            }
        }
    }

    let critical_warning = nvme_log
        .and_then(|n| n.get("critical_warning"))
        .and_then(|v| v.as_u64())
        .unwrap_or(0);

    let health_status = match val
        .get("smart_status")
        .and_then(|s| s.get("passed"))
        .and_then(|p| p.as_bool())
    {
        Some(false) => "Critical".to_string(),
        Some(true) => {
            if critical_warning > 0 || wear_percent.map_or(false, |w| w >= 90) {
                "Warning".to_string()
            } else {
                "Healthy".to_string()
            }
        }
        None => {
            let exit_status = val
                .get("smartctl")
                .and_then(|s| s.get("exit_status"))
                .and_then(|v| v.as_u64())
                .unwrap_or(0);
            let perm_denied_msg = val
                .get("smartctl")
                .and_then(|s| s.get("messages"))
                .and_then(|m| m.as_array())
                .map(|msgs| {
                    msgs.iter().any(|item| {
                        let s = item
                            .get("string")
                            .and_then(|x| x.as_str())
                            .unwrap_or("")
                            .to_ascii_lowercase();
                        s.contains("permission denied")
                            || s.contains("operation not permitted")
                            || s.contains("requires root")
                    })
                })
                .unwrap_or(false);

            if !is_admin && (perm_denied_msg || (exit_status & 2) != 0) {
                tr("Tidak diketahui (perlu admin)", "Unknown (needs admin)").to_string()
            } else {
                "Unknown".to_string()
            }
        }
    };

    Some(SmartctlParsed {
        health_status,
        temperature_c,
        wear_percent,
        power_on_hours,
        read_errors,
        write_errors: None,
    })
}

pub fn get_disk_health() -> Result<Vec<DiskHealthInfo>, String> {
    let rd = fs::read_dir("/sys/block").map_err(|e| {
        if is_en() {
            format!("Failed to read /sys/block: {e}")
        } else {
            format!("Gagal membaca /sys/block: {e}")
        }
    })?;

    let mut dev_names: Vec<String> = rd
        .flatten()
        .map(|e| e.file_name().to_string_lossy().to_string())
        .filter(|name| is_physical_block_device(name))
        .collect();
    dev_names.sort();
    dev_names.truncate(12);

    let is_admin = check_is_admin();
    let smartctl_bin = find_binary("smartctl");

    let mut disks = Vec::with_capacity(dev_names.len());
    for dev in dev_names {
        let block_dir = Path::new("/sys/block").join(&dev);
        let sectors = read_u64(&block_dir.join("size")).unwrap_or(0);
        let size_gb = ((sectors as f64 * 512.0 / 1_000_000_000.0) * 10.0).round() / 10.0;

        let friendly_name = if let Some(ctrl) = nvme_controller_name(&dev) {
            read_trimmed(&Path::new("/sys/class/nvme").join(&ctrl).join("model"))
                .or_else(|| read_trimmed(&block_dir.join("device/model")))
                .unwrap_or_else(|| dev.clone())
        } else {
            let model = read_trimmed(&block_dir.join("device/model"));
            let vendor = read_trimmed(&block_dir.join("device/vendor"))
                .filter(|v| !v.eq_ignore_ascii_case("ATA"));
            match (vendor, model) {
                (Some(v), Some(m)) => {
                    if m.to_ascii_lowercase().starts_with(&v.to_ascii_lowercase()) {
                        m
                    } else {
                        format!("{} {}", v, m)
                    }
                }
                (None, Some(m)) => m,
                (Some(v), None) => v,
                (None, None) => dev.clone(),
            }
        };

        let (media_type, bus_type) = detect_disk_bus_and_media(&dev, &block_dir);
        let sysfs_temp = read_disk_hwmon_temp(&dev, &block_dir);

        let dev_path = format!("/dev/{}", dev);
        let mut smart_perm_denied = false;
        let smart = smartctl_bin.as_deref().and_then(|bin| {
            let out = run_command_with_timeout(
                bin,
                &["-j", "-a", &dev_path],
                Duration::from_secs(3),
            )
            .ok()?;
            let text = String::from_utf8_lossy(&out.stdout);
            if let Some(parsed) = parse_smartctl_json(&text, is_admin) {
                return Some(parsed);
            }
            let err_lower = String::from_utf8_lossy(&out.stderr).to_ascii_lowercase();
            if !is_admin
                && (err_lower.contains("permission denied")
                    || err_lower.contains("operation not permitted")
                    || out.status.code().map_or(false, |c| (c & 2) != 0))
            {
                smart_perm_denied = true;
            }
            None
        });

        let (health_status, temperature_c, wear_percent, power_on_hours, read_errors, write_errors) =
            if let Some(s) = smart {
                (
                    s.health_status,
                    s.temperature_c.or(sysfs_temp),
                    s.wear_percent,
                    s.power_on_hours,
                    s.read_errors,
                    s.write_errors,
                )
            } else {
                let fallback_status = if smart_perm_denied {
                    tr("Tidak diketahui (perlu admin)", "Unknown (needs admin)").to_string()
                } else {
                    "Unknown".to_string()
                };
                (fallback_status, sysfs_temp, None, None, None, None)
            };

        disks.push(DiskHealthInfo {
            friendly_name,
            media_type,
            bus_type,
            health_status,
            size_gb,
            temperature_c,
            wear_percent,
            power_on_hours,
            read_errors,
            write_errors,
        });
    }

    disks.sort_by(|a, b| {
        a.friendly_name
            .to_ascii_lowercase()
            .cmp(&b.friendly_name.to_ascii_lowercase())
    });
    Ok(disks)
}

// ---------------------------------------------------------------------------
// 3. Power Profiles (`powerprofilesctl` + cpufreq governor fallback)
// ---------------------------------------------------------------------------

fn profile_id_to_plan(profile: &str) -> Option<(&'static str, &'static str)> {
    match profile {
        "performance" => Some((GUID_HIGH_PERF, "High Performance")),
        "balanced" => Some((GUID_BALANCED, "Balanced")),
        "power-saver" => Some((GUID_POWER_SAVER, "Power Saver")),
        _ => None,
    }
}

fn guid_to_profile(guid: &str) -> Option<(&'static str, &'static str)> {
    match guid.trim().to_ascii_lowercase().as_str() {
        GUID_HIGH_PERF => Some(("performance", "High Performance")),
        GUID_BALANCED => Some(("balanced", "Balanced")),
        GUID_POWER_SAVER => Some(("power-saver", "Power Saver")),
        _ => None,
    }
}

fn parse_powerprofilesctl_list(text: &str) -> Vec<PowerPlanInfo> {
    let mut has_perf = false;
    let mut act_perf = false;
    let mut has_bal = false;
    let mut act_bal = false;
    let mut has_saver = false;
    let mut act_saver = false;

    for raw_line in text.lines() {
        let trimmed_start = raw_line.trim_start();
        if trimmed_start.is_empty() {
            continue;
        }
        let is_active = trimmed_start.starts_with('*');
        let cleaned = trimmed_start
            .trim_start_matches(['*', '•', '-', ' '])
            .trim();
        let Some(profile_name) = cleaned.strip_suffix(':') else {
            continue;
        };
        // Ignore indented metadata lines that have trailing values; profile header has only the id before ':'
        match profile_name.trim() {
            "performance" => {
                has_perf = true;
                if is_active {
                    act_perf = true;
                }
            }
            "balanced" => {
                has_bal = true;
                if is_active {
                    act_bal = true;
                }
            }
            "power-saver" => {
                has_saver = true;
                if is_active {
                    act_saver = true;
                }
            }
            _ => {}
        }
    }

    let mut plans = Vec::new();
    if has_perf {
        plans.push(PowerPlanInfo {
            guid: GUID_HIGH_PERF.to_string(),
            name: "High Performance".to_string(),
            is_active: act_perf,
        });
    }
    if has_bal {
        plans.push(PowerPlanInfo {
            guid: GUID_BALANCED.to_string(),
            name: "Balanced".to_string(),
            is_active: act_bal,
        });
    }
    if has_saver {
        plans.push(PowerPlanInfo {
            guid: GUID_POWER_SAVER.to_string(),
            name: "Power Saver".to_string(),
            is_active: act_saver,
        });
    }
    plans
}

fn parse_cpufreq_governors(available_raw: &str, current_raw: &str) -> Vec<PowerPlanInfo> {
    let avail: HashSet<&str> = available_raw.split_whitespace().collect();
    if avail.is_empty() {
        return Vec::new();
    }
    let current = current_raw.trim();

    let mut plans = Vec::new();
    if avail.contains("performance") {
        plans.push(PowerPlanInfo {
            guid: GUID_HIGH_PERF.to_string(),
            name: "High Performance".to_string(),
            is_active: current == "performance",
        });
    }

    let has_balanced_gov = avail.contains("schedutil")
        || avail.contains("ondemand")
        || avail.contains("conservative");
    if has_balanced_gov {
        plans.push(PowerPlanInfo {
            guid: GUID_BALANCED.to_string(),
            name: "Balanced".to_string(),
            is_active: matches!(current, "schedutil" | "ondemand" | "conservative"),
        });
    }

    if avail.contains("powersave") {
        plans.push(PowerPlanInfo {
            guid: GUID_POWER_SAVER.to_string(),
            name: "Power Saver".to_string(),
            is_active: current == "powersave",
        });
    }

    plans
}

pub fn get_power_plans() -> Result<Vec<PowerPlanInfo>, String> {
    if let Some(ppctl) = find_binary("powerprofilesctl") {
        if let Ok(out) = run_command_with_timeout(&ppctl, &["list"], Duration::from_secs(3)) {
            if out.status.success() {
                let mut plans = parse_powerprofilesctl_list(&String::from_utf8_lossy(&out.stdout));
                if !plans.is_empty() {
                    if !plans.iter().any(|p| p.is_active) {
                        if let Ok(get_out) =
                            run_command_with_timeout(&ppctl, &["get"], Duration::from_secs(2))
                        {
                            if get_out.status.success() {
                                let cur =
                                    String::from_utf8_lossy(&get_out.stdout).trim().to_string();
                                if let Some((guid, _)) = profile_id_to_plan(&cur) {
                                    for p in &mut plans {
                                        p.is_active = p.guid == guid;
                                    }
                                }
                            }
                        }
                    }
                    return Ok(plans);
                }
            }
        }
    }

    let cpufreq = Path::new("/sys/devices/system/cpu/cpu0/cpufreq");
    let avail = read_trimmed(&cpufreq.join("scaling_available_governors")).unwrap_or_default();
    let current = read_trimmed(&cpufreq.join("scaling_governor")).unwrap_or_default();
    Ok(parse_cpufreq_governors(&avail, &current))
}

fn select_cpufreq_governor_for_profile(profile: &str, available_raw: &str) -> &'static str {
    let avail: HashSet<&str> = available_raw.split_whitespace().collect();
    match profile {
        "performance" => "performance",
        "power-saver" => "powersave",
        _ => {
            if avail.contains("schedutil") {
                "schedutil"
            } else if avail.contains("ondemand") {
                "ondemand"
            } else if avail.contains("conservative") {
                "conservative"
            } else if avail.contains("powersave") {
                "powersave"
            } else {
                "schedutil"
            }
        }
    }
}

pub fn set_power_plan(guid: &str) -> Result<String, String> {
    let Some((profile, label)) = guid_to_profile(guid) else {
        return Err(tr("GUID Power Plan tidak valid.", "Invalid Power Plan GUID.").into());
    };

    let mut last_err = String::new();
    if let Some(ppctl) = find_binary("powerprofilesctl") {
        match run_command_with_timeout(&ppctl, &["set", profile], Duration::from_secs(5)) {
            Ok(out) if out.status.success() => {
                return Ok(if is_en() {
                    format!("Power profile switched to {}.", label)
                } else {
                    format!("Profil daya diubah ke {}.", label)
                });
            }
            Ok(out) => {
                last_err = String::from_utf8_lossy(&out.stderr).trim().to_string();
            }
            Err(e) => {
                last_err = e;
            }
        }
    }

    // Fallback: `pkexec cpupower frequency-set -g <governor>` (no shell interpolation)
    if let (Some(pkexec), Some(cpupower)) = (find_binary("pkexec"), find_binary("cpupower")) {
        let avail = read_trimmed(Path::new(
            "/sys/devices/system/cpu/cpu0/cpufreq/scaling_available_governors",
        ))
        .unwrap_or_default();
        let governor = select_cpufreq_governor_for_profile(profile, &avail);
        let cpupower_str = cpupower.to_string_lossy().to_string();

        let out = crate::system_command(&pkexec)
            .args([cpupower_str.as_str(), "frequency-set", "-g", governor])
            .stdin(Stdio::null())
            .output()
            .map_err(|e| {
                if is_en() {
                    format!("Failed to run cpupower via pkexec: {e}")
                } else {
                    format!("Gagal menjalankan cpupower via pkexec: {e}")
                }
            })?;

        if out.status.success() {
            return Ok(if is_en() {
                format!("Power profile switched to {} ({}).", label, governor)
            } else {
                format!("Profil daya diubah ke {} ({}).", label, governor)
            });
        }
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        if out.status.code() == Some(126)
            || stderr.to_ascii_lowercase().contains("dismissed")
            || stderr.to_ascii_lowercase().contains("not authorized")
        {
            return Err(tr(
                "Permintaan otentikasi administrator dibatalkan.",
                "Administrator authentication request was cancelled.",
            )
            .into());
        }
        if !stderr.is_empty() {
            last_err = stderr;
        }
    }

    if !last_err.is_empty() {
        Err(last_err)
    } else {
        Err(tr(
            "Tidak dapat mengubah profil daya (powerprofilesctl/cpupower tidak tersedia).",
            "Unable to switch power profile (powerprofilesctl/cpupower unavailable).",
        )
        .into())
    }
}

// ---------------------------------------------------------------------------
// 4. XDG Autostart (~/.config/autostart/mydevice.desktop)
// ---------------------------------------------------------------------------

fn autostart_desktop_path() -> Option<PathBuf> {
    let config_dir = std::env::var("XDG_CONFIG_HOME")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .or_else(|| home_dir().map(|h| h.join(".config")))?;
    Some(config_dir.join("autostart").join("mydevice.desktop"))
}

fn is_desktop_autostart_enabled(content: &str) -> bool {
    for raw_line in content.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') || line.starts_with('[') {
            continue;
        }
        let Some((k, v)) = line.split_once('=') else {
            continue;
        };
        let key = k.trim();
        let val = v.trim();
        if key == "Hidden" && val.eq_ignore_ascii_case("true") {
            return false;
        }
        if key == "X-GNOME-Autostart-enabled" && val.eq_ignore_ascii_case("false") {
            return false;
        }
    }
    true
}

/// Quotes an Exec argument per the freedesktop Desktop Entry Specification.
fn quote_desktop_exec_arg(arg: &str) -> String {
    let mut out = String::with_capacity(arg.len() + 2);
    out.push('"');
    for ch in arg.chars() {
        match ch {
            '"' | '`' | '$' | '\\' => {
                out.push('\\');
                out.push(ch);
            }
            '%' => out.push_str("%%"),
            _ => out.push(ch),
        }
    }
    out.push('"');
    out
}

fn build_autostart_desktop_entry(exe_path: &str) -> String {
    let quoted = quote_desktop_exec_arg(exe_path);
    format!(
        "[Desktop Entry]\n\
         Type=Application\n\
         Name=MyDevice\n\
         Comment=MyDevice startup\n\
         Exec={} --minimized\n\
         Terminal=false\n\
         X-GNOME-Autostart-enabled=true\n",
        quoted
    )
}

pub fn get_autostart_enabled() -> bool {
    let Some(path) = autostart_desktop_path() else {
        return false;
    };
    let Ok(content) = fs::read_to_string(&path) else {
        return false;
    };
    is_desktop_autostart_enabled(&content)
}

pub fn set_autostart_enabled(enabled: bool) -> Result<String, String> {
    let path = autostart_desktop_path().ok_or_else(|| {
        tr(
            "Direktori konfigurasi pengguna ($HOME) tidak ditemukan.",
            "User configuration directory ($HOME) not found.",
        )
        .to_string()
    })?;

    if enabled {
        let exe = std::env::current_exe().map_err(|e| {
            if is_en() {
                format!("Failed to resolve executable path: {e}")
            } else {
                format!("Gagal membaca lokasi aplikasi: {e}")
            }
        })?;
        let exe_str = exe.to_string_lossy().to_string();
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).map_err(|e| {
                if is_en() {
                    format!("Failed to create autostart directory: {e}")
                } else {
                    format!("Gagal membuat direktori autostart: {e}")
                }
            })?;
        }
        let desktop_content = build_autostart_desktop_entry(&exe_str);
        fs::write(&path, desktop_content).map_err(|e| {
            if is_en() {
                format!("Failed to enable Auto-Start: {e}")
            } else {
                format!("Gagal mengaktifkan Auto-Start: {e}")
            }
        })?;
        Ok(tr(
            "Auto-Start diaktifkan! MyDevice akan otomatis berjalan di tray saat login.",
            "Auto-Start enabled! MyDevice will automatically start in the tray on login.",
        )
        .into())
    } else {
        if path.exists() {
            fs::remove_file(&path).map_err(|e| {
                if is_en() {
                    format!("Failed to disable Auto-Start: {e}")
                } else {
                    format!("Gagal menonaktifkan Auto-Start: {e}")
                }
            })?;
        }
        Ok(tr("Auto-Start dinonaktifkan.", "Auto-Start disabled.").into())
    }
}

// ---------------------------------------------------------------------------
// 5. Battery Health (/sys/class/power_supply/BAT*)
// ---------------------------------------------------------------------------

/// Some Lenovo ACPI firmware exports `model_name` as space-separated hex bytes
/// (e.g. `0x4C 0x32 0x30 0x43 0x34 0x50 0x43 0x30` -> `L20C4PC0`).
fn decode_acpi_hex_string(raw: &str) -> String {
    let tokens: Vec<&str> = raw.split_whitespace().collect();
    if tokens.len() >= 2 && tokens.iter().all(|t| t.starts_with("0x") || t.starts_with("0X")) {
        let mut bytes = Vec::with_capacity(tokens.len());
        let mut ok = true;
        for tok in &tokens {
            if let Ok(b) = u8::from_str_radix(&tok[2..], 16) {
                if b == 0 {
                    break;
                }
                if (0x20..=0x7E).contains(&b) {
                    bytes.push(b);
                } else {
                    ok = false;
                    break;
                }
            } else {
                ok = false;
                break;
            }
        }
        if ok && !bytes.is_empty() {
            if let Ok(decoded) = String::from_utf8(bytes) {
                let trimmed = decoded.trim();
                if !trimmed.is_empty() {
                    return trimmed.to_string();
                }
            }
        }
    }
    raw.trim().to_string()
}

#[derive(Debug, Default, Clone)]
struct BatterySysfsRaw {
    dir_name: String,
    model_name: Option<String>,
    status: Option<String>,
    capacity: Option<u64>,
    energy_full_design: Option<u64>,
    energy_full: Option<u64>,
    energy_now: Option<u64>,
    charge_full_design: Option<u64>,
    charge_full: Option<u64>,
    charge_now: Option<u64>,
    power_now: Option<i64>,
    current_now: Option<i64>,
    voltage_now: Option<u64>,
    voltage_min_design: Option<u64>,
    cycle_count: Option<u32>,
}

fn convert_charge_uah_to_mwh(charge_uah: u64, voltage_uv: Option<u64>) -> u64 {
    if let Some(v_uv) = voltage_uv.filter(|&v| v > 0) {
        ((charge_uah as u128 * v_uv as u128) / 1_000_000_000u128) as u64
    } else {
        charge_uah / 1000
    }
}

fn parse_battery_sysfs(raw: &BatterySysfsRaw, power_plan: String) -> BatteryHealthReport {
    let name = raw
        .model_name
        .as_deref()
        .map(decode_acpi_hex_string)
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| raw.dir_name.clone());

    let status_raw = raw.status.as_deref().unwrap_or("Unknown").trim();
    let status = match status_raw {
        "Charging" => "Charging",
        "Discharging" => "Discharging",
        "Full" => "Full",
        "Not charging" => "Not charging",
        "" => "Unknown",
        other => other,
    }
    .to_string();

    let ref_voltage_uv = raw
        .voltage_min_design
        .filter(|&v| v > 0)
        .or_else(|| raw.voltage_now.filter(|&v| v > 0));

    let design_capacity_mwh = raw
        .energy_full_design
        .filter(|&v| v > 0)
        .map(|v| v / 1000)
        .or_else(|| {
            raw.charge_full_design
                .filter(|&v| v > 0)
                .map(|c| convert_charge_uah_to_mwh(c, ref_voltage_uv))
        });

    let full_charge_capacity_mwh = raw
        .energy_full
        .filter(|&v| v > 0)
        .map(|v| v / 1000)
        .or_else(|| {
            raw.charge_full
                .filter(|&v| v > 0)
                .map(|c| convert_charge_uah_to_mwh(c, ref_voltage_uv))
        });

    let remaining_capacity_mwh = raw
        .energy_now
        .filter(|&v| v > 0)
        .map(|v| v / 1000)
        .or_else(|| {
            raw.charge_now
                .filter(|&v| v > 0)
                .map(|c| convert_charge_uah_to_mwh(c, ref_voltage_uv))
        });

    let health_percent = match (design_capacity_mwh, full_charge_capacity_mwh) {
        (Some(design), Some(full)) if design > 0 => {
            Some(((full as f64 / design as f64) * 1000.0).round() as f32 / 10.0)
        }
        _ => None,
    };

    let charge_percent = raw
        .capacity
        .or_else(|| match (remaining_capacity_mwh, full_charge_capacity_mwh) {
            (Some(rem), Some(full)) if full > 0 => Some((rem * 100) / full),
            _ => None,
        })
        .unwrap_or(0)
        .min(100) as u8;

    let voltage_mv = raw
        .voltage_now
        .filter(|&v| v > 0 && v < 100_000_000)
        .map(|v| (v / 1000) as u32);

    let cycle_count = raw.cycle_count.filter(|&c| c > 0);

    // Compute instantaneous power draw in µW from `power_now`, or fallback `current_now * voltage_now / 1e6`.
    let power_uw: Option<u64> = raw
        .power_now
        .map(i64::unsigned_abs)
        .filter(|&p| p > 0 && p < 300_000_000)
        .or_else(|| {
            let cur_ua = raw.current_now.map(i64::unsigned_abs)?;
            let volt_uv = raw.voltage_now.filter(|&v| v > 0)?;
            let uw = ((cur_ua as u128 * volt_uv as u128) / 1_000_000u128) as u64;
            if uw > 0 && uw < 300_000_000 {
                Some(uw)
            } else {
                None
            }
        });

    let mut discharge_rate_mw = None;
    let mut charge_rate_mw = None;
    let mut power_watts = None;
    // `drain_level` uses the UI contract tokens ("eco" | "normal" | "heavy" | "charging" | "ac")
    // from `tools.rs` / `ToolsPage.tsx`, which localizes them into Eco/Hemat, Normal, Heavy/Boros,
    // and Charging/Isi Daya badges. Thresholds on battery discharge:
    //   - < 8.0 W  -> "eco"    (low idle / light browsing draw on modern laptops)
    //   - < 18.0 W -> "normal" (typical active productivity / media workload)
    //   - >= 18.0 W -> "heavy" (sustained CPU/dGPU load or high-brightness drain)
    let mut drain_level = "ac".to_string();

    if let Some(uw) = power_uw {
        let mw = (uw / 1000) as u32;
        let watts = ((uw as f64 / 1_000_000.0) * 100.0).round() as f32 / 100.0;
        if status == "Discharging" {
            discharge_rate_mw = Some(mw);
            power_watts = Some(watts);
            drain_level = if watts < 8.0 {
                "eco".to_string()
            } else if watts < 18.0 {
                "normal".to_string()
            } else {
                "heavy".to_string()
            };
        } else if status == "Charging" {
            charge_rate_mw = Some(mw);
            power_watts = Some(watts);
            drain_level = "charging".to_string();
        }
    }

    BatteryHealthReport {
        has_battery: true,
        name,
        status,
        charge_percent,
        design_capacity_mwh,
        full_charge_capacity_mwh,
        health_percent,
        cycle_count,
        power_plan,
        discharge_rate_mw,
        charge_rate_mw,
        voltage_mv,
        remaining_capacity_mwh,
        power_watts,
        drain_level,
    }
}

fn active_power_plan_name() -> String {
    if let Ok(plans) = get_power_plans() {
        if let Some(active) = plans.into_iter().find(|p| p.is_active) {
            return active.name;
        }
    }
    if let Some(ppctl) = find_binary("powerprofilesctl") {
        if let Ok(out) = run_command_with_timeout(&ppctl, &["get"], Duration::from_secs(2)) {
            if out.status.success() {
                let raw = String::from_utf8_lossy(&out.stdout).trim().to_string();
                if let Some((_, name)) = profile_id_to_plan(&raw) {
                    return name.to_string();
                }
                if !raw.is_empty() {
                    return raw;
                }
            }
        }
    }
    "Default".to_string()
}

pub fn get_battery_health() -> Result<BatteryHealthReport, String> {
    let rd = fs::read_dir("/sys/class/power_supply").map_err(|e| {
        if is_en() {
            format!("Failed to read /sys/class/power_supply: {e}")
        } else {
            format!("Gagal membaca /sys/class/power_supply: {e}")
        }
    })?;

    let mut entries: Vec<(String, PathBuf)> = rd
        .flatten()
        .map(|e| (e.file_name().to_string_lossy().to_string(), e.path()))
        .collect();
    entries.sort_by(|a, b| a.0.cmp(&b.0));

    // Prefer primary system batteries (`BAT*` with type == Battery), then fallback to any non-Device Battery.
    let bat_dir = entries
        .iter()
        .find(|(name, p)| {
            name.starts_with("BAT")
                && read_trimmed(&p.join("type")).as_deref() == Some("Battery")
        })
        .or_else(|| {
            entries.iter().find(|(_, p)| {
                read_trimmed(&p.join("type")).as_deref() == Some("Battery")
                    && read_trimmed(&p.join("scope")).as_deref() != Some("Device")
            })
        });

    let power_plan = active_power_plan_name();

    let Some((dir_name, path)) = bat_dir else {
        return Ok(BatteryHealthReport {
            has_battery: false,
            name: tr("Desktop / Tanpa Baterai", "Desktop / No Battery").into(),
            status: "AC Power".into(),
            charge_percent: 100,
            design_capacity_mwh: None,
            full_charge_capacity_mwh: None,
            health_percent: None,
            cycle_count: None,
            power_plan,
            discharge_rate_mw: None,
            charge_rate_mw: None,
            voltage_mv: None,
            remaining_capacity_mwh: None,
            power_watts: None,
            drain_level: "ac".into(),
        });
    };

    let raw = BatterySysfsRaw {
        dir_name: dir_name.clone(),
        model_name: read_trimmed(&path.join("model_name")),
        status: read_trimmed(&path.join("status")),
        capacity: read_u64(&path.join("capacity")),
        energy_full_design: read_u64(&path.join("energy_full_design")),
        energy_full: read_u64(&path.join("energy_full")),
        energy_now: read_u64(&path.join("energy_now")),
        charge_full_design: read_u64(&path.join("charge_full_design")),
        charge_full: read_u64(&path.join("charge_full")),
        charge_now: read_u64(&path.join("charge_now")),
        power_now: read_i64(&path.join("power_now")),
        current_now: read_i64(&path.join("current_now")),
        voltage_now: read_u64(&path.join("voltage_now")),
        voltage_min_design: read_u64(&path.join("voltage_min_design")),
        cycle_count: read_u64(&path.join("cycle_count")).map(|v| v as u32),
    };

    Ok(parse_battery_sysfs(&raw, power_plan))
}

// ---------------------------------------------------------------------------
// 6. Wake Locks (`systemd-inhibit --list --no-pager`)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy)]
struct InhibitColumns {
    who: usize,
    uid: usize,
    user: usize,
    pid: usize,
    comm: usize,
    what: usize,
    why: usize,
    mode: usize,
}

fn detect_inhibit_columns(line: &str) -> Option<InhibitColumns> {
    let find_col = |needle: &str, after: usize| -> Option<usize> {
        let chars: Vec<char> = line.chars().collect();
        let needle_chars: Vec<char> = needle.chars().collect();
        if needle_chars.is_empty() || chars.len() < after + needle_chars.len() {
            return None;
        }
        for i in after..=chars.len() - needle_chars.len() {
            let boundary_ok = i == 0 || chars[i - 1].is_whitespace();
            let end = i + needle_chars.len();
            let end_ok = end == chars.len() || chars[end].is_whitespace();
            if boundary_ok && end_ok && chars[i..end] == needle_chars[..] {
                return Some(i);
            }
        }
        None
    };

    let who = find_col("WHO", 0)?;
    let uid = find_col("UID", who + 3)?;
    let user = find_col("USER", uid + 3)?;
    let pid = find_col("PID", user + 4)?;
    let comm = find_col("COMM", pid + 3)?;
    let what = find_col("WHAT", comm + 4)?;
    let why = find_col("WHY", what + 4)?;
    let mode = find_col("MODE", why + 3)?;
    Some(InhibitColumns {
        who,
        uid,
        user,
        pid,
        comm,
        what,
        why,
        mode,
    })
}

fn slice_chars(chars: &[char], start: usize, end: Option<usize>) -> String {
    if start >= chars.len() {
        return String::new();
    }
    let end_idx = end.map(|e| e.min(chars.len())).unwrap_or(chars.len());
    if end_idx <= start {
        return String::new();
    }
    chars[start..end_idx].iter().collect::<String>().trim().to_string()
}

fn parse_inhibit_row_by_columns(line: &str, cols: InhibitColumns) -> Option<(String, String, String, String, String)> {
    let chars: Vec<char> = line.chars().collect();
    if chars.len() <= cols.mode {
        return None;
    }
    let who = slice_chars(&chars, cols.who, Some(cols.uid));
    let uid = slice_chars(&chars, cols.uid, Some(cols.user));
    let pid = slice_chars(&chars, cols.pid, Some(cols.comm));
    let comm = slice_chars(&chars, cols.comm, Some(cols.what));
    let what = slice_chars(&chars, cols.what, Some(cols.why));
    let why = slice_chars(&chars, cols.why, Some(cols.mode));
    let mode = slice_chars(&chars, cols.mode, None);

    if uid.parse::<u32>().is_ok()
        && pid.parse::<u32>().is_ok()
        && !what.is_empty()
        && !mode.is_empty()
    {
        Some((who, uid, comm, what, why))
    } else {
        None
    }
}

fn parse_inhibit_row_by_tokens(line: &str) -> Option<(String, String, String, String, String)> {
    let tokens: Vec<&str> = line.split_whitespace().collect();
    // Minimum: WHO UID USER PID COMM WHAT MODE (7 tokens; WHY may be empty)
    if tokens.len() < 7 {
        return None;
    }
    // Anchor on `<UID:digits> <USER> <PID:digits>` so WHO may contain spaces (e.g. "Brave Origin").
    let uid_idx = (1..=tokens.len().saturating_sub(6)).find(|&i| {
        tokens[i].bytes().all(|b| b.is_ascii_digit())
            && !tokens[i].is_empty()
            && tokens[i + 2].bytes().all(|b| b.is_ascii_digit())
            && !tokens[i + 2].is_empty()
    })?;

    let who = tokens[..uid_idx].join(" ");
    let uid = tokens[uid_idx].to_string();
    let comm = tokens[uid_idx + 3].to_string();
    let what = tokens[uid_idx + 4].to_string();
    let why = if uid_idx + 5 < tokens.len() - 1 {
        tokens[uid_idx + 5..tokens.len() - 1].join(" ")
    } else {
        String::new()
    };

    if what.is_empty() {
        return None;
    }
    Some((who, uid, comm, what, why))
}

fn parse_systemd_inhibit_list(raw: &str) -> Vec<WakeLockEntry> {
    let mut entries: Vec<WakeLockEntry> = Vec::new();
    let mut seen: HashSet<(String, String, String, String, String)> = HashSet::new();
    let mut cols: Option<InhibitColumns> = None;

    for raw_line in raw.lines() {
        let trimmed = raw_line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if trimmed.chars().all(|c| c == '-' || c == '=' || c == '─' || c == ' ') {
            continue;
        }
        let lower = trimmed.to_ascii_lowercase();
        if lower.ends_with("inhibitors listed.")
            || lower.ends_with("inhibitor listed.")
            || lower == "no inhibitors."
        {
            continue;
        }
        if let Some(detected) = detect_inhibit_columns(raw_line) {
            cols = Some(detected);
            continue;
        }

        let parsed = cols
            .and_then(|c| parse_inhibit_row_by_columns(raw_line, c))
            .or_else(|| parse_inhibit_row_by_tokens(trimmed));

        let Some((who, uid, comm, what, why)) = parsed else {
            continue;
        };

        let caller_type = if uid == "0" { "System" } else { "User" }.to_string();
        let name = if !comm.is_empty() && comm != "?" && comm != "-" {
            comm
        } else {
            who.clone()
        };
        let key = (
            what.clone(),
            caller_type.clone(),
            name.clone(),
            who.clone(),
            why.clone(),
        );
        if seen.insert(key) {
            entries.push(WakeLockEntry {
                category: what,
                caller_type,
                name,
                path: who,
                reason: why,
            });
        }
    }

    entries
}

pub fn get_wake_locks() -> WakeLockReport {
    let start = Instant::now();
    let is_admin = check_is_admin();

    let Some(bin) = find_binary("systemd-inhibit") else {
        return WakeLockReport {
            is_admin,
            requires_admin: false,
            active_count: 0,
            elapsed_ms: start.elapsed().as_millis(),
            message: tr(
                "systemd-inhibit tidak ditemukan pada sistem ini.",
                "systemd-inhibit is not available on this system.",
            )
            .into(),
            entries: Vec::new(),
        };
    };

    match run_command_with_timeout(&bin, &["--list", "--no-pager"], Duration::from_secs(3)) {
        Ok(out) if out.status.success() => {
            let stdout = String::from_utf8_lossy(&out.stdout);
            let entries = parse_systemd_inhibit_list(&stdout);
            let active_count = entries.len();
            let message = if active_count == 0 {
                tr(
                    "Aman! Tidak ada sleep inhibitor aktif saat ini.",
                    "All clear! No active sleep inhibitors found.",
                )
                .into()
            } else if is_en() {
                format!("{} active sleep inhibitor(s) found.", active_count)
            } else {
                format!("{} sleep inhibitor aktif ditemukan.", active_count)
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
        Ok(out) => {
            let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
            WakeLockReport {
                is_admin,
                requires_admin: false,
                active_count: 0,
                elapsed_ms: start.elapsed().as_millis(),
                message: if is_en() {
                    format!("Failed to query systemd-inhibit: {}", err)
                } else {
                    format!("Gagal membaca systemd-inhibit: {}", err)
                },
                entries: Vec::new(),
            }
        }
        Err(e) => WakeLockReport {
            is_admin,
            requires_admin: false,
            active_count: 0,
            elapsed_ms: start.elapsed().as_millis(),
            message: if is_en() {
                format!("Failed to run systemd-inhibit: {}", e)
            } else {
                format!("Gagal menjalankan systemd-inhibit: {}", e)
            },
            entries: Vec::new(),
        },
    }
}

// ---------------------------------------------------------------------------
// 7. Privacy Tweaks (Windows Registry-only -> unsupported on Linux)
// ---------------------------------------------------------------------------

pub fn get_privacy_tweaks() -> Vec<PrivacyTweakItem> {
    Vec::new()
}

pub fn set_privacy_tweak(_id: &str, _harden: bool) -> Result<String, String> {
    Err(tr(
        "Pengaturan privasi Registry Windows tidak tersedia di Linux.",
        "Windows Registry privacy settings are not available on Linux.",
    )
    .into())
}

pub fn restore_privacy_defaults() -> Result<String, String> {
    Err(tr(
        "Pengaturan privasi Registry Windows tidak tersedia di Linux.",
        "Windows Registry privacy settings are not available on Linux.",
    )
    .into())
}

// ---------------------------------------------------------------------------
// 8. GitHub Update Checks & Community Stats (cross-platform port from tools.rs)
// ---------------------------------------------------------------------------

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
        .timeout(Duration::from_secs(10))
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
            let json = resp.json::<serde_json::Value>().await.map_err(|e| {
                if is_en() {
                    format!("Failed to read GitHub response: {e}")
                } else {
                    format!("Gagal membaca respons GitHub: {e}")
                }
            })?;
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
            format!("Gagal memeriksa pembaruan GitHub: {}", e)
        }),
    }
}

/// Fetches read-only public GitHub Releases download counts & repository stars (zero telemetry).
pub async fn get_github_community_stats() -> Result<GithubCommunityStats, String> {
    let current = env!("CARGO_PKG_VERSION");
    let client = reqwest::Client::builder()
        .https_only(true)
        .timeout(Duration::from_secs(8))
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
                        rel_dl =
                            rel_dl.saturating_add(asset["download_count"].as_u64().unwrap_or(0));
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

// ---------------------------------------------------------------------------
// 9. Export HTML Health Report
// ---------------------------------------------------------------------------

fn render_health_report_html(
    snap: &SystemSnapshot,
    hw: Option<&HardwareSpec>,
    battery: Option<&BatteryHealthReport>,
    disks_health: &[DiskHealthInfo],
    sec: &SecurityAuditReport,
    now_str: &str,
) -> String {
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
                d.used_space as f64 / 1_073_741_824.0,
                d.total_space as f64 / 1_073_741_824.0,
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
                    .map(|w| format!("{}%", w))
                    .unwrap_or_else(|| "-".into())
            )
        })
        .collect();

    let temp_rows: String = snap
        .temperatures
        .iter()
        .map(|t| {
            format!(
                "<tr><td>{}</td><td>{:.1}°C</td></tr>",
                html_escape(&t.label),
                t.celsius
            )
        })
        .collect();

    let sec_rows: String = sec
        .checks
        .iter()
        .map(|c| {
            let badge_cls = match c.status.as_str() {
                "ok" | "warning" | "critical" | "unknown" => c.status.as_str(),
                _ => "unknown",
            };
            format!(
                "<tr><td><strong>{}</strong></td><td><span class='badge {}'>{}</span></td><td>{} — {}</td></tr>",
                html_escape(&c.title),
                badge_cls,
                html_escape(&c.status.to_uppercase()),
                html_escape(&c.summary),
                html_escape(&c.detail)
            )
        })
        .collect();

    let gpu_list_text = hw
        .filter(|h| !h.gpu.is_empty())
        .map(|h| h.gpu.join(" · "))
        .unwrap_or_default();
    let gpu_live_text = snap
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
        .unwrap_or_default();
    let gpu_text = match (gpu_list_text.is_empty(), gpu_live_text.is_empty()) {
        (false, false) => format!("{} | Live: {}", gpu_list_text, gpu_live_text),
        (false, true) => gpu_list_text,
        (true, false) => gpu_live_text,
        (true, true) => "-".to_string(),
    };

    let bat_text = battery
        .map(|b| {
            if b.has_battery {
                format!(
                    "{}% ({}) | Health: {} | Cycles: {} | Power Profile: {}",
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
                format!("Desktop / AC Power | Power Profile: {}", b.power_plan)
            }
        })
        .unwrap_or_else(|| "-".into());

    let os_display = hw
        .map(|h| format!("{} ({})", h.os_name, h.os_build))
        .unwrap_or_else(|| format!("{} (Kernel {})", snap.os_version, snap.kernel_version));
    let model_display = hw
        .map(|h| format!("{} {}", h.manufacturer, h.model))
        .unwrap_or_else(|| "-".into());
    let cpu_display = hw
        .map(|h| h.cpu.clone())
        .unwrap_or_else(|| format!("{} ({} logical)", snap.cpu_brand, snap.cpu_cores.len()));
    let ram_display = hw
        .map(|h| h.ram_summary.clone())
        .unwrap_or_else(|| format!("{:.1} GB", snap.memory_total as f64 / 1_073_741_824.0));
    let ip_display = hw
        .filter(|h| !h.ipv4_addresses.is_empty())
        .map(|h| h.ipv4_addresses.join(", "))
        .unwrap_or_else(|| "-".into());

    format!(
        r#"<!doctype html>
<html lang="{lang_code}"><head><meta charset="utf-8"><title>MyDevice Health Report — {host}</title>
<style>
body{{font-family:system-ui,-apple-system,sans-serif;background:#0f172a;color:#e2e8f0;margin:0;padding:28px;line-height:1.5}}
.wrap{{max-width:960px;margin:0 auto}}
h1{{margin:0 0 6px;color:#38bdf8;font-size:24px}} .sub{{color:#94a3b8;font-size:13px;margin-bottom:20px}}
.card{{background:#1e293b;border:1px solid #334155;border-radius:12px;padding:18px;margin-bottom:16px}}
h2{{margin:0 0 10px;font-size:15px;color:#f8fafc;border-bottom:1px solid #334155;padding-bottom:6px}}
table{{width:100%;border-collapse:collapse;font-size:13px}}
th,td{{text-align:left;padding:7px 10px;border-bottom:1px solid #334155}}
th{{color:#94a3b8;font-size:11px;text-transform:uppercase}}
.kpi{{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-bottom:16px}}
.kpi div{{background:#1e293b;border:1px solid #334155;border-radius:10px;padding:12px}}
.kpi small{{color:#94a3b8;display:block;font-size:11px}} .kpi strong{{font-size:20px;color:#34d399}}
.badge{{padding:2px 8px;border-radius:99px;font-size:11px;font-weight:700}}
.ok{{background:#064e3b;color:#34d399}} .warning{{background:#78350f;color:#fbbf24}}
.critical{{background:#7f1d1d;color:#f87171}} .unknown{{background:#334155;color:#cbd5e1}}
footer{{text-align:center;color:#64748b;font-size:12px;margin-top:20px}}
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
<tr><th>{th_os}</th><td>{os}</td></tr>
<tr><th>{th_model}</th><td>{model}</td></tr>
<tr><th>CPU</th><td>{cpu_brand}</td></tr>
<tr><th>RAM</th><td>{ram_spec}</td></tr>
<tr><th>GPU</th><td>{gpu}</td></tr>
<tr><th>IPv4</th><td>{ips}</td></tr>
<tr><th>{th_bat}</th><td>{bat}</td></tr>
</table></div>
<div class="card"><h2>{sec_parts}</h2>
<table><thead><tr><th>Mount</th><th>Format</th><th>{th_usage}</th></tr></thead><tbody>{disk_rows}</tbody></table></div>
<div class="card"><h2>{sec_smart}</h2>
<table><thead><tr><th>Model</th><th>{th_type}</th><th>Status</th><th>{th_temp}</th><th>Wear</th></tr></thead><tbody>{smart_rows}</tbody></table></div>
<div class="card"><h2>{sec_temps}</h2>
<table><thead><tr><th>Sensor</th><th>{th_temp}</th></tr></thead><tbody>{temp_rows}</tbody></table></div>
<div class="card"><h2>{sec_audit}</h2>
<table><thead><tr><th>{th_check}</th><th>Status</th><th>Detail</th></tr></thead><tbody>{sec_rows}</tbody></table></div>
<footer>Generated by MyDevice</footer>
</div></body></html>"#,
        lang_code = tr("id", "en"),
        title_h1 = tr("Laporan Kesehatan Perangkat", "Device Health Report"),
        generated_lbl = tr("Dibuat", "Generated"),
        kpi_sec = tr("Skor Keamanan", "Security Score"),
        kpi_ram = tr("RAM Terpakai", "RAM Usage"),
        kpi_procs = tr("Proses Aktif", "Active Processes"),
        sec_specs = tr("Sistem & Spesifikasi Perangkat", "System & Hardware Specifications"),
        th_os = tr("Sistem Operasi", "Operating System"),
        th_model = tr("Model Perangkat", "Device Model"),
        th_bat = tr("Baterai & Profil Daya", "Battery & Power Profile"),
        sec_parts = tr("Storage & Partisi", "Storage & Partitions"),
        th_usage = tr("Penggunaan", "Usage"),
        sec_smart = tr("Kesehatan Disk (S.M.A.R.T.)", "Disk Health (S.M.A.R.T.)"),
        th_type = tr("Tipe", "Type"),
        th_temp = tr("Suhu", "Temp"),
        sec_temps = tr("Sensor Suhu", "Temperature Sensors"),
        sec_audit = tr("Audit Keamanan Sistem", "System Security Audit"),
        th_check = tr("Pemeriksaan", "Check"),
        host = html_escape(&snap.hostname),
        user = html_escape(&snap.username),
        now = html_escape(now_str),
        score = sec.score,
        cpu = snap.cpu_usage,
        ram = snap.memory_percent,
        procs = snap.process_count,
        os = html_escape(&os_display),
        model = html_escape(&model_display),
        cpu_brand = html_escape(&cpu_display),
        ram_spec = html_escape(&ram_display),
        gpu = html_escape(&gpu_text),
        ips = html_escape(&ip_display),
        bat = html_escape(&bat_text),
        disk_rows = if disk_rows.is_empty() {
            tr(
                "<tr><td colspan='3'>Tidak ada partisi terdeteksi</td></tr>",
                "<tr><td colspan='3'>No partitions detected</td></tr>",
            )
            .to_string()
        } else {
            disk_rows
        },
        smart_rows = if smart_rows.is_empty() {
            tr(
                "<tr><td colspan='5'>Data S.M.A.R.T. tidak tersedia</td></tr>",
                "<tr><td colspan='5'>S.M.A.R.T. data unavailable</td></tr>",
            )
            .to_string()
        } else {
            smart_rows
        },
        temp_rows = if temp_rows.is_empty() {
            tr(
                "<tr><td colspan='2'>Sensor suhu tidak tersedia</td></tr>",
                "<tr><td colspan='2'>No temperature sensors available</td></tr>",
            )
            .to_string()
        } else {
            temp_rows
        },
        sec_rows = if sec_rows.is_empty() {
            tr(
                "<tr><td colspan='3'>Belum ada hasil audit keamanan</td></tr>",
                "<tr><td colspan='3'>No security audit checks reported</td></tr>",
            )
            .to_string()
        } else {
            sec_rows
        },
    )
}

pub fn export_health_report(state: &Mutex<MonitorState>) -> Result<String, String> {
    let snap = capture_snapshot(state)?;
    let (hw, battery, disks_health, sec) = std::thread::scope(|s| {
        let h_hw = s.spawn(|| get_hardware_spec().ok());
        let h_bat = s.spawn(|| get_battery_health().ok());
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

    let mut target_dir = resolve_desktop_dir();
    if fs::create_dir_all(&target_dir).is_err() {
        target_dir = home_dir().unwrap_or_else(std::env::temp_dir);
    }
    let report_path = target_dir.join(format!("mydevice-health-report-{}.html", file_stamp));
    let report_path_str = report_path.to_string_lossy().to_string();

    let html = render_health_report_html(
        &snap,
        hw.as_ref(),
        battery.as_ref(),
        &disks_health,
        &sec,
        &now_str,
    );

    fs::write(&report_path, html).map_err(|e| {
        if is_en() {
            format!("Failed to save HTML report: {e}")
        } else {
            format!("Gagal menyimpan laporan HTML: {e}")
        }
    })?;

    // Match Windows `tools.rs` behavior: open the generated report detached and return its path.
    let _ = crate::win_telemetry::shell_execute_open(&report_path_str);

    Ok(report_path_str)
}

// ---------------------------------------------------------------------------
// 10. Open Path in File Manager (`xdg-open`)
// ---------------------------------------------------------------------------

pub fn open_path_in_explorer(path_str: &str) -> Result<String, String> {
    let trimmed = path_str.trim();
    let p = Path::new(trimmed);
    if !p.exists() {
        return Err(if is_en() {
            format!("Path not found: {}", trimmed)
        } else {
            format!("Path tidak ditemukan: {}", trimmed)
        });
    }

    let target_dir = if p.is_dir() {
        p.to_path_buf()
    } else {
        p.parent()
            .filter(|par| !par.as_os_str().is_empty())
            .map(Path::to_path_buf)
            .unwrap_or_else(|| PathBuf::from("."))
    };

    let xdg_open = find_binary("xdg-open").ok_or_else(|| {
        tr(
            "xdg-open tidak ditemukan di sistem ini.",
            "xdg-open was not found on this system.",
        )
        .to_string()
    })?;
    let target_str = target_dir.to_string_lossy().to_string();
    spawn_detached(&xdg_open, &[&target_str]).map_err(|e| {
        if is_en() {
            format!("Failed to open file manager: {e}")
        } else {
            format!("Gagal membuka file manager: {e}")
        }
    })?;

    Ok(tr("File manager dibuka.", "File manager opened.").into())
}

// ---------------------------------------------------------------------------
// 11. Quick Actions
// ---------------------------------------------------------------------------

fn render_battery_report_html(report: &BatteryHealthReport, now_str: &str) -> String {
    let opt_mwh = |v: Option<u64>| {
        v.map(|n| format!("{} mWh", n))
            .unwrap_or_else(|| "-".into())
    };
    let rate_text = if let Some(mw) = report.discharge_rate_mw {
        format!("-{} mW ({:.2} W)", mw, report.power_watts.unwrap_or(0.0))
    } else if let Some(mw) = report.charge_rate_mw {
        format!("+{} mW ({:.2} W)", mw, report.power_watts.unwrap_or(0.0))
    } else {
        "-".to_string()
    };

    format!(
        r#"<!doctype html>
<html lang="{lang_code}"><head><meta charset="utf-8"><title>MyDevice Battery Report</title>
<style>
body{{font-family:system-ui,-apple-system,sans-serif;background:#0f172a;color:#e2e8f0;margin:0;padding:28px;line-height:1.5}}
.wrap{{max-width:720px;margin:0 auto}}
h1{{margin:0 0 6px;color:#34d399;font-size:22px}} .sub{{color:#94a3b8;font-size:13px;margin-bottom:20px}}
.card{{background:#1e293b;border:1px solid #334155;border-radius:12px;padding:18px}}
table{{width:100%;border-collapse:collapse;font-size:13px}}
th,td{{text-align:left;padding:8px 10px;border-bottom:1px solid #334155}}
th{{color:#94a3b8;width:45%}}
footer{{text-align:center;color:#64748b;font-size:12px;margin-top:20px}}
@media print{{body{{background:#fff;color:#0f172a}} .card{{background:#fff;border-color:#cbd5e1}}}}
</style></head><body><div class="wrap">
<h1>MyDevice — {title}</h1>
<div class="sub">{generated}: {now}</div>
<div class="card"><table>
<tr><th>{th_name}</th><td>{name}</td></tr>
<tr><th>Status</th><td>{status} ({charge}%)</td></tr>
<tr><th>{th_health}</th><td>{health}</td></tr>
<tr><th>{th_design}</th><td>{design}</td></tr>
<tr><th>{th_full}</th><td>{full}</td></tr>
<tr><th>{th_rem}</th><td>{rem}</td></tr>
<tr><th>{th_cycles}</th><td>{cycles}</td></tr>
<tr><th>{th_voltage}</th><td>{voltage}</td></tr>
<tr><th>{th_rate}</th><td>{rate}</td></tr>
<tr><th>{th_plan}</th><td>{plan}</td></tr>
</table></div>
<footer>Generated by MyDevice</footer>
</div></body></html>"#,
        lang_code = tr("id", "en"),
        title = tr("Laporan Kesehatan Baterai", "Battery Health Report"),
        generated = tr("Dibuat", "Generated"),
        now = html_escape(now_str),
        th_name = tr("Model Baterai", "Battery Model"),
        th_health = tr("Kesehatan Baterai", "Battery Health"),
        th_design = tr("Kapasitas Desain", "Design Capacity"),
        th_full = tr("Kapasitas Penuh Saat Ini", "Full Charge Capacity"),
        th_rem = tr("Sisa Kapasitas", "Remaining Capacity"),
        th_cycles = tr("Jumlah Siklus", "Cycle Count"),
        th_voltage = tr("Tegangan", "Voltage"),
        th_rate = tr("Laju Daya", "Power Rate"),
        th_plan = tr("Profil Daya Aktif", "Active Power Profile"),
        name = html_escape(&report.name),
        status = html_escape(&report.status),
        charge = report.charge_percent,
        health = html_escape(
            &report
                .health_percent
                .map(|h| format!("{:.1}%", h))
                .unwrap_or_else(|| "N/A".into())
        ),
        design = html_escape(&opt_mwh(report.design_capacity_mwh)),
        full = html_escape(&opt_mwh(report.full_charge_capacity_mwh)),
        rem = html_escape(&opt_mwh(report.remaining_capacity_mwh)),
        cycles = html_escape(
            &report
                .cycle_count
                .map(|c| c.to_string())
                .unwrap_or_else(|| "-".into())
        ),
        voltage = html_escape(
            &report
                .voltage_mv
                .map(|v| format!("{:.2} V ({} mV)", v as f64 / 1000.0, v))
                .unwrap_or_else(|| "-".into())
        ),
        rate = html_escape(&rate_text),
        plan = html_escape(&report.power_plan),
    )
}

fn action_flush_dns() -> Result<ActionResponse, String> {
    if let Some(resolvectl) = find_binary("resolvectl") {
        let out = run_command_with_timeout(&resolvectl, &["flush-caches"], Duration::from_secs(5))
            .map_err(|e| format!("Gagal flush DNS: {e}"))?;
        let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        if out.status.success() {
            return Ok(ActionResponse {
                ok: true,
                message: tr(
                    "Cache DNS berhasil dibersihkan.",
                    "DNS cache flushed successfully.",
                )
                .into(),
                output: if !stdout.is_empty() {
                    Some(stdout)
                } else {
                    None
                },
            });
        }

        let err_lower = format!("{} {}", stdout, stderr).to_ascii_lowercase();
        let is_perm_err = err_lower.contains("permission denied")
            || err_lower.contains("access denied")
            || err_lower.contains("not authorized")
            || err_lower.contains("interactive authentication required");

        if is_perm_err {
            if let Some(pkexec) = find_binary("pkexec") {
                let resolvectl_str = resolvectl.to_string_lossy().to_string();
                if let Ok(elev_out) = crate::system_command(&pkexec)
                    .args([resolvectl_str.as_str(), "flush-caches"])
                    .stdin(Stdio::null())
                    .output()
                {
                    let e_stdout = String::from_utf8_lossy(&elev_out.stdout).trim().to_string();
                    let e_stderr = String::from_utf8_lossy(&elev_out.stderr).trim().to_string();
                    if elev_out.status.success() {
                        return Ok(ActionResponse {
                            ok: true,
                            message: tr(
                                "Cache DNS berhasil dibersihkan.",
                                "DNS cache flushed successfully.",
                            )
                            .into(),
                            output: if !e_stdout.is_empty() {
                                Some(e_stdout)
                            } else {
                                None
                            },
                        });
                    }
                    return Ok(ActionResponse {
                        ok: false,
                        message: tr(
                            "Gagal membersihkan cache DNS.",
                            "Failed to flush DNS cache.",
                        )
                        .into(),
                        output: Some(if !e_stderr.is_empty() { e_stderr } else { e_stdout }),
                    });
                }
            }
        }

        return Ok(ActionResponse {
            ok: false,
            message: tr(
                "Gagal membersihkan cache DNS (pastikan systemd-resolved aktif).",
                "Failed to flush DNS cache (ensure systemd-resolved is active).",
            )
            .into(),
            output: Some(if !stderr.is_empty() { stderr } else { stdout }),
        });
    }

    if let Some(sr) = find_binary("systemd-resolve") {
        let out = run_command_with_timeout(&sr, &["--flush-caches"], Duration::from_secs(5))
            .map_err(|e| format!("Gagal flush DNS: {e}"))?;
        let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        let ok = out.status.success();
        return Ok(ActionResponse {
            ok,
            message: if ok {
                tr(
                    "Cache DNS berhasil dibersihkan.",
                    "DNS cache flushed successfully.",
                )
                .into()
            } else {
                tr(
                    "Gagal membersihkan cache DNS.",
                    "Failed to flush DNS cache.",
                )
                .into()
            },
            output: Some(if !stdout.is_empty() { stdout } else { stderr })
                .filter(|s| !s.is_empty()),
        });
    }

    Ok(ActionResponse {
        ok: false,
        message: tr(
            "resolvectl / systemd-resolved tidak ditemukan di sistem ini.",
            "resolvectl / systemd-resolved was not found on this system.",
        )
        .into(),
        output: None,
    })
}

fn spawn_first_gui_app(
    candidates: &[&str],
    ok_msg: &str,
    missing_msg: &str,
) -> Result<ActionResponse, String> {
    for &name in candidates {
        if let Some(bin) = find_binary(name) {
            spawn_detached(&bin, &[]).map_err(|e| {
                if is_en() {
                    format!("Failed to launch {}: {e}", name)
                } else {
                    format!("Gagal membuka {}: {e}", name)
                }
            })?;
            return Ok(ActionResponse {
                ok: true,
                message: ok_msg.to_string(),
                output: Some(name.to_string()),
            });
        }
    }
    Ok(ActionResponse {
        ok: false,
        message: missing_msg.to_string(),
        output: None,
    })
}

fn build_pkexec_relaunch_args(exe_path: &str, pid: u32, env_pairs: &[(&str, String)]) -> Vec<String> {
    let mut args = Vec::new();
    if !env_pairs.is_empty() {
        args.push("env".to_string());
        for (k, v) in env_pairs {
            args.push(format!("{}={}", k, v));
        }
    }
    args.push(exe_path.to_string());
    args.push("--wait-pid".to_string());
    args.push(pid.to_string());
    args
}

pub fn run_quick_action(action: &str) -> Result<ActionResponse, String> {
    match action {
        "flush_dns" => action_flush_dns(),
        "battery_report" => {
            let report = get_battery_health()?;
            if !report.has_battery {
                return Ok(ActionResponse {
                    ok: false,
                    message: tr(
                        "Tidak ada baterai yang terdeteksi pada perangkat ini.",
                        "No battery detected on this device.",
                    )
                    .into(),
                    output: None,
                });
            }
            let now_str = Local::now().format("%Y-%m-%d %H:%M:%S").to_string();
            let mut target_dir = resolve_desktop_dir();
            if fs::create_dir_all(&target_dir).is_err() {
                target_dir = home_dir().unwrap_or_else(std::env::temp_dir);
            }
            let report_path = target_dir.join("mydevice-battery-report.html");
            let report_path_str = report_path.to_string_lossy().to_string();
            let html = render_battery_report_html(&report, &now_str);
            fs::write(&report_path, html).map_err(|e| {
                if is_en() {
                    format!("Failed to write battery report: {e}")
                } else {
                    format!("Gagal menyimpan laporan baterai: {e}")
                }
            })?;
            let _ = crate::win_telemetry::shell_execute_open(&report_path_str);
            Ok(ActionResponse {
                ok: true,
                message: if is_en() {
                    format!("Battery Report generated and opened: {}", report_path_str)
                } else {
                    format!("Battery Report dibuat dan dibuka: {}", report_path_str)
                },
                output: Some(report_path_str),
            })
        }
        "defender_quick_scan" => Ok(ActionResponse {
            ok: false,
            message: tr(
                "Windows Defender Quick Scan hanya tersedia di Windows.",
                "Windows Defender Quick Scan is only available on Windows.",
            )
            .into(),
            output: None,
        }),
        "open_windows_security" => Ok(ActionResponse {
            ok: false,
            message: tr(
                "Panel Windows Security tidak tersedia di Linux. Gunakan halaman Security di MyDevice.",
                "Windows Security is not available on Linux. Use the Security page in MyDevice.",
            )
            .into(),
            output: None,
        }),
        "open_windows_update" => spawn_first_gui_app(
            &[
                "mintupdate",
                "update-manager",
                "gnome-software",
                "plasma-discover",
                "pamac-manager",
            ],
            tr("Pembaruan Sistem dibuka.", "System Update opened."),
            tr(
                "Manajer pembaruan sistem grafis tidak ditemukan di perangkat ini.",
                "No graphical system update manager was found on this device.",
            ),
        ),
        "open_resource_monitor" | "open_task_manager" => spawn_first_gui_app(
            &[
                "gnome-system-monitor",
                "plasma-systemmonitor",
                "ksysguard",
                "mate-system-monitor",
                "xfce4-taskmanager",
                "lxtask",
            ],
            tr("System Monitor dibuka.", "System Monitor opened."),
            tr(
                "Aplikasi System Monitor tidak ditemukan di perangkat ini.",
                "No System Monitor application was found on this device.",
            ),
        ),
        "restart_as_admin" => {
            let exe = std::env::current_exe().map_err(|e| {
                if is_en() {
                    format!("Failed to get application path: {e}")
                } else {
                    format!("Gagal mendapatkan path aplikasi: {e}")
                }
            })?;
            if !exe.is_file() {
                return Ok(ActionResponse {
                    ok: false,
                    message: tr(
                        "Path executable aplikasi tidak valid.",
                        "Application executable path is invalid.",
                    )
                    .into(),
                    output: None,
                });
            }
            let exe_str = exe.to_string_lossy().to_string();
            if exe_str.is_empty() || exe_str.contains('\0') {
                return Ok(ActionResponse {
                    ok: false,
                    message: tr(
                        "Path executable aplikasi tidak valid.",
                        "Application executable path is invalid.",
                    )
                    .into(),
                    output: None,
                });
            }
            let Some(pkexec) = find_binary("pkexec") else {
                return Ok(ActionResponse {
                    ok: false,
                    message: tr(
                        "pkexec (Polkit) tidak ditemukan di sistem ini.",
                        "pkexec (Polkit) was not found on this system.",
                    )
                    .into(),
                    output: None,
                });
            };

            let mut env_pairs = Vec::new();
            for key in ["DISPLAY", "WAYLAND_DISPLAY", "XAUTHORITY"] {
                if let Ok(val) = std::env::var(key) {
                    if !val.is_empty() && !val.contains('\0') {
                        env_pairs.push((key, val));
                    }
                }
            }
            let args = build_pkexec_relaunch_args(&exe_str, std::process::id(), &env_pairs);
            let arg_refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();

            match spawn_detached(&pkexec, &arg_refs) {
                Ok(()) => Ok(ActionResponse {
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
                    message: if is_en() {
                        format!("Failed to relaunch as Administrator: {}", msg)
                    } else {
                        format!("Gagal membuka ulang sebagai Administrator: {}", msg)
                    },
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

// ---------------------------------------------------------------------------
// Unit tests (pure parsers + read-only probes)
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_lspci_mm_nn_gpus_and_dedupes() {
        let sample = r#"
00:00.0 "Host bridge [0600]" "Advanced Micro Devices, Inc. [AMD] [1022]" "Renoir/Cezanne Root Complex [1630]"
01:00.0 "3D controller [0302]" "NVIDIA Corporation [10de]" "GA106M [GeForce RTX 3060 Mobile / Max-Q] [2520]" -ra1 -p00 "Lenovo [17aa]" "GA106M [3a5d]"
06:00.0 "VGA compatible controller [0300]" "Advanced Micro Devices, Inc. [AMD/ATI] [1002]" "Cezanne [Radeon Vega Series / Radeon Vega Mobile Series] [1638]" -rc5 -p00 "Lenovo [17aa]" "Cezanne [3a5d]"
06:00.1 "VGA compatible controller [0300]" "Advanced Micro Devices, Inc. [AMD/ATI] [1002]" "Cezanne [Radeon Vega Series / Radeon Vega Mobile Series] [1638]"
"#;
        let gpus = parse_lspci_gpus(sample);
        assert_eq!(gpus.len(), 2);
        assert_eq!(gpus[0], "NVIDIA GA106M [GeForce RTX 3060 Mobile / Max-Q]");
        assert_eq!(
            gpus[1],
            "AMD Cezanne [Radeon Vega Series / Radeon Vega Mobile Series]"
        );
    }

    #[test]
    fn parses_os_release_and_ipv4_addresses() {
        let os_rel = "NAME=\"Linux Mint\"\nVERSION=\"22.3 (Zena)\"\nPRETTY_NAME=\"Linux Mint 22.3\"\n";
        assert_eq!(
            parse_os_release_pretty_name(os_rel).as_deref(),
            Some("Linux Mint 22.3")
        );

        let ip_out = "\
1: lo    inet 127.0.0.1/8 scope host lo\\ valid_lft forever
3: wlo1  inet 192.168.8.198/24 brd 192.168.8.255 scope global wlo1\\ valid_lft forever
6: podman1 inet 10.89.0.1/24 brd 10.89.0.255 scope global podman1\\ valid_lft forever
7: docker0 inet 172.17.0.1/16 scope global docker0\\ valid_lft forever
8: wlo1  inet 192.168.8.198/24 scope global wlo1\\ valid_lft forever
";
        assert_eq!(parse_ip_addr_show(ip_out), vec!["192.168.8.198"]);

        // Fallback to container bridge only if no primary interfaces exist
        let virtual_only = "1: lo inet 127.0.0.1/8 scope host lo\n6: docker0 inet 172.17.0.1/16 scope global docker0\n";
        assert_eq!(parse_ip_addr_show(virtual_only), vec!["172.17.0.1"]);
    }

    #[test]
    fn parses_powerprofilesctl_list_variants() {
        let mint_output = "\
  performance:
    CpuDriver:\tamd_pstate
    PlatformDriver:\tplatform_profile
    Degraded:   no

* balanced:
    CpuDriver:\tamd_pstate
    PlatformDriver:\tplatform_profile

  power-saver:
    CpuDriver:\tamd_pstate
    PlatformDriver:\tplatform_profile
";
        let plans = parse_powerprofilesctl_list(mint_output);
        assert_eq!(plans.len(), 3);
        assert_eq!(plans[0].guid, GUID_HIGH_PERF);
        assert_eq!(plans[0].name, "High Performance");
        assert!(!plans[0].is_active);
        assert_eq!(plans[1].guid, GUID_BALANCED);
        assert_eq!(plans[1].name, "Balanced");
        assert!(plans[1].is_active);
        assert_eq!(plans[2].guid, GUID_POWER_SAVER);
        assert_eq!(plans[2].name, "Power Saver");
        assert!(!plans[2].is_active);

        let bullet_output = "• balanced:\n    Driver: placeholder\n* power-saver:\n    Driver: placeholder\n";
        let plans2 = parse_powerprofilesctl_list(bullet_output);
        assert_eq!(plans2.len(), 2);
        assert_eq!(plans2[0].guid, GUID_BALANCED);
        assert!(!plans2[0].is_active);
        assert_eq!(plans2[1].guid, GUID_POWER_SAVER);
        assert!(plans2[1].is_active);
    }

    #[test]
    fn parses_cpufreq_governor_fallback() {
        let plans = parse_cpufreq_governors("performance schedutil powersave", "schedutil");
        assert_eq!(plans.len(), 3);
        assert!(!plans[0].is_active);
        assert!(plans[1].is_active);
        assert!(!plans[2].is_active);

        let pstate = parse_cpufreq_governors("performance powersave", "powersave");
        assert_eq!(pstate.len(), 2);
        assert_eq!(pstate[0].guid, GUID_HIGH_PERF);
        assert!(!pstate[0].is_active);
        assert_eq!(pstate[1].guid, GUID_POWER_SAVER);
        assert!(pstate[1].is_active);
    }

    #[test]
    fn parses_smartctl_json_nvme_ata_and_permission_denied() {
        let nvme_json = r#"{
            "smart_status": { "passed": true },
            "temperature": { "current": 41 },
            "power_on_time": { "hours": 1482 },
            "nvme_smart_health_information_log": {
                "critical_warning": 0,
                "temperature": 41,
                "percentage_used": 4,
                "power_on_hours": 1482,
                "media_errors": 0
            }
        }"#;
        let nvme = parse_smartctl_json(nvme_json, true).expect("nvme json");
        assert_eq!(nvme.health_status, "Healthy");
        assert_eq!(nvme.temperature_c, Some(41));
        assert_eq!(nvme.wear_percent, Some(4));
        assert_eq!(nvme.power_on_hours, Some(1482));
        assert_eq!(nvme.read_errors, Some(0));
        assert_eq!(nvme.write_errors, None);

        let ata_json = r#"{
            "smart_status": { "passed": true },
            "ata_smart_attributes": {
                "table": [
                    { "id": 5, "name": "Reallocated_Sector_Ct", "value": 100, "raw": { "value": 2, "string": "2" } },
                    { "id": 9, "name": "Power_On_Hours", "value": 98, "raw": { "value": 5120, "string": "5120" } },
                    { "id": 194, "name": "Temperature_Celsius", "value": 64, "raw": { "value": 193275789348, "string": "36 (Min/Max 18/45)" } },
                    { "id": 233, "name": "Media_Wearout_Indicator", "value": 91, "raw": { "value": 0, "string": "0" } }
                ]
            }
        }"#;
        let ata = parse_smartctl_json(ata_json, true).expect("ata json");
        assert_eq!(ata.health_status, "Healthy");
        assert_eq!(ata.temperature_c, Some(36));
        assert_eq!(ata.power_on_hours, Some(5120));
        assert_eq!(ata.read_errors, Some(2));
        assert_eq!(ata.wear_percent, Some(9));

        let failing_json = r#"{ "smart_status": { "passed": false }, "temperature": { "current": 58 } }"#;
        let failing = parse_smartctl_json(failing_json, true).expect("failing json");
        assert_eq!(failing.health_status, "Critical");

        let denied_json = r#"{
            "smartctl": {
                "messages": [{ "string": "Smartctl open device: /dev/nvme0n1 failed: Permission denied", "severity": "error" }],
                "exit_status": 2
            }
        }"#;
        let denied = parse_smartctl_json(denied_json, false).expect("denied json");
        assert!(
            denied.health_status.contains("admin") || denied.health_status.contains("Admin"),
            "unexpected status: {}",
            denied.health_status
        );
    }

    #[test]
    fn parses_systemd_inhibit_list_with_spaces_in_who_and_why() {
        let sample = "\
WHO            UID  USER PID   COMM           WHAT                                                     WHY                                       MODE
ModemManager   0    root 1485  ModemManager   sleep                                                    ModemManager needs to reset devices       delay
Brave Origin   1000 zdna 58019 brave          shutdown                                                 Saving browser state                      delay
zdna           1000 zdna 2393  csd-media-keys handle-power-key:handle-suspend-key:handle-hibernate-key Cinnamon handling keypresses              block
ModemManager   0    root 1485  ModemManager   sleep                                                    ModemManager needs to reset devices       delay

4 inhibitors listed.
";
        let entries = parse_systemd_inhibit_list(sample);
        assert_eq!(entries.len(), 3); // duplicate ModemManager skipped

        assert_eq!(entries[0].category, "sleep");
        assert_eq!(entries[0].caller_type, "System");
        assert_eq!(entries[0].name, "ModemManager");
        assert_eq!(entries[0].path, "ModemManager");
        assert_eq!(entries[0].reason, "ModemManager needs to reset devices");

        assert_eq!(entries[1].category, "shutdown");
        assert_eq!(entries[1].caller_type, "User");
        assert_eq!(entries[1].name, "brave");
        assert_eq!(entries[1].path, "Brave Origin");
        assert_eq!(entries[1].reason, "Saving browser state");

        assert_eq!(
            entries[2].category,
            "handle-power-key:handle-suspend-key:handle-hibernate-key"
        );
        assert_eq!(entries[2].name, "csd-media-keys");
        assert_eq!(entries[2].reason, "Cinnamon handling keypresses");

        // Compact unaligned fallback (no header)
        let compact = "My Media Player 1000 alice 4200 vlc sleep:idle Playing video block\n";
        let compact_entries = parse_systemd_inhibit_list(compact);
        assert_eq!(compact_entries.len(), 1);
        assert_eq!(compact_entries[0].path, "My Media Player");
        assert_eq!(compact_entries[0].name, "vlc");
        assert_eq!(compact_entries[0].category, "sleep:idle");
        assert_eq!(compact_entries[0].reason, "Playing video");
    }

    #[test]
    fn parses_battery_sysfs_energy_charge_and_drain_levels() {
        // Lenovo BAT1 style (ACPI hex model_name + energy_* + Charging)
        let charging_raw = BatterySysfsRaw {
            dir_name: "BAT1".into(),
            model_name: Some("0x4C 0x32 0x30 0x43 0x34 0x50 0x43 0x30".into()),
            status: Some("Charging".into()),
            capacity: Some(95),
            energy_full_design: Some(60_000_000),
            energy_full: Some(54_700_000),
            energy_now: Some(52_170_000),
            power_now: Some(7_490_000),
            voltage_now: Some(17_419_000),
            cycle_count: Some(185),
            ..Default::default()
        };
        let rep = parse_battery_sysfs(&charging_raw, "Balanced".into());
        assert!(rep.has_battery);
        assert_eq!(rep.name, "L20C4PC0");
        assert_eq!(rep.status, "Charging");
        assert_eq!(rep.charge_percent, 95);
        assert_eq!(rep.design_capacity_mwh, Some(60_000));
        assert_eq!(rep.full_charge_capacity_mwh, Some(54_700));
        assert_eq!(rep.remaining_capacity_mwh, Some(52_170));
        assert_eq!(rep.health_percent, Some(91.2));
        assert_eq!(rep.cycle_count, Some(185));
        assert_eq!(rep.charge_rate_mw, Some(7490));
        assert_eq!(rep.discharge_rate_mw, None);
        assert_eq!(rep.voltage_mv, Some(17419));
        assert_eq!(rep.power_watts, Some(7.49));
        assert_eq!(rep.drain_level, "charging");

        // Charge_* (µAh) + current_now (µA) fallback while discharging
        let charge_raw = BatterySysfsRaw {
            dir_name: "BAT0".into(),
            model_name: Some("DELL 7V69Y".into()),
            status: Some("Discharging".into()),
            capacity: Some(60),
            charge_full_design: Some(4_000_000),
            charge_full: Some(3_600_000),
            charge_now: Some(2_160_000),
            current_now: Some(1_500_000), // 1.5 A * 15 V = 22.5 W -> heavy
            voltage_now: Some(15_000_000),
            voltage_min_design: Some(15_000_000),
            ..Default::default()
        };
        let heavy = parse_battery_sysfs(&charge_raw, "High Performance".into());
        assert_eq!(heavy.name, "DELL 7V69Y");
        assert_eq!(heavy.design_capacity_mwh, Some(60_000));
        assert_eq!(heavy.full_charge_capacity_mwh, Some(54_000));
        assert_eq!(heavy.health_percent, Some(90.0));
        assert_eq!(heavy.discharge_rate_mw, Some(22_500));
        assert_eq!(heavy.power_watts, Some(22.5));
        assert_eq!(heavy.drain_level, "heavy");

        let mut eco_raw = charge_raw.clone();
        eco_raw.current_now = Some(400_000); // 6.0 W -> eco
        assert_eq!(
            parse_battery_sysfs(&eco_raw, "Power Saver".into()).drain_level,
            "eco"
        );

        let mut normal_raw = charge_raw;
        normal_raw.current_now = Some(800_000); // 12.0 W -> normal
        assert_eq!(
            parse_battery_sysfs(&normal_raw, "Balanced".into()).drain_level,
            "normal"
        );
    }

    #[test]
    fn quotes_desktop_exec_and_checks_autostart_flags() {
        assert_eq!(
            quote_desktop_exec_arg("/opt/My Device/bin/my$dev\"%1"),
            "\"/opt/My Device/bin/my\\$dev\\\"%%1\""
        );
        let entry = build_autostart_desktop_entry("/usr/bin/mydevice");
        assert!(entry.contains("Exec=\"/usr/bin/mydevice\" --minimized"));
        assert!(is_desktop_autostart_enabled(&entry));
        assert!(!is_desktop_autostart_enabled(
            "[Desktop Entry]\nHidden=true\n"
        ));
        assert!(!is_desktop_autostart_enabled(
            "[Desktop Entry]\nX-GNOME-Autostart-enabled=false\n"
        ));
    }

    #[test]
    fn builds_pkexec_relaunch_argv_cleanly() {
        let envs = vec![
            ("DISPLAY", ":0".to_string()),
            ("XAUTHORITY", "/home/u/.Xauthority".to_string()),
        ];
        let args = build_pkexec_relaunch_args("/usr/bin/mydevice", 1234, &envs);
        assert_eq!(
            args,
            vec![
                "env",
                "DISPLAY=:0",
                "XAUTHORITY=/home/u/.Xauthority",
                "/usr/bin/mydevice",
                "--wait-pid",
                "1234"
            ]
        );
    }

    #[test]
    fn renders_escaped_html_reports() {
        let bat = BatteryHealthReport {
            has_battery: true,
            name: "<BAT&1>".into(),
            status: "Charging".into(),
            charge_percent: 80,
            design_capacity_mwh: Some(60_000),
            full_charge_capacity_mwh: Some(54_000),
            health_percent: Some(90.0),
            cycle_count: Some(50),
            power_plan: "Balanced".into(),
            discharge_rate_mw: None,
            charge_rate_mw: Some(7500),
            voltage_mv: Some(16800),
            remaining_capacity_mwh: Some(43_200),
            power_watts: Some(7.5),
            drain_level: "charging".into(),
        };
        let html = render_battery_report_html(&bat, "2026-12-18 18:00:00");
        assert!(html.contains("&lt;BAT&amp;1&gt;"));
        assert!(!html.contains("<BAT&1>"));
        assert!(html.contains("Generated by MyDevice"));

        let snap = SystemSnapshot {
            timestamp: 1700000000,
            hostname: "mint<box>".into(),
            os_version: "Linux Mint 22.3".into(),
            kernel_version: "7.0.0".into(),
            uptime_secs: 3600,
            username: "alice&bob".into(),
            is_admin: false,
            cpu_brand: "AMD Ryzen 7".into(),
            cpu_usage: 12.5,
            cpu_frequency_mhz: 3200,
            cpu_cores: vec![10.0, 15.0],
            physical_cores: 8,
            memory_total: 32 * 1_073_741_824,
            memory_used: 8 * 1_073_741_824,
            memory_available: 24 * 1_073_741_824,
            memory_percent: 25.0,
            swap_total: 0,
            swap_used: 0,
            disks: vec![crate::models::DiskEntry {
                name: "/dev/nvme0n1p2".into(),
                mount_point: "/".into(),
                file_system: "ext4".into(),
                kind: "SSD".into(),
                total_space: 500 * 1_073_741_824,
                available_space: 250 * 1_073_741_824,
                used_space: 250 * 1_073_741_824,
                used_percent: 50.0,
                is_removable: false,
            }],
            disk_read_bytes_per_sec: 0,
            disk_write_bytes_per_sec: 0,
            net_rx_bytes_per_sec: 0,
            net_tx_bytes_per_sec: 0,
            net_total_rx: 0,
            net_total_tx: 0,
            process_count: 180,
            battery: None,
            gpu: None,
            temperatures: vec![crate::models::TempReading {
                label: "k10temp Tctl".into(),
                celsius: 46.5,
            }],
            top_processes: Vec::new(),
        };
        let sec = SecurityAuditReport {
            score: 85,
            is_admin: false,
            checked_at: "2026-12-18 18:00:00".into(),
            checks: vec![crate::models::SecurityCheckItem {
                id: "ufw".into(),
                title: "UFW Firewall".into(),
                status: "ok".into(),
                summary: "Active".into(),
                detail: "Default deny incoming".into(),
            }],
        };
        let full_html = render_health_report_html(&snap, None, Some(&bat), &[], &sec, "2026-12-18 18:00:00");
        assert!(full_html.contains("mint&lt;box&gt;"));
        assert!(full_html.contains("alice&amp;bob"));
        assert!(full_html.contains("k10temp Tctl"));
        assert!(full_html.contains("46.5°C"));
        assert!(full_html.contains("UFW Firewall"));
        assert!(full_html.contains("Generated by MyDevice"));
        assert!(!full_html.contains("BitLocker"));
        assert!(!full_html.contains("Defender"));
        assert!(!full_html.contains("Windows"));
    }

    #[test]
    fn compares_semver_versions_correctly() {
        assert!(parse_semver_tuple("v2.8.1") > parse_semver_tuple("2.8.0"));
        assert!(parse_semver_tuple("V2.10.0") > parse_semver_tuple("2.9.9"));
        assert!(!(parse_semver_tuple("v2.7.0") > parse_semver_tuple("2.8.0")));
        assert_eq!(parse_semver_tuple("v2.8.0"), parse_semver_tuple("2.8.0"));
    }

    #[test]
    fn read_only_host_probes_succeed() {
        let hw = get_hardware_spec().expect("hardware spec");
        assert!(!hw.computer_name.is_empty());
        assert!(!hw.os_name.is_empty());
        assert!(!hw.cpu.is_empty());
        assert!(hw.ram_summary.ends_with(" GB"));

        let disks = get_disk_health().expect("disk health");
        assert!(disks.len() <= 12);

        let plans = get_power_plans().expect("power plans");
        assert!(plans.len() <= 3);

        let bat = get_battery_health().expect("battery health");
        assert!(!bat.power_plan.is_empty());

        let wl = get_wake_locks();
        assert!(!wl.requires_admin);
        assert_eq!(wl.active_count, wl.entries.len());

        assert!(get_privacy_tweaks().is_empty());
        assert!(set_privacy_tweak("telemetry", true).is_err());
        assert!(restore_privacy_defaults().is_err());
        assert!(set_power_plan("not-a-valid-guid").is_err());
        assert!(open_path_in_explorer("/nonexistent/mydevice-path-check-9999").is_err());
        assert!(!run_quick_action("defender_quick_scan").expect("action").ok);
        assert!(!run_quick_action("open_windows_security").expect("action").ok);
        assert!(run_quick_action("totally_unknown_action").is_err());
        let _ = get_autostart_enabled();
    }
}
