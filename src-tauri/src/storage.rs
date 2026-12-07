use crate::models::{
    CleanResult, CleanerCategory, DevJunkItem, DevJunkScanResult, DuplicateGroup,
    DuplicateScanResult, InstalledApp, StorageAnalysis, StorageEntry,
};
use crate::win_telemetry::{
    empty_recycle_bin_native, is_process_elevated_native, query_recycle_bin_native,
    shell_execute_open_with_args,
};
use jwalk::WalkDir as JWalkDir;
use rayon::prelude::*;
use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Instant, SystemTime};
use walkdir::WalkDir;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[cfg(windows)]
use winreg::enums::*;
#[cfg(windows)]
use winreg::RegKey;

fn resolve_system_root() -> PathBuf {
    let raw = std::env::var("SystemRoot")
        .or_else(|_| std::env::var("WINDIR"))
        .unwrap_or_else(|_| r"C:\Windows".to_string());
    PathBuf::from(raw.trim_end_matches('\\'))
}

fn collect_chromium_profile_caches(user_data_dir: &Path, out: &mut Vec<PathBuf>) {
    if !user_data_dir.is_dir() || is_reparse_point(user_data_dir) {
        return;
    }
    let Ok(entries) = fs::read_dir(user_data_dir) else {
        return;
    };
    for entry in entries.flatten() {
        let p = entry.path();
        if !p.is_dir() || is_reparse_point(&p) {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        if name.eq_ignore_ascii_case("Default") || name.starts_with("Profile ") {
            for rel in ["Cache\\Cache_Data", "Code Cache", "GPUCache"] {
                let c = p.join(rel);
                if c.is_dir() && !is_reparse_point(&c) {
                    out.push(c);
                }
            }
        }
    }
}

struct CleanerTargetDef {
    id: &'static str,
    name: &'static str,
    description: &'static str,
    paths: Vec<PathBuf>,
    requires_admin: bool,
    risk_level: &'static str,
    group: &'static str,
    is_recycle_bin: bool,
}

fn build_cleaner_targets() -> Vec<CleanerTargetDef> {
    let local_app_data = std::env::var("LOCALAPPDATA").unwrap_or_default();
    let app_data = std::env::var("APPDATA").unwrap_or_default();
    let temp_dir = std::env::var("TEMP").unwrap_or_default();
    let user_profile = std::env::var("USERPROFILE").unwrap_or_default();

    let mut targets = Vec::new();

    if !temp_dir.is_empty() {
        targets.push(CleanerTargetDef {
            id: "user_temp",
            name: "User Temporary Files",
            description: "File sementara aplikasi di %TEMP% yang aman dibersihkan.",
            paths: vec![PathBuf::from(&temp_dir)],
            requires_admin: false,
            risk_level: "Safe",
            group: "system",
            is_recycle_bin: false,
        });
    }

    targets.push(CleanerTargetDef {
        id: "recycle_bin",
        name: "Windows Recycle Bin",
        description: "File yang sudah dibuang ke Recycle Bin di semua drive.",
        paths: vec![],
        requires_admin: false,
        risk_level: "Safe",
        group: "system",
        is_recycle_bin: true,
    });

    // Browser Cache (ONLY cache folders across Default & Profile * — NEVER cookies, sessions, or passwords)
    let mut browser_caches = Vec::new();
    if !local_app_data.is_empty() {
        for rel in [
            "Google\\Chrome\\User Data",
            "Microsoft\\Edge\\User Data",
            "BraveSoftware\\Brave-Browser\\User Data",
        ] {
            collect_chromium_profile_caches(&Path::new(&local_app_data).join(rel), &mut browser_caches);
        }
        let ff_profiles = Path::new(&local_app_data).join("Mozilla\\Firefox\\Profiles");
        if let Ok(entries) = fs::read_dir(ff_profiles) {
            for entry in entries.flatten() {
                let cache_path = entry.path().join("cache2\\entries");
                if cache_path.is_dir() && !is_reparse_point(&cache_path) {
                    browser_caches.push(cache_path);
                }
            }
        }
    }
    targets.push(CleanerTargetDef {
        id: "browser_cache",
        name: "Browser Cache (Chrome / Edge / Brave / Firefox)",
        description: "Hanya membersihkan cache gambar & skrip. Login, cookies, dan bookmark tetap aman.",
        paths: browser_caches,
        requires_admin: false,
        risk_level: "Safe",
        group: "system",
        is_recycle_bin: false,
    });

    // Crash Dumps & DirectX Shader Cache
    let mut dump_paths = Vec::new();
    if !local_app_data.is_empty() {
        for rel in ["CrashDumps", "D3DSCache", "NVIDIA\\DXCache", "AMD\\DxCache"] {
            let p = Path::new(&local_app_data).join(rel);
            if p.exists() {
                dump_paths.push(p);
            }
        }
    }
    targets.push(CleanerTargetDef {
        id: "app_dumps_cache",
        name: "Crash Dumps & Shader Cache",
        description: "File crash dump aplikasi dan cache shader grafis DirectX/GPU.",
        paths: dump_paths,
        requires_admin: false,
        risk_level: "Safe",
        group: "system",
        is_recycle_bin: false,
    });

    // Developer: Node / JS Package Caches (npm, pnpm, yarn, bun)
    let mut js_caches = Vec::new();
    if !local_app_data.is_empty() {
        for rel in ["npm-cache", "pnpm-cache", "Yarn\\Cache", "ms-playwright"] {
            let p = Path::new(&local_app_data).join(rel);
            if p.exists() {
                js_caches.push(p);
            }
        }
    }
    if !app_data.is_empty() {
        let p = Path::new(&app_data).join("npm-cache");
        if p.exists() {
            js_caches.push(p);
        }
    }
    targets.push(CleanerTargetDef {
        id: "dev_js_cache",
        name: "Developer JS Cache (npm / pnpm / Yarn)",
        description: "Cache unduhan paket JavaScript/Node.js (akan otomatis diunduh ulang bila perlu).",
        paths: js_caches,
        requires_admin: false,
        risk_level: "Safe",
        group: "developer",
        is_recycle_bin: false,
    });

    // Developer: Python / Rust / Java Caches (pip, uv, cargo registry cache, gradle)
    let mut dev_other = Vec::new();
    if !local_app_data.is_empty() {
        for rel in ["pip\\Cache", "uv\\cache", "NuGet\\v3-cache"] {
            let p = Path::new(&local_app_data).join(rel);
            if p.exists() {
                dev_other.push(p);
            }
        }
    }
    if !user_profile.is_empty() {
        for rel in [
            ".cargo\\registry\\cache",
            ".gradle\\caches",
            ".m2\\repository",
        ] {
            let p = Path::new(&user_profile).join(rel);
            if p.exists() {
                dev_other.push(p);
            }
        }
    }
    targets.push(CleanerTargetDef {
        id: "dev_lang_cache",
        name: "Developer Toolchain Cache (Cargo / Pip / uv / Gradle)",
        description: "Cache arsip library Rust, Python, dan Java yang menumpuk di profil pengguna.",
        paths: dev_other,
        requires_admin: false,
        risk_level: "Safe",
        group: "developer",
        is_recycle_bin: false,
    });

    // Windows Temp (Admin)
    let sys_root = resolve_system_root();
    let win_temp = sys_root.join("Temp");
    if win_temp.exists() {
        targets.push(CleanerTargetDef {
            id: "windows_temp",
            name: "Windows System Temp",
            description: "File sementara sistem di C:\\Windows\\Temp (optimal dengan hak Admin).",
            paths: vec![win_temp],
            requires_admin: true,
            risk_level: "Moderate",
            group: "system",
            is_recycle_bin: false,
        });
    }

    // Windows Update Download Cache (Admin — pauses wuauserv/BITS safely during cleanup)
    let wu_cache = sys_root.join("SoftwareDistribution").join("Download");
    if wu_cache.exists() {
        targets.push(CleanerTargetDef {
            id: "windows_update_cache",
            name: "Windows Update Download Cache",
            description: "Sisa paket installer Windows Update (otomatis jeda sementara service Windows Update saat dibersihkan sebagai Admin).",
            paths: vec![wu_cache],
            requires_admin: true,
            risk_level: "Moderate",
            group: "system",
            is_recycle_bin: false,
        });
    }

    targets
}

fn dir_stats(paths: &[PathBuf]) -> (u64, usize) {
    let mut total_bytes: u64 = 0;
    let mut count: usize = 0;
    for root in paths {
        if !root.exists() || is_reparse_point(root) {
            continue;
        }
        // Serial traversal inside dir_stats avoids Rayon global thread-pool deadlock
        // when called from outer Rayon `into_par_iter()` (scan_cleaner_targets / scan_dev_project_junk).
        // Prune NTFS junctions/reparse points to avoid double-counting or cycles.
        for entry in JWalkDir::new(root)
            .parallelism(jwalk::Parallelism::Serial)
            .skip_hidden(false)
            .follow_links(false)
            .process_read_dir(|_depth, _path, _state, children| {
                children.iter_mut().for_each(|res| {
                    if let Ok(de) = res {
                        if de.file_type().is_dir() && is_reparse_point(&de.path()) {
                            de.read_children_path = None;
                        }
                    }
                });
            })
            .into_iter()
            .flatten()
        {
            if entry.file_type().is_file() && !is_reparse_point(&entry.path()) {
                if let Ok(meta) = entry.metadata() {
                    total_bytes = total_bytes.saturating_add(meta.len());
                    count += 1;
                }
            }
        }
    }
    (total_bytes, count)
}

fn query_recycle_bin_stats() -> (u64, usize) {
    let (sz, cnt) = query_recycle_bin_native();
    (sz, cnt as usize)
}

pub fn scan_cleaner_targets() -> Vec<CleanerCategory> {
    let defs = build_cleaner_targets();
    defs.into_par_iter()
        .map(|def| {
            let (size_bytes, file_count) = if def.is_recycle_bin {
                query_recycle_bin_stats()
            } else {
                dir_stats(&def.paths)
            };

            CleanerCategory {
                id: def.id.to_string(),
                name: def.name.to_string(),
                description: def.description.to_string(),
                paths: def
                    .paths
                    .iter()
                    .map(|p| p.to_string_lossy().to_string())
                    .collect(),
                size_bytes,
                file_count,
                requires_admin: def.requires_admin,
                risk_level: def.risk_level.to_string(),
                group: def.group.to_string(),
            }
        })
        .collect()
}

/// Fast single-pass estimator for Dashboard: scans only safe non-admin user temp & browser caches
/// (skips 100k+ developer toolchain & Windows Update files and skips PowerShell Recycle Bin query).
pub fn scan_quick_cleaner_bytes() -> u64 {
    build_cleaner_targets()
        .into_iter()
        .filter(|d| !d.requires_admin && d.group == "system" && !d.is_recycle_bin)
        .map(|d| dir_stats(&d.paths).0)
        .sum()
}

/// Returns true if the path is a symlink or Windows NTFS reparse point / directory junction.
/// Prevents symlink/junction traversal attacks inside %TEMP% or cleaner targets.
fn is_reparse_point(path: &Path) -> bool {
    let Ok(meta) = fs::symlink_metadata(path) else {
        return false;
    };
    if meta.file_type().is_symlink() {
        return true;
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;
        if (meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT) != 0 {
            return true;
        }
    }
    false
}

/// Blocks accidental deletion of drive roots or critical Windows OS directories.
fn is_protected_system_path(path: &Path) -> bool {
    let resolved = if path.exists() {
        fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf())
    } else {
        path.to_path_buf()
    };
    let raw = resolved.to_string_lossy().trim().replace('/', "\\");
    let stripped = raw
        .strip_prefix(r"\\?\UNC\")
        .map(|s| format!(r"\\{}", s))
        .or_else(|| raw.strip_prefix(r"\\?\").map(|s| s.to_string()))
        .unwrap_or(raw);
    let normalized = stripped.trim_end_matches('\\').to_lowercase();
    if normalized.is_empty() || normalized.len() <= 2 {
        return true; // e.g. "c:" or drive root
    }

    let sys_root = std::env::var("SystemRoot")
        .or_else(|_| std::env::var("WINDIR"))
        .unwrap_or_else(|_| r"C:\Windows".to_string())
        .trim_end_matches('\\')
        .to_lowercase();
    let sys_drive = sys_root
        .get(..2)
        .filter(|s| s.ends_with(':'))
        .unwrap_or("c:");

    let blocked_exact = [
        sys_root.clone(),
        format!(r"{}\system32", sys_root),
        format!(r"{}\syswow64", sys_root),
        format!(r"{}\program files", sys_drive),
        format!(r"{}\program files (x86)", sys_drive),
        format!(r"{}\programdata", sys_drive),
        format!(r"{}\users", sys_drive),
        "c:\\windows".to_string(),
        "c:\\windows\\system32".to_string(),
        "c:\\windows\\syswow64".to_string(),
        "c:\\program files".to_string(),
        "c:\\program files (x86)".to_string(),
        "c:\\programdata".to_string(),
        "c:\\users".to_string(),
    ];
    if blocked_exact.iter().any(|b| b == &normalized) {
        return true;
    }
    if normalized.starts_with(&format!(r"{}\", sys_root))
        || normalized.starts_with("c:\\windows\\")
        || normalized.starts_with(&format!(r"{}\program files\", sys_drive))
        || normalized.starts_with(&format!(r"{}\program files (x86)\", sys_drive))
        || normalized.starts_with("c:\\program files\\")
        || normalized.starts_with("c:\\program files (x86)\\")
        || normalized.starts_with(&format!(r"{}\programdata\microsoft\", sys_drive))
        || normalized.starts_with("c:\\programdata\\microsoft\\")
        || normalized == format!(r"{}\recovery", sys_drive)
        || normalized.starts_with(&format!(r"{}\recovery\", sys_drive))
    {
        return true;
    }
    if let Ok(profile) = std::env::var("USERPROFILE") {
        let p_norm = profile.trim_end_matches('\\').to_lowercase();
        if !p_norm.is_empty() && normalized == p_norm {
            return true;
        }
    }
    false
}

/// Defense-in-depth check ensuring a cleaner target root is never misconfigured to an OS root or profile root.
fn is_safe_cleaner_root(root: &Path) -> bool {
    if !root.is_dir() || is_reparse_point(root) {
        return false;
    }
    let resolved = fs::canonicalize(root).unwrap_or_else(|_| root.to_path_buf());
    let raw = resolved.to_string_lossy().trim().replace('/', "\\");
    let stripped = raw
        .strip_prefix(r"\\?\")
        .map(|s| s.to_string())
        .unwrap_or(raw);
    let norm = stripped.trim_end_matches('\\').to_lowercase();
    if norm.len() <= 3 {
        return false; // drive root
    }
    let sys_root = resolve_system_root().to_string_lossy().to_lowercase();
    if norm == sys_root || norm == "c:\\windows" || norm == "c:\\users" || norm == "c:\\program files" {
        return false;
    }
    if let Ok(profile) = std::env::var("USERPROFILE") {
        if norm == profile.trim_end_matches('\\').to_lowercase() {
            return false;
        }
    }
    true
}

#[cfg(windows)]
fn is_windows_service_running(service_name: &str) -> bool {
    let mut cmd = Command::new("sc");
    cmd.args(["query", service_name]);
    cmd.creation_flags(CREATE_NO_WINDOW);
    match cmd.output() {
        Ok(out) => {
            let text = String::from_utf8_lossy(&out.stdout).to_uppercase();
            text.contains("RUNNING") || text.contains("START_PENDING")
        }
        Err(_) => false,
    }
}

#[cfg(windows)]
fn is_windows_service_stopped(service_name: &str) -> bool {
    let mut cmd = Command::new("sc");
    cmd.args(["query", service_name]);
    cmd.creation_flags(CREATE_NO_WINDOW);
    match cmd.output() {
        Ok(out) => String::from_utf8_lossy(&out.stdout)
            .to_uppercase()
            .contains("STOPPED"),
        Err(_) => true,
    }
}

/// RAII guard that temporarily stops Windows Update locking services (`wuauserv`, `bits`)
/// before cleaning `SoftwareDistribution\Download`, and GUARANTEES restarting previously-running
/// services on drop.
struct WindowsUpdateServiceGuard {
    stopped_services: Vec<&'static str>,
}

impl WindowsUpdateServiceGuard {
    fn pause_if_needed() -> Self {
        let mut stopped = Vec::new();
        #[cfg(windows)]
        {
            for svc in ["wuauserv", "bits"] {
                if is_windows_service_running(svc) {
                    let mut cmd = Command::new("sc");
                    cmd.args(["stop", svc]);
                    cmd.creation_flags(CREATE_NO_WINDOW);
                    let _ = cmd.output();
                    stopped.push(svc);
                }
            }
            // Wait up to 6 seconds for stopped services to actually release file handles
            if !stopped.is_empty() {
                for _ in 0..24 {
                    if stopped.iter().all(|s| is_windows_service_stopped(s)) {
                        break;
                    }
                    std::thread::sleep(std::time::Duration::from_millis(250));
                }
            }
        }
        Self {
            stopped_services: stopped,
        }
    }
}

impl Drop for WindowsUpdateServiceGuard {
    fn drop(&mut self) {
        #[cfg(windows)]
        {
            for svc in &self.stopped_services {
                let mut cmd = Command::new("sc");
                cmd.args(["start", svc]);
                cmd.creation_flags(CREATE_NO_WINDOW);
                let _ = cmd.output();
            }
        }
    }
}

fn remove_file_clearing_readonly(p: &Path) -> std::io::Result<()> {
    match fs::remove_file(p) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::PermissionDenied => {
            if let Ok(meta) = fs::symlink_metadata(p) {
                let mut perms = meta.permissions();
                if perms.readonly() {
                    perms.set_readonly(false);
                    let _ = fs::set_permissions(p, perms);
                    return fs::remove_file(p);
                }
            }
            Err(e)
        }
        Err(e) => Err(e),
    }
}

fn clean_directory_contents(root: &Path) -> (u64, usize, usize) {
    let mut freed: u64 = 0;
    let mut deleted: usize = 0;
    let mut skipped: usize = 0;

    if !is_safe_cleaner_root(root) {
        return (0, 0, 0);
    }

    // Never follow symlinks or NTFS directory junctions during recursive cleanup
    let entries: Vec<_> = WalkDir::new(root)
        .follow_links(false)
        .min_depth(1)
        .contents_first(true)
        .into_iter()
        .filter_entry(|e| !is_reparse_point(e.path()))
        .flatten()
        .collect();

    for entry in entries {
        let p = entry.path();
        if is_reparse_point(p) {
            skipped += 1;
            continue;
        }
        if entry.file_type().is_file() {
            let len = entry.metadata().map(|m| m.len()).unwrap_or(0);
            match remove_file_clearing_readonly(p) {
                Ok(_) => {
                    freed = freed.saturating_add(len);
                    deleted += 1;
                }
                Err(_) => {
                    skipped += 1;
                }
            }
        } else if entry.file_type().is_dir() {
            let _ = fs::remove_dir(p);
        }
    }

    (freed, deleted, skipped)
}

pub fn execute_clean(category_ids: Vec<String>) -> CleanResult {
    let defs = build_cleaner_targets();
    let is_admin = is_process_elevated_native();
    let mut freed_bytes: u64 = 0;
    let mut deleted_files: usize = 0;
    let mut skipped_files: usize = 0;
    let mut details: Vec<String> = Vec::new();

    for def in defs {
        if !category_ids.iter().any(|id| id == def.id) {
            continue;
        }
        if def.is_recycle_bin {
            let (before_size, before_count) = query_recycle_bin_stats();
            if before_count == 0 && before_size == 0 {
                details.push(format!("{}: sudah kosong", def.name));
            } else {
                match empty_recycle_bin_native() {
                    Ok(_) => {
                        let (after_size, after_count) = query_recycle_bin_stats();
                        let delta_size = before_size.saturating_sub(after_size);
                        let delta_count = before_count.saturating_sub(after_count);
                        freed_bytes = freed_bytes.saturating_add(delta_size);
                        deleted_files += delta_count;
                        skipped_files += after_count;
                        details.push(format!(
                            "{}: dikosongkan ({} item)",
                            def.name, delta_count
                        ));
                    }
                    Err(e) => {
                        skipped_files += before_count;
                        details.push(format!("{}: gagal ({})", def.name, e));
                    }
                }
            }
        } else if def.id == "windows_update_cache" {
            if !is_admin {
                let (_, cnt) = dir_stats(&def.paths);
                skipped_files += cnt;
                details.push(format!(
                    "{}: memerlukan hak Administrator (klik 'Jalankan sebagai Admin' di sidebar terlebih dahulu)",
                    def.name
                ));
                continue;
            }
            // Pause wuauserv & BITS while deleting locked Windows Update payloads, then automatically restart
            let _svc_guard = WindowsUpdateServiceGuard::pause_if_needed();
            let mut cat_freed = 0u64;
            let mut cat_del = 0usize;
            let mut cat_skip = 0usize;
            for path in &def.paths {
                let (f, d, s) = clean_directory_contents(path);
                cat_freed = cat_freed.saturating_add(f);
                cat_del += d;
                cat_skip += s;
            }
            freed_bytes = freed_bytes.saturating_add(cat_freed);
            deleted_files += cat_del;
            skipped_files += cat_skip;
            details.push(format!(
                "{}: {} file dihapus, {} file sedang dipakai/dilewati",
                def.name, cat_del, cat_skip
            ));
        } else {
            let mut cat_freed = 0u64;
            let mut cat_del = 0usize;
            let mut cat_skip = 0usize;
            for path in &def.paths {
                let (f, d, s) = clean_directory_contents(path);
                cat_freed = cat_freed.saturating_add(f);
                cat_del += d;
                cat_skip += s;
            }
            freed_bytes = freed_bytes.saturating_add(cat_freed);
            deleted_files += cat_del;
            skipped_files += cat_skip;
            if def.requires_admin && !is_admin && cat_del == 0 && cat_skip > 0 {
                details.push(format!(
                    "{}: butuh hak Administrator untuk menghapus {} file sistem",
                    def.name, cat_skip
                ));
            } else {
                details.push(format!(
                    "{}: {} file dihapus, {} file sedang dipakai/dilewati",
                    def.name, cat_del, cat_skip
                ));
            }
        }
    }

    CleanResult {
        freed_bytes,
        deleted_files,
        skipped_files,
        details,
    }
}

pub fn analyze_storage_path(root_str: &str) -> Result<StorageAnalysis, String> {
    let start = Instant::now();
    let root = PathBuf::from(root_str);
    if !root.exists() {
        return Err(format!("Path tidak ditemukan: {}", root_str));
    }

    let mut direct_children_sizes: HashMap<PathBuf, (u64, usize, bool)> = HashMap::new();
    let mut largest_files: Vec<(u64, PathBuf)> = Vec::new();
    let mut total_bytes: u64 = 0;
    let mut total_files: usize = 0;
    let mut total_dirs: usize = 0;

    for entry in JWalkDir::new(&root)
        .skip_hidden(false)
        .follow_links(false)
        .process_read_dir(|_depth, _path, _state, children| {
            children.iter_mut().for_each(|res| {
                if let Ok(de) = res {
                    if de.file_type().is_dir() && is_reparse_point(&de.path()) {
                        de.read_children_path = None;
                    }
                }
            });
        })
        .into_iter()
        .flatten()
    {
        if entry.depth() == 0 {
            continue;
        }
        let path = entry.path();
        if entry.file_type().is_dir() {
            total_dirs += 1;
            if entry.depth() == 1 {
                direct_children_sizes.entry(path).or_insert((0, 0, true));
            }
            continue;
        }
        if entry.file_type().is_file() {
            let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
            total_bytes = total_bytes.saturating_add(size);
            total_files += 1;

            if largest_files.len() < 50 {
                largest_files.push((size, path.clone()));
                if largest_files.len() == 50 {
                    largest_files.sort_by(|a, b| b.0.cmp(&a.0));
                }
            } else if size > largest_files.last().map(|x| x.0).unwrap_or(0) {
                largest_files.pop();
                largest_files.push((size, path.clone()));
                largest_files.sort_by(|a, b| b.0.cmp(&a.0));
            }

            if let Ok(rel) = path.strip_prefix(&root) {
                if let Some(first_comp) = rel.components().next() {
                    let child_path = root.join(first_comp.as_os_str());
                    let is_dir = rel.components().count() > 1;
                    let slot = direct_children_sizes
                        .entry(child_path)
                        .or_insert((0, 0, is_dir));
                    slot.0 = slot.0.saturating_add(size);
                    slot.1 += 1;
                    if is_dir {
                        slot.2 = true;
                    }
                }
            }
        }
    }

    largest_files.sort_by(|a, b| b.0.cmp(&a.0));

    let mut top_children: Vec<StorageEntry> = direct_children_sizes
        .into_iter()
        .map(|(p, (sz, cnt, is_dir))| {
            let pct = if total_bytes > 0 {
                (sz as f64 / total_bytes as f64 * 100.0) as f32
            } else {
                0.0
            };
            StorageEntry {
                name: p
                    .file_name()
                    .map(|n| n.to_string_lossy().to_string())
                    .unwrap_or_else(|| p.to_string_lossy().to_string()),
                path: p.to_string_lossy().to_string(),
                size_bytes: sz,
                file_count: cnt,
                is_dir,
                percent: pct,
            }
        })
        .collect();

    top_children.sort_by(|a, b| b.size_bytes.cmp(&a.size_bytes));
    top_children.truncate(40);

    let largest_file_entries: Vec<StorageEntry> = largest_files
        .into_iter()
        .map(|(sz, p)| {
            let pct = if total_bytes > 0 {
                (sz as f64 / total_bytes as f64 * 100.0) as f32
            } else {
                0.0
            };
            StorageEntry {
                name: p
                    .file_name()
                    .map(|n| n.to_string_lossy().to_string())
                    .unwrap_or_else(|| p.to_string_lossy().to_string()),
                path: p.to_string_lossy().to_string(),
                size_bytes: sz,
                file_count: 1,
                is_dir: false,
                percent: pct,
            }
        })
        .collect();

    Ok(StorageAnalysis {
        root_path: root.to_string_lossy().to_string(),
        total_bytes,
        total_files,
        total_dirs,
        elapsed_ms: start.elapsed().as_millis(),
        top_children,
        largest_files: largest_file_entries,
    })
}

/// Detects Windows cloud-only placeholder files (OneDrive Files On-Demand, iCloud Drive, Dropbox Smart Sync)
/// so reading/hashing never triggers automatic cloud downloads over the internet.
#[cfg(windows)]
const FILE_ATTRIBUTE_OFFLINE: u32 = 0x0000_1000;
#[cfg(windows)]
const FILE_ATTRIBUTE_RECALL_ON_OPEN: u32 = 0x0004_0000;
#[cfg(windows)]
const FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS: u32 = 0x0040_0000;

fn is_cloud_only_attributes(attrs: u32) -> bool {
    const CLOUD_MASK: u32 = 0x0000_1000 | 0x0004_0000 | 0x0040_0000;
    (attrs & CLOUD_MASK) != 0
}

fn is_cloud_only_metadata(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        let _ = (FILE_ATTRIBUTE_OFFLINE, FILE_ATTRIBUTE_RECALL_ON_OPEN, FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS);
        is_cloud_only_attributes(meta.file_attributes())
    }
    #[cfg(not(windows))]
    {
        let _ = meta;
        false
    }
}

fn is_cloud_only_path(path: &Path) -> bool {
    fs::symlink_metadata(path)
        .map(|m| is_cloud_only_metadata(&m))
        .unwrap_or(false)
}

fn partial_blake3_hash(path: &Path) -> Option<[u8; 32]> {
    // Defense-in-depth: never open cloud-only placeholders or symlinks (prevents OneDrive auto-download)
    if is_cloud_only_path(path) || is_reparse_point(path) {
        return None;
    }
    let mut file = File::open(path).ok()?;
    let mut buf = [0u8; 8192];
    let n = file.read(&mut buf).ok()?;
    Some(*blake3::hash(&buf[..n]).as_bytes())
}

fn full_blake3_hash(path: &Path) -> Option<String> {
    if is_cloud_only_path(path) || is_reparse_point(path) {
        return None;
    }
    let mut file = File::open(path).ok()?;
    let mut hasher = blake3::Hasher::new();
    let mut buf = vec![0u8; 65536];
    loop {
        let n = file.read(&mut buf).ok()?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Some(hasher.finalize().to_hex().to_string())
}

/// Detects common duplicate copy filename suffixes like `file (1).mp3`, `doc - Copy.pdf`, `img_copy.png`
/// so the original clean file is ranked FIRST ("Utama") instead of being marked for deletion.
fn looks_like_copy_filename(path_str: &str) -> bool {
    let stem = Path::new(path_str)
        .file_stem()
        .map(|s| s.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    if stem.ends_with(" - copy")
        || stem.ends_with("_copy")
        || stem.ends_with(" copy")
        || stem.ends_with("-copy")
        || stem.ends_with(" - salinan")
        || stem.starts_with("copy of ")
    {
        return true;
    }
    // Check trailing ` (1)`, ` (2)`, `(1)`, etc.
    if let Some(rest) = stem.strip_suffix(')') {
        if let Some(open) = rest.rfind('(') {
            let inside = &rest[open + 1..];
            if !inside.is_empty() && inside.chars().all(|c| c.is_ascii_digit()) {
                return true;
            }
        }
    }
    false
}

fn sort_duplicate_group_files(files: &mut [String]) {
    files.sort_by(|a, b| {
        let a_copy = looks_like_copy_filename(a);
        let b_copy = looks_like_copy_filename(b);
        let a_name_len = Path::new(a)
            .file_name()
            .map(|n| n.len())
            .unwrap_or(a.len());
        let b_name_len = Path::new(b)
            .file_name()
            .map(|n| n.len())
            .unwrap_or(b.len());
        let a_depth = a.matches(['\\', '/']).count();
        let b_depth = b.matches(['\\', '/']).count();
        let a_mtime = fs::metadata(a).and_then(|m| m.modified()).ok();
        let b_mtime = fs::metadata(b).and_then(|m| m.modified()).ok();

        a_copy
            .cmp(&b_copy)
            .then_with(|| a_name_len.cmp(&b_name_len))
            .then_with(|| a_depth.cmp(&b_depth))
            .then_with(|| a_mtime.cmp(&b_mtime))
            .then_with(|| a.cmp(b))
    });
}

pub fn find_duplicate_files(root_str: &str, min_size_bytes: u64) -> Result<DuplicateScanResult, String> {
    let start = Instant::now();
    let root = PathBuf::from(root_str);
    if !root.exists() {
        return Err(format!("Folder tidak ditemukan: {}", root_str));
    }

    // Skip OS, installed-program, and internal toolchain directories when scanning a drive root or profile
    // so users never accidentally scan & delete shared DLLs/OS files.
    let root_norm = root
        .to_string_lossy()
        .replace('/', "\\")
        .trim_end_matches('\\')
        .to_lowercase();
    let skip_appdata = !root_norm.contains("\\appdata");
    let skip_os_dirs = !root_norm.contains("\\windows")
        && !root_norm.contains("\\program files")
        && !root_norm.contains("\\programdata");

    let mut by_size: HashMap<u64, Vec<PathBuf>> = HashMap::new();
    let mut scanned_files: usize = 0;

    for entry in JWalkDir::new(&root)
        .skip_hidden(false)
        .follow_links(false)
        .process_read_dir(move |_depth, _path, _state, children| {
            children.iter_mut().for_each(|dir_entry_res| {
                if let Ok(dir_entry) = dir_entry_res {
                    let ft = dir_entry.file_type();
                    if ft.is_dir() {
                        let name = dir_entry.file_name().to_string_lossy().to_lowercase();
                        let should_skip_dir = matches!(
                            name.as_str(),
                            ".git"
                                | "$recycle.bin"
                                | "system volume information"
                                | "winsxs"
                                | "node_modules"
                                | ".cargo"
                                | ".gradle"
                                | ".rustup"
                                | "recovery"
                                | "$windows.~bt"
                                | "$windows.~ws"
                                | "msocache"
                        ) || (skip_appdata && name == "appdata")
                            || (skip_os_dirs
                                && matches!(
                                    name.as_str(),
                                    "windows"
                                        | "program files"
                                        | "program files (x86)"
                                        | "programdata"
                                ));

                        if should_skip_dir || is_reparse_point(&dir_entry.path()) {
                            dir_entry.read_children_path = None;
                        }
                    }
                }
            });
        })
        .into_iter()
        .flatten()
    {
        if entry.file_type().is_file() {
            if let Ok(meta) = entry.metadata() {
                // Skip OneDrive / iCloud cloud-only placeholders & symlinks before counting or hashing
                if is_cloud_only_metadata(&meta) || is_reparse_point(&entry.path()) {
                    continue;
                }
                scanned_files += 1;
                let sz = meta.len();
                if sz >= min_size_bytes.max(1024) {
                    by_size.entry(sz).or_default().push(entry.path());
                }
            }
        }
    }

    let size_candidates: Vec<(u64, Vec<PathBuf>)> = by_size
        .into_iter()
        .filter(|(_, paths)| paths.len() > 1)
        .collect();

    let partial_groups: Vec<(u64, Vec<PathBuf>)> = size_candidates
        .into_par_iter()
        .flat_map(|(size, paths)| {
            let mut map: HashMap<[u8; 32], Vec<PathBuf>> = HashMap::new();
            for p in paths {
                if let Some(h) = partial_blake3_hash(&p) {
                    map.entry(h).or_default().push(p);
                }
            }
            map.into_values()
                .filter(|v| v.len() > 1)
                .map(|v| (size, v))
                .collect::<Vec<_>>()
        })
        .collect();

    let mut groups: Vec<DuplicateGroup> = partial_groups
        .into_par_iter()
        .flat_map(|(size, paths)| {
            let mut map: HashMap<String, Vec<String>> = HashMap::new();
            for p in paths {
                if let Some(h) = full_blake3_hash(&p) {
                    map.entry(h)
                        .or_default()
                        .push(p.to_string_lossy().to_string());
                }
            }
            map.into_iter()
                .filter(|(_, v)| v.len() > 1)
                .map(|(hash, mut files)| {
                    sort_duplicate_group_files(&mut files);
                    let wasted = size.saturating_mul((files.len() as u64).saturating_sub(1));
                    DuplicateGroup {
                        hash,
                        file_size: size,
                        wasted_bytes: wasted,
                        files,
                    }
                })
                .collect::<Vec<_>>()
        })
        .collect();

    groups.sort_by(|a, b| b.wasted_bytes.cmp(&a.wasted_bytes));
    let total_wasted_bytes: u64 = groups.iter().map(|g| g.wasted_bytes).sum();
    groups.truncate(100);

    Ok(DuplicateScanResult {
        root_path: root.to_string_lossy().to_string(),
        scanned_files,
        total_wasted_bytes,
        elapsed_ms: start.elapsed().as_millis(),
        groups,
    })
}

/// Scans a workspace root for heavy developer build/dependency folders (node_modules, target, .venv, .next, dist).
pub fn scan_dev_project_junk(root_str: &str) -> Result<DevJunkScanResult, String> {
    let start = Instant::now();
    let root = PathBuf::from(root_str);
    if !root.exists() {
        return Err(format!("Folder tidak ditemukan: {}", root_str));
    }

    let targets = ["node_modules", "target", ".venv", "venv", ".next", "__pycache__"];
    let mut found_dirs: Vec<(PathBuf, String)> = Vec::new();

    let mut iter = WalkDir::new(&root)
        .follow_links(false)
        .max_depth(6)
        .into_iter();
    while let Some(entry_res) = iter.next() {
        let entry = match entry_res {
            Ok(e) => e,
            Err(_) => continue,
        };
        if !entry.file_type().is_dir() || entry.depth() == 0 {
            continue;
        }
        if is_reparse_point(entry.path()) {
            iter.skip_current_dir();
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        let lower = name.to_lowercase();
        if lower.starts_with(".git")
            || matches!(
                lower.as_str(),
                "appdata"
                    | "windows"
                    | "program files"
                    | "program files (x86)"
                    | "programdata"
                    | "$recycle.bin"
                    | "system volume information"
            )
        {
            iter.skip_current_dir();
            continue;
        }
        if targets.contains(&name.as_str()) {
            // Verify project marker files so we never flag unrelated user folders
            let is_verified = match name.as_str() {
                "target" => entry
                    .path()
                    .parent()
                    .map(|p| p.join("Cargo.toml").is_file())
                    .unwrap_or(false),
                "node_modules" => entry
                    .path()
                    .parent()
                    .map(|p| p.join("package.json").is_file())
                    .unwrap_or(false),
                "venv" | ".venv" => entry.path().join("pyvenv.cfg").is_file(),
                _ => true,
            };
            if !is_verified {
                continue;
            }
            found_dirs.push((entry.path().to_path_buf(), name));
            iter.skip_current_dir();
        }
    }

    let now = SystemTime::now();
    let mut items: Vec<DevJunkItem> = found_dirs
        .into_par_iter()
        .map(|(path, kind)| {
            let (sz, _) = dir_stats(std::slice::from_ref(&path));
            let project_name = path
                .parent()
                .and_then(|p| p.file_name())
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_else(|| "Project".into());
            let modified_days_ago = fs::metadata(&path)
                .and_then(|m| m.modified())
                .ok()
                .and_then(|t| now.duration_since(t).ok())
                .map(|d| d.as_secs() / 86400)
                .unwrap_or(0);

            DevJunkItem {
                path: path.to_string_lossy().to_string(),
                project_name,
                kind,
                size_bytes: sz,
                modified_days_ago,
            }
        })
        .filter(|it| it.size_bytes >= 1024 * 1024) // >= 1 MB
        .collect();

    items.sort_by(|a, b| b.size_bytes.cmp(&a.size_bytes));
    let total_bytes: u64 = items.iter().map(|i| i.size_bytes).sum();

    Ok(DevJunkScanResult {
        root_path: root.to_string_lossy().to_string(),
        total_bytes,
        elapsed_ms: start.elapsed().as_millis(),
        items,
    })
}

pub fn list_installed_apps() -> Vec<InstalledApp> {
    let mut apps: Vec<InstalledApp> = Vec::new();
    let mut seen_idx: HashMap<String, usize> = HashMap::new();

    #[cfg(windows)]
    {
        let sources: Vec<(winreg::HKEY, &str)> = vec![
            (
                HKEY_LOCAL_MACHINE,
                "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall",
            ),
            (
                HKEY_LOCAL_MACHINE,
                "SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall",
            ),
            (
                HKEY_CURRENT_USER,
                "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall",
            ),
        ];

        for (hive, path) in sources {
            if let Ok(root) = RegKey::predef(hive).open_subkey(path) {
                for sub_name in root.enum_keys().flatten() {
                    if let Ok(sub) = root.open_subkey(&sub_name) {
                        let name: String = match sub.get_value("DisplayName") {
                            Ok(n) => n,
                            Err(_) => continue,
                        };
                        let name = name.trim().to_string();
                        if name.is_empty() {
                            continue;
                        }
                        let sys_comp: u32 = sub.get_value("SystemComponent").unwrap_or(0);
                        if sys_comp == 1 {
                            continue;
                        }
                        let publisher: String = sub.get_value("Publisher").unwrap_or_default();
                        let version: String = sub.get_value("DisplayVersion").unwrap_or_default();
                        let install_date: String = sub.get_value("InstallDate").unwrap_or_default();
                        let size_kb: u32 = sub.get_value("EstimatedSize").unwrap_or(0);
                        let uninstall_string: String =
                            sub.get_value("UninstallString").unwrap_or_default();
                        let install_location: String =
                            sub.get_value("InstallLocation").unwrap_or_default();

                        let dedup_key = name.to_lowercase();
                        if let Some(&idx) = seen_idx.get(&dedup_key) {
                            // Prefer entry that has a valid UninstallString or non-zero size
                            if apps[idx].uninstall_string.trim().is_empty()
                                && !uninstall_string.trim().is_empty()
                            {
                                apps[idx].uninstall_string = uninstall_string;
                            }
                            if apps[idx].install_location.trim().is_empty()
                                && !install_location.trim().is_empty()
                            {
                                apps[idx].install_location = install_location;
                            }
                            if apps[idx].size_kb == 0 && size_kb > 0 {
                                apps[idx].size_kb = size_kb as u64;
                            }
                            continue;
                        }

                        seen_idx.insert(dedup_key, apps.len());
                        apps.push(InstalledApp {
                            name,
                            publisher,
                            version,
                            install_date,
                            size_kb: size_kb as u64,
                            uninstall_string,
                            install_location,
                        });
                    }
                }
            }
        }
    }

    apps.sort_by(|a, b| b.size_kb.cmp(&a.size_kb).then_with(|| a.name.cmp(&b.name)));
    apps
}

fn expand_windows_env_vars(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let chars: Vec<char> = input.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        if chars[i] == '%' {
            if let Some(rel_end) = chars[i + 1..].iter().position(|&c| c == '%') {
                let end = i + 1 + rel_end;
                let var_name: String = chars[i + 1..end].iter().collect();
                if !var_name.is_empty() {
                    if let Ok(val) = std::env::var(&var_name) {
                        out.push_str(&val);
                        i = end + 1;
                        continue;
                    }
                }
            }
        }
        out.push(chars[i]);
        i += 1;
    }
    out
}

fn split_windows_command_line(input: &str) -> Option<(String, Option<String>)> {
    let expanded = expand_windows_env_vars(input.trim());
    let s = expanded.trim();
    if s.is_empty() || s.contains(['&', '|', ';', '\n', '\r', '<', '>']) {
        return None;
    }

    // Quoted executable path: "C:\Program Files\App\unins000.exe" /SILENT
    if let Some(rest) = s.strip_prefix('"') {
        let close = rest.find('"')?;
        let exe = rest[..close].trim().to_string();
        let params = rest[close + 1..].trim();
        return Some((
            exe,
            if params.is_empty() {
                None
            } else {
                Some(params.to_string())
            },
        ));
    }

    // Unquoted path with spaces: match longest existing `.exe` prefix (e.g. C:\Program Files\App\unins000.exe /S)
    let lower = s.to_ascii_lowercase();
    let mut search_from = 0usize;
    while let Some(rel) = lower[search_from..].find(".exe") {
        let end = search_from + rel + 4;
        let next_is_boundary = s.as_bytes().get(end).map_or(true, |b| b.is_ascii_whitespace());
        if next_is_boundary {
            let candidate = s[..end].trim();
            let lc = candidate.to_ascii_lowercase();
            let is_msiexec = lc == "msiexec" || lc == "msiexec.exe" || lc.ends_with("\\msiexec.exe");
            if is_msiexec || Path::new(candidate).is_file() {
                let params = s[end..].trim();
                return Some((
                    candidate.to_string(),
                    if params.is_empty() {
                        None
                    } else {
                        Some(params.to_string())
                    },
                ));
            }
        }
        search_from = end;
    }

    // Fallback: split at first whitespace (e.g., `msiexec /X{GUID}`)
    if let Some((exe, params)) = s.split_once(char::is_whitespace) {
        let p = params.trim();
        Some((
            exe.trim().to_string(),
            if p.is_empty() {
                None
            } else {
                Some(p.to_string())
            },
        ))
    } else {
        Some((s.to_string(), None))
    }
}

pub fn launch_uninstaller(uninstall_string: &str) -> Result<String, String> {
    let trimmed = uninstall_string.trim();
    if trimmed.is_empty() {
        return Err("Aplikasi ini tidak menyediakan perintah uninstall standar.".into());
    }

    let (exe, params) = split_windows_command_line(trimmed).ok_or_else(|| {
        "Perintah uninstall ditolak demi keamanan karena mengandung karakter shell tidak valid."
            .to_string()
    })?;

    let lower_exe = exe.to_ascii_lowercase();
    let is_msiexec = lower_exe == "msiexec"
        || lower_exe == "msiexec.exe"
        || lower_exe.ends_with("\\msiexec.exe");

    if !is_msiexec {
        let p = Path::new(&exe);
        if !p.exists() || !p.is_file() || is_reparse_point(p) {
            return Err(format!(
                "File uninstaller tidak ditemukan atau tidak valid: {}",
                exe
            ));
        }
    }

    // Launch via native ShellExecuteW on COM STA thread (zero cmd.exe, automatically handles UAC manifests!)
    shell_execute_open_with_args(&exe, params.as_deref())
        .map_err(|e| format!("Gagal menjalankan uninstaller '{}': {}", exe, e))?;
    Ok("Uninstaller bawaan aplikasi telah dijalankan secara aman.".into())
}

/// Moves a single path to Windows Recycle Bin on a dedicated fresh OS thread
/// so `trash`'s STA `CoInitializeEx(COINIT_APARTMENTTHREADED)` never collides with Tokio/sysinfo MTA worker threads.
pub fn delete_to_recycle_bin_safe(path: &Path) -> Result<(), String> {
    if is_protected_system_path(path) || is_reparse_point(path) {
        return Err(format!(
            "Ditolak demi keamanan (path sistem/symlink): {}",
            path.to_string_lossy()
        ));
    }
    let owned = path.to_path_buf();
    std::thread::spawn(move || {
        trash::delete(&owned).map_err(|e| format!("Gagal memindahkan ke Recycle Bin: {e}"))
    })
    .join()
    .map_err(|_| "Operasi Recycle Bin terhenti secara tak terduga.".to_string())?
}

pub fn move_paths_to_trash(paths: Vec<String>) -> Result<CleanResult, String> {
    let mut skipped: usize = 0;
    let mut details: Vec<String> = Vec::new();
    let mut valid_items: Vec<(String, PathBuf, u64)> = Vec::new();
    let mut seen_paths: HashSet<String> = HashSet::new();

    for p_str in paths {
        let norm_key = p_str.trim().replace('/', "\\").to_lowercase();
        if norm_key.is_empty() || !seen_paths.insert(norm_key) {
            continue;
        }
        let p = Path::new(&p_str);
        if is_protected_system_path(p) || is_reparse_point(p) {
            skipped += 1;
            details.push(format!("Ditolak demi keamanan (path sistem/symlink): {}", p_str));
            continue;
        }
        if !p.exists() {
            skipped += 1;
            continue;
        }
        let sz = if p.is_dir() {
            dir_stats(&[p.to_path_buf()]).0
        } else {
            fs::metadata(p).map(|m| m.len()).unwrap_or(0)
        };
        let pb = p.to_path_buf();
        valid_items.push((p_str, pb, sz));
    }

    if valid_items.is_empty() {
        return Ok(CleanResult {
            freed_bytes: 0,
            deleted_files: 0,
            skipped_files: skipped,
            details,
        });
    }

    // IMPORTANT: Run `trash` on a dedicated fresh OS thread (uninitialized COM apartment)
    // so `CoInitializeEx(COINIT_APARTMENTTHREADED)` inside `trash` NEVER panics with RPC_E_CHANGED_MODE
    // when invoked from a Tokio spawn_blocking worker previously initialized as MTA by sysinfo/WMI.
    let (freed, deleted, thread_skipped, thread_details) = std::thread::spawn(move || {
        let mut freed: u64 = 0;
        let mut deleted: usize = 0;
        let mut local_skipped: usize = 0;
        let mut local_details: Vec<String> = Vec::new();

        // Try fast single-operation batch trash first
        let all_paths: Vec<&Path> = valid_items.iter().map(|(_, p, _)| p.as_path()).collect();
        if trash::delete_all(&all_paths).is_ok() {
            for (p_str, _, sz) in valid_items {
                freed = freed.saturating_add(sz);
                deleted += 1;
                local_details.push(format!("Dipindah ke Recycle Bin: {}", p_str));
            }
        } else {
            // Fallback per-file so locked items don't block the remaining valid files
            for (p_str, p, sz) in valid_items {
                // If delete_all already moved this path before failing on another locked item, credit it cleanly
                if !p.exists() {
                    freed = freed.saturating_add(sz);
                    deleted += 1;
                    local_details.push(format!("Dipindah ke Recycle Bin: {}", p_str));
                    continue;
                }
                match trash::delete(&p) {
                    Ok(_) => {
                        freed = freed.saturating_add(sz);
                        deleted += 1;
                        local_details.push(format!("Dipindah ke Recycle Bin: {}", p_str));
                    }
                    Err(e) => {
                        local_skipped += 1;
                        local_details.push(format!("Gagal menghapus {}: {}", p_str, e));
                    }
                }
            }
        }

        (freed, deleted, local_skipped, local_details)
    })
    .join()
    .map_err(|_| "Gagal menjalankan thread Recycle Bin secara aman.".to_string())?;

    skipped += thread_skipped;
    details.extend(thread_details);

    Ok(CleanResult {
        freed_bytes: freed,
        deleted_files: deleted,
        skipped_files: skipped,
        details,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn protected_paths_cannot_be_trashed() {
        assert!(is_protected_system_path(Path::new("C:\\")));
        assert!(is_protected_system_path(Path::new("C:\\Windows")));
        assert!(is_protected_system_path(Path::new("C:\\Windows\\explorer.exe")));
        assert!(is_protected_system_path(Path::new(r"\\?\C:\Windows")));
        assert!(is_protected_system_path(Path::new("C:\\Windows\\System32\\cmd.exe")));
        assert!(is_protected_system_path(Path::new("C:\\Program Files")));
        assert!(is_protected_system_path(Path::new("C:\\Program Files\\SomeApp\\app.dll")));
        assert!(!is_protected_system_path(Path::new("C:\\Projects\\demo\\node_modules")));
    }

    #[test]
    fn duplicate_sorting_keeps_clean_original_as_primary() {
        let mut files = vec![
            r"C:\Users\Demo\Downloads\speecher (1).mp3".to_string(),
            r"C:\Users\Demo\Downloads\speecher - Copy.mp3".to_string(),
            r"C:\Users\Demo\Downloads\speecher.mp3".to_string(),
        ];
        sort_duplicate_group_files(&mut files);
        assert_eq!(files[0], r"C:\Users\Demo\Downloads\speecher.mp3");
    }

    #[test]
    fn cleaner_removes_readonly_temp_files() {
        let tmp_dir = std::env::temp_dir().join(format!(
            "mydevice_ro_clean_test_{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&tmp_dir);
        fs::create_dir_all(&tmp_dir).expect("create test dir");
        let ro_file = tmp_dir.join("locked_ro.tmp");
        fs::write(&ro_file, b"readonly payload").expect("write ro file");
        let mut perms = fs::metadata(&ro_file).unwrap().permissions();
        perms.set_readonly(true);
        fs::set_permissions(&ro_file, perms).expect("set readonly");

        let (freed, deleted, skipped) = clean_directory_contents(&tmp_dir);
        assert_eq!(deleted, 1);
        assert_eq!(skipped, 0);
        assert_eq!(freed, 16);
        assert!(!ro_file.exists());
        let _ = fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn parses_quoted_and_env_uninstall_strings() {
        let (exe, args) = split_windows_command_line(r#""C:\Program Files\Demo\unins000.exe" /SILENT"#)
            .expect("quoted path should parse");
        assert_eq!(exe, r"C:\Program Files\Demo\unins000.exe");
        assert_eq!(args.as_deref(), Some("/SILENT"));

        let (msi, msi_args) = split_windows_command_line("MsiExec.exe /X{1234-5678}")
            .expect("msiexec should parse");
        assert_eq!(msi, "MsiExec.exe");
        assert_eq!(msi_args.as_deref(), Some("/X{1234-5678}"));

        assert!(split_windows_command_line("cmd.exe & calc.exe").is_none());
    }

    #[test]
    fn cloud_only_placeholder_attributes_are_detected() {
        assert!(is_cloud_only_attributes(0x0000_1000)); // FILE_ATTRIBUTE_OFFLINE
        assert!(is_cloud_only_attributes(0x0004_0000)); // FILE_ATTRIBUTE_RECALL_ON_OPEN
        assert!(is_cloud_only_attributes(0x0040_0000)); // FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS
        assert!(is_cloud_only_attributes(0x0040_0020)); // ARCHIVE | RECALL_ON_DATA_ACCESS
        assert!(!is_cloud_only_attributes(0x0000_0020)); // Normal FILE_ATTRIBUTE_ARCHIVE
        assert!(!is_cloud_only_attributes(0x0000_0080)); // Normal FILE_ATTRIBUTE_NORMAL
    }

    #[cfg(windows)]
    #[test]
    fn move_paths_to_trash_succeeds_from_com_mta_thread() {
        // Reproduce exact Tokio + sysinfo COM MTA state that previously crashed `trash` with RPC_E_CHANGED_MODE
        #[link(name = "ole32")]
        extern "system" {
            fn CoInitializeEx(pv_reserved: *mut core::ffi::c_void, dw_co_init: u32) -> i32;
        }
        const COINIT_MULTITHREADED: u32 = 0x0;
        unsafe {
            let _ = CoInitializeEx(std::ptr::null_mut(), COINIT_MULTITHREADED);
        }

        let tmp = std::env::temp_dir().join(format!(
            "mydevice_mta_trash_test_{}.tmp",
            std::process::id()
        ));
        fs::write(&tmp, b"duplicate test payload").expect("should create temp test file");
        assert!(tmp.exists());

        let res = move_paths_to_trash(vec![tmp.to_string_lossy().to_string()])
            .expect("move_paths_to_trash must not crash on COM MTA thread");
        assert_eq!(res.deleted_files, 1);
        assert!(!tmp.exists(), "temp file should have moved to Recycle Bin");
    }
}
