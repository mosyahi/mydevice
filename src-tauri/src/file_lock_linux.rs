//! Linux File Lock Hunter powered by `/proc/<pid>/fd`, `/proc/<pid>/maps`, `/proc/<pid>/cwd`,
//! and optional supplementary `lsof -nP -t` probing.

use crate::i18n::{is_en, tr};
use crate::models::{FileLockReport, FileLockerProcess};
use std::collections::BTreeSet;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::Stdio;
#[cfg(test)]
use std::process::Command;
use std::time::{Duration, Instant};
use walkdir::WalkDir;

const MAX_FOLDER_SCAN_FILES: usize = 2000;
const MAX_LOCKERS: usize = 64;

fn path_matches_target(candidate: &Path, targets: &[PathBuf], is_dir: bool) -> bool {
    for target in targets {
        if candidate == target {
            return true;
        }
        if is_dir && candidate.starts_with(target) {
            return true;
        }
    }
    false
}

/// Extracts the mapped file path (6th whitespace column) from a `/proc/<pid>/maps` line, if present.
pub(crate) fn extract_maps_line_path(line: &str) -> Option<&str> {
    // Format: addr perms offset dev inode [pathname...]
    let mut s = line.trim_start();
    for _ in 0..5 {
        let ws = s.find(char::is_whitespace)?;
        s = s[ws..].trim_start();
    }
    let path = s.trim_end();
    if path.starts_with('/') {
        Some(path)
    } else {
        None
    }
}

/// Extracts the systemd unit name (`.service` or `.scope`) from `/proc/<pid>/cgroup`.
pub(crate) fn parse_systemd_unit_from_cgroup(content: &str) -> String {
    let mut best_service = String::new();
    let mut best_scope = String::new();

    for line in content.lines() {
        let Some(cgroup_path) = line.rsplit(':').next() else {
            continue;
        };
        let segments: Vec<&str> = cgroup_path
            .split('/')
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .collect();

        // Check from leaf to root so user child units (e.g. `app-firefox.scope` or `pipewire.service`)
        // take precedence over the enclosing `user@1000.service` manager.
        for seg in segments.iter().rev() {
            if seg.ends_with(".service") {
                if !seg.starts_with("user@") {
                    return (*seg).to_string();
                }
                if best_service.is_empty() {
                    best_service = (*seg).to_string();
                }
            } else if seg.ends_with(".scope") && best_scope.is_empty() {
                best_scope = (*seg).to_string();
            }
        }
    }

    if !best_scope.is_empty() {
        best_scope
    } else {
        best_service
    }
}

/// Parses real UID from `/proc/<pid>/status` (`Uid:\t1000\t1000\t1000\t1000`).
pub(crate) fn parse_uid_from_proc_status(content: &str) -> Option<u32> {
    for line in content.lines() {
        if let Some(rest) = line.strip_prefix("Uid:") {
            return rest.split_whitespace().next().and_then(|s| s.parse::<u32>().ok());
        }
    }
    None
}

/// Parses PIDs printed one per line by `lsof -nP -t -- <path>`.
pub(crate) fn parse_lsof_terse_pids(output: &str) -> Vec<u32> {
    output
        .lines()
        .filter_map(|l| l.trim().parse::<u32>().ok())
        .filter(|&pid| pid > 0)
        .collect()
}

pub(crate) fn is_critical_linux_process(pid: u32, comm: &str, app_name: &str, exe_path: &str) -> bool {
    if pid <= 1 || exe_path.trim().is_empty() {
        return true;
    }
    for candidate in [comm, app_name] {
        let lower = candidate.trim().to_ascii_lowercase();
        if lower.is_empty() {
            continue;
        }
        if lower == "systemd" || lower.starts_with("systemd-") {
            return true;
        }
        if matches!(
            lower.as_str(),
            "init"
                | "dbus-daemon"
                | "dbus-broker"
                | "dbus-broker-launch"
                | "xorg"
                | "xwayland"
                | "wayland"
                | "kwin_wayland"
                | "kwin_x11"
                | "gnome-shell"
                | "cinnamon"
                | "mutter"
                | "xfwm4"
                | "marco"
                | "sway"
                | "hyprland"
                | "weston"
                | "sddm"
                | "gdm"
                | "gdm3"
                | "lightdm"
                | "polkitd"
                | "pipewire"
                | "pipewire-pulse"
                | "wireplumber"
                | "pulseaudio"
                | "udevd"
                | "networkmanager"
                | "mydevice"
        ) {
            return true;
        }
    }
    false
}

fn is_kernel_thread(proc_dir: &Path, exe_path: &str) -> bool {
    if !exe_path.is_empty() {
        return false;
    }
    // Kernel threads have empty `/proc/<pid>/cmdline` and no `/proc/<pid>/exe`.
    match fs::read(proc_dir.join("cmdline")) {
        Ok(bytes) => bytes.is_empty(),
        Err(_) => false,
    }
}

fn scan_proc_for_lockers(targets: &[PathBuf], is_dir: bool, self_pid: u32) -> BTreeSet<u32> {
    let mut matched_pids = BTreeSet::new();

    let Ok(proc_entries) = fs::read_dir("/proc") else {
        return matched_pids;
    };

    for entry in proc_entries.flatten() {
        let fname = entry.file_name();
        let Some(pid_str) = fname.to_str() else {
            continue;
        };
        let Ok(pid) = pid_str.parse::<u32>() else {
            continue;
        };
        if pid == 0 || pid == self_pid {
            continue;
        }

        let proc_dir = entry.path();
        let mut found = false;

        // 1. Open file descriptors (`/proc/<pid>/fd/*`)
        if let Ok(fd_entries) = fs::read_dir(proc_dir.join("fd")) {
            for fd_entry in fd_entries.flatten() {
                if let Ok(link_target) = fs::read_link(fd_entry.path()) {
                    if path_matches_target(&link_target, targets, is_dir) {
                        found = true;
                        break;
                    }
                }
            }
        }

        // 2. Current working directory (`/proc/<pid>/cwd`) for directory locks
        if !found && is_dir {
            if let Ok(cwd) = fs::read_link(proc_dir.join("cwd")) {
                if path_matches_target(&cwd, targets, true) {
                    found = true;
                }
            }
        }

        // 3. Memory-mapped files (`/proc/<pid>/maps`)
        if !found {
            if let Ok(maps) = fs::read_to_string(proc_dir.join("maps")) {
                for line in maps.lines() {
                    if let Some(mapped_path) = extract_maps_line_path(line) {
                        if path_matches_target(Path::new(mapped_path), targets, is_dir) {
                            found = true;
                            break;
                        }
                    }
                }
            }
        }

        if found {
            matched_pids.insert(pid);
        }
    }

    matched_pids
}

fn probe_lsof_pids(target: &Path) -> Vec<u32> {
    let lsof_bin = if Path::new("/usr/bin/lsof").is_file() {
        "/usr/bin/lsof"
    } else {
        "lsof"
    };

    let Ok(mut child) = crate::system_command(lsof_bin)
        .args(["-nP", "-t", "--"])
        .arg(target)
        .env("LC_ALL", "C")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
    else {
        return Vec::new();
    };

    let stdout_pipe = child.stdout.take();
    let reader = std::thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(mut r) = stdout_pipe {
            let _ = r.read_to_end(&mut buf);
        }
        buf
    });

    let start = Instant::now();
    let timeout = Duration::from_secs(3);
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) => {
                if start.elapsed() >= timeout {
                    let _ = child.kill();
                    let _ = child.wait();
                    break;
                }
                std::thread::sleep(Duration::from_millis(25));
            }
            Err(_) => break,
        }
    }

    let bytes = reader.join().unwrap_or_default();
    let text = String::from_utf8_lossy(&bytes);
    parse_lsof_terse_pids(&text)
}

fn build_locker_process(pid: u32) -> Option<FileLockerProcess> {
    let proc_dir = PathBuf::from("/proc").join(pid.to_string());
    if !proc_dir.is_dir() {
        return None; // Process disappeared
    }

    let exe_path = fs::read_link(proc_dir.join("exe"))
        .map(|p| {
            let s = p.to_string_lossy().to_string();
            s.strip_suffix(" (deleted)").unwrap_or(&s).to_string()
        })
        .unwrap_or_default();

    // Skip kernel threads (no exe and empty cmdline)
    if is_kernel_thread(&proc_dir, &exe_path) {
        return None;
    }

    let comm = fs::read_to_string(proc_dir.join("comm"))
        .map(|s| s.trim().to_string())
        .unwrap_or_default();

    let exe_basename = if !exe_path.is_empty() {
        Path::new(&exe_path)
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_default()
    } else {
        String::new()
    };

    let name = if !comm.is_empty() {
        comm.clone()
    } else if !exe_basename.is_empty() {
        exe_basename.clone()
    } else {
        format!("PID {}", pid)
    };

    let app_name = if !exe_basename.is_empty() {
        exe_basename
    } else {
        name.clone()
    };

    let service_name = fs::read_to_string(proc_dir.join("cgroup"))
        .map(|c| parse_systemd_unit_from_cgroup(&c))
        .unwrap_or_default();

    let uid = fs::read_to_string(proc_dir.join("status"))
        .ok()
        .and_then(|s| parse_uid_from_proc_status(&s));

    let app_type = if uid == Some(0) || pid < 1000 {
        "System".to_string()
    } else {
        "User".to_string()
    };

    let is_critical = is_critical_linux_process(pid, &name, &app_name, &exe_path);

    Some(FileLockerProcess {
        pid,
        name,
        app_name,
        service_name,
        app_type,
        exe_path,
        is_critical,
        restartable: !is_critical,
    })
}

pub fn find_file_locks(target_path: &str) -> Result<FileLockReport, String> {
    let start = Instant::now();
    let trimmed = target_path.trim().trim_matches('"');
    if trimmed.is_empty() {
        return Err(tr(
            "Pilih file atau folder terlebih dahulu.",
            "Please choose a file or folder first.",
        )
        .into());
    }

    let raw_path = PathBuf::from(trimmed);
    if !raw_path.exists() {
        return Err(if is_en() {
            format!("Path not found: {}", trimmed)
        } else {
            format!("Path tidak ditemukan: {}", trimmed)
        });
    }

    let canonical = fs::canonicalize(&raw_path).unwrap_or_else(|_| raw_path.clone());
    let is_dir = canonical.is_dir();

    let mut targets = vec![canonical.clone()];
    if raw_path != canonical {
        targets.push(raw_path.clone());
    }

    // Count files inspected (cap at MAX_FOLDER_SCAN_FILES = 2000 for directories, never follow symlinks)
    let mut scanned_files: usize = 0;
    let mut truncated = false;
    if is_dir {
        for entry in WalkDir::new(&canonical)
            .follow_links(false)
            .into_iter()
            .flatten()
        {
            if entry.file_type().is_file() {
                if scanned_files >= MAX_FOLDER_SCAN_FILES {
                    truncated = true;
                    break;
                }
                scanned_files += 1;
            }
        }
    } else {
        scanned_files = 1;
    }

    let self_pid = std::process::id();
    let mut pids = scan_proc_for_lockers(&targets, is_dir, self_pid);

    // Supplementary `lsof` pass (if installed)
    for pid in probe_lsof_pids(&canonical) {
        if pid != 0 && pid != self_pid {
            pids.insert(pid);
        }
    }

    let mut lockers: Vec<FileLockerProcess> = pids
        .into_iter()
        .filter_map(build_locker_process)
        .collect();

    lockers.sort_by(|a, b| {
        a.is_critical
            .cmp(&b.is_critical)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
            .then_with(|| a.pid.cmp(&b.pid))
    });
    lockers.truncate(MAX_LOCKERS);

    Ok(FileLockReport {
        target_path: canonical.to_string_lossy().to_string(),
        is_dir,
        scanned_files,
        truncated,
        elapsed_ms: start.elapsed().as_millis(),
        lockers,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs::File;

    #[test]
    fn parses_cgroup_units_maps_and_lsof() {
        let cgroup_user = "0::/user.slice/user-1000.slice/user@1000.service/app.slice/app-firefox.scope\n";
        assert_eq!(parse_systemd_unit_from_cgroup(cgroup_user), "app-firefox.scope");

        let cgroup_sys = "0::/system.slice/docker.service\n";
        assert_eq!(parse_systemd_unit_from_cgroup(cgroup_sys), "docker.service");

        let maps_line = "7f8b2c000000-7f8b2c004000 r--p 00000000 08:02 12345   /tmp/my file.dat";
        assert_eq!(extract_maps_line_path(maps_line), Some("/tmp/my file.dat"));
        assert_eq!(
            extract_maps_line_path("7ffd1234-7ffd1235 rw-p 00000000 00:00 0   [stack]"),
            None
        );

        assert_eq!(parse_lsof_terse_pids("1234\n5678\nnotapid\n0\n"), vec![1234, 5678]);
        assert_eq!(parse_uid_from_proc_status("Name:\tbash\nUid:\t1000\t1000\t1000\t1000\n"), Some(1000));
    }

    #[test]
    fn flags_critical_linux_processes_correctly() {
        assert!(is_critical_linux_process(1, "systemd", "systemd", "/sbin/init"));
        assert!(is_critical_linux_process(42, "kworker", "kworker", ""));
        assert!(is_critical_linux_process(500, "dbus-daemon", "dbus-daemon", "/usr/bin/dbus-daemon"));
        assert!(is_critical_linux_process(1200, "pipewire", "pipewire", "/usr/bin/pipewire"));
        assert!(is_critical_linux_process(1500, "cinnamon", "cinnamon", "/usr/bin/cinnamon"));
        assert!(is_critical_linux_process(900, "polkitd", "polkitd", "/usr/lib/polkit-1/polkitd"));
        assert!(!is_critical_linux_process(2500, "vim", "vim", "/usr/bin/vim"));
    }

    #[test]
    fn detects_child_process_holding_temp_file_open() {
        let tmp = std::env::temp_dir().join(format!(
            "mydevice_linux_lock_test_{}.tmp",
            std::process::id()
        ));
        fs::write(&tmp, b"lock test").expect("create temp file");
        let file = File::open(&tmp).expect("open temp file");

        let mut child = Command::new("/bin/sleep")
            .arg("5")
            .stdin(Stdio::from(file))
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .expect("spawn sleep holding temp file");
        let child_pid = child.id();

        let report = find_file_locks(&tmp.to_string_lossy()).expect("find_file_locks ok");
        let _ = child.kill();
        let _ = child.wait();
        let _ = fs::remove_file(&tmp);

        assert_eq!(report.scanned_files, 1);
        assert!(!report.is_dir);
        assert!(
            report.lockers.iter().any(|l| l.pid == child_pid),
            "expected child PID {} in lockers, got: {:?}",
            child_pid,
            report.lockers
        );
    }

    #[test]
    fn detects_child_process_locking_file_inside_directory() {
        let dir = std::env::temp_dir().join(format!(
            "mydevice_linux_dir_lock_test_{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("create temp dir");
        let sub = dir.join("held.txt");
        fs::write(&sub, b"dir lock test").expect("write sub file");
        let file = File::open(&sub).expect("open sub file");

        let mut child = Command::new("/bin/sleep")
            .arg("5")
            .stdin(Stdio::from(file))
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .expect("spawn sleep");
        let child_pid = child.id();

        let report = find_file_locks(&dir.to_string_lossy()).expect("dir lock ok");
        let _ = child.kill();
        let _ = child.wait();
        let _ = fs::remove_dir_all(&dir);

        assert!(report.is_dir);
        assert_eq!(report.scanned_files, 1);
        assert!(!report.truncated);
        assert!(
            report.lockers.iter().any(|l| l.pid == child_pid),
            "expected child PID {} in dir lockers, got: {:?}",
            child_pid,
            report.lockers
        );
    }
}
