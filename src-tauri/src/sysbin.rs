//! Centralized absolute path resolver for Windows system executables.
//! Eliminates relative `Command::new("...")` PATH-hijacking risks when running elevated (Admin).

use std::path::PathBuf;

/// Resolves `%SystemRoot%` (or `%WINDIR%`), falling back to `C:\Windows`.
pub fn system_root() -> PathBuf {
    let raw = std::env::var("SystemRoot")
        .or_else(|_| std::env::var("WINDIR"))
        .unwrap_or_else(|_| r"C:\Windows".to_string());
    PathBuf::from(raw.trim().trim_end_matches(['\\', '/']))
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
    let ps = system_root()
        .join("System32")
        .join("WindowsPowerShell")
        .join("v1.0")
        .join("powershell.exe");
    if ps.is_file() {
        ps
    } else {
        system32_exe(r"WindowsPowerShell\v1.0\powershell.exe")
    }
}

/// Resolves NVIDIA's `nvidia-smi.exe` from official system directories before falling back.
pub fn nvidia_smi_exe() -> PathBuf {
    let sys32 = system32_exe("nvidia-smi.exe");
    if sys32.is_file() {
        return sys32;
    }
    if let Ok(pf) = std::env::var("ProgramFiles") {
        let p = PathBuf::from(pf.trim().trim_end_matches(['\\', '/']))
            .join("NVIDIA Corporation")
            .join("NVSMI")
            .join("nvidia-smi.exe");
        if p.is_file() {
            return p;
        }
    }
    PathBuf::from("nvidia-smi")
}

/// Resolves `winget.exe` from `%LOCALAPPDATA%\Microsoft\WindowsApps` before falling back.
pub fn winget_exe() -> PathBuf {
    if let Ok(lad) = std::env::var("LOCALAPPDATA") {
        let p = PathBuf::from(lad.trim().trim_end_matches(['\\', '/']))
            .join("Microsoft")
            .join("WindowsApps")
            .join("winget.exe");
        if p.is_file() {
            return p;
        }
    }
    PathBuf::from("winget")
}

#[cfg(test)]
mod tests {
    use super::*;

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
