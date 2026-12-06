use crate::models::{
    CleanResult, CleanerCategory, DevJunkItem, DevJunkScanResult, DuplicateGroup,
    DuplicateScanResult, InstalledApp, StorageAnalysis, StorageEntry,
};
use crate::monitor::run_hidden_powershell;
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
use winreg::enums::*;
#[cfg(windows)]
use winreg::RegKey;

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

    // Browser Cache (ONLY cache folders - NEVER cookies, sessions, or passwords)
    let mut browser_caches = Vec::new();
    if !local_app_data.is_empty() {
        let candidates = [
            "Google\\Chrome\\User Data\\Default\\Cache\\Cache_Data",
            "Google\\Chrome\\User Data\\Default\\Code Cache",
            "Google\\Chrome\\User Data\\Default\\GPUCache",
            "Microsoft\\Edge\\User Data\\Default\\Cache\\Cache_Data",
            "Microsoft\\Edge\\User Data\\Default\\Code Cache",
            "Microsoft\\Edge\\User Data\\Default\\GPUCache",
            "BraveSoftware\\Brave-Browser\\User Data\\Default\\Cache\\Cache_Data",
            "BraveSoftware\\Brave-Browser\\User Data\\Default\\Code Cache",
            "BraveSoftware\\Brave-Browser\\User Data\\Default\\GPUCache",
        ];
        for rel in candidates {
            let p = Path::new(&local_app_data).join(rel);
            if p.exists() {
                browser_caches.push(p);
            }
        }
        let ff_profiles = Path::new(&local_app_data).join("Mozilla\\Firefox\\Profiles");
        if let Ok(entries) = fs::read_dir(ff_profiles) {
            for entry in entries.flatten() {
                let cache_path = entry.path().join("cache2\\entries");
                if cache_path.exists() {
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
    let win_temp = PathBuf::from("C:\\Windows\\Temp");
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

    // Windows Update Download Cache (Admin)
    let wu_cache = PathBuf::from("C:\\Windows\\SoftwareDistribution\\Download");
    if wu_cache.exists() {
        targets.push(CleanerTargetDef {
            id: "windows_update_cache",
            name: "Windows Update Download Cache",
            description: "Sisa paket installer Windows Update yang sudah terpasang.",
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
        if !root.exists() {
            continue;
        }
        for entry in JWalkDir::new(root).skip_hidden(false).into_iter().flatten() {
            if entry.file_type().is_file() {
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
    let script = r#"
$shell = New-Object -ComObject Shell.Application
$rb = $shell.NameSpace(0xA)
$size = [int64]0
$count = 0
foreach ($item in $rb.Items()) {
    $count++
    if ($item.Size -gt 0) { $size += [int64]$item.Size }
}
Write-Output "$size|$count"
"#;
    if let Ok(out) = run_hidden_powershell(script) {
        if let Some(line) = out.lines().last() {
            let parts: Vec<&str> = line.trim().split('|').collect();
            if parts.len() == 2 {
                let sz = parts[0].parse::<u64>().unwrap_or(0);
                let cnt = parts[1].parse::<usize>().unwrap_or(0);
                return (sz, cnt);
            }
        }
    }
    (0, 0)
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
    let raw = path.to_string_lossy().trim().replace('/', "\\");
    let normalized = raw.trim_end_matches('\\').to_lowercase();
    if normalized.is_empty() || normalized.len() <= 2 {
        return true; // e.g. "c:" or drive root
    }
    let blocked_exact = [
        "c:\\windows",
        "c:\\windows\\system32",
        "c:\\windows\\syswow64",
        "c:\\program files",
        "c:\\program files (x86)",
        "c:\\programdata",
        "c:\\users",
    ];
    if blocked_exact.contains(&normalized.as_str()) {
        return true;
    }
    if normalized.starts_with("c:\\windows\\system32\\")
        || normalized.starts_with("c:\\windows\\syswow64\\")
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

fn clean_directory_contents(root: &Path) -> (u64, usize, usize) {
    let mut freed: u64 = 0;
    let mut deleted: usize = 0;
    let mut skipped: usize = 0;

    if !root.exists() || is_reparse_point(root) {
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
            match fs::remove_file(p) {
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
            let res = run_hidden_powershell("Clear-RecycleBin -Force -ErrorAction SilentlyContinue");
            match res {
                Ok(_) => {
                    freed_bytes = freed_bytes.saturating_add(before_size);
                    deleted_files += before_count;
                    details.push(format!("{}: dikosongkan ({} item)", def.name, before_count));
                }
                Err(e) => {
                    details.push(format!("{}: gagal ({})", def.name, e));
                }
            }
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
            details.push(format!(
                "{}: {} file dihapus, {} file sedang dipakai/dilewati",
                def.name, cat_del, cat_skip
            ));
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

pub fn find_duplicate_files(root_str: &str, min_size_bytes: u64) -> Result<DuplicateScanResult, String> {
    let start = Instant::now();
    let root = PathBuf::from(root_str);
    if !root.exists() {
        return Err(format!("Folder tidak ditemukan: {}", root_str));
    }

    // If user scans their entire %USERPROFILE% or drive root, skip internal AppData/system folders
    // (if user explicitly selects a subfolder inside AppData, allow scanning it).
    let root_norm = root.to_string_lossy().trim_end_matches('\\').to_lowercase();
    let skip_appdata = !root_norm.contains("\\appdata");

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
                        ) || (skip_appdata && name == "appdata");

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
                    files.sort();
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

    let mut iter = WalkDir::new(&root).max_depth(6).into_iter();
    while let Some(entry_res) = iter.next() {
        let entry = match entry_res {
            Ok(e) => e,
            Err(_) => continue,
        };
        if !entry.file_type().is_dir() || entry.depth() == 0 {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with(".git") || name == "AppData" || name == "Windows" {
            iter.skip_current_dir();
            continue;
        }
        if targets.contains(&name.as_str()) {
            // For Rust 'target', verify sibling Cargo.toml exists so we don't flag random folders named target
            if name == "target" {
                let has_cargo = entry
                    .path()
                    .parent()
                    .map(|p| p.join("Cargo.toml").exists())
                    .unwrap_or(false);
                if !has_cargo {
                    continue;
                }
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
    let mut seen: HashSet<String> = HashSet::new();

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
                        let dedup_key = name.to_lowercase();
                        if !seen.insert(dedup_key) {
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

fn split_windows_command_line(input: &str) -> Option<(String, Vec<String>)> {
    let s = input.trim();
    if s.is_empty() || s.contains(['&', '|', ';', '\n', '\r', '<', '>']) {
        return None;
    }
    let mut parts: Vec<String> = Vec::new();
    let mut current = String::new();
    let mut in_quotes = false;
    for ch in s.chars() {
        match ch {
            '"' => in_quotes = !in_quotes,
            ' ' | '\t' if !in_quotes => {
                if !current.is_empty() {
                    parts.push(std::mem::take(&mut current));
                }
            }
            _ => current.push(ch),
        }
    }
    if !current.is_empty() {
        parts.push(current);
    }
    if parts.is_empty() {
        return None;
    }
    let exe = parts.remove(0);
    Some((exe, parts))
}

pub fn launch_uninstaller(uninstall_string: &str) -> Result<String, String> {
    let trimmed = uninstall_string.trim();
    if trimmed.is_empty() {
        return Err("Aplikasi ini tidak menyediakan perintah uninstall standar.".into());
    }

    let (exe, args) = split_windows_command_line(trimmed).ok_or_else(|| {
        "Perintah uninstall ditolak demi keamanan karena mengandung karakter shell tidak valid."
            .to_string()
    })?;

    let lower_exe = exe.to_lowercase();
    let is_msiexec = lower_exe == "msiexec"
        || lower_exe == "msiexec.exe"
        || lower_exe.ends_with("\\msiexec.exe");

    if !is_msiexec {
        let p = Path::new(&exe);
        if !p.exists() || !p.is_file() {
            return Err(format!(
                "File uninstaller tidak ditemukan atau tidak valid: {}",
                exe
            ));
        }
    }

    // Spawn executable directly without cmd.exe shell interpretation (prevents command injection)
    let mut cmd = Command::new(&exe);
    cmd.args(&args);
    cmd.spawn()
        .map_err(|e| format!("Gagal menjalankan uninstaller '{}': {e}", exe))?;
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

    for p_str in paths {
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
        assert!(is_protected_system_path(Path::new("C:\\Windows\\System32\\cmd.exe")));
        assert!(is_protected_system_path(Path::new("C:\\Program Files")));
        assert!(!is_protected_system_path(Path::new("C:\\Projects\\demo\\node_modules")));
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
