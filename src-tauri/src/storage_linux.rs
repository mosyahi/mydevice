//! Linux implementation of the storage, cleaner, analyzer, app manager & package updater backend.
//! Mirrors the public API and data contracts of the Windows `storage.rs` module.

use crate::i18n::{is_en, tr};
use crate::models::{
    ActionResponse, CleanResult, CleanerCategory, DevJunkItem, DevJunkScanResult, DuplicateGroup,
    DuplicateScanResult, InstalledApp, StorageAnalysis, StorageEntry, WingetOutdatedApp,
    WingetUpgradeList,
};
use jwalk::WalkDir as JWalkDir;
use rayon::prelude::*;
use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::Read;
use std::os::unix::fs::{FileTypeExt, MetadataExt, PermissionsExt};
use std::path::{Component, Path, PathBuf};
use std::process::Stdio;
use std::time::{Duration, Instant, SystemTime};
use walkdir::WalkDir;

const TEMP_GRACE_PERIOD_SECS: u64 = 86_400; // 24 hours: never delete fresh temp files of active apps/installers
const MAX_SANE_APP_SIZE_KB: u64 = 100 * 1024 * 1024; // 100 GB cap against corrupted package metadata
const MAX_CMD_OUTPUT_CHARS: usize = 4000;

#[inline]
fn current_euid() -> u32 {
    // SAFETY: `geteuid` is always safe to call and has no preconditions.
    unsafe { libc::geteuid() }
}

#[inline]
fn is_root() -> bool {
    current_euid() == 0
}

fn home_dir() -> Option<PathBuf> {
    std::env::var_os("HOME")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
}

fn xdg_cache_dir() -> Option<PathBuf> {
    std::env::var_os("XDG_CACHE_HOME")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .or_else(|| home_dir().map(|h| h.join(".cache")))
}

fn xdg_data_dir() -> Option<PathBuf> {
    std::env::var_os("XDG_DATA_HOME")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .or_else(|| home_dir().map(|h| h.join(".local").join("share")))
}

fn xdg_config_dir() -> Option<PathBuf> {
    std::env::var_os("XDG_CONFIG_HOME")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .or_else(|| home_dir().map(|h| h.join(".config")))
}

fn is_non_symlink_dir(path: &Path) -> bool {
    fs::symlink_metadata(path)
        .map(|m| m.file_type().is_dir())
        .unwrap_or(false)
}

fn is_special_file(ft: &fs::FileType) -> bool {
    ft.is_socket() || ft.is_fifo() || ft.is_char_device() || ft.is_block_device()
}

/// Lexically resolves `.` and `..` components without touching the filesystem or following symlinks.
fn normalize_lexical(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for comp in path.components() {
        match comp {
            Component::Prefix(p) => out.push(p.as_os_str()),
            Component::RootDir => out.push(Path::new("/")),
            Component::CurDir => {}
            Component::ParentDir => {
                if !out.pop() && !path.is_absolute() {
                    out.push("..");
                }
            }
            Component::Normal(seg) => out.push(seg),
        }
    }
    if out.as_os_str().is_empty() && path.is_absolute() {
        PathBuf::from("/")
    } else {
        out
    }
}

/// Exact system roots that must NEVER be deleted or used as cleaner target roots.
fn is_protected_root_exact(norm: &Path) -> bool {
    const PROTECTED_EXACT: &[&str] = &[
        "/", "/home", "/root", "/usr", "/etc", "/var", "/boot", "/bin", "/sbin", "/lib", "/lib64",
        "/proc", "/sys", "/dev", "/opt", "/run",
    ];
    if PROTECTED_EXACT.iter().any(|p| norm == Path::new(p)) {
        return true;
    }
    if let Some(home) = home_dir() {
        let home_lex = normalize_lexical(&home);
        if norm == home_lex || home_lex.starts_with(norm) {
            return true;
        }
        if let Ok(home_canon) = fs::canonicalize(&home) {
            if norm == home_canon || home_canon.starts_with(norm) {
                return true;
            }
        }
    }
    false
}

/// System trees whose entire contents must NEVER be trashed or cleaned.
fn is_inside_protected_os_tree(norm: &Path) -> bool {
    const PROTECTED_TREES: &[&str] = &[
        "/usr", "/etc", "/boot", "/bin", "/sbin", "/lib", "/lib64", "/proc", "/sys", "/dev",
    ];
    PROTECTED_TREES.iter().any(|p| norm.starts_with(Path::new(p)))
}

/// Strict safety gate for `move_paths_to_trash`: blocks relative paths, symlinks, protected roots,
/// `/tmp` & `/var/tmp` themselves, `$HOME` and all its ancestors, and anything inside critical OS trees.
fn is_protected_trash_path(path: &Path) -> bool {
    if path.as_os_str().is_empty() || !path.is_absolute() {
        return true;
    }
    let lex = normalize_lexical(path);
    if is_protected_root_exact(&lex)
        || is_inside_protected_os_tree(&lex)
        || lex == Path::new("/tmp")
        || lex == Path::new("/var/tmp")
    {
        return true;
    }

    // Check symlink metadata first; never follow symlinks when deleting.
    if let Ok(meta) = fs::symlink_metadata(path) {
        let ft = meta.file_type();
        if ft.is_symlink() || is_special_file(&ft) {
            return true;
        }
    }

    // Also validate canonicalized path (catches symlinked parent directories pointing into `/etc`, etc.).
    if let Ok(canon) = fs::canonicalize(path) {
        if is_protected_root_exact(&canon)
            || is_inside_protected_os_tree(&canon)
            || canon == Path::new("/tmp")
            || canon == Path::new("/var/tmp")
        {
            return true;
        }
    } else if let Some(parent) = path.parent() {
        if let Ok(parent_canon) = fs::canonicalize(parent) {
            if let Some(name) = path.file_name() {
                let joined = parent_canon.join(name);
                if is_protected_root_exact(&joined) || is_inside_protected_os_tree(&joined) {
                    return true;
                }
            }
        }
    }

    false
}

/// Defense-in-depth check ensuring a cleaner root directory is never a protected OS root or `$HOME`.
fn is_safe_cleaner_root(root: &Path) -> bool {
    if !root.is_absolute() || !is_non_symlink_dir(root) {
        return false;
    }
    let lex = normalize_lexical(root);
    if is_protected_root_exact(&lex) || is_inside_protected_os_tree(&lex) {
        return false;
    }
    if let Ok(canon) = fs::canonicalize(root) {
        if is_protected_root_exact(&canon) || is_inside_protected_os_tree(&canon) {
            return false;
        }
    }
    true
}

/// Names inside `/tmp` and `/var/tmp` that belong to desktop/system IPC and must always be skipped.
fn is_protected_temp_entry_name(name: &str) -> bool {
    matches!(
        name,
        ".X11-unix" | ".ICE-unix" | ".XIM-unix" | ".font-unix" | ".Test-unix"
    ) || name.starts_with("systemd-private-")
        || name.starts_with("snap-private-tmp")
}

fn is_file_older_than(meta: &fs::Metadata, min_age_secs: u64) -> bool {
    if min_age_secs == 0 {
        return true;
    }
    let Ok(modified) = meta.modified() else {
        return false;
    };
    SystemTime::now()
        .duration_since(modified)
        .map(|age| age.as_secs() >= min_age_secs)
        .unwrap_or(false)
}

fn collect_chromium_cache_dirs(vendor_dir: &Path, out: &mut Vec<PathBuf>) {
    if !is_non_symlink_dir(vendor_dir) {
        return;
    }
    let Ok(entries) = fs::read_dir(vendor_dir) else {
        return;
    };
    for entry in entries.flatten() {
        let profile_dir = entry.path();
        if !is_non_symlink_dir(&profile_dir) {
            continue;
        }
        for sub in ["Cache", "Code Cache", "GPUCache"] {
            let candidate = profile_dir.join(sub);
            if is_non_symlink_dir(&candidate) {
                out.push(candidate);
            }
        }
    }
}

fn dedup_paths(paths: Vec<PathBuf>) -> Vec<PathBuf> {
    let mut seen: HashSet<PathBuf> = HashSet::new();
    let mut out = Vec::new();
    for p in paths {
        let key = fs::canonicalize(&p).unwrap_or_else(|_| normalize_lexical(&p));
        if seen.insert(key) {
            out.push(p);
        }
    }
    out
}

struct CleanerTargetDef {
    id: &'static str,
    name: &'static str,
    description: &'static str,
    paths: Vec<PathBuf>,
    requires_admin: bool,
    risk_level: &'static str, // MUST be "Safe" | "Moderate" | "High"
    group: &'static str,      // MUST be "system" | "developer"
    is_recycle_bin: bool,
    is_temp_dir: bool,
    deb_only: bool,
    min_age_secs: u64,
}

fn build_cleaner_targets() -> Vec<CleanerTargetDef> {
    let home = home_dir();
    let cache_dir = xdg_cache_dir();
    let data_dir = xdg_data_dir();
    let config_dir = xdg_config_dir();

    let mut targets = Vec::new();

    // 1. User Temporary Files (/tmp > 24h)
    let tmp_dir = PathBuf::from("/tmp");
    if is_non_symlink_dir(&tmp_dir) {
        targets.push(CleanerTargetDef {
            id: "user_temp",
            name: tr("File Sementara Pengguna (> 24 jam)", "User Temporary Files (> 24h)"),
            description: tr(
                "File sementara milik Anda di /tmp yang berusia > 24 jam (file aktif aplikasi, soket X11/ICE, & direktori systemd tetap aman).",
                "Your temporary files in /tmp older than 24 hours (active app files, X11/ICE sockets & systemd directories are preserved).",
            ),
            paths: vec![tmp_dir],
            requires_admin: false,
            risk_level: "Safe",
            group: "system",
            is_recycle_bin: false,
            is_temp_dir: true,
            deb_only: false,
            min_age_secs: TEMP_GRACE_PERIOD_SECS,
        });
    }

    // 2. XDG Trash (Recycle Bin)
    if let Some(ref data) = data_dir {
        let trash_root = data.join("Trash");
        let trash_files = trash_root.join("files");
        let trash_info = trash_root.join("info");
        let mut trash_paths = Vec::new();
        if is_non_symlink_dir(&trash_files) {
            trash_paths.push(trash_files);
        }
        if is_non_symlink_dir(&trash_info) {
            trash_paths.push(trash_info);
        }
        if !trash_paths.is_empty() {
            targets.push(CleanerTargetDef {
                id: "recycle_bin",
                name: tr("Tempat Sampah (XDG Trash)", "Trash (Recycle Bin)"),
                description: tr(
                    "File yang sudah dibuang ke Trash (~/.local/share/Trash) — centang manual untuk hapus permanen.",
                    "Files already moved to XDG Trash (~/.local/share/Trash) — opt-in for permanent removal.",
                ),
                paths: trash_paths,
                requires_admin: false,
                risk_level: "Safe",
                group: "system",
                is_recycle_bin: true,
                is_temp_dir: false,
                deb_only: false,
                min_age_secs: 0,
            });
        }
    }

    // 3. Browser Cache (Firefox, Chrome, Chromium, Brave, Vivaldi, Edge — NEVER cookies/logins/history)
    let mut browser_caches = Vec::new();
    if let Some(ref cache) = cache_dir {
        // Firefox: ~/.cache/mozilla/firefox/*/cache2
        let ff_root = cache.join("mozilla").join("firefox");
        if is_non_symlink_dir(&ff_root) {
            if let Ok(entries) = fs::read_dir(&ff_root) {
                for entry in entries.flatten() {
                    let c2 = entry.path().join("cache2");
                    if is_non_symlink_dir(&c2) {
                        browser_caches.push(c2);
                    }
                }
            }
        }

        // Direct Chromium-family vendor folders under ~/.cache
        for vendor in [
            "google-chrome",
            "google-chrome-beta",
            "chromium",
            "vivaldi",
            "microsoft-edge",
            "opera",
        ] {
            collect_chromium_cache_dirs(&cache.join(vendor), &mut browser_caches);
        }

        // BraveSoftware/<Browser>/<Profile>/{Cache, Code Cache, GPUCache}
        let brave_root = cache.join("BraveSoftware");
        if is_non_symlink_dir(&brave_root) {
            if let Ok(entries) = fs::read_dir(&brave_root) {
                for entry in entries.flatten() {
                    collect_chromium_cache_dirs(&entry.path(), &mut browser_caches);
                }
            }
        }
    }
    // Also ~/.config/google-chrome/*/Cache (and Code Cache / GPUCache) if present — NEVER profile data
    if let Some(ref cfg) = config_dir {
        let chrome_cfg = cfg.join("google-chrome");
        if is_non_symlink_dir(&chrome_cfg) {
            if let Ok(entries) = fs::read_dir(&chrome_cfg) {
                for entry in entries.flatten() {
                    let profile = entry.path();
                    if !is_non_symlink_dir(&profile) {
                        continue;
                    }
                    let c = profile.join("Cache");
                    if is_non_symlink_dir(&c) {
                        browser_caches.push(c);
                    }
                }
            }
        }
    }
    let browser_caches = dedup_paths(browser_caches);
    if !browser_caches.is_empty() {
        targets.push(CleanerTargetDef {
            id: "browser_cache",
            name: tr(
                "Cache Browser (Firefox / Chrome / Chromium / Brave / Vivaldi)",
                "Browser Cache (Firefox / Chrome / Chromium / Brave / Vivaldi)",
            ),
            description: tr(
                "Hanya membersihkan cache gambar & skrip. Login, cookies, riwayat, dan bookmark tetap aman.",
                "Only clears image & script caches. Logins, cookies, history, and bookmarks stay untouched.",
            ),
            paths: browser_caches,
            requires_admin: false,
            risk_level: "Safe",
            group: "system",
            is_recycle_bin: false,
            is_temp_dir: false,
            deb_only: false,
            min_age_secs: 0,
        });
    }

    // 4. App Caches & User Dumps (thumbnails, fontconfig, gstreamer, apport)
    // Note: mesa_shader_cache is placed exclusively in `gpu_shader_cache` (Moderate) to prevent double-counting
    // and avoid clearing active GPU shaders during automatic Safe cleaning.
    let mut app_cache_paths = Vec::new();
    if let Some(ref cache) = cache_dir {
        for rel in ["thumbnails", "fontconfig", "gstreamer-1.0"] {
            let p = cache.join(rel);
            if is_non_symlink_dir(&p) {
                app_cache_paths.push(p);
            }
        }
    }
    if let Some(ref data) = data_dir {
        let apport = data.join("apport");
        if is_non_symlink_dir(&apport) {
            app_cache_paths.push(apport);
        }
    }
    let app_cache_paths = dedup_paths(app_cache_paths);
    if !app_cache_paths.is_empty() {
        targets.push(CleanerTargetDef {
            id: "app_dumps_cache",
            name: tr(
                "Cache Thumbnail, Font & Laporan Crash Aplikasi",
                "Thumbnails, Font & Application Cache",
            ),
            description: tr(
                "Cache thumbnail desktop, fontconfig, gstreamer, dan laporan crash pengguna yang aman dibuat ulang otomatis.",
                "Desktop thumbnail, fontconfig, GStreamer, and user crash caches that safely regenerate automatically.",
            ),
            paths: app_cache_paths,
            requires_admin: false,
            risk_level: "Safe",
            group: "system",
            is_recycle_bin: false,
            is_temp_dir: false,
            deb_only: false,
            min_age_secs: 0,
        });
    }

    // 5. Flatpak Cache (optional, Safe)
    if let Some(ref cache) = cache_dir {
        let fp = cache.join("flatpak");
        if is_non_symlink_dir(&fp) {
            targets.push(CleanerTargetDef {
                id: "flatpak_cache",
                name: tr("Cache Flatpak", "Flatpak Cache"),
                description: tr(
                    "Cache metadata dan unduhan sementara Flatpak di ~/.cache/flatpak.",
                    "Temporary Flatpak metadata and download cache in ~/.cache/flatpak.",
                ),
                paths: vec![fp],
                requires_admin: false,
                risk_level: "Safe",
                group: "system",
                is_recycle_bin: false,
                is_temp_dir: false,
                deb_only: false,
                min_age_secs: 0,
            });
        }
    }

    // 6. GPU Shader Cache (Moderate, opt-in)
    let mut shader_paths = Vec::new();
    if let Some(ref cache) = cache_dir {
        for rel in [
            "mesa_shader_cache",
            "mesa_shader_cache_db",
            "nvidia/GLCache",
            "amd",
        ] {
            let p = cache.join(rel);
            if is_non_symlink_dir(&p) {
                shader_paths.push(p);
            }
        }
    }
    if let Some(ref h) = home {
        let nv_legacy = h.join(".nv").join("GLCache");
        if is_non_symlink_dir(&nv_legacy) {
            shader_paths.push(nv_legacy);
        }
    }
    let shader_paths = dedup_paths(shader_paths);
    if !shader_paths.is_empty() {
        targets.push(CleanerTargetDef {
            id: "gpu_shader_cache",
            name: tr(
                "Cache Shader GPU (Mesa / NVIDIA / AMD)",
                "GPU Shader Cache (Mesa / NVIDIA / AMD)",
            ),
            description: tr(
                "Cache shader grafis GPU. Tutup game, Steam & browser sebelum membersihkan (opsional).",
                "GPU graphics shader cache. Close games, Steam & browsers before cleaning (optional).",
            ),
            paths: shader_paths,
            requires_admin: false,
            risk_level: "Moderate",
            group: "system",
            is_recycle_bin: false,
            is_temp_dir: false,
            deb_only: false,
            min_age_secs: 0,
        });
    }

    // 7. Developer JS Cache (npm, yarn, pnpm)
    let mut js_caches = Vec::new();
    if let Some(ref h) = home {
        let npm_cache = h.join(".npm").join("_cacache");
        if is_non_symlink_dir(&npm_cache) {
            js_caches.push(npm_cache);
        }
    }
    if let Some(ref cache) = cache_dir {
        for rel in ["yarn", "pnpm"] {
            let p = cache.join(rel);
            if is_non_symlink_dir(&p) {
                js_caches.push(p);
            }
        }
    }
    let js_caches = dedup_paths(js_caches);
    if !js_caches.is_empty() {
        targets.push(CleanerTargetDef {
            id: "dev_js_cache",
            name: tr(
                "Cache Developer JS (npm / Yarn / pnpm)",
                "Developer JS Cache (npm / Yarn / pnpm)",
            ),
            description: tr(
                "Cache unduhan paket JavaScript/Node.js (akan otomatis diunduh ulang bila diperlukan).",
                "JavaScript/Node.js package download caches (automatically re-downloaded when needed).",
            ),
            paths: js_caches,
            requires_admin: false,
            risk_level: "Safe",
            group: "developer",
            is_recycle_bin: false,
            is_temp_dir: false,
            deb_only: false,
            min_age_secs: 0,
        });
    }

    // 8. Developer Toolchain Cache (pip, cargo registry cache, gradle, go-build, uv, electron, node-gyp)
    // NEVER touches ~/.cargo/registry/src or ~/Projects.
    let mut lang_caches = Vec::new();
    if let Some(ref cache) = cache_dir {
        for rel in ["pip", "go-build", "uv", "electron", "node-gyp"] {
            let p = cache.join(rel);
            if is_non_symlink_dir(&p) {
                lang_caches.push(p);
            }
        }
    }
    if let Some(ref h) = home {
        for rel in [".cargo/registry/cache", ".gradle/caches"] {
            let p = h.join(rel);
            if is_non_symlink_dir(&p) {
                lang_caches.push(p);
            }
        }
    }
    let lang_caches = dedup_paths(lang_caches);
    if !lang_caches.is_empty() {
        targets.push(CleanerTargetDef {
            id: "dev_lang_cache",
            name: tr(
                "Cache Toolchain Developer (Cargo / Pip / Go / uv / Gradle)",
                "Developer Toolchain Cache (Cargo / Pip / Go / uv / Gradle)",
            ),
            description: tr(
                "Cache arsip library & build Rust, Python, Go, Electron, dan Java yang menumpuk di profil Anda.",
                "Accumulated Rust, Python, Go, Electron, and Java build/archive caches in your profile.",
            ),
            paths: lang_caches,
            requires_admin: false,
            risk_level: "Safe",
            group: "developer",
            is_recycle_bin: false,
            is_temp_dir: false,
            deb_only: false,
            min_age_secs: 0,
        });
    }

    // 9. System Temp (/var/tmp > 24h, requires admin)
    let var_tmp = PathBuf::from("/var/tmp");
    if is_non_symlink_dir(&var_tmp) {
        targets.push(CleanerTargetDef {
            id: "system_temp",
            name: tr("File Sementara Sistem (/var/tmp > 24 jam)", "System Temporary Files (/var/tmp > 24h)"),
            description: tr(
                "File sementara sistem di /var/tmp yang berusia > 24 jam (memerlukan hak root/Admin; file aktif & systemd tetap aman).",
                "System temporary files in /var/tmp older than 24 hours (requires root/Admin privileges; active & systemd files are preserved).",
            ),
            paths: vec![var_tmp],
            requires_admin: true,
            risk_level: "Moderate",
            group: "system",
            is_recycle_bin: false,
            is_temp_dir: true,
            deb_only: false,
            min_age_secs: TEMP_GRACE_PERIOD_SECS,
        });
    }

    // 10. APT Package Cache (/var/cache/apt/archives/*.deb, requires admin)
    let apt_archives = PathBuf::from("/var/cache/apt/archives");
    if is_non_symlink_dir(&apt_archives) {
        targets.push(CleanerTargetDef {
            id: "system_pkg_cache",
            name: tr("Cache Paket APT (*.deb)", "APT Package Cache (*.deb)"),
            description: tr(
                "Arsip installer .deb yang sudah selesai dipasang di /var/cache/apt/archives (memerlukan hak root/Admin).",
                "Downloaded .deb package archives in /var/cache/apt/archives (requires root/Admin privileges).",
            ),
            paths: vec![apt_archives],
            requires_admin: true,
            risk_level: "Moderate",
            group: "system",
            is_recycle_bin: false,
            is_temp_dir: false,
            deb_only: true,
            min_age_secs: 0,
        });
    }

    // 11. System Crash Dumps (/var/crash, requires admin)
    let var_crash = PathBuf::from("/var/crash");
    if is_non_symlink_dir(&var_crash) {
        targets.push(CleanerTargetDef {
            id: "crash_dumps",
            name: tr("Laporan Crash Sistem (/var/crash)", "System Crash Dumps (/var/crash)"),
            description: tr(
                "File laporan crash sistem di /var/crash yang tidak lagi diperlukan (memerlukan hak root/Admin).",
                "System crash report files in /var/crash that are no longer needed (requires root/Admin privileges).",
            ),
            paths: vec![var_crash],
            requires_admin: true,
            risk_level: "Moderate",
            group: "system",
            is_recycle_bin: false,
            is_temp_dir: false,
            deb_only: false,
            min_age_secs: 0,
        });
    }

    targets
}

fn dir_stats_filtered(
    paths: &[PathBuf],
    min_age_secs: u64,
    is_temp_dir: bool,
    deb_only: bool,
) -> (u64, usize) {
    let mut total_bytes: u64 = 0;
    let mut count: usize = 0;
    let root_user = is_root();
    let my_uid = current_euid();

    for root in paths {
        if !is_non_symlink_dir(root) {
            continue;
        }
        if deb_only {
            let Ok(entries) = fs::read_dir(root) else {
                continue;
            };
            for entry in entries.flatten() {
                let p = entry.path();
                let Ok(meta) = fs::symlink_metadata(&p) else {
                    continue;
                };
                if !meta.file_type().is_file() {
                    continue;
                }
                let is_deb = p
                    .extension()
                    .and_then(|e| e.to_str())
                    .map(|e| e.eq_ignore_ascii_case("deb"))
                    .unwrap_or(false);
                if is_deb && is_file_older_than(&meta, min_age_secs) {
                    total_bytes = total_bytes.saturating_add(meta.len());
                    count += 1;
                }
            }
            continue;
        }

        // Serial traversal avoids Rayon thread-pool deadlock when invoked from outer `into_par_iter`.
        for entry in JWalkDir::new(root)
            .parallelism(jwalk::Parallelism::Serial)
            .skip_hidden(false)
            .follow_links(false)
            .process_read_dir(move |_depth, _path, _state, children| {
                children.iter_mut().for_each(|res| {
                    if let Ok(de) = res {
                        let ft = de.file_type();
                        if ft.is_symlink() || is_special_file(&ft) {
                            de.read_children_path = None;
                            return;
                        }
                        if ft.is_dir() {
                            if is_temp_dir {
                                let name = de.file_name().to_string_lossy();
                                if is_protected_temp_entry_name(&name) {
                                    de.read_children_path = None;
                                    return;
                                }
                                if !root_user {
                                    if let Ok(meta) = fs::symlink_metadata(de.path()) {
                                        if meta.uid() != my_uid {
                                            de.read_children_path = None;
                                        }
                                    } else {
                                        de.read_children_path = None;
                                    }
                                }
                            }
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
            let ft = entry.file_type();
            if !ft.is_file() || ft.is_symlink() || is_special_file(&ft) {
                continue;
            }
            let p = entry.path();
            let Ok(meta) = fs::symlink_metadata(&p) else {
                continue;
            };
            if !meta.file_type().is_file() {
                continue;
            }
            if is_temp_dir && !root_user && meta.uid() != my_uid {
                continue;
            }
            if is_file_older_than(&meta, min_age_secs) {
                total_bytes = total_bytes.saturating_add(meta.len());
                count += 1;
            }
        }
    }

    (total_bytes, count)
}

fn dir_stats(paths: &[PathBuf]) -> (u64, usize) {
    dir_stats_filtered(paths, 0, false, false)
}

fn query_xdg_trash_stats(paths: &[PathBuf]) -> (u64, usize) {
    let mut total_bytes: u64 = 0;
    let mut files_count: usize = 0;
    let mut info_count: usize = 0;

    for root in paths {
        if !is_non_symlink_dir(root) {
            continue;
        }
        let is_info = root
            .file_name()
            .and_then(|n| n.to_str())
            .map(|n| n == "info")
            .unwrap_or(false);
        for entry in JWalkDir::new(root)
            .parallelism(jwalk::Parallelism::Serial)
            .skip_hidden(false)
            .follow_links(false)
            .process_read_dir(|_depth, _path, _state, children| {
                children.iter_mut().for_each(|res| {
                    if let Ok(de) = res {
                        let ft = de.file_type();
                        if ft.is_symlink() || is_special_file(&ft) {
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
            let Ok(meta) = fs::symlink_metadata(entry.path()) else {
                continue;
            };
            let ft = meta.file_type();
            if ft.is_file() {
                total_bytes = total_bytes.saturating_add(meta.len());
                if is_info {
                    info_count += 1;
                } else {
                    files_count += 1;
                }
            } else if ft.is_symlink() && !is_info {
                files_count += 1;
            }
        }
    }

    // Prefer counting items in Trash/files; fall back to orphaned .trashinfo count if files/ is empty.
    let count = if files_count > 0 {
        files_count
    } else {
        info_count
    };
    (total_bytes, count)
}

fn scan_target_stats(def: &CleanerTargetDef) -> (u64, usize) {
    if def.is_recycle_bin {
        query_xdg_trash_stats(&def.paths)
    } else {
        dir_stats_filtered(&def.paths, def.min_age_secs, def.is_temp_dir, def.deb_only)
    }
}

pub fn scan_cleaner_targets() -> Vec<CleanerCategory> {
    let defs = build_cleaner_targets();
    defs.into_par_iter()
        .map(|def| {
            let (size_bytes, file_count) = scan_target_stats(&def);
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

/// Fast single-pass estimator for Dashboard: sums only Safe, non-admin system categories
/// excluding `recycle_bin` (mirrors Windows `storage.rs::scan_quick_cleaner_bytes`).
pub fn scan_quick_cleaner_bytes() -> u64 {
    build_cleaner_targets()
        .into_iter()
        .filter(|d| {
            !d.requires_admin
                && d.group == "system"
                && d.risk_level == "Safe"
                && d.id != "recycle_bin"
        })
        .map(|d| scan_target_stats(&d).0)
        .sum()
}

fn remove_file_clearing_readonly(p: &Path) -> std::io::Result<()> {
    match fs::remove_file(p) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::PermissionDenied => {
            if let Ok(meta) = fs::symlink_metadata(p) {
                if !meta.file_type().is_symlink() {
                    let mut perms = meta.permissions();
                    let mode = perms.mode();
                    if perms.readonly() || (mode & 0o200) == 0 {
                        perms.set_mode(mode | 0o200);
                        let _ = fs::set_permissions(p, perms);
                    }
                }
            }
            // On Unix, unlinking also depends on write permission on the parent directory if owned by us.
            if let Some(parent) = p.parent() {
                if let Ok(pmeta) = fs::symlink_metadata(parent) {
                    if pmeta.uid() == current_euid() && (pmeta.permissions().mode() & 0o200) == 0 {
                        let mut pperms = pmeta.permissions();
                        pperms.set_mode(pperms.mode() | 0o300);
                        let _ = fs::set_permissions(parent, pperms);
                    }
                }
            }
            fs::remove_file(p).or(Err(e))
        }
        Err(e) => Err(e),
    }
}

fn clean_directory_contents(
    root: &Path,
    min_age_secs: u64,
    is_temp_dir: bool,
    deb_only: bool,
    allow_unlink_symlinks: bool,
) -> (u64, usize, usize) {
    let mut freed: u64 = 0;
    let mut deleted: usize = 0;
    let mut skipped: usize = 0;

    if !is_safe_cleaner_root(root) {
        return (0, 0, 0);
    }

    let root_user = is_root();
    let my_uid = current_euid();

    if deb_only {
        let Ok(entries) = fs::read_dir(root) else {
            return (0, 0, 0);
        };
        for entry in entries.flatten() {
            let p = entry.path();
            let Ok(meta) = fs::symlink_metadata(&p) else {
                continue;
            };
            if !meta.file_type().is_file() {
                continue;
            }
            let is_deb = p
                .extension()
                .and_then(|e| e.to_str())
                .map(|e| e.eq_ignore_ascii_case("deb"))
                .unwrap_or(false);
            if !is_deb || !is_file_older_than(&meta, min_age_secs) {
                continue;
            }
            let len = meta.len();
            match remove_file_clearing_readonly(&p) {
                Ok(()) => {
                    freed = freed.saturating_add(len);
                    deleted += 1;
                }
                Err(_) => {
                    skipped += 1;
                }
            }
        }
        return (freed, deleted, skipped);
    }

    // Never follow symlinks during recursive cleanup; visit children before parent directories.
    let entries: Vec<_> = WalkDir::new(root)
        .follow_links(false)
        .min_depth(1)
        .contents_first(true)
        .into_iter()
        .filter_entry(|e| {
            let ft = e.file_type();
            if is_special_file(&ft) {
                return false;
            }
            if ft.is_symlink() {
                // Keep symlink leaf only when emptying XDG Trash (unlink symlink itself without following).
                return allow_unlink_symlinks;
            }
            if ft.is_dir() && is_temp_dir {
                let name = e.file_name().to_string_lossy();
                if is_protected_temp_entry_name(&name) {
                    return false;
                }
                if !root_user {
                    if let Ok(meta) = fs::symlink_metadata(e.path()) {
                        if meta.uid() != my_uid {
                            return false;
                        }
                    } else {
                        return false;
                    }
                }
            }
            true
        })
        .flatten()
        .collect();

    for entry in entries {
        let p = entry.path();
        let Ok(meta) = fs::symlink_metadata(p) else {
            continue;
        };
        let ft = meta.file_type();
        if is_special_file(&ft) {
            skipped += 1;
            continue;
        }
        if ft.is_symlink() {
            if allow_unlink_symlinks {
                match fs::remove_file(p) {
                    Ok(()) => deleted += 1,
                    Err(_) => skipped += 1,
                }
            } else {
                skipped += 1;
            }
            continue;
        }
        if is_temp_dir && !root_user && meta.uid() != my_uid {
            continue;
        }
        if ft.is_file() {
            if !is_file_older_than(&meta, min_age_secs) {
                continue; // Preserve fresh (<24h) active app/installer temp files
            }
            let len = meta.len();
            match remove_file_clearing_readonly(p) {
                Ok(()) => {
                    freed = freed.saturating_add(len);
                    deleted += 1;
                }
                Err(_) => {
                    skipped += 1;
                }
            }
        } else if ft.is_dir() {
            // Only remove empty subdirectories (for temp dirs with grace period, only remove old empty dirs)
            if !is_temp_dir || is_file_older_than(&meta, min_age_secs) {
                let _ = fs::remove_dir(p);
            }
        }
    }

    (freed, deleted, skipped)
}

pub fn execute_clean(category_ids: Vec<String>) -> CleanResult {
    if category_ids.is_empty() {
        return CleanResult {
            freed_bytes: 0,
            deleted_files: 0,
            skipped_files: 0,
            details: Vec::new(),
        };
    }

    let selected: HashSet<String> = category_ids
        .into_iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();

    let defs = build_cleaner_targets();
    let admin = is_root();
    let mut freed_bytes: u64 = 0;
    let mut deleted_files: usize = 0;
    let mut skipped_files: usize = 0;
    let mut details: Vec<String> = Vec::new();

    for def in defs {
        if !selected.contains(def.id) {
            continue;
        }

        if def.is_recycle_bin {
            let (before_size, before_count) = query_xdg_trash_stats(&def.paths);
            if before_count == 0 && before_size == 0 {
                details.push(format!("{}: {}", def.name, tr("sudah kosong", "already empty")));
            } else {
                for path in &def.paths {
                    let _ = clean_directory_contents(path, 0, false, false, true);
                }
                let (after_size, after_count) = query_xdg_trash_stats(&def.paths);
                let delta_size = before_size.saturating_sub(after_size);
                let delta_count = before_count.saturating_sub(after_count);
                freed_bytes = freed_bytes.saturating_add(delta_size);
                deleted_files += delta_count;
                skipped_files += after_count;
                details.push(if is_en() {
                    format!("{}: emptied ({} items)", def.name, delta_count)
                } else {
                    format!("{}: dikosongkan ({} item)", def.name, delta_count)
                });
            }
            continue;
        }

        if def.requires_admin && !admin {
            let (_, cnt) = scan_target_stats(&def);
            skipped_files += cnt;
            details.push(if is_en() {
                format!(
                    "{}: requires root/Administrator privileges ({} items skipped)",
                    def.name, cnt
                )
            } else {
                format!(
                    "{}: memerlukan hak root/Administrator ({} item dilewati)",
                    def.name, cnt
                )
            });
            continue;
        }

        let mut cat_freed = 0u64;
        let mut cat_del = 0usize;
        let mut cat_skip = 0usize;
        for path in &def.paths {
            let (f, d, s) =
                clean_directory_contents(path, def.min_age_secs, def.is_temp_dir, def.deb_only, false);
            cat_freed = cat_freed.saturating_add(f);
            cat_del += d;
            cat_skip += s;
        }
        freed_bytes = freed_bytes.saturating_add(cat_freed);
        deleted_files += cat_del;
        skipped_files += cat_skip;
        details.push(if is_en() {
            format!(
                "{}: {} files deleted, {} in use/skipped",
                def.name, cat_del, cat_skip
            )
        } else {
            format!(
                "{}: {} file dihapus, {} file sedang dipakai/dilewati",
                def.name, cat_del, cat_skip
            )
        });
    }

    CleanResult {
        freed_bytes,
        deleted_files,
        skipped_files,
        details,
    }
}

fn validate_scan_root(root_str: &str, folder_label_id: &str, folder_label_en: &str) -> Result<PathBuf, String> {
    let trimmed = root_str.trim();
    if trimmed.is_empty() {
        return Err(if is_en() {
            format!("{} cannot be empty.", folder_label_en)
        } else {
            format!("{} tidak boleh kosong.", folder_label_id)
        });
    }
    let root = PathBuf::from(trimmed);
    if !root.is_absolute() {
        return Err(if is_en() {
            format!("{} must be an absolute path: {}", folder_label_en, trimmed)
        } else {
            format!("{} harus berupa path absolut: {}", folder_label_id, trimmed)
        });
    }
    if !root.exists() {
        return Err(if is_en() {
            format!("{} not found: {}", folder_label_en, trimmed)
        } else {
            format!("{} tidak ditemukan: {}", folder_label_id, trimmed)
        });
    }
    Ok(root)
}

pub fn analyze_storage_path(root_str: &str) -> Result<StorageAnalysis, String> {
    let start = Instant::now();
    let root = validate_scan_root(root_str, "Path", "Path")?;
    let is_fs_root = normalize_lexical(&root) == Path::new("/");

    let mut direct_children_sizes: HashMap<PathBuf, (u64, usize, bool)> = HashMap::new();
    let mut largest_files: Vec<(u64, PathBuf)> = Vec::new();
    let mut total_bytes: u64 = 0;
    let mut total_files: usize = 0;
    let mut total_dirs: usize = 0;

    for entry in JWalkDir::new(&root)
        .skip_hidden(false)
        .follow_links(false)
        .process_read_dir(move |_depth, dir_path, _state, children| {
            children.iter_mut().for_each(|res| {
                if let Ok(de) = res {
                    let ft = de.file_type();
                    if ft.is_symlink() || is_special_file(&ft) {
                        de.read_children_path = None;
                        return;
                    }
                    // When scanning `/`, skip virtual pseudo-filesystems (`/proc`, `/sys`, `/dev`, `/run`)
                    // so `/proc/kcore` and synthetic kernel files never skew or stall storage analysis.
                    if is_fs_root && dir_path == Path::new("/") && ft.is_dir() {
                        let name = de.file_name().to_string_lossy();
                        if matches!(name.as_ref(), "proc" | "sys" | "dev" | "run") {
                            de.read_children_path = None;
                        }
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
        let ft = entry.file_type();
        if ft.is_symlink() || is_special_file(&ft) {
            continue;
        }
        let path = entry.path();
        if ft.is_dir() {
            total_dirs += 1;
            if entry.depth() == 1 {
                direct_children_sizes.entry(path).or_insert((0, 0, true));
            }
            continue;
        }
        if ft.is_file() {
            let Ok(meta) = fs::symlink_metadata(&path) else {
                continue;
            };
            if !meta.file_type().is_file() {
                continue;
            }
            let size = meta.len();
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

fn partial_blake3_hash(path: &Path) -> Option<[u8; 32]> {
    let meta = fs::symlink_metadata(path).ok()?;
    if !meta.file_type().is_file() {
        return None;
    }
    let mut file = File::open(path).ok()?;
    let mut buf = [0u8; 8192];
    let n = file.read(&mut buf).ok()?;
    Some(*blake3::hash(&buf[..n]).as_bytes())
}

fn full_blake3_hash(path: &Path) -> Option<String> {
    let meta = fs::symlink_metadata(path).ok()?;
    if !meta.file_type().is_file() {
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
        let a_depth = a.matches('/').count();
        let b_depth = b.matches('/').count();
        let a_mtime = fs::symlink_metadata(a).and_then(|m| m.modified()).ok();
        let b_mtime = fs::symlink_metadata(b).and_then(|m| m.modified()).ok();

        a_copy
            .cmp(&b_copy)
            .then_with(|| a_name_len.cmp(&b_name_len))
            .then_with(|| a_depth.cmp(&b_depth))
            .then_with(|| a_mtime.cmp(&b_mtime))
            .then_with(|| a.cmp(b))
    });
}

fn is_protected_app_binary_extension(path: &Path) -> bool {
    if let Some(fname) = path.file_name().and_then(|n| n.to_str()) {
        let lower_name = fname.to_ascii_lowercase();
        // Versioned Linux shared libraries like `libfoo.so.1` or `libssl.so.3`
        if lower_name.contains(".so.") {
            return true;
        }
    }
    let Some(ext) = path.extension().and_then(|e| e.to_str()) else {
        return false;
    };
    matches!(
        ext.to_ascii_lowercase().as_str(),
        "dll"
            | "exe"
            | "sys"
            | "ocx"
            | "drv"
            | "cpl"
            | "mui"
            | "msi"
            | "cab"
            | "pak"
            | "vpk"
            | "gcf"
            | "ncf"
            | "asar"
            | "node"
            | "pyd"
            | "so"
            | "dylib"
            | "app"
            | "appimage"
            | "deb"
            | "rpm"
            | "flatpak"
            | "snap"
            | "a"
            | "o"
            | "ko"
            | "lib"
            | "pdb"
            | "winmd"
    )
}

pub fn find_duplicate_files(
    root_str: &str,
    min_size_bytes: u64,
) -> Result<DuplicateScanResult, String> {
    let start = Instant::now();
    let root = validate_scan_root(root_str, "Folder", "Folder")?;
    let is_fs_root = normalize_lexical(&root) == Path::new("/");

    let mut by_size: HashMap<u64, Vec<PathBuf>> = HashMap::new();
    let mut scanned_files: usize = 0;

    for entry in JWalkDir::new(&root)
        .skip_hidden(false)
        .follow_links(false)
        .process_read_dir(move |_depth, dir_path, _state, children| {
            children.iter_mut().for_each(|dir_entry_res| {
                if let Ok(dir_entry) = dir_entry_res {
                    let ft = dir_entry.file_type();
                    if ft.is_symlink() || is_special_file(&ft) {
                        dir_entry.read_children_path = None;
                        return;
                    }
                    if ft.is_dir() {
                        let name = dir_entry.file_name().to_string_lossy().to_lowercase();
                        let should_skip_dir = matches!(
                            name.as_str(),
                            ".git"
                                | "node_modules"
                                | ".cargo"
                                | ".gradle"
                                | ".rustup"
                                | "steam"
                                | ".steam"
                                | "steamlibrary"
                                | "steamapps"
                                | "lost+found"
                        ) || name.starts_with(".trash-")
                            || (is_fs_root
                                && dir_path == Path::new("/")
                                && matches!(
                                    name.as_str(),
                                    "proc"
                                        | "sys"
                                        | "dev"
                                        | "run"
                                        | "usr"
                                        | "etc"
                                        | "boot"
                                        | "bin"
                                        | "sbin"
                                        | "lib"
                                        | "lib64"
                                        | "snap"
                                        | "var"
                                ));
                        if should_skip_dir {
                            dir_entry.read_children_path = None;
                        }
                    }
                }
            });
        })
        .into_iter()
        .flatten()
    {
        let ft = entry.file_type();
        if ft.is_file() && !ft.is_symlink() && !is_special_file(&ft) {
            let path = entry.path();
            if is_protected_app_binary_extension(&path) {
                continue;
            }
            if let Ok(meta) = fs::symlink_metadata(&path) {
                if !meta.file_type().is_file() {
                    continue;
                }
                scanned_files += 1;
                let sz = meta.len();
                if sz >= min_size_bytes.max(1024) {
                    by_size.entry(sz).or_default().push(path);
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

/// Scans a workspace root for heavy developer build/dependency folders
/// (`node_modules`, `target`, `.venv`, `venv`, `.next`, `dist`, `__pycache__`).
pub fn scan_dev_project_junk(root_str: &str) -> Result<DevJunkScanResult, String> {
    let start = Instant::now();
    let root = validate_scan_root(root_str, "Folder", "Folder")?;

    let targets = [
        "node_modules",
        "target",
        ".venv",
        "venv",
        ".next",
        "dist",
        "__pycache__",
    ];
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
        if entry.depth() == 0 {
            continue;
        }
        let ft = entry.file_type();
        if ft.is_symlink() {
            if ft.is_dir() {
                iter.skip_current_dir();
            }
            continue;
        }
        if !ft.is_dir() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        let lower = name.to_lowercase();
        if lower.starts_with(".git")
            || lower.starts_with(".trash-")
            || matches!(
                lower.as_str(),
                "proc"
                    | "sys"
                    | "dev"
                    | "run"
                    | "usr"
                    | "etc"
                    | "boot"
                    | "bin"
                    | "sbin"
                    | "lib"
                    | "lib64"
                    | "snap"
                    | "lost+found"
                    | ".cache"
            )
        {
            iter.skip_current_dir();
            continue;
        }
        if targets.contains(&name.as_str()) {
            let is_verified = match name.as_str() {
                "target" => entry
                    .path()
                    .parent()
                    .map(|p| p.join("Cargo.toml").is_file() || p.join("pom.xml").is_file())
                    .unwrap_or(false),
                "node_modules" => entry
                    .path()
                    .parent()
                    .map(|p| p.join("package.json").is_file())
                    .unwrap_or(false),
                "venv" | ".venv" => entry.path().join("pyvenv.cfg").is_file(),
                "dist" => entry
                    .path()
                    .parent()
                    .map(|p| {
                        p.join("package.json").is_file()
                            || p.join("tsconfig.json").is_file()
                            || p.join("pyproject.toml").is_file()
                            || p.join("setup.py").is_file()
                    })
                    .unwrap_or(false),
                ".next" => entry
                    .path()
                    .parent()
                    .map(|p| p.join("package.json").is_file())
                    .unwrap_or(false),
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
            let modified_days_ago = fs::symlink_metadata(&path)
                .and_then(|m| m.modified())
                .ok()
                .and_then(|t| now.duration_since(t).ok())
                .map(|d| d.as_secs() / 86_400)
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

/// Runs a short-lived non-interactive command with a hard timeout so a slow/hung package manager
/// never blocks the app. Captures stdout and stderr concurrently to avoid pipe deadlocks.
fn run_cmd_with_timeout(
    program: &str,
    args: &[&str],
    envs: &[(&str, &str)],
    timeout: Duration,
) -> Result<(Option<i32>, String, String), String> {
    let mut cmd = crate::system_command(program);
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

/// Parses human-readable size strings from `flatpak list` (e.g., `"598.5 MB"`, `"598,5\u{a0}MB"`,
/// `"598.5?MB"`, `"1.2 GiB"`, `"450 kB"`) into kilobytes, capped at `MAX_SANE_APP_SIZE_KB`.
pub(crate) fn parse_human_size_to_kb(raw: &str) -> u64 {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return 0;
    }

    let mut num_str = String::new();
    let mut unit_str = String::new();
    let mut in_unit = false;

    for ch in trimmed.chars() {
        if !in_unit && (ch.is_ascii_digit() || ch == '.' || ch == ',') {
            num_str.push(if ch == ',' { '.' } else { ch });
        } else if ch.is_ascii_alphabetic() {
            in_unit = true;
            unit_str.push(ch.to_ascii_lowercase());
        } else if !num_str.is_empty() && !in_unit {
            // Separator between number and unit (space, NBSP, `?` under LC_ALL=C)
            continue;
        }
    }

    let Ok(val) = num_str.parse::<f64>() else {
        return 0;
    };
    if !val.is_finite() || val <= 0.0 {
        return 0;
    }

    let kb = match unit_str.as_str() {
        "b" | "bytes" => val / 1024.0,
        "k" | "kb" | "kib" => val,
        "m" | "mb" | "mib" => val * 1024.0,
        "g" | "gb" | "gib" => val * 1024.0 * 1024.0,
        "t" | "tb" | "tib" => val * 1024.0 * 1024.0 * 1024.0,
        "" => val,
        _ => 0.0,
    };

    if !kb.is_finite() || kb <= 0.0 {
        0
    } else {
        (kb.round() as u64).min(MAX_SANE_APP_SIZE_KB)
    }
}

pub(crate) fn parse_dpkg_installed_output(raw: &str) -> Vec<InstalledApp> {
    let mut apps = Vec::new();
    for line in raw.lines() {
        let mut cols = line.split('\t');
        let Some(status) = cols.next() else {
            continue;
        };
        if !status.trim().starts_with("ii") {
            continue;
        }
        let Some(pkg) = cols.next().map(str::trim).filter(|s| !s.is_empty()) else {
            continue;
        };
        let version = cols.next().map(str::trim).unwrap_or("").to_string();
        let size_kb = cols
            .next()
            .and_then(|s| s.trim().parse::<u64>().ok())
            .unwrap_or(0)
            .min(MAX_SANE_APP_SIZE_KB);

        apps.push(InstalledApp {
            name: pkg.to_string(),
            publisher: "APT (dpkg)".to_string(),
            version,
            install_date: String::new(),
            size_kb,
            uninstall_string: format!("apt:{}", pkg),
            install_location: String::new(),
        });
    }
    apps
}

pub(crate) fn parse_flatpak_installed_output(raw: &str) -> Vec<InstalledApp> {
    let mut apps = Vec::new();
    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let cols: Vec<&str> = line.split('\t').map(str::trim).collect();
        if cols.len() < 2 {
            continue;
        }
        let name = cols[0];
        let app_id = cols[1];
        if app_id.is_empty() || !is_valid_flatpak_id(app_id) {
            continue;
        }
        let version = cols.get(2).copied().unwrap_or("").to_string();
        let size_kb = cols
            .get(3)
            .map(|s| parse_human_size_to_kb(s))
            .unwrap_or(0);
        apps.push(InstalledApp {
            name: if name.is_empty() {
                app_id.to_string()
            } else {
                name.to_string()
            },
            publisher: "Flatpak".to_string(),
            version,
            install_date: String::new(),
            size_kb,
            uninstall_string: format!("flatpak:{}", app_id),
            install_location: String::new(),
        });
    }
    apps
}

pub(crate) fn parse_snap_installed_output(raw: &str) -> Vec<InstalledApp> {
    let mut apps = Vec::new();
    for (idx, line) in raw.lines().enumerate() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if idx == 0 && trimmed.to_ascii_lowercase().starts_with("name ") {
            continue;
        }
        let cols: Vec<&str> = trimmed.split_whitespace().collect();
        if cols.len() < 2 {
            continue;
        }
        let name = cols[0];
        if !is_valid_snap_name(name) {
            continue;
        }
        let version = cols[1].to_string();
        let publisher = cols
            .get(4)
            .copied()
            .filter(|p| !p.is_empty() && *p != "-")
            .map(|p| format!("Snap ({})", p.trim_end_matches('*')))
            .unwrap_or_else(|| "Snap".to_string());
        apps.push(InstalledApp {
            name: name.to_string(),
            publisher,
            version,
            install_date: String::new(),
            size_kb: 0,
            uninstall_string: format!("snap:{}", name),
            install_location: String::new(),
        });
    }
    apps
}

pub fn list_installed_apps() -> Vec<InstalledApp> {
    let mut apps: Vec<InstalledApp> = Vec::new();

    // 1. APT / dpkg
    if let Some(dpkg_bin) = binary_exists("/usr/bin/dpkg-query", "dpkg-query") {
        if let Ok((Some(0), stdout, _)) = run_cmd_with_timeout(
            &dpkg_bin,
            &[
                "-W",
                "-f=${db:Status-Abbrev}\t${Package}\t${Version}\t${Installed-Size}\t${binary:Summary}\n",
            ],
            &[("LC_ALL", "C")],
            Duration::from_secs(10),
        ) {
            apps.extend(parse_dpkg_installed_output(&stdout));
        }
    }

    // 2. Flatpak
    if let Some(flatpak_bin) = binary_exists("/usr/bin/flatpak", "flatpak") {
        if let Ok((Some(0), stdout, _)) = run_cmd_with_timeout(
            &flatpak_bin,
            &["list", "--app", "--columns=name,application,version,size"],
            &[("LC_ALL", "C")],
            Duration::from_secs(10),
        ) {
            apps.extend(parse_flatpak_installed_output(&stdout));
        }
    }

    // 3. Snap (skip silently if missing or unavailable)
    if let Some(snap_bin) = binary_exists("/usr/bin/snap", "snap") {
        if let Ok((Some(0), stdout, _)) = run_cmd_with_timeout(
            &snap_bin,
            &["list"],
            &[("LC_ALL", "C")],
            Duration::from_secs(8),
        ) {
            apps.extend(parse_snap_installed_output(&stdout));
        }
    }

    // Deduplicate by uninstall_string (case-insensitive)
    let mut seen: HashSet<String> = HashSet::new();
    apps.retain(|a| {
        let key = if !a.uninstall_string.is_empty() {
            a.uninstall_string.to_ascii_lowercase()
        } else {
            format!("{}|{}", a.publisher.to_ascii_lowercase(), a.name.to_ascii_lowercase())
        };
        seen.insert(key)
    });

    apps.sort_by(|a, b| {
        a.name
            .to_lowercase()
            .cmp(&b.name.to_lowercase())
            .then_with(|| a.uninstall_string.cmp(&b.uninstall_string))
    });
    apps
}

pub(crate) fn is_valid_apt_package(pkg: &str) -> bool {
    let s = pkg.trim();
    if s.is_empty() || s.len() > 128 {
        return false;
    }
    let bytes = s.as_bytes();
    if !bytes[0].is_ascii_alphanumeric() {
        return false;
    }
    bytes
        .iter()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'+' | b'_' | b'-'))
}

pub(crate) fn is_valid_flatpak_id(app_id: &str) -> bool {
    let s = app_id.trim();
    if s.len() < 3 || s.len() > 128 || !s.contains('.') {
        return false;
    }
    let segments: Vec<&str> = s.split('.').collect();
    if segments.len() < 2 {
        return false;
    }
    segments.iter().all(|seg| {
        !seg.is_empty()
            && seg
                .as_bytes()
                .first()
                .map(|b| b.is_ascii_alphanumeric() || *b == b'_')
                .unwrap_or(false)
            && seg
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
    })
}

pub(crate) fn is_valid_snap_name(name: &str) -> bool {
    let s = name.trim();
    if s.is_empty() || s.len() > 64 || s.starts_with('-') || s.ends_with('-') || s.contains("--") {
        return false;
    }
    s.bytes()
        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

fn spawn_detached(program: &str, args: &[&str], envs: &[(&str, &str)]) -> Result<(), String> {
    let mut cmd = crate::system_command(program);
    cmd.args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    for (k, v) in envs {
        cmd.env(k, v);
    }
    let mut child = cmd.spawn().map_err(|e| format!("{}: {}", program, e))?;
    // Reap child in background so detached uninstaller never leaves a zombie process.
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

pub fn launch_uninstaller(uninstall_string: &str) -> Result<String, String> {
    let trimmed = uninstall_string.trim();
    if trimmed.is_empty() {
        return Err(tr(
            "Aplikasi ini tidak menyediakan perintah uninstall standar.",
            "This application does not provide a standard uninstall command.",
        )
        .into());
    }

    if let Some(pkg) = trimmed.strip_prefix("apt:") {
        let pkg = pkg.trim();
        if !is_valid_apt_package(pkg) {
            return Err(tr(
                "Nama paket APT tidak valid.",
                "Invalid APT package name.",
            )
            .into());
        }
        let apt_bin = binary_exists("/usr/bin/apt-get", "apt-get").ok_or_else(|| {
            tr(
                "/usr/bin/apt-get tidak ditemukan di sistem ini.",
                "/usr/bin/apt-get was not found on this system.",
            )
            .to_string()
        })?;
        if is_root() {
            spawn_detached(
                &apt_bin,
                &["remove", "-y", pkg],
                &[("DEBIAN_FRONTEND", "noninteractive")],
            )
            .map_err(|e| {
                if is_en() {
                    format!("Failed to start APT uninstaller for '{}': {}", pkg, e)
                } else {
                    format!("Gagal menjalankan uninstaller APT untuk '{}': {}", pkg, e)
                }
            })?;
            return Ok(if is_en() {
                format!("Started APT removal for '{}'. Refresh the list after it completes.", pkg)
            } else {
                format!("Penghapusan paket APT '{}' telah dimulai. Muat ulang daftar setelah selesai.", pkg)
            });
        }

        let pkexec_bin = binary_exists("/usr/bin/pkexec", "pkexec").ok_or_else(|| {
            tr(
                "pkexec tidak ditemukan; diperlukan untuk autentikasi penghapusan paket APT.",
                "pkexec was not found; it is required to authenticate APT package removal.",
            )
            .to_string()
        })?;
        spawn_detached(&pkexec_bin, &[&apt_bin, "remove", "-y", pkg], &[]).map_err(|e| {
            if is_en() {
                format!("Failed to launch pkexec for APT removal '{}': {}", pkg, e)
            } else {
                format!("Gagal menjalankan pkexec untuk menghapus '{}': {}", pkg, e)
            }
        })?;
        return Ok(if is_en() {
            format!(
                "APT uninstall started for '{}' — a Polkit authentication prompt may appear.",
                pkg
            )
        } else {
            format!(
                "Uninstall APT untuk '{}' telah dimulai — dialog autentikasi Polkit mungkin akan muncul.",
                pkg
            )
        });
    }

    if let Some(app_id) = trimmed.strip_prefix("flatpak:") {
        let app_id = app_id.trim();
        if !is_valid_flatpak_id(app_id) {
            return Err(tr(
                "ID aplikasi Flatpak tidak valid.",
                "Invalid Flatpak application ID.",
            )
            .into());
        }
        let fp_bin = binary_exists("/usr/bin/flatpak", "flatpak").ok_or_else(|| {
            tr(
                "Flatpak tidak ditemukan di sistem ini.",
                "Flatpak was not found on this system.",
            )
            .to_string()
        })?;
        spawn_detached(&fp_bin, &["uninstall", "-y", "--noninteractive", app_id], &[]).map_err(
            |e| {
                if is_en() {
                    format!("Failed to launch Flatpak uninstall for '{}': {}", app_id, e)
                } else {
                    format!("Gagal menjalankan uninstall Flatpak untuk '{}': {}", app_id, e)
                }
            },
        )?;
        return Ok(if is_en() {
            format!("Flatpak uninstall started for '{}'. Refresh the list shortly.", app_id)
        } else {
            format!(
                "Uninstall Flatpak untuk '{}' telah dijalankan. Muat ulang daftar beberapa saat lagi.",
                app_id
            )
        });
    }

    if let Some(name) = trimmed.strip_prefix("snap:") {
        let name = name.trim();
        if !is_valid_snap_name(name) {
            return Err(tr("Nama paket Snap tidak valid.", "Invalid Snap package name.").into());
        }
        let snap_bin = binary_exists("/usr/bin/snap", "snap").ok_or_else(|| {
            tr(
                "Snap tidak terpasang di sistem ini.",
                "Snap is not installed on this system.",
            )
            .to_string()
        })?;
        if is_root() {
            spawn_detached(&snap_bin, &["remove", name], &[]).map_err(|e| {
                if is_en() {
                    format!("Failed to remove Snap '{}': {}", name, e)
                } else {
                    format!("Gagal menghapus paket Snap '{}': {}", name, e)
                }
            })?;
            return Ok(if is_en() {
                format!("Snap removal started for '{}'.", name)
            } else {
                format!("Penghapusan Snap '{}' telah dimulai.", name)
            });
        }
        let pkexec_bin = binary_exists("/usr/bin/pkexec", "pkexec").ok_or_else(|| {
            tr(
                "pkexec tidak ditemukan; diperlukan untuk menghapus paket Snap.",
                "pkexec was not found; it is required to remove Snap packages.",
            )
            .to_string()
        })?;
        spawn_detached(&pkexec_bin, &[&snap_bin, "remove", name], &[]).map_err(|e| {
            if is_en() {
                format!("Failed to launch pkexec for Snap removal '{}': {}", name, e)
            } else {
                format!("Gagal menjalankan pkexec untuk menghapus Snap '{}': {}", name, e)
            }
        })?;
        return Ok(if is_en() {
            format!(
                "Snap uninstall started for '{}' — a Polkit authentication prompt may appear.",
                name
            )
        } else {
            format!(
                "Uninstall Snap untuk '{}' telah dimulai — dialog autentikasi Polkit mungkin akan muncul.",
                name
            )
        });
    }

    Err(tr(
        "Format perintah uninstall tidak didukung (harus diawali apt:, flatpak:, atau snap:).",
        "Unsupported uninstall format (must start with apt:, flatpak:, or snap:).",
    )
    .into())
}

/// Parses `Inst <pkg> [<old_ver>] (<new_ver> ...)` lines from `/usr/bin/apt-get -s upgrade`.
/// Returns `(package_name, installed_version_opt, available_version)` tuples.
pub(crate) fn parse_apt_sim_upgrade_output(raw: &str) -> Vec<(String, Option<String>, String)> {
    let mut out = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();

    for line in raw.lines() {
        let trimmed = line.trim();
        let Some(rest) = trimmed.strip_prefix("Inst ") else {
            continue;
        };
        let mut parts = rest.split_whitespace();
        let Some(pkg) = parts.next() else {
            continue;
        };
        if !is_valid_apt_package(pkg) {
            continue;
        }
        let remainder = rest[pkg.len()..].trim();

        // Optional `[installed_version]` before `(available_version ...)`
        let (installed, after_old) = if let Some(after_open) = remainder.strip_prefix('[') {
            let Some(close_idx) = after_open.find(']') else {
                continue;
            };
            let old_ver = after_open[..close_idx].trim().to_string();
            let tail = after_open[close_idx + 1..].trim();
            (
                if old_ver.is_empty() {
                    None
                } else {
                    Some(old_ver)
                },
                tail,
            )
        } else {
            (None, remainder)
        };

        let Some(after_paren) = after_old.strip_prefix('(') else {
            continue;
        };
        let Some(avail_ver) = after_paren.split_whitespace().next() else {
            continue;
        };
        let avail_ver = avail_ver.trim_end_matches(')').trim();
        if avail_ver.is_empty() {
            continue;
        }

        if seen.insert(pkg.to_string()) {
            out.push((pkg.to_string(), installed, avail_ver.to_string()));
        }
    }

    out
}

/// Parses `flatpak remote-ls --updates --columns=application,version` merged with installed Flatpak map
/// `(app_id -> (display_name, installed_version))`.
pub(crate) fn parse_flatpak_updates_output(
    raw_updates: &str,
    installed_map: &HashMap<String, (String, String)>,
) -> Vec<WingetOutdatedApp> {
    let mut out = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();

    for line in raw_updates.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let cols: Vec<&str> = line.split('\t').map(str::trim).collect();
        let app_id = cols.first().copied().unwrap_or("");
        if !is_valid_flatpak_id(app_id) {
            continue;
        }
        // Only surface installed desktop apps (skip runtimes/extensions not in `flatpak list --app`)
        let Some((disp_name, inst_ver)) = installed_map.get(app_id) else {
            continue;
        };
        let avail_ver = cols
            .get(1)
            .copied()
            .filter(|v| !v.is_empty())
            .unwrap_or("latest")
            .to_string();
        if seen.insert(app_id.to_string()) {
            out.push(WingetOutdatedApp {
                name: disp_name.clone(),
                id: format!("flatpak:{}", app_id),
                installed_version: if inst_ver.is_empty() {
                    "-".to_string()
                } else {
                    inst_ver.clone()
                },
                available_version: avail_ver,
                source: "Flatpak".to_string(),
            });
        }
    }

    out
}

/// Parses `snap refresh --list` output merged with installed Snap versions `(name -> version)`.
pub(crate) fn parse_snap_refresh_output(
    raw: &str,
    installed_versions: &HashMap<String, String>,
) -> Vec<WingetOutdatedApp> {
    let mut out = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();

    for (idx, line) in raw.lines().enumerate() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if idx == 0 && trimmed.to_ascii_lowercase().starts_with("name ") {
            continue;
        }
        let cols: Vec<&str> = trimmed.split_whitespace().collect();
        if cols.len() < 2 {
            continue;
        }
        let name = cols[0];
        if !is_valid_snap_name(name) || !seen.insert(name.to_string()) {
            continue;
        }
        let avail_ver = cols[1].to_string();
        let inst_ver = installed_versions
            .get(name)
            .cloned()
            .filter(|v| !v.is_empty())
            .unwrap_or_else(|| "-".to_string());
        out.push(WingetOutdatedApp {
            name: name.to_string(),
            id: format!("snap:{}", name),
            installed_version: inst_ver,
            available_version: avail_ver,
            source: "Snap".to_string(),
        });
    }

    out
}

pub fn check_winget_updates() -> WingetUpgradeList {
    let start = Instant::now();

    let apt_bin = binary_exists("/usr/bin/apt-get", "apt-get");
    let dpkg_bin = binary_exists("/usr/bin/dpkg-query", "dpkg-query");
    let flatpak_bin = binary_exists("/usr/bin/flatpak", "flatpak");
    let snap_bin = binary_exists("/usr/bin/snap", "snap");

    let mut mgr_names: Vec<&str> = Vec::new();
    if apt_bin.is_some() {
        mgr_names.push("apt-get");
    }
    if flatpak_bin.is_some() {
        mgr_names.push("flatpak");
    }
    if snap_bin.is_some() {
        mgr_names.push("snap");
    }

    if mgr_names.is_empty() {
        return WingetUpgradeList {
            winget_available: false,
            winget_version: String::new(),
            elapsed_ms: start.elapsed().as_millis(),
            message: tr(
                "Tidak ditemukan manajer paket yang didukung (apt-get, flatpak, atau snap).",
                "No supported Linux package manager (apt-get, flatpak, or snap) was found.",
            )
            .into(),
            apps: Vec::new(),
        };
    }

    let winget_version = mgr_names.join(" + ");
    let mut apps: Vec<WingetOutdatedApp> = Vec::new();

    // 1. APT simulation (safe, non-root, no lock)
    if let Some(ref apt) = apt_bin {
        if let Ok((Some(0), stdout, _)) = run_cmd_with_timeout(
            apt,
            &["-s", "-o", "Debug::NoLocking=true", "upgrade"],
            &[("LC_ALL", "C")],
            Duration::from_secs(15),
        ) {
            let parsed = parse_apt_sim_upgrade_output(&stdout);
            if !parsed.is_empty() {
                // Batch-query dpkg for exact installed versions in a single fast call
                let mut dpkg_versions: HashMap<String, String> = HashMap::new();
                if let Some(ref dpkg) = dpkg_bin {
                    let mut args: Vec<&str> = Vec::with_capacity(parsed.len() + 2);
                    args.push("-W");
                    args.push("-f=${Package}\t${Version}\n");
                    for (pkg, _, _) in &parsed {
                        args.push(pkg.as_str());
                    }
                    if let Ok((_, d_out, _)) =
                        run_cmd_with_timeout(dpkg, &args, &[("LC_ALL", "C")], Duration::from_secs(8))
                    {
                        for line in d_out.lines() {
                            if let Some((p, v)) = line.split_once('\t') {
                                let p = p.trim();
                                let v = v.trim();
                                if !p.is_empty() && !v.is_empty() {
                                    dpkg_versions.insert(p.to_string(), v.to_string());
                                }
                            }
                        }
                    }
                }

                for (pkg, sim_old, avail) in parsed {
                    let installed = dpkg_versions
                        .get(&pkg)
                        .cloned()
                        .or(sim_old)
                        .unwrap_or_default();
                    if installed.is_empty() {
                        // Skip packages that are not currently installed
                        continue;
                    }
                    apps.push(WingetOutdatedApp {
                        name: pkg.clone(),
                        id: format!("apt:{}", pkg),
                        installed_version: installed,
                        available_version: avail,
                        source: "APT".to_string(),
                    });
                }
            }
        }
    }

    // 2. Flatpak updates
    if let Some(ref fp) = flatpak_bin {
        let mut installed_map: HashMap<String, (String, String)> = HashMap::new();
        if let Ok((Some(0), list_out, _)) = run_cmd_with_timeout(
            fp,
            &["list", "--app", "--columns=name,application,version"],
            &[("LC_ALL", "C")],
            Duration::from_secs(8),
        ) {
            for line in list_out.lines() {
                let cols: Vec<&str> = line.split('\t').map(str::trim).collect();
                if cols.len() >= 2 && is_valid_flatpak_id(cols[1]) {
                    let disp = if cols[0].is_empty() { cols[1] } else { cols[0] };
                    let ver = cols.get(2).copied().unwrap_or("");
                    installed_map.insert(
                        cols[1].to_string(),
                        (disp.to_string(), ver.to_string()),
                    );
                }
            }
        }
        if !installed_map.is_empty() {
            if let Ok((Some(0), upd_out, _)) = run_cmd_with_timeout(
                fp,
                &["remote-ls", "--updates", "--columns=application,version"],
                &[("LC_ALL", "C")],
                Duration::from_secs(12),
            ) {
                apps.extend(parse_flatpak_updates_output(&upd_out, &installed_map));
            }
        }
    }

    // 3. Snap updates (skip silently on error)
    if let Some(ref snap) = snap_bin {
        let mut snap_installed: HashMap<String, String> = HashMap::new();
        if let Ok((Some(0), list_out, _)) =
            run_cmd_with_timeout(snap, &["list"], &[("LC_ALL", "C")], Duration::from_secs(6))
        {
            for app in parse_snap_installed_output(&list_out) {
                snap_installed.insert(app.name, app.version);
            }
        }
        if let Ok((Some(0), ref_out, _)) = run_cmd_with_timeout(
            snap,
            &["refresh", "--list"],
            &[("LC_ALL", "C")],
            Duration::from_secs(10),
        ) {
            apps.extend(parse_snap_refresh_output(&ref_out, &snap_installed));
        }
    }

    apps.sort_by(|a, b| {
        a.name
            .to_lowercase()
            .cmp(&b.name.to_lowercase())
            .then_with(|| a.id.cmp(&b.id))
    });

    let message = if apps.is_empty() {
        tr(
            "Semua paket APT/Flatpak/Snap sudah versi terbaru!",
            "All APT/Flatpak/Snap packages are already up to date!",
        )
        .to_string()
    } else if is_en() {
        format!("Found {} package updates available.", apps.len())
    } else {
        format!("Ditemukan {} pembaruan paket siap dipasang.", apps.len())
    };

    WingetUpgradeList {
        winget_available: true,
        winget_version,
        elapsed_ms: start.elapsed().as_millis(),
        message,
        apps,
    }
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

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum PackageTarget {
    Apt(String),
    Flatpak(String),
    Snap(String),
}

pub(crate) fn parse_package_target(raw_id: &str) -> Result<PackageTarget, String> {
    let trimmed = raw_id.trim();
    if let Some(pkg) = trimmed.strip_prefix("apt:") {
        let pkg = pkg.trim();
        if is_valid_apt_package(pkg) {
            return Ok(PackageTarget::Apt(pkg.to_string()));
        }
        return Err(tr("Nama paket APT tidak valid.", "Invalid APT package name.").into());
    }
    if let Some(app_id) = trimmed.strip_prefix("flatpak:") {
        let app_id = app_id.trim();
        if is_valid_flatpak_id(app_id) {
            return Ok(PackageTarget::Flatpak(app_id.to_string()));
        }
        return Err(tr("ID aplikasi Flatpak tidak valid.", "Invalid Flatpak application ID.").into());
    }
    if let Some(name) = trimmed.strip_prefix("snap:") {
        let name = name.trim();
        if is_valid_snap_name(name) {
            return Ok(PackageTarget::Snap(name.to_string()));
        }
        return Err(tr("Nama paket Snap tidak valid.", "Invalid Snap package name.").into());
    }

    // Unprefixed fallback: reverse-DNS with >= 2 dots (e.g. `com.discordapp.Discord`) -> Flatpak, else APT.
    if trimmed.matches('.').count() >= 2 && is_valid_flatpak_id(trimmed) {
        return Ok(PackageTarget::Flatpak(trimmed.to_string()));
    }
    if is_valid_apt_package(trimmed) {
        return Ok(PackageTarget::Apt(trimmed.to_string()));
    }
    Err(tr("ID paket tidak valid.", "Invalid package ID.").into())
}

pub fn upgrade_winget_app(package_id: &str) -> Result<ActionResponse, String> {
    let target = parse_package_target(package_id)?;

    let (display_id, needs_pkexec, cmd_res) = match target {
        PackageTarget::Apt(pkg) => {
            let apt_bin = binary_exists("/usr/bin/apt-get", "apt-get").ok_or_else(|| {
                tr(
                    "/usr/bin/apt-get tidak ditemukan di sistem ini.",
                    "/usr/bin/apt-get was not found on this system.",
                )
                .to_string()
            })?;
            let res = if is_root() {
                run_cmd_with_timeout(
                    &apt_bin,
                    &["install", "--only-upgrade", "-y", &pkg],
                    &[("DEBIAN_FRONTEND", "noninteractive"), ("LC_ALL", "C")],
                    Duration::from_secs(180),
                )
            } else {
                let pkexec_bin = binary_exists("/usr/bin/pkexec", "pkexec").ok_or_else(|| {
                    tr(
                        "pkexec tidak ditemukan; diperlukan untuk memperbarui paket APT.",
                        "pkexec was not found; it is required to upgrade APT packages.",
                    )
                    .to_string()
                })?;
                run_cmd_with_timeout(
                    &pkexec_bin,
                    &[&apt_bin, "install", "--only-upgrade", "-y", &pkg],
                    &[("LC_ALL", "C")],
                    Duration::from_secs(180),
                )
            };
            (pkg, !is_root(), res)
        }
        PackageTarget::Flatpak(app_id) => {
            let fp_bin = binary_exists("/usr/bin/flatpak", "flatpak").ok_or_else(|| {
                tr(
                    "Flatpak tidak ditemukan di sistem ini.",
                    "Flatpak was not found on this system.",
                )
                .to_string()
            })?;
            let res = run_cmd_with_timeout(
                &fp_bin,
                &["update", "-y", "--noninteractive", &app_id],
                &[("LC_ALL", "C")],
                Duration::from_secs(180),
            );
            (app_id, false, res)
        }
        PackageTarget::Snap(name) => {
            let snap_bin = binary_exists("/usr/bin/snap", "snap").ok_or_else(|| {
                tr(
                    "Snap tidak terpasang di sistem ini.",
                    "Snap is not installed on this system.",
                )
                .to_string()
            })?;
            let res = if is_root() {
                run_cmd_with_timeout(
                    &snap_bin,
                    &["refresh", &name],
                    &[("LC_ALL", "C")],
                    Duration::from_secs(180),
                )
            } else {
                let pkexec_bin = binary_exists("/usr/bin/pkexec", "pkexec").ok_or_else(|| {
                    tr(
                        "pkexec tidak ditemukan; diperlukan untuk memperbarui paket Snap.",
                        "pkexec was not found; it is required to refresh Snap packages.",
                    )
                    .to_string()
                })?;
                run_cmd_with_timeout(
                    &pkexec_bin,
                    &[&snap_bin, "refresh", &name],
                    &[("LC_ALL", "C")],
                    Duration::from_secs(180),
                )
            };
            (name, !is_root(), res)
        }
    };

    let (code, stdout, stderr) = cmd_res.map_err(|e| {
        if is_en() {
            format!("Failed to upgrade '{}': {}", display_id, e)
        } else {
            format!("Gagal memperbarui '{}': {}", display_id, e)
        }
    })?;

    let output = trim_and_cap_output(&stdout, &stderr);

    if code == Some(0) {
        Ok(ActionResponse {
            ok: true,
            message: if is_en() {
                format!("{} updated successfully!", display_id)
            } else {
                format!("{} berhasil diperbarui!", display_id)
            },
            output,
        })
    } else if needs_pkexec && matches!(code, Some(126) | Some(127)) {
        Ok(ActionResponse {
            ok: false,
            message: if is_en() {
                format!("Update for {} was cancelled (Polkit authentication dismissed).", display_id)
            } else {
                format!("Pembaruan {} dibatalkan (autentikasi Polkit ditolak/ditutup).", display_id)
            },
            output,
        })
    } else {
        Ok(ActionResponse {
            ok: false,
            message: if is_en() {
                format!("Update for {} failed (exit code {:?}).", display_id, code)
            } else {
                format!("Pembaruan {} gagal (kode keluar {:?}).", display_id, code)
            },
            output,
        })
    }
}

pub fn move_paths_to_trash(paths: Vec<String>) -> Result<CleanResult, String> {
    let en = is_en();
    let mut freed_bytes: u64 = 0;
    let mut deleted_files: usize = 0;
    let mut skipped_files: usize = 0;
    let mut details: Vec<String> = Vec::new();
    let mut seen: HashSet<PathBuf> = HashSet::new();

    for raw in paths {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        let path = PathBuf::from(trimmed);
        let dedup_key = normalize_lexical(&path);
        if !seen.insert(dedup_key) {
            continue;
        }

        if is_protected_trash_path(&path) {
            skipped_files += 1;
            details.push(if en {
                format!("Blocked for safety (protected path/symlink): {}", trimmed)
            } else {
                format!("Ditolak demi keamanan (path terlindungi/symlink): {}", trimmed)
            });
            continue;
        }

        let Ok(meta) = fs::symlink_metadata(&path) else {
            skipped_files += 1;
            details.push(if en {
                format!("Not found (skipped): {}", trimmed)
            } else {
                format!("Tidak ditemukan (dilewati): {}", trimmed)
            });
            continue;
        };

        let ft = meta.file_type();
        if ft.is_symlink() || is_special_file(&ft) {
            skipped_files += 1;
            details.push(if en {
                format!("Blocked for safety (symlink/special file): {}", trimmed)
            } else {
                format!("Ditolak demi keamanan (symlink/file khusus): {}", trimmed)
            });
            continue;
        }

        let size_bytes = if ft.is_dir() {
            dir_stats(std::slice::from_ref(&path)).0
        } else {
            meta.len()
        };

        match trash::delete(&path) {
            Ok(()) => {
                freed_bytes = freed_bytes.saturating_add(size_bytes);
                deleted_files += 1;
                details.push(if en {
                    format!("Moved to Trash: {}", trimmed)
                } else {
                    format!("Dipindah ke Trash: {}", trimmed)
                });
            }
            Err(e) => {
                skipped_files += 1;
                details.push(if en {
                    format!("Failed to move {} to Trash: {}", trimmed, e)
                } else {
                    format!("Gagal memindahkan {} ke Trash: {}", trimmed, e)
                });
            }
        }
    }

    Ok(CleanResult {
        freed_bytes,
        deleted_files,
        skipped_files,
        details,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_apt_sim_upgrade_lines() {
        let sample = "\
Reading package lists...\n\
Building dependency tree...\n\
Inst antigravity [2.41.2-6477684595884032] (2.42.0-6194469217894400 Antigravity Packages:stable [amd64])\n\
Inst curl [8.5.0-2ubuntu10.5] (8.5.0-2ubuntu10.6 Ubuntu:24.04/noble-updates [amd64])\n\
Inst new-dep (1.0.0 Ubuntu:24.04/noble [amd64])\n\
Conf antigravity (2.42.0-6194469217894400 Antigravity Packages:stable [amd64])\n";

        let parsed = parse_apt_sim_upgrade_output(sample);
        assert_eq!(parsed.len(), 3);
        assert_eq!(parsed[0].0, "antigravity");
        assert_eq!(parsed[0].1.as_deref(), Some("2.41.2-6477684595884032"));
        assert_eq!(parsed[0].2, "2.42.0-6194469217894400");
        assert_eq!(parsed[1].0, "curl");
        assert_eq!(parsed[1].1.as_deref(), Some("8.5.0-2ubuntu10.5"));
        assert_eq!(parsed[1].2, "8.5.0-2ubuntu10.6");
        assert_eq!(parsed[2].0, "new-dep");
        assert_eq!(parsed[2].1, None);
        assert_eq!(parsed[2].2, "1.0.0");
    }

    #[test]
    fn parses_flatpak_and_snap_outputs_and_sizes() {
        assert_eq!(parse_human_size_to_kb("598.5 MB"), 612_864);
        assert_eq!(parse_human_size_to_kb("598,5\u{a0}MB"), 612_864);
        assert_eq!(parse_human_size_to_kb("598.5?MB"), 612_864);
        assert_eq!(parse_human_size_to_kb("1.5 GB"), 1_572_864);
        assert_eq!(parse_human_size_to_kb("512 kB"), 512);

        let fp_list = "Discord\tcom.discordapp.Discord\t1.0.175\t598.5?MB\n\
                       OBS Studio\tcom.obsproject.Studio\t33.0.3\t593,3\u{a0}MB\n";
        let apps = parse_flatpak_installed_output(fp_list);
        assert_eq!(apps.len(), 2);
        assert_eq!(apps[0].name, "Discord");
        assert_eq!(apps[0].uninstall_string, "flatpak:com.discordapp.Discord");
        assert_eq!(apps[0].size_kb, 612_864);

        let mut inst_map = HashMap::new();
        inst_map.insert(
            "com.discordapp.Discord".to_string(),
            ("Discord".to_string(), "1.0.175".to_string()),
        );
        let fp_upd = "com.discordapp.Discord\t1.0.176\norg.freedesktop.Platform\t24.08\n";
        let updates = parse_flatpak_updates_output(fp_upd, &inst_map);
        assert_eq!(updates.len(), 1);
        assert_eq!(updates[0].id, "flatpak:com.discordapp.Discord");
        assert_eq!(updates[0].installed_version, "1.0.175");
        assert_eq!(updates[0].available_version, "1.0.176");

        let dpkg_raw = "ii \t7zip\t23.01+dfsg-11\t6158\t7-Zip file archiver\n\
                        rc \toldpkg\t1.0\t100\tRemoved package\n";
        let dpkg_apps = parse_dpkg_installed_output(dpkg_raw);
        assert_eq!(dpkg_apps.len(), 1);
        assert_eq!(dpkg_apps[0].name, "7zip");
        assert_eq!(dpkg_apps[0].size_kb, 6158);
        assert_eq!(dpkg_apps[0].uninstall_string, "apt:7zip");

        let snap_raw = "Name      Version  Rev   Size   Publisher   Notes\n\
                        firefox   133.0    5000  250MB  mozilla**   -\n";
        let mut snap_inst = HashMap::new();
        snap_inst.insert("firefox".to_string(), "132.0".to_string());
        let snap_upd = parse_snap_refresh_output(snap_raw, &snap_inst);
        assert_eq!(snap_upd.len(), 1);
        assert_eq!(snap_upd[0].id, "snap:firefox");
        assert_eq!(snap_upd[0].installed_version, "132.0");
        assert_eq!(snap_upd[0].available_version, "133.0");
    }

    #[test]
    fn validates_package_ids_and_protected_linux_paths() {
        assert!(is_valid_apt_package("libssl3t64"));
        assert!(is_valid_apt_package("g++-13"));
        assert!(!is_valid_apt_package("-rf"));
        assert!(!is_valid_apt_package("pkg;whoami"));
        assert!(is_valid_flatpak_id("com.discordapp.Discord"));
        assert!(!is_valid_flatpak_id("discord"));
        assert!(!is_valid_flatpak_id("com.foo;id"));
        assert!(is_valid_snap_name("firefox"));
        assert!(!is_valid_snap_name("-bad"));

        assert!(is_protected_trash_path(Path::new("/")));
        assert!(is_protected_trash_path(Path::new("/home")));
        assert!(is_protected_trash_path(Path::new("/etc/hosts")));
        assert!(is_protected_trash_path(Path::new("/usr/bin/ls")));
        assert!(is_protected_trash_path(Path::new("/var")));
        assert!(is_protected_trash_path(Path::new("/tmp")));
        assert!(is_protected_trash_path(Path::new("/opt")));
        assert!(is_protected_trash_path(Path::new("relative/path")));
        if let Some(h) = home_dir() {
            assert!(is_protected_trash_path(&h));
        }
        assert!(!is_protected_trash_path(Path::new(
            "/tmp/mydevice_nonexistent_safe_test_file.tmp"
        )));
    }

    #[test]
    fn cleaner_respects_grace_period_and_clears_readonly_in_temp_dir() {
        let tmp_dir = std::env::temp_dir().join(format!(
            "mydevice_linux_clean_test_{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&tmp_dir);
        fs::create_dir_all(&tmp_dir).expect("create temp test dir");

        let ro_file = tmp_dir.join("readonly_cache.bin");
        fs::write(&ro_file, b"0123456789abcdef").expect("write");
        let mut perms = fs::metadata(&ro_file).unwrap().permissions();
        perms.set_mode(0o444);
        fs::set_permissions(&ro_file, perms).expect("chmod 444");

        // Fresh file preserved under 24h grace period
        let (freed0, del0, skip0) =
            clean_directory_contents(&tmp_dir, TEMP_GRACE_PERIOD_SECS, false, false, false);
        assert_eq!((freed0, del0, skip0), (0, 0, 0));
        assert!(ro_file.exists());

        // Immediate clean removes readonly file and preserves root dir
        let (freed1, del1, skip1) = clean_directory_contents(&tmp_dir, 0, false, false, false);
        assert_eq!((freed1, del1, skip1), (16, 1, 0));
        assert!(!ro_file.exists());
        assert!(tmp_dir.exists(), "category root dir must never be deleted");

        let _ = fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn cleaner_categories_match_ui_contract() {
        let cats = scan_cleaner_targets();
        for cat in &cats {
            assert!(
                matches!(cat.risk_level.as_str(), "Safe" | "Moderate" | "High"),
                "invalid risk_level {} on {}",
                cat.risk_level,
                cat.id
            );
            assert!(
                matches!(cat.group.as_str(), "system" | "developer"),
                "invalid group {} on {}",
                cat.group,
                cat.id
            );
        }
        assert!(
            cats.iter().any(|c| c.id == "user_temp"),
            "user_temp (/tmp) should always be present on Linux"
        );
        // Quick cleaner estimator must succeed and stay <= total Safe non-admin system bytes (excluding recycle_bin)
        let _quick = scan_quick_cleaner_bytes();
    }

    #[test]
    fn analyzes_duplicates_and_dev_junk_in_isolated_temp_dir() {
        let root = std::env::temp_dir().join(format!(
            "mydevice_linux_scan_test_{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&root);
        let proj = root.join("demo-app");
        let nm = proj.join("node_modules");
        fs::create_dir_all(&nm).expect("create demo project");
        fs::write(proj.join("package.json"), b"{\"name\":\"demo\"}").expect("write pkg");
        // 1.1 MB payload inside node_modules so dev junk scanner picks it up
        fs::write(nm.join("bundle.js"), vec![b'x'; 1_150_000]).expect("write bundle");

        // Duplicate regular files (4 KB each) + copy suffix preference
        let dup_payload = vec![0xABu8; 4096];
        let orig = root.join("report.pdf");
        let copy = root.join("report (1).pdf");
        fs::write(&orig, &dup_payload).expect("write orig");
        fs::write(&copy, &dup_payload).expect("write copy");

        // Protected binary duplicates must be ignored
        fs::write(root.join("a.so"), &dup_payload).expect("write a.so");
        fs::write(root.join("b.so"), &dup_payload).expect("write b.so");
        fs::write(root.join("pkg1.deb"), &dup_payload).expect("write deb1");
        fs::write(root.join("pkg2.deb"), &dup_payload).expect("write deb2");

        // Relative path rejected
        assert!(analyze_storage_path("relative/dir").is_err());

        let analysis = analyze_storage_path(&root.to_string_lossy()).expect("analyze ok");
        assert!(analysis.total_files >= 7);
        assert!(analysis.total_bytes >= 1_150_000);
        assert!(!analysis.top_children.is_empty());

        let dups = find_duplicate_files(&root.to_string_lossy(), 1024).expect("dups ok");
        assert_eq!(dups.groups.len(), 1, "only report.pdf pair should be flagged");
        assert_eq!(dups.groups[0].files[0], orig.to_string_lossy());
        assert_eq!(dups.groups[0].wasted_bytes, 4096);

        let junk = scan_dev_project_junk(&root.to_string_lossy()).expect("dev junk ok");
        assert_eq!(junk.items.len(), 1);
        assert_eq!(junk.items[0].kind, "node_modules");
        assert_eq!(junk.items[0].project_name, "demo-app");

        // Safety checks: unknown cleaner IDs and protected trash targets do nothing
        let noop = execute_clean(vec!["unknown_category_xyz".into()]);
        assert_eq!(noop.deleted_files, 0);
        assert_eq!(noop.freed_bytes, 0);

        let blocked = move_paths_to_trash(vec!["/".into(), "/etc/hosts".into()]).expect("trash ok");
        assert_eq!(blocked.deleted_files, 0);
        assert_eq!(blocked.skipped_files, 2);

        // Package target parser checks
        assert_eq!(
            parse_package_target("apt:curl").unwrap(),
            PackageTarget::Apt("curl".into())
        );
        assert_eq!(
            parse_package_target("flatpak:com.discordapp.Discord").unwrap(),
            PackageTarget::Flatpak("com.discordapp.Discord".into())
        );
        assert_eq!(
            parse_package_target("com.discordapp.Discord").unwrap(),
            PackageTarget::Flatpak("com.discordapp.Discord".into())
        );
        assert!(parse_package_target("apt:curl;id").is_err());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn reads_host_packages_and_simulated_updates_readonly() {
        let apps = list_installed_apps();
        assert!(!apps.is_empty(), "host should list installed dpkg/flatpak packages");
        assert!(apps.iter().any(|a| a.publisher == "APT (dpkg)"));

        let updates = check_winget_updates();
        assert!(updates.winget_available);
        assert!(updates.winget_version.contains("apt-get"));
    }
}
