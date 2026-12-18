//! Linux implementation of the security, network, and audit backend.
//! Mirrors the Tauri command contract of `security.rs` using native Linux procfs/sysfs
//! and standard system utilities (`ss`, `lsblk`, `ufw`, `systemctl`, `journalctl`, `nmcli`, `ip`).

use crate::i18n::{is_en, tr};
use crate::models::{
    AppBandwidthEntry, FileSecurityReport, FirewallRuleItem, LanDevice, NetworkConnection,
    NetworkDiagnostics, PrivacyAccessEntry, ScheduledTaskItem, SecurityAuditReport,
    SecurityCheckItem, StartupItem, SuspiciousProcess, SystemEventItem, VirusTotalSummary,
};
use crate::monitor::{check_is_admin, is_real_process, MonitorState};
use chrono::{DateTime, Local, TimeZone, Utc};
use md5::Md5;
use serde::Deserialize;
use sha1::Sha1;
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs::{self, File};
use std::io::{ErrorKind, Read};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
use std::os::unix::fs::{MetadataExt, PermissionsExt};
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime};
use sysinfo::{ProcessRefreshKind, ProcessStatus, ProcessesToUpdate, UpdateKind};
use walkdir::WalkDir;

// ---------------------------------------------------------------------------
// Shared helpers: command execution with timeout, PATH lookup, string helpers
// ---------------------------------------------------------------------------

struct CmdOutput {
    success: bool,
    stdout: String,
    stderr: String,
}

fn find_command(name: &str) -> Option<PathBuf> {
    if name.contains('/') {
        let p = PathBuf::from(name);
        return is_executable_file(&p).then_some(p);
    }
    if let Ok(path_var) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path_var) {
            let candidate = dir.join(name);
            if is_executable_file(&candidate) {
                return Some(candidate);
            }
        }
    }
    for fallback in ["/usr/bin", "/usr/sbin", "/bin", "/sbin"] {
        let candidate = Path::new(fallback).join(name);
        if is_executable_file(&candidate) {
            return Some(candidate);
        }
    }
    None
}

fn is_executable_file(path: &Path) -> bool {
    fs::metadata(path)
        .map(|m| m.is_file() && (m.permissions().mode() & 0o111) != 0)
        .unwrap_or(false)
}

/// Runs a fixed-argv command with a hard wall-clock timeout and non-blocking stdout/stderr drains.
/// Forces C message/time locale while keeping UTF-8 CTYPE intact for reliable parsing.
fn run_cmd_timeout(program: &str, args: &[&str], timeout: Duration) -> Option<CmdOutput> {
    let resolved = find_command(program)?;
    let mut cmd = Command::new(resolved);
    cmd.args(args)
        .env("LANGUAGE", "C")
        .env("LC_MESSAGES", "C")
        .env("LC_TIME", "C")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    let mut child = cmd.spawn().ok()?;
    let stdout_pipe = child.stdout.take();
    let stderr_pipe = child.stderr.take();

    let out_handle = std::thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(mut p) = stdout_pipe {
            let _ = p.read_to_end(&mut buf);
        }
        buf
    });
    let err_handle = std::thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(mut p) = stderr_pipe {
            let _ = p.read_to_end(&mut buf);
        }
        buf
    });

    let deadline = Instant::now() + timeout;
    let status = loop {
        match child.try_wait() {
            Ok(Some(st)) => break Some(st),
            Ok(None) => {
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    break None;
                }
                std::thread::sleep(Duration::from_millis(15));
            }
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                break None;
            }
        }
    };

    // Return immediately on timeout so any leaked grandchild pipe cannot stall the caller.
    let status = status?;
    let stdout_bytes = out_handle.join().unwrap_or_default();
    let stderr_bytes = err_handle.join().unwrap_or_default();

    Some(CmdOutput {
        success: status.success(),
        stdout: String::from_utf8_lossy(&stdout_bytes).into_owned(),
        stderr: String::from_utf8_lossy(&stderr_bytes).into_owned(),
    })
}

fn truncate_chars(s: &str, max_chars: usize) -> String {
    if s.chars().count() <= max_chars {
        return s.to_string();
    }
    let prefix: String = s.chars().take(max_chars.saturating_sub(3)).collect();
    format!("{}...", prefix)
}

fn home_dir() -> Option<PathBuf> {
    std::env::var_os("HOME")
        .filter(|h| !h.is_empty())
        .map(PathBuf::from)
}

fn xdg_user_autostart_dir() -> Option<PathBuf> {
    if let Some(cfg) = std::env::var_os("XDG_CONFIG_HOME").filter(|v| !v.is_empty()) {
        return Some(PathBuf::from(cfg).join("autostart"));
    }
    home_dir().map(|h| h.join(".config").join("autostart"))
}

// ---------------------------------------------------------------------------
// 1. Security Audit (`run_security_audit`)
// ---------------------------------------------------------------------------

#[derive(Debug, PartialEq, Eq)]
enum UfwState {
    Active,
    Inactive,
    PermissionDenied,
    Unknown,
}

fn parse_ufw_status_state(stdout: &str, stderr: &str) -> UfwState {
    let combined = format!("{}\n{}", stdout, stderr);
    for line in combined.lines() {
        let lower = line.trim().to_ascii_lowercase();
        if lower.starts_with("status:") {
            let val = lower.trim_start_matches("status:").trim();
            if val.starts_with("active") {
                return UfwState::Active;
            }
            if val.starts_with("inactive") {
                return UfwState::Inactive;
            }
        }
    }
    let lower_all = combined.to_ascii_lowercase();
    if lower_all.contains("need to be root")
        || lower_all.contains("permission denied")
        || lower_all.contains("operation not permitted")
    {
        return UfwState::PermissionDenied;
    }
    UfwState::Unknown
}

fn parse_ufw_conf_enabled(content: &str) -> Option<bool> {
    for line in content.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        if let Some((k, v)) = trimmed.split_once('=') {
            if k.trim().eq_ignore_ascii_case("ENABLED") {
                let val = v.trim().trim_matches('"').trim_matches('\'');
                if val.eq_ignore_ascii_case("yes") || val == "1" || val.eq_ignore_ascii_case("true")
                {
                    return Some(true);
                }
                if val.eq_ignore_ascii_case("no") || val == "0" || val.eq_ignore_ascii_case("false")
                {
                    return Some(false);
                }
            }
        }
    }
    None
}

fn check_firewall_audit(en: bool) -> SecurityCheckItem {
    let title = "Firewall (UFW / nftables)".to_string();

    if let Some(out) = run_cmd_timeout("ufw", &["status"], Duration::from_secs(2)) {
        match parse_ufw_status_state(&out.stdout, &out.stderr) {
            UfwState::Active => {
                let rule_count = parse_ufw_rules(&out.stdout).len();
                return SecurityCheckItem {
                    id: "firewall".into(),
                    title,
                    status: "ok".into(),
                    summary: tr("Firewall UFW aktif", "UFW firewall is active").into(),
                    detail: if en {
                        format!("ufw status: active ({} rule(s) listed).", rule_count)
                    } else {
                        format!("ufw status: aktif ({} aturan terdeteksi).", rule_count)
                    },
                };
            }
            UfwState::PermissionDenied => {
                let conf_enabled = fs::read_to_string("/etc/ufw/ufw.conf")
                    .ok()
                    .and_then(|s| parse_ufw_conf_enabled(&s));
                let svc_active = run_cmd_timeout(
                    "systemctl",
                    &["is-active", "ufw"],
                    Duration::from_secs(2),
                )
                .map(|o| o.stdout.trim() == "active")
                .unwrap_or(false);

                if svc_active && conf_enabled != Some(false) {
                    return SecurityCheckItem {
                        id: "firewall".into(),
                        title,
                        status: "ok".into(),
                        summary: tr(
                            "Firewall UFW aktif (layanan systemd & konfigurasi)",
                            "UFW firewall is active (systemd service & config)",
                        )
                        .into(),
                        detail: if en {
                            format!(
                                "systemctl is-active ufw: active; /etc/ufw/ufw.conf ENABLED={}. Run as root to inspect individual UFW rules.",
                                if conf_enabled == Some(true) { "yes" } else { "unreadable" }
                            )
                        } else {
                            format!(
                                "systemctl is-active ufw: active; /etc/ufw/ufw.conf ENABLED={}. Jalankan sebagai root untuk melihat detail aturan UFW.",
                                if conf_enabled == Some(true) { "yes" } else { "tidak terbaca" }
                            )
                        },
                    };
                }
            }
            UfwState::Inactive | UfwState::Unknown => {}
        }
    }

    if let Some(out) = run_cmd_timeout("systemctl", &["is-active", "firewalld"], Duration::from_secs(2)) {
        if out.stdout.trim() == "active" {
            return SecurityCheckItem {
                id: "firewall".into(),
                title,
                status: "ok".into(),
                summary: tr("Firewall firewalld aktif", "firewalld firewall is active").into(),
                detail: tr(
                    "Layanan systemd firewalld sedang berjalan (active).",
                    "systemd service firewalld is currently active.",
                )
                .into(),
            };
        }
    }

    if let Some(out) = run_cmd_timeout("nft", &["list", "ruleset"], Duration::from_secs(2)) {
        if out.success && !out.stdout.trim().is_empty() && out.stdout.contains("chain ") {
            let count = parse_nft_rules(&out.stdout).len();
            return SecurityCheckItem {
                id: "firewall".into(),
                title,
                status: "ok".into(),
                summary: tr("Aturan nftables aktif", "nftables ruleset is active").into(),
                detail: if en {
                    format!("nft list ruleset returned {} rule(s).", count)
                } else {
                    format!("nft list ruleset menemukan {} aturan aktif.", count)
                },
            };
        }
    }

    if let Some(out) = run_cmd_timeout("systemctl", &["is-active", "nftables"], Duration::from_secs(2)) {
        if out.stdout.trim() == "active" {
            return SecurityCheckItem {
                id: "firewall".into(),
                title,
                status: "ok".into(),
                summary: tr("Layanan nftables aktif", "nftables service is active").into(),
                detail: tr(
                    "systemctl is-active nftables: active.",
                    "systemctl is-active nftables: active.",
                )
                .into(),
            };
        }
    }

    if let Some(out) = run_cmd_timeout("iptables", &["-S"], Duration::from_secs(2)) {
        if out.success {
            let has_policy_or_rules = out.stdout.lines().any(|l| {
                let t = l.trim();
                t.starts_with("-A ")
                    || (t.starts_with("-P INPUT ") && !t.ends_with("ACCEPT"))
                    || (t.starts_with("-P FORWARD ") && !t.ends_with("ACCEPT"))
            });
            if has_policy_or_rules {
                return SecurityCheckItem {
                    id: "firewall".into(),
                    title,
                    status: "ok".into(),
                    summary: tr("Aturan iptables aktif", "iptables rules are active").into(),
                    detail: tr(
                        "iptables -S mendeteksi aturan atau kebijakan filter aktif.",
                        "iptables -S detected active filtering rules or policies.",
                    )
                    .into(),
                };
            }
        }
    }

    SecurityCheckItem {
        id: "firewall".into(),
        title,
        status: "warning".into(),
        summary: tr(
            "Tidak ada firewall aktif terdeteksi",
            "No active firewall detected",
        )
        .into(),
        detail: tr(
            "UFW, firewalld, dan nftables tampak tidak aktif. Pertimbangkan mengaktifkan UFW (sudo ufw enable).",
            "UFW, firewalld, and nftables appear inactive. Consider enabling UFW (sudo ufw enable).",
        )
        .into(),
    }
}

fn check_mac_audit(en: bool) -> SecurityCheckItem {
    let title = "AppArmor / SELinux".to_string();

    let aa_sysfs = fs::read_to_string("/sys/module/apparmor/parameters/enabled")
        .ok()
        .map(|s| s.trim().to_string());
    let aa_cmd_ok = run_cmd_timeout("aa-status", &["--enabled"], Duration::from_secs(2))
        .map(|o| o.success)
        .unwrap_or(false);

    if aa_cmd_ok || matches!(aa_sysfs.as_deref(), Some("Y" | "y" | "1")) {
        return SecurityCheckItem {
            id: "mac".into(),
            title,
            status: "ok".into(),
            summary: tr(
                "AppArmor aktif melindungi sistem",
                "AppArmor is enabled and protecting the system",
            )
            .into(),
            detail: if en {
                format!(
                    "/sys/module/apparmor/parameters/enabled = {}, aa-status --enabled = {}.",
                    aa_sysfs.as_deref().unwrap_or("n/a"),
                    if aa_cmd_ok { "exit code 0 (enabled)" } else { "unavailable" }
                )
            } else {
                format!(
                    "/sys/module/apparmor/parameters/enabled = {}, aa-status --enabled = {}.",
                    aa_sysfs.as_deref().unwrap_or("n/a"),
                    if aa_cmd_ok { "exit code 0 (aktif)" } else { "tidak tersedia" }
                )
            },
        };
    }

    if let Ok(se) = fs::read_to_string("/sys/fs/selinux/enforce") {
        let v = se.trim();
        if v == "1" {
            return SecurityCheckItem {
                id: "mac".into(),
                title,
                status: "ok".into(),
                summary: tr("SELinux aktif (Enforcing)", "SELinux is active (Enforcing)").into(),
                detail: "/sys/fs/selinux/enforce = 1.".into(),
            };
        }
        return SecurityCheckItem {
            id: "mac".into(),
            title,
            status: "warning".into(),
            summary: tr("SELinux dalam mode Permissive", "SELinux is in Permissive mode").into(),
            detail: tr(
                "/sys/fs/selinux/enforce = 0. Kebijakan SELinux hanya mencatat pelanggaran tanpa memblokir.",
                "/sys/fs/selinux/enforce = 0. SELinux logs violations without enforcing blocks.",
            )
            .into(),
        };
    }

    SecurityCheckItem {
        id: "mac".into(),
        title,
        status: "warning".into(),
        summary: tr(
            "AppArmor maupun SELinux tidak aktif",
            "Neither AppArmor nor SELinux is enabled",
        )
        .into(),
        detail: tr(
            "Mandatory Access Control (MAC) membantu membatasi dampak eksploitasi aplikasi.",
            "Mandatory Access Control (MAC) helps contain the impact of compromised applications.",
        )
        .into(),
    }
}

#[derive(Debug, Deserialize)]
struct LsblkRoot {
    #[serde(default)]
    blockdevices: Vec<LsblkNode>,
}

#[derive(Debug, Deserialize)]
struct LsblkNode {
    #[serde(default)]
    name: String,
    #[serde(rename = "type", default)]
    dev_type: String,
    #[serde(default)]
    fstype: Option<String>,
    #[serde(default)]
    mountpoint: Option<String>,
    #[serde(default)]
    mountpoints: Option<Vec<Option<String>>>,
    #[serde(default)]
    model: Option<String>,
    #[serde(default)]
    children: Vec<LsblkNode>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct RootDiskInfo {
    root_device: String,
    root_fstype: String,
    backing_disk: String,
    disk_model: String,
    is_luks: bool,
}

fn node_mounts_root(node: &LsblkNode) -> bool {
    if node.mountpoint.as_deref() == Some("/") {
        return true;
    }
    if let Some(mps) = &node.mountpoints {
        return mps.iter().any(|m| m.as_deref() == Some("/"));
    }
    false
}

fn walk_lsblk_for_root(
    node: &LsblkNode,
    top_disk: Option<(&str, &str)>,
    ancestor_crypt: bool,
) -> Option<RootDiskInfo> {
    let current_disk = if node.dev_type == "disk" {
        Some((
            node.name.as_str(),
            node.model.as_deref().unwrap_or("").trim(),
        ))
    } else {
        top_disk
    };
    let is_crypt = ancestor_crypt
        || node.dev_type.eq_ignore_ascii_case("crypt")
        || node
            .fstype
            .as_deref()
            .map(|f| f.eq_ignore_ascii_case("crypto_LUKS"))
            .unwrap_or(false);

    if node_mounts_root(node) {
        let (disk_name, disk_model) = current_disk.unwrap_or((node.name.as_str(), ""));
        return Some(RootDiskInfo {
            root_device: node.name.clone(),
            root_fstype: node.fstype.clone().unwrap_or_else(|| "unknown".into()),
            backing_disk: disk_name.to_string(),
            disk_model: disk_model.to_string(),
            is_luks: is_crypt,
        });
    }

    for child in &node.children {
        if let Some(found) = walk_lsblk_for_root(child, current_disk, is_crypt) {
            return Some(found);
        }
    }
    None
}

fn inspect_lsblk_root_encryption(json_str: &str) -> Option<RootDiskInfo> {
    let parsed: LsblkRoot = serde_json::from_str(json_str).ok()?;
    for dev in &parsed.blockdevices {
        if let Some(info) = walk_lsblk_for_root(dev, None, false) {
            return Some(info);
        }
    }
    None
}

fn check_disk_encryption_audit(en: bool) -> SecurityCheckItem {
    let title = tr("Enkripsi Disk (LUKS)", "Disk Encryption (LUKS)").to_string();
    let out = run_cmd_timeout(
        "lsblk",
        &["-J", "-o", "NAME,TYPE,FSTYPE,MOUNTPOINT,MODEL"],
        Duration::from_secs(3),
    );
    let Some(info) = out.as_ref().and_then(|o| inspect_lsblk_root_encryption(&o.stdout)) else {
        return SecurityCheckItem {
            id: "disk_encryption".into(),
            title,
            status: "unknown".into(),
            summary: tr(
                "Status enkripsi partisi root tidak dapat dibaca",
                "Unable to determine root partition encryption status",
            )
            .into(),
            detail: tr(
                "Perintah lsblk tidak tersedia atau mount point '/' tidak ditemukan.",
                "lsblk command unavailable or '/' mount point could not be resolved.",
            )
            .into(),
        };
    };

    let disk_label = if info.disk_model.is_empty() {
        info.backing_disk.clone()
    } else {
        format!("{} ({})", info.backing_disk, info.disk_model)
    };

    if info.is_luks {
        SecurityCheckItem {
            id: "disk_encryption".into(),
            title,
            status: "ok".into(),
            summary: tr(
                "Partisi root (/) terenkripsi dengan LUKS",
                "Root partition (/) is encrypted with LUKS",
            )
            .into(),
            detail: if en {
                format!(
                    "Root '{}' ({}) backed by disk {} through a dm-crypt/LUKS layer.",
                    info.root_device, info.root_fstype, disk_label
                )
            } else {
                format!(
                    "Root '{}' ({}) pada disk {} dilindungi lapisan enkripsi dm-crypt/LUKS.",
                    info.root_device, info.root_fstype, disk_label
                )
            },
        }
    } else {
        SecurityCheckItem {
            id: "disk_encryption".into(),
            title,
            status: "warning".into(),
            summary: tr(
                "Partisi root (/) belum terenkripsi LUKS",
                "Root partition (/) is not encrypted with LUKS",
            )
            .into(),
            detail: if en {
                format!(
                    "Root '{}' ({}) on disk {} has no dm-crypt/LUKS layer. Full-disk encryption protects data if the laptop is lost.",
                    info.root_device, info.root_fstype, disk_label
                )
            } else {
                format!(
                    "Root '{}' ({}) pada disk {} tidak memiliki lapisan dm-crypt/LUKS. Enkripsi disk melindungi data jika perangkat hilang.",
                    info.root_device, info.root_fstype, disk_label
                )
            },
        }
    }
}

fn count_apt_upgradable(stdout: &str) -> usize {
    stdout.lines().filter(|l| l.starts_with("Inst ")).count()
}

fn check_system_updates_audit(en: bool) -> SecurityCheckItem {
    let title = tr("Pembaruan Sistem (APT)", "System Updates (APT)").to_string();
    if find_command("apt-get").is_none() {
        return SecurityCheckItem {
            id: "system_updates".into(),
            title,
            status: "unknown".into(),
            summary: tr(
                "Manajer paket APT tidak terpasang",
                "APT package manager is not installed",
            )
            .into(),
            detail: tr(
                "Periksa pembaruan menggunakan manajer paket distro Anda.",
                "Check for updates using your distribution's package manager.",
            )
            .into(),
        };
    }

    let list_age_days: Option<u64> = fs::metadata("/var/lib/apt/lists")
        .ok()
        .and_then(|m| m.modified().ok())
        .and_then(|mt| SystemTime::now().duration_since(mt).ok())
        .map(|d| d.as_secs() / 86_400);
    let lists_fresh = list_age_days.map(|d| d < 7).unwrap_or(false);

    let Some(out) = run_cmd_timeout(
        "apt-get",
        &["-s", "-o", "Debug::NoLocking=true", "upgrade"],
        Duration::from_secs(5),
    ) else {
        return SecurityCheckItem {
            id: "system_updates".into(),
            title,
            status: "unknown".into(),
            summary: tr(
                "Gagal memeriksa daftar pembaruan APT",
                "Failed to check APT upgradable packages",
            )
            .into(),
            detail: tr(
                "Simulasi apt-get upgrade timeout atau tidak dapat dijalankan.",
                "apt-get simulated upgrade timed out or failed to execute.",
            )
            .into(),
        };
    };

    let upgradable = count_apt_upgradable(&out.stdout);
    let age_label = match list_age_days {
        Some(0) => tr("hari ini (< 1 hari)", "today (< 1 day)").to_string(),
        Some(d) => {
            if en {
                format!("{} day(s) ago", d)
            } else {
                format!("{} hari lalu", d)
            }
        }
        None => tr("tidak diketahui", "unknown").to_string(),
    };

    if upgradable == 0 && lists_fresh {
        SecurityCheckItem {
            id: "system_updates".into(),
            title,
            status: "ok".into(),
            summary: tr(
                "Sistem mutakhir (0 paket tertunda)",
                "System is up to date (0 pending updates)",
            )
            .into(),
            detail: if en {
                format!(
                    "apt-get simulated upgrade found 0 upgradable packages. /var/lib/apt/lists refreshed {}.",
                    age_label
                )
            } else {
                format!(
                    "Simulasi apt-get upgrade menemukan 0 paket perlu diperbarui. /var/lib/apt/lists diperbarui {}.",
                    age_label
                )
            },
        }
    } else {
        let summary = if upgradable > 0 && !lists_fresh {
            if en {
                format!("{} package update(s) pending & stale APT lists", upgradable)
            } else {
                format!("{} pembaruan paket tertunda & daftar APT lama", upgradable)
            }
        } else if upgradable > 0 {
            if en {
                format!("{} package update(s) available", upgradable)
            } else {
                format!("{} pembaruan paket tersedia", upgradable)
            }
        } else if en {
            "APT package lists are stale (> 7 days)".to_string()
        } else {
            "Daftar paket APT sudah lama (> 7 hari)".to_string()
        };
        SecurityCheckItem {
            id: "system_updates".into(),
            title,
            status: "warning".into(),
            summary,
            detail: if en {
                format!(
                    "Upgradable packages: {}. /var/lib/apt/lists last updated {}. Run 'sudo apt update && sudo apt upgrade'.",
                    upgradable, age_label
                )
            } else {
                format!(
                    "Paket dapat diperbarui: {}. /var/lib/apt/lists terakhir diperbarui {}. Jalankan 'sudo apt update && sudo apt upgrade'.",
                    upgradable, age_label
                )
            },
        }
    }
}

fn parse_mokutil_sb_state(stdout: &str, stderr: &str) -> Option<bool> {
    let combined = format!("{}\n{}", stdout, stderr).to_ascii_lowercase();
    if combined.contains("secureboot enabled") {
        Some(true)
    } else if combined.contains("secureboot disabled") {
        Some(false)
    } else {
        None
    }
}

fn read_efivar_secure_boot() -> Option<bool> {
    let entries = fs::read_dir("/sys/firmware/efi/efivars").ok()?;
    for entry in entries.flatten() {
        let fname = entry.file_name();
        let name = fname.to_string_lossy();
        if name.starts_with("SecureBoot-") {
            if let Ok(bytes) = fs::read(entry.path()) {
                // EFI variable format: 4-byte attributes header followed by payload byte (1 = enabled, 0 = disabled)
                if bytes.len() >= 5 {
                    return Some(bytes[4] == 1);
                }
            }
        }
    }
    None
}

fn check_secure_boot_audit(en: bool) -> SecurityCheckItem {
    let title = "UEFI Secure Boot".to_string();
    if !Path::new("/sys/firmware/efi").exists() {
        return SecurityCheckItem {
            id: "secure_boot".into(),
            title,
            status: "unknown".into(),
            summary: tr(
                "Mode BIOS Legacy / non-UEFI terdeteksi",
                "Legacy BIOS / non-UEFI mode detected",
            )
            .into(),
            detail: tr(
                "Direktori /sys/firmware/efi tidak ada (sistem berjalan di BIOS legacy atau VM tanpa UEFI).",
                "/sys/firmware/efi is absent (system is running in Legacy BIOS or a non-UEFI VM).",
            )
            .into(),
        };
    }

    let mok_res = run_cmd_timeout("mokutil", &["--sb-state"], Duration::from_secs(2))
        .and_then(|o| parse_mokutil_sb_state(&o.stdout, &o.stderr));
    let state = mok_res.or_else(read_efivar_secure_boot);
    let source = if mok_res.is_some() {
        "mokutil --sb-state"
    } else {
        "/sys/firmware/efi/efivars/SecureBoot-*"
    };

    match state {
        Some(true) => SecurityCheckItem {
            id: "secure_boot".into(),
            title,
            status: "ok".into(),
            summary: tr("UEFI Secure Boot aktif", "UEFI Secure Boot is enabled").into(),
            detail: if en {
                format!("Verified via {}: SecureBoot enabled.", source)
            } else {
                format!("Terverifikasi via {}: SecureBoot aktif.", source)
            },
        },
        Some(false) => SecurityCheckItem {
            id: "secure_boot".into(),
            title,
            status: "warning".into(),
            summary: tr("UEFI Secure Boot nonaktif", "UEFI Secure Boot is disabled").into(),
            detail: if en {
                format!(
                    "Detected via {}: SecureBoot disabled. Enable Secure Boot in UEFI settings if compatible with your drivers.",
                    source
                )
            } else {
                format!(
                    "Terdeteksi via {}: SecureBoot nonaktif. Aktifkan Secure Boot di pengaturan UEFI jika kompatibel dengan driver Anda.",
                    source
                )
            },
        },
        None => SecurityCheckItem {
            id: "secure_boot".into(),
            title,
            status: "unknown".into(),
            summary: tr(
                "Status Secure Boot tidak dapat ditentukan",
                "Unable to determine Secure Boot status",
            )
            .into(),
            detail: tr(
                "mokutil dan variabel EFI SecureBoot tidak dapat dibaca.",
                "Neither mokutil nor EFI SecureBoot variables could be read.",
            )
            .into(),
        },
    }
}

#[derive(Debug, Default, PartialEq, Eq)]
struct SshdSettings {
    permit_root_login: Option<String>,
    password_authentication: Option<String>,
}

fn parse_sshd_config_lines(contents_in_precedence: &[&str]) -> SshdSettings {
    let mut settings = SshdSettings::default();
    for content in contents_in_precedence {
        let mut in_match_block = false;
        for raw_line in content.lines() {
            let line = raw_line.split('#').next().unwrap_or("").trim();
            if line.is_empty() {
                continue;
            }
            let mut parts = line.split_whitespace();
            let Some(key) = parts.next() else {
                continue;
            };
            if key.eq_ignore_ascii_case("Match") {
                in_match_block = true;
                continue;
            }
            if in_match_block {
                continue;
            }
            let Some(val) = parts.next() else {
                continue;
            };
            if key.eq_ignore_ascii_case("PermitRootLogin") && settings.permit_root_login.is_none() {
                settings.permit_root_login = Some(val.to_ascii_lowercase());
            } else if key.eq_ignore_ascii_case("PasswordAuthentication")
                && settings.password_authentication.is_none()
            {
                settings.password_authentication = Some(val.to_ascii_lowercase());
            }
        }
    }
    settings
}

fn check_ssh_hardening_audit(en: bool) -> SecurityCheckItem {
    let title = tr("Keamanan SSH (sshd)", "SSH Hardening (sshd)").to_string();
    let sshd_bin_exists = Path::new("/usr/sbin/sshd").exists() || find_command("sshd").is_some();
    let ssh_active = ["ssh", "sshd"].iter().any(|svc| {
        run_cmd_timeout("systemctl", &["is-active", svc], Duration::from_secs(2))
            .map(|o| o.stdout.trim() == "active")
            .unwrap_or(false)
    });

    if !sshd_bin_exists && !ssh_active {
        return SecurityCheckItem {
            id: "ssh_hardening".into(),
            title,
            status: "ok".into(),
            summary: tr(
                "SSH server tidak terpasang",
                "SSH server not installed",
            )
            .into(),
            detail: tr(
                "Layanan ssh/sshd tidak aktif dan /usr/sbin/sshd tidak ditemukan (tidak ada risiko eksposur SSH).",
                "ssh/sshd service is inactive and /usr/sbin/sshd is absent (no SSH exposure risk).",
            )
            .into(),
        };
    }

    // OpenSSH follows first-match-wins; Ubuntu/Debian sshd_config includes sshd_config.d/*.conf at the top.
    let mut file_contents: Vec<String> = Vec::new();
    let mut dropins: Vec<PathBuf> = fs::read_dir("/etc/ssh/sshd_config.d")
        .ok()
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.extension().and_then(|e| e.to_str()) == Some("conf"))
        .collect();
    dropins.sort();
    for p in dropins {
        if let Ok(c) = fs::read_to_string(&p) {
            file_contents.push(c);
        }
    }
    if let Ok(main_cfg) = fs::read_to_string("/etc/ssh/sshd_config") {
        file_contents.push(main_cfg);
    }

    if file_contents.is_empty() {
        return SecurityCheckItem {
            id: "ssh_hardening".into(),
            title,
            status: "unknown".into(),
            summary: tr(
                "Konfigurasi sshd tidak dapat dibaca",
                "Unable to read sshd configuration",
            )
            .into(),
            detail: tr(
                "sshd terdeteksi tetapi /etc/ssh/sshd_config tidak dapat diakses.",
                "sshd was detected but /etc/ssh/sshd_config could not be read.",
            )
            .into(),
        };
    }

    let refs: Vec<&str> = file_contents.iter().map(|s| s.as_str()).collect();
    let cfg = parse_sshd_config_lines(&refs);
    let root_val = cfg
        .permit_root_login
        .as_deref()
        .unwrap_or("prohibit-password (default)");
    let pass_val = cfg
        .password_authentication
        .as_deref()
        .unwrap_or("yes (default)");

    let root_safe = !matches!(cfg.permit_root_login.as_deref(), Some("yes"));
    let svc_label = if ssh_active {
        tr("aktif", "active")
    } else {
        tr("terpasang (tidak berjalan)", "installed (inactive)")
    };

    if root_safe {
        SecurityCheckItem {
            id: "ssh_hardening".into(),
            title,
            status: "ok".into(),
            summary: tr(
                "Login root SSH dibatasi (key-only / nonaktif)",
                "SSH root login restricted (key-only / disabled)",
            )
            .into(),
            detail: if en {
                format!(
                    "sshd status: {}. PermitRootLogin={}, PasswordAuthentication={}.",
                    svc_label, root_val, pass_val
                )
            } else {
                format!(
                    "Status sshd: {}. PermitRootLogin={}, PasswordAuthentication={}.",
                    svc_label, root_val, pass_val
                )
            },
        }
    } else {
        SecurityCheckItem {
            id: "ssh_hardening".into(),
            title,
            status: "warning".into(),
            summary: tr(
                "PermitRootLogin=yes diizinkan di konfigurasi SSH",
                "PermitRootLogin=yes is allowed in SSH config",
            )
            .into(),
            detail: if en {
                format!(
                    "sshd status: {}. PermitRootLogin={}, PasswordAuthentication={}. Set 'PermitRootLogin no' or 'prohibit-password' in /etc/ssh/sshd_config.",
                    svc_label, root_val, pass_val
                )
            } else {
                format!(
                    "Status sshd: {}. PermitRootLogin={}, PasswordAuthentication={}. Ubah ke 'PermitRootLogin no' atau 'prohibit-password' di /etc/ssh/sshd_config.",
                    svc_label, root_val, pass_val
                )
            },
        }
    }
}

fn read_sysctl_i32(path: &str) -> Option<i32> {
    fs::read_to_string(path).ok()?.trim().parse::<i32>().ok()
}

fn check_kernel_hardening_audit(en: bool) -> SecurityCheckItem {
    let title = tr("Hardening Kernel & Memori", "Kernel & Memory Hardening").to_string();
    let aslr = read_sysctl_i32("/proc/sys/kernel/randomize_va_space");
    let kptr = read_sysctl_i32("/proc/sys/kernel/kptr_restrict");
    let dmesg = read_sysctl_i32("/proc/sys/kernel/dmesg_restrict");

    if aslr.is_none() && kptr.is_none() && dmesg.is_none() {
        return SecurityCheckItem {
            id: "kernel_hardening".into(),
            title,
            status: "unknown".into(),
            summary: tr(
                "Parameter sysctl kernel tidak terbaca",
                "Unable to read kernel sysctl parameters",
            )
            .into(),
            detail: "/proc/sys/kernel/{randomize_va_space,kptr_restrict,dmesg_restrict}".into(),
        };
    }

    let fmt_opt = |v: Option<i32>| v.map(|n| n.to_string()).unwrap_or_else(|| "n/a".into());
    let detail_vals = format!(
        "randomize_va_space={}, kptr_restrict={}, dmesg_restrict={}",
        fmt_opt(aslr),
        fmt_opt(kptr),
        fmt_opt(dmesg)
    );

    let strong = aslr == Some(2)
        && kptr.map(|v| v >= 1).unwrap_or(false)
        && dmesg.map(|v| v >= 1).unwrap_or(false);

    if strong {
        SecurityCheckItem {
            id: "kernel_hardening".into(),
            title,
            status: "ok".into(),
            summary: tr(
                "ASLR penuh & proteksi pointer/dmesg kernel aktif",
                "Full ASLR & kernel pointer/dmesg restrictions enabled",
            )
            .into(),
            detail: format!("{}.", detail_vals),
        }
    } else {
        let mut weak = Vec::new();
        if aslr != Some(2) {
            weak.push("ASLR < 2");
        }
        if !kptr.map(|v| v >= 1).unwrap_or(false) {
            weak.push("kptr_restrict < 1");
        }
        if !dmesg.map(|v| v >= 1).unwrap_or(false) {
            weak.push("dmesg_restrict < 1");
        }
        SecurityCheckItem {
            id: "kernel_hardening".into(),
            title,
            status: "warning".into(),
            summary: if en {
                format!("Some kernel hardening flags are relaxed ({})", weak.join(", "))
            } else {
                format!(
                    "Sebagian proteksi kernel belum maksimal ({})",
                    weak.join(", ")
                )
            },
            detail: if en {
                format!(
                    "{}. Recommended: randomize_va_space=2, kptr_restrict>=1, dmesg_restrict>=1.",
                    detail_vals
                )
            } else {
                format!(
                    "{}. Disarankan: randomize_va_space=2, kptr_restrict>=1, dmesg_restrict>=1.",
                    detail_vals
                )
            },
        }
    }
}

fn check_antivirus_audit(en: bool) -> SecurityCheckItem {
    let title = "Antivirus (ClamAV)".to_string();
    let has_clam = find_command("clamscan").is_some() || find_command("clamd").is_some();
    if !has_clam {
        return SecurityCheckItem {
            id: "antivirus".into(),
            title,
            status: "unknown".into(),
            summary: tr(
                "ClamAV tidak terpasang (opsional di Linux desktop)",
                "ClamAV is not installed (optional on desktop Linux)",
            )
            .into(),
            detail: tr(
                "Linux desktop umumnya mengandalkan AppArmor/SELinux dan paket repositori bertanda tangan GPG; ClamAV opsional untuk memindai file lintas platform.",
                "Desktop Linux commonly relies on AppArmor/SELinux and GPG-signed distro repositories; ClamAV is optional for scanning cross-platform files.",
            )
            .into(),
        };
    }

    let newest_age_days = ["daily.cld", "daily.cvd", "main.cld", "main.cvd"]
        .iter()
        .filter_map(|f| fs::metadata(Path::new("/var/lib/clamav").join(f)).ok())
        .filter_map(|m| m.modified().ok())
        .filter_map(|mt| SystemTime::now().duration_since(mt).ok())
        .map(|d| d.as_secs() / 86_400)
        .min();

    match newest_age_days {
        Some(age) if age <= 7 => SecurityCheckItem {
            id: "antivirus".into(),
            title,
            status: "ok".into(),
            summary: tr(
                "ClamAV terpasang dengan database virus terbaru",
                "ClamAV installed with fresh virus definitions",
            )
            .into(),
            detail: if en {
                format!("/var/lib/clamav signature database age: {} day(s).", age)
            } else {
                format!("Usia database definisi /var/lib/clamav: {} hari.", age)
            },
        },
        Some(age) => SecurityCheckItem {
            id: "antivirus".into(),
            title,
            status: "warning".into(),
            summary: if en {
                format!("ClamAV definitions are {} days old", age)
            } else {
                format!("Definisi ClamAV sudah {} hari lalu", age)
            },
            detail: tr(
                "Jalankan 'sudo freshclam' untuk memperbarui database definisi virus ClamAV.",
                "Run 'sudo freshclam' to update the ClamAV virus signature database.",
            )
            .into(),
        },
        None => SecurityCheckItem {
            id: "antivirus".into(),
            title,
            status: "warning".into(),
            summary: tr(
                "ClamAV terpasang tetapi database definisi tidak ditemukan",
                "ClamAV installed but signature database not found",
            )
            .into(),
            detail: tr(
                "File definisi di /var/lib/clamav tidak ditemukan. Jalankan freshclam.",
                "No signature files found in /var/lib/clamav. Run freshclam.",
            )
            .into(),
        },
    }
}

fn check_suid_audit(en: bool) -> SecurityCheckItem {
    let title = tr(
        "Audit Binary SUID & Path Tulis-Publik",
        "SUID & Writable Path Audit",
    )
    .to_string();

    // Canonicalize standard bin dirs to avoid double counting merged /bin -> /usr/bin symlinks.
    let mut seen_sys_dirs = HashSet::new();
    let mut system_suid_count = 0usize;
    for dir in ["/usr/bin", "/usr/sbin", "/bin", "/sbin"] {
        let canon = fs::canonicalize(dir).unwrap_or_else(|_| PathBuf::from(dir));
        if !seen_sys_dirs.insert(canon.clone()) {
            continue;
        }
        if let Ok(rd) = fs::read_dir(&canon) {
            for entry in rd.flatten() {
                if let Ok(meta) = fs::symlink_metadata(entry.path()) {
                    if meta.is_file() && (meta.mode() & 0o4000) != 0 && meta.uid() == 0 {
                        system_suid_count += 1;
                    }
                }
            }
        }
    }

    // Bounded, timeout-safe walk for unexpected SUID files under /tmp, /var/tmp, /home.
    let start = Instant::now();
    let budget_time = Duration::from_millis(450);
    let max_entries = 4000usize;
    let mut inspected = 0usize;
    let mut unexpected_suid: Vec<String> = Vec::new();

    const SKIP_DIR_NAMES: &[&str] = &[
        ".cache",
        "node_modules",
        ".cargo",
        ".rustup",
        "target",
        ".git",
        ".local",
        ".npm",
        ".venv",
        "venv",
    ];

    'outer: for root in ["/tmp", "/var/tmp", "/home"] {
        if !Path::new(root).exists() {
            continue;
        }
        let walker = WalkDir::new(root)
            .follow_links(false)
            .max_depth(3)
            .into_iter()
            .filter_entry(|e| {
                if e.depth() == 0 {
                    return true;
                }
                if e.file_type().is_dir() {
                    let name = e.file_name().to_string_lossy();
                    return !SKIP_DIR_NAMES.iter().any(|s| name == *s);
                }
                true
            });

        for entry in walker.flatten() {
            inspected += 1;
            if inspected > max_entries || start.elapsed() > budget_time {
                break 'outer;
            }
            if !entry.file_type().is_file() {
                continue;
            }
            if let Ok(meta) = fs::symlink_metadata(entry.path()) {
                if (meta.mode() & 0o4000) != 0 {
                    if unexpected_suid.len() < 5 {
                        unexpected_suid.push(entry.path().to_string_lossy().to_string());
                    }
                }
            }
        }
    }

    if unexpected_suid.is_empty() {
        SecurityCheckItem {
            id: "suid_audit".into(),
            title,
            status: "ok".into(),
            summary: tr(
                "Tidak ada binary SUID di /tmp, /var/tmp, atau /home",
                "No SUID binaries found in /tmp, /var/tmp, or /home",
            )
            .into(),
            detail: if en {
                format!(
                    "Checked writable paths ({} entries scanned); {} standard root SUID binaries in /usr/bin & /usr/sbin.",
                    inspected, system_suid_count
                )
            } else {
                format!(
                    "Path tulis-publik diperiksa ({} entri dipindai); {} binary SUID root standar di /usr/bin & /usr/sbin.",
                    inspected, system_suid_count
                )
            },
        }
    } else {
        SecurityCheckItem {
            id: "suid_audit".into(),
            title,
            status: "warning".into(),
            summary: if en {
                format!(
                    "Found {} unexpected SUID binary(s) in user/temp paths",
                    unexpected_suid.len()
                )
            } else {
                format!(
                    "Ditemukan {} binary SUID tak terduga di folder user/temp",
                    unexpected_suid.len()
                )
            },
            detail: truncate_chars(
                &format!(
                    "{} ({}: {})",
                    unexpected_suid.join(", "),
                    tr("SUID sistem standar", "standard system SUID"),
                    system_suid_count
                ),
                210,
            ),
        }
    }
}

fn parse_ss_tlnp_exposed(stdout: &str) -> Vec<(String, String)> {
    let mut seen = HashSet::new();
    let mut exposed = Vec::new();

    for line in stdout.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let cols: Vec<&str> = trimmed.split_whitespace().collect();
        if cols.len() < 5 {
            continue;
        }
        let (state_col, local_col) =
            if cols[0].eq_ignore_ascii_case("tcp") || cols[0].eq_ignore_ascii_case("tcp6") {
                if cols.len() < 6 {
                    continue;
                }
                (cols[1], cols[4])
            } else {
                (cols[0], cols[3])
            };
        if !state_col.eq_ignore_ascii_case("LISTEN") {
            continue;
        }
        let (host, port) = split_ss_addr_port(local_col);
        let is_wildcard = matches!(host.as_str(), "0.0.0.0" | "*" | "::" | "[::]");
        if !is_wildcard {
            continue;
        }
        let users = parse_ss_users(trimmed);
        let proc_name = users
            .first()
            .map(|(n, _)| n.clone())
            .filter(|n| !n.is_empty())
            .unwrap_or_else(|| "system".into());
        if seen.insert((port.clone(), proc_name.clone())) {
            exposed.push((port, proc_name));
        }
    }

    exposed.sort_by(|a, b| {
        let pa = a.0.parse::<u16>().unwrap_or(u16::MAX);
        let pb = b.0.parse::<u16>().unwrap_or(u16::MAX);
        pa.cmp(&pb).then_with(|| a.1.cmp(&b.1))
    });
    exposed
}

fn check_listening_services_audit(en: bool) -> SecurityCheckItem {
    let title = tr("Layanan & Port Terbuka", "Exposed Listening Services").to_string();
    let Some(out) = run_cmd_timeout("ss", &["-tlnpH"], Duration::from_secs(2)) else {
        return SecurityCheckItem {
            id: "listening_services".into(),
            title,
            status: "unknown".into(),
            summary: tr(
                "Tidak dapat memeriksa port listening (ss tidak tersedia)",
                "Unable to inspect listening ports (ss unavailable)",
            )
            .into(),
            detail: tr(
                "Utilitas iproute2 'ss' diperlukan untuk memeriksa socket jaringan.",
                "iproute2 utility 'ss' is required to inspect network sockets.",
            )
            .into(),
        };
    };

    let exposed = parse_ss_tlnp_exposed(&out.stdout);
    let count = exposed.len();
    let formatted_list: String = exposed
        .iter()
        .map(|(port, proc_name)| format!(":{} ({})", port, proc_name))
        .collect::<Vec<_>>()
        .join(", ");

    if count == 0 {
        SecurityCheckItem {
            id: "listening_services".into(),
            title,
            status: "ok".into(),
            summary: tr(
                "Tidak ada port TCP terbuka di semua antarmuka (0.0.0.0 / ::)",
                "No TCP ports exposed on all interfaces (0.0.0.0 / ::)",
            )
            .into(),
            detail: tr(
                "Semua listener TCP hanya terikat ke antarmuka lokal/tertentu.",
                "All TCP listeners are bound only to loopback or specific interfaces.",
            )
            .into(),
        }
    } else if count <= 5 {
        SecurityCheckItem {
            id: "listening_services".into(),
            title,
            status: "ok".into(),
            summary: if en {
                format!("{} exposed TCP listener(s) on all interfaces", count)
            } else {
                format!("{} listener TCP terbuka di semua antarmuka", count)
            },
            detail: truncate_chars(
                &if en {
                    format!("Exposed: {}", formatted_list)
                } else {
                    format!("Terbuka: {}", formatted_list)
                },
                200,
            ),
        }
    } else {
        SecurityCheckItem {
            id: "listening_services".into(),
            title,
            status: "warning".into(),
            summary: if en {
                format!("{} TCP services listening on all interfaces", count)
            } else {
                format!("{} layanan TCP mendengar di semua antarmuka", count)
            },
            detail: truncate_chars(
                &if en {
                    format!("Exposed ({}): {}", count, formatted_list)
                } else {
                    format!("Terbuka ({}): {}", count, formatted_list)
                },
                200,
            ),
        }
    }
}

fn check_auto_updates_audit(en: bool) -> SecurityCheckItem {
    let title = tr(
        "Pembaruan Otomatis (unattended-upgrades)",
        "Automatic Updates (unattended-upgrades)",
    )
    .to_string();

    let svc_enabled = run_cmd_timeout(
        "systemctl",
        &["is-enabled", "unattended-upgrades"],
        Duration::from_secs(2),
    )
    .map(|o| o.stdout.trim() == "enabled")
    .unwrap_or(false);

    let conf_text = fs::read_to_string("/etc/apt/apt.conf.d/20auto-upgrades").ok();
    let conf_active = conf_text.as_deref().map(|txt| {
        txt.lines().any(|l| {
            let t = l.trim();
            !t.starts_with("//")
                && !t.starts_with('#')
                && (t.contains("Unattended-Upgrade \"1\"")
                    || t.contains("Update-Package-Lists \"1\""))
        })
    });

    if svc_enabled || conf_active == Some(true) {
        SecurityCheckItem {
            id: "auto_updates".into(),
            title,
            status: "ok".into(),
            summary: tr(
                "Pembaruan otomatis APT dikonfigurasi",
                "Automatic APT updates are configured",
            )
            .into(),
            detail: if en {
                format!(
                    "unattended-upgrades service: {}, /etc/apt/apt.conf.d/20auto-upgrades: {}.",
                    if svc_enabled { "enabled" } else { "not enabled" },
                    if conf_active == Some(true) { "configured" } else { "absent" }
                )
            } else {
                format!(
                    "Layanan unattended-upgrades: {}, /etc/apt/apt.conf.d/20auto-upgrades: {}.",
                    if svc_enabled { "aktif" } else { "tidak aktif" },
                    if conf_active == Some(true) { "terkonfigurasi" } else { "tidak ada" }
                )
            },
        }
    } else {
        SecurityCheckItem {
            id: "auto_updates".into(),
            title,
            status: "warning".into(),
            summary: tr(
                "Pembaruan keamanan otomatis belum aktif",
                "Automatic security updates are not enabled",
            )
            .into(),
            detail: tr(
                "unattended-upgrades tidak aktif dan /etc/apt/apt.conf.d/20auto-upgrades tidak dikonfigurasi.",
                "unattended-upgrades is not enabled and /etc/apt/apt.conf.d/20auto-upgrades is not configured.",
            )
            .into(),
        }
    }
}

pub fn run_security_audit() -> SecurityAuditReport {
    let is_admin = check_is_admin();
    let en = is_en();

    // Run slower checks concurrently with fast probes so total audit latency stays near ~1.2s.
    let checks = std::thread::scope(|s| {
        let h_apt = s.spawn(move || check_system_updates_audit(en));
        let h_suid = s.spawn(move || check_suid_audit(en));
        let h_fw = s.spawn(move || check_firewall_audit(en));

        let mac = check_mac_audit(en);
        let disk = check_disk_encryption_audit(en);
        let sb = check_secure_boot_audit(en);
        let ssh = check_ssh_hardening_audit(en);
        let kernel = check_kernel_hardening_audit(en);
        let av = check_antivirus_audit(en);
        let ports = check_listening_services_audit(en);
        let auto_upd = check_auto_updates_audit(en);

        let fw = h_fw.join().unwrap_or_else(|_| check_firewall_audit(en));
        let apt = h_apt.join().unwrap_or_else(|_| check_system_updates_audit(en));
        let suid = h_suid.join().unwrap_or_else(|_| check_suid_audit(en));

        vec![
            fw, mac, disk, apt, sb, ssh, kernel, av, suid, ports, auto_upd,
        ]
    });

    let mut score: i32 = 100;
    for c in &checks {
        match c.status.as_str() {
            "warning" => score -= 15,
            "critical" => score -= 30,
            _ => {}
        }
    }

    SecurityAuditReport {
        score: score.clamp(10, 100) as u8,
        is_admin,
        checked_at: Local::now().format("%H:%M:%S").to_string(),
        checks,
    }
}

// ---------------------------------------------------------------------------
// 2. Startup / Autostart (`list_startup_items`, `remove_startup_item`)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq)]
struct DesktopEntry {
    name: String,
    exec: String,
    hidden: bool,
    no_display: bool,
    gnome_autostart_enabled: bool,
}

fn parse_desktop_entry(content: &str) -> Option<DesktopEntry> {
    let mut in_desktop_entry = false;
    let mut name = String::new();
    let mut exec = String::new();
    let mut hidden = false;
    let mut no_display = false;
    let mut gnome_autostart_enabled = true;

    for raw_line in content.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        if line.starts_with('[') && line.ends_with(']') {
            in_desktop_entry = line == "[Desktop Entry]";
            continue;
        }
        if !in_desktop_entry {
            continue;
        }
        let Some((k, v)) = line.split_once('=') else {
            continue;
        };
        let key = k.trim();
        let val = v.trim();
        if key == "Name" && name.is_empty() {
            name = val.to_string();
        } else if key == "Exec" && exec.is_empty() {
            exec = val.to_string();
        } else if key == "Hidden" {
            hidden = val.eq_ignore_ascii_case("true");
        } else if key == "NoDisplay" {
            no_display = val.eq_ignore_ascii_case("true");
        } else if key.eq_ignore_ascii_case("X-GNOME-Autostart-enabled") {
            gnome_autostart_enabled = !val.eq_ignore_ascii_case("false");
        }
    }

    if exec.is_empty() && !hidden && !no_display && gnome_autostart_enabled {
        return None;
    }

    Some(DesktopEntry {
        name,
        exec,
        hidden,
        no_display,
        gnome_autostart_enabled,
    })
}

fn extract_linux_exe(command: &str) -> Option<PathBuf> {
    let trimmed = command.trim();
    if trimmed.is_empty() {
        return None;
    }
    let first = if let Some(rest) = trimmed.strip_prefix('"') {
        rest.split('"').next()?
    } else if let Some(rest) = trimmed.strip_prefix('\'') {
        rest.split('\'').next()?
    } else {
        trimmed.split_whitespace().next()?
    };
    if first.is_empty() {
        return None;
    }
    let p = Path::new(first);
    if p.is_absolute() && p.is_file() {
        Some(p.to_path_buf())
    } else {
        find_command(first)
    }
}

fn estimate_startup_impact(name: &str, command: &str) -> (String, String) {
    let combined = format!("{} {}", name, command).to_lowercase();
    let heavy_keywords = [
        "discord",
        "steam",
        "teams",
        "spotify",
        "docker",
        "brave",
        "chrome",
        "chromium",
        "firefox",
        "slack",
        "whatsapp",
        "telegram",
        "dropbox",
        "nextcloud",
        "syncthing",
        "insync",
        "electron",
        "obs",
        "vesktop",
        "vivaldi",
        "opera",
    ];
    if heavy_keywords.iter().any(|k| combined.contains(k)) {
        return (
            "High".into(),
            tr(
                "Aplikasi berat / Electron / sinkronisasi latar belakang",
                "Heavy app / Electron / background sync",
            )
            .into(),
        );
    }

    if let Some(exe) = extract_linux_exe(command) {
        if let Ok(meta) = fs::metadata(&exe) {
            let size_mb = meta.len() as f64 / 1_048_576.0;
            if size_mb >= 40.0 {
                return (
                    "High".into(),
                    if is_en() {
                        format!("Large binary ({:.0} MB)", size_mb)
                    } else {
                        format!("Binary besar ({:.0} MB)", size_mb)
                    },
                );
            }
            if size_mb >= 8.0 {
                return (
                    "Medium".into(),
                    if is_en() {
                        format!("Medium binary ({:.1} MB)", size_mb)
                    } else {
                        format!("Binary menengah ({:.1} MB)", size_mb)
                    },
                );
            }
        }
    }

    let medium_keywords = [
        "update",
        "updater",
        "mintupdate",
        "helper",
        "launcher",
        "tray",
        "applet",
        "cloud",
        "daemon",
        "guard",
        "tunnel",
        "watchdog",
        "backup",
        "nvidia",
        "blueman",
        "nm-applet",
        "plank",
        "copyq",
        "remmina",
    ];
    if medium_keywords.iter().any(|k| combined.contains(k)) {
        return (
            "Medium".into(),
            tr("Layanan / updater / applet latar belakang", "Background service / updater / applet")
                .into(),
        );
    }

    (
        "Low".into(),
        tr("Utilitas ringan", "Lightweight utility").into(),
    )
}

pub fn list_startup_items() -> Vec<StartupItem> {
    let mut items: Vec<StartupItem> = Vec::new();
    let mut overridden_basenames: HashSet<String> = HashSet::new();

    let mut dirs: Vec<(PathBuf, &str, bool)> = Vec::new();
    if let Some(user_dir) = xdg_user_autostart_dir() {
        dirs.push((user_dir, "User", true));
    }
    dirs.push((PathBuf::from("/etc/xdg/autostart"), "System", false));

    for (dir, scope, can_delete) in dirs {
        let Ok(rd) = fs::read_dir(&dir) else {
            continue;
        };
        let loc_str = dir.to_string_lossy().to_string();
        for entry in rd.flatten() {
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) != Some("desktop") {
                continue;
            }
            let Some(basename) = path.file_name().map(|n| n.to_string_lossy().to_string()) else {
                continue;
            };
            // XDG Autostart precedence: user entry with same filename overrides system entry
            // (even when the user entry disables it via Hidden=true).
            if scope == "System" && overridden_basenames.contains(&basename) {
                continue;
            }
            if scope == "User" {
                overridden_basenames.insert(basename.clone());
            }

            let Ok(content) = fs::read_to_string(&path) else {
                continue;
            };
            let Some(parsed) = parse_desktop_entry(&content) else {
                continue;
            };
            if parsed.hidden
                || parsed.no_display
                || !parsed.gnome_autostart_enabled
                || parsed.exec.is_empty()
            {
                continue;
            }
            let display_name = if parsed.name.is_empty() {
                path.file_stem()
                    .map(|s| s.to_string_lossy().to_string())
                    .unwrap_or(basename)
            } else {
                parsed.name
            };
            let (impact, impact_reason) = estimate_startup_impact(&display_name, &parsed.exec);
            items.push(StartupItem {
                id: format!("desktop:{}", path.to_string_lossy()),
                name: display_name,
                command: parsed.exec,
                location: loc_str.clone(),
                scope: scope.to_string(),
                can_delete,
                impact,
                impact_reason,
            });
        }
    }

    // Enabled systemd user services
    if let Some(out) = run_cmd_timeout(
        "systemctl",
        &[
            "--user",
            "list-unit-files",
            "--type=service",
            "--state=enabled",
            "--no-legend",
            "--no-pager",
        ],
        Duration::from_secs(2),
    ) {
        if out.success {
            for line in out.stdout.lines() {
                let Some(unit) = line.split_whitespace().next() else {
                    continue;
                };
                if !unit.ends_with(".service") {
                    continue;
                }
                let (mut impact, mut impact_reason) = estimate_startup_impact(unit, unit);
                if impact == "High" {
                    impact = "Medium".into();
                    impact_reason = tr(
                        "Layanan systemd user aktif otomatis",
                        "Auto-started systemd user service",
                    )
                    .into();
                }
                items.push(StartupItem {
                    id: format!("systemd-user:{}", unit),
                    name: unit.to_string(),
                    command: unit.to_string(),
                    location: "~/.config/systemd/user".into(),
                    scope: "User".into(),
                    can_delete: false,
                    impact,
                    impact_reason,
                });
            }
        }
    }

    items.sort_by(|a, b| {
        let rank = |s: &str| match s {
            "High" => 0,
            "Medium" => 1,
            _ => 2,
        };
        rank(&a.impact)
            .cmp(&rank(&b.impact))
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    items
}

fn validate_user_autostart_desktop_path(raw_path: &str, autostart_dir: &Path) -> Result<PathBuf, String> {
    if raw_path.trim().is_empty() {
        return Err(tr("Path startup kosong.", "Startup path is empty.").into());
    }
    let path = Path::new(raw_path);
    if !path.is_absolute() {
        return Err(tr(
            "Path startup harus berupa path absolut.",
            "Startup path must be an absolute path.",
        )
        .into());
    }
    if path
        .components()
        .any(|c| matches!(c, Component::ParentDir))
    {
        return Err(tr(
            "Path startup tidak valid (mengandung '..').",
            "Invalid startup path (contains '..').",
        )
        .into());
    }
    if path.extension().and_then(|e| e.to_str()) != Some("desktop") {
        return Err(tr(
            "Hanya file .desktop autostart user yang dapat dihapus.",
            "Only user autostart .desktop files can be removed.",
        )
        .into());
    }

    let canon_dir = fs::canonicalize(autostart_dir).map_err(|_| {
        tr(
            "Folder autostart user (~/.config/autostart) tidak ditemukan.",
            "User autostart folder (~/.config/autostart) not found.",
        )
        .to_string()
    })?;

    let parent_ok = path
        .parent()
        .and_then(|p| fs::canonicalize(p).ok())
        .map(|p| p == canon_dir)
        .unwrap_or(false);
    if !parent_ok {
        return Err(tr(
            "Hanya item di ~/.config/autostart yang dapat dihapus.",
            "Only entries inside ~/.config/autostart can be removed.",
        )
        .into());
    }

    let canon_target = fs::canonicalize(path).map_err(|_| {
        tr("File startup tidak ditemukan.", "Startup file not found.").to_string()
    })?;

    if !canon_target.starts_with(&canon_dir) || canon_target == canon_dir || !canon_target.is_file() {
        return Err(tr(
            "Target startup berada di luar ~/.config/autostart dan ditolak demi keamanan.",
            "Startup target resolves outside ~/.config/autostart and was rejected for safety.",
        )
        .into());
    }

    Ok(canon_target)
}

pub fn remove_startup_item(id: &str) -> Result<String, String> {
    if let Some(unit) = id.strip_prefix("systemd-user:") {
        let unit_clean = unit.trim();
        return Err(if is_en() {
            format!(
                "Systemd user unit '{}' cannot be deleted directly from here. Disable it in terminal with: systemctl --user disable {}",
                unit_clean, unit_clean
            )
        } else {
            format!(
                "Unit systemd user '{}' tidak dapat dihapus langsung dari sini. Nonaktifkan melalui terminal dengan: systemctl --user disable {}",
                unit_clean, unit_clean
            )
        });
    }

    if let Some(raw_path) = id.strip_prefix("desktop:") {
        let Some(user_dir) = xdg_user_autostart_dir() else {
            return Err(tr(
                "Folder HOME tidak ditemukan untuk menentukan ~/.config/autostart.",
                "HOME directory not found to resolve ~/.config/autostart.",
            )
            .into());
        };
        let target = validate_user_autostart_desktop_path(raw_path, &user_dir)?;
        trash::delete(&target).map_err(|e| {
            if is_en() {
                format!("Failed to move startup file to Trash: {}", e)
            } else {
                format!("Gagal memindahkan file startup ke Trash: {}", e)
            }
        })?;
        return Ok(if is_en() {
            format!("Startup entry '{}' moved to Trash.", target.to_string_lossy())
        } else {
            format!(
                "Entri startup '{}' dipindahkan ke Trash.",
                target.to_string_lossy()
            )
        });
    }

    Err(tr("Tipe item startup tidak dikenali.", "Unrecognized startup item type.").into())
}

// ---------------------------------------------------------------------------
// 3. Network Connections (`list_network_connections`)
// ---------------------------------------------------------------------------

fn strip_iface_zone(host: &str) -> &str {
    host.split('%').next().unwrap_or(host)
}

fn split_ss_addr_port(raw: &str) -> (String, String) {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return (String::new(), "-".into());
    }
    if let Some(rest) = trimmed.strip_prefix('[') {
        if let Some(end_bracket) = rest.find(']') {
            let inner = strip_iface_zone(&rest[..end_bracket]);
            let after = &rest[end_bracket + 1..];
            let port = after
                .rfind(':')
                .map(|i| after[i + 1..].to_string())
                .filter(|p| !p.is_empty())
                .unwrap_or_else(|| "-".into());
            return (format!("[{}]", inner), port);
        }
    }
    if let Some(idx) = trimmed.rfind(':') {
        let host_raw = strip_iface_zone(&trimmed[..idx]);
        let port = trimmed[idx + 1..].to_string();
        let host = if host_raw.contains(':') {
            format!("[{}]", host_raw)
        } else {
            host_raw.to_string()
        };
        return (
            host,
            if port.is_empty() {
                "-".into()
            } else {
                port
            },
        );
    }
    (strip_iface_zone(trimmed).to_string(), "-".into())
}

fn parse_ss_users(line: &str) -> Vec<(String, u32)> {
    let Some(start) = line.find("users:(") else {
        return Vec::new();
    };
    let mut rest = &line[start + "users:(".len()..];
    let mut out: Vec<(String, u32)> = Vec::new();
    let mut seen_pids: HashSet<u32> = HashSet::new();

    while let Some(open) = rest.find("(\"") {
        rest = &rest[open + 2..];
        let Some(end_quote) = rest.find("\",") else {
            break;
        };
        let proc_name = rest[..end_quote].to_string();
        rest = &rest[end_quote + 2..];
        if let Some(pid_pos) = rest.find("pid=") {
            let after_pid = &rest[pid_pos + 4..];
            let digits: String = after_pid
                .chars()
                .take_while(|c| c.is_ascii_digit())
                .collect();
            if let Ok(pid) = digits.parse::<u32>() {
                if seen_pids.insert(pid) {
                    out.push((proc_name, pid));
                }
            }
        }
    }
    out
}

/// Maps `ss` socket state names to the uppercase labels expected by the frontend
/// (`ESTABLISHED`, `LISTENING`, `LISTEN/OPEN` for UDP, `TIME_WAIT`, etc.).
fn map_ss_state(proto: &str, raw_state: &str) -> String {
    let upper = raw_state.trim().to_ascii_uppercase();
    match upper.as_str() {
        "ESTAB" | "ESTABLISHED" => "ESTABLISHED".into(),
        "LISTEN" | "LISTENING" => "LISTENING".into(),
        "UNCONN" => {
            if proto == "UDP" {
                "LISTEN/OPEN".into()
            } else {
                "UNCONN".into()
            }
        }
        "TIME-WAIT" | "TIME_WAIT" => "TIME_WAIT".into(),
        "CLOSE-WAIT" | "CLOSE_WAIT" => "CLOSE_WAIT".into(),
        "SYN-SENT" | "SYN_SENT" => "SYN_SENT".into(),
        "SYN-RECV" | "SYN_RECV" => "SYN_RECV".into(),
        "FIN-WAIT-1" | "FIN_WAIT_1" => "FIN_WAIT_1".into(),
        "FIN-WAIT-2" | "FIN_WAIT_2" => "FIN_WAIT_2".into(),
        "LAST-ACK" | "LAST_ACK" => "LAST_ACK".into(),
        "CLOSING" => "CLOSING".into(),
        other => other.replace('-', "_"),
    }
}

fn parse_ss_tunap(stdout: &str, pid_names: &HashMap<u32, String>) -> Vec<NetworkConnection> {
    let mut conns: Vec<NetworkConnection> = Vec::new();
    let mut seen: HashSet<(String, String, String, String, String, String, u32)> = HashSet::new();

    for line in stdout.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        // Only split the first 6 tokens so spaces inside users:(("Web Content",...)) stay intact.
        let mut iter = trimmed.split_whitespace();
        let (Some(netid), Some(raw_state), Some(_recv_q), Some(_send_q), Some(local), Some(peer)) = (
            iter.next(),
            iter.next(),
            iter.next(),
            iter.next(),
            iter.next(),
            iter.next(),
        ) else {
            continue;
        };

        let proto = if netid.starts_with("tcp") {
            "TCP"
        } else if netid.starts_with("udp") {
            "UDP"
        } else {
            continue;
        };

        let (local_address, local_port) = split_ss_addr_port(local);
        if local_address.is_empty() {
            continue;
        }
        let (remote_address, remote_port) = split_ss_addr_port(peer);
        let state = map_ss_state(proto, raw_state);
        let users = parse_ss_users(trimmed);

        let entries: Vec<(u32, String)> = if users.is_empty() {
            vec![(0, "System".to_string())]
        } else {
            users
                .into_iter()
                .map(|(ss_name, pid)| {
                    let resolved = if !ss_name.is_empty() {
                        ss_name
                    } else if let Some(n) = pid_names.get(&pid) {
                        n.clone()
                    } else {
                        read_proc_comm(pid).unwrap_or_else(|| "System".into())
                    };
                    (pid, resolved)
                })
                .collect()
        };

        for (pid, process_name) in entries {
            let key = (
                proto.to_string(),
                local_address.clone(),
                local_port.clone(),
                remote_address.clone(),
                remote_port.clone(),
                state.clone(),
                pid,
            );
            if seen.insert(key) {
                conns.push(NetworkConnection {
                    protocol: proto.to_string(),
                    local_address: local_address.clone(),
                    local_port: local_port.clone(),
                    remote_address: remote_address.clone(),
                    remote_port: remote_port.clone(),
                    state: state.clone(),
                    pid,
                    process_name,
                });
            }
        }
    }

    conns
}

fn read_proc_comm(pid: u32) -> Option<String> {
    fs::read_to_string(format!("/proc/{}/comm", pid))
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

fn parse_proc_net_hex_addr(hex_addr_port: &str, is_v6: bool) -> Option<(String, String)> {
    let (ip_hex, port_hex) = hex_addr_port.split_once(':')?;
    let port = u16::from_str_radix(port_hex, 16).ok()?;
    let ip_str = if !is_v6 {
        let raw = u32::from_str_radix(ip_hex, 16).ok()?;
        Ipv4Addr::from(raw.to_ne_bytes()).to_string()
    } else {
        if ip_hex.len() != 32 {
            return None;
        }
        let mut bytes = [0u8; 16];
        for i in 0..4 {
            let word = u32::from_str_radix(&ip_hex[i * 8..(i + 1) * 8], 16).ok()?;
            let word_bytes = word.to_ne_bytes();
            bytes[i * 4..i * 4 + 4].copy_from_slice(&word_bytes);
        }
        format!("[{}]", Ipv6Addr::from(bytes))
    };
    Some((ip_str, port.to_string()))
}

fn map_proc_net_state(proto: &str, hex_state: &str) -> String {
    match hex_state.to_ascii_uppercase().as_str() {
        "01" => "ESTABLISHED".into(),
        "02" => "SYN_SENT".into(),
        "03" => "SYN_RECV".into(),
        "04" => "FIN_WAIT_1".into(),
        "05" => "FIN_WAIT_2".into(),
        "06" => "TIME_WAIT".into(),
        "07" => {
            if proto == "UDP" {
                "LISTEN/OPEN".into()
            } else {
                "CLOSE".into()
            }
        }
        "08" => "CLOSE_WAIT".into(),
        "09" => "LAST_ACK".into(),
        "0A" => "LISTENING".into(),
        "0B" => "CLOSING".into(),
        _ => "UNKNOWN".into(),
    }
}

fn build_socket_inode_pid_map() -> HashMap<u64, u32> {
    let mut map = HashMap::new();
    let Ok(proc_dir) = fs::read_dir("/proc") else {
        return map;
    };
    for entry in proc_dir.flatten() {
        let Ok(pid) = entry.file_name().to_string_lossy().parse::<u32>() else {
            continue;
        };
        let fd_dir = entry.path().join("fd");
        let Ok(fds) = fs::read_dir(&fd_dir) else {
            continue;
        };
        for fd in fds.flatten() {
            if let Ok(target) = fs::read_link(fd.path()) {
                let t = target.to_string_lossy();
                if let Some(rest) = t.strip_prefix("socket:[").and_then(|s| s.strip_suffix(']')) {
                    if let Ok(inode) = rest.parse::<u64>() {
                        map.entry(inode).or_insert(pid);
                    }
                }
            }
        }
    }
    map
}

fn list_network_connections_procfs_fallback(
    pid_names: &HashMap<u32, String>,
) -> Vec<NetworkConnection> {
    let inode_map = build_socket_inode_pid_map();
    let mut conns = Vec::new();
    let sources = [
        ("/proc/net/tcp", "TCP", false),
        ("/proc/net/tcp6", "TCP", true),
        ("/proc/net/udp", "UDP", false),
        ("/proc/net/udp6", "UDP", true),
    ];
    for (path, proto, is_v6) in sources {
        let Ok(content) = fs::read_to_string(path) else {
            continue;
        };
        for line in content.lines().skip(1) {
            let cols: Vec<&str> = line.split_whitespace().collect();
            if cols.len() < 10 {
                continue;
            }
            let Some((local_address, local_port)) = parse_proc_net_hex_addr(cols[1], is_v6) else {
                continue;
            };
            let Some((remote_address, remote_port)) = parse_proc_net_hex_addr(cols[2], is_v6)
            else {
                continue;
            };
            let state = map_proc_net_state(proto, cols[3]);
            let inode = cols[9].parse::<u64>().unwrap_or(0);
            let pid = inode_map.get(&inode).copied().unwrap_or(0);
            let process_name = if pid == 0 {
                "System".into()
            } else {
                pid_names
                    .get(&pid)
                    .cloned()
                    .or_else(|| read_proc_comm(pid))
                    .unwrap_or_else(|| "System".into())
            };
            conns.push(NetworkConnection {
                protocol: proto.to_string(),
                local_address,
                local_port,
                remote_address,
                remote_port,
                state,
                pid,
                process_name,
            });
        }
    }
    conns
}

fn snapshot_real_pid_names(state: &Mutex<MonitorState>) -> HashMap<u32, String> {
    let mut map = HashMap::new();
    if let Ok(mut guard) = state.lock() {
        guard.ensure_initialized();
        if guard.last_process_refresh.elapsed().as_secs() >= 2 {
            guard.sys.refresh_processes_specifics(
                ProcessesToUpdate::All,
                true,
                ProcessRefreshKind::nothing().with_exe(UpdateKind::OnlyIfNotSet),
            );
            guard.last_process_refresh = Instant::now();
        }
        for (pid, proc_) in guard.sys.processes() {
            if is_real_process(proc_) {
                map.insert(pid.as_u32(), proc_.name().to_string_lossy().to_string());
            }
        }
    }
    map
}

pub fn list_network_connections(
    state: &Mutex<MonitorState>,
) -> Result<Vec<NetworkConnection>, String> {
    let pid_names = snapshot_real_pid_names(state);

    let mut conns = if let Some(out) =
        run_cmd_timeout("ss", &["-tunapH"], Duration::from_secs(3))
    {
        parse_ss_tunap(&out.stdout, &pid_names)
    } else {
        list_network_connections_procfs_fallback(&pid_names)
    };

    // If over the 400-row cap, prioritize active sockets before truncating, then sort by process name & remote.
    if conns.len() > 400 {
        conns.sort_by(|a, b| {
            let rank = |s: &str| match s {
                "ESTABLISHED" => 0,
                "LISTENING" => 1,
                "LISTEN/OPEN" => 2,
                _ => 3,
            };
            rank(&a.state)
                .cmp(&rank(&b.state))
                .then_with(|| a.process_name.to_lowercase().cmp(&b.process_name.to_lowercase()))
        });
        conns.truncate(400);
    }

    conns.sort_by(|a, b| {
        a.process_name
            .to_lowercase()
            .cmp(&b.process_name.to_lowercase())
            .then_with(|| a.remote_address.cmp(&b.remote_address))
            .then_with(|| a.local_port.cmp(&b.local_port))
    });

    Ok(conns)
}

// ---------------------------------------------------------------------------
// 4. Per-App Bandwidth (`get_app_bandwidth`)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq)]
struct SsTcpSocketInfo {
    remote_ip: String,
    users: Vec<(String, u32)>,
    total_bytes: u64,
}

fn parse_ss_info_bytes(info_line: &str) -> u64 {
    let mut bytes_acked: Option<u64> = None;
    let mut bytes_sent: Option<u64> = None;
    let mut bytes_received: Option<u64> = None;

    for tok in info_line.split_whitespace() {
        if let Some(v) = tok.strip_prefix("bytes_acked:") {
            bytes_acked = v.parse::<u64>().ok();
        } else if let Some(v) = tok.strip_prefix("bytes_sent:") {
            bytes_sent = v.parse::<u64>().ok();
        } else if let Some(v) = tok.strip_prefix("bytes_received:") {
            bytes_received = v.parse::<u64>().ok();
        }
    }

    // Prefer bytes_acked over bytes_sent to avoid double-counting sent traffic.
    let sent = bytes_acked.or(bytes_sent).unwrap_or(0);
    let recv = bytes_received.unwrap_or(0);
    sent.saturating_add(recv)
}

fn parse_ss_tinp(stdout: &str) -> Vec<SsTcpSocketInfo> {
    let mut sockets: Vec<SsTcpSocketInfo> = Vec::new();

    for line in stdout.lines() {
        if line.is_empty() {
            continue;
        }
        let is_detail = line.starts_with('\t') || line.starts_with(' ');
        if is_detail {
            if let Some(last) = sockets.last_mut() {
                last.total_bytes = last.total_bytes.saturating_add(parse_ss_info_bytes(line));
            }
            continue;
        }

        let trimmed = line.trim();
        let cols: Vec<&str> = trimmed.split_whitespace().collect();
        if cols.len() < 5 {
            continue;
        }
        let peer_col =
            if cols[0].eq_ignore_ascii_case("tcp") || cols[0].eq_ignore_ascii_case("tcp6") {
                if cols.len() < 6 {
                    continue;
                }
                cols[5]
            } else {
                cols[4]
            };

        let (remote_ip, _) = split_ss_addr_port(peer_col);
        let users = parse_ss_users(trimmed);
        sockets.push(SsTcpSocketInfo {
            remote_ip,
            users,
            total_bytes: 0,
        });
    }

    sockets
}

struct BandwidthSample {
    total_bytes: u64,
    last_bps: u64,
    sampled_at: Instant,
}

static BANDWIDTH_CACHE: OnceLock<Mutex<HashMap<String, BandwidthSample>>> = OnceLock::new();

fn is_meaningful_remote(addr: &str) -> bool {
    let clean = addr.trim().trim_start_matches('[').trim_end_matches(']');
    !clean.is_empty()
        && clean != "*"
        && clean != "0.0.0.0"
        && clean != "::"
        && clean != "::1"
        && !clean.starts_with("127.")
}

pub fn get_app_bandwidth(state: &Mutex<MonitorState>) -> Result<Vec<AppBandwidthEntry>, String> {
    // Gather sysinfo exe fallback without holding the mutex across `ss`.
    let sys_exe_map: HashMap<u32, (String, String)> = {
        let mut map = HashMap::new();
        if let Ok(mut guard) = state.lock() {
            guard.ensure_initialized();
            for (pid, proc_) in guard.sys.processes() {
                if !is_real_process(proc_) {
                    continue;
                }
                let name = proc_.name().to_string_lossy().to_string();
                let exe = proc_
                    .exe()
                    .map(|p| p.to_string_lossy().to_string())
                    .unwrap_or_default();
                map.insert(pid.as_u32(), (name, exe));
            }
        }
        map
    };

    let sockets = match run_cmd_timeout("ss", &["-tinpH"], Duration::from_secs(3)) {
        Some(out) => parse_ss_tinp(&out.stdout),
        None => Vec::new(),
    };

    struct Agg {
        name: String,
        exe_path: String,
        pids: Vec<u32>,
        pid_set: HashSet<u32>,
        active_connections: usize,
        total_bytes: u64,
        remote_hosts: Vec<String>,
        remote_set: HashSet<String>,
    }

    let mut grouped: HashMap<String, Agg> = HashMap::new();

    for sock in sockets {
        if sock.users.is_empty() {
            continue;
        }
        for (ss_name, pid) in sock.users {
            let display_name = if !ss_name.is_empty() {
                ss_name
            } else if let Some((n, _)) = sys_exe_map.get(&pid) {
                n.clone()
            } else {
                read_proc_comm(pid).unwrap_or_else(|| format!("pid-{}", pid))
            };
            let key = display_name.to_lowercase();
            let exe_path = fs::read_link(format!("/proc/{}/exe", pid))
                .ok()
                .map(|p| p.to_string_lossy().to_string())
                .or_else(|| sys_exe_map.get(&pid).map(|(_, e)| e.clone()))
                .unwrap_or_default();

            let entry = grouped.entry(key).or_insert_with(|| Agg {
                name: display_name,
                exe_path: exe_path.clone(),
                pids: Vec::new(),
                pid_set: HashSet::new(),
                active_connections: 0,
                total_bytes: 0,
                remote_hosts: Vec::new(),
                remote_set: HashSet::new(),
            });

            if entry.exe_path.is_empty() && !exe_path.is_empty() {
                entry.exe_path = exe_path;
            }
            if entry.pid_set.insert(pid) {
                entry.pids.push(pid);
            }
            entry.active_connections += 1;
            entry.total_bytes = entry.total_bytes.saturating_add(sock.total_bytes);

            let clean_remote = sock
                .remote_ip
                .trim_start_matches('[')
                .trim_end_matches(']')
                .to_string();
            if is_meaningful_remote(&clean_remote)
                && entry.remote_hosts.len() < 5
                && entry.remote_set.insert(clean_remote.clone())
            {
                entry.remote_hosts.push(clean_remote);
            }
        }
    }

    let now = Instant::now();
    let cache = BANDWIDTH_CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    let mut results: Vec<AppBandwidthEntry> = Vec::with_capacity(grouped.len());

    if let Ok(mut guard) = cache.lock() {
        guard.retain(|_, v| now.duration_since(v.sampled_at) < Duration::from_secs(60));
        for (key, mut agg) in grouped {
            let bps = match guard.get_mut(&key) {
                Some(prev) => {
                    let elapsed = now.duration_since(prev.sampled_at).as_secs_f64();
                    if elapsed < 0.2 {
                        prev.last_bps
                    } else {
                        let delta = agg.total_bytes.saturating_sub(prev.total_bytes);
                        let computed = (delta as f64 / elapsed) as u64;
                        prev.total_bytes = agg.total_bytes;
                        prev.last_bps = computed;
                        prev.sampled_at = now;
                        computed
                    }
                }
                None => {
                    guard.insert(
                        key,
                        BandwidthSample {
                            total_bytes: agg.total_bytes,
                            last_bps: 0,
                            sampled_at: now,
                        },
                    );
                    0
                }
            };
            agg.pids.sort_unstable();
            results.push(AppBandwidthEntry {
                name: agg.name,
                exe_path: agg.exe_path,
                pids: agg.pids,
                active_connections: agg.active_connections,
                bytes_per_sec: bps,
                total_bytes: agg.total_bytes,
                remote_hosts: agg.remote_hosts,
            });
        }
    } else {
        for (_, mut agg) in grouped {
            agg.pids.sort_unstable();
            results.push(AppBandwidthEntry {
                name: agg.name,
                exe_path: agg.exe_path,
                pids: agg.pids,
                active_connections: agg.active_connections,
                bytes_per_sec: 0,
                total_bytes: agg.total_bytes,
                remote_hosts: agg.remote_hosts,
            });
        }
    }

    results.sort_by(|a, b| {
        b.bytes_per_sec
            .cmp(&a.bytes_per_sec)
            .then_with(|| b.active_connections.cmp(&a.active_connections))
            .then_with(|| b.total_bytes.cmp(&a.total_bytes))
    });
    results.truncate(60);

    Ok(results)
}

// ---------------------------------------------------------------------------
// 5. Suspicious Process Scanner (`scan_suspicious_processes`)
// ---------------------------------------------------------------------------

/// Returns true only for public routable internet IPs (excludes loopback, private RFC1918,
/// link-local, unspecified, broadcast, multicast, CGNAT 100.64.0.0/10, and IPv6 ULA).
fn is_external_ip(addr: &str) -> bool {
    let clean = strip_iface_zone(addr.trim().trim_start_matches('[').trim_end_matches(']'));
    if clean.is_empty() || clean == "*" {
        return false;
    }
    let Ok(ip) = clean.parse::<IpAddr>() else {
        return false;
    };
    is_external_ip_addr(ip)
}

fn is_external_ip_addr(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let oct = v4.octets();
            let is_cgnat = oct[0] == 100 && (oct[1] & 0xC0) == 64;
            let is_this_net = oct[0] == 0;
            !(v4.is_loopback()
                || v4.is_private()
                || v4.is_link_local()
                || v4.is_unspecified()
                || v4.is_broadcast()
                || v4.is_multicast()
                || is_cgnat
                || is_this_net)
        }
        IpAddr::V6(v6) => {
            if let Some(mapped) = v6.to_ipv4_mapped() {
                return is_external_ip_addr(IpAddr::V4(mapped));
            }
            let seg0 = v6.segments()[0];
            let is_ula = (seg0 & 0xfe00) == 0xfc00;
            let is_link_local = (seg0 & 0xffc0) == 0xfe80;
            !(v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                || is_ula
                || is_link_local)
        }
    }
}

fn collect_external_established_pids() -> HashSet<u32> {
    let mut external_pids = HashSet::new();
    let Some(out) = run_cmd_timeout(
        "ss",
        &["-tunpH", "state", "established"],
        Duration::from_secs(3),
    ) else {
        return external_pids;
    };

    for line in out.stdout.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let cols: Vec<&str> = trimmed.split_whitespace().collect();
        if cols.len() < 5 {
            continue;
        }
        // `ss -tunpH state established` omits the State column: Netid Recv-Q Send-Q Local Peer [Process]
        let peer_col = if cols[0].starts_with("tcp") || cols[0].starts_with("udp") {
            cols[4]
        } else {
            cols[3]
        };
        let (remote_ip, _) = split_ss_addr_port(peer_col);
        if is_external_ip(&remote_ip) {
            for (_, pid) in parse_ss_users(trimmed) {
                external_pids.insert(pid);
            }
        }
    }
    external_pids
}

fn read_proc_euid_and_kthread(pid: u32) -> (Option<u32>, bool) {
    let Ok(status) = fs::read_to_string(format!("/proc/{}/status", pid)) else {
        return (None, false);
    };
    let mut euid = None;
    let mut kthread = false;
    for line in status.lines() {
        if let Some(rest) = line.strip_prefix("Uid:") {
            let mut vals = rest.split_whitespace();
            let _real = vals.next();
            if let Some(eff) = vals.next() {
                euid = eff.parse::<u32>().ok();
            }
        } else if let Some(rest) = line.strip_prefix("Kthread:") {
            kthread = rest.trim() == "1";
        }
    }
    if !kthread {
        // Fallback for kernels < 6.4 without Kthread: line in /proc/<pid>/status
        if let Ok(cmdline) = fs::read(format!("/proc/{}/cmdline", pid)) {
            if cmdline.is_empty() {
                if let Ok(stat) = fs::read_to_string(format!("/proc/{}/stat", pid)) {
                    if let Some(rparen) = stat.rfind(')') {
                        let fields: Vec<&str> = stat[rparen + 1..].split_whitespace().collect();
                        // Field index 6 after ')' is flags (PF_KTHREAD = 0x00200000)
                        if let Some(flags) = fields.get(6).and_then(|s| s.parse::<u64>().ok()) {
                            kthread = (flags & 0x0020_0000) != 0;
                        }
                    }
                }
            }
        }
    }
    (euid, kthread)
}

fn is_masquerading_name(proc_name: &str, exe_path: &str) -> bool {
    let clean_exe = exe_path.strip_suffix(" (deleted)").unwrap_or(exe_path);
    let Some(exe_base) = Path::new(clean_exe)
        .file_name()
        .map(|n| n.to_string_lossy().to_ascii_lowercase())
    else {
        return false;
    };
    let comm = proc_name.trim().to_ascii_lowercase();
    if comm.is_empty() || exe_base.is_empty() {
        return false;
    }
    // Linux /proc/<pid>/comm is truncated at 15 chars, so prefix match is normal.
    if comm == exe_base || exe_base.starts_with(&comm) || comm.starts_with(&exe_base) {
        return false;
    }

    let strip_ver = |s: &str| -> String {
        s.trim_end_matches(".bin")
            .trim_end_matches("-bin")
            .trim_end_matches(|c: char| c.is_ascii_digit() || c == '.')
            .to_string()
    };
    let comm_base = strip_ver(&comm);
    let exe_norm = strip_ver(&exe_base);
    if !comm_base.is_empty()
        && !exe_norm.is_empty()
        && (comm_base == exe_norm || exe_norm.starts_with(&comm_base) || comm_base.starts_with(&exe_norm))
    {
        return false;
    }

    // Known interpreters, shells, runtimes, multi-call wrappers, and desktop/browser engines
    // legitimately change argv[0]/prctl(PR_SET_NAME) or execute scripts.
    const KNOWN_WRAPPERS: &[&str] = &[
        "sh",
        "bash",
        "dash",
        "zsh",
        "fish",
        "ash",
        "ksh",
        "csh",
        "tcsh",
        "python",
        "perl",
        "ruby",
        "php",
        "node",
        "nodejs",
        "deno",
        "bun",
        "java",
        "dotnet",
        "mono",
        "electron",
        "busybox",
        "coreutils",
        "env",
        "sudo",
        "su",
        "pkexec",
        "systemd",
        "dbus",
        "flatpak",
        "bwrap",
        "firejail",
        "wine",
        "qemu",
        "conmon",
        "podman",
        "rootlessport",
        "pasta",
        "slirp4netns",
        "docker",
        "containerd",
        "runc",
        "crun",
        "firefox",
        "chrome",
        "chromium",
        "brave",
        "vivaldi",
        "opera",
        "msedge",
        "code",
        "discord",
        "slack",
        "telegram",
        "spotify",
        "steam",
        "webkit",
        "gjs",
        "guile",
        "beam",
        "lua",
        "awk",
        "gawk",
        "mawk",
        "vim",
        "nvim",
        "emacs",
        "cinnamon",
        "gnome",
        "mate",
        "xfce",
        "plasma",
        "kde",
        "xdg-",
        "gvfs",
        "pipewire",
        "wireplumber",
        "pulseaudio",
        "xorg",
        "xwayland",
        "uv",
        "cargo",
        "go",
        "nix",
        "appimage",
        "snap",
        "antigravity",
        "opencode",
        "hermes",
    ];

    if KNOWN_WRAPPERS
        .iter()
        .any(|w| exe_base == *w || exe_base.starts_with(w))
    {
        return false;
    }

    // Standard installed apps in system/opt dirs using friendly multi-word prctl names (e.g. "Web Content")
    // or multiarch toolchains (e.g. "g++" -> "/usr/bin/x86_64-linux-gnu-g++-13").
    if clean_exe.starts_with("/usr/")
        || clean_exe.starts_with("/opt/")
        || clean_exe.starts_with("/lib/")
        || clean_exe.starts_with("/snap/")
    {
        if comm.contains(' ') || (comm.len() >= 3 && exe_base.contains(&comm)) {
            return false;
        }
    }

    // Shared 4-char prefix (e.g. "nm-applet" vs "nm-connection", "mintupdate" vs "mint-...")
    let common_prefix = comm
        .chars()
        .zip(exe_base.chars())
        .take_while(|(a, b)| a == b)
        .count();
    if common_prefix >= 4 {
        return false;
    }

    true
}

fn classify_linux_binary_signature(path: &str) -> String {
    let clean = path.strip_suffix(" (deleted)").unwrap_or(path);
    if !clean.is_empty() {
        if let Ok(mut f) = File::open(clean) {
            let mut magic = [0u8; 4];
            if f.read_exact(&mut magic).is_ok() && &magic == b"\x7fELF" {
                return tr(
                    "ELF (tanpa tanda tangan/Code Signing)",
                    "ELF (no code signature)",
                )
                .to_string();
            }
        }
    }
    tr("Script/tidak dikenal", "Script/unknown").to_string()
}

pub fn scan_suspicious_processes(
    state: &Mutex<MonitorState>,
) -> Result<Vec<SuspiciousProcess>, String> {
    let external_pids = collect_external_established_pids();

    let procs: Vec<(u32, Option<u32>, String, ProcessStatus)> = {
        let mut guard = state
            .lock()
            .map_err(|_| tr("Gagal mengunci state monitor.", "Failed to lock monitor state.").to_string())?;
        guard.ensure_initialized();
        guard.sys.refresh_processes_specifics(
            ProcessesToUpdate::All,
            true,
            ProcessRefreshKind::nothing().with_exe(UpdateKind::OnlyIfNotSet),
        );
        guard.last_process_refresh = Instant::now();

        guard
            .sys
            .processes()
            .iter()
            .filter(|(_, p)| is_real_process(p))
            .map(|(pid, p)| {
                (
                    pid.as_u32(),
                    p.parent().map(|pp| pp.as_u32()),
                    p.name().to_string_lossy().to_string(),
                    p.status(),
                )
            })
            .collect()
    };

    const MINER_KEYWORDS: &[&str] = &[
        "xmrig",
        "minerd",
        "cpuminer",
        "kinsing",
        "kdevtmpfsi",
        "nanominer",
        "ethminer",
    ];

    let mut results: Vec<SuspiciousProcess> = Vec::new();
    let en = is_en();

    for (pid, ppid, name, status) in procs {
        if pid <= 2 || ppid == Some(2) || matches!(status, ProcessStatus::Zombie | ProcessStatus::Dead)
        {
            continue;
        }
        let (euid, is_kthread) = read_proc_euid_and_kthread(pid);
        if is_kthread {
            continue;
        }

        let (exe_path, exe_permission_denied) = match fs::read_link(format!("/proc/{}/exe", pid)) {
            Ok(p) => (p.to_string_lossy().to_string(), false),
            Err(e) if e.kind() == ErrorKind::PermissionDenied => (String::new(), true),
            Err(_) => (String::new(), false),
        };

        let has_ext = external_pids.contains(&pid);
        let mut reasons: Vec<String> = Vec::new();
        let mut high_risk = false;

        let lower_name = name.to_ascii_lowercase();
        let is_hidden_name = name.starts_with('.');
        let is_miner = MINER_KEYWORDS.iter().any(|k| lower_name.contains(k));
        if is_hidden_name {
            high_risk = true;
            reasons.push(
                tr(
                    "Nama proses diawali titik (teknik menyembunyikan proses)",
                    "Process name starts with a dot (process hiding technique)",
                )
                .into(),
            );
        }
        if is_miner {
            high_risk = true;
            reasons.push(
                tr(
                    "Nama proses cocok dengan kata kunci cryptominer dikenal",
                    "Process name matches a known cryptominer keyword",
                )
                .into(),
            );
        }

        if !exe_path.is_empty() {
            let is_risky_dir = exe_path.starts_with("/tmp/")
                || exe_path.starts_with("/var/tmp/")
                || exe_path.starts_with("/dev/shm/")
                || exe_path.starts_with("/run/user/");
            if is_risky_dir {
                if has_ext {
                    high_risk = true;
                }
                reasons.push(
                    tr(
                        "Berjalan dari direktori sementara/volatile (/tmp, /var/tmp, /dev/shm, atau /run/user)",
                        "Executing from a temporary/volatile directory (/tmp, /var/tmp, /dev/shm, or /run/user)",
                    )
                    .into(),
                );
            }

            let is_deleted = exe_path.ends_with(" (deleted)");
            if is_deleted {
                reasons.push(
                    tr(
                        "Executable telah dihapus dari disk saat proses masih berjalan (deleted)",
                        "Executable was deleted from disk while still running (deleted)",
                    )
                    .into(),
                );
            }

            if is_masquerading_name(&name, &exe_path) {
                reasons.push(if en {
                    format!(
                        "Process name '{}' differs from executable filename '{}'",
                        name, exe_path
                    )
                } else {
                    format!(
                        "Nama proses '{}' berbeda dari nama file executable '{}'",
                        name, exe_path
                    )
                });
            }

            if !is_deleted {
                // Follow `/proc/<pid>/exe` directly so binaries inside container/Flatpak mount namespaces
                // are inspected in their own namespace rather than falsely flagged as missing on the host.
                let proc_exe_link = format!("/proc/{}/exe", pid);
                match fs::metadata(&proc_exe_link) {
                    Ok(meta) => {
                        if euid == Some(0) && meta.uid() != 0 {
                            reasons.push(
                                tr(
                                    "Proses berjalan sebagai root tetapi executable bukan milik root",
                                    "Process runs as root while executable is not owned by root",
                                )
                                .into(),
                            );
                        }
                    }
                    Err(e) if e.kind() == ErrorKind::NotFound => {
                        reasons.push(
                            tr(
                                "File executable tidak lagi ditemukan di disk",
                                "Executable file is missing on disk",
                            )
                            .into(),
                        );
                    }
                    Err(_) => {}
                }
            }
        } else if !exe_permission_denied {
            // Only flag missing exe path when we actually had permission to inspect /proc/<pid>/exe
            // and the process has a non-empty cmdline (genuinely user-space, not a short-lived exit race).
            let has_cmdline = fs::read(format!("/proc/{}/cmdline", pid))
                .map(|b| !b.is_empty())
                .unwrap_or(false);
            if has_cmdline {
                reasons.push(
                    tr(
                        "Proses user-space tidak memiliki path executable (/proc/<pid>/exe kosong)",
                        "User-space process has an empty executable path (/proc/<pid>/exe)",
                    )
                    .into(),
                );
            }
        }

        if !reasons.is_empty() {
            if has_ext {
                reasons.push(
                    tr(
                        "Memiliki koneksi aktif ke alamat IP publik eksternal",
                        "Has an active connection to an external public IP address",
                    )
                    .into(),
                );
            }
            let signature_status = classify_linux_binary_signature(&exe_path);
            results.push(SuspiciousProcess {
                pid,
                name,
                exe_path,
                risk_level: if high_risk { "high" } else { "medium" }.to_string(),
                reasons,
                signature_status,
                has_external_connection: has_ext,
            });
        }
    }

    results.sort_by(|a, b| {
        let rank = |r: &str| if r == "high" { 0 } else { 1 };
        rank(&a.risk_level)
            .cmp(&rank(&b.risk_level))
            .then_with(|| b.has_external_connection.cmp(&a.has_external_connection))
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    results.truncate(40);
    Ok(results)
}

// ---------------------------------------------------------------------------
// 6. Scheduled Tasks (`list_scheduled_tasks`)
// ---------------------------------------------------------------------------

fn parse_systemctl_timers(stdout: &str) -> Vec<(String, String)> {
    let mut timers = Vec::new();
    for raw_line in stdout.lines() {
        let line = raw_line
            .trim()
            .trim_start_matches(['●', '*', '×'])
            .trim();
        if line.is_empty() {
            continue;
        }
        let tokens: Vec<&str> = line.split_whitespace().collect();
        if tokens.is_empty() {
            continue;
        }
        // Parse from the right because date columns contain spaces (or 'n/a' / '-').
        if let Some(timer_idx) = tokens.iter().rposition(|t| t.ends_with(".timer")) {
            let unit = tokens[timer_idx].to_string();
            let activates = tokens
                .get(timer_idx + 1)
                .copied()
                .filter(|s| *s != "-")
                .unwrap_or("-")
                .to_string();
            timers.push((unit, activates));
        }
    }
    timers
}

#[derive(Debug, Default)]
struct TimerUnitMeta {
    fragment_path: String,
    unit_file_state: String,
    description: String,
}

fn parse_systemctl_show_batch(stdout: &str) -> HashMap<String, TimerUnitMeta> {
    let mut map = HashMap::new();
    let mut cur_id = String::new();
    let mut cur_meta = TimerUnitMeta::default();

    let flush = |id: &mut String, meta: &mut TimerUnitMeta, map: &mut HashMap<String, TimerUnitMeta>| {
        if !id.is_empty() {
            map.insert(std::mem::take(id), std::mem::take(meta));
        }
    };

    for line in stdout.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            flush(&mut cur_id, &mut cur_meta, &mut map);
            continue;
        }
        if let Some((k, v)) = trimmed.split_once('=') {
            match k {
                "Id" => cur_id = v.to_string(),
                "FragmentPath" => cur_meta.fragment_path = v.to_string(),
                "UnitFileState" => cur_meta.unit_file_state = v.to_string(),
                "Description" => cur_meta.description = v.to_string(),
                _ => {}
            }
        }
    }
    flush(&mut cur_id, &mut cur_meta, &mut map);
    map
}

fn collect_systemd_timers(user_scope: bool, cap: usize) -> Option<Vec<ScheduledTaskItem>> {
    let args: Vec<&str> = if user_scope {
        vec!["--user", "list-timers", "--all", "--no-pager", "--no-legend"]
    } else {
        vec!["list-timers", "--all", "--no-pager", "--no-legend"]
    };
    let out = run_cmd_timeout("systemctl", &args, Duration::from_secs(3))?;
    if !out.success {
        return None;
    }

    let mut pairs = parse_systemctl_timers(&out.stdout);
    pairs.truncate(cap);
    if pairs.is_empty() {
        return Some(Vec::new());
    }

    // Batch `systemctl show` for all timer units in a single subprocess call.
    let mut show_args: Vec<&str> = Vec::with_capacity(pairs.len() + 5);
    if user_scope {
        show_args.push("--user");
    }
    show_args.push("show");
    for (unit, _) in &pairs {
        show_args.push(unit.as_str());
    }
    show_args.extend(["-p", "Id,FragmentPath,UnitFileState,Description", "--no-pager"]);

    let meta_map = run_cmd_timeout("systemctl", &show_args, Duration::from_secs(3))
        .filter(|o| o.success)
        .map(|o| parse_systemctl_show_batch(&o.stdout))
        .unwrap_or_default();

    let default_path = if user_scope {
        "~/.config/systemd/user"
    } else {
        "/lib/systemd/system"
    };

    let items = pairs
        .into_iter()
        .map(|(unit, activates)| {
            let meta = meta_map.get(&unit);
            let fragment = meta
                .map(|m| m.fragment_path.as_str())
                .filter(|s| !s.is_empty())
                .unwrap_or(default_path)
                .to_string();
            let ustate = meta
                .map(|m| m.unit_file_state.as_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            let state = if matches!(
                ustate.as_str(),
                "enabled" | "enabled-runtime" | "static" | "generated" | "indirect" | ""
            ) {
                "Active"
            } else {
                "Inactive"
            };
            let description = meta
                .map(|m| m.description.clone())
                .unwrap_or_default();

            ScheduledTaskItem {
                name: unit,
                task_path: fragment,
                state: state.to_string(),
                execute: activates,
                arguments: description,
                author: "systemd".into(),
            }
        })
        .collect();

    Some(items)
}

fn parse_crontab_lines(
    content: &str,
    has_user_field: bool,
    source_name: &str,
    task_path: &str,
) -> Vec<ScheduledTaskItem> {
    let mut items = Vec::new();
    for raw_line in content.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        // Skip environment assignments like SHELL=/bin/sh or PATH=...
        if let Some(first_tok) = line.split_whitespace().next() {
            if first_tok.contains('=') && !first_tok.starts_with('@') {
                continue;
            }
        }

        let (schedule, command) = if line.starts_with('@') {
            let tokens_needed = if has_user_field { 2 } else { 1 };
            let mut parts = line.split_whitespace();
            let Some(sched) = parts.next() else {
                continue;
            };
            if tokens_needed == 2 && parts.next().is_none() {
                continue;
            }
            let cmd = parts.collect::<Vec<_>>().join(" ");
            (sched.to_string(), cmd)
        } else {
            let mut parts = line.split_whitespace();
            let mut sched_parts = Vec::with_capacity(5);
            for _ in 0..5 {
                if let Some(tok) = parts.next() {
                    sched_parts.push(tok);
                }
            }
            if sched_parts.len() < 5 {
                continue;
            }
            if has_user_field && parts.next().is_none() {
                continue;
            }
            let cmd = parts.collect::<Vec<_>>().join(" ");
            (sched_parts.join(" "), cmd)
        };

        if command.is_empty() {
            continue;
        }
        items.push(ScheduledTaskItem {
            name: format!("cron:{}", source_name),
            task_path: task_path.to_string(),
            state: "Active".into(),
            execute: command,
            arguments: schedule,
            author: "cron".into(),
        });
    }
    items
}

pub fn list_scheduled_tasks() -> Result<Vec<ScheduledTaskItem>, String> {
    let mut tasks: Vec<ScheduledTaskItem> = Vec::new();
    let mut any_source_ok = false;

    if let Some(sys_timers) = collect_systemd_timers(false, 60) {
        any_source_ok = true;
        tasks.extend(sys_timers);
    }

    if let Some(user_timers) = collect_systemd_timers(true, 30) {
        any_source_ok = true;
        tasks.extend(user_timers);
    }

    if let Some(out) = run_cmd_timeout("crontab", &["-l"], Duration::from_secs(2)) {
        any_source_ok = true;
        if out.success {
            tasks.extend(parse_crontab_lines(&out.stdout, false, "@user", "user crontab"));
        }
    }

    if let Ok(content) = fs::read_to_string("/etc/crontab") {
        any_source_ok = true;
        tasks.extend(parse_crontab_lines(
            &content,
            true,
            "/etc/crontab",
            "/etc/crontab",
        ));
    }

    if let Ok(rd) = fs::read_dir("/etc/cron.d") {
        any_source_ok = true;
        let mut files: Vec<PathBuf> = rd.flatten().map(|e| e.path()).collect();
        files.sort();
        for path in files {
            if !path.is_file() {
                continue;
            }
            let Some(fname) = path.file_name().map(|n| n.to_string_lossy().to_string()) else {
                continue;
            };
            if fname.starts_with('.') || fname.ends_with('~') {
                continue;
            }
            if let Ok(content) = fs::read_to_string(&path) {
                let path_str = path.to_string_lossy().to_string();
                tasks.extend(parse_crontab_lines(&content, true, &fname, &path_str));
            }
        }
    }

    if !any_source_ok {
        return Err(tr(
            "Tidak dapat membaca jadwal tugas (systemd timer dan cron tidak tersedia).",
            "Unable to read scheduled tasks (neither systemd timers nor cron are available).",
        )
        .into());
    }

    tasks.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    Ok(tasks)
}

// ---------------------------------------------------------------------------
// 7. Privacy Access (`list_privacy_access`)
// ---------------------------------------------------------------------------

fn classify_privacy_device(target: &str) -> Option<&'static str> {
    if target.starts_with("/dev/video") {
        Some("Camera")
    } else if target.starts_with("/dev/snd/pcmC") && target.ends_with('c') {
        Some("Microphone")
    } else {
        None
    }
}

pub fn list_privacy_access(state: &Mutex<MonitorState>) -> Vec<PrivacyAccessEntry> {
    let real_procs: Vec<(u32, String, String)> = {
        let mut list = Vec::new();
        if let Ok(mut guard) = state.lock() {
            guard.ensure_initialized();
            if guard.last_process_refresh.elapsed().as_secs() >= 2 {
                guard.sys.refresh_processes_specifics(
                    ProcessesToUpdate::All,
                    true,
                    ProcessRefreshKind::nothing().with_exe(UpdateKind::OnlyIfNotSet),
                );
                guard.last_process_refresh = Instant::now();
            }
            for (pid, proc_) in guard.sys.processes() {
                if !is_real_process(proc_) {
                    continue;
                }
                let name = proc_.name().to_string_lossy().to_string();
                let exe = proc_
                    .exe()
                    .map(|p| p.to_string_lossy().to_string())
                    .unwrap_or_default();
                list.push((pid.as_u32(), name, exe));
            }
        }
        list
    };

    let now_str = Local::now().format("%Y-%m-%d %H:%M").to_string();
    let mut seen: HashSet<(&'static str, u32)> = HashSet::new();
    let mut entries: Vec<PrivacyAccessEntry> = Vec::new();

    for (pid, name, exe_cached) in real_procs {
        let Ok(fds) = fs::read_dir(format!("/proc/{}/fd", pid)) else {
            continue;
        };
        for fd in fds.flatten() {
            let Ok(target) = fs::read_link(fd.path()) else {
                continue;
            };
            let target_str = target.to_string_lossy();
            let Some(device) = classify_privacy_device(&target_str) else {
                continue;
            };
            if seen.insert((device, pid)) {
                let app_path = if !exe_cached.is_empty() {
                    exe_cached.clone()
                } else {
                    fs::read_link(format!("/proc/{}/exe", pid))
                        .ok()
                        .map(|p| p.to_string_lossy().to_string())
                        .unwrap_or_else(|| format!("/proc/{}", pid))
                };
                entries.push(PrivacyAccessEntry {
                    device: device.to_string(),
                    app_name: name.clone(),
                    app_path,
                    is_active_now: true,
                    last_used_at: now_str.clone(),
                });
            }
        }
    }

    entries.sort_by(|a, b| {
        a.device
            .cmp(&b.device)
            .then_with(|| a.app_name.to_lowercase().cmp(&b.app_name.to_lowercase()))
    });
    entries
}

// ---------------------------------------------------------------------------
// 8. Network Diagnostics (`get_network_diagnostics`)
// ---------------------------------------------------------------------------

fn parse_proc_net_route(content: &str) -> Option<(String, String)> {
    let mut best: Option<(u32, String, String)> = None;
    for line in content.lines().skip(1) {
        let cols: Vec<&str> = line.split_whitespace().collect();
        if cols.len() < 7 {
            continue;
        }
        let iface = cols[0];
        let dest = cols[1];
        let gw_hex = cols[2];
        let flags = u32::from_str_radix(cols[3], 16).unwrap_or(0);
        let metric = cols[6].parse::<u32>().unwrap_or(u32::MAX);

        if dest != "00000000" || (flags & 0x1) == 0 {
            continue;
        }
        let Ok(gw_val) = u32::from_str_radix(gw_hex, 16) else {
            continue;
        };
        let gw_ip = Ipv4Addr::from(gw_val.to_ne_bytes()).to_string();
        if best.as_ref().map(|(m, _, _)| metric < *m).unwrap_or(true) {
            best = Some((metric, iface.to_string(), gw_ip));
        }
    }
    best.map(|(_, iface, gw)| (iface, gw))
}

fn parse_resolv_conf_dns(content: &str) -> Vec<String> {
    let mut servers = Vec::new();
    let mut seen = HashSet::new();
    for raw_line in content.lines() {
        let line = raw_line.split(['#', ';']).next().unwrap_or("").trim();
        let mut parts = line.split_whitespace();
        if parts.next() == Some("nameserver") {
            if let Some(ns) = parts.next() {
                if seen.insert(ns.to_string()) {
                    servers.push(ns.to_string());
                }
            }
        }
    }
    servers
}

/// Parses `nmcli -t -f active,ssid,signal,rate dev wifi` active line (`yes:<ssid>:<signal>:<rate>`).
/// Handles escaped `\:` inside SSIDs by peeling fixed trailing fields from the right.
fn parse_nmcli_active_wifi(stdout: &str) -> Option<(String, Option<u8>, String)> {
    for line in stdout.lines() {
        let Some(rest) = line.strip_prefix("yes:") else {
            continue;
        };
        let (before_rate, rate_raw) = rest.rsplit_once(':')?;
        let (ssid_escaped, signal_raw) = before_rate.rsplit_once(':')?;
        let ssid = ssid_escaped.replace("\\:", ":").replace("\\\\", "\\");
        let signal = signal_raw.trim().parse::<u8>().ok();
        let rate_clean = rate_raw
            .trim()
            .replace("Mbit/s", "Mbps")
            .replace("Mb/s", "Mbps");
        return Some((ssid, signal, rate_clean));
    }
    None
}

fn parse_ping_latency_ms(text: &str) -> Option<u32> {
    // Handles Linux iputils float latencies ("time=50.1 ms", "time=0.423 ms"),
    // integer latencies ("time=14ms", "time<1ms"), and localized outputs ("waktu=23md", "temps=8 ms").
    let lower = text.to_ascii_lowercase();
    let bytes = lower.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'=' || bytes[i] == b'<' {
            let is_lt = bytes[i] == b'<';
            let mut j = i + 1;
            while j < bytes.len() && bytes[j] == b' ' {
                j += 1;
            }
            let num_start = j;
            let mut seen_dot = false;
            while j < bytes.len()
                && (bytes[j].is_ascii_digit() || (!seen_dot && bytes[j] == b'.'))
            {
                if bytes[j] == b'.' {
                    seen_dot = true;
                }
                j += 1;
            }
            if j > num_start && bytes[num_start].is_ascii_digit() {
                let mut u = j;
                while u < bytes.len() && bytes[u] == b' ' {
                    u += 1;
                }
                let rem = &lower[u..];
                if rem.starts_with("ms") || rem.starts_with("md") {
                    if let Ok(val) = lower[num_start..j].parse::<f64>() {
                        if val.is_finite() && val >= 0.0 {
                            let ms = if is_lt || val < 1.0 {
                                1
                            } else {
                                val.round() as u32
                            };
                            return Some(ms);
                        }
                    }
                }
            }
        }
        i += 1;
    }
    None
}

fn ping_host_ms(host: &str) -> Option<u32> {
    let out = run_cmd_timeout(
        "ping",
        &["-c", "1", "-W", "1", host],
        Duration::from_millis(1500),
    )?;
    if !out.success {
        return None;
    }
    parse_ping_latency_ms(&out.stdout)
}

pub fn get_network_diagnostics() -> NetworkDiagnostics {
    let route_info = fs::read_to_string("/proc/net/route")
        .ok()
        .and_then(|s| parse_proc_net_route(&s));

    let (default_iface, gateway) = match route_info {
        Some((iface, gw)) => (Some(iface), gw),
        None => (None, "-".to_string()),
    };

    let dns_servers = fs::read_to_string("/etc/resolv.conf")
        .ok()
        .map(|s| parse_resolv_conf_dns(&s))
        .unwrap_or_default();

    let is_wireless = default_iface
        .as_deref()
        .map(|iface| Path::new("/sys/class/net").join(iface).join("wireless").exists())
        .unwrap_or(false);

    let (wifi_info, ping_cf, ping_gg) = std::thread::scope(|s| {
        let h_wifi = s.spawn(|| {
            // Prefer `--rescan no` so NetworkManager returns the cached active AP in ~15ms
            // instead of blocking for a multi-second active RF scan.
            run_cmd_timeout(
                "nmcli",
                &[
                    "-t",
                    "-f",
                    "active,ssid,signal,rate",
                    "dev",
                    "wifi",
                    "list",
                    "--rescan",
                    "no",
                ],
                Duration::from_secs(2),
            )
            .filter(|o| o.success)
            .or_else(|| {
                run_cmd_timeout(
                    "nmcli",
                    &["-t", "-f", "active,ssid,signal,rate", "dev", "wifi"],
                    Duration::from_secs(3),
                )
                .filter(|o| o.success)
            })
            .and_then(|o| parse_nmcli_active_wifi(&o.stdout))
        });
        let h_cf = s.spawn(|| ping_host_ms("1.1.1.1"));
        let h_gg = s.spawn(|| ping_host_ms("8.8.8.8"));

        (
            h_wifi.join().ok().flatten(),
            h_cf.join().ok().flatten(),
            h_gg.join().ok().flatten(),
        )
    });

    let radio_type = if is_wireless {
        "Wi-Fi".to_string()
    } else if default_iface.is_some() {
        "Ethernet".to_string()
    } else {
        String::new()
    };

    let wifi_connected = is_wireless && wifi_info.is_some();
    let (ssid, signal_percent, nmcli_rate) = match wifi_info {
        Some((s, sig, rate)) if wifi_connected => (s, sig, rate),
        _ => (String::new(), None, String::new()),
    };

    let sysfs_speed = default_iface
        .as_deref()
        .and_then(|iface| fs::read_to_string(format!("/sys/class/net/{}/speed", iface)).ok())
        .and_then(|s| s.trim().parse::<i64>().ok())
        .filter(|&v| v > 0)
        .map(|v| format!("{} Mbps", v));

    let link_speed = sysfs_speed.unwrap_or(nmcli_rate);

    NetworkDiagnostics {
        wifi_connected,
        ssid,
        signal_percent,
        radio_type,
        rx_mbps: link_speed.clone(),
        tx_mbps: link_speed,
        gateway,
        dns_servers,
        ping_cloudflare_ms: ping_cf,
        ping_google_ms: ping_gg,
    }
}

// ---------------------------------------------------------------------------
// 9. System Events (`list_system_events`)
// ---------------------------------------------------------------------------

fn extract_journal_message(val: &serde_json::Value) -> String {
    match val {
        serde_json::Value::String(s) => s.clone(),
        serde_json::Value::Array(arr) => {
            let bytes: Vec<u8> = arr
                .iter()
                .filter_map(|v| v.as_u64().and_then(|n| u8::try_from(n).ok()))
                .collect();
            String::from_utf8_lossy(&bytes).into_owned()
        }
        _ => String::new(),
    }
}

fn sanitize_event_message(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .filter(|&c| c != '\0')
        .map(|c| if c == '\r' || c == '\n' || c == '\t' { ' ' } else { c })
        .collect();
    let collapsed = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    if collapsed.is_empty() {
        tr("(Tidak ada detail)", "(No details)").to_string()
    } else {
        truncate_chars(&collapsed, 220)
    }
}

fn format_micros_local(us: i64) -> String {
    let secs = us.div_euclid(1_000_000);
    let nanos = (us.rem_euclid(1_000_000) * 1_000) as u32;
    match Utc.timestamp_opt(secs, nanos).single() {
        Some(dt) => {
            let local_dt: DateTime<Local> = dt.into();
            local_dt.format("%Y-%m-%d %H:%M:%S").to_string()
        }
        None => "-".into(),
    }
}

fn parse_journal_json_lines(stdout: &str) -> Vec<SystemEventItem> {
    let mut rows: Vec<(i64, SystemEventItem)> = Vec::new();

    for line in stdout.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Ok(obj) = serde_json::from_str::<serde_json::Value>(trimmed) else {
            continue;
        };

        let ts_us = obj
            .get("__REALTIME_TIMESTAMP")
            .and_then(|v| {
                v.as_str()
                    .and_then(|s| s.parse::<i64>().ok())
                    .or_else(|| v.as_i64())
            })
            .unwrap_or(0);

        let prio = obj
            .get("PRIORITY")
            .and_then(|v| {
                v.as_str()
                    .and_then(|s| s.parse::<u32>().ok())
                    .or_else(|| v.as_u64().map(|n| n as u32))
            })
            .unwrap_or(3);

        let unit = obj
            .get("_SYSTEMD_UNIT")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim();
        let syslog_id = obj
            .get("SYSLOG_IDENTIFIER")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim();
        let comm = obj
            .get("_COMM")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim();
        let transport = obj
            .get("_TRANSPORT")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim();

        let provider = if !unit.is_empty() {
            unit
        } else if !syslog_id.is_empty() {
            syslog_id
        } else if !comm.is_empty() {
            comm
        } else {
            "system"
        };

        let log_name = if transport == "kernel" || unit.is_empty() {
            "kernel"
        } else {
            "systemd"
        };

        let level = if prio <= 2 { "Critical" } else { "Error" };
        let raw_msg = obj
            .get("MESSAGE")
            .map(extract_journal_message)
            .unwrap_or_default();

        rows.push((
            ts_us,
            SystemEventItem {
                time: if ts_us > 0 {
                    format_micros_local(ts_us)
                } else {
                    "-".into()
                },
                log_name: log_name.to_string(),
                level: level.to_string(),
                provider: provider.to_string(),
                event_id: prio,
                message: sanitize_event_message(&raw_msg),
            },
        ));
    }

    rows.sort_by(|a, b| b.0.cmp(&a.0));
    rows.into_iter().take(30).map(|(_, item)| item).collect()
}

pub fn list_system_events() -> Result<Vec<SystemEventItem>, String> {
    if find_command("journalctl").is_none() {
        return Err(tr(
            "journalctl tidak ditemukan pada sistem ini.",
            "journalctl is not available on this system.",
        )
        .into());
    }

    if let Some(out) = run_cmd_timeout(
        "journalctl",
        &["-p", "3", "-n", "30", "--no-pager", "-o", "json"],
        Duration::from_secs(3),
    ) {
        if out.success && !out.stdout.trim().is_empty() {
            return Ok(parse_journal_json_lines(&out.stdout));
        }
        // If command succeeded with genuinely 0 errors and no permission notice, return empty.
        let err_low = out.stderr.to_ascii_lowercase();
        let perm_denied = !out.success
            || err_low.contains("not seeing messages from other users")
            || err_low.contains("permission denied")
            || err_low.contains("no journal files were opened");
        if !perm_denied {
            return Ok(Vec::new());
        }
    }

    if let Some(user_out) = run_cmd_timeout(
        "journalctl",
        &["--user", "-p", "3", "-n", "30", "--no-pager", "-o", "json"],
        Duration::from_secs(3),
    ) {
        if user_out.success {
            return Ok(parse_journal_json_lines(&user_out.stdout));
        }
    }

    Ok(Vec::new())
}

// ---------------------------------------------------------------------------
// 10. File Security Inspection (`inspect_file_security`)
// ---------------------------------------------------------------------------

pub async fn inspect_file_security(
    path_str: String,
    vt_api_key: Option<String>,
) -> Result<FileSecurityReport, String> {
    let path_clone = path_str.trim().trim_matches('"').to_string();
    let base_report =
        tauri::async_runtime::spawn_blocking(move || -> Result<FileSecurityReport, String> {
            let p = Path::new(&path_clone);
            if !p.exists() || !p.is_file() {
                return Err(if is_en() {
                    format!("File not found: {}", path_clone)
                } else {
                    format!("File tidak ditemukan: {}", path_clone)
                });
            }
            let meta = fs::metadata(p).map_err(|e| {
                if is_en() {
                    format!("Failed to read file metadata: {e}")
                } else {
                    format!("Gagal membaca metadata file: {e}")
                }
            })?;
            let size_bytes = meta.len();
            let is_exec_bit = (meta.permissions().mode() & 0o111) != 0;
            let file_name = p
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_else(|| path_clone.clone());

            let mut file = File::open(p).map_err(|e| {
                if is_en() {
                    format!("Failed to open file: {e}")
                } else {
                    format!("Gagal membuka file: {e}")
                }
            })?;

            let mut md5_h = Md5::new();
            let mut sha1_h = Sha1::new();
            let mut sha256_h = Sha256::new();
            let mut blake3_h = blake3::Hasher::new();

            let mut header = [0u8; 4];
            let mut header_len = 0usize;
            let mut buf = vec![0u8; 65536];

            loop {
                let n = file.read(&mut buf).map_err(|e| {
                    if is_en() {
                        format!("Failed to read file: {e}")
                    } else {
                        format!("Gagal membaca file: {e}")
                    }
                })?;
                if n == 0 {
                    break;
                }
                let chunk = &buf[..n];
                if header_len < 4 {
                    let take = (4 - header_len).min(n);
                    header[header_len..header_len + take].copy_from_slice(&chunk[..take]);
                    header_len += take;
                }
                md5_h.update(chunk);
                sha1_h.update(chunk);
                sha256_h.update(chunk);
                blake3_h.update(chunk);
            }

            let md5 = hex::encode(md5_h.finalize());
            let sha1 = hex::encode(sha1_h.finalize());
            let sha256 = hex::encode(sha256_h.finalize());
            let blake3 = blake3_h.finalize().to_hex().to_string();

            let signature_status = if header_len == 4 && &header == b"\x7fELF" {
                tr(
                    "Executable ELF (tanpa tanda tangan digital)",
                    "ELF executable (no code signature)",
                )
                .to_string()
            } else if is_exec_bit {
                tr(
                    "Executable (tanpa tanda tangan)",
                    "Executable (no signature)",
                )
                .to_string()
            } else {
                tr(
                    "Bukan executable (file data)",
                    "Not executable (data file)",
                )
                .to_string()
            };

            let virustotal_url = format!("https://www.virustotal.com/gui/file/{}", sha256);

            Ok(FileSecurityReport {
                path: path_clone,
                file_name,
                size_bytes,
                md5,
                sha1,
                sha256,
                blake3,
                signature_status,
                signer: String::new(),
                virustotal_url,
                vt_result: None,
            })
        })
        .await
        .map_err(|e| format!("Task gagal: {e}"))??;

    let mut report = base_report;

    if let Some(key) = vt_api_key
        .map(|k| k.trim().to_string())
        .filter(|k| !k.is_empty())
    {
        let url = format!("https://www.virustotal.com/api/v3/files/{}", report.sha256);
        let client = reqwest::Client::builder()
            .https_only(true)
            .timeout(Duration::from_secs(10))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());

        match client.get(&url).header("x-apikey", key).send().await {
            Ok(resp) => {
                let status = resp.status().as_u16();
                if status == 200 {
                    match resp.json::<serde_json::Value>().await {
                        Ok(json) => {
                            let stats = &json["data"]["attributes"]["last_analysis_stats"];
                            let malicious = stats["malicious"].as_u64().unwrap_or(0);
                            let suspicious = stats["suspicious"].as_u64().unwrap_or(0);
                            let harmless = stats["harmless"].as_u64().unwrap_or(0);
                            let undetected = stats["undetected"].as_u64().unwrap_or(0);
                            report.vt_result = Some(VirusTotalSummary {
                                found: true,
                                malicious,
                                suspicious,
                                harmless,
                                undetected,
                                message: if malicious > 0 {
                                    if is_en() {
                                        format!(
                                            "WARNING: {} engines flagged this file as malicious!",
                                            malicious
                                        )
                                    } else {
                                        format!(
                                            "PERINGATAN: {} engine mendeteksi berbahaya!",
                                            malicious
                                        )
                                    }
                                } else if suspicious > 0 {
                                    if is_en() {
                                        format!(
                                            "{} engines flagged this file as suspicious.",
                                            suspicious
                                        )
                                    } else {
                                        format!("{} engine menandai mencurigakan.", suspicious)
                                    }
                                } else {
                                    tr(
                                        "Bersih — tidak ada engine yang mendeteksi ancaman.",
                                        "Clean — no engines detected any threats.",
                                    )
                                    .into()
                                },
                            });
                        }
                        Err(e) => {
                            report.vt_result = Some(VirusTotalSummary {
                                found: false,
                                malicious: 0,
                                suspicious: 0,
                                harmless: 0,
                                undetected: 0,
                                message: if is_en() {
                                    format!("Failed to parse VirusTotal response: {}", e)
                                } else {
                                    format!("Gagal mem-parsing respons VirusTotal: {}", e)
                                },
                            });
                        }
                    }
                } else if status == 404 {
                    report.vt_result = Some(VirusTotalSummary {
                        found: false,
                        malicious: 0,
                        suspicious: 0,
                        harmless: 0,
                        undetected: 0,
                        message: tr(
                            "Hash file belum pernah tercatat di database VirusTotal.",
                            "File hash is not yet recorded in the VirusTotal database.",
                        )
                        .into(),
                    });
                } else {
                    report.vt_result = Some(VirusTotalSummary {
                        found: false,
                        malicious: 0,
                        suspicious: 0,
                        harmless: 0,
                        undetected: 0,
                        message: if is_en() {
                            format!(
                                "VirusTotal API returned HTTP {}. Please check your API key.",
                                status
                            )
                        } else {
                            format!(
                                "VirusTotal API mengembalikan status HTTP {}. Periksa API key Anda.",
                                status
                            )
                        },
                    });
                }
            }
            Err(e) => {
                report.vt_result = Some(VirusTotalSummary {
                    found: false,
                    malicious: 0,
                    suspicious: 0,
                    harmless: 0,
                    undetected: 0,
                    message: if is_en() {
                        format!("Failed to contact VirusTotal: {}", e)
                    } else {
                        format!("Gagal menghubungi VirusTotal: {}", e)
                    },
                });
            }
        }
    }

    Ok(report)
}

// ---------------------------------------------------------------------------
// 11. Firewall Listing & Per-App Blocking
// ---------------------------------------------------------------------------

fn parse_ufw_rules(stdout: &str) -> Vec<FirewallRuleItem> {
    let mut rules = Vec::new();
    let mut in_table = false;

    for raw_line in stdout.lines() {
        let trimmed = raw_line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if !in_table {
            if trimmed.starts_with("--") && trimmed.contains("---") {
                in_table = true;
            }
            continue;
        }

        let (rule_part, comment) = match trimmed.split_once('#') {
            Some((lhs, rhs)) => (lhs.trim(), rhs.trim().to_string()),
            None => (trimmed, String::new()),
        };
        let upper = rule_part.to_ascii_uppercase();
        let has_action = upper.contains("ALLOW")
            || upper.contains("DENY")
            || upper.contains("REJECT")
            || upper.contains("LIMIT");
        if !has_action {
            continue;
        }

        let is_out = upper.contains("ALLOW OUT")
            || upper.contains("DENY OUT")
            || upper.contains("REJECT OUT")
            || upper.contains("LIMIT OUT");

        rules.push(FirewallRuleItem {
            display_name: trimmed.to_string(),
            program: comment,
            direction: if is_out { "Out" } else { "In" }.to_string(),
            enabled: true,
        });

        if rules.len() >= 60 {
            break;
        }
    }

    rules
}

fn parse_nft_rules(stdout: &str) -> Vec<FirewallRuleItem> {
    let mut rules = Vec::new();
    let mut current_table = String::new();
    let mut current_chain = String::new();
    let mut current_dir = "In";

    for raw_line in stdout.lines() {
        let trimmed = raw_line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        if let Some(rest) = trimmed.strip_prefix("table ") {
            current_table = rest.trim_end_matches('{').trim().to_string();
            current_chain.clear();
            continue;
        }
        if let Some(rest) = trimmed.strip_prefix("chain ") {
            current_chain = rest.trim_end_matches('{').trim().to_string();
            let low = current_chain.to_ascii_lowercase();
            current_dir = if low.contains("out") { "Out" } else { "In" };
            continue;
        }
        if trimmed == "}" || trimmed == "{" {
            continue;
        }
        if trimmed.starts_with("type ") && trimmed.contains(" hook ") {
            if trimmed.contains("hook output") {
                current_dir = "Out";
            } else {
                current_dir = "In";
            }
            continue;
        }
        if current_chain.is_empty() {
            continue;
        }

        let context = if current_table.is_empty() {
            current_chain.clone()
        } else {
            format!("{} / {}", current_table, current_chain)
        };
        rules.push(FirewallRuleItem {
            display_name: trimmed.to_string(),
            program: context,
            direction: current_dir.to_string(),
            enabled: true,
        });
        if rules.len() >= 60 {
            break;
        }
    }

    rules
}

pub fn list_firewall_blocks() -> Result<Vec<FirewallRuleItem>, String> {
    // Never invoke pkexec automatically; only read what the current privilege level allows.
    for args in [&["status", "verbose"][..], &["status"][..]] {
        if let Some(out) = run_cmd_timeout("ufw", args, Duration::from_secs(2)) {
            if out.success && parse_ufw_status_state(&out.stdout, &out.stderr) == UfwState::Active {
                let rules = parse_ufw_rules(&out.stdout);
                if !rules.is_empty() {
                    return Ok(rules);
                }
            }
        }
    }

    if let Some(out) = run_cmd_timeout("nft", &["-a", "list", "ruleset"], Duration::from_secs(2)) {
        if out.success && !out.stdout.trim().is_empty() {
            return Ok(parse_nft_rules(&out.stdout));
        }
    }

    Ok(Vec::new())
}

fn linux_per_app_firewall_unavailable_msg() -> String {
    let has_opensnitch =
        find_command("opensnitch-ui").is_some() || find_command("opensnitchd").is_some();
    let has_ufw = find_command("ufw").is_some();

    if is_en() {
        let hint = match (has_opensnitch, has_ufw) {
            (true, _) => "OpenSnitch is installed — use OpenSnitch for per-application rules, or UFW/nftables for port rules.",
            (false, true) => "UFW is available for port/IP rules; for per-application blocking on Linux, install OpenSnitch.",
            (false, false) => "Use UFW/nftables for port rules, or install OpenSnitch for per-application firewall rules.",
        };
        format!(
            "Per-application firewall blocking is not natively supported on Linux. {}",
            hint
        )
    } else {
        let hint = match (has_opensnitch, has_ufw) {
            (true, _) => "OpenSnitch terdeteksi — gunakan OpenSnitch untuk blokir per aplikasi, atau UFW/nftables untuk aturan port.",
            (false, true) => "UFW tersedia untuk aturan port/IP; untuk blokir per aplikasi di Linux, gunakan OpenSnitch.",
            (false, false) => "Gunakan UFW/nftables untuk aturan port, atau pasang OpenSnitch untuk firewall per aplikasi.",
        };
        format!(
            "Pemblokiran firewall per aplikasi tidak tersedia secara bawaan di Linux. {}",
            hint
        )
    }
}

pub fn block_app_firewall(exe_path: &str) -> Result<String, String> {
    let trimmed = exe_path.trim().trim_matches('"').trim();
    if trimmed.is_empty() {
        return Err(tr("Path aplikasi tidak boleh kosong.", "Application path cannot be empty.").into());
    }
    Err(linux_per_app_firewall_unavailable_msg())
}

pub fn unblock_app_firewall(display_name: &str) -> Result<String, String> {
    let trimmed = display_name.trim();
    if trimmed.is_empty() {
        return Err(tr("Nama aturan firewall tidak boleh kosong.", "Firewall rule name cannot be empty.").into());
    }
    Err(linux_per_app_firewall_unavailable_msg())
}

// ---------------------------------------------------------------------------
// 12. LAN Device Scanner (`scan_lan_devices`)
// ---------------------------------------------------------------------------

fn parse_proc_net_arp(content: &str) -> Vec<(String, String, String, String)> {
    let mut rows = Vec::new();
    for line in content.lines().skip(1) {
        let cols: Vec<&str> = line.split_whitespace().collect();
        if cols.len() < 6 {
            continue;
        }
        let ip = cols[0];
        if ip.parse::<Ipv4Addr>().is_err() {
            continue;
        }
        let flags_str = cols[2].trim_start_matches("0x").trim_start_matches("0X");
        let flags = u32::from_str_radix(flags_str, 16).unwrap_or(0);
        if flags == 0 {
            continue;
        }
        let mac = cols[3].to_ascii_uppercase();
        if mac == "00:00:00:00:00:00" || mac == "FF:FF:FF:FF:FF:FF" || !mac.contains(':') {
            continue;
        }
        // ATF_PERM (0x4) implies static entry even when combined with ATF_COM (0x2).
        let entry_type = if (flags & 0x4) != 0 {
            "Static"
        } else if (flags & 0x2) != 0 {
            "Dynamic"
        } else {
            "Unknown"
        };
        let dev = cols[5];
        rows.push((ip.to_string(), mac, entry_type.to_string(), dev.to_string()));
    }
    rows
}

fn parse_ip_neigh(stdout: &str) -> Vec<(String, String, String, String)> {
    let mut rows = Vec::new();
    for line in stdout.lines() {
        let cols: Vec<&str> = line.split_whitespace().collect();
        if cols.len() < 4 {
            continue;
        }
        let ip = cols[0];
        if ip.parse::<IpAddr>().is_err() {
            continue;
        }
        let upper_line = line.to_ascii_uppercase();
        if upper_line.contains("FAILED") || upper_line.contains("INCOMPLETE") {
            continue;
        }
        let dev = cols
            .iter()
            .position(|&c| c == "dev")
            .and_then(|i| cols.get(i + 1))
            .copied()
            .unwrap_or("");
        let mac = cols
            .iter()
            .position(|&c| c == "lladdr")
            .and_then(|i| cols.get(i + 1))
            .map(|m| m.to_ascii_uppercase())
            .unwrap_or_default();
        if mac.is_empty() || mac == "00:00:00:00:00:00" || mac == "FF:FF:FF:FF:FF:FF" {
            continue;
        }
        let state = cols.last().copied().unwrap_or("").to_ascii_uppercase();
        let entry_type = match state.as_str() {
            "PERMANENT" | "NOARP" => "Static",
            "REACHABLE" | "STALE" | "DELAY" | "PROBE" => "Dynamic",
            _ => "Unknown",
        };
        rows.push((ip.to_string(), mac, entry_type.to_string(), dev.to_string()));
    }
    rows
}

fn parse_ip_addr_ipv4(stdout: &str) -> String {
    for line in stdout.lines() {
        let cols: Vec<&str> = line.split_whitespace().collect();
        if let Some(pos) = cols.iter().position(|&c| c == "inet") {
            if let Some(cidr) = cols.get(pos + 1) {
                if let Some(ip) = cidr.split('/').next() {
                    if ip.parse::<Ipv4Addr>().is_ok() {
                        return ip.to_string();
                    }
                }
            }
        }
    }
    String::new()
}

fn resolve_interface_ipv4(dev: &str, cache: &mut HashMap<String, String>) -> String {
    if dev.is_empty() {
        return String::new();
    }
    if let Some(ip) = cache.get(dev) {
        return ip.clone();
    }
    let ip = run_cmd_timeout(
        "ip",
        &["-4", "-o", "addr", "show", "dev", dev],
        Duration::from_secs(2),
    )
    .filter(|o| o.success)
    .map(|o| parse_ip_addr_ipv4(&o.stdout))
    .unwrap_or_default();
    cache.insert(dev.to_string(), ip.clone());
    ip
}

pub fn scan_lan_devices() -> Result<Vec<LanDevice>, String> {
    let mut raw_rows = fs::read_to_string("/proc/net/arp")
        .ok()
        .map(|s| parse_proc_net_arp(&s))
        .unwrap_or_default();

    if raw_rows.is_empty() {
        if let Some(out) = run_cmd_timeout("ip", &["neigh", "show"], Duration::from_secs(2)) {
            if out.success {
                raw_rows = parse_ip_neigh(&out.stdout);
            }
        }
    }

    let mut iface_cache: HashMap<String, String> = HashMap::new();
    let mut dedup: BTreeMap<(u8, Vec<u8>, String), LanDevice> = BTreeMap::new();

    for (ip, mac, entry_type, dev) in raw_rows {
        let interface_ip = resolve_interface_ipv4(&dev, &mut iface_cache);
        let sort_key = match ip.parse::<IpAddr>() {
            Ok(IpAddr::V4(v4)) => (0u8, v4.octets().to_vec(), mac.clone()),
            Ok(IpAddr::V6(v6)) => (1u8, v6.octets().to_vec(), mac.clone()),
            Err(_) => (2u8, ip.as_bytes().to_vec(), mac.clone()),
        };
        dedup.entry(sort_key).or_insert(LanDevice {
            ip,
            mac,
            entry_type,
            interface_ip,
        });
    }

    Ok(dedup.into_values().take(100).collect())
}

// ---------------------------------------------------------------------------
// Unit tests for pure parsers & safety guards
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_ss_tunap_ipv4_ipv6_zone_and_multi_users() {
        let sample = "\
tcp ESTAB 0 0 127.0.0.53%lo:53 127.0.0.1:41234 users:((\"systemd-resolve\",pid=612,fd=12))
tcp LISTEN 0 4096 [::]:443 [::]:* users:((\"nginx\",pid=100,fd=6),(\"nginx\",pid=100,fd=7),(\"nginx\",pid=101,fd=6))
udp UNCONN 0 0 0.0.0.0:41641 0.0.0.0:*
tcp TIME-WAIT 0 0 192.168.1.5:50000 1.1.1.1:443 users:((\"Web Content\",pid=900,fd=20))
";
        let pid_map = HashMap::new();
        let conns = parse_ss_tunap(sample, &pid_map);
        assert_eq!(conns.len(), 5);

        assert_eq!(conns[0].protocol, "TCP");
        assert_eq!(conns[0].local_address, "127.0.0.53");
        assert_eq!(conns[0].local_port, "53");
        assert_eq!(conns[0].state, "ESTABLISHED");
        assert_eq!(conns[0].pid, 612);

        assert_eq!(conns[1].local_address, "[::]");
        assert_eq!(conns[1].local_port, "443");
        assert_eq!(conns[1].state, "LISTENING");
        assert_eq!(conns[1].pid, 100);
        assert_eq!(conns[2].pid, 101);

        assert_eq!(conns[3].protocol, "UDP");
        assert_eq!(conns[3].state, "LISTEN/OPEN");
        assert_eq!(conns[3].pid, 0);

        assert_eq!(conns[4].state, "TIME_WAIT");
        assert_eq!(conns[4].process_name, "Web Content");
        assert_eq!(conns[4].pid, 900);
    }

    #[test]
    fn parses_ss_tinp_bytes_without_double_counting() {
        let sample = "\
ESTAB 0 0 172.16.0.2:34808 172.253.118.95:443 users:((\"brave\",pid=58062,fd=79))
\t cubic wscale:13,10 bytes_sent:13724 bytes_acked:13690 bytes_received:17280 segs_out:117
ESTAB 0 0 127.0.0.1:55194 127.0.0.1:9120 users:((\"cloudflared\",pid=3105,fd=14))
\t cubic bytes_sent:500 bytes_received:200
";
        let socks = parse_ss_tinp(sample);
        assert_eq!(socks.len(), 2);
        assert_eq!(socks[0].remote_ip, "172.253.118.95");
        assert_eq!(socks[0].total_bytes, 13690 + 17280);
        assert_eq!(socks[1].total_bytes, 500 + 200);
    }

    #[test]
    fn parses_ss_tlnp_exposed_wildcard_listeners() {
        let sample = "\
LISTEN 0 4096 127.0.0.1:6379 0.0.0.0:* users:((\"redis-server\",pid=10,fd=5))
LISTEN 0 128 0.0.0.0:22 0.0.0.0:* users:((\"sshd\",pid=20,fd=3))
LISTEN 0 128 [::]:443 [::]:* users:((\"nginx\",pid=30,fd=4))
LISTEN 0 128 *:8080 *:*
";
        let exposed = parse_ss_tlnp_exposed(sample);
        assert_eq!(exposed.len(), 3);
        assert_eq!(exposed[0], ("22".into(), "sshd".into()));
        assert_eq!(exposed[1], ("443".into(), "nginx".into()));
        assert_eq!(exposed[2], ("8080".into(), "system".into()));
    }

    #[test]
    fn parses_journal_json_string_and_byte_array_messages() {
        let sample = r#"
{"__REALTIME_TIMESTAMP":"1700000001000000","PRIORITY":"3","_SYSTEMD_UNIT":"sshd.service","_TRANSPORT":"syslog","MESSAGE":"Failed password\nfor root"}
{"__REALTIME_TIMESTAMP":"1700000005000000","PRIORITY":"2","_COMM":"kernel","_TRANSPORT":"kernel","MESSAGE":[79,79,77,0,32,107,105,108,108]}
"#;
        let items = parse_journal_json_lines(sample);
        assert_eq!(items.len(), 2);
        // Newest first
        assert_eq!(items[0].level, "Critical");
        assert_eq!(items[0].log_name, "kernel");
        assert_eq!(items[0].event_id, 2);
        assert_eq!(items[0].message, "OOM kill");

        assert_eq!(items[1].level, "Error");
        assert_eq!(items[1].log_name, "systemd");
        assert_eq!(items[1].provider, "sshd.service");
        assert_eq!(items[1].message, "Failed password for root");
    }

    #[test]
    fn parses_lsblk_luks_and_lvm_chains() {
        let luks_lvm_json = r#"{
          "blockdevices": [{
            "name": "nvme0n1", "type": "disk", "fstype": null, "mountpoint": null, "model": "Samsung 980",
            "children": [{
              "name": "nvme0n1p3", "type": "part", "fstype": "crypto_LUKS", "mountpoint": null,
              "children": [{
                "name": "nvme0n1p3_crypt", "type": "crypt", "fstype": "LVM2_member", "mountpoint": null,
                "children": [{
                  "name": "vg-root", "type": "lvm", "fstype": "ext4", "mountpoint": "/"
                }]
              }]
            }]
          }]
        }"#;
        let info = inspect_lsblk_root_encryption(luks_lvm_json).expect("should find root");
        assert!(info.is_luks);
        assert_eq!(info.backing_disk, "nvme0n1");
        assert_eq!(info.disk_model, "Samsung 980");
        assert_eq!(info.root_device, "vg-root");

        let plain_json = r#"{
          "blockdevices": [{
            "name": "nvme1n1", "type": "disk", "model": "INTEL SSD",
            "children": [{ "name": "nvme1n1p4", "type": "part", "fstype": "ext4", "mountpoint": "/" }]
          }]
        }"#;
        let plain = inspect_lsblk_root_encryption(plain_json).expect("should find plain root");
        assert!(!plain.is_luks);
        assert_eq!(plain.backing_disk, "nvme1n1");
    }

    #[test]
    fn parses_ufw_status_conf_and_rules() {
        assert_eq!(
            parse_ufw_status_state("Status: active\n", ""),
            UfwState::Active
        );
        assert_eq!(
            parse_ufw_status_state("", "ERROR: You need to be root to run this script"),
            UfwState::PermissionDenied
        );
        assert_eq!(parse_ufw_conf_enabled("# comment\nENABLED=yes\n"), Some(true));
        assert_eq!(parse_ufw_conf_enabled("ENABLED=no\n"), Some(false));

        let verbose = "\
Status: active
Logging: on (low)

To                         Action      From
--                         ------      ----
22/tcp                     LIMIT IN    Anywhere                   # SSH
25/tcp                     DENY OUT    Anywhere                   # Block SMTP
80/tcp                     ALLOW IN    Anywhere
";
        let rules = parse_ufw_rules(verbose);
        assert_eq!(rules.len(), 3);
        assert_eq!(rules[0].program, "SSH");
        assert_eq!(rules[0].direction, "In");
        assert_eq!(rules[1].direction, "Out");
        assert_eq!(rules[1].program, "Block SMTP");
        assert_eq!(rules[2].program, "");
    }

    #[test]
    fn filters_external_ips_including_cgnat_and_ipv6() {
        assert!(!is_external_ip("127.0.0.1"));
        assert!(!is_external_ip("10.0.0.5"));
        assert!(!is_external_ip("172.16.0.2"));
        assert!(!is_external_ip("192.168.8.1"));
        assert!(!is_external_ip("169.254.1.1"));
        assert!(!is_external_ip("100.64.0.1"));
        assert!(!is_external_ip("100.127.255.254"));
        assert!(!is_external_ip("[::1]"));
        assert!(!is_external_ip("[fe80::1%wlo1]"));
        assert!(!is_external_ip("[fd12:3456::1]"));
        assert!(!is_external_ip("[::ffff:192.168.1.10]"));
        assert!(!is_external_ip("*"));

        assert!(is_external_ip("1.1.1.1"));
        assert!(is_external_ip("100.63.255.254"));
        assert!(is_external_ip("100.128.0.1"));
        assert!(is_external_ip("198.41.200.13"));
        assert!(is_external_ip("[2606:4700:4700::1111]"));
        assert!(is_external_ip("[::ffff:1.1.1.1]"));
    }

    #[test]
    fn parses_linux_and_multilingual_ping_outputs() {
        assert_eq!(
            parse_ping_latency_ms("64 bytes from 1.1.1.1: icmp_seq=1 ttl=64 time=50.1 ms"),
            Some(50)
        );
        assert_eq!(
            parse_ping_latency_ms("64 bytes from 1.1.1.1: icmp_seq=1 ttl=64 time=0.423 ms"),
            Some(1)
        );
        assert_eq!(
            parse_ping_latency_ms("Reply from 1.1.1.1: bytes=32 time<1ms TTL=56"),
            Some(1)
        );
        assert_eq!(
            parse_ping_latency_ms("Balasan dari 8.8.8.8: byte=32 waktu=23md TTL=117"),
            Some(23)
        );
        assert_eq!(
            parse_ping_latency_ms("1 packets transmitted, 0 received, 100% packet loss"),
            None
        );
    }

    #[test]
    fn parses_sshd_config_precedence_and_match_blocks() {
        let dropin = "PermitRootLogin no\n";
        let main = "PermitRootLogin yes\nPasswordAuthentication no\nMatch User deploy\nPasswordAuthentication yes\n";
        let cfg = parse_sshd_config_lines(&[dropin, main]);
        assert_eq!(cfg.permit_root_login.as_deref(), Some("no"));
        assert_eq!(cfg.password_authentication.as_deref(), Some("no"));
    }

    #[test]
    fn parses_desktop_entries_timers_cron_route_nmcli_and_arp() {
        let desktop = "[Desktop Entry]\nName[de]=Ignoriert\nName=CopyQ\nExec=copyq\nNoDisplay=false\n";
        let entry = parse_desktop_entry(desktop).expect("valid desktop");
        assert_eq!(entry.name, "CopyQ");
        assert_eq!(entry.exec, "copyq");
        assert!(!entry.hidden && !entry.no_display && entry.gnome_autostart_enabled);

        let timers = "● Fri 2026-12-18 18:34:48 WIB 14s Fri 2026-12-18 17:33:26 WIB 1h ago anacron.timer anacron.service\n";
        let parsed_timers = parse_systemctl_timers(timers);
        assert_eq!(parsed_timers, vec![("anacron.timer".into(), "anacron.service".into())]);

        let cron_rows = parse_crontab_lines(
            "SHELL=/bin/sh\n# comment\n@reboot /usr/local/bin/start.sh\n7 * * * * /home/u/run.sh\n",
            false,
            "@user",
            "user crontab",
        );
        assert_eq!(cron_rows.len(), 2);
        assert_eq!(cron_rows[0].arguments, "@reboot");
        assert_eq!(cron_rows[1].arguments, "7 * * * *");

        let route = "Iface\tDestination\tGateway\tFlags\tRefCnt\tUse\tMetric\tMask\nwlo1\t00000000\t0108A8C0\t0003\t0\t0\t600\t00000000\n";
        assert_eq!(
            parse_proc_net_route(route),
            Some(("wlo1".into(), "192.168.8.1".into()))
        );

        let nmcli = "no:Other:50:130 Mbit/s\nyes:My\\:HomeWiFi:83:270 Mbit/s\n";
        assert_eq!(
            parse_nmcli_active_wifi(nmcli),
            Some(("My:HomeWiFi".into(), Some(83), "270 Mbps".into()))
        );

        let arp = "\
IP address       HW type     Flags       HW address            Mask     Device
192.168.8.1      0x1         0x2         14:00:20:98:df:b8     *        wlo1
192.168.8.2      0x1         0x0         00:00:00:00:00:00     *        wlo1
192.168.8.3      0x1         0x6         aa:bb:cc:dd:ee:ff     *        wlo1
";
        let arp_rows = parse_proc_net_arp(arp);
        assert_eq!(arp_rows.len(), 2);
        assert_eq!(arp_rows[0].1, "14:00:20:98:DF:B8");
        assert_eq!(arp_rows[0].2, "Dynamic");
        assert_eq!(arp_rows[1].2, "Static");
    }

    #[test]
    fn rejects_invalid_startup_removal_paths() {
        let dir = Path::new("/tmp");
        assert!(validate_user_autostart_desktop_path("/etc/xdg/autostart/foo.desktop", dir).is_err());
        assert!(validate_user_autostart_desktop_path("/tmp/../etc/foo.desktop", dir).is_err());
        assert!(validate_user_autostart_desktop_path("relative.desktop", dir).is_err());
        assert!(remove_startup_item("systemd-user:obex.service").is_err());
    }

    #[test]
    fn parses_nft_rules_masquerading_and_privacy_devices() {
        let nft = "\
table inet filter {
    chain input {
        type filter hook input priority 0; policy drop;
        ct state established,related accept # handle 4
        tcp dport 22 accept # handle 5
    }
    chain output {
        type filter hook output priority 0; policy accept;
        tcp dport 25 drop # handle 9
    }
}
";
        let rules = parse_nft_rules(nft);
        assert_eq!(rules.len(), 3);
        assert_eq!(rules[0].direction, "In");
        assert_eq!(rules[0].program, "inet filter / input");
        assert_eq!(rules[2].direction, "Out");

        assert!(!is_masquerading_name("cinnamon-settin", "/usr/bin/cinnamon-settings-daemon"));
        assert!(!is_masquerading_name("myscript", "/usr/bin/python3.12"));
        assert!(!is_masquerading_name("Web Content", "/usr/lib/firefox/firefox"));
        assert!(!is_masquerading_name("g++", "/usr/bin/x86_64-linux-gnu-g++-13"));
        assert!(!is_masquerading_name("exe", "/usr/libexec/podman/rootlessport"));
        assert!(is_masquerading_name("kworker", "/tmp/evil_payload"));

        assert_eq!(classify_privacy_device("/dev/video0"), Some("Camera"));
        assert_eq!(classify_privacy_device("/dev/snd/pcmC0D0c"), Some("Microphone"));
        assert_eq!(classify_privacy_device("/dev/snd/pcmC0D0p"), None);
    }

    #[test]
    fn readonly_host_smoke_check() {
        let audit = run_security_audit();
        assert!((10..=100).contains(&audit.score));
        assert!(audit.checks.len() >= 8);
        println!("AUDIT score={} admin={} checks={}", audit.score, audit.is_admin, audit.checks.len());
        for c in &audit.checks {
            println!("  [{}] {} => {} ({})", c.status, c.id, c.summary, c.detail);
        }

        let startups = list_startup_items();
        println!("STARTUPS count={}", startups.len());
        for s in startups.iter().take(5) {
            println!("  [{}|{}|del={}] {} => {}", s.scope, s.impact, s.can_delete, s.name, s.id);
        }

        let state = Mutex::new(MonitorState::new());
        let conns = list_network_connections(&state).expect("list_network_connections");
        println!("CONNS count={}", conns.len());
        for c in conns.iter().take(5) {
            println!("  {} {}:{} -> {}:{} [{}] {} ({})", c.protocol, c.local_address, c.local_port, c.remote_address, c.remote_port, c.state, c.process_name, c.pid);
        }

        let bw = get_app_bandwidth(&state).expect("get_app_bandwidth");
        println!("BANDWIDTH count={}", bw.len());
        for b in bw.iter().take(5) {
            println!("  {} conns={} total={}B bps={} exe={}", b.name, b.active_connections, b.total_bytes, b.bytes_per_sec, b.exe_path);
        }

        let susp = scan_suspicious_processes(&state).expect("scan_suspicious_processes");
        println!("SUSPICIOUS count={}", susp.len());
        for p in &susp {
            println!("  [{}] {} (pid={}, ext={}) exe={} reasons={:?}", p.risk_level, p.name, p.pid, p.has_external_connection, p.exe_path, p.reasons);
        }

        let tasks = list_scheduled_tasks().expect("list_scheduled_tasks");
        println!("TASKS count={}", tasks.len());
        for t in tasks.iter().take(5) {
            println!("  [{}|{}] {} => {} ({})", t.author, t.state, t.name, t.execute, t.arguments);
        }

        let privs = list_privacy_access(&state);
        println!("PRIVACY count={}", privs.len());

        let diag = get_network_diagnostics();
        println!("DIAG wifi={} ssid={:?} sig={:?} radio={} rx={} gw={} dns={:?} cf={:?} gg={:?}",
            diag.wifi_connected, diag.ssid, diag.signal_percent, diag.radio_type, diag.rx_mbps, diag.gateway, diag.dns_servers, diag.ping_cloudflare_ms, diag.ping_google_ms);

        let events = list_system_events().expect("list_system_events");
        println!("EVENTS count={}", events.len());
        for e in events.iter().take(3) {
            println!("  [{}|{}|{}] {} {}", e.time, e.level, e.log_name, e.provider, e.message);
        }

        let fw = list_firewall_blocks().expect("list_firewall_blocks");
        println!("FIREWALL rules={}", fw.len());
        assert!(block_app_firewall("/usr/bin/true").is_err());
        assert!(unblock_app_firewall("rule").is_err());

        let lan = scan_lan_devices().expect("scan_lan_devices");
        println!("LAN count={}", lan.len());
        for d in lan.iter().take(5) {
            println!("  {} {} [{}] iface={}", d.ip, d.mac, d.entry_type, d.interface_ip);
        }

        if Path::new("/usr/bin/ls").exists() {
            let rt = tokio::runtime::Runtime::new().expect("tokio runtime");
            let rep = rt
                .block_on(inspect_file_security("/usr/bin/ls".into(), None))
                .expect("inspect /usr/bin/ls");
            assert_eq!(rep.sha256.len(), 64);
            assert_eq!(rep.md5.len(), 32);
            assert_eq!(rep.sha1.len(), 40);
            assert_eq!(rep.blake3.len(), 64);
            assert!(rep.virustotal_url.ends_with(&rep.sha256));
            println!("FILE_INSPECT {} size={} sig={} sha256={}..", rep.file_name, rep.size_bytes, rep.signature_status, &rep.sha256[..12]);
        }
    }
}
