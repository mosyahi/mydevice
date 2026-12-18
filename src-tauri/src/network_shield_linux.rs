//! Linux Hosts File Shield & DNS Speed Switcher
//! - `/etc/hosts` hijack inspector & Polkit-backed neutralizer with automatic timestamped backups
//! - `resolvectl dns` + `/etc/resolv.conf` adapter discovery & pure-Rust parallel UDP DNS benchmark
//! - Safe DNS preset switching via `resolvectl`, NetworkManager (`nmcli`), or `/etc/resolv.conf` fallback

use crate::i18n::{is_en, tr};
use crate::models::{
    ActionResponse, DnsPresetBenchmark, DnsStatusReport, HostsEntry, HostsReport,
    NetworkAdapterDns,
};
use chrono::Local;
use std::collections::HashSet;
use std::fs;
use std::io::Read;
use std::net::{IpAddr, Ipv6Addr, UdpSocket};
use std::os::unix::fs::PermissionsExt;
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

const HOSTS_PATH: &str = "/etc/hosts";
const RESOLV_CONF_PATH: &str = "/etc/resolv.conf";
const MAX_HOSTS_REPORT_ENTRIES: usize = 200;
const MAX_DNS_ADAPTERS: usize = 8;
const MAX_CMD_OUTPUT_CHARS: usize = 4000;

struct DnsPresetDef {
    id: &'static str,
    name: &'static str,
    tagline_id: &'static str,
    tagline_en: &'static str,
    primary: &'static str,
    secondary: &'static str,
}

const DNS_PRESETS: &[DnsPresetDef] = &[
    DnsPresetDef {
        id: "cloudflare",
        name: "Cloudflare",
        tagline_id: "Tercepat di dunia & ramah privasi",
        tagline_en: "World's fastest public DNS & privacy-first",
        primary: "1.1.1.1",
        secondary: "1.0.0.1",
    },
    DnsPresetDef {
        id: "cloudflare_security",
        name: "Cloudflare Malware Shield",
        tagline_id: "Cepat + otomatis blokir situs malware",
        tagline_en: "Fast + automatically blocks malware domains",
        primary: "1.1.1.2",
        secondary: "1.0.0.2",
    },
    DnsPresetDef {
        id: "adguard",
        name: "AdGuard DNS",
        tagline_id: "Blokir iklan, tracker & popup di seluruh sistem",
        tagline_en: "System-wide ad, tracker & popup blocking",
        primary: "94.140.14.14",
        secondary: "94.140.15.15",
    },
    DnsPresetDef {
        id: "quad9",
        name: "Quad9",
        tagline_id: "Blokir phishing, ransomware & botnet",
        tagline_en: "Blocks phishing, ransomware & botnets",
        primary: "9.9.9.9",
        secondary: "149.112.112.112",
    },
    DnsPresetDef {
        id: "google",
        name: "Google Public DNS",
        tagline_id: "Stabil global & sangat andal",
        tagline_en: "Globally stable & highly reliable",
        primary: "8.8.8.8",
        secondary: "8.8.4.4",
    },
    DnsPresetDef {
        id: "dhcp",
        name: "Automatic (ISP / DHCP)",
        tagline_id: "Kembalikan DNS bawaan router / ISP",
        tagline_en: "Restore default router / ISP DNS",
        primary: "",
        secondary: "",
    },
];

#[inline]
fn is_root() -> bool {
    // SAFETY: `geteuid` is always safe to call and has no preconditions.
    unsafe { libc::geteuid() == 0 }
}

fn binary_exists(abs_path: &str, fallback_name: &str) -> Option<String> {
    if Path::new(abs_path).is_file() {
        return Some(abs_path.to_string());
    }
    if let Some(path_var) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path_var) {
            let candidate = dir.join(fallback_name);
            if candidate.is_file() {
                return Some(candidate.to_string_lossy().to_string());
            }
        }
    }
    None
}

fn run_cmd_with_timeout(
    program: &str,
    args: &[&str],
    envs: &[(&str, &str)],
    timeout: Duration,
) -> Result<(Option<i32>, String, String), String> {
    let mut cmd = Command::new(program);
    cmd.args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    for (k, v) in envs {
        cmd.env(k, v);
    }

    let mut child = cmd.spawn().map_err(|e| format!("{}: {}", program, e))?;
    let stdout_pipe = child.stdout.take();
    let stderr_pipe = child.stderr.take();

    let out_handle = std::thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(mut r) = stdout_pipe {
            let _ = r.read_to_end(&mut buf);
        }
        buf
    });
    let err_handle = std::thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(mut r) = stderr_pipe {
            let _ = r.read_to_end(&mut buf);
        }
        buf
    });

    let start = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(st)) => break Ok(st),
            Ok(None) => {
                if start.elapsed() >= timeout {
                    let _ = child.kill();
                    let _ = child.wait();
                    break Err(format!("{} timed out", program));
                }
                std::thread::sleep(Duration::from_millis(30));
            }
            Err(e) => break Err(format!("{} wait error: {}", program, e)),
        }
    };

    let stdout_bytes = out_handle.join().unwrap_or_default();
    let stderr_bytes = err_handle.join().unwrap_or_default();

    let st = status?;
    Ok((
        st.code(),
        String::from_utf8_lossy(&stdout_bytes).to_string(),
        String::from_utf8_lossy(&stderr_bytes).to_string(),
    ))
}

fn run_privileged_argv(
    program: &str,
    args: &[&str],
    timeout: Duration,
) -> Result<(Option<i32>, String, String, bool), String> {
    if is_root() {
        let (code, out, err) =
            run_cmd_with_timeout(program, args, &[("LC_ALL", "C")], timeout)?;
        return Ok((code, out, err, false));
    }

    let pkexec = binary_exists("/usr/bin/pkexec", "pkexec").ok_or_else(|| {
        tr(
            "pkexec tidak ditemukan; jalankan sebagai root atau pasang polkit.",
            "pkexec was not found; run as root or install polkit.",
        )
        .to_string()
    })?;
    let mut full_args: Vec<&str> = Vec::with_capacity(args.len() + 1);
    full_args.push(program);
    full_args.extend_from_slice(args);
    let (code, out, err) = run_cmd_with_timeout(&pkexec, &full_args, &[("LC_ALL", "C")], timeout)?;
    Ok((code, out, err, true))
}

fn is_pkexec_cancelled(used_pkexec: bool, code: Option<i32>) -> bool {
    used_pkexec && matches!(code, Some(126) | Some(127))
}

fn trim_and_cap_output(stdout: &str, stderr: &str) -> Option<String> {
    let s_out = stdout.trim();
    let s_err = stderr.trim();
    let combined = match (s_out.is_empty(), s_err.is_empty()) {
        (false, true) => s_out.to_string(),
        (true, false) => s_err.to_string(),
        (false, false) => format!("{}\n{}", s_out, s_err),
        (true, true) => return None,
    };
    if combined.chars().count() <= MAX_CMD_OUTPUT_CHARS {
        Some(combined)
    } else {
        let capped: String = combined.chars().take(MAX_CMD_OUTPUT_CHARS).collect();
        Some(format!("{}...(truncated)", capped))
    }
}

// =========================================================================
// 1. Hosts File Shield (`/etc/hosts`)
// =========================================================================

fn is_loopback_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => v4.is_loopback(), // covers 127.0.0.1 and Debian/Ubuntu/Mint 127.0.1.1
        IpAddr::V6(v6) => v6.is_loopback(), // ::1
    }
}

fn is_sinkhole_ip(ip: IpAddr) -> bool {
    ip.is_unspecified() // 0.0.0.0 or ::
}

fn is_loopback_or_sinkhole(ip: IpAddr) -> bool {
    is_loopback_ip(ip) || is_sinkhole_ip(ip)
}

/// Standard Debian/Ubuntu/Linux Mint IPv6 multicast boilerplate entries in `/etc/hosts`.
fn is_standard_linux_ipv6_boilerplate(ip: IpAddr, domains: &[String]) -> bool {
    let IpAddr::V6(v6) = ip else {
        return false;
    };
    let is_std_v6 = v6 == "fe00::0".parse::<Ipv6Addr>().unwrap()
        || v6 == "ff00::0".parse::<Ipv6Addr>().unwrap()
        || v6 == "ff02::1".parse::<Ipv6Addr>().unwrap()
        || v6 == "ff02::2".parse::<Ipv6Addr>().unwrap()
        || v6 == "ff02::3".parse::<Ipv6Addr>().unwrap();
    if !is_std_v6 {
        return false;
    }
    domains.iter().all(|d| {
        matches!(
            d.to_ascii_lowercase().as_str(),
            "ip6-localnet"
                | "ip6-mcastprefix"
                | "ip6-allnodes"
                | "ip6-allrouters"
                | "ip6-allhosts"
                | "ip6-localhost"
                | "ip6-loopback"
        )
    })
}

fn domain_matches_suffix(domain_lower: &str, target: &str) -> bool {
    domain_lower == target || domain_lower.ends_with(&format!(".{}", target))
}

fn is_local_dev_domain(domain: &str, is_loopback: bool) -> bool {
    let d = domain.to_ascii_lowercase();
    if matches!(
        d.as_str(),
        "localhost"
            | "localhost.localdomain"
            | "localhost4"
            | "localhost4.localdomain4"
            | "localhost6"
            | "localhost6.localdomain6"
            | "local"
            | "broadcasthost"
            | "ip6-localhost"
            | "ip6-loopback"
            | "host.docker.internal"
            | "gateway.docker.internal"
            | "kubernetes.docker.internal"
    ) || d.ends_with(".local")
        || d.ends_with(".localhost")
        || d.ends_with(".test")
        || d.ends_with(".internal")
        || d.ends_with(".lan")
        || d.ends_with(".home.arpa")
    {
        return true;
    }

    // Single-label hostnames on loopback (e.g. `127.0.1.1 my-laptop` or `127.0.0.1 app-db`)
    is_loopback && !d.contains('.') && !d.is_empty()
}

fn is_well_known_or_os_domain(domain: &str) -> bool {
    let d = domain.to_ascii_lowercase();
    const WELL_KNOWN: &[&str] = &[
        "ubuntu.com",
        "linuxmint.com",
        "debian.org",
        "fedoraproject.org",
        "archlinux.org",
        "flathub.org",
        "snapcraft.io",
        "github.com",
        "githubusercontent.com",
        "gitlab.com",
        "google.com",
        "cloudflare.com",
        "microsoft.com",
        "apple.com",
        "paypal.com",
        "steampowered.com",
        "steamcommunity.com",
    ];
    WELL_KNOWN.iter().any(|k| domain_matches_suffix(&d, k))
}

fn is_sensitive_os_security_or_banking_domain(domain: &str) -> bool {
    let d = domain.to_ascii_lowercase();

    // Linux OS update, package repository, and security infrastructure domains
    const LINUX_OS_SECURITY_DOMAINS: &[&str] = &[
        "archive.ubuntu.com",
        "security.ubuntu.com",
        "ubuntu.com",
        "linuxmint.com",
        "packages.linuxmint.com",
        "deb.debian.org",
        "security.debian.org",
        "debian.org",
        "flathub.org",
        "snapcraft.io",
        "clamav.net",
        "github.com",
        "cloudflare.com",
        "accounts.google.com",
        "login.microsoftonline.com",
    ];
    if LINUX_OS_SECURITY_DOMAINS
        .iter()
        .any(|k| domain_matches_suffix(&d, k))
    {
        return true;
    }

    // Exact well-known root/login domains (without flagging `adservice.google.com`)
    if matches!(d.as_str(), "google.com" | "www.google.com" | "mail.google.com" | "dns.google") {
        return true;
    }

    // Antivirus, security analysis & banking keywords (ported from Windows `network_shield.rs`)
    const SENSITIVE_KEYWORDS: &[&str] = &[
        "windowsupdate",
        "update.microsoft.com",
        "defender",
        "virustotal",
        "malwarebytes",
        "kaspersky",
        "bitdefender",
        "avast",
        "avg.com",
        "eset.com",
        "norton.com",
        "mcafee.com",
        "sophos.com",
        "klikbca",
        "mybca",
        "livin.bankmandiri",
        "livinby",
        "bankmandiri",
        "bri.co.id",
        "bni.co.id",
        "paypal.com",
        "steampowered.com",
        "steamcommunity.com",
    ];
    SENSITIVE_KEYWORDS.iter().any(|k| d.contains(k))
}

fn classify_hosts_mapping(ip: IpAddr, domains: &[String]) -> (&'static str, String) {
    if is_standard_linux_ipv6_boilerplate(ip, domains) {
        return (
            "local",
            tr(
                "Pemetaan standar IPv6 sistem Linux (/etc/hosts).",
                "Standard Linux IPv6 system mapping (/etc/hosts).",
            )
            .to_string(),
        );
    }

    if !is_loopback_or_sinkhole(ip) {
        let targets_well_known = domains.iter().any(|d| is_well_known_or_os_domain(d));
        return (
            "suspicious",
            if targets_well_known {
                tr(
                    "Mengarahkan domain penting/OS ke alamat IP non-lokal (indikasi kuat pembajakan/MITM).",
                    "Redirects well-known/OS domain(s) to a non-local IP address (strong hijack/MITM indicator).",
                )
            } else {
                tr(
                    "Mengarahkan domain ke alamat IP eksternal/non-lokal (potensi pembajakan/phishing).",
                    "Redirects domain(s) to a non-local external IP address (potential hijack/phishing).",
                )
            }
            .to_string(),
        );
    }

    if domains
        .iter()
        .any(|d| is_sensitive_os_security_or_banking_domain(d))
    {
        return (
            "suspicious",
            tr(
                "Memblokir repositori update Linux, situs keamanan/antivirus, atau layanan penting (ciri khas malware).",
                "Blocks Linux OS update repos, security/antivirus sites, or critical services (common malware tactic).",
            )
            .to_string(),
        );
    }

    let loopback = is_loopback_ip(ip);
    if domains.iter().all(|d| is_local_dev_domain(d, loopback)) {
        return (
            "local",
            tr(
                "Pemetaan lokal standar / pengembangan lokal (localhost, hostname, .local, .test).",
                "Standard local / local development mapping (localhost, hostname, .local, .test).",
            )
            .to_string(),
        );
    }

    (
        "adblock",
        tr(
            "Sinkhole lokal (0.0.0.0 / 127.0.0.1) — umumnya dipakai pemblokir iklan atau tracker.",
            "Local sinkhole (0.0.0.0 / 127.0.0.1) — typically used by ad or tracker blockers.",
        )
        .to_string(),
    )
}

/// Parses every valid hosts line without dropping duplicate lines (used by `clean_suspicious_hosts`
/// so all matching suspicious lines get neutralized).
fn parse_hosts_lines_all(content: &str) -> Vec<HostsEntry> {
    let mut entries = Vec::new();
    let clean_content = content.strip_prefix('\u{FEFF}').unwrap_or(content);

    for (idx, raw_line) in clean_content.lines().enumerate() {
        let code_part = raw_line.split('#').next().unwrap_or("").trim();
        if code_part.is_empty() {
            continue;
        }
        let mut parts = code_part.split_whitespace();
        let Some(ip_str) = parts.next() else {
            continue;
        };
        let Ok(ip_addr) = ip_str.parse::<IpAddr>() else {
            continue;
        };
        let mut seen_doms: HashSet<String> = HashSet::new();
        let domains: Vec<String> = parts
            .filter(|s| seen_doms.insert(s.to_ascii_lowercase()))
            .map(|s| s.to_string())
            .collect();
        if domains.is_empty() {
            continue;
        }

        let (classification, reason) = classify_hosts_mapping(ip_addr, &domains);
        entries.push(HostsEntry {
            line_number: idx + 1,
            ip: ip_str.to_string(),
            domains,
            classification: classification.to_string(),
            reason,
        });
    }

    entries
}

/// Parses and deduplicates `/etc/hosts` entries while preserving original 1-based line numbers.
pub(crate) fn parse_hosts_content(content: &str) -> Vec<HostsEntry> {
    let all = parse_hosts_lines_all(content);
    let mut seen: HashSet<(String, Vec<String>)> = HashSet::new();
    let mut out = Vec::new();

    for entry in all {
        let key = (
            entry.ip.to_ascii_lowercase(),
            entry
                .domains
                .iter()
                .map(|d| d.to_ascii_lowercase())
                .collect::<Vec<_>>(),
        );
        if seen.insert(key) {
            out.push(entry);
        }
    }

    out
}

pub fn inspect_hosts_file() -> Result<HostsReport, String> {
    let raw_bytes = fs::read(HOSTS_PATH).map_err(|e| {
        if is_en() {
            format!("Failed to read {}: {}", HOSTS_PATH, e)
        } else {
            format!("Gagal membaca {}: {}", HOSTS_PATH, e)
        }
    })?;
    let content = String::from_utf8_lossy(&raw_bytes);

    let mut entries = parse_hosts_content(&content);
    let mut local_count = 0usize;
    let mut adblock_count = 0usize;
    let mut suspicious_count = 0usize;

    for e in &entries {
        match e.classification.as_str() {
            "suspicious" => suspicious_count += 1,
            "adblock" => adblock_count += 1,
            _ => local_count += 1,
        }
    }

    entries.sort_by(|a, b| {
        let rank = |c: &str| match c {
            "suspicious" => 0u8,
            "adblock" => 1u8,
            _ => 2u8,
        };
        rank(&a.classification)
            .cmp(&rank(&b.classification))
            .then_with(|| a.line_number.cmp(&b.line_number))
    });

    let total_entries = entries.len();
    entries.truncate(MAX_HOSTS_REPORT_ENTRIES);

    Ok(HostsReport {
        hosts_path: HOSTS_PATH.to_string(),
        total_entries,
        local_count,
        adblock_count,
        suspicious_count,
        is_admin: is_root(),
        entries,
    })
}

fn flush_dns_caches_quiet() {
    if let Some(resolvectl) = binary_exists("/usr/bin/resolvectl", "resolvectl") {
        let _ = run_cmd_with_timeout(
            &resolvectl,
            &["flush-caches"],
            &[("LC_ALL", "C")],
            Duration::from_secs(4),
        );
    }
}

pub(crate) fn build_cleaned_hosts_content(content: &str) -> (String, usize) {
    let clean = content.strip_prefix('\u{FEFF}').unwrap_or(content);
    let all_entries = parse_hosts_lines_all(clean);
    let suspicious_lines: HashSet<usize> = all_entries
        .iter()
        .filter(|e| e.classification == "suspicious")
        .map(|e| e.line_number)
        .collect();

    if suspicious_lines.is_empty() {
        return (clean.to_string(), 0);
    }

    let mut new_lines = Vec::new();
    for (idx, line) in clean.lines().enumerate() {
        let ln = idx + 1;
        if suspicious_lines.contains(&ln) {
            new_lines.push(format!("# [MyDevice] {}", line));
        } else {
            new_lines.push(line.to_string());
        }
    }
    (format!("{}\n", new_lines.join("\n")), suspicious_lines.len())
}

pub fn clean_suspicious_hosts() -> Result<ActionResponse, String> {
    let raw_bytes = fs::read(HOSTS_PATH).map_err(|e| {
        if is_en() {
            format!("Failed to read {}: {}", HOSTS_PATH, e)
        } else {
            format!("Gagal membaca {}: {}", HOSTS_PATH, e)
        }
    })?;
    let content = String::from_utf8_lossy(&raw_bytes);

    let (cleaned_content, neutralized_count) = build_cleaned_hosts_content(&content);
    if neutralized_count == 0 {
        return Ok(ActionResponse {
            ok: true,
            message: tr(
                "Tidak ada entri mencurigakan di /etc/hosts — tidak ada yang diubah.",
                "No suspicious entries found in /etc/hosts — nothing changed.",
            )
            .into(),
            output: None,
        });
    }

    let stamp = Local::now().format("%Y%m%d-%H%M%S").to_string();
    let backup_path = format!("/etc/hosts.mydevice-backup-{}", stamp);

    if is_root() {
        fs::copy(HOSTS_PATH, &backup_path).map_err(|e| {
            if is_en() {
                format!("Failed to create hosts backup {}: {}", backup_path, e)
            } else {
                format!("Gagal membuat backup hosts {}: {}", backup_path, e)
            }
        })?;
        fs::write(HOSTS_PATH, cleaned_content.as_bytes()).map_err(|e| {
            if is_en() {
                format!("Failed to write {}: {}", HOSTS_PATH, e)
            } else {
                format!("Gagal menulis {}: {}", HOSTS_PATH, e)
            }
        })?;
    } else {
        let cp_bin = binary_exists("/usr/bin/cp", "cp")
            .or_else(|| binary_exists("/bin/cp", "cp"))
            .unwrap_or_else(|| "/bin/cp".to_string());

        let tmp_path = std::env::temp_dir().join(format!(
            "mydevice-hosts-{}-{}.tmp",
            std::process::id(),
            stamp
        ));
        fs::write(&tmp_path, cleaned_content.as_bytes()).map_err(|e| {
            if is_en() {
                format!("Failed to create temporary hosts file: {}", e)
            } else {
                format!("Gagal membuat file hosts sementara: {}", e)
            }
        })?;
        let _ = fs::set_permissions(&tmp_path, fs::Permissions::from_mode(0o644));

        // 1. Timestamped backup via pkexec cp (fixed argv, no shell interpolation)
        let backup_res = run_privileged_argv(
            &cp_bin,
            &[HOSTS_PATH, &backup_path],
            Duration::from_secs(60),
        );
        match backup_res {
            Ok((Some(0), _, _, _)) => {}
            Ok((code, out, err, used_pkexec)) => {
                let _ = fs::remove_file(&tmp_path);
                let msg = if is_pkexec_cancelled(used_pkexec, code) {
                    tr(
                        "Pembersihan /etc/hosts dibatalkan oleh pengguna (autentikasi Polkit ditutup).",
                        "Cleaning /etc/hosts was cancelled by the user (Polkit prompt dismissed).",
                    )
                    .to_string()
                } else if is_en() {
                    format!("Failed to create backup {} (exit code {:?}).", backup_path, code)
                } else {
                    format!("Gagal membuat backup {} (kode keluar {:?}).", backup_path, code)
                };
                return Ok(ActionResponse {
                    ok: false,
                    message: msg,
                    output: trim_and_cap_output(&out, &err),
                });
            }
            Err(e) => {
                let _ = fs::remove_file(&tmp_path);
                return Err(e);
            }
        }

        // 2. Replace /etc/hosts via pkexec cp (fixed argv, fixed target)
        let tmp_str = tmp_path.to_string_lossy().to_string();
        let copy_res = run_privileged_argv(&cp_bin, &[&tmp_str, HOSTS_PATH], Duration::from_secs(60));
        let _ = fs::remove_file(&tmp_path);

        match copy_res {
            Ok((Some(0), _, _, _)) => {}
            Ok((code, out, err, used_pkexec)) => {
                let msg = if is_pkexec_cancelled(used_pkexec, code) {
                    tr(
                        "Penulisan /etc/hosts dibatalkan oleh pengguna (autentikasi Polkit ditutup).",
                        "Updating /etc/hosts was cancelled by the user (Polkit prompt dismissed).",
                    )
                    .to_string()
                } else if is_en() {
                    format!("Failed to update {} (exit code {:?}).", HOSTS_PATH, code)
                } else {
                    format!("Gagal memperbarui {} (kode keluar {:?}).", HOSTS_PATH, code)
                };
                return Ok(ActionResponse {
                    ok: false,
                    message: msg,
                    output: trim_and_cap_output(&out, &err),
                });
            }
            Err(e) => return Err(e),
        }
    }

    flush_dns_caches_quiet();

    Ok(ActionResponse {
        ok: true,
        message: if is_en() {
            format!(
                "Neutralized {} suspicious hosts entry(s) & flushed DNS cache! Backup saved to {}",
                neutralized_count, backup_path
            )
        } else {
            format!(
                "{} entri hosts mencurigakan berhasil dinonaktifkan & cache DNS di-flush! Backup tersimpan di {}",
                neutralized_count, backup_path
            )
        },
        output: Some(backup_path),
    })
}

// =========================================================================
// 2. DNS Status, Benchmark & Presets
// =========================================================================

fn normalize_dns_token(token: &str) -> Option<String> {
    let stripped = token.trim().split('#').next().unwrap_or("").trim();
    if stripped.is_empty() {
        return None;
    }
    // Accept plain IP (IPv4 or IPv6), IPv4:port, or [IPv6]:port
    if stripped.parse::<IpAddr>().is_ok() {
        return Some(stripped.to_string());
    }
    // Strip IPv6 zone suffix `%iface` if present
    if let Some((ip_part, _zone)) = stripped.split_once('%') {
        if ip_part.parse::<IpAddr>().is_ok() {
            return Some(ip_part.to_string());
        }
    }
    // Bracketed IPv6 with port: `[fd7a:...]:53`
    if let Some(rest) = stripped.strip_prefix('[') {
        if let Some((ip_part, _)) = rest.split_once("]:") {
            if ip_part.parse::<IpAddr>().is_ok() {
                return Some(stripped.to_string());
            }
        }
    }
    // IPv4 with port: `127.0.0.1:5300`
    if let Some((ip_part, port_part)) = stripped.rsplit_once(':') {
        if ip_part.parse::<std::net::Ipv4Addr>().is_ok() && port_part.parse::<u16>().is_ok() {
            return Some(stripped.to_string());
        }
    }
    None
}

fn strip_dns_port_for_matching(server: &str) -> &str {
    let s = server.trim().split('#').next().unwrap_or("").trim();
    if s.parse::<IpAddr>().is_ok() {
        return s;
    }
    if let Some(rest) = s.strip_prefix('[') {
        if let Some((ip_part, _)) = rest.split_once("]:") {
            return ip_part;
        }
    }
    if let Some((ip_part, port_part)) = s.rsplit_once(':') {
        if ip_part.parse::<std::net::Ipv4Addr>().is_ok() && port_part.parse::<u16>().is_ok() {
            return ip_part;
        }
    }
    s
}

pub(crate) fn identify_dns_preset(current_dns: &[String]) -> String {
    if current_dns.is_empty() {
        return "dhcp".to_string();
    }
    let first = strip_dns_port_for_matching(&current_dns[0]);
    for preset in DNS_PRESETS {
        if !preset.primary.is_empty() && (first == preset.primary || first == preset.secondary) {
            return preset.id.to_string();
        }
    }
    "custom".to_string()
}

fn iface_sort_rank(alias: &str) -> u8 {
    let lower = alias.to_ascii_lowercase();
    if lower.starts_with("wl") || lower.starts_with("en") || lower.starts_with("eth") {
        0
    } else if lower.starts_with("wg")
        || lower.starts_with("tun")
        || lower.starts_with("tap")
        || lower.starts_with("tailscale")
        || lower.contains("warp")
    {
        1
    } else {
        2
    }
}

/// Parses `resolvectl dns` output into `NetworkAdapterDns` entries (skipping `lo`, capped at 8).
pub(crate) fn parse_resolvectl_dns_output(output: &str) -> Vec<NetworkAdapterDns> {
    let mut with_dns: Vec<(usize, NetworkAdapterDns)> = Vec::new();
    let mut global_dns: Vec<String> = Vec::new();

    for (idx, line) in output.lines().enumerate() {
        let trimmed = line.trim();
        if let Some(rest) = trimmed.strip_prefix("Global:") {
            let mut seen = HashSet::new();
            for tok in rest.split_whitespace() {
                if let Some(clean) = normalize_dns_token(tok) {
                    if seen.insert(clean.clone()) {
                        global_dns.push(clean);
                    }
                }
            }
            continue;
        }

        // Format: `Link 3 (wlo1): 127.0.0.1:5300 1.1.1.1 8.8.8.8`
        let Some(after_link) = trimmed.strip_prefix("Link ") else {
            continue;
        };
        let Some(open_paren) = after_link.find('(') else {
            continue;
        };
        let Some(close_paren) = after_link[open_paren + 1..].find("):") else {
            continue;
        };
        let iface = after_link[open_paren + 1..open_paren + 1 + close_paren].trim();
        if iface.is_empty() || iface == "lo" {
            continue;
        }
        let servers_str = &after_link[open_paren + 1 + close_paren + 2..];
        let mut seen = HashSet::new();
        let mut servers = Vec::new();
        for tok in servers_str.split_whitespace() {
            if let Some(clean) = normalize_dns_token(tok) {
                if seen.insert(clean.clone()) {
                    servers.push(clean);
                }
            }
        }
        if servers.is_empty() {
            continue;
        }
        let active_preset_id = identify_dns_preset(&servers);
        with_dns.push((
            idx,
            NetworkAdapterDns {
                alias: iface.to_string(),
                description: format!("{} · systemd-resolved", iface),
                current_dns: servers,
                active_preset_id,
            },
        ));
    }

    with_dns.sort_by(|(idx_a, a), (idx_b, b)| {
        iface_sort_rank(&a.alias)
            .cmp(&iface_sort_rank(&b.alias))
            .then_with(|| idx_a.cmp(idx_b))
    });

    let mut adapters: Vec<NetworkAdapterDns> = with_dns.into_iter().map(|(_, a)| a).collect();
    if adapters.is_empty() && !global_dns.is_empty() {
        let active_preset_id = identify_dns_preset(&global_dns);
        adapters.push(NetworkAdapterDns {
            alias: "system".to_string(),
            description: "system · systemd-resolved".to_string(),
            current_dns: global_dns,
            active_preset_id,
        });
    }

    adapters.truncate(MAX_DNS_ADAPTERS);
    adapters
}

/// Parses `nameserver <ip>` lines from `/etc/resolv.conf`.
pub(crate) fn parse_resolv_conf_servers(content: &str) -> Vec<String> {
    let mut servers = Vec::new();
    let mut seen = HashSet::new();
    for line in content.lines() {
        let code = line
            .split('#')
            .next()
            .unwrap_or("")
            .split(';')
            .next()
            .unwrap_or("")
            .trim();
        let mut parts = code.split_whitespace();
        if parts.next() == Some("nameserver") {
            if let Some(tok) = parts.next() {
                if let Some(clean) = normalize_dns_token(tok) {
                    if seen.insert(clean.clone()) {
                        servers.push(clean);
                    }
                }
            }
        }
    }
    servers
}

fn fetch_linux_dns_adapters() -> (Vec<NetworkAdapterDns>, bool) {
    if let Some(resolvectl) = binary_exists("/usr/bin/resolvectl", "resolvectl") {
        if let Ok((Some(0), stdout, _)) = run_cmd_with_timeout(
            &resolvectl,
            &["dns"],
            &[("LC_ALL", "C")],
            Duration::from_secs(4),
        ) {
            let adapters = parse_resolvectl_dns_output(&stdout);
            if !adapters.is_empty() {
                let fallback_only = adapters.len() == 1 && adapters[0].alias == "system";
                return (adapters, !fallback_only);
            }
        }
    }

    // Fallback to `/etc/resolv.conf`
    let servers = fs::read_to_string(RESOLV_CONF_PATH)
        .map(|s| parse_resolv_conf_servers(&s))
        .unwrap_or_default();
    let active_preset_id = identify_dns_preset(&servers);
    (
        vec![NetworkAdapterDns {
            alias: "system".to_string(),
            description: "system · /etc/resolv.conf".to_string(),
            current_dns: servers,
            active_preset_id,
        }],
        false,
    )
}

/// Sends 3 minimal standard RFC 1035 UDP DNS A queries for `example.com` to `<dns_ip>:53`
/// with a 700ms per-probe timeout and returns the best RTT in milliseconds.
fn probe_dns_udp_latency_ms(dns_ip: &str) -> Option<u32> {
    if dns_ip.is_empty() {
        return None;
    }
    // 29-byte DNS query: TXID=0x4D44, RD=1, QDCOUNT=1, QNAME=example.com, QTYPE=A, QCLASS=IN
    const QUERY: [u8; 29] = [
        0x4D, 0x44, 0x01, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x07, b'e', b'x',
        b'a', b'm', b'p', b'l', b'e', 0x03, b'c', b'o', b'm', 0x00, 0x00, 0x01, 0x00, 0x01,
    ];

    let target = format!("{}:53", dns_ip);
    let socket = UdpSocket::bind("0.0.0.0:0").ok()?;
    let _ = socket.set_read_timeout(Some(Duration::from_millis(700)));
    let _ = socket.set_write_timeout(Some(Duration::from_millis(700)));

    let overall = Instant::now();
    let mut best_ms: Option<u32> = None;
    let mut recv_buf = [0u8; 512];

    for attempt in 0u8..3 {
        if overall.elapsed() >= Duration::from_millis(2400) {
            break;
        }
        let mut query = QUERY;
        query[1] = 0x44u8.wrapping_add(attempt);
        let probe_start = Instant::now();
        if socket.send_to(&query, &target).is_err() {
            continue;
        }
        if let Ok((n, _)) = socket.recv_from(&mut recv_buf) {
            if n >= 12 && recv_buf[0] == query[0] && recv_buf[1] == query[1] {
                let elapsed = probe_start.elapsed().as_millis().max(1) as u32;
                best_ms = Some(best_ms.map_or(elapsed, |prev| prev.min(elapsed)));
            }
        }
    }

    best_ms
}

pub fn get_dns_status_and_benchmark(run_benchmark: bool) -> DnsStatusReport {
    let start = Instant::now();
    let admin = is_root();

    let (adapters, latencies) = std::thread::scope(|s| {
        let h_adapters = s.spawn(|| fetch_linux_dns_adapters().0);
        let h_bench: Vec<_> = DNS_PRESETS
            .iter()
            .map(|p| {
                let ip = p.primary;
                s.spawn(move || {
                    if run_benchmark && !ip.is_empty() {
                        probe_dns_udp_latency_ms(ip)
                    } else {
                        None
                    }
                })
            })
            .collect();

        let adapters = h_adapters.join().unwrap_or_default();
        let latencies: Vec<Option<u32>> = h_bench
            .into_iter()
            .map(|h| h.join().ok().flatten())
            .collect();
        (adapters, latencies)
    });

    let fastest_ms = latencies.iter().flatten().copied().min();
    let en = is_en();

    let presets: Vec<DnsPresetBenchmark> = DNS_PRESETS
        .iter()
        .zip(latencies)
        .map(|(p, lat)| DnsPresetBenchmark {
            id: p.id.to_string(),
            name: p.name.to_string(),
            tagline: if en {
                p.tagline_en.to_string()
            } else {
                p.tagline_id.to_string()
            },
            primary: p.primary.to_string(),
            secondary: p.secondary.to_string(),
            latency_ms: lat,
            is_fastest: fastest_ms.is_some() && lat == fastest_ms,
        })
        .collect();

    DnsStatusReport {
        is_admin: admin,
        elapsed_ms: start.elapsed().as_millis(),
        adapters,
        presets,
    }
}

pub(crate) fn is_valid_linux_iface_name(alias: &str) -> bool {
    let s = alias.trim();
    if s.is_empty()
        || s.len() > 64
        || s == "lo"
        || s.starts_with('-')
        || s.starts_with('.')
        || s.contains("..")
    {
        return false;
    }
    s.bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.' | b':'))
}

fn list_real_net_interfaces() -> HashSet<String> {
    let mut set = HashSet::new();
    if let Ok(entries) = fs::read_dir("/sys/class/net") {
        for entry in entries.flatten() {
            if let Some(name) = entry.file_name().to_str() {
                if name != "lo" && !name.is_empty() {
                    set.insert(name.to_string());
                }
            }
        }
    }
    set
}

fn parse_nmcli_connection_name(output: &str) -> Option<String> {
    for line in output.lines() {
        let trimmed = line.trim();
        if let Some(val) = trimmed.strip_prefix("GENERAL.CONNECTION:") {
            let conn = val.trim();
            if !conn.is_empty() && conn != "--" {
                return Some(conn.to_string());
            }
        }
    }
    None
}

fn build_resolv_conf_content(existing: &str, primary: &str, secondary: &str) -> String {
    let mut out = Vec::new();
    out.push("# Updated by MyDevice DNS Shield".to_string());
    if !primary.is_empty() {
        out.push(format!("nameserver {}", primary));
    }
    if !secondary.is_empty() {
        out.push(format!("nameserver {}", secondary));
    }
    for line in existing.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with("search ")
            || trimmed.starts_with("domain ")
            || trimmed.starts_with("options ")
        {
            out.push(trimmed.to_string());
        }
    }
    format!("{}\n", out.join("\n"))
}

fn apply_via_resolv_conf(preset: &DnsPresetDef) -> Result<ActionResponse, String> {
    if preset.id == "dhcp" || preset.primary.is_empty() {
        return Ok(ActionResponse {
            ok: false,
            message: tr(
                "Mode fallback /etc/resolv.conf tidak dapat memulihkan DNS DHCP secara otomatis — gunakan NetworkManager atau systemd-resolved.",
                "Fallback /etc/resolv.conf mode cannot restore ISP DHCP DNS automatically — use NetworkManager or systemd-resolved.",
            )
            .into(),
            output: None,
        });
    }

    let existing = fs::read_to_string(RESOLV_CONF_PATH).unwrap_or_default();
    let updated = build_resolv_conf_content(&existing, preset.primary, preset.secondary);
    let stamp = Local::now().format("%Y%m%d-%H%M%S").to_string();
    let backup_path = format!("/etc/resolv.conf.mydevice-backup-{}", stamp);

    if is_root() {
        let _ = fs::copy(RESOLV_CONF_PATH, &backup_path);
        fs::write(RESOLV_CONF_PATH, updated.as_bytes()).map_err(|e| {
            if is_en() {
                format!("Failed to write {}: {}", RESOLV_CONF_PATH, e)
            } else {
                format!("Gagal menulis {}: {}", RESOLV_CONF_PATH, e)
            }
        })?;
    } else {
        let cp_bin = binary_exists("/usr/bin/cp", "cp")
            .or_else(|| binary_exists("/bin/cp", "cp"))
            .unwrap_or_else(|| "/bin/cp".to_string());
        let tmp_path = std::env::temp_dir().join(format!(
            "mydevice-resolv-{}-{}.tmp",
            std::process::id(),
            stamp
        ));
        fs::write(&tmp_path, updated.as_bytes()).map_err(|e| {
            if is_en() {
                format!("Failed to create temp resolv.conf: {}", e)
            } else {
                format!("Gagal membuat file resolv.conf sementara: {}", e)
            }
        })?;
        let _ = fs::set_permissions(&tmp_path, fs::Permissions::from_mode(0o644));

        // Backup existing /etc/resolv.conf first
        if Path::new(RESOLV_CONF_PATH).exists() {
            match run_privileged_argv(&cp_bin, &[RESOLV_CONF_PATH, &backup_path], Duration::from_secs(60)) {
                Ok((Some(0), _, _, _)) => {}
                Ok((code, out, err, used_pkexec)) => {
                    let _ = fs::remove_file(&tmp_path);
                    let msg = if is_pkexec_cancelled(used_pkexec, code) {
                        tr(
                            "Perubahan DNS dibatalkan oleh pengguna (autentikasi Polkit ditutup).",
                            "DNS update cancelled by user (Polkit prompt dismissed).",
                        )
                        .to_string()
                    } else if is_en() {
                        format!("Failed to back up {} (exit code {:?}).", RESOLV_CONF_PATH, code)
                    } else {
                        format!("Gagal mencadangkan {} (kode keluar {:?}).", RESOLV_CONF_PATH, code)
                    };
                    return Ok(ActionResponse {
                        ok: false,
                        message: msg,
                        output: trim_and_cap_output(&out, &err),
                    });
                }
                Err(e) => {
                    let _ = fs::remove_file(&tmp_path);
                    return Err(e);
                }
            }
        }

        let tmp_str = tmp_path.to_string_lossy().to_string();
        let copy_res = run_privileged_argv(&cp_bin, &[&tmp_str, RESOLV_CONF_PATH], Duration::from_secs(60));
        let _ = fs::remove_file(&tmp_path);

        match copy_res {
            Ok((Some(0), _, _, _)) => {}
            Ok((code, out, err, used_pkexec)) => {
                let msg = if is_pkexec_cancelled(used_pkexec, code) {
                    tr(
                        "Perubahan DNS dibatalkan oleh pengguna (autentikasi Polkit ditutup).",
                        "DNS update cancelled by user (Polkit prompt dismissed).",
                    )
                    .to_string()
                } else if is_en() {
                    format!("Failed to update {} (exit code {:?}).", RESOLV_CONF_PATH, code)
                } else {
                    format!("Gagal memperbarui {} (kode keluar {:?}).", RESOLV_CONF_PATH, code)
                };
                return Ok(ActionResponse {
                    ok: false,
                    message: msg,
                    output: trim_and_cap_output(&out, &err),
                });
            }
            Err(e) => return Err(e),
        }
    }

    Ok(ActionResponse {
        ok: true,
        message: if is_en() {
            format!("DNS switched to {} via /etc/resolv.conf!", preset.name)
        } else {
            format!("DNS berhasil diganti ke {} melalui /etc/resolv.conf!", preset.name)
        },
        output: Some(backup_path),
    })
}

fn apply_via_nmcli(alias: &str, preset: &DnsPresetDef) -> Result<ActionResponse, String> {
    let nmcli = binary_exists("/usr/bin/nmcli", "nmcli").ok_or_else(|| {
        tr(
            "nmcli tidak ditemukan untuk fallback NetworkManager.",
            "nmcli was not found for NetworkManager fallback.",
        )
        .to_string()
    })?;

    let (code, stdout, _) = run_cmd_with_timeout(
        &nmcli,
        &["-t", "-f", "GENERAL.CONNECTION", "dev", "show", alias],
        &[("LC_ALL", "C")],
        Duration::from_secs(5),
    )?;
    if code != Some(0) {
        return Err(tr(
            "Interface tidak dikelola oleh NetworkManager.",
            "Interface is not managed by NetworkManager.",
        )
        .into());
    }
    let Some(conn_name) = parse_nmcli_connection_name(&stdout) else {
        return Err(tr(
            "Tidak ditemukan profil koneksi NetworkManager aktif untuk adapter ini.",
            "No active NetworkManager connection profile found for this adapter.",
        )
        .into());
    };

    let dns_list = if preset.id == "dhcp" {
        String::new()
    } else if preset.secondary.is_empty() {
        preset.primary.to_string()
    } else {
        format!("{},{}", preset.primary, preset.secondary)
    };
    let ignore_auto = if preset.id == "dhcp" { "no" } else { "yes" };

    let (m_code, m_out, m_err, used_pkexec) = run_privileged_argv(
        &nmcli,
        &[
            "connection",
            "modify",
            &conn_name,
            "ipv4.dns",
            &dns_list,
            "ipv4.ignore-auto-dns",
            ignore_auto,
        ],
        Duration::from_secs(60),
    )?;
    if m_code != Some(0) {
        let msg = if is_pkexec_cancelled(used_pkexec, m_code) {
            tr(
                "Perubahan DNS dibatalkan oleh pengguna (autentikasi Polkit ditutup).",
                "DNS update cancelled by user (Polkit prompt dismissed).",
            )
            .to_string()
        } else if is_en() {
            format!("nmcli failed to update DNS for '{}' (code {:?}).", conn_name, m_code)
        } else {
            format!("nmcli gagal mengubah DNS untuk '{}' (kode {:?}).", conn_name, m_code)
        };
        return Ok(ActionResponse {
            ok: false,
            message: msg,
            output: trim_and_cap_output(&m_out, &m_err),
        });
    }

    let (u_code, u_out, u_err, u_pkexec) =
        run_privileged_argv(&nmcli, &["connection", "up", &conn_name], Duration::from_secs(30))?;
    if u_code != Some(0) {
        let msg = if is_pkexec_cancelled(u_pkexec, u_code) {
            tr(
                "Aktivasi ulang koneksi dibatalkan (Polkit ditutup).",
                "Re-activating connection was cancelled (Polkit dismissed).",
            )
            .to_string()
        } else if is_en() {
            format!("DNS saved on '{}' but re-applying connection returned code {:?}.", conn_name, u_code)
        } else {
            format!("DNS disimpan di '{}' namun aktivasi ulang koneksi menghasilkan kode {:?}.", conn_name, u_code)
        };
        return Ok(ActionResponse {
            ok: false,
            message: msg,
            output: trim_and_cap_output(&u_out, &u_err),
        });
    }

    flush_dns_caches_quiet();

    Ok(ActionResponse {
        ok: true,
        message: if is_en() {
            format!(
                "DNS for '{}' ({}) switched to {} via NetworkManager!",
                alias, conn_name, preset.name
            )
        } else {
            format!(
                "DNS '{}' ({}) berhasil diganti ke {} via NetworkManager!",
                alias, conn_name, preset.name
            )
        },
        output: trim_and_cap_output(&u_out, &u_err),
    })
}

pub fn apply_dns_preset(interface_alias: &str, preset_id: &str) -> Result<ActionResponse, String> {
    let alias = interface_alias.trim();
    if !is_valid_linux_iface_name(alias) {
        return Err(tr("Nama adapter jaringan tidak valid.", "Invalid network adapter name.").into());
    }

    let Some(preset) = DNS_PRESETS.iter().find(|p| p.id == preset_id.trim()) else {
        return Err(tr("Preset DNS tidak dikenal.", "Unknown DNS preset.").into());
    };

    let resolvectl = binary_exists("/usr/bin/resolvectl", "resolvectl");
    let (_, has_resolvectl_links) = fetch_linux_dns_adapters();

    // Validate alias against actual interfaces (allow `"system"` only in resolv.conf / global fallback mode)
    if alias == "system" {
        if has_resolvectl_links {
            return Err(tr(
                "Pilih interface jaringan yang valid (bukan 'system') saat systemd-resolved aktif.",
                "Select a valid network interface (not 'system') when systemd-resolved links are active.",
            )
            .into());
        }
        return apply_via_resolv_conf(preset);
    }

    let real_ifaces = list_real_net_interfaces();
    if !real_ifaces.contains(alias) {
        return Err(if is_en() {
            format!("Network interface '{}' was not found on this system.", alias)
        } else {
            format!("Interface jaringan '{}' tidak ditemukan di sistem ini.", alias)
        });
    }

    // 1. Preferred path: systemd-resolved (`resolvectl`)
    if let Some(ref rc_bin) = resolvectl {
        let mut args: Vec<&str> = Vec::new();
        if preset.id == "dhcp" {
            args.push("revert");
            args.push(alias);
        } else {
            args.push("dns");
            args.push(alias);
            args.push(preset.primary);
            if !preset.secondary.is_empty() {
                args.push(preset.secondary);
            }
        }

        let (code, out, err, used_pkexec) =
            run_privileged_argv(rc_bin, &args, Duration::from_secs(60))?;
        if code == Some(0) {
            // Flush caches (try unprivileged first; fall back to privileged if needed)
            let flush_ok = run_cmd_with_timeout(
                rc_bin,
                &["flush-caches"],
                &[("LC_ALL", "C")],
                Duration::from_secs(4),
            )
            .map(|(c, _, _)| c == Some(0))
            .unwrap_or(false);
            if !flush_ok {
                let _ = run_privileged_argv(rc_bin, &["flush-caches"], Duration::from_secs(30));
            }

            return Ok(ActionResponse {
                ok: true,
                message: if is_en() {
                    format!(
                        "DNS for '{}' switched to {} & DNS cache flushed!",
                        alias, preset.name
                    )
                } else {
                    format!(
                        "DNS '{}' berhasil diganti ke {} & cache DNS di-flush!",
                        alias, preset.name
                    )
                },
                output: trim_and_cap_output(&out, &err),
            });
        }

        if is_pkexec_cancelled(used_pkexec, code) {
            return Ok(ActionResponse {
                ok: false,
                message: tr(
                    "Perubahan DNS dibatalkan oleh pengguna (autentikasi Polkit ditutup).",
                    "DNS change cancelled by user (Polkit authentication dismissed).",
                )
                .into(),
                output: trim_and_cap_output(&out, &err),
            });
        }

        // If systemd-resolved failed (e.g. NetworkManager manages the link), try nmcli fallback
        if let Ok(nm_resp) = apply_via_nmcli(alias, preset) {
            return Ok(nm_resp);
        }

        return Ok(ActionResponse {
            ok: false,
            message: if is_en() {
                format!(
                    "Failed to apply DNS {} on '{}' via resolvectl (exit code {:?}).",
                    preset.name, alias, code
                )
            } else {
                format!(
                    "Gagal menerapkan DNS {} pada '{}' melalui resolvectl (kode keluar {:?}).",
                    preset.name, alias, code
                )
            },
            output: trim_and_cap_output(&out, &err),
        });
    }

    // 2. If resolvectl is missing, try NetworkManager first, then `/etc/resolv.conf`
    if let Ok(nm_resp) = apply_via_nmcli(alias, preset) {
        return Ok(nm_resp);
    }

    apply_via_resolv_conf(preset)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_linux_hosts_accurately_without_false_positives() {
        let sample = "\
127.0.0.1\tlocalhost\n\
127.0.1.1\tzdna-mint\n\
::1     ip6-localhost ip6-loopback\n\
fe00::0 ip6-localnet\n\
ff00::0 ip6-mcastprefix\n\
ff02::1 ip6-allnodes\n\
ff02::2 ip6-allrouters\n\
127.0.0.1 myapp.test\n\
0.0.0.0 ads.doubleclick.net tracker.example.com\n\
0.0.0.0 archive.ubuntu.com\n\
127.0.0.1 packages.linuxmint.com\n\
185.220.101.4 github.com\n\
127.0.0.1\tlocalhost\n";

        let entries = parse_hosts_content(sample);
        // Duplicate `127.0.0.1 localhost` is deduplicated -> 12 entries
        assert_eq!(entries.len(), 12);
        assert_eq!(entries[0].classification, "local");
        assert_eq!(entries[1].classification, "local");
        assert_eq!(entries[2].classification, "local");
        assert_eq!(entries[3].classification, "local");
        assert_eq!(entries[4].classification, "local");
        assert_eq!(entries[5].classification, "local");
        assert_eq!(entries[6].classification, "local");
        assert_eq!(entries[7].classification, "local");
        assert_eq!(entries[8].classification, "adblock");
        assert_eq!(entries[9].classification, "suspicious");
        assert_eq!(entries[10].classification, "suspicious");
        assert_eq!(entries[11].classification, "suspicious");
        assert_eq!(entries[11].line_number, 12);

        let (cleaned, count) = build_cleaned_hosts_content(sample);
        assert_eq!(count, 3);
        assert!(cleaned.contains("# [MyDevice] 0.0.0.0 archive.ubuntu.com"));
        assert!(cleaned.contains("# [MyDevice] 127.0.0.1 packages.linuxmint.com"));
        assert!(cleaned.contains("# [MyDevice] 185.220.101.4 github.com"));
        assert!(cleaned.contains("0.0.0.0 ads.doubleclick.net tracker.example.com"));
    }

    #[test]
    fn parses_resolvectl_dns_and_resolv_conf_outputs() {
        let sample = "\
Global: 127.0.0.1:5300 127.0.2.2\n\
Link 2 (enp2s0):\n\
Link 3 (wlo1): 1.1.1.1 1.0.0.1\n\
Link 8 (tailscale0): 100.100.100.100 fd7a:115c:a1e0::53\n\
Link 9 (CloudflareWARP): 127.0.2.2 127.0.2.3\n\
Link 1 (lo): 127.0.0.53\n";

        let adapters = parse_resolvectl_dns_output(sample);
        assert_eq!(adapters.len(), 3);
        assert_eq!(adapters[0].alias, "wlo1");
        assert_eq!(adapters[0].current_dns, vec!["1.1.1.1", "1.0.0.1"]);
        assert_eq!(adapters[0].active_preset_id, "cloudflare");
        assert_eq!(adapters[1].alias, "tailscale0");
        assert_eq!(adapters[1].active_preset_id, "custom");
        assert!(!adapters.iter().any(|a| a.alias == "lo"));

        let resolv_conf = "\
# generated by systemd-resolved\n\
nameserver 94.140.14.14\n\
nameserver 94.140.15.15 # adguard\n\
options edns0\n";
        let servers = parse_resolv_conf_servers(resolv_conf);
        assert_eq!(servers, vec!["94.140.14.14", "94.140.15.15"]);
        assert_eq!(identify_dns_preset(&servers), "adguard");
        assert_eq!(identify_dns_preset(&["9.9.9.9".into()]), "quad9");
        assert_eq!(identify_dns_preset(&[]), "dhcp");
    }

    #[test]
    fn validates_linux_interface_names_strictly() {
        assert!(is_valid_linux_iface_name("wlo1"));
        assert!(is_valid_linux_iface_name("enp2s0"));
        assert!(is_valid_linux_iface_name("CloudflareWARP"));
        assert!(is_valid_linux_iface_name("tailscale0"));
        assert!(!is_valid_linux_iface_name("lo"));
        assert!(!is_valid_linux_iface_name(""));
        assert!(!is_valid_linux_iface_name("-rf"));
        assert!(!is_valid_linux_iface_name("eth0;whoami"));
        assert!(!is_valid_linux_iface_name("eth0 && id"));
    }

    #[test]
    fn inspects_host_etc_hosts_and_dns_status_readonly() {
        let hosts = inspect_hosts_file().expect("read /etc/hosts");
        assert_eq!(hosts.hosts_path, "/etc/hosts");
        assert!(hosts.total_entries >= 1);
        assert_eq!(
            hosts.suspicious_count, 0,
            "standard Linux /etc/hosts should have zero false positives: {:?}",
            hosts.entries
        );

        let dns = get_dns_status_and_benchmark(false);
        assert!(!dns.adapters.is_empty());
        assert!(!dns.adapters.iter().any(|a| a.alias == "lo"));
        assert!(dns.presets.iter().any(|p| p.id == "cloudflare"));
        assert!(dns.presets.iter().any(|p| p.id == "adguard"));
        assert!(dns.presets.iter().any(|p| p.id == "quad9"));
    }
}
