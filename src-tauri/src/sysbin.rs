//! Centralized absolute path resolver for Windows system executables.
//! Eliminates relative `Command::new("...")` PATH-hijacking risks when running elevated (Admin).

use std::path::PathBuf;

/// Resolves `%SystemRoot%` (or `%WINDIR%`), validating that it is an absolute existing directory,
/// and falling back to `C:\Windows`.
pub fn system_root() -> PathBuf {
    for var in ["SystemRoot", "WINDIR"] {
        if let Ok(raw) = std::env::var(var) {
            let clean = raw.trim().trim_end_matches(['\\', '/']);
            if !clean.is_empty() && !clean.chars().any(|c| c.is_control()) {
                let p = PathBuf::from(clean);
                if p.is_absolute() && p.is_dir() {
                    return p;
                }
            }
        }
    }
    PathBuf::from(r"C:\Windows")
}

/// Returns `true` when a path contains control characters or uses a UNC/device prefix
/// (`\\server\share`, `//server/share`, `\\?\...`, `\\.\...`) that can trigger outbound SMB/NTLM auth.
pub fn is_unsafe_unc_or_control_path(raw: &str) -> bool {
    if raw.chars().any(|c| c.is_control()) {
        return true;
    }
    let trimmed = raw.trim().trim_matches('"').trim();
    trimmed.starts_with(r"\\") || trimmed.starts_with("//")
}

/// Resolves `<SystemRoot>\System32\<name>`.
pub fn system32_exe(name: &str) -> PathBuf {
    system_root().join("System32").join(name)
}

/// Resolves `<SystemRoot>\<name>` (e.g. `explorer.exe`).
pub fn windows_exe(name: &str) -> PathBuf {
    system_root().join(name)
}

/// Resolves `<SystemRoot>\System32\WindowsPowerShell\v1.0\powershell.exe`.
pub fn powershell_exe() -> PathBuf {
    system_root()
        .join("System32")
        .join("WindowsPowerShell")
        .join("v1.0")
        .join("powershell.exe")
}

/// Resolves NVIDIA's `nvidia-smi.exe` from official absolute system directories (no relative fallback).
pub fn nvidia_smi_exe() -> Option<PathBuf> {
    let sys32 = system32_exe("nvidia-smi.exe");
    if sys32.is_file() {
        return Some(sys32);
    }
    if let Ok(pf) = std::env::var("ProgramFiles") {
        let p = PathBuf::from(pf.trim().trim_end_matches(['\\', '/']))
            .join("NVIDIA Corporation")
            .join("NVSMI")
            .join("nvidia-smi.exe");
        if p.is_absolute() && p.is_file() {
            return Some(p);
        }
    }
    None
}

/// Resolves `winget.exe` from `%LOCALAPPDATA%\Microsoft\WindowsApps` (no relative fallback).
pub fn winget_exe() -> Option<PathBuf> {
    if let Ok(lad) = std::env::var("LOCALAPPDATA") {
        let p = PathBuf::from(lad.trim().trim_end_matches(['\\', '/']))
            .join("Microsoft")
            .join("WindowsApps")
            .join("winget.exe");
        if p.is_absolute() && p.exists() {
            return Some(p);
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_unc_and_control_char_paths() {
        assert!(is_unsafe_unc_or_control_path(r"\\evil\share\a.exe"));
        assert!(is_unsafe_unc_or_control_path("//evil/share/a.exe"));
        assert!(is_unsafe_unc_or_control_path(r"\\?\C:\Windows"));
        assert!(is_unsafe_unc_or_control_path(r"\\.\pipe\test"));
        assert!(is_unsafe_unc_or_control_path("C:\\Temp\n"));
        assert!(!is_unsafe_unc_or_control_path(r"C:\Windows\System32\notepad.exe"));
    }

    #[test]
    fn resolves_absolute_windows_system_executables() {
        let powercfg = system32_exe("powercfg.exe");
        assert!(powercfg.is_absolute(), "expected absolute path: {:?}", powercfg);
        assert_eq!(
            powercfg.file_name().and_then(|n| n.to_str()),
            Some("powercfg.exe")
        );
        assert!(powercfg.to_string_lossy().to_ascii_lowercase().contains(r"\system32\powercfg.exe"));

        let explorer = windows_exe("explorer.exe");
        assert!(explorer.is_absolute(), "expected absolute path: {:?}", explorer);
        assert_eq!(
            explorer.file_name().and_then(|n| n.to_str()),
            Some("explorer.exe")
        );

        let ps = powershell_exe();
        assert!(ps.is_absolute(), "expected absolute path: {:?}", ps);
        assert_eq!(
            ps.file_name().and_then(|n| n.to_str()),
            Some("powershell.exe")
        );
        assert!(ps
            .to_string_lossy()
            .to_ascii_lowercase()
            .contains(r"\system32\windowspowershell\v1.0\powershell.exe"));
    }
}
