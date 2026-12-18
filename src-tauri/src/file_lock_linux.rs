//! Linux (stub skeleton) implementation of the file lock detector.
//! The Windows implementation lives in `file_lock.rs`.

use crate::models::FileLockReport;

pub fn find_file_locks(target_path: &str) -> Result<FileLockReport, String> {
    Ok(FileLockReport {
        target_path: target_path.to_string(),
        is_dir: false,
        scanned_files: 0,
        truncated: false,
        elapsed_ms: 0,
        lockers: Vec::new(),
    })
}
