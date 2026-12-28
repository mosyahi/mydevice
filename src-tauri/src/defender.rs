//! Safe Windows Defender Companion (`MpCmdRun.exe`).
//! Provides custom folder/file/USB scanning and 1-click signature updates
//! using absolute paths, zero `cmd.exe`, `CREATE_NO_WINDOW`, and strict UNC/symlink rejection.

use crate::i18n::{is_en, tr};
use crate::models::{ActionResponse, DefenderScanResult};
use crate::storage::is_reparse_point;
use crate::sysbin;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Instant;

#[cfg(windows)]
use std::os::windows::process::CommandExt;
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

const MAX_DETAIL_CHARS: usize = 1200;

pub fn resolve_mpcmdrun_exe() -> Option<PathBuf> {
    if let Ok(pf) = std::env::var("ProgramFiles") {
        let base = pf.trim().trim_end_matches(['\\', '/']);
        if !base.is_empty() && !base.chars().any(|c| c.is_control()) {
            let p = PathBuf::from(base)
                .join("Windows Defender")
                .join("MpCmdRun.exe");
            if p.is_absolute() && p.is_file() && !is_reparse_point(&p) {
                return Some(p);
            }
        }
    }

    if let Ok(pd) = std::env::var("ProgramData") {
        let base = pd.trim().trim_end_matches(['\\', '/']);
        if !base.is_empty() && !base.chars().any(|c| c.is_control()) {
            let platform_dir = PathBuf::from(base)
                .join("Microsoft")
                .join("Windows Defender")
                .join("Platform");
            if let Ok(entries) = fs::read_dir(&platform_dir) {
                let mut candidates: Vec<(String, PathBuf)> = entries
                    .flatten()
                    .filter_map(|entry| {
                        let name = entry.file_name().to_string_lossy().to_string();
                        let exe = entry.path().join("MpCmdRun.exe");
                        if exe.is_absolute() && exe.is_file() && !is_reparse_point(&exe) {
                            Some((name, exe))
                        } else {
                            None
                        }
                    })
                    .collect();
                candidates.sort_by(|a, b| b.0.cmp(&a.0));
                if let Some((_, best)) = candidates.into_iter().next() {
                    return Some(best);
                }
            }
        }
    }

    None
}

pub fn validate_defender_scan_target(raw: &str) -> Result<PathBuf, String> {
    let trimmed = raw.trim().trim_matches('"').trim();
    if trimmed.is_empty() {
        return Err(tr(
            "Pilih folder, file, atau drive USB terlebih dahulu.",
            "Please select a folder, file, or USB drive first.",
        )
        .into());
    }
    if sysbin::is_unsafe_unc_or_control_path(trimmed) {
        return Err(tr(
            "Path jaringan (UNC) atau karakter kontrol tidak diizinkan.",
            "Network (UNC) or control-character paths are not allowed.",
        )
        .into());
    }
    let p = Path::new(trimmed);
    if !p.is_absolute() {
        return Err(tr(
            "Path target pemindaian harus berupa path absolut.",
            "Scan target path must be an absolute path.",
        )
        .into());
    }
    if !p.exists() {
        return Err(if is_en() {
            format!("Target path not found: {trimmed}")
        } else {
            format!("Path target tidak ditemukan: {trimmed}")
        });
    }
    if is_reparse_point(p) {
        return Err(tr(
            "Symlink atau junction point ditolak demi keamanan pemindaian.",
            "Symlinks or junction points are blocked for scan safety.",
        )
        .into());
    }
    Ok(p.to_path_buf())
}

fn truncate_chars(text: &str, max_chars: usize) -> String {
    if text.chars().count() <= max_chars {
        text.to_string()
    } else {
        let mut s: String = text.chars().take(max_chars).collect();
        s.push('…');
        s
    }
}

fn extract_threat_count(combined_lower: &str) -> u32 {
    if let Some(pos) = combined_lower.find("found ") {
        let after = &combined_lower[pos + 6..];
        let num_str: String = after
            .chars()
            .take_while(|c| c.is_ascii_digit())
            .collect();
        if let Ok(n) = num_str.parse::<u32>() {
            if n > 0 && after[num_str.len()..].trim_start().starts_with("threat") {
                return n;
            }
        }
    }
    1
}

pub fn parse_defender_scan_output(
    exit_code: Option<i32>,
    stdout: &str,
    stderr: &str,
    target: &str,
    duration_ms: u64,
) -> DefenderScanResult {
    let code = exit_code.unwrap_or(-1);
    let combined_raw = [stdout.trim(), stderr.trim()]
        .into_iter()
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("\n");
    let detail = truncate_chars(&combined_raw, MAX_DETAIL_CHARS);
    let lower = combined_raw.to_ascii_lowercase();

    match code {
        0 => DefenderScanResult {
            target_path: target.to_string(),
            status: "clean".into(),
            threats_found: 0,
            exit_code: 0,
            duration_ms,
            summary: tr(
                "Tidak ditemukan ancaman pada target pemindaian.",
                "No threats detected in the scanned target.",
            )
            .into(),
            detail,
        },
        2 => {
            let count = extract_threat_count(&lower);
            DefenderScanResult {
                target_path: target.to_string(),
                status: "threat".into(),
                threats_found: count,
                exit_code: 2,
                duration_ms,
                summary: if is_en() {
                    format!(
                        "Windows Defender found {count} threat(s)! Open Windows Security to review and quarantine."
                    )
                } else {
                    format!(
                        "Windows Defender menemukan {count} ancaman! Buka Windows Security untuk meninjau & mengkarantina."
                    )
                },
                detail,
            }
        }
        _ => DefenderScanResult {
            target_path: target.to_string(),
            status: "error".into(),
            threats_found: 0,
            exit_code: code,
            duration_ms,
            summary: if is_en() {
                format!(
                    "Defender scan did not finish cleanly (code {code}). Another antivirus may be active or target access was denied."
                )
            } else {
                format!(
                    "Pemindaian Defender belum selesai sempurna (kode {code}). Antivirus lain mungkin aktif atau akses target dibatasi."
                )
            },
            detail,
        },
    }
}

pub fn run_defender_custom_scan(path: &str) -> Result<DefenderScanResult, String> {
    let target = validate_defender_scan_target(path)?;
    let target_str = target.to_string_lossy().to_string();
    let mpcmd = resolve_mpcmdrun_exe().ok_or_else(|| {
        tr(
            "Windows Defender (MpCmdRun.exe) tidak ditemukan di perangkat ini.",
            "Windows Defender (MpCmdRun.exe) was not found on this device.",
        )
        .to_string()
    })?;

    let start = Instant::now();
    let mut cmd = Command::new(&mpcmd);
    cmd.args(["-Scan", "-ScanType", "3", "-File", &target_str]);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let out = cmd.output().map_err(|e| {
        crate::i18n::err(
            "Gagal menjalankan Windows Defender Custom Scan",
            "Failed to start Windows Defender Custom Scan",
            e,
        )
    })?;
    let stdout = String::from_utf8_lossy(&out.stdout);
    let stderr = String::from_utf8_lossy(&out.stderr);
    let duration_ms = start.elapsed().as_millis() as u64;

    Ok(parse_defender_scan_output(
        out.status.code(),
        &stdout,
        &stderr,
        &target_str,
        duration_ms,
    ))
}

pub fn run_defender_signature_update() -> Result<ActionResponse, String> {
    let mpcmd = resolve_mpcmdrun_exe().ok_or_else(|| {
        tr(
            "Windows Defender (MpCmdRun.exe) tidak ditemukan di perangkat ini.",
            "Windows Defender (MpCmdRun.exe) was not found on this device.",
        )
        .to_string()
    })?;

    let mut cmd = Command::new(&mpcmd);
    cmd.arg("-SignatureUpdate");
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let out = cmd.output().map_err(|e| {
        crate::i18n::err(
            "Gagal memperbarui definisi virus Windows Defender",
            "Failed to update Windows Defender virus definitions",
            e,
        )
    })?;

    let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
    let combined = [stdout.as_str(), stderr.as_str()]
        .into_iter()
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("\n");
    let ok = out.status.success();

    Ok(ActionResponse {
        ok,
        message: if ok {
            tr(
                "Definisi virus Windows Defender berhasil diperbarui!",
                "Windows Defender virus definitions updated successfully!",
            )
            .into()
        } else {
            tr(
                "Gagal memperbarui definisi Defender (pastikan koneksi internet aktif atau jalankan sebagai Admin).",
                "Failed to update Defender definitions (ensure internet access or run as Admin).",
            )
            .into()
        },
        output: if combined.is_empty() {
            None
        } else {
            Some(truncate_chars(&combined, MAX_DETAIL_CHARS))
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_invalid_unc_control_and_missing_scan_targets() {
        assert!(validate_defender_scan_target("").is_err());
        assert!(validate_defender_scan_target(r"\\evil\share\file.exe").is_err());
        assert!(validate_defender_scan_target("//evil/share/file.exe").is_err());
        assert!(validate_defender_scan_target("C:\\Temp\nbad").is_err());
        assert!(validate_defender_scan_target("relative\\path").is_err());
        assert!(validate_defender_scan_target(r"C:\__mydevice_nonexistent_path_xyz__").is_err());
    }

    #[test]
    fn accepts_valid_local_file_or_dir_target() {
        let dir = std::env::temp_dir();
        let validated = validate_defender_scan_target(&dir.to_string_lossy())
            .expect("temp dir should be accepted");
        assert!(validated.is_absolute());
        assert!(validated.exists());
    }

    #[test]
    fn parses_clean_and_threat_mpcmdrun_outputs() {
        let clean = parse_defender_scan_output(
            Some(0),
            "Scan starting...\nScan finished.\nScanning C:\\Test found no threats.",
            "",
            r"C:\Test",
            1240,
        );
        assert_eq!(clean.status, "clean");
        assert_eq!(clean.threats_found, 0);
        assert_eq!(clean.exit_code, 0);
        assert_eq!(clean.duration_ms, 1240);

        let threat = parse_defender_scan_output(
            Some(2),
            "Scan starting...\nScanning C:\\Test found 3 threats.",
            "",
            r"C:\Test",
            2500,
        );
        assert_eq!(threat.status, "threat");
        assert_eq!(threat.threats_found, 3);
        assert_eq!(threat.exit_code, 2);
    }

    #[test]
    fn parses_error_mpcmdrun_output_safely() {
        let err = parse_defender_scan_output(
            Some(1),
            "",
            "Access denied.",
            r"C:\Protected",
            300,
        );
        assert_eq!(err.status, "error");
        assert_eq!(err.threats_found, 0);
        assert_eq!(err.exit_code, 1);
        assert!(err.detail.contains("Access denied"));
    }
}
