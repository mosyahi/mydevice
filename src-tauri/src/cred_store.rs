//! Native Windows Credential Manager secret storage (`advapi32.dll`).
//! Stores optional user API keys (e.g. VirusTotal) encrypted per-user by the OS —
//! zero plaintext `localStorage` and zero extra crate dependencies.

use crate::i18n::{is_en, tr};

const VT_CRED_TARGET: &str = "MyDevice:virustotal_api_key";
const MAX_SECRET_BYTES: usize = 512;

fn validate_secret(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(tr(
            "API key tidak boleh kosong.",
            "API key cannot be empty.",
        )
        .into());
    }
    if trimmed.len() > MAX_SECRET_BYTES || !trimmed.bytes().all(|b| b.is_ascii_graphic()) {
        return Err(tr(
            "Format API key tidak valid.",
            "Invalid API key format.",
        )
        .into());
    }
    Ok(trimmed.to_string())
}

#[cfg(windows)]
mod imp {
    use std::ffi::c_void;
    use std::ptr;

    const CRED_TYPE_GENERIC: u32 = 1;
    const CRED_PERSIST_LOCAL_MACHINE: u32 = 2;
    const ERROR_NOT_FOUND: u32 = 1168;

    #[repr(C)]
    struct FileTime {
        dw_low_date_time: u32,
        dw_high_date_time: u32,
    }

    #[repr(C)]
    struct CredentialW {
        flags: u32,
        cred_type: u32,
        target_name: *mut u16,
        comment: *mut u16,
        last_written: FileTime,
        credential_blob_size: u32,
        credential_blob: *mut u8,
        persist: u32,
        attribute_count: u32,
        attributes: *mut c_void,
        target_alias: *mut u16,
        user_name: *mut u16,
    }

    #[link(name = "advapi32")]
    extern "system" {
        fn CredWriteW(credential: *const CredentialW, flags: u32) -> i32;
        fn CredReadW(
            target_name: *const u16,
            cred_type: u32,
            flags: u32,
            credential: *mut *mut CredentialW,
        ) -> i32;
        fn CredDeleteW(target_name: *const u16, cred_type: u32, flags: u32) -> i32;
        fn CredFree(buffer: *mut c_void);
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn GetLastError() -> u32;
    }

    fn to_wide_null(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    pub fn write_generic_secret(target: &str, secret: &str) -> Result<(), u32> {
        let mut target_w = to_wide_null(target);
        let mut user_w = to_wide_null("MyDevice");
        let mut blob = secret.as_bytes().to_vec();

        let cred = CredentialW {
            flags: 0,
            cred_type: CRED_TYPE_GENERIC,
            target_name: target_w.as_mut_ptr(),
            comment: ptr::null_mut(),
            last_written: FileTime {
                dw_low_date_time: 0,
                dw_high_date_time: 0,
            },
            credential_blob_size: blob.len() as u32,
            credential_blob: blob.as_mut_ptr(),
            persist: CRED_PERSIST_LOCAL_MACHINE,
            attribute_count: 0,
            attributes: ptr::null_mut(),
            target_alias: ptr::null_mut(),
            user_name: user_w.as_mut_ptr(),
        };

        let ok = unsafe { CredWriteW(&cred, 0) };
        if ok != 0 {
            Ok(())
        } else {
            Err(unsafe { GetLastError() })
        }
    }

    pub fn read_generic_secret(target: &str) -> Option<String> {
        let target_w = to_wide_null(target);
        let mut cred_ptr: *mut CredentialW = ptr::null_mut();

        let ok = unsafe { CredReadW(target_w.as_ptr(), CRED_TYPE_GENERIC, 0, &mut cred_ptr) };
        if ok == 0 || cred_ptr.is_null() {
            return None;
        }

        let result = unsafe {
            let cred = &*cred_ptr;
            if cred.credential_blob.is_null() || cred.credential_blob_size == 0 {
                None
            } else {
                let slice =
                    std::slice::from_raw_parts(cred.credential_blob, cred.credential_blob_size as usize);
                String::from_utf8(slice.to_vec())
                    .ok()
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
            }
        };

        unsafe {
            CredFree(cred_ptr.cast::<c_void>());
        }
        result
    }

    pub fn delete_generic_secret(target: &str) -> Result<(), u32> {
        let target_w = to_wide_null(target);
        let ok = unsafe { CredDeleteW(target_w.as_ptr(), CRED_TYPE_GENERIC, 0) };
        if ok != 0 {
            return Ok(());
        }
        let err = unsafe { GetLastError() };
        if err == ERROR_NOT_FOUND {
            Ok(())
        } else {
            Err(err)
        }
    }
}

#[cfg(not(windows))]
mod imp {
    pub fn write_generic_secret(_target: &str, _secret: &str) -> Result<(), u32> {
        Err(1)
    }

    pub fn read_generic_secret(_target: &str) -> Option<String> {
        None
    }

    pub fn delete_generic_secret(_target: &str) -> Result<(), u32> {
        Ok(())
    }
}

pub fn save_vt_api_key(key: &str) -> Result<String, String> {
    let clean = validate_secret(key)?;
    imp::write_generic_secret(VT_CRED_TARGET, &clean).map_err(|code| {
        if is_en() {
            format!(
                "Failed to save API key to Windows Credential Manager (code {}).",
                code
            )
        } else {
            format!(
                "Gagal menyimpan API key ke Windows Credential Manager (kode {}).",
                code
            )
        }
    })?;
    Ok(tr(
        "VirusTotal API key disimpan aman di Windows Credential Manager.",
        "VirusTotal API key saved securely in Windows Credential Manager.",
    )
    .into())
}

pub fn read_vt_api_key() -> Option<String> {
    imp::read_generic_secret(VT_CRED_TARGET)
}

pub fn has_vt_api_key() -> bool {
    read_vt_api_key().is_some()
}

pub fn clear_vt_api_key() -> Result<String, String> {
    imp::delete_generic_secret(VT_CRED_TARGET).map_err(|code| {
        if is_en() {
            format!(
                "Failed to remove API key from Windows Credential Manager (code {}).",
                code
            )
        } else {
            format!(
                "Gagal menghapus API key dari Windows Credential Manager (kode {}).",
                code
            )
        }
    })?;
    Ok(tr(
        "VirusTotal API key dihapus dari Windows Credential Manager.",
        "VirusTotal API key removed from Windows Credential Manager.",
    )
    .into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_secret_input_strictly() {
        assert_eq!(validate_secret("  abc123  ").unwrap(), "abc123");
        assert!(validate_secret("   ").is_err());
        assert!(validate_secret("abc\n123").is_err());
        assert!(validate_secret("abc 123").is_err());
        assert!(validate_secret("abcé123").is_err());
        assert!(validate_secret(&"a".repeat(MAX_SECRET_BYTES + 1)).is_err());
    }

    #[cfg(windows)]
    #[test]
    fn roundtrips_credential_in_windows_credential_manager() {
        let target = format!("MyDevice:test_cred_{}", std::process::id());
        let secret = "vt-test-secret-0123456789abcdef";

        let _ = imp::delete_generic_secret(&target);
        assert!(imp::read_generic_secret(&target).is_none());

        imp::write_generic_secret(&target, secret).expect("CredWriteW should succeed");
        assert_eq!(imp::read_generic_secret(&target).as_deref(), Some(secret));

        imp::delete_generic_secret(&target).expect("CredDeleteW should succeed");
        assert!(imp::read_generic_secret(&target).is_none());

        // Deleting a non-existent entry should be idempotent (ERROR_NOT_FOUND -> Ok)
        imp::delete_generic_secret(&target).expect("idempotent delete should succeed");
    }
}
