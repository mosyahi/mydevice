//! Linux (stub skeleton) implementation of the storage & cleanup backend.
//! The Windows implementation lives in `storage.rs`.

use crate::models::{
    ActionResponse, CleanResult, CleanerCategory, DevJunkScanResult, DuplicateScanResult,
    InstalledApp, StorageAnalysis, WingetUpgradeList,
};

pub fn scan_cleaner_targets() -> Vec<CleanerCategory> {
    Vec::new()
}

pub fn scan_quick_cleaner_bytes() -> u64 {
    0
}

pub fn execute_clean(_category_ids: Vec<String>) -> CleanResult {
    CleanResult {
        freed_bytes: 0,
        deleted_files: 0,
        skipped_files: 0,
        details: Vec::new(),
    }
}

pub fn analyze_storage_path(_root_str: &str) -> Result<StorageAnalysis, String> {
    Err("Belum diimplementasikan di Linux.".into())
}

pub fn find_duplicate_files(
    _root_str: &str,
    _min_size_bytes: u64,
) -> Result<DuplicateScanResult, String> {
    Err("Belum diimplementasikan di Linux.".into())
}

pub fn scan_dev_project_junk(_root_str: &str) -> Result<DevJunkScanResult, String> {
    Err("Belum diimplementasikan di Linux.".into())
}

pub fn list_installed_apps() -> Vec<InstalledApp> {
    Vec::new()
}

pub fn launch_uninstaller(_uninstall_string: &str) -> Result<String, String> {
    Err("Belum diimplementasikan di Linux.".into())
}

pub fn check_winget_updates() -> WingetUpgradeList {
    WingetUpgradeList {
        winget_available: false,
        winget_version: String::new(),
        elapsed_ms: 0,
        message: "Belum diimplementasikan di Linux.".into(),
        apps: Vec::new(),
    }
}

pub fn upgrade_winget_app(_package_id: &str) -> Result<ActionResponse, String> {
    Err("Belum diimplementasikan di Linux.".into())
}

pub fn move_paths_to_trash(_paths: Vec<String>) -> Result<CleanResult, String> {
    Err("Belum diimplementasikan di Linux.".into())
}
