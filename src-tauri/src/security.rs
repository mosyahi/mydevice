use crate::models::{
    AppBandwidthEntry, FileSecurityReport, FirewallRuleItem, LanDevice, NetworkConnection,
    NetworkDiagnostics, PrivacyAccessEntry, ScheduledTaskItem, SecurityAuditReport,
    SecurityCheckItem, StartupItem, SuspiciousProcess, SystemEventItem, VirusTotalSummary,
};
use crate::monitor::{
    check_is_admin, run_hidden_powershell, run_hidden_powershell_with_stdin, MonitorState,
};
use crate::win_telemetry::get_process_other_io_bytes;
use chrono::{DateTime, Local, TimeZone, Utc};
use md5::Md5;
use sha1::Sha1;
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::Read;
use std::path::Path;
use std::process::Command;
use std::sync::Mutex;
use sysinfo::ProcessesToUpdate;

#[cfg(windows)]
use std::os::windows::process::CommandExt;
#[cfg(windows)]
use winreg::enums::*;
#[cfg(windows)]
use winreg::RegKey;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

pub fn run_security_audit() -> SecurityAuditReport {
    let is_admin = check_is_admin();
    let mut checks: Vec<SecurityCheckItem> = Vec::new();
    let mut score: i32 = 100;

    // Batch all 5 PowerShell-based checks into ONE single PowerShell invocation
    // (cuts 5 separate .NET cold starts down to 1 — ~80% faster and dramatically lower CPU!)
    let batch_script = format!(
        r#"
try {{
    $mp = Get-MpComputerStatus -ErrorAction Stop
    Write-Output ("DEFENDER|OK|" + $mp.AntivirusEnabled + "|" + $mp.RealTimeProtectionEnabled + "|" + $mp.AntivirusSignatureAge + "|" + $mp.AMProductVersion)
}} catch {{
    Write-Output "DEFENDER|ERR"
}}
try {{
    $profiles = Get-NetFirewallProfile -ErrorAction Stop | ForEach-Object {{ $_.Name + "=" + $_.Enabled }}
    Write-Output ("FIREWALL|OK|" + ($profiles -join ";"))
}} catch {{
    Write-Output "FIREWALL|ERR"
}}
if ({check_bl}) {{
    try {{
        $v = Get-BitLockerVolume -MountPoint "C:" -ErrorAction Stop
        Write-Output ("BITLOCKER|OK|" + $v.ProtectionStatus + "|" + $v.VolumeStatus + "|" + $v.EncryptionPercentage)
    }} catch {{
        $res = manage-bde -status C: 2>&1 | Out-String
        if ($res -match "Protection On|Fully Encrypted") {{
            Write-Output "BITLOCKER|OK|On|FullyEncrypted|100"
        }} elseif ($res -match "Protection Off|Fully Decrypted") {{
            Write-Output "BITLOCKER|OK|Off|FullyDecrypted|0"
        }} else {{
            Write-Output "BITLOCKER|NEED_ADMIN"
        }}
    }}
}} else {{
    Write-Output "BITLOCKER|NEED_ADMIN"
}}
try {{
    $hf = Get-HotFix -ErrorAction Stop | Where-Object {{ $_.InstalledOn }} | Sort-Object InstalledOn -Descending | Select-Object -First 1
    if ($hf) {{
        $days = [int]((Get-Date) - $hf.InstalledOn).TotalDays
        Write-Output ("WU|OK|" + $hf.HotFixID + "|" + $hf.InstalledOn.ToString("yyyy-MM-dd") + "|" + $days)
    }} else {{
        Write-Output "WU|NONE"
    }}
}} catch {{
    Write-Output "WU|ERR"
}}
try {{
    $p = Get-MpPreference -ErrorAction Stop
    Write-Output ("CFA|OK|" + $p.EnableControlledFolderAccess)
}} catch {{
    Write-Output "CFA|ERR"
}}
"#,
        check_bl = if is_admin { "$true" } else { "$false" }
    );

    let batch_out = run_hidden_powershell(&batch_script).unwrap_or_default();
    let mut defender_line = String::new();
    let mut firewall_line = String::new();
    let mut bitlocker_line = String::new();
    let mut wu_line = String::new();
    let mut cfa_line = String::new();

    for line in batch_out.lines().map(|l| l.trim()) {
        if let Some(rest) = line.strip_prefix("DEFENDER|") {
            defender_line = rest.to_string();
        } else if let Some(rest) = line.strip_prefix("FIREWALL|") {
            firewall_line = rest.to_string();
        } else if let Some(rest) = line.strip_prefix("BITLOCKER|") {
            bitlocker_line = rest.to_string();
        } else if let Some(rest) = line.strip_prefix("WU|") {
            wu_line = rest.to_string();
        } else if let Some(rest) = line.strip_prefix("CFA|") {
            cfa_line = rest.to_string();
        }
    }

    // 1. Windows Defender
    if defender_line.starts_with("OK|") {
        let parts: Vec<&str> = defender_line.split('|').collect();
        let av_on = parts.get(1).copied().unwrap_or("False").eq_ignore_ascii_case("True");
        let rtp_on = parts.get(2).copied().unwrap_or("False").eq_ignore_ascii_case("True");
        let sig_age = parts.get(3).and_then(|s| s.parse::<u32>().ok()).unwrap_or(99);
        let ver = parts.get(4).copied().unwrap_or("-");

        if av_on && rtp_on && sig_age <= 7 {
            checks.push(SecurityCheckItem {
                id: "defender".into(),
                title: "Windows Defender Antivirus".into(),
                status: "ok".into(),
                summary: "Proteksi real-time aktif & definisi terbaru".into(),
                detail: format!("Engine v{}, usia definisi virus: {} hari.", ver, sig_age),
            });
        } else if av_on && rtp_on {
            score -= 10;
            checks.push(SecurityCheckItem {
                id: "defender".into(),
                title: "Windows Defender Antivirus".into(),
                status: "warning".into(),
                summary: format!("Aktif, tetapi definisi sudah {} hari lalu", sig_age),
                detail: format!("Engine v{}. Disarankan update definisi Windows Defender.", ver),
            });
        } else {
            score -= 30;
            checks.push(SecurityCheckItem {
                id: "defender".into(),
                title: "Windows Defender Antivirus".into(),
                status: "critical".into(),
                summary: "Real-Time Protection tidak aktif!".into(),
                detail: "Pastikan antivirus aktif atau gunakan antivirus pihak ketiga yang terpercaya.".into(),
            });
        }
    } else {
        checks.push(SecurityCheckItem {
            id: "defender".into(),
            title: "Windows Defender Antivirus".into(),
            status: "unknown".into(),
            summary: "Tidak dapat membaca status Defender".into(),
            detail: "Mungkin antivirus pihak ketiga aktif atau layanan Defender dibatasi.".into(),
        });
    }

    // 2. Windows Firewall
    if firewall_line.starts_with("OK|") {
        let body = firewall_line.trim_start_matches("OK|");
        let mut disabled = Vec::new();
        let mut enabled = Vec::new();
        for item in body.split(';') {
            if let Some((k, v)) = item.split_once('=') {
                if v.eq_ignore_ascii_case("True") {
                    enabled.push(k.to_string());
                } else {
                    disabled.push(k.to_string());
                }
            }
        }
        if disabled.is_empty() && !enabled.is_empty() {
            checks.push(SecurityCheckItem {
                id: "firewall".into(),
                title: "Windows Defender Firewall".into(),
                status: "ok".into(),
                summary: "Semua profil firewall aktif".into(),
                detail: format!("Profil aktif: {}", enabled.join(", ")),
            });
        } else if !enabled.is_empty() {
            score -= 15;
            checks.push(SecurityCheckItem {
                id: "firewall".into(),
                title: "Windows Defender Firewall".into(),
                status: "warning".into(),
                summary: format!("Profil nonaktif: {}", disabled.join(", ")),
                detail: format!("Aktif: {} | Nonaktif: {}", enabled.join(", "), disabled.join(", ")),
            });
        } else {
            score -= 25;
            checks.push(SecurityCheckItem {
                id: "firewall".into(),
                title: "Windows Defender Firewall".into(),
                status: "critical".into(),
                summary: "Firewall nonaktif di semua profil!".into(),
                detail: "Aktifkan Windows Firewall untuk melindungi port jaringan laptop.".into(),
            });
        }
    } else {
        checks.push(SecurityCheckItem {
            id: "firewall".into(),
            title: "Windows Defender Firewall".into(),
            status: "unknown".into(),
            summary: "Status firewall tidak dapat dibaca".into(),
            detail: "Coba jalankan aplikasi sebagai Administrator.".into(),
        });
    }

    // 3. UAC (Pure Registry)
    #[cfg(windows)]
    {
        let uac_status = RegKey::predef(HKEY_LOCAL_MACHINE)
            .open_subkey("SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\System")
            .and_then(|k| k.get_value::<u32, _>("EnableLUA"));
        match uac_status {
            Ok(1) => checks.push(SecurityCheckItem {
                id: "uac".into(),
                title: "User Account Control (UAC)".into(),
                status: "ok".into(),
                summary: "UAC aktif melindungi perubahan sistem".into(),
                detail: "EnableLUA = 1. Aplikasi tidak bisa diam-diam mengambil hak Administrator.".into(),
            }),
            Ok(_) => {
                score -= 20;
                checks.push(SecurityCheckItem {
                    id: "uac".into(),
                    title: "User Account Control (UAC)".into(),
                    status: "critical".into(),
                    summary: "UAC dalam kondisi nonaktif!".into(),
                    detail: "Disarankan mengaktifkan UAC agar program mencurigakan tidak otomatis mendapat akses admin.".into(),
                });
            }
            Err(_) => checks.push(SecurityCheckItem {
                id: "uac".into(),
                title: "User Account Control (UAC)".into(),
                status: "unknown".into(),
                summary: "Gagal membaca registry UAC".into(),
                detail: "Tidak dapat mengakses HKLM Policies\\System.".into(),
            }),
        }
    }

    // 4. BitLocker
    if bitlocker_line.starts_with("OK|") {
        let parts: Vec<&str> = bitlocker_line.split('|').collect();
        let prot = parts.get(1).copied().unwrap_or("Off");
        let vol = parts.get(2).copied().unwrap_or("-");
        let pct = parts.get(3).copied().unwrap_or("0");
        if prot.eq_ignore_ascii_case("On") || prot == "1" {
            checks.push(SecurityCheckItem {
                id: "bitlocker".into(),
                title: "Enkripsi Drive C: (BitLocker)".into(),
                status: "ok".into(),
                summary: format!("Drive C: terenkripsi ({}%)", pct),
                detail: format!("Status: {} ({}). Data aman jika laptop hilang.", prot, vol),
            });
        } else {
            score -= 10;
            checks.push(SecurityCheckItem {
                id: "bitlocker".into(),
                title: "Enkripsi Drive C: (BitLocker)".into(),
                status: "warning".into(),
                summary: "Drive C: belum terenkripsi".into(),
                detail: format!("Status: {}. Pertimbangkan mengaktifkan Device Encryption / BitLocker.", vol),
            });
        }
    } else {
        checks.push(SecurityCheckItem {
            id: "bitlocker".into(),
            title: "Enkripsi Drive C: (BitLocker)".into(),
            status: "unknown".into(),
            summary: "Perlu hak Administrator untuk cek BitLocker".into(),
            detail: "Klik 'Restart sebagai Admin' di sidebar untuk memeriksa status enkripsi disk.".into(),
        });
    }

    // 5. Windows Update Recency
    if wu_line.starts_with("OK|") {
        let parts: Vec<&str> = wu_line.split('|').collect();
        let kb = parts.get(1).copied().unwrap_or("-");
        let date = parts.get(2).copied().unwrap_or("-");
        let days = parts.get(3).and_then(|d| d.parse::<i64>().ok()).unwrap_or(0);
        if days <= 45 {
            checks.push(SecurityCheckItem {
                id: "windows_update".into(),
                title: "Windows Security Update".into(),
                status: "ok".into(),
                summary: format!("Update terakhir {} ({} hari lalu)", kb, days),
                detail: format!("Patch {} terpasang pada {}.", kb, date),
            });
        } else {
            score -= 10;
            checks.push(SecurityCheckItem {
                id: "windows_update".into(),
                title: "Windows Security Update".into(),
                status: "warning".into(),
                summary: format!("Update terakhir sudah {} hari lalu ({})", days, date),
                detail: format!("Patch terakhir: {}. Buka Windows Update untuk mengecek patch terbaru.", kb),
            });
        }
    } else {
        checks.push(SecurityCheckItem {
            id: "windows_update".into(),
            title: "Windows Security Update".into(),
            status: "unknown".into(),
            summary: "Riwayat patch tidak terbaca".into(),
            detail: "Periksa langsung di menu Settings > Windows Update.".into(),
        });
    }

    // 6. Windows SmartScreen Filter (Pure Registry)
    #[cfg(windows)]
    {
        let ss = RegKey::predef(HKEY_LOCAL_MACHINE)
            .open_subkey("SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Explorer")
            .and_then(|k| k.get_value::<String, _>("SmartScreenEnabled"));
        match ss {
            Ok(val) if val.eq_ignore_ascii_case("Off") => {
                score -= 10;
                checks.push(SecurityCheckItem {
                    id: "smartscreen".into(),
                    title: "Windows SmartScreen Filter".into(),
                    status: "warning".into(),
                    summary: "SmartScreen dalam kondisi nonaktif".into(),
                    detail: "Aktifkan SmartScreen di Windows Security untuk memblokir file unduhan berbahaya.".into(),
                });
            }
            Ok(val) => checks.push(SecurityCheckItem {
                id: "smartscreen".into(),
                title: "Windows SmartScreen Filter".into(),
                status: "ok".into(),
                summary: format!("SmartScreen aktif ({})", val),
                detail: "Melindungi sistem dari aplikasi asing dan file unduhan tidak dikenal.".into(),
            }),
            Err(_) => checks.push(SecurityCheckItem {
                id: "smartscreen".into(),
                title: "Windows SmartScreen Filter".into(),
                status: "ok".into(),
                summary: "SmartScreen menggunakan pengaturan bawaan Windows".into(),
                detail: "Tidak ditemukan override yang menonaktifkan SmartScreen.".into(),
            }),
        }
    }

    // 7. Remote Desktop (RDP) Exposure Check (Pure Registry)
    #[cfg(windows)]
    {
        let rdp = RegKey::predef(HKEY_LOCAL_MACHINE)
            .open_subkey("SYSTEM\\CurrentControlSet\\Control\\Terminal Server")
            .and_then(|k| k.get_value::<u32, _>("fDenyTSConnections"));
        match rdp {
            Ok(1) => checks.push(SecurityCheckItem {
                id: "rdp".into(),
                title: "Remote Desktop (RDP) Exposure".into(),
                status: "ok".into(),
                summary: "Remote Desktop nonaktif (port 3389 tertutup)".into(),
                detail: "Mengurangi permukaan serangan jarak jauh pada jaringan publik/Wi-Fi.".into(),
            }),
            Ok(0) => {
                score -= 10;
                checks.push(SecurityCheckItem {
                    id: "rdp".into(),
                    title: "Remote Desktop (RDP) Exposure".into(),
                    status: "warning".into(),
                    summary: "Remote Desktop aktif — pastikan hanya dipakai jika perlu".into(),
                    detail: "Jika tidak menggunakan RDP, nonaktifkan di Settings > System > Remote Desktop.".into(),
                });
            }
            _ => {}
        }
    }

    // 8. Ransomware Protection (Controlled Folder Access)
    if let Some(val) = cfa_line.strip_prefix("OK|") {
        let v = val.trim();
        if v == "1" {
            checks.push(SecurityCheckItem {
                id: "ransomware_cfa".into(),
                title: "Ransomware Protection (Controlled Folder)".into(),
                status: "ok".into(),
                summary: "Controlled Folder Access aktif".into(),
                detail: "Folder penting (Documents, Pictures, Desktop) terlindungi dari enkripsi aplikasi asing.".into(),
            });
        } else {
            checks.push(SecurityCheckItem {
                id: "ransomware_cfa".into(),
                title: "Ransomware Protection (Controlled Folder)".into(),
                status: "unknown".into(),
                summary: "Controlled Folder Access belum diaktifkan (opsional)".into(),
                detail: "Dapat diaktifkan di Windows Security > Virus & threat protection > Ransomware protection.".into(),
            });
        }
    }

    SecurityAuditReport {
        score: score.clamp(0, 100) as u8,
        is_admin,
        checked_at: Local::now().format("%H:%M:%S").to_string(),
        checks,
    }
}

fn parse_ps_json_array<T: serde::de::DeserializeOwned>(raw: &str) -> Result<Vec<T>, serde_json::Error> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed == "[]" || trimmed == "null" {
        return Ok(Vec::new());
    }
    if trimmed.starts_with('[') {
        serde_json::from_str::<Vec<T>>(trimmed)
    } else {
        serde_json::from_str::<T>(trimmed).map(|single| vec![single])
    }
}

fn extract_exe_from_command(cmd: &str) -> Option<String> {
    let trimmed = cmd.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Some(rest) = trimmed.strip_prefix('"') {
        rest.split('"').next().map(|s| s.to_string())
    } else {
        // Strictly ASCII lowercase preserves 1:1 byte lengths even on non-ASCII Unicode paths
        let lower = trimmed.to_ascii_lowercase();
        if let Some(idx) = lower.find(".exe") {
            Some(trimmed[..idx + 4].to_string())
        } else {
            trimmed.split_whitespace().next().map(|s| s.to_string())
        }
    }
}

fn estimate_startup_impact(name: &str, command: &str) -> (String, String) {
    let combined = format!("{} {}", name, command).to_lowercase();
    let heavy_keywords = [
        "discord", "steam", "epicgames", "teams", "onedrive", "spotify", "docker", "adobe",
        "creative cloud", "brave", "chrome", "msedge", "slack", "whatsapp", "telegram", "bluestacks",
        "mumu", "vanguard", "riot", "origin", "ea app", "dropbox", "google drive",
    ];
    if heavy_keywords.iter().any(|k| combined.contains(k)) {
        return (
            "High".into(),
            "Aplikasi berat / Electron / sync background".into(),
        );
    }

    let medium_keywords = [
        "update", "updater", "helper", "launcher", "tray", "cloud", "antivirus", "security",
        "realtek", "intel", "nvidia", "amd", "synaptics", "logitech", "razer", "corsair",
    ];
    if let Some(exe) = extract_exe_from_command(command) {
        if let Ok(meta) = fs::metadata(&exe) {
            let size_mb = meta.len() as f64 / 1_048_576.0;
            if size_mb >= 40.0 {
                return (
                    "High".into(),
                    format!("Binary besar ({:.0} MB)", size_mb),
                );
            }
            if size_mb >= 8.0 {
                return (
                    "Medium".into(),
                    format!("Binary menengah ({:.1} MB)", size_mb),
                );
            }
        }
    }

    if medium_keywords.iter().any(|k| combined.contains(k)) {
        return ("Medium".into(), "Service / updater sistem".into());
    }

    ("Low".into(), "Utilitas ringan".into())
}

pub fn list_startup_items() -> Vec<StartupItem> {
    let mut items: Vec<StartupItem> = Vec::new();
    let is_admin = check_is_admin();

    #[cfg(windows)]
    {
        let reg_sources: Vec<(winreg::HKEY, &str, &str, &str, bool)> = vec![
            (
                HKEY_CURRENT_USER,
                "Software\\Microsoft\\Windows\\CurrentVersion\\Run",
                "HKCU\\...\\Run",
                "User",
                true,
            ),
            (
                HKEY_LOCAL_MACHINE,
                "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run",
                "HKLM\\...\\Run",
                "Machine",
                is_admin,
            ),
            (
                HKEY_LOCAL_MACHINE,
                "SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Run",
                "HKLM\\WOW6432Node\\...\\Run",
                "Machine",
                is_admin,
            ),
        ];

        for (hive, subkey, loc_label, scope, can_delete) in reg_sources {
            if let Ok(key) = RegKey::predef(hive).open_subkey(subkey) {
                for (name, val) in key.enum_values().flatten() {
                    let cmd = val.to_string();
                    let (impact, impact_reason) = estimate_startup_impact(&name, &cmd);
                    let id = format!("REG|{}|{}|{}", scope, subkey, name);
                    items.push(StartupItem {
                        id,
                        name,
                        command: cmd,
                        location: loc_label.to_string(),
                        scope: scope.to_string(),
                        can_delete,
                        impact,
                        impact_reason,
                    });
                }
            }
        }
    }

    let mut folder_sources: Vec<(String, &str, bool)> = Vec::new();
    if let Ok(appdata) = std::env::var("APPDATA") {
        folder_sources.push((
            format!("{}\\Microsoft\\Windows\\Start Menu\\Programs\\Startup", appdata),
            "User Folder",
            true,
        ));
    }
    folder_sources.push((
        "C:\\ProgramData\\Microsoft\\Windows\\Start Menu\\Programs\\Startup".to_string(),
        "Common Folder",
        is_admin,
    ));

    for (folder, scope, can_delete) in folder_sources {
        if let Ok(entries) = fs::read_dir(&folder) {
            for entry in entries.flatten() {
                let path = entry.path();
                if path.is_file() {
                    let fname = entry.file_name().to_string_lossy().to_string();
                    if fname.eq_ignore_ascii_case("desktop.ini") {
                        continue;
                    }
                    let full = path.to_string_lossy().to_string();
                    let (impact, impact_reason) = estimate_startup_impact(&fname, &full);
                    items.push(StartupItem {
                        id: format!("FILE|{}", full),
                        name: fname,
                        command: full,
                        location: folder.clone(),
                        scope: scope.to_string(),
                        can_delete,
                        impact,
                        impact_reason,
                    });
                }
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

pub fn remove_startup_item(id: &str) -> Result<String, String> {
    if let Some(file_path) = id.strip_prefix("FILE|") {
        let p = Path::new(file_path);
        if !p.exists() {
            return Err("File startup tidak ditemukan.".into());
        }
        crate::storage::delete_to_recycle_bin_safe(p)?;
        return Ok(format!("Startup shortcut '{}' dipindahkan ke Recycle Bin.", file_path));
    }

    #[cfg(windows)]
    if let Some(rest) = id.strip_prefix("REG|") {
        let parts: Vec<&str> = rest.splitn(3, '|').collect();
        if parts.len() != 3 {
            return Err("Format ID startup tidak valid.".into());
        }
        let scope = parts[0];
        let subkey = parts[1];
        let value_name = parts[2];

        let hive = if scope == "User" {
            HKEY_CURRENT_USER
        } else {
            HKEY_LOCAL_MACHINE
        };
        let key = RegKey::predef(hive)
            .open_subkey_with_flags(subkey, KEY_SET_VALUE)
            .map_err(|e| {
                format!(
                    "Gagal membuka Registry untuk menghapus '{}': {}. Jalankan sebagai Administrator jika ini startup Machine.",
                    value_name, e
                )
            })?;
        key.delete_value(value_name)
            .map_err(|e| format!("Gagal menghapus entry '{}': {e}", value_name))?;
        return Ok(format!("Entry startup '{}' berhasil dihapus dari Registry.", value_name));
    }

    Err("Tipe item startup tidak dikenali.".into())
}

fn split_host_port(addr: &str) -> (String, String) {
    if addr.starts_with('[') {
        if let Some(idx) = addr.rfind("]:") {
            return (addr[..=idx].to_string(), addr[idx + 2..].to_string());
        }
    }
    if let Some(idx) = addr.rfind(':') {
        return (addr[..idx].to_string(), addr[idx + 1..].to_string());
    }
    (addr.to_string(), "-".to_string())
}

pub fn list_network_connections(state: &Mutex<MonitorState>) -> Result<Vec<NetworkConnection>, String> {
    let mut pid_map: HashMap<u32, String> = HashMap::new();
    {
        let mut guard = state
            .lock()
            .map_err(|_| "Gagal mengunci state monitor".to_string())?;
        guard.ensure_initialized();
        guard
            .sys
            .refresh_processes(ProcessesToUpdate::All, true);
        for (pid, proc_) in guard.sys.processes() {
            pid_map.insert(pid.as_u32(), proc_.name().to_string_lossy().to_string());
        }
    }

    let mut cmd = Command::new("netstat");
    cmd.args(["-ano"]);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let output = cmd
        .output()
        .map_err(|e| format!("Gagal menjalankan netstat: {e}"))?;
    let stdout = String::from_utf8_lossy(&output.stdout);

    let mut conns: Vec<NetworkConnection> = Vec::new();
    for line in stdout.lines() {
        let trimmed = line.trim();
        if !(trimmed.starts_with("TCP") || trimmed.starts_with("UDP")) {
            continue;
        }
        let cols: Vec<&str> = trimmed.split_whitespace().collect();
        if cols[0] == "TCP" && cols.len() >= 5 {
            let (l_host, l_port) = split_host_port(cols[1]);
            let (r_host, r_port) = split_host_port(cols[2]);
            let state_str = cols[3].to_string();
            let pid = cols[4].parse::<u32>().unwrap_or(0);
            let proc_name = pid_map
                .get(&pid)
                .cloned()
                .unwrap_or_else(|| if pid == 0 { "System Idle".into() } else { "System".into() });
            conns.push(NetworkConnection {
                protocol: "TCP".into(),
                local_address: l_host,
                local_port: l_port,
                remote_address: r_host,
                remote_port: r_port,
                state: state_str,
                pid,
                process_name: proc_name,
            });
        } else if cols[0] == "UDP" && cols.len() >= 4 {
            let (l_host, l_port) = split_host_port(cols[1]);
            let (r_host, r_port) = split_host_port(cols[2]);
            let pid = cols[3].parse::<u32>().unwrap_or(0);
            let proc_name = pid_map
                .get(&pid)
                .cloned()
                .unwrap_or_else(|| if pid == 0 { "System Idle".into() } else { "System".into() });
            conns.push(NetworkConnection {
                protocol: "UDP".into(),
                local_address: l_host,
                local_port: l_port,
                remote_address: r_host,
                remote_port: r_port,
                state: "LISTEN/OPEN".into(),
                pid,
                process_name: proc_name,
            });
        }
    }

    conns.sort_by(|a, b| {
        let rank = |s: &str| match s {
            "ESTABLISHED" => 0,
            "LISTENING" => 1,
            "LISTEN/OPEN" => 2,
            _ => 3,
        };
        rank(&a.state)
            .cmp(&rank(&b.state))
            .then_with(|| a.process_name.cmp(&b.process_name))
    });

    Ok(conns)
}

/// Measures per-application live network/socket throughput using Win32 GetProcessIoCounters
/// combined with active TCP/UDP connections, grouped by application name for 1-click Firewall blocking.
pub fn get_app_bandwidth(state: &Mutex<MonitorState>) -> Result<Vec<AppBandwidthEntry>, String> {
    let conns = list_network_connections(state)?;

    // Collect PIDs with active connections (ESTABLISHED TCP or open UDP)
    let mut pid_conns: HashMap<u32, (usize, HashSet<String>)> = HashMap::new();
    for c in &conns {
        if c.pid <= 4 {
            continue;
        }
        let is_active = c.state == "ESTABLISHED" || c.protocol == "UDP";
        if !is_active {
            continue;
        }
        let entry = pid_conns.entry(c.pid).or_insert_with(|| (0, HashSet::new()));
        entry.0 += 1;
        if !c.remote_address.is_empty()
            && c.remote_address != "*"
            && c.remote_address != "0.0.0.0"
            && c.remote_address != "[::]"
            && !c.remote_address.starts_with("127.")
            && c.remote_address != "::1"
            && c.remote_address != "[::1]"
        {
            entry.1.insert(c.remote_address.clone());
        }
    }

    let mut guard = state
        .lock()
        .map_err(|_| "Gagal mengunci state monitor".to_string())?;
    guard.ensure_initialized();

    let elapsed = guard.last_bandwidth_sample.elapsed().as_secs_f64().max(0.5);
    guard.last_bandwidth_sample = std::time::Instant::now();

    let mut grouped: HashMap<String, AppBandwidthEntry> = HashMap::new();
    let mut next_prev_io: HashMap<u32, u64> = HashMap::new();

    // Sample all network-active PIDs + any siblings sharing the same app name (for multi-process browsers)
    let mut active_app_names: HashSet<String> = HashSet::new();
    for pid_u32 in pid_conns.keys() {
        if let Some(p) = guard.sys.process(sysinfo::Pid::from_u32(*pid_u32)) {
            active_app_names.insert(p.name().to_string_lossy().to_lowercase());
        }
    }

    for (pid, proc_) in guard.sys.processes() {
        let pid_u32 = pid.as_u32();
        let name = proc_.name().to_string_lossy().to_string();
        let key = name.to_lowercase();
        let has_conn = pid_conns.contains_key(&pid_u32);
        if !has_conn && !active_app_names.contains(&key) {
            continue;
        }

        let total_other = get_process_other_io_bytes(pid_u32).unwrap_or(0);
        let prev = guard.prev_pid_other_io.get(&pid_u32).copied();
        next_prev_io.insert(pid_u32, total_other);

        let delta_bps = match prev {
            Some(p) => ((total_other.saturating_sub(p) as f64) / elapsed) as u64,
            None => 0,
        };

        let exe_path = proc_
            .exe()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_default();

        let (conn_count, remotes) = pid_conns
            .get(&pid_u32)
            .map(|(cnt, set)| (*cnt, set.clone()))
            .unwrap_or((0, HashSet::new()));

        let entry = grouped.entry(key).or_insert_with(|| AppBandwidthEntry {
            name: name.clone(),
            exe_path: exe_path.clone(),
            pids: Vec::new(),
            active_connections: 0,
            bytes_per_sec: 0,
            total_bytes: 0,
            remote_hosts: Vec::new(),
        });

        entry.pids.push(pid_u32);
        entry.active_connections += conn_count;
        entry.bytes_per_sec = entry.bytes_per_sec.saturating_add(delta_bps);
        entry.total_bytes = entry.total_bytes.saturating_add(total_other);
        if entry.exe_path.is_empty() && !exe_path.is_empty() {
            entry.exe_path = exe_path;
        }
        for host in remotes {
            if entry.remote_hosts.len() < 4 && !entry.remote_hosts.contains(&host) {
                entry.remote_hosts.push(host);
            }
        }
    }

    guard.prev_pid_other_io = next_prev_io;

    let mut list: Vec<AppBandwidthEntry> = grouped.into_values().collect();
    list.sort_by(|a, b| {
        b.bytes_per_sec
            .cmp(&a.bytes_per_sec)
            .then_with(|| b.active_connections.cmp(&a.active_connections))
            .then_with(|| b.total_bytes.cmp(&a.total_bytes))
    });
    Ok(list)
}

/// Scans running processes for risky execution paths (%TEMP%, Downloads, Public) or unsigned executables with external connections.
pub fn scan_suspicious_processes(state: &Mutex<MonitorState>) -> Result<Vec<SuspiciousProcess>, String> {
    let conns = list_network_connections(state)?;
    let external_pids: HashSet<u32> = conns
        .iter()
        .filter(|c| {
            c.state == "ESTABLISHED"
                && !c.remote_address.starts_with("127.")
                && !c.remote_address.starts_with("::1")
                && c.remote_address != "[::1]"
                && c.remote_address != "0.0.0.0"
                && c.remote_address != "[::]"
        })
        .map(|c| c.pid)
        .collect();

    let candidates: Vec<(u32, String, String, bool)> = {
        let mut guard = state
            .lock()
            .map_err(|_| "Gagal mengunci state monitor".to_string())?;
        guard.ensure_initialized();
        guard.sys.refresh_processes(ProcessesToUpdate::All, true);

        guard
            .sys
            .processes()
            .iter()
            .filter_map(|(pid, proc_)| {
                let exe = proc_.exe()?.to_string_lossy().to_string();
                if exe.is_empty() {
                    return None;
                }
                let pid_u32 = pid.as_u32();
                let name = proc_.name().to_string_lossy().to_string();
                let lower = exe.to_lowercase();
                let is_temp_or_dl = lower.contains("\\appdata\\local\\temp\\")
                    || lower.contains("\\windows\\temp\\")
                    || lower.contains("\\users\\public\\")
                    || lower.contains("\\downloads\\");
                let has_ext = external_pids.contains(&pid_u32);
                if is_temp_or_dl || has_ext {
                    Some((pid_u32, name, exe, has_ext))
                } else {
                    None
                }
            })
            .collect()
    };

    // Deduplicate exe paths for fast batch Authenticode signature check in a single PowerShell call
    let unique_paths: Vec<String> = candidates
        .iter()
        .map(|c| c.2.clone())
        .collect::<HashSet<_>>()
        .into_iter()
        .collect();

    let mut sig_map: HashMap<String, String> = HashMap::new();
    if !unique_paths.is_empty() {
        // Safely pass paths over stdin so no file path can ever inject PowerShell code
        let stdin_payload = unique_paths.join("\n");
        let script = r#"
$input | ForEach-Object {
    $p = $_.Trim()
    if ($p.Length -gt 0) {
        $s = Get-AuthenticodeSignature -LiteralPath $p -ErrorAction SilentlyContinue
        $st = if ($s) { $s.Status.ToString() } else { 'Unknown' }
        Write-Output ($p + '|' + $st)
    }
}
"#;
        if let Ok(out) = run_hidden_powershell_with_stdin(script, &stdin_payload) {
            for line in out.lines() {
                if let Some((p, st)) = line.rsplit_once('|') {
                    sig_map.insert(p.trim().to_lowercase(), st.trim().to_string());
                }
            }
        }
    }

    let mut results: Vec<SuspiciousProcess> = Vec::new();
    let mut seen_exe: HashSet<String> = HashSet::new();

    for (pid, name, exe, has_ext) in candidates {
        let lower = exe.to_lowercase();
        if !seen_exe.insert(lower.clone()) {
            continue;
        }
        let sig = sig_map
            .get(&lower)
            .cloned()
            .unwrap_or_else(|| "Unknown".into());
        let mut reasons: Vec<String> = Vec::new();

        if lower.contains("\\appdata\\local\\temp\\") || lower.contains("\\windows\\temp\\") {
            reasons.push("Berjalan dari folder Temp (lokasi umum dropper/skrip sementara)".into());
        }
        if lower.contains("\\downloads\\") {
            reasons.push("Berjalan langsung dari folder Downloads".into());
        }
        if lower.contains("\\users\\public\\") {
            reasons.push("Berjalan dari folder Users\\Public".into());
        }
        let is_unsigned = sig != "Valid" && sig != "Unknown";
        if is_unsigned && has_ext {
            reasons.push(format!(
                "Memiliki koneksi internet aktif tanpa tanda tangan digital valid ({})",
                sig
            ));
        } else if is_unsigned && !reasons.is_empty() {
            reasons.push(format!("Tanda tangan digital tidak valid ({})", sig));
        }

        if !reasons.is_empty() {
            let risk_level = if (lower.contains("\\temp\\") || lower.contains("\\public\\"))
                && (is_unsigned || has_ext)
            {
                "high".to_string()
            } else {
                "medium".to_string()
            };
            results.push(SuspiciousProcess {
                pid,
                name,
                exe_path: exe,
                risk_level,
                reasons,
                signature_status: sig,
                has_external_connection: has_ext,
            });
        }
    }

    results.sort_by(|a, b| a.risk_level.cmp(&b.risk_level));
    Ok(results)
}

pub fn list_scheduled_tasks() -> Result<Vec<ScheduledTaskItem>, String> {
    let script = r#"
$tasks = Get-ScheduledTask -ErrorAction SilentlyContinue | Where-Object {
    $_.State -ne 'Disabled' -and $_.TaskPath -notlike '\Microsoft\Windows\*' -and $_.TaskPath -notlike '\Microsoft\Office\*'
} | Select-Object -First 80 | ForEach-Object {
    $act = $_.Actions | Select-Object -First 1
    [PSCustomObject]@{
        name = [string]$_.TaskName
        taskPath = [string]$_.TaskPath
        state = [string]$_.State
        execute = [string]$act.Execute
        arguments = [string]$act.Arguments
        author = [string]$_.Author
    }
}
if ($null -eq $tasks) { Write-Output "[]" } else { ConvertTo-Json -Compress -InputObject @($tasks) }
"#;
    let out = run_hidden_powershell(script)?;
    parse_ps_json_array::<ScheduledTaskItem>(&out)
        .map_err(|e| format!("Gagal mem-parsing Scheduled Tasks: {e}"))
}

fn filetime_to_unix_secs(ft: u64) -> Option<i64> {
    if ft == 0 {
        return None;
    }
    // Windows FILETIME: 100-nanosecond intervals since 1601-01-01
    const EPOCH_DIFF_SECS: u64 = 11_644_473_600;
    let total_secs = ft / 10_000_000;
    if total_secs < EPOCH_DIFF_SECS {
        return None;
    }
    Some((total_secs - EPOCH_DIFF_SECS) as i64)
}

fn filetime_to_local_string(ft: u64) -> String {
    if ft == 0 {
        return "Belum pernah".into();
    }
    let Some(unix_secs) = filetime_to_unix_secs(ft) else {
        return "-".into();
    };
    match Utc.timestamp_opt(unix_secs, 0).single() {
        Some(dt) => {
            let local_dt: DateTime<Local> = dt.into();
            local_dt.format("%Y-%m-%d %H:%M").to_string()
        }
        None => "-".into(),
    }
}

/// Validates whether a CapabilityAccessManager Registry entry is genuinely active right now.
/// Rejects stale Windows Registry entries where LastUsedTimeStop remained 0 after a crash/unclean exit
/// or before the current Windows boot session.
fn is_privacy_entry_truly_active(
    start_ft: u64,
    stop_ft: u64,
    boot_unix_secs: i64,
    require_running_exe: bool,
    app_name_lower: &str,
    decoded_path_lower: &str,
    running_names: &HashSet<String>,
    running_paths: &HashSet<String>,
) -> bool {
    if stop_ft != 0 {
        return false;
    }
    let Some(start_unix) = filetime_to_unix_secs(start_ft) else {
        return false;
    };
    // A session started before the current Windows boot cannot still be active now
    if start_unix < boot_unix_secs.saturating_sub(10) {
        return false;
    }
    if require_running_exe {
        return running_names.contains(app_name_lower) || running_paths.contains(decoded_path_lower);
    }
    true
}

pub fn list_privacy_access(state: &Mutex<MonitorState>) -> Vec<PrivacyAccessEntry> {
    let mut entries: Vec<(u64, PrivacyAccessEntry)> = Vec::new();

    // Snapshot currently running process names & paths to eliminate stale Registry false positives
    let (running_names, running_paths) = {
        let mut names = HashSet::new();
        let mut paths = HashSet::new();
        if let Ok(mut guard) = state.lock() {
            guard.ensure_initialized();
            // Reuse fresh process snapshot from capture_snapshot (< 3s old) to avoid redundant Watchdog rescans
            if guard.last_process_refresh.elapsed().as_secs() >= 3 {
                guard.sys.refresh_processes_specifics(
                    ProcessesToUpdate::All,
                    true,
                    sysinfo::ProcessRefreshKind::nothing()
                        .with_exe(sysinfo::UpdateKind::OnlyIfNotSet),
                );
                guard.last_process_refresh = std::time::Instant::now();
            }
            for proc_ in guard.sys.processes().values() {
                names.insert(proc_.name().to_string_lossy().to_lowercase());
                if let Some(exe) = proc_.exe() {
                    paths.insert(exe.to_string_lossy().to_lowercase());
                }
            }
        }
        (names, paths)
    };

    let boot_unix_secs = Utc::now().timestamp() - (sysinfo::System::uptime() as i64);

    #[cfg(windows)]
    {
        let devices = [("Camera", "webcam"), ("Microphone", "microphone")];
        for (label, key_name) in devices {
            let base = format!(
                "Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\{}",
                key_name
            );
            if let Ok(root) = RegKey::predef(HKEY_CURRENT_USER).open_subkey(&base) {
                // Packaged UWP apps
                for sub_name in root.enum_keys().flatten() {
                    if sub_name.eq_ignore_ascii_case("NonPackaged") {
                        continue;
                    }
                    if let Ok(sub) = root.open_subkey(&sub_name) {
                        let start: u64 = sub.get_value("LastUsedTimeStart").unwrap_or(0);
                        let stop: u64 = sub.get_value("LastUsedTimeStop").unwrap_or(0);
                        if start > 0 {
                            let app_name = sub_name.split('_').next().unwrap_or(&sub_name).to_string();
                            let is_active = is_privacy_entry_truly_active(
                                start,
                                stop,
                                boot_unix_secs,
                                false,
                                &app_name.to_lowercase(),
                                &sub_name.to_lowercase(),
                                &running_names,
                                &running_paths,
                            );
                            entries.push((
                                start,
                                PrivacyAccessEntry {
                                    device: label.into(),
                                    app_name,
                                    app_path: sub_name,
                                    is_active_now: is_active,
                                    last_used_at: filetime_to_local_string(start),
                                },
                            ));
                        }
                    }
                }
                // Desktop Win32 (NonPackaged) apps
                if let Ok(np) = root.open_subkey("NonPackaged") {
                    for sub_name in np.enum_keys().flatten() {
                        if let Ok(sub) = np.open_subkey(&sub_name) {
                            let start: u64 = sub.get_value("LastUsedTimeStart").unwrap_or(0);
                            let stop: u64 = sub.get_value("LastUsedTimeStop").unwrap_or(0);
                            if start > 0 {
                                let decoded_path = sub_name.replace('#', "\\");
                                let app_name = Path::new(&decoded_path)
                                    .file_name()
                                    .map(|n| n.to_string_lossy().to_string())
                                    .unwrap_or_else(|| decoded_path.clone());
                                let is_active = is_privacy_entry_truly_active(
                                    start,
                                    stop,
                                    boot_unix_secs,
                                    true,
                                    &app_name.to_lowercase(),
                                    &decoded_path.to_lowercase(),
                                    &running_names,
                                    &running_paths,
                                );
                                entries.push((
                                    start,
                                    PrivacyAccessEntry {
                                        device: label.into(),
                                        app_name,
                                        app_path: decoded_path,
                                        is_active_now: is_active,
                                        last_used_at: filetime_to_local_string(start),
                                    },
                                ));
                            }
                        }
                    }
                }
            }
        }
    }

    // Active now first, then newest timestamp
    entries.sort_by(|a, b| {
        b.1.is_active_now
            .cmp(&a.1.is_active_now)
            .then_with(|| b.0.cmp(&a.0))
    });
    entries.into_iter().take(60).map(|(_, e)| e).collect()
}

fn ping_host_ms(host: &str) -> Option<u32> {
    let mut cmd = Command::new("ping");
    cmd.args(["-n", "1", "-w", "1500", host]);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let out = cmd.output().ok()?;
    let text = String::from_utf8_lossy(&out.stdout);
    // Matches "time=14ms", "time<1ms", or localized "waktu=14ms"
    for token in text.split_whitespace() {
        let lower = token.to_lowercase();
        if (lower.starts_with("time=") || lower.starts_with("waktu=")) && lower.ends_with("ms") {
            let num = lower
                .split_once('=')
                .map(|(_, v)| v.trim_end_matches("ms"))
                .unwrap_or("");
            if let Ok(ms) = num.parse::<u32>() {
                return Some(ms);
            }
        } else if lower.contains("<1ms") {
            return Some(1);
        }
    }
    None
}

pub fn get_network_diagnostics() -> NetworkDiagnostics {
    let mut wifi_connected = false;
    let mut ssid = String::new();
    let mut signal_percent: Option<u8> = None;
    let mut radio_type = String::new();
    let mut rx_mbps = String::new();
    let mut tx_mbps = String::new();

    let mut wlan_cmd = Command::new("netsh");
    wlan_cmd.args(["wlan", "show", "interfaces"]);
    #[cfg(windows)]
    wlan_cmd.creation_flags(CREATE_NO_WINDOW);

    if let Ok(out) = wlan_cmd.output() {
        let text = String::from_utf8_lossy(&out.stdout);
        for line in text.lines() {
            if let Some((k, v)) = line.split_once(':') {
                let key = k.trim().to_lowercase();
                let val = v.trim().to_string();
                if key == "state" && val.to_lowercase().contains("connected") && !val.to_lowercase().contains("disconnected") {
                    wifi_connected = true;
                } else if key == "ssid" && ssid.is_empty() {
                    ssid = val;
                } else if key == "signal" {
                    signal_percent = val.trim_end_matches('%').trim().parse::<u8>().ok();
                } else if key == "radio type" {
                    radio_type = val;
                } else if key.starts_with("receive rate") {
                    rx_mbps = format!("{} Mbps", val);
                } else if key.starts_with("transmit rate") {
                    tx_mbps = format!("{} Mbps", val);
                }
            }
        }
    }

    let gw_script = r#"
$cfg = Get-NetIPConfiguration -ErrorAction SilentlyContinue | Where-Object { $_.IPv4DefaultGateway -ne $null } | Select-Object -First 1
$gw = if ($cfg) { [string]$cfg.IPv4DefaultGateway.NextHop } else { "-" }
$dns = if ($cfg) { ($cfg.DNSServer.ServerAddresses | Where-Object { $_ -match '^\d+\.' } | Select-Object -Unique) -join "," } else { "" }
Write-Output "$gw|$dns"
"#;
    let mut gateway = "-".to_string();
    let mut dns_servers: Vec<String> = Vec::new();
    if let Ok(out) = run_hidden_powershell(gw_script) {
        if let Some((g, d)) = out.trim().split_once('|') {
            if !g.is_empty() {
                gateway = g.to_string();
            }
            dns_servers = d
                .split(',')
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .collect();
        }
    }

    let ping_cloudflare_ms = ping_host_ms("1.1.1.1");
    let ping_google_ms = ping_host_ms("8.8.8.8");

    NetworkDiagnostics {
        wifi_connected,
        ssid,
        signal_percent,
        radio_type,
        rx_mbps,
        tx_mbps,
        gateway,
        dns_servers,
        ping_cloudflare_ms,
        ping_google_ms,
    }
}

pub fn list_system_events() -> Result<Vec<SystemEventItem>, String> {
    let script = r#"
$events = Get-WinEvent -FilterHashtable @{ LogName='System','Application'; Level=1,2 } -MaxEvents 25 -ErrorAction SilentlyContinue | ForEach-Object {
    $msg = if ($_.Message) { ($_.Message -replace '\r?\n', ' ').Trim() } else { "(Tidak ada detail)" }
    if ($msg.Length -gt 220) { $msg = $msg.Substring(0, 220) + "..." }
    [PSCustomObject]@{
        time = $_.TimeCreated.ToString("yyyy-MM-dd HH:mm:ss")
        logName = [string]$_.LogName
        level = if ($_.Level -eq 1) { "Critical" } else { "Error" }
        provider = [string]$_.ProviderName
        eventId = [uint32]$_.Id
        message = $msg
    }
}
if ($null -eq $events) { Write-Output "[]" } else { ConvertTo-Json -Compress -InputObject @($events) }
"#;
    let out = run_hidden_powershell(script)?;
    parse_ps_json_array::<SystemEventItem>(&out)
        .map_err(|e| format!("Gagal membaca Event Log Windows: {e}"))
}

pub async fn inspect_file_security(
    path_str: String,
    vt_api_key: Option<String>,
) -> Result<FileSecurityReport, String> {
    let path_clone = path_str.clone();
    let base_report = tauri::async_runtime::spawn_blocking(move || -> Result<FileSecurityReport, String> {
        let p = Path::new(&path_clone);
        if !p.exists() || !p.is_file() {
            return Err(format!("File tidak ditemukan: {}", path_clone));
        }
        let meta = fs::metadata(p).map_err(|e| format!("Gagal membaca metadata file: {e}"))?;
        let size_bytes = meta.len();
        let file_name = p
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| path_clone.clone());

        let mut file = File::open(p).map_err(|e| format!("Gagal membuka file: {e}"))?;
        let mut md5_h = Md5::new();
        let mut sha1_h = Sha1::new();
        let mut sha256_h = Sha256::new();
        let mut blake3_h = blake3::Hasher::new();

        let mut buf = vec![0u8; 65536];
        loop {
            let n = file.read(&mut buf).map_err(|e| format!("Gagal membaca file: {e}"))?;
            if n == 0 {
                break;
            }
            let chunk = &buf[..n];
            md5_h.update(chunk);
            sha1_h.update(chunk);
            sha256_h.update(chunk);
            blake3_h.update(chunk);
        }

        let md5 = hex::encode(md5_h.finalize());
        let sha1 = hex::encode(sha1_h.finalize());
        let sha256 = hex::encode(sha256_h.finalize());
        let blake3 = blake3_h.finalize().to_hex().to_string();

        let sig_script = r#"
$p = ($input | Select-Object -First 1)
if ($p) {
    $s = Get-AuthenticodeSignature -LiteralPath $p.Trim() -ErrorAction SilentlyContinue
    if ($s) { Write-Output ($s.Status.ToString() + '|' + ($s.SignerCertificate.Subject)) }
}
"#;
        let (signature_status, signer) = match run_hidden_powershell_with_stdin(sig_script, &path_clone) {
            Ok(out) if !out.is_empty() => {
                let mut parts = out.splitn(2, '|');
                let st = parts.next().unwrap_or("Unknown").trim().to_string();
                let sg = parts.next().unwrap_or("").trim().to_string();
                (
                    st,
                    if sg.is_empty() {
                        "Tidak ada tanda tangan digital".to_string()
                    } else {
                        sg
                    },
                )
            }
            _ => ("Unknown".to_string(), "Tidak dapat diverifikasi".to_string()),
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
            signer,
            virustotal_url,
            vt_result: None,
        })
    })
    .await
    .map_err(|e| format!("Task gagal: {e}"))??;

    let mut report = base_report;

    if let Some(key) = vt_api_key.map(|k| k.trim().to_string()).filter(|k| !k.is_empty()) {
        let url = format!("https://www.virustotal.com/api/v3/files/{}", report.sha256);
        let client = reqwest::Client::builder()
            .https_only(true)
            .timeout(std::time::Duration::from_secs(10))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());
        match client.get(&url).header("x-apikey", key).send().await {
            Ok(resp) => {
                let status = resp.status().as_u16();
                if status == 200 {
                    if let Ok(json) = resp.json::<serde_json::Value>().await {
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
                                format!("PERINGATAN: {} engine mendeteksi berbahaya!", malicious)
                            } else if suspicious > 0 {
                                format!("{} engine menandai mencurigakan.", suspicious)
                            } else {
                                "Bersih — tidak ada engine yang mendeteksi ancaman.".into()
                            },
                        });
                    }
                } else if status == 404 {
                    report.vt_result = Some(VirusTotalSummary {
                        found: false,
                        malicious: 0,
                        suspicious: 0,
                        harmless: 0,
                        undetected: 0,
                        message: "Hash file belum pernah tercatat di database VirusTotal.".into(),
                    });
                } else {
                    report.vt_result = Some(VirusTotalSummary {
                        found: false,
                        malicious: 0,
                        suspicious: 0,
                        harmless: 0,
                        undetected: 0,
                        message: format!("VirusTotal API mengembalikan status HTTP {}. Periksa API key Anda.", status),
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
                    message: format!("Gagal menghubungi VirusTotal: {}", e),
                });
            }
        }
    }

    Ok(report)
}

pub fn list_firewall_blocks() -> Result<Vec<FirewallRuleItem>, String> {
    let script = r#"
$rules = Get-NetFirewallRule -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like 'MyDevice Block - *' } | ForEach-Object {
    $af = $_ | Get-NetFirewallApplicationFilter -ErrorAction SilentlyContinue
    [PSCustomObject]@{
        displayName = [string]$_.DisplayName
        program = [string]$af.Program
        direction = [string]$_.Direction
        enabled = ($_.Enabled -eq 'True' -or $_.Enabled -eq 1)
    }
}
if ($null -eq $rules) { Write-Output "[]" } else { ConvertTo-Json -Compress -InputObject @($rules) }
"#;
    let out = run_hidden_powershell(script)?;
    parse_ps_json_array::<FirewallRuleItem>(&out)
        .map_err(|e| format!("Gagal membaca daftar rule Firewall: {e}"))
}

/// Prevents users from accidentally breaking Windows networking, Defender, or Windows Update via Firewall rules.
fn is_protected_firewall_target(exe_path: &Path) -> bool {
    let fname = exe_path
        .file_name()
        .map(|n| n.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    let protected_bins = [
        "svchost.exe",
        "lsass.exe",
        "csrss.exe",
        "wininit.exe",
        "services.exe",
        "smss.exe",
        "msmpeng.exe",
        "nissrv.exe",
        "securityhealthservice.exe",
        "explorer.exe",
        "dwm.exe",
        "tiworker.exe",
        "trustedinstaller.exe",
        "wuauclt.exe",
        "spoolsv.exe",
        "system",
    ];
    protected_bins.contains(&fname.as_str())
}

pub fn block_app_firewall(exe_path: &str) -> Result<String, String> {
    if !check_is_admin() {
        return Err("Memblokir aplikasi lewat Windows Firewall memerlukan hak Administrator. Klik 'Jalankan sebagai Admin' di sidebar terlebih dahulu.".into());
    }
    let trimmed = exe_path.trim();
    let p = Path::new(trimmed);
    if !p.exists() || !p.is_file() {
        return Err(format!("File executable tidak ditemukan: {}", trimmed));
    }
    if is_protected_firewall_target(p) {
        return Err(
            "Proses sistem kritis Windows dilindungi dan tidak dapat diblokir demi stabilitas jaringan & Defender."
                .into(),
        );
    }
    let app_name = p
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "App".into());

    // Include a short 4-hex path hash so binaries sharing the same filename in different folders don't collide
    let path_hash = &blake3::hash(trimmed.to_lowercase().as_bytes()).to_hex()[..4];
    let payload = format!("{}\n{}", trimmed, path_hash);

    let script = r#"
$lines = @($input)
$p = if ($lines.Count -ge 1) { $lines[0].Trim() } else { '' }
$h = if ($lines.Count -ge 2) { $lines[1].Trim() } else { '' }
if ($p.Length -eq 0) { throw "Path kosong" }
$name = [System.IO.Path]::GetFileName($p)
$suffix = if ($h.Length -gt 0) { " [$h]" } else { '' }
$ruleOut = "MyDevice Block - $name$suffix (Outbound)"
$ruleIn  = "MyDevice Block - $name$suffix (Inbound)"
Get-NetFirewallRule -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -eq $ruleOut -or $_.DisplayName -eq $ruleIn } | Remove-NetFirewallRule -ErrorAction SilentlyContinue | Out-Null
New-NetFirewallRule -DisplayName $ruleOut -Direction Outbound -Program $p -Action Block -Profile Any -ErrorAction Stop | Out-Null
New-NetFirewallRule -DisplayName $ruleIn  -Direction Inbound  -Program $p -Action Block -Profile Any -ErrorAction Stop | Out-Null
Write-Output "OK"
"#;
    run_hidden_powershell_with_stdin(script, &payload)?;
    Ok(format!(
        "Akses internet untuk '{}' berhasil diblokir via Windows Firewall.",
        app_name
    ))
}

pub fn unblock_app_firewall(display_name: &str) -> Result<String, String> {
    if !check_is_admin() {
        return Err("Membuka blokir Windows Firewall memerlukan hak Administrator.".into());
    }
    let trimmed = display_name.trim();
    if !trimmed.starts_with("MyDevice Block - ") {
        return Err("Hanya rule yang dibuat oleh MyDevice yang dapat dihapus dari sini.".into());
    }
    // Exact string comparison (-eq) prevents PowerShell wildcard injection (*, ?, [...]) in Remove-NetFirewallRule
    let script = r#"
$dn = ($input | Select-Object -First 1).Trim()
$matched = @(Get-NetFirewallRule -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -eq $dn })
if ($matched.Count -eq 0) { throw "Rule tidak ditemukan." }
$matched | Remove-NetFirewallRule -ErrorAction Stop | Out-Null
Write-Output "OK"
"#;
    run_hidden_powershell_with_stdin(script, trimmed)?;
    Ok(format!("Rule '{}' berhasil dihapus (blokir dibuka).", trimmed))
}

pub fn scan_lan_devices() -> Result<Vec<LanDevice>, String> {
    let mut cmd = Command::new("arp");
    cmd.arg("-a");
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let out = cmd
        .output()
        .map_err(|e| format!("Gagal menjalankan ARP scan: {e}"))?;
    let text = String::from_utf8_lossy(&out.stdout);

    let mut devices: Vec<LanDevice> = Vec::new();
    let mut current_iface = String::new();
    let mut seen: HashSet<String> = HashSet::new();

    for line in text.lines() {
        let trimmed = line.trim();
        if trimmed.to_lowercase().starts_with("interface:") {
            let cols: Vec<&str> = trimmed.split_whitespace().collect();
            if cols.len() >= 2 {
                current_iface = cols[1].to_string();
            }
            continue;
        }
        let cols: Vec<&str> = trimmed.split_whitespace().collect();
        if cols.len() >= 3 && cols[0].contains('.') && cols[1].contains('-') {
            let ip = cols[0];
            let mac = cols[1].to_uppercase();
            let etype = cols[2];
            // Filter broadcast & multicast ranges
            if mac == "FF-FF-FF-FF-FF-FF"
                || ip.starts_with("224.")
                || ip.starts_with("239.")
                || ip.starts_with("255.")
                || ip.ends_with(".255")
            {
                continue;
            }
            let dedup = format!("{}|{}", ip, mac);
            if seen.insert(dedup) {
                devices.push(LanDevice {
                    ip: ip.to_string(),
                    mac,
                    entry_type: etype.to_string(),
                    interface_ip: current_iface.clone(),
                });
            }
        }
    }

    Ok(devices)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn unix_to_filetime(unix_secs: i64) -> u64 {
        ((unix_secs as u64) + 11_644_473_600) * 10_000_000
    }

    #[test]
    fn privacy_active_rejects_stale_and_non_running_entries() {
        let boot = 1_750_000_000i64;
        let running_names: HashSet<String> = ["obs64.exe".to_string()].into_iter().collect();
        let running_paths: HashSet<String> = HashSet::new();

        // 1. Stale pre-boot Discord entry with Stop=0 -> MUST be false
        let old_start = unix_to_filetime(boot - 86_400 * 30);
        assert!(!is_privacy_entry_truly_active(
            old_start,
            0,
            boot,
            true,
            "discord.exe",
            "c:\\discord\\discord.exe",
            &running_names,
            &running_paths
        ));

        // 2. Post-boot entry with Stop=0, but process NOT running -> MUST be false
        let recent_start = unix_to_filetime(boot + 300);
        assert!(!is_privacy_entry_truly_active(
            recent_start,
            0,
            boot,
            true,
            "discord.exe",
            "c:\\discord\\discord.exe",
            &running_names,
            &running_paths
        ));

        // 3. Post-boot entry with Stop=0 AND process IS running -> MUST be true
        assert!(is_privacy_entry_truly_active(
            recent_start,
            0,
            boot,
            true,
            "obs64.exe",
            "c:\\obs\\obs64.exe",
            &running_names,
            &running_paths
        ));

        // 4. Already stopped (Stop > 0) -> MUST be false
        assert!(!is_privacy_entry_truly_active(
            recent_start,
            unix_to_filetime(boot + 400),
            boot,
            true,
            "obs64.exe",
            "c:\\obs\\obs64.exe",
            &running_names,
            &running_paths
        ));
    }

    #[test]
    fn firewall_guard_protects_critical_windows_binaries() {
        assert!(is_protected_firewall_target(Path::new("C:\\Windows\\System32\\svchost.exe")));
        assert!(is_protected_firewall_target(Path::new("C:\\ProgramData\\Microsoft\\Windows Defender\\Platform\\MsMpEng.exe")));
        assert!(!is_protected_firewall_target(Path::new("C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe")));
    }
}
