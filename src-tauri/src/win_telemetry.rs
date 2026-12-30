//! Native Windows Win32 & PDH telemetry — zero PowerShell spawning, sub-millisecond overhead.

#[derive(Debug, Clone, Default)]
pub struct NativeMemoryCounters {
    pub total_physical_bytes: u64,
    pub available_physical_bytes: u64,
    pub used_physical_bytes: u64,
    pub standby_cache_bytes: u64,
    pub free_bytes: u64,
    pub commit_total_bytes: u64,
    pub commit_limit_bytes: u64,
    pub kernel_paged_bytes: u64,
    pub kernel_nonpaged_bytes: u64,
}

#[derive(Debug, Clone, Default)]
pub struct NativeBatteryLiveState {
    pub ac_on_line: bool,
    pub battery_present: bool,
    pub charging: bool,
    pub discharging: bool,
    pub max_capacity_mwh: u64,
    pub remaining_capacity_mwh: u64,
    pub rate_mw: i32,
    pub charge_percent: u8,
}

#[derive(Debug, Clone)]
pub struct NativeWalkFile {
    pub path: std::path::PathBuf,
    pub size: u64,
}

#[cfg(windows)]
mod imp {
    use super::NativeMemoryCounters;
    use crate::i18n::{is_en, tr};
    use crate::models::BatteryQuickInfo;
    use std::collections::HashMap;
    use std::ffi::c_void;
    use std::ptr;
    use winreg::enums::HKEY_LOCAL_MACHINE;
    use winreg::RegKey;

    // -------------------------------------------------------------------------
    // 1. Native Battery Status via kernel32!GetSystemPowerStatus
    // -------------------------------------------------------------------------

    #[repr(C)]
    #[derive(Default)]
    struct SystemPowerStatus {
        ac_line_status: u8,
        battery_flag: u8,
        battery_life_percent: u8,
        system_status_flag: u8,
        battery_life_time: u32,
        battery_full_life_time: u32,
    }

    #[repr(C)]
    #[derive(Default)]
    struct IoCounters {
        read_operation_count: u64,
        write_operation_count: u64,
        other_operation_count: u64,
        read_transfer_count: u64,
        write_transfer_count: u64,
        other_transfer_count: u64,
    }

    #[repr(C)]
    struct ProcessEntry32W {
        dw_size: u32,
        cnt_usage: u32,
        th32_process_id: u32,
        th32_default_heap_id: usize,
        th32_module_id: u32,
        cnt_threads: u32,
        th32_parent_process_id: u32,
        pc_pri_class_base: i32,
        dw_flags: u32,
        sz_exe_file: [u16; 260],
    }

    const TH32CS_SNAPPROCESS: u32 = 0x0000_0002;
    const INVALID_HANDLE_VALUE: *mut c_void = -1isize as *mut c_void;
    const SW_SHOWNORMAL: i32 = 1;
    const PROCESS_SET_QUOTA: u32 = 0x0100;
    const PROCESS_QUERY_LIMITED_INFORMATION: u32 = 0x1000;

    #[repr(C)]
    #[derive(Default)]
    struct PerformanceInformation {
        cb: u32,
        commit_total: usize,
        commit_limit: usize,
        commit_peak: usize,
        physical_total: usize,
        physical_available: usize,
        system_cache: usize,
        kernel_total: usize,
        kernel_paged: usize,
        kernel_nonpaged: usize,
        page_size: usize,
        handle_count: u32,
        process_count: u32,
        thread_count: u32,
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn GetSystemPowerStatus(lp_system_power_status: *mut SystemPowerStatus) -> i32;
        fn OpenProcess(dw_desired_access: u32, b_inherit_handle: i32, dw_process_id: u32) -> *mut c_void;
        fn K32EmptyWorkingSet(h_process: *mut c_void) -> i32;
        fn K32GetPerformanceInfo(
            p_performance_information: *mut PerformanceInformation,
            cb: u32,
        ) -> i32;
        fn GetProcessIoCounters(h_process: *mut c_void, lp_io_counters: *mut IoCounters) -> i32;
        fn CreateToolhelp32Snapshot(dw_flags: u32, th32_process_id: u32) -> *mut c_void;
        fn Process32FirstW(h_snapshot: *mut c_void, lppe: *mut ProcessEntry32W) -> i32;
        fn Process32NextW(h_snapshot: *mut c_void, lppe: *mut ProcessEntry32W) -> i32;
        fn GetCurrentProcess() -> *mut c_void;
        fn GetLastError() -> u32;
        fn SetLastError(dw_err_code: u32);
        fn CloseHandle(h_object: *mut c_void) -> i32;
        fn CreateFileW(
            lp_file_name: *const u16,
            dw_desired_access: u32,
            dw_share_mode: u32,
            lp_security_attributes: *mut c_void,
            dw_creation_disposition: u32,
            dw_flags_and_attributes: u32,
            h_template_file: *mut c_void,
        ) -> *mut c_void;
        fn DeviceIoControl(
            h_device: *mut c_void,
            dw_io_control_code: u32,
            lp_in_buffer: *mut c_void,
            n_in_buffer_size: u32,
            lp_out_buffer: *mut c_void,
            n_out_buffer_size: u32,
            lp_bytes_returned: *mut u32,
            lp_overlapped: *mut c_void,
        ) -> i32;
    }

    const TOKEN_QUERY: u32 = 0x0008;
    const TOKEN_ELEVATION_CLASS: u32 = 20;

    #[repr(C)]
    struct TokenElevation {
        token_is_elevated: u32,
    }

    #[link(name = "advapi32")]
    extern "system" {
        fn OpenProcessToken(
            process_handle: *mut c_void,
            desired_access: u32,
            token_handle: *mut *mut c_void,
        ) -> i32;
        fn GetTokenInformation(
            token_handle: *mut c_void,
            token_information_class: u32,
            token_information: *mut c_void,
            token_information_length: u32,
            return_length: *mut u32,
        ) -> i32;
    }

    const COINIT_APARTMENTTHREADED: u32 = 0x2;
    const COINIT_DISABLE_OLE1DDE: u32 = 0x4;

    #[link(name = "ole32")]
    extern "system" {
        fn CoInitializeEx(pv_reserved: *mut c_void, dw_co_init: u32) -> i32;
        fn CoUninitialize();
    }

    #[repr(C)]
    struct ShQueryRbInfo {
        cb_size: u32,
        i64_size: i64,
        i64_num_items: i64,
    }

    const SHERB_NOCONFIRMATION: u32 = 0x0000_0001;
    const SHERB_NOPROGRESSUI: u32 = 0x0000_0002;
    const SHERB_NOSOUND: u32 = 0x0000_0004;

    #[link(name = "shell32")]
    extern "system" {
        fn ShellExecuteW(
            hwnd: *mut c_void,
            lp_operation: *const u16,
            lp_file: *const u16,
            lp_parameters: *const u16,
            lp_directory: *const u16,
            n_show_cmd: i32,
        ) -> isize;
        fn SHQueryRecycleBinW(psz_root_path: *const u16, p_sh_query_rb_info: *mut ShQueryRbInfo) -> i32;
        fn SHEmptyRecycleBinW(hwnd: *mut c_void, psz_root_path: *const u16, dw_flags: u32) -> i32;
    }

    /// Native Win32 elevation check (works even when LanmanServer service is disabled; zero subprocesses).
    pub fn is_process_elevated_native() -> bool {
        unsafe {
            let mut token: *mut c_void = ptr::null_mut();
            if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) == 0 || token.is_null() {
                return false;
            }
            let mut elev = TokenElevation { token_is_elevated: 0 };
            let mut ret_len: u32 = 0;
            let ok = GetTokenInformation(
                token,
                TOKEN_ELEVATION_CLASS,
                (&mut elev as *mut TokenElevation).cast::<c_void>(),
                std::mem::size_of::<TokenElevation>() as u32,
                &mut ret_len,
            );
            CloseHandle(token);
            ok != 0 && elev.token_is_elevated != 0
        }
    }

    /// Queries physical RAM, standby cache, commit charge, and kernel pool counters natively (< 0.1ms).
    pub fn get_memory_counters_native() -> Option<NativeMemoryCounters> {
        let mut info = PerformanceInformation {
            cb: std::mem::size_of::<PerformanceInformation>() as u32,
            ..Default::default()
        };
        let ok = unsafe { K32GetPerformanceInfo(&mut info, info.cb) };
        if ok == 0 || info.page_size == 0 {
            return None;
        }
        let ps = info.page_size as u64;
        let total = (info.physical_total as u64).saturating_mul(ps);
        let avail = (info.physical_available as u64).saturating_mul(ps);
        let used = total.saturating_sub(avail);
        let standby = (info.system_cache as u64).saturating_mul(ps).min(avail);
        let free = avail.saturating_sub(standby);
        let commit_total = (info.commit_total as u64).saturating_mul(ps);
        let commit_limit = (info.commit_limit as u64).saturating_mul(ps);
        let kernel_paged = (info.kernel_paged as u64).saturating_mul(ps);
        let kernel_nonpaged = (info.kernel_nonpaged as u64).saturating_mul(ps);
        Some(NativeMemoryCounters {
            total_physical_bytes: total,
            available_physical_bytes: avail,
            used_physical_bytes: used,
            standby_cache_bytes: standby,
            free_bytes: free,
            commit_total_bytes: commit_total,
            commit_limit_bytes: commit_limit,
            kernel_paged_bytes: kernel_paged,
            kernel_nonpaged_bytes: kernel_nonpaged,
        })
    }

    /// Queries total Recycle Bin size (including recycled folders!) and item count natively (< 1ms, zero PowerShell).
    pub fn query_recycle_bin_native() -> (u64, u64) {
        let mut info = ShQueryRbInfo {
            cb_size: std::mem::size_of::<ShQueryRbInfo>() as u32,
            i64_size: 0,
            i64_num_items: 0,
        };
        let hr = unsafe { SHQueryRecycleBinW(ptr::null(), &mut info) };
        if hr == 0 {
            (info.i64_size.max(0) as u64, info.i64_num_items.max(0) as u64)
        } else {
            (0, 0)
        }
    }

    /// Empties the Windows Recycle Bin natively on a clean COM STA thread (zero PowerShell).
    pub fn empty_recycle_bin_native() -> Result<(), String> {
        let handle = std::thread::Builder::new()
            .name("mydevice-empty-rb".to_string())
            .spawn(|| unsafe {
                let hr_init = CoInitializeEx(
                    ptr::null_mut(),
                    COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE,
                );
                let hr = SHEmptyRecycleBinW(
                    ptr::null_mut(),
                    ptr::null(),
                    SHERB_NOCONFIRMATION | SHERB_NOPROGRESSUI | SHERB_NOSOUND,
                );
                if hr_init >= 0 {
                    CoUninitialize();
                }
                // S_OK (0) or E_UNEXPECTED (0x8000FFFF when already empty)
                if hr == 0 || hr == -2147418113 {
                    Ok(())
                } else if is_en() {
                    Err(format!("Failed to empty Recycle Bin (HRESULT 0x{:08X}).", hr as u32))
                } else {
                    Err(format!("Gagal mengosongkan Recycle Bin (HRESULT 0x{:08X}).", hr as u32))
                }
            })
            .map_err(|e| {
                if is_en() {
                    format!("Failed to start Recycle Bin thread: {e}")
                } else {
                    format!("Gagal memulai thread Recycle Bin: {e}")
                }
            })?;
        handle
            .join()
            .map_err(|_| {
                tr(
                    "Thread Recycle Bin berhenti mendadak.",
                    "Recycle Bin worker thread terminated unexpectedly.",
                )
                .to_string()
            })?
    }

    fn run_shell_execute_sta(op: &str, file: &str, params: Option<&str>) -> Result<(), (isize, u32)> {
        let op_s = op.to_string();
        let file_s = file.to_string();
        let params_s = params.map(|s| s.to_string());
        let handle = std::thread::Builder::new()
            .name("mydevice-shellexec".to_string())
            .spawn(move || unsafe {
                let hr_init = CoInitializeEx(
                    ptr::null_mut(),
                    COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE,
                );
                let op_w = to_wide_null(&op_s);
                let file_w = to_wide_null(&file_s);
                let params_w = params_s.as_deref().map(to_wide_null);
                let params_ptr = params_w.as_ref().map_or(ptr::null(), |v| v.as_ptr());
                SetLastError(0);
                let res = ShellExecuteW(
                    ptr::null_mut(),
                    op_w.as_ptr(),
                    file_w.as_ptr(),
                    params_ptr,
                    ptr::null(),
                    SW_SHOWNORMAL,
                );
                let err = GetLastError();
                if hr_init >= 0 {
                    CoUninitialize();
                }
                if res > 32 {
                    Ok(())
                } else {
                    Err((res, err))
                }
            })
            .map_err(|_| (0isize, 0u32))?;
        handle.join().unwrap_or(Err((0isize, 0u32)))
    }

    /// Opens a file or executable cleanly via native ShellExecuteW on an isolated COM STA thread.
    pub fn shell_execute_open(target: &str) -> Result<(), String> {
        shell_execute_open_with_args(target, None)
    }

    pub fn shell_execute_open_with_args(target: &str, args: Option<&str>) -> Result<(), String> {
        run_shell_execute_sta("open", target, args).map_err(|(res, err)| {
            if err == 1223 || res == 5 {
                tr(
                    "Permintaan dibatalkan oleh pengguna atau akses ditolak.",
                    "Request cancelled by user or access denied.",
                )
                .into()
            } else if is_en() {
                format!("Failed to open '{}' (ShellExecute code {}).", target, res)
            } else {
                format!("Gagal membuka '{}' (kode ShellExecute {}).", target, res)
            }
        })
    }

    /// Launches an executable elevated via native Windows UAC on an isolated COM STA thread.
    pub fn shell_execute_runas_with_args(exe_path: &str, args: Option<&str>) -> Result<(), String> {
        run_shell_execute_sta("runas", exe_path, args).map_err(|(res, err)| {
            if err == 1223 || res == 5 {
                tr(
                    "Permintaan Administrator dibatalkan oleh pengguna.",
                    "Administrator elevation cancelled by user.",
                )
                .into()
            } else {
                let code = if err != 0 { err as isize } else { res };
                if is_en() {
                    format!("Failed to relaunch as Administrator (code {}).", code)
                } else {
                    format!("Gagal membuka ulang sebagai Administrator (kode {}).", code)
                }
            }
        })
    }

    /// Safely trims working-set memory of MyDevice itself AND all descendant WebView2 processes
    /// (called automatically when hiding to System Tray to slash background RAM footprint).
    pub fn trim_self_and_webview_memory() -> usize {
        let self_pid = std::process::id();
        let mut parent_map: Vec<(u32, u32)> = Vec::new();

        unsafe {
            let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
            if !snap.is_null() && snap != INVALID_HANDLE_VALUE {
                let mut entry: ProcessEntry32W = std::mem::zeroed();
                entry.dw_size = std::mem::size_of::<ProcessEntry32W>() as u32;
                if Process32FirstW(snap, &mut entry) != 0 {
                    loop {
                        parent_map.push((entry.th32_process_id, entry.th32_parent_process_id));
                        if Process32NextW(snap, &mut entry) == 0 {
                            break;
                        }
                    }
                }
                let _ = CloseHandle(snap);
            }
        }

        // BFS to collect self_pid + direct children + grandchildren (WebView2 renderer/GPU/network)
        let mut targets = vec![self_pid];
        let mut idx = 0;
        while idx < targets.len() {
            let cur = targets[idx];
            idx += 1;
            for &(pid, ppid) in &parent_map {
                if ppid == cur && !targets.contains(&pid) {
                    targets.push(pid);
                }
            }
        }

        let mut trimmed = 0usize;
        for pid in targets {
            unsafe {
                let handle = OpenProcess(PROCESS_SET_QUOTA | PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
                if !handle.is_null() {
                    if K32EmptyWorkingSet(handle) != 0 {
                        trimmed += 1;
                    }
                    let _ = CloseHandle(handle);
                }
            }
        }
        trimmed
    }

    /// Reads non-disk I/O transfer bytes (sockets/network/IPC) for a PID without requiring Admin rights.
    pub fn get_process_other_io_bytes(pid: u32) -> Option<u64> {
        if pid <= 4 {
            return None;
        }
        unsafe {
            let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if handle.is_null() {
                return None;
            }
            let mut counters = IoCounters::default();
            let ok = GetProcessIoCounters(handle, &mut counters);
            let _ = CloseHandle(handle);
            if ok != 0 {
                Some(counters.other_transfer_count)
            } else {
                None
            }
        }
    }

    /// Safely trims idle working-set pages of accessible user processes via kernel32!K32EmptyWorkingSet.
    /// Does not terminate or disrupt running applications.
    pub fn trim_working_sets(pids: &[u32]) -> usize {
        let self_pid = std::process::id();
        let mut trimmed = 0usize;
        for &pid in pids {
            if pid <= 4 || pid == self_pid {
                continue;
            }
            unsafe {
                let handle = OpenProcess(PROCESS_SET_QUOTA | PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
                if !handle.is_null() {
                    if K32EmptyWorkingSet(handle) != 0 {
                        trimmed += 1;
                    }
                    let _ = CloseHandle(handle);
                }
            }
        }
        trimmed
    }

    pub fn get_battery_native() -> Option<BatteryQuickInfo> {
        let mut s = SystemPowerStatus::default();
        let ok = unsafe { GetSystemPowerStatus(&mut s) };
        if ok == 0 {
            return None;
        }
        // 128 = No system battery; 255 = Unknown status / unknown percentage
        if (s.battery_flag & 128) != 0 || s.battery_life_percent == 255 {
            return None;
        }

        let percent = s.battery_life_percent.min(100);
        let ac_online = s.ac_line_status == 1;
        let charging_flag = (s.battery_flag & 8) != 0;
        let is_charging = ac_online || charging_flag;

        let status = if charging_flag {
            "Charging".to_string()
        } else if ac_online && percent >= 99 {
            "Full".to_string()
        } else if ac_online {
            "AC Power".to_string()
        } else if (s.battery_flag & 4) != 0 {
            "Critical".to_string()
        } else if (s.battery_flag & 2) != 0 {
            "Low".to_string()
        } else {
            "Battery".to_string()
        };

        let estimated_minutes = if !is_charging && s.battery_life_time != u32::MAX && s.battery_life_time > 0 {
            Some(s.battery_life_time / 60)
        } else {
            None
        };

        Some(BatteryQuickInfo {
            percent,
            status,
            is_charging,
            estimated_minutes,
        })
    }

    // -------------------------------------------------------------------------
    // 2. Native 64-bit GPU Adapter Name & Total VRAM via Windows Display Registry
    //    (Avoids 32-bit WMI AdapterRAM overflow and avoids spawning PowerShell)
    // -------------------------------------------------------------------------

    fn parse_reg_u64(raw: &[u8]) -> Option<u64> {
        if raw.len() >= 8 {
            let arr: [u8; 8] = raw[..8].try_into().ok()?;
            Some(u64::from_le_bytes(arr))
        } else if raw.len() >= 4 {
            let arr: [u8; 4] = raw[..4].try_into().ok()?;
            Some(u32::from_le_bytes(arr) as u64)
        } else {
            None
        }
    }

    pub fn get_gpu_adapter_static() -> Option<(String, Option<u64>)> {
        let hklm = RegKey::predef(HKEY_LOCAL_MACHINE);
        let class_key = hklm
            .open_subkey(r"SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}")
            .ok()?;

        let mut best_name = String::new();
        let mut best_mem_bytes: u64 = 0;

        for sub_name in class_key.enum_keys().flatten() {
            if !sub_name.starts_with("00") {
                continue;
            }
            let Ok(sub) = class_key.open_subkey(&sub_name) else {
                continue;
            };
            let desc: String = match sub.get_value("DriverDesc") {
                Ok(v) => v,
                Err(_) => continue,
            };
            let desc = desc.trim().to_string();
            if desc.is_empty() {
                continue;
            }

            let mem_bytes = sub
                .get_raw_value("HardwareInformation.qwMemorySize")
                .ok()
                .and_then(|v| parse_reg_u64(&v.bytes))
                .or_else(|| {
                    sub.get_raw_value("HardwareInformation.MemorySize")
                        .ok()
                        .and_then(|v| parse_reg_u64(&v.bytes))
                })
                .unwrap_or(0);

            if mem_bytes > best_mem_bytes || best_name.is_empty() {
                best_mem_bytes = mem_bytes;
                best_name = desc;
            }
        }

        if best_name.is_empty() {
            return None;
        }

        let vram_mb = if best_mem_bytes > 0 {
            Some(best_mem_bytes.saturating_add(524_288) / 1_048_576)
        } else {
            None
        };

        Some((best_name, vram_mb))
    }

    pub fn get_all_gpu_registry_vram_mb() -> std::collections::HashMap<String, u64> {
        let mut map = std::collections::HashMap::new();
        let hklm = RegKey::predef(HKEY_LOCAL_MACHINE);
        let Ok(class_key) = hklm
            .open_subkey(r"SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}")
        else {
            return map;
        };

        for sub_name in class_key.enum_keys().flatten() {
            if !sub_name.starts_with("00") {
                continue;
            }
            let Ok(sub) = class_key.open_subkey(&sub_name) else {
                continue;
            };
            let Ok(desc): Result<String, _> = sub.get_value("DriverDesc") else {
                continue;
            };
            let desc_key = desc.trim().to_ascii_lowercase();
            if desc_key.is_empty() {
                continue;
            }
            let mem_bytes = sub
                .get_raw_value("HardwareInformation.qwMemorySize")
                .ok()
                .and_then(|v| parse_reg_u64(&v.bytes))
                .or_else(|| {
                    sub.get_raw_value("HardwareInformation.MemorySize")
                        .ok()
                        .and_then(|v| parse_reg_u64(&v.bytes))
                })
                .unwrap_or(0);
            if mem_bytes > 0 {
                let vram_mb = mem_bytes.saturating_add(524_288) / 1_048_576;
                let entry = map.entry(desc_key).or_insert(0);
                if vram_mb > *entry {
                    *entry = vram_mb;
                }
            }
        }
        map
    }

    // -------------------------------------------------------------------------
    // 3. Persistent Native PDH Query (pdh.dll) for Physical Disk I/O & GPU
    // -------------------------------------------------------------------------

    const ERROR_SUCCESS: u32 = 0;
    const PDH_MORE_DATA: u32 = 0x8000_07D2;
    const PDH_CSTATUS_VALID_DATA: u32 = 0;
    const PDH_CSTATUS_NEW_DATA: u32 = 1;
    const PDH_FMT_DOUBLE: u32 = 0x0000_0200;
    const PDH_FMT_NOCAP100: u32 = 0x0000_8000;

    #[repr(C)]
    #[derive(Copy, Clone)]
    union PdhFmtCounterValueUnion {
        long_value: i32,
        double_value: f64,
        large_value: i64,
        wide_string_value: *const u16,
    }

    #[repr(C)]
    #[derive(Copy, Clone)]
    struct PdhFmtCounterValue {
        c_status: u32,
        value: PdhFmtCounterValueUnion,
    }

    #[repr(C)]
    #[derive(Copy, Clone)]
    struct PdhFmtCounterValueItemW {
        sz_name: *const u16,
        fmt_value: PdhFmtCounterValue,
    }

    #[link(name = "pdh")]
    extern "system" {
        fn PdhOpenQueryW(
            sz_data_source: *const u16,
            dw_user_data: usize,
            ph_query: *mut *mut c_void,
        ) -> u32;
        fn PdhAddEnglishCounterW(
            h_query: *mut c_void,
            sz_full_counter_path: *const u16,
            dw_user_data: usize,
            ph_counter: *mut *mut c_void,
        ) -> u32;
        fn PdhCollectQueryData(h_query: *mut c_void) -> u32;
        fn PdhGetFormattedCounterValue(
            h_counter: *mut c_void,
            dw_format: u32,
            lpdw_type: *mut u32,
            p_value: *mut PdhFmtCounterValue,
        ) -> u32;
        fn PdhGetFormattedCounterArrayW(
            h_counter: *mut c_void,
            dw_format: u32,
            lpdw_buffer_size: *mut u32,
            lpdw_item_count: *mut u32,
            item_buffer: *mut PdhFmtCounterValueItemW,
        ) -> u32;
        fn PdhCloseQuery(h_query: *mut c_void) -> u32;
    }

    fn to_wide_null(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    unsafe fn wide_ptr_to_string(ptr: *const u16) -> String {
        if ptr.is_null() {
            return String::new();
        }
        let mut len = 0usize;
        while len < 512 && *ptr.add(len) != 0 {
            len += 1;
        }
        let slice = std::slice::from_raw_parts(ptr, len);
        String::from_utf16_lossy(slice)
    }

    fn add_counter(query: *mut c_void, path: &str) -> *mut c_void {
        let wide = to_wide_null(path);
        let mut counter: *mut c_void = ptr::null_mut();
        let status = unsafe { PdhAddEnglishCounterW(query, wide.as_ptr(), 0, &mut counter) };
        if status == ERROR_SUCCESS {
            counter
        } else {
            ptr::null_mut()
        }
    }

    fn read_scalar_double(counter: *mut c_void) -> Option<f64> {
        if counter.is_null() {
            return None;
        }
        let mut val = PdhFmtCounterValue {
            c_status: 0,
            value: PdhFmtCounterValueUnion { double_value: 0.0 },
        };
        let status =
            unsafe { PdhGetFormattedCounterValue(counter, PDH_FMT_DOUBLE, ptr::null_mut(), &mut val) };
        if status == ERROR_SUCCESS
            && (val.c_status == PDH_CSTATUS_VALID_DATA || val.c_status == PDH_CSTATUS_NEW_DATA)
        {
            let d = unsafe { val.value.double_value };
            if d.is_finite() && d >= 0.0 {
                return Some(d);
            }
        }
        None
    }

    fn read_array_doubles(counter: *mut c_void, flags: u32) -> Vec<(String, f64)> {
        if counter.is_null() {
            return Vec::new();
        }
        let mut buf_size: u32 = 0;
        let mut item_count: u32 = 0;
        let status = unsafe {
            PdhGetFormattedCounterArrayW(
                counter,
                flags,
                &mut buf_size,
                &mut item_count,
                ptr::null_mut(),
            )
        };
        if status != PDH_MORE_DATA || buf_size == 0 {
            return Vec::new();
        }

        // Allocate 8-byte aligned backing storage sized for buf_size bytes
        let qwords = (buf_size as usize).div_ceil(8);
        let mut storage: Vec<u64> = vec![0u64; qwords];
        let items_ptr = storage.as_mut_ptr() as *mut PdhFmtCounterValueItemW;

        let status2 = unsafe {
            PdhGetFormattedCounterArrayW(
                counter,
                flags,
                &mut buf_size,
                &mut item_count,
                items_ptr,
            )
        };
        if status2 != ERROR_SUCCESS || item_count == 0 {
            return Vec::new();
        }

        let mut results = Vec::with_capacity(item_count as usize);
        let slice = unsafe { std::slice::from_raw_parts(items_ptr, item_count as usize) };
        for item in slice {
            let st = item.fmt_value.c_status;
            if st == PDH_CSTATUS_VALID_DATA || st == PDH_CSTATUS_NEW_DATA {
                let d = unsafe { item.fmt_value.value.double_value };
                if d.is_finite() && d >= 0.0 {
                    let name = unsafe { wide_ptr_to_string(item.sz_name) };
                    results.push((name, d));
                }
            }
        }
        results
    }

    fn format_thermal_label(raw: &str, idx: usize) -> String {
        let trimmed = raw.trim().trim_start_matches('\\');
        let short = trimmed
            .rsplit('.')
            .next()
            .filter(|s| !s.is_empty())
            .unwrap_or(trimmed);
        if short.is_empty() {
            format!("ACPI Thermal #{}", idx + 1)
        } else {
            format!("ACPI Thermal ({})", short)
        }
    }

    #[derive(Debug, Clone, Default)]
    pub struct PdhSample {
        pub disk_read_bytes_per_sec: Option<u64>,
        pub disk_write_bytes_per_sec: Option<u64>,
        pub gpu_utilization_percent: Option<f32>,
        pub gpu_vram_used_mb: Option<u64>,
        pub thermal_zones_c: Vec<(String, f32)>,
    }

    pub struct PdhTelemetry {
        query: *mut c_void,
        disk_read: *mut c_void,
        disk_write: *mut c_void,
        gpu_util: *mut c_void,
        gpu_vram: *mut c_void,
        thermal_hi: *mut c_void,
        thermal_std: *mut c_void,
    }

    // SAFETY: PdhTelemetry is exclusively accessed through &mut self behind a Mutex<MonitorState>.
    unsafe impl Send for PdhTelemetry {}

    impl PdhTelemetry {
        pub fn new() -> Option<Self> {
            let mut query: *mut c_void = ptr::null_mut();
            let status = unsafe { PdhOpenQueryW(ptr::null(), 0, &mut query) };
            if status != ERROR_SUCCESS || query.is_null() {
                return None;
            }

            let disk_read = add_counter(query, r"\PhysicalDisk(_Total)\Disk Read Bytes/sec");
            let disk_write = add_counter(query, r"\PhysicalDisk(_Total)\Disk Write Bytes/sec");
            let gpu_util = add_counter(query, r"\GPU Engine(*)\Utilization Percentage");
            let gpu_vram = add_counter(query, r"\GPU Adapter Memory(*)\Dedicated Usage");
            let thermal_hi = add_counter(
                query,
                r"\Thermal Zone Information(*)\High Precision Temperature",
            );
            let thermal_std = add_counter(query, r"\Thermal Zone Information(*)\Temperature");

            // Prime baseline sample for rate-based counters
            unsafe {
                let _ = PdhCollectQueryData(query);
            }

            Some(Self {
                query,
                disk_read,
                disk_write,
                gpu_util,
                gpu_vram,
                thermal_hi,
                thermal_std,
            })
        }

        pub fn sample(&mut self) -> PdhSample {
            let status = unsafe { PdhCollectQueryData(self.query) };
            if status != ERROR_SUCCESS {
                return PdhSample::default();
            }

            let disk_read_bytes_per_sec = read_scalar_double(self.disk_read).map(|v| v.round() as u64);
            let disk_write_bytes_per_sec = read_scalar_double(self.disk_write).map(|v| v.round() as u64);

            // Group GPU Engine utilization by engtype_<name>, sum per engine, take max (Task Manager behavior)
            let gpu_entries = read_array_doubles(self.gpu_util, PDH_FMT_DOUBLE | PDH_FMT_NOCAP100);
            let gpu_utilization_percent = if !gpu_entries.is_empty() {
                let mut by_engine: HashMap<String, f64> = HashMap::new();
                for (inst, val) in gpu_entries {
                    let eng = inst
                        .find("engtype_")
                        .map(|idx| {
                            let rest = &inst[idx + 8..];
                            rest.split('_').next().unwrap_or("other").to_string()
                        })
                        .unwrap_or_else(|| "other".to_string());
                    *by_engine.entry(eng).or_insert(0.0) += val;
                }
                by_engine
                    .values()
                    .copied()
                    .fold(None::<f64>, |acc, v| Some(acc.map_or(v, |a| a.max(v))))
                    .map(|m| (m.min(100.0) * 10.0).round() as f32 / 10.0)
            } else {
                None
            };

            // Sum dedicated GPU adapter memory across adapters
            let mem_entries = read_array_doubles(self.gpu_vram, PDH_FMT_DOUBLE);
            let gpu_vram_used_mb = if !mem_entries.is_empty() {
                let total_bytes: f64 = mem_entries.iter().map(|(_, v)| *v).sum();
                Some((total_bytes / 1_048_576.0).round() as u64)
            } else {
                None
            };

            // Native Windows ACPI Thermal Zones via PDH (works without Administrator privileges!)
            let mut thermal_zones_c: Vec<(String, f32)> = Vec::new();
            let hi_entries = read_array_doubles(self.thermal_hi, PDH_FMT_DOUBLE);
            for (idx, (inst, raw)) in hi_entries.into_iter().enumerate() {
                let c = if raw > 1000.0 {
                    (raw / 10.0) - 273.15
                } else {
                    raw - 273.15
                };
                if (5.0..=125.0).contains(&c) {
                    let rounded = ((c * 10.0).round() / 10.0) as f32;
                    thermal_zones_c.push((format_thermal_label(&inst, idx), rounded));
                }
            }
            if thermal_zones_c.is_empty() {
                let std_entries = read_array_doubles(self.thermal_std, PDH_FMT_DOUBLE);
                for (idx, (inst, raw)) in std_entries.into_iter().enumerate() {
                    let c = if raw > 1000.0 {
                        (raw / 10.0) - 273.15
                    } else {
                        raw - 273.15
                    };
                    if (5.0..=125.0).contains(&c) {
                        let rounded = ((c * 10.0).round() / 10.0) as f32;
                        thermal_zones_c.push((format_thermal_label(&inst, idx), rounded));
                    }
                }
            }

            PdhSample {
                disk_read_bytes_per_sec,
                disk_write_bytes_per_sec,
                gpu_utilization_percent,
                gpu_vram_used_mb,
                thermal_zones_c,
            }
        }
    }

    impl Drop for PdhTelemetry {
        fn drop(&mut self) {
            if !self.query.is_null() {
                unsafe {
                    let _ = PdhCloseQuery(self.query);
                }
                self.query = ptr::null_mut();
            }
        }
    }

    // -------------------------------------------------------------------------
    // Native Win32 NVMe S.M.A.R.T. Health Log Page (0x02) via IOCTL_STORAGE_QUERY_PROPERTY
    // Recovers Power-On Hours / Temp / Wear on NVMe drives where WMI returns null/0.
    // -------------------------------------------------------------------------

    #[derive(Debug, Clone, Default, PartialEq, Eq)]
    pub struct NvmeSmartFallback {
        pub temperature_c: Option<i32>,
        pub wear_percent: Option<u32>,
        pub power_on_hours: Option<u64>,
        pub media_errors: Option<u64>,
        pub available_spare_percent: Option<u8>,
        pub data_units_read: Option<u64>,
        pub data_units_written: Option<u64>,
        pub unsafe_shutdowns: Option<u64>,
        pub critical_warning: Option<u8>,
        pub available_spare_threshold: Option<u8>,
        pub power_cycles: Option<u64>,
    }

    #[derive(Debug, Clone, Default, PartialEq, Eq)]
    pub struct AtaSmartData {
        pub temperature_c: Option<i32>,
        pub wear_percent: Option<u32>,
        pub power_on_hours: Option<u64>,
        pub power_cycles: Option<u64>,
        pub reallocated_sectors: Option<u64>,
        pub pending_sectors: Option<u64>,
        pub uncorrectable_sectors: Option<u64>,
        pub spin_retry_count: Option<u64>,
        pub total_lbas_written: Option<u64>,
    }

    #[repr(C)]
    #[derive(Clone, Copy, Default)]
    struct StorageProtocolSpecificData {
        protocol_type: u32,
        data_type: u32,
        protocol_data_request_value: u32,
        protocol_data_request_sub_value: u32,
        protocol_data_offset: u32,
        protocol_data_length: u32,
        fixed_protocol_return_data: u32,
        protocol_data_request_sub_value_2: u32,
        protocol_data_request_sub_value_3: u32,
        protocol_data_request_sub_value_4: u32,
    }

    #[repr(C)]
    struct NvmeHealthQueryBuf {
        property_id: u32,
        query_type: u32,
        protocol: StorageProtocolSpecificData,
        log_page: [u8; 512],
    }

    pub fn parse_nvme_health_log_page(log: &[u8]) -> Option<NvmeSmartFallback> {
        if log.len() < 176 {
            return None;
        }
        let critical_warning = Some(log[0]);
        let temp_k = u16::from_le_bytes([log[1], log[2]]) as i32;
        let temperature_c = if (273..=398).contains(&temp_k) {
            Some(temp_k - 273)
        } else {
            None
        };
        let available_spare_percent = if log[3] <= 100 { Some(log[3]) } else { None };
        let available_spare_threshold = if log[4] <= 100 { Some(log[4]) } else { None };
        let data_units_read = Some(u64::from_le_bytes([
            log[32], log[33], log[34], log[35], log[36], log[37], log[38], log[39],
        ]));
        let data_units_written = Some(u64::from_le_bytes([
            log[48], log[49], log[50], log[51], log[52], log[53], log[54], log[55],
        ]));
        let wear_percent = Some(log[5] as u32);
        let power_cycles = Some(u64::from_le_bytes([
            log[112], log[113], log[114], log[115], log[116], log[117], log[118], log[119],
        ]));
        let poh = u64::from_le_bytes([
            log[128], log[129], log[130], log[131], log[132], log[133], log[134], log[135],
        ]);
        let power_on_hours = if poh > 0 { Some(poh) } else { None };
        let unsafe_shutdowns = Some(u64::from_le_bytes([
            log[144], log[145], log[146], log[147], log[148], log[149], log[150], log[151],
        ]));
        let media_errors = Some(u64::from_le_bytes([
            log[160], log[161], log[162], log[163], log[164], log[165], log[166], log[167],
        ]));
        if temperature_c.is_none() && power_on_hours.is_none() && data_units_written == Some(0) {
            return None;
        }
        Some(NvmeSmartFallback {
            temperature_c,
            wear_percent,
            power_on_hours,
            media_errors,
            available_spare_percent,
            data_units_read,
            data_units_written,
            unsafe_shutdowns,
            critical_warning,
            available_spare_threshold,
            power_cycles,
        })
    }

    pub fn parse_ata_smart_vendor_data(buf: &[u8]) -> Option<AtaSmartData> {
        if buf.len() < 362 {
            return None;
        }
        let mut out = AtaSmartData::default();
        let mut found_any = false;
        for i in 0..30 {
            let off = 2 + i * 12;
            let entry = &buf[off..off + 12];
            let id = entry[0];
            if id == 0 {
                continue;
            }
            let current = entry[3];
            let raw_u32 = u32::from_le_bytes([entry[5], entry[6], entry[7], entry[8]]) as u64;
            let raw_u48 = u64::from_le_bytes([
                entry[5], entry[6], entry[7], entry[8], entry[9], entry[10], 0, 0,
            ]);
            match id {
                0x05 => {
                    out.reallocated_sectors = Some(raw_u32);
                    found_any = true;
                }
                0x09 => {
                    if raw_u32 > 0 {
                        out.power_on_hours = Some(raw_u32);
                        found_any = true;
                    }
                }
                0x0A => {
                    out.spin_retry_count = Some(raw_u32);
                    found_any = true;
                }
                0x0C => {
                    out.power_cycles = Some(raw_u32);
                    found_any = true;
                }
                0xBE | 0xC2 => {
                    let t = entry[5] as i32;
                    if (10..=95).contains(&t) {
                        out.temperature_c = Some(t);
                        found_any = true;
                    }
                }
                0xC5 => {
                    out.pending_sectors = Some(raw_u32);
                    found_any = true;
                }
                0xC6 => {
                    out.uncorrectable_sectors = Some(raw_u32);
                    found_any = true;
                }
                0xE7 | 0xCA | 0xB1 => {
                    if out.wear_percent.is_none() && (1..=100).contains(&current) {
                        out.wear_percent = Some((100 - current) as u32);
                        found_any = true;
                    }
                }
                0xF1 => {
                    if raw_u48 > 0 {
                        out.total_lbas_written = Some(raw_u48);
                        found_any = true;
                    }
                }
                _ => {}
            }
        }
        if found_any { Some(out) } else { None }
    }

    pub fn query_ata_smart_native(disk_index: u32) -> Option<AtaSmartData> {
        const GENERIC_READ: u32 = 0x8000_0000;
        const GENERIC_WRITE: u32 = 0x4000_0000;
        const FILE_SHARE_READ: u32 = 0x0000_0001;
        const FILE_SHARE_WRITE: u32 = 0x0000_0002;
        const OPEN_EXISTING: u32 = 3;
        const SMART_RCV_DRIVE_DATA: u32 = 0x0007_C088;

        #[repr(C, packed)]
        #[derive(Clone, Copy)]
        struct IdeRegs {
            features: u8,
            sector_count: u8,
            sector_number: u8,
            cyl_low: u8,
            cyl_high: u8,
            drive_head: u8,
            command: u8,
            reserved: u8,
        }

        #[repr(C, packed)]
        struct SendCmdInParams {
            buffer_size: u32,
            drive_regs: IdeRegs,
            drive_number: u8,
            b_reserved: [u8; 3],
            dw_reserved: [u32; 4],
            buffer: [u8; 1],
        }

        #[repr(C, packed)]
        struct DriverStatus {
            driver_error: u8,
            ide_error: u8,
            b_reserved: [u8; 2],
            dw_reserved: [u32; 2],
        }

        #[repr(C, packed)]
        struct SendCmdOutParams {
            buffer_size: u32,
            driver_status: DriverStatus,
            buffer: [u8; 512],
        }

        let path = format!("\\\\.\\PhysicalDrive{}", disk_index);
        let wide: Vec<u16> = path.encode_utf16().chain(std::iter::once(0)).collect();

        let handle = unsafe {
            let h = CreateFileW(
                wide.as_ptr(),
                GENERIC_READ | GENERIC_WRITE,
                FILE_SHARE_READ | FILE_SHARE_WRITE,
                ptr::null_mut(),
                OPEN_EXISTING,
                0,
                ptr::null_mut(),
            );
            if h != INVALID_HANDLE_VALUE && !h.is_null() {
                h
            } else {
                CreateFileW(
                    wide.as_ptr(),
                    GENERIC_READ,
                    FILE_SHARE_READ | FILE_SHARE_WRITE,
                    ptr::null_mut(),
                    OPEN_EXISTING,
                    0,
                    ptr::null_mut(),
                )
            }
        };

        if handle == INVALID_HANDLE_VALUE || handle.is_null() {
            return None;
        }

        let mut in_params = SendCmdInParams {
            buffer_size: 512,
            drive_regs: IdeRegs {
                features: 0xD0,
                sector_count: 1,
                sector_number: 1,
                cyl_low: 0x4F,
                cyl_high: 0xC2,
                drive_head: 0xA0 | (((disk_index & 1) as u8) << 4),
                command: 0xB0,
                reserved: 0,
            },
            drive_number: (disk_index & 0xFF) as u8,
            b_reserved: [0; 3],
            dw_reserved: [0; 4],
            buffer: [0],
        };

        let mut out_params = SendCmdOutParams {
            buffer_size: 512,
            driver_status: DriverStatus {
                driver_error: 0,
                ide_error: 0,
                b_reserved: [0; 2],
                dw_reserved: [0; 2],
            },
            buffer: [0u8; 512],
        };

        let mut returned: u32 = 0;
        let ok = unsafe {
            DeviceIoControl(
                handle,
                SMART_RCV_DRIVE_DATA,
                (&mut in_params as *mut SendCmdInParams).cast::<c_void>(),
                std::mem::size_of::<SendCmdInParams>() as u32,
                (&mut out_params as *mut SendCmdOutParams).cast::<c_void>(),
                std::mem::size_of::<SendCmdOutParams>() as u32,
                &mut returned,
                ptr::null_mut(),
            )
        };
        unsafe {
            CloseHandle(handle);
        }

        if ok != 0 && returned >= 16 + 362 && out_params.driver_status.driver_error == 0 {
            parse_ata_smart_vendor_data(&out_params.buffer)
        } else {
            None
        }
    }

    pub fn query_nvme_smart_native(disk_index: u32) -> Option<NvmeSmartFallback> {
        const GENERIC_READ: u32 = 0x8000_0000;
        const FILE_SHARE_READ: u32 = 0x0000_0001;
        const FILE_SHARE_WRITE: u32 = 0x0000_0002;
        const OPEN_EXISTING: u32 = 3;
        const IOCTL_STORAGE_QUERY_PROPERTY: u32 = 0x002D_1400;
        const STORAGE_ADAPTER_PROTOCOL_SPECIFIC_PROPERTY: u32 = 49;
        const STORAGE_DEVICE_PROTOCOL_SPECIFIC_PROPERTY: u32 = 50;
        const PROPERTY_STANDARD_QUERY: u32 = 0;
        const PROTOCOL_TYPE_NVME: u32 = 3;
        const NVME_DATA_TYPE_LOG_PAGE: u32 = 2;
        const NVME_LOG_PAGE_HEALTH_INFO: u32 = 2;

        let path = format!("\\\\.\\PhysicalDrive{}", disk_index);
        let wide: Vec<u16> = path.encode_utf16().chain(std::iter::once(0)).collect();

        // Try GENERIC_READ first (required for NVMe passthrough on stornvme.sys when elevated),
        // then fall back to 0 access.
        let handle = unsafe {
            let h = CreateFileW(
                wide.as_ptr(),
                GENERIC_READ,
                FILE_SHARE_READ | FILE_SHARE_WRITE,
                ptr::null_mut(),
                OPEN_EXISTING,
                0,
                ptr::null_mut(),
            );
            if h != INVALID_HANDLE_VALUE && !h.is_null() {
                h
            } else {
                CreateFileW(
                    wide.as_ptr(),
                    0,
                    FILE_SHARE_READ | FILE_SHARE_WRITE,
                    ptr::null_mut(),
                    OPEN_EXISTING,
                    0,
                    ptr::null_mut(),
                )
            }
        };

        if handle == INVALID_HANDLE_VALUE || handle.is_null() {
            return None;
        }

        let mut result: Option<NvmeSmartFallback> = None;
        let proto_size = std::mem::size_of::<StorageProtocolSpecificData>() as u32;

        for prop_id in [
            STORAGE_ADAPTER_PROTOCOL_SPECIFIC_PROPERTY,
            STORAGE_DEVICE_PROTOCOL_SPECIFIC_PROPERTY,
        ] {
            let mut buf = NvmeHealthQueryBuf {
                property_id: prop_id,
                query_type: PROPERTY_STANDARD_QUERY,
                protocol: StorageProtocolSpecificData {
                    protocol_type: PROTOCOL_TYPE_NVME,
                    data_type: NVME_DATA_TYPE_LOG_PAGE,
                    protocol_data_request_value: NVME_LOG_PAGE_HEALTH_INFO,
                    protocol_data_request_sub_value: 0,
                    protocol_data_offset: proto_size,
                    protocol_data_length: 512,
                    fixed_protocol_return_data: 0,
                    protocol_data_request_sub_value_2: 0,
                    protocol_data_request_sub_value_3: 0,
                    protocol_data_request_sub_value_4: 0,
                },
                log_page: [0u8; 512],
            };
            let buf_size = std::mem::size_of::<NvmeHealthQueryBuf>() as u32;
            let mut returned: u32 = 0;
            let buf_ptr = (&mut buf as *mut NvmeHealthQueryBuf).cast::<c_void>();

            let ok = unsafe {
                DeviceIoControl(
                    handle,
                    IOCTL_STORAGE_QUERY_PROPERTY,
                    buf_ptr,
                    buf_size,
                    buf_ptr,
                    buf_size,
                    &mut returned,
                    ptr::null_mut(),
                )
            };

            let header_size = 8 + proto_size;
            if ok != 0
                && returned >= header_size + 176
                && buf.protocol.protocol_data_offset == proto_size
                && buf.protocol.protocol_data_length >= 176
            {
                if let Some(parsed) = parse_nvme_health_log_page(&buf.log_page) {
                    result = Some(parsed);
                    break;
                }
            }
        }

        unsafe {
            CloseHandle(handle);
        }
        result
    }

    // -------------------------------------------------------------------------
    // 4. Native Battery Live State via powrprof.dll!CallNtPowerInformation
    //    (Zero PowerShell, < 0.2ms per poll!)
    // -------------------------------------------------------------------------

    #[repr(C)]
    #[derive(Default)]
    struct SystemBatteryStateRaw {
        ac_on_line: u8,
        battery_present: u8,
        charging: u8,
        discharging: u8,
        spare1: [u8; 3],
        tag: u8,
        max_capacity: u32,
        remaining_capacity: u32,
        rate: i32,
        estimated_time: u32,
        default_alert1: u32,
        default_alert2: u32,
    }

    #[repr(C)]
    #[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
    pub struct WinGuid {
        data1: u32,
        data2: u16,
        data3: u16,
        data4: [u8; 8],
    }

    pub fn parse_guid_str(s: &str) -> Option<WinGuid> {
        let clean = s.trim();
        let parts: Vec<&str> = clean.split('-').collect();
        if parts.len() != 5
            || parts[0].len() != 8
            || parts[1].len() != 4
            || parts[2].len() != 4
            || parts[3].len() != 4
            || parts[4].len() != 12
        {
            return None;
        }
        let data1 = u32::from_str_radix(parts[0], 16).ok()?;
        let data2 = u16::from_str_radix(parts[1], 16).ok()?;
        let data3 = u16::from_str_radix(parts[2], 16).ok()?;
        let mut data4 = [0u8; 8];
        for i in 0..2 {
            data4[i] = u8::from_str_radix(&parts[3][i * 2..i * 2 + 2], 16).ok()?;
        }
        for i in 0..6 {
            data4[2 + i] = u8::from_str_radix(&parts[4][i * 2..i * 2 + 2], 16).ok()?;
        }
        Some(WinGuid {
            data1,
            data2,
            data3,
            data4,
        })
    }

    pub fn format_guid_str(g: &WinGuid) -> String {
        format!(
            "{:08x}-{:04x}-{:04x}-{:02x}{:02x}-{:02x}{:02x}{:02x}{:02x}{:02x}{:02x}",
            g.data1,
            g.data2,
            g.data3,
            g.data4[0],
            g.data4[1],
            g.data4[2],
            g.data4[3],
            g.data4[4],
            g.data4[5],
            g.data4[6],
            g.data4[7],
        )
    }

    #[link(name = "powrprof")]
    extern "system" {
        fn CallNtPowerInformation(
            information_level: u32,
            input_buffer: *const c_void,
            input_buffer_length: u32,
            output_buffer: *mut c_void,
            output_buffer_length: u32,
        ) -> i32;
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn GetModuleHandleW(lp_module_name: *const u16) -> *mut c_void;
        fn LoadLibraryExW(
            lp_lib_file_name: *const u16,
            h_file: *mut c_void,
            dw_flags: u32,
        ) -> *mut c_void;
        fn GetProcAddress(h_module: *mut c_void, lp_proc_name: *const u8) -> *const c_void;
    }

    const LOAD_LIBRARY_SEARCH_SYSTEM32: u32 = 0x0000_0800;

    type GetOverlayFn = unsafe extern "system" fn(*mut WinGuid) -> u32;
    type SetOverlayFn = unsafe extern "system" fn(*const WinGuid) -> u32;

    static POWER_OVERLAY_FNS: std::sync::OnceLock<(Option<GetOverlayFn>, Option<SetOverlayFn>)> =
        std::sync::OnceLock::new();

    fn power_overlay_fns() -> (Option<GetOverlayFn>, Option<SetOverlayFn>) {
        *POWER_OVERLAY_FNS.get_or_init(|| {
            let dll: Vec<u16> = "powrprof.dll\0".encode_utf16().collect();
            let hmod = unsafe {
                let h = GetModuleHandleW(dll.as_ptr());
                if !h.is_null() {
                    h
                } else {
                    LoadLibraryExW(dll.as_ptr(), ptr::null_mut(), LOAD_LIBRARY_SEARCH_SYSTEM32)
                }
            };
            if hmod.is_null() {
                return (None, None);
            }
            let get_ptr =
                unsafe { GetProcAddress(hmod, b"PowerGetEffectiveOverlayScheme\0".as_ptr()) };
            let set_ptr =
                unsafe { GetProcAddress(hmod, b"PowerSetActiveOverlayScheme\0".as_ptr()) };
            let get_fn = if !get_ptr.is_null() {
                Some(unsafe { std::mem::transmute::<*const c_void, GetOverlayFn>(get_ptr) })
            } else {
                None
            };
            let set_fn = if !set_ptr.is_null() {
                Some(unsafe { std::mem::transmute::<*const c_void, SetOverlayFn>(set_ptr) })
            } else {
                None
            };
            (get_fn, set_fn)
        })
    }

    pub fn get_power_overlay_scheme() -> Option<String> {
        let (get_fn, _) = power_overlay_fns();
        let f = get_fn?;
        let mut guid = WinGuid::default();
        let rc = unsafe { f(&mut guid) };
        if rc == 0 {
            Some(format_guid_str(&guid))
        } else {
            None
        }
    }

    pub fn set_power_overlay_scheme(guid_str: &str) -> Result<(), String> {
        let (_, set_fn) = power_overlay_fns();
        let f = set_fn.ok_or_else(|| "Overlay API unavailable".to_string())?;
        let guid = parse_guid_str(guid_str)
            .ok_or_else(|| "Invalid overlay GUID".to_string())?;
        let rc = unsafe { f(&guid) };
        if rc == 0 {
            Ok(())
        } else {
            Err(format!("PowerSetActiveOverlayScheme failed (code {rc})"))
        }
    }

    type DnsFlushFn = unsafe extern "system" fn() -> i32;
    static DNS_FLUSH_FN: std::sync::OnceLock<Option<DnsFlushFn>> = std::sync::OnceLock::new();

    /// Flushes Windows DNS Resolver Cache natively via `dnsapi.dll!DnsFlushResolverCache`.
    /// Works without elevation on Windows 11 24H2+/25H2 where `ipconfig /flushdns` requires Admin.
    pub fn flush_dns_resolver_cache_native() -> bool {
        let f_opt = *DNS_FLUSH_FN.get_or_init(|| {
            let dll: Vec<u16> = "dnsapi.dll\0".encode_utf16().collect();
            let hmod = unsafe {
                let h = GetModuleHandleW(dll.as_ptr());
                if !h.is_null() {
                    h
                } else {
                    LoadLibraryExW(dll.as_ptr(), ptr::null_mut(), LOAD_LIBRARY_SEARCH_SYSTEM32)
                }
            };
            if hmod.is_null() {
                return None;
            }
            let ptr_fn = unsafe { GetProcAddress(hmod, b"DnsFlushResolverCache\0".as_ptr()) };
            if ptr_fn.is_null() {
                None
            } else {
                Some(unsafe { std::mem::transmute::<*const c_void, DnsFlushFn>(ptr_fn) })
            }
        });
        match f_opt {
            Some(f) => unsafe { f() != 0 },
            None => false,
        }
    }

    pub fn get_battery_live_state_native() -> Option<super::NativeBatteryLiveState> {
        let mut raw = SystemBatteryStateRaw::default();
        let status = unsafe {
            CallNtPowerInformation(
                5, // SystemBatteryState
                ptr::null(),
                0,
                &mut raw as *mut _ as *mut c_void,
                std::mem::size_of::<SystemBatteryStateRaw>() as u32,
            )
        };
        if status != 0 {
            return None;
        }
        let mut sps = SystemPowerStatus::default();
        let pct = unsafe {
            if GetSystemPowerStatus(&mut sps) != 0 && sps.battery_life_percent <= 100 {
                sps.battery_life_percent
            } else if raw.max_capacity > 0 {
                ((raw.remaining_capacity as f64 / raw.max_capacity as f64) * 100.0)
                    .round()
                    .clamp(0.0, 100.0) as u8
            } else {
                0
            }
        };
        Some(super::NativeBatteryLiveState {
            ac_on_line: raw.ac_on_line != 0,
            battery_present: raw.battery_present != 0,
            charging: raw.charging != 0,
            discharging: raw.discharging != 0,
            max_capacity_mwh: raw.max_capacity as u64,
            remaining_capacity_mwh: raw.remaining_capacity as u64,
            rate_mw: raw.rate,
            charge_percent: pct,
        })
    }

    // -------------------------------------------------------------------------
    // 5. Native Fast Directory Walker via kernel32!FindFirstFileExW
    //    (FindExInfoBasic + FIND_FIRST_EX_LARGE_FETCH, ZERO per-file stat syscalls!)
    // -------------------------------------------------------------------------

    #[repr(C)]
    #[derive(Copy, Clone)]
    struct FileTimeW {
        dw_low_date_time: u32,
        dw_high_date_time: u32,
    }

    #[repr(C)]
    struct Win32FindDataW {
        dw_file_attributes: u32,
        ft_creation_time: FileTimeW,
        ft_last_access_time: FileTimeW,
        ft_last_write_time: FileTimeW,
        n_file_size_high: u32,
        n_file_size_low: u32,
        dw_reserved0: u32,
        dw_reserved1: u32,
        c_file_name: [u16; 260],
        c_alternate_file_name: [u16; 14],
    }

    const FILE_ATTRIBUTE_DIRECTORY_W: u32 = 0x10;
    const FILE_ATTRIBUTE_REPARSE_POINT_W: u32 = 0x0400;
    const FILE_ATTRIBUTE_CLOUD_MASK_W: u32 = 0x0000_1000 | 0x0004_0000 | 0x0040_0000;
    const FIND_EX_INFO_BASIC: u32 = 1;
    const FIND_EX_SEARCH_NAME_MATCH: u32 = 0;
    const FIND_FIRST_EX_LARGE_FETCH: u32 = 2;

    #[link(name = "kernel32")]
    extern "system" {
        fn FindFirstFileExW(
            lp_file_name: *const u16,
            f_info_level_id: u32,
            lp_find_file_data: *mut Win32FindDataW,
            f_search_op: u32,
            lp_search_filter: *mut c_void,
            dw_additional_flags: u32,
        ) -> *mut c_void;
        fn FindNextFileW(h_find_file: *mut c_void, lp_find_file_data: *mut Win32FindDataW) -> i32;
        fn FindClose(h_find_file: *mut c_void) -> i32;
    }

    #[inline]
    fn filetime_to_unix_secs(ft: FileTimeW) -> u64 {
        let ticks = ((ft.dw_high_date_time as u64) << 32) | (ft.dw_low_date_time as u64);
        const WINDOWS_TO_UNIX_EPOCH_SECS: u64 = 11_644_473_600;
        let secs = ticks / 10_000_000;
        secs.saturating_sub(WINDOWS_TO_UNIX_EPOCH_SECS)
    }

    #[inline]
    fn find_name_to_os_string(buf: &[u16; 260]) -> std::ffi::OsString {
        use std::os::windows::ffi::OsStringExt;
        let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        std::ffi::OsString::from_wide(&buf[..len])
    }

    #[inline]
    fn is_dot_or_dotdot(buf: &[u16; 260]) -> bool {
        (buf[0] == b'.' as u16 && buf[1] == 0)
            || (buf[0] == b'.' as u16 && buf[1] == b'.' as u16 && buf[2] == 0)
    }

    fn make_search_pattern(dir: &std::path::Path) -> Vec<u16> {
        use std::os::windows::ffi::OsStrExt;
        let mut s = dir.as_os_str().to_os_string();
        let bytes = dir.to_string_lossy();
        if !bytes.ends_with('\\') && !bytes.ends_with('/') {
            s.push("\\");
        }
        s.push("*");
        let mut wide: Vec<u16> = s.encode_wide().collect();
        wide.push(0);
        wide
    }

    pub fn scan_dir_stats_native(root: &std::path::Path, min_age_secs: u64) -> (u64, usize) {
        if !root.exists() {
            return (0, 0);
        }
        let now_secs = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let cutoff_secs = if min_age_secs > 0 {
            now_secs.saturating_sub(min_age_secs)
        } else {
            u64::MAX
        };

        let mut total_bytes: u64 = 0;
        let mut count: usize = 0;
        let mut stack: Vec<std::path::PathBuf> = vec![root.to_path_buf()];

        while let Some(dir) = stack.pop() {
            let pattern = make_search_pattern(&dir);
            let mut data: Win32FindDataW = unsafe { std::mem::zeroed() };
            let handle = unsafe {
                FindFirstFileExW(
                    pattern.as_ptr(),
                    FIND_EX_INFO_BASIC,
                    &mut data,
                    FIND_EX_SEARCH_NAME_MATCH,
                    ptr::null_mut(),
                    FIND_FIRST_EX_LARGE_FETCH,
                )
            };
            if handle == INVALID_HANDLE_VALUE || handle.is_null() {
                continue;
            }
            loop {
                if !is_dot_or_dotdot(&data.c_file_name) {
                    let attrs = data.dw_file_attributes;
                    if (attrs & FILE_ATTRIBUTE_REPARSE_POINT_W) == 0 {
                        if (attrs & FILE_ATTRIBUTE_DIRECTORY_W) != 0 {
                            stack.push(dir.join(find_name_to_os_string(&data.c_file_name)));
                        } else if (attrs & FILE_ATTRIBUTE_CLOUD_MASK_W) == 0 {
                            let mod_secs = filetime_to_unix_secs(data.ft_last_write_time);
                            if mod_secs <= cutoff_secs {
                                let size = ((data.n_file_size_high as u64) << 32)
                                    | (data.n_file_size_low as u64);
                                total_bytes = total_bytes.saturating_add(size);
                                count += 1;
                            }
                        }
                    }
                }
                if unsafe { FindNextFileW(handle, &mut data) } == 0 {
                    break;
                }
            }
            unsafe {
                FindClose(handle);
            }
        }
        (total_bytes, count)
    }

    pub fn walk_local_files_native(
        root: &std::path::Path,
        skip_dir_fn: &(dyn Fn(&std::path::Path) -> bool + Sync),
    ) -> (Vec<super::NativeWalkFile>, usize) {
        use rayon::prelude::*;
        let mut files: Vec<super::NativeWalkFile> = Vec::new();
        let mut dir_count: usize = 0;
        let mut subdirs: Vec<std::path::PathBuf> = Vec::new();

        // Walk root level first so we can fan out top-level subdirectories across Rayon workers
        let pattern = make_search_pattern(root);
        let mut data: Win32FindDataW = unsafe { std::mem::zeroed() };
        let handle = unsafe {
            FindFirstFileExW(
                pattern.as_ptr(),
                FIND_EX_INFO_BASIC,
                &mut data,
                FIND_EX_SEARCH_NAME_MATCH,
                ptr::null_mut(),
                FIND_FIRST_EX_LARGE_FETCH,
            )
        };
        if handle == INVALID_HANDLE_VALUE || handle.is_null() {
            return (files, 0);
        }
        loop {
            if !is_dot_or_dotdot(&data.c_file_name) {
                let attrs = data.dw_file_attributes;
                if (attrs & FILE_ATTRIBUTE_REPARSE_POINT_W) == 0 {
                    let child = root.join(find_name_to_os_string(&data.c_file_name));
                    if (attrs & FILE_ATTRIBUTE_DIRECTORY_W) != 0 {
                        if !skip_dir_fn(&child) {
                            dir_count += 1;
                            subdirs.push(child);
                        }
                    } else if (attrs & FILE_ATTRIBUTE_CLOUD_MASK_W) == 0 {
                        let size = ((data.n_file_size_high as u64) << 32)
                            | (data.n_file_size_low as u64);
                        files.push(super::NativeWalkFile {
                            path: child,
                            size,
                        });
                    }
                }
            }
            if unsafe { FindNextFileW(handle, &mut data) } == 0 {
                break;
            }
        }
        unsafe {
            FindClose(handle);
        }

        let sub_results: Vec<(Vec<super::NativeWalkFile>, usize)> = subdirs
            .into_par_iter()
            .map(|start_dir| {
                let mut local_files = Vec::new();
                let mut local_dirs = 0usize;
                let mut stack = vec![start_dir];
                while let Some(dir) = stack.pop() {
                    let pat = make_search_pattern(&dir);
                    let mut fd: Win32FindDataW = unsafe { std::mem::zeroed() };
                    let h = unsafe {
                        FindFirstFileExW(
                            pat.as_ptr(),
                            FIND_EX_INFO_BASIC,
                            &mut fd,
                            FIND_EX_SEARCH_NAME_MATCH,
                            ptr::null_mut(),
                            FIND_FIRST_EX_LARGE_FETCH,
                        )
                    };
                    if h == INVALID_HANDLE_VALUE || h.is_null() {
                        continue;
                    }
                    loop {
                        if !is_dot_or_dotdot(&fd.c_file_name) {
                            let attrs = fd.dw_file_attributes;
                            if (attrs & FILE_ATTRIBUTE_REPARSE_POINT_W) == 0 {
                                let child = dir.join(find_name_to_os_string(&fd.c_file_name));
                                if (attrs & FILE_ATTRIBUTE_DIRECTORY_W) != 0 {
                                    if !skip_dir_fn(&child) {
                                        local_dirs += 1;
                                        stack.push(child);
                                    }
                                } else if (attrs & FILE_ATTRIBUTE_CLOUD_MASK_W) == 0 {
                                    let size = ((fd.n_file_size_high as u64) << 32)
                                        | (fd.n_file_size_low as u64);
                                    local_files.push(super::NativeWalkFile {
                                        path: child,
                                        size,
                                    });
                                }
                            }
                        }
                        if unsafe { FindNextFileW(h, &mut fd) } == 0 {
                            break;
                        }
                    }
                    unsafe {
                        FindClose(h);
                    }
                }
                (local_files, local_dirs)
            })
            .collect();

        for (mut lf, ld) in sub_results {
            files.append(&mut lf);
            dir_count += ld;
        }
        (files, dir_count)
    }

    // -------------------------------------------------------------------------
    // 6. Native Network Connections via iphlpapi.dll (GetExtendedTcpTable/UdpTable)
    //    (Zero netstat.exe spawning, locale-independent, < 0.3ms!)
    // -------------------------------------------------------------------------

    #[repr(C)]
    #[derive(Copy, Clone)]
    struct MibTcpRowOwnerPid {
        dw_state: u32,
        dw_local_addr: u32,
        dw_local_port: u32,
        dw_remote_addr: u32,
        dw_remote_port: u32,
        dw_owning_pid: u32,
    }

    #[repr(C)]
    #[derive(Copy, Clone)]
    struct MibTcp6RowOwnerPid {
        uc_local_addr: [u8; 16],
        dw_local_scope_id: u32,
        dw_local_port: u32,
        uc_remote_addr: [u8; 16],
        dw_remote_scope_id: u32,
        dw_remote_port: u32,
        dw_state: u32,
        dw_owning_pid: u32,
    }

    #[repr(C)]
    #[derive(Copy, Clone)]
    struct MibUdpRowOwnerPid {
        dw_local_addr: u32,
        dw_local_port: u32,
        dw_owning_pid: u32,
    }

    #[repr(C)]
    #[derive(Copy, Clone)]
    struct MibUdp6RowOwnerPid {
        uc_local_addr: [u8; 16],
        dw_local_scope_id: u32,
        dw_local_port: u32,
        dw_owning_pid: u32,
    }

    #[link(name = "iphlpapi")]
    extern "system" {
        fn GetExtendedTcpTable(
            p_tcp_table: *mut c_void,
            pdw_size: *mut u32,
            b_order: i32,
            ul_af: u32,
            table_class: u32,
            reserved: u32,
        ) -> u32;
        fn GetExtendedUdpTable(
            p_udp_table: *mut c_void,
            pdw_size: *mut u32,
            b_order: i32,
            ul_af: u32,
            table_class: u32,
            reserved: u32,
        ) -> u32;
        fn GetIpForwardTable(
            p_ip_forward_table: *mut c_void,
            pdw_size: *mut u32,
            b_order: i32,
        ) -> u32;
        fn GetIpNetTable(
            p_ip_net_table: *mut c_void,
            pdw_size: *mut u32,
            b_order: i32,
        ) -> u32;
    }

    #[repr(C)]
    #[derive(Copy, Clone)]
    struct MibIpForwardRow {
        dw_forward_dest: u32,
        dw_forward_mask: u32,
        dw_forward_policy: u32,
        dw_forward_next_hop: u32,
        dw_forward_if_index: u32,
        dw_forward_type: u32,
        dw_forward_proto: u32,
        dw_forward_age: u32,
        dw_forward_next_hop_as: u32,
        dw_forward_metric1: u32,
        dw_forward_metric2: u32,
        dw_forward_metric3: u32,
        dw_forward_metric4: u32,
        dw_forward_metric5: u32,
    }

    #[repr(C)]
    #[derive(Copy, Clone)]
    struct MibIpNetRow {
        dw_index: u32,
        dw_phys_addr_len: u32,
        b_phys_addr: [u8; 8],
        dw_addr: u32,
        dw_type: u32,
    }

    pub fn get_default_gateway_arp_native() -> Option<(String, String)> {
        // 1. Find default IPv4 gateway route with lowest metric1
        let mut fwd_size: u32 = 0;
        let rc = unsafe { GetIpForwardTable(ptr::null_mut(), &mut fwd_size, 0) };
        if rc != 122 && rc != 0 {
            return None;
        }
        let mut fwd_buf = vec![0u8; fwd_size.max(64) as usize];
        if unsafe { GetIpForwardTable(fwd_buf.as_mut_ptr() as *mut c_void, &mut fwd_size, 0) } != 0 {
            return None;
        }
        let num_entries =
            u32::from_ne_bytes(fwd_buf.get(0..4)?.try_into().ok()?) as usize;
        let row_size = std::mem::size_of::<MibIpForwardRow>();
        let mut best_gw: Option<(u32, u32, u32)> = None; // (metric, ip, if_index)
        for i in 0..num_entries {
            let off = 4 + i * row_size;
            if off + row_size > fwd_buf.len() {
                break;
            }
            let row = unsafe { ptr::read_unaligned(fwd_buf.as_ptr().add(off) as *const MibIpForwardRow) };
            if row.dw_forward_dest == 0 && row.dw_forward_mask == 0 && row.dw_forward_next_hop != 0 {
                let candidate = (row.dw_forward_metric1, row.dw_forward_next_hop, row.dw_forward_if_index);
                if best_gw.map(|b| candidate.0 < b.0).unwrap_or(true) {
                    best_gw = Some(candidate);
                }
            }
        }
        let (_, gw_ip_u32, gw_if_index) = best_gw?;

        // 2. Look up gateway MAC in ARP cache via GetIpNetTable
        let mut net_size: u32 = 0;
        let rc2 = unsafe { GetIpNetTable(ptr::null_mut(), &mut net_size, 0) };
        if rc2 != 122 && rc2 != 0 {
            return None;
        }
        let mut net_buf = vec![0u8; net_size.max(64) as usize];
        if unsafe { GetIpNetTable(net_buf.as_mut_ptr() as *mut c_void, &mut net_size, 0) } != 0 {
            return None;
        }
        let net_entries =
            u32::from_ne_bytes(net_buf.get(0..4)?.try_into().ok()?) as usize;
        let net_row_size = std::mem::size_of::<MibIpNetRow>();
        let mut fallback_mac: Option<[u8; 6]> = None;
        let mut exact_mac: Option<[u8; 6]> = None;

        for i in 0..net_entries {
            let off = 4 + i * net_row_size;
            if off + net_row_size > net_buf.len() {
                break;
            }
            let row = unsafe { ptr::read_unaligned(net_buf.as_ptr().add(off) as *const MibIpNetRow) };
            if row.dw_addr == gw_ip_u32
                && row.dw_phys_addr_len == 6
                && (row.dw_type == 3 || row.dw_type == 4)
            {
                let mac = [
                    row.b_phys_addr[0],
                    row.b_phys_addr[1],
                    row.b_phys_addr[2],
                    row.b_phys_addr[3],
                    row.b_phys_addr[4],
                    row.b_phys_addr[5],
                ];
                if mac == [0u8; 6] || mac == [0xffu8; 6] {
                    continue;
                }
                if row.dw_index == gw_if_index {
                    exact_mac = Some(mac);
                    break;
                }
                fallback_mac = Some(mac);
            }
        }
        let mac = exact_mac.or(fallback_mac)?;
        let gw_ip = std::net::Ipv4Addr::from(gw_ip_u32.to_le_bytes()).to_string();
        let gw_mac = format!(
            "{:02X}:{:02X}:{:02X}:{:02X}:{:02X}:{:02X}",
            mac[0], mac[1], mac[2], mac[3], mac[4], mac[5]
        );
        Some((gw_ip, gw_mac))
    }

    #[inline]
    fn net_port_to_host(raw: u32) -> u16 {
        u16::from_be((raw & 0xFFFF) as u16)
    }

    #[inline]
    fn tcp_state_name(state: u32) -> &'static str {
        match state {
            1 => "CLOSED",
            2 => "LISTENING",
            3 => "SYN_SENT",
            4 => "SYN_RCVD",
            5 => "ESTABLISHED",
            6 => "FIN_WAIT1",
            7 => "FIN_WAIT2",
            8 => "CLOSE_WAIT",
            9 => "CLOSING",
            10 => "LAST_ACK",
            11 => "TIME_WAIT",
            12 => "DELETE_TCB",
            _ => "UNKNOWN",
        }
    }

    #[inline]
    fn ipv4_str(addr_le: u32) -> String {
        std::net::Ipv4Addr::from(addr_le.to_ne_bytes()).to_string()
    }

    #[inline]
    fn ipv6_str(bytes: [u8; 16]) -> String {
        format!("[{}]", std::net::Ipv6Addr::from(bytes))
    }

    pub fn get_network_connections_native(
        pid_map: &HashMap<u32, String>,
    ) -> Option<Vec<crate::models::NetworkConnection>> {
        const AF_INET: u32 = 2;
        const AF_INET6: u32 = 23;
        const TCP_TABLE_OWNER_PID_ALL: u32 = 5;
        const UDP_TABLE_OWNER_PID: u32 = 1;
        const ERROR_INSUFFICIENT_BUFFER: u32 = 122;

        let proc_name = |pid: u32| -> String {
            pid_map
                .get(&pid)
                .cloned()
                .unwrap_or_else(|| if pid == 0 { "System Idle".into() } else { format!("PID {}", pid) })
        };

        let mut conns = Vec::with_capacity(256);

        // TCP IPv4
        let mut size: u32 = 0;
        let rc = unsafe {
            GetExtendedTcpTable(ptr::null_mut(), &mut size, 1, AF_INET, TCP_TABLE_OWNER_PID_ALL, 0)
        };
        if (rc == ERROR_INSUFFICIENT_BUFFER || rc == 0) && size >= 4 {
            let mut buf = vec![0u8; size.saturating_add(4096) as usize];
            let mut cap = buf.len() as u32;
            if unsafe {
                GetExtendedTcpTable(
                    buf.as_mut_ptr() as *mut c_void,
                    &mut cap,
                    1,
                    AF_INET,
                    TCP_TABLE_OWNER_PID_ALL,
                    0,
                )
            } == 0
            {
                let count = unsafe { ptr::read_unaligned(buf.as_ptr() as *const u32) } as usize;
                let row_sz = std::mem::size_of::<MibTcpRowOwnerPid>();
                let base = 4usize;
                for i in 0..count {
                    let off = base + i * row_sz;
                    if off + row_sz > buf.len() {
                        break;
                    }
                    let row = unsafe {
                        ptr::read_unaligned(buf.as_ptr().add(off) as *const MibTcpRowOwnerPid)
                    };
                    conns.push(crate::models::NetworkConnection {
                        protocol: "TCP".into(),
                        local_address: ipv4_str(row.dw_local_addr),
                        local_port: net_port_to_host(row.dw_local_port).to_string(),
                        remote_address: ipv4_str(row.dw_remote_addr),
                        remote_port: net_port_to_host(row.dw_remote_port).to_string(),
                        state: tcp_state_name(row.dw_state).into(),
                        pid: row.dw_owning_pid,
                        process_name: proc_name(row.dw_owning_pid),
                    });
                }
            }
        }

        // TCP IPv6
        let mut size6: u32 = 0;
        let rc6 = unsafe {
            GetExtendedTcpTable(ptr::null_mut(), &mut size6, 1, AF_INET6, TCP_TABLE_OWNER_PID_ALL, 0)
        };
        if (rc6 == ERROR_INSUFFICIENT_BUFFER || rc6 == 0) && size6 >= 4 {
            let mut buf = vec![0u8; size6.saturating_add(4096) as usize];
            let mut cap = buf.len() as u32;
            if unsafe {
                GetExtendedTcpTable(
                    buf.as_mut_ptr() as *mut c_void,
                    &mut cap,
                    1,
                    AF_INET6,
                    TCP_TABLE_OWNER_PID_ALL,
                    0,
                )
            } == 0
            {
                let count = unsafe { ptr::read_unaligned(buf.as_ptr() as *const u32) } as usize;
                let row_sz = std::mem::size_of::<MibTcp6RowOwnerPid>();
                let base = 4usize;
                for i in 0..count {
                    let off = base + i * row_sz;
                    if off + row_sz > buf.len() {
                        break;
                    }
                    let row = unsafe {
                        ptr::read_unaligned(buf.as_ptr().add(off) as *const MibTcp6RowOwnerPid)
                    };
                    conns.push(crate::models::NetworkConnection {
                        protocol: "TCP".into(),
                        local_address: ipv6_str(row.uc_local_addr),
                        local_port: net_port_to_host(row.dw_local_port).to_string(),
                        remote_address: ipv6_str(row.uc_remote_addr),
                        remote_port: net_port_to_host(row.dw_remote_port).to_string(),
                        state: tcp_state_name(row.dw_state).into(),
                        pid: row.dw_owning_pid,
                        process_name: proc_name(row.dw_owning_pid),
                    });
                }
            }
        }

        // UDP IPv4
        let mut usize4: u32 = 0;
        let urc4 = unsafe {
            GetExtendedUdpTable(ptr::null_mut(), &mut usize4, 1, AF_INET, UDP_TABLE_OWNER_PID, 0)
        };
        if (urc4 == ERROR_INSUFFICIENT_BUFFER || urc4 == 0) && usize4 >= 4 {
            let mut buf = vec![0u8; usize4.saturating_add(4096) as usize];
            let mut cap = buf.len() as u32;
            if unsafe {
                GetExtendedUdpTable(
                    buf.as_mut_ptr() as *mut c_void,
                    &mut cap,
                    1,
                    AF_INET,
                    UDP_TABLE_OWNER_PID,
                    0,
                )
            } == 0
            {
                let count = unsafe { ptr::read_unaligned(buf.as_ptr() as *const u32) } as usize;
                let row_sz = std::mem::size_of::<MibUdpRowOwnerPid>();
                let base = 4usize;
                for i in 0..count {
                    let off = base + i * row_sz;
                    if off + row_sz > buf.len() {
                        break;
                    }
                    let row = unsafe {
                        ptr::read_unaligned(buf.as_ptr().add(off) as *const MibUdpRowOwnerPid)
                    };
                    conns.push(crate::models::NetworkConnection {
                        protocol: "UDP".into(),
                        local_address: ipv4_str(row.dw_local_addr),
                        local_port: net_port_to_host(row.dw_local_port).to_string(),
                        remote_address: "*".into(),
                        remote_port: "*".into(),
                        state: "LISTENING".into(),
                        pid: row.dw_owning_pid,
                        process_name: proc_name(row.dw_owning_pid),
                    });
                }
            }
        }

        // UDP IPv6
        let mut usize6: u32 = 0;
        let urc6 = unsafe {
            GetExtendedUdpTable(ptr::null_mut(), &mut usize6, 1, AF_INET6, UDP_TABLE_OWNER_PID, 0)
        };
        if (urc6 == ERROR_INSUFFICIENT_BUFFER || urc6 == 0) && usize6 >= 4 {
            let mut buf = vec![0u8; usize6.saturating_add(4096) as usize];
            let mut cap = buf.len() as u32;
            if unsafe {
                GetExtendedUdpTable(
                    buf.as_mut_ptr() as *mut c_void,
                    &mut cap,
                    1,
                    AF_INET6,
                    UDP_TABLE_OWNER_PID,
                    0,
                )
            } == 0
            {
                let count = unsafe { ptr::read_unaligned(buf.as_ptr() as *const u32) } as usize;
                let row_sz = std::mem::size_of::<MibUdp6RowOwnerPid>();
                let base = 4usize;
                for i in 0..count {
                    let off = base + i * row_sz;
                    if off + row_sz > buf.len() {
                        break;
                    }
                    let row = unsafe {
                        ptr::read_unaligned(buf.as_ptr().add(off) as *const MibUdp6RowOwnerPid)
                    };
                    conns.push(crate::models::NetworkConnection {
                        protocol: "UDP".into(),
                        local_address: ipv6_str(row.uc_local_addr),
                        local_port: net_port_to_host(row.dw_local_port).to_string(),
                        remote_address: "*".into(),
                        remote_port: "*".into(),
                        state: "LISTENING".into(),
                        pid: row.dw_owning_pid,
                        process_name: proc_name(row.dw_owning_pid),
                    });
                }
            }
        }

        Some(conns)
    }
}

#[cfg(not(windows))]
mod imp {
    use crate::i18n::{is_en, tr};
    use crate::models::BatteryQuickInfo;

    #[derive(Debug, Clone, Default)]
    pub struct PdhSample {
        pub disk_read_bytes_per_sec: Option<u64>,
        pub disk_write_bytes_per_sec: Option<u64>,
        pub gpu_utilization_percent: Option<f32>,
        pub gpu_vram_used_mb: Option<u64>,
        pub thermal_zones_c: Vec<(String, f32)>,
    }

    pub struct PdhTelemetry;

    impl PdhTelemetry {
        pub fn new() -> Option<Self> {
            None
        }
        pub fn sample(&mut self) -> PdhSample {
            PdhSample::default()
        }
    }

    pub fn get_battery_native() -> Option<BatteryQuickInfo> {
        None
    }

    pub fn get_gpu_adapter_static() -> Option<(String, Option<u64>)> {
        None
    }

    pub fn get_all_gpu_registry_vram_mb() -> std::collections::HashMap<String, u64> {
        std::collections::HashMap::new()
    }

    pub fn trim_working_sets(_pids: &[u32]) -> usize {
        0
    }

    pub fn get_process_other_io_bytes(_pid: u32) -> Option<u64> {
        None
    }

    pub fn get_memory_counters_native() -> Option<super::NativeMemoryCounters> {
        None
    }

    pub fn is_process_elevated_native() -> bool {
        false
    }

    pub fn query_recycle_bin_native() -> (u64, u64) {
        (0, 0)
    }

    pub fn empty_recycle_bin_native() -> Result<(), String> {
        Err("Hanya didukung di Windows.".into())
    }

    pub fn shell_execute_open(_target: &str) -> Result<(), String> {
        Err("Hanya didukung di Windows.".into())
    }

    pub fn shell_execute_open_with_args(_target: &str, _args: Option<&str>) -> Result<(), String> {
        Err("Hanya didukung di Windows.".into())
    }

    pub fn shell_execute_runas_with_args(_exe_path: &str, _args: Option<&str>) -> Result<(), String> {
        Err("Hanya didukung di Windows.".into())
    }

    pub fn trim_self_and_webview_memory() -> usize {
        0
    }

    #[derive(Debug, Clone, Default, PartialEq, Eq)]
    pub struct NvmeSmartFallback {
        pub temperature_c: Option<i32>,
        pub wear_percent: Option<u32>,
        pub power_on_hours: Option<u64>,
        pub media_errors: Option<u64>,
        pub available_spare_percent: Option<u8>,
        pub data_units_read: Option<u64>,
        pub data_units_written: Option<u64>,
        pub unsafe_shutdowns: Option<u64>,
        pub critical_warning: Option<u8>,
        pub available_spare_threshold: Option<u8>,
        pub power_cycles: Option<u64>,
    }

    #[derive(Debug, Clone, Default, PartialEq, Eq)]
    pub struct AtaSmartData {
        pub temperature_c: Option<i32>,
        pub wear_percent: Option<u32>,
        pub power_on_hours: Option<u64>,
        pub power_cycles: Option<u64>,
        pub reallocated_sectors: Option<u64>,
        pub pending_sectors: Option<u64>,
        pub uncorrectable_sectors: Option<u64>,
        pub spin_retry_count: Option<u64>,
        pub total_lbas_written: Option<u64>,
    }

    pub fn parse_nvme_health_log_page(_log: &[u8]) -> Option<NvmeSmartFallback> {
        None
    }

    pub fn query_nvme_smart_native(_disk_index: u32) -> Option<NvmeSmartFallback> {
        None
    }

    pub fn parse_ata_smart_vendor_data(_buf: &[u8]) -> Option<AtaSmartData> {
        None
    }

    pub fn query_ata_smart_native(_disk_index: u32) -> Option<AtaSmartData> {
        None
    }

    pub fn get_battery_live_state_native() -> Option<super::NativeBatteryLiveState> {
        None
    }

    pub fn scan_dir_stats_native(_root: &std::path::Path, _min_age_secs: u64) -> (u64, usize) {
        (0, 0)
    }

    pub fn walk_local_files_native(
        _root: &std::path::Path,
        _skip_dir_fn: &(dyn Fn(&std::path::Path) -> bool + Sync),
    ) -> (Vec<super::NativeWalkFile>, usize) {
        (Vec::new(), 0)
    }

    pub fn get_network_connections_native(
        _pid_map: &std::collections::HashMap<u32, String>,
    ) -> Option<Vec<crate::models::NetworkConnection>> {
        None
    }

    pub fn get_power_overlay_scheme() -> Option<String> {
        None
    }

    pub fn set_power_overlay_scheme(_guid_str: &str) -> Result<(), String> {
        Err("Windows only".into())
    }

    pub fn get_default_gateway_arp_native() -> Option<(String, String)> {
        None
    }

    pub fn flush_dns_resolver_cache_native() -> bool {
        false
    }
}

pub use imp::{
    empty_recycle_bin_native, flush_dns_resolver_cache_native, get_all_gpu_registry_vram_mb, get_battery_live_state_native,
    get_battery_native, get_default_gateway_arp_native, get_gpu_adapter_static,
    get_memory_counters_native, get_network_connections_native, get_power_overlay_scheme,
    get_process_other_io_bytes, is_process_elevated_native, parse_ata_smart_vendor_data,
    query_ata_smart_native, query_nvme_smart_native,
    query_recycle_bin_native, scan_dir_stats_native, set_power_overlay_scheme,
    shell_execute_open, shell_execute_open_with_args, shell_execute_runas_with_args,
    trim_self_and_webview_memory, trim_working_sets, walk_local_files_native, PdhTelemetry,
};
#[cfg(test)]
pub use imp::{format_guid_str, parse_guid_str, parse_nvme_health_log_page};

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn native_telemetry_collects_without_powershell() {
        let gpu_static = get_gpu_adapter_static();
        println!("GPU Static: {:?}", gpu_static);
        assert!(gpu_static.is_some(), "Should detect GPU adapter from Windows Registry");

        let battery = get_battery_native();
        println!("Battery Native: {:?}", battery);

        let mut pdh = PdhTelemetry::new().expect("PdhTelemetry::new should succeed on Windows");
        std::thread::sleep(std::time::Duration::from_millis(400));
        let sample = pdh.sample();
        println!("PDH Sample: {:?}", sample);
        assert!(sample.disk_read_bytes_per_sec.is_some(), "Should read physical disk I/O");

        let mem = get_memory_counters_native()
            .expect("get_memory_counters_native should succeed on Windows");
        assert!(mem.total_physical_bytes > 0 && mem.commit_limit_bytes > 0);

        let trimmed = trim_self_and_webview_memory();
        assert!(trimmed >= 1, "Should safely trim at least the current process");

        let bat_live = get_battery_live_state_native();
        assert!(bat_live.is_some(), "CallNtPowerInformation should succeed on Windows");

        let conns = get_network_connections_native(&std::collections::HashMap::new());
        assert!(conns.is_some(), "GetExtendedTcpTable/UdpTable should succeed on Windows");

        let tmp = std::env::temp_dir().join(format!("mydevice-walk-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp);
        std::fs::create_dir_all(tmp.join("sub")).unwrap();
        std::fs::write(tmp.join("a.bin"), vec![0u8; 1024]).unwrap();
        std::fs::write(tmp.join("sub").join("b.bin"), vec![0u8; 2048]).unwrap();
        let (bytes, files) = scan_dir_stats_native(&tmp, 0);
        assert_eq!(bytes, 3072);
        assert_eq!(files, 2);
        let (walked, dirs) = walk_local_files_native(&tmp, &|_| false);
        assert_eq!(walked.len(), 2);
        assert_eq!(dirs, 1);
        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn parses_nvme_health_log_page_fields_accurately() {
        let mut log = [0u8; 512];
        // Composite temperature = 322 K (49°C)
        let temp_k: u16 = 322;
        log[1..3].copy_from_slice(&temp_k.to_le_bytes());
        // Available spare = 98%
        log[3] = 98;
        // Percentage used = 3%
        log[5] = 3;
        // Data units read / written
        let dur: u64 = 37_500_000;
        let duw: u64 = 28_900_000;
        log[32..40].copy_from_slice(&dur.to_le_bytes());
        log[48..56].copy_from_slice(&duw.to_le_bytes());
        // Power cycles = 415
        let pc: u64 = 415;
        log[112..120].copy_from_slice(&pc.to_le_bytes());
        // Available spare threshold = 10%
        log[4] = 10;
        // Critical warning = 0
        log[0] = 0;
        // Power On Hours = 1482 hours
        let poh: u64 = 1482;
        log[128..136].copy_from_slice(&poh.to_le_bytes());
        // Unsafe shutdowns = 3
        let us: u64 = 3;
        log[144..152].copy_from_slice(&us.to_le_bytes());
        // Media errors = 0
        let parsed = parse_nvme_health_log_page(&log).expect("should parse NVMe health log");
        assert_eq!(parsed.temperature_c, Some(49));
        assert_eq!(parsed.available_spare_percent, Some(98));
        assert_eq!(parsed.available_spare_threshold, Some(10));
        assert_eq!(parsed.critical_warning, Some(0));
        assert_eq!(parsed.wear_percent, Some(3));
        assert_eq!(parsed.power_cycles, Some(415));
        assert_eq!(parsed.data_units_read, Some(dur));
        assert_eq!(parsed.data_units_written, Some(duw));
        assert_eq!(parsed.power_on_hours, Some(1482));
        assert_eq!(parsed.unsafe_shutdowns, Some(3));
        assert_eq!(parsed.media_errors, Some(0));
    }

    #[test]
    fn parses_ata_smart_vendor_data_for_hdd_and_sata_ssd() {
        let mut buf = [0u8; 512];
        let write_attr = |b: &mut [u8], slot: usize, id: u8, current: u8, raw: u64| {
            let off = 2 + slot * 12;
            b[off] = id;
            b[off + 3] = current;
            let bytes = raw.to_le_bytes();
            b[off + 5..off + 11].copy_from_slice(&bytes[0..6]);
        };
        write_attr(&mut buf, 0, 0x05, 98, 2);    // Reallocated sectors = 2
        write_attr(&mut buf, 1, 0x09, 95, 8420); // Power-on hours = 8420
        write_attr(&mut buf, 2, 0x0C, 99, 1234); // Power cycles = 1234
        write_attr(&mut buf, 3, 0xC2, 64, 36);   // Temp = 36 C
        write_attr(&mut buf, 4, 0xC5, 99, 1);    // Pending sectors = 1
        write_attr(&mut buf, 5, 0xC6, 100, 0);   // Uncorrectable sectors = 0
        write_attr(&mut buf, 6, 0xE7, 91, 9);    // SATA SSD life left = 91% -> wear 9%

        let parsed = parse_ata_smart_vendor_data(&buf).expect("should parse ATA SMART buffer");
        assert_eq!(parsed.reallocated_sectors, Some(2));
        assert_eq!(parsed.power_on_hours, Some(8420));
        assert_eq!(parsed.power_cycles, Some(1234));
        assert_eq!(parsed.temperature_c, Some(36));
        assert_eq!(parsed.pending_sectors, Some(1));
        assert_eq!(parsed.uncorrectable_sectors, Some(0));
        assert_eq!(parsed.wear_percent, Some(9));
    }

    #[test]
    fn power_overlay_guid_roundtrips_and_queries_natively() {
        for raw in [
            "961cc777-2547-4f9d-8174-7d86181b8a7a",
            "00000000-0000-0000-0000-000000000000",
            "ded574b5-45a0-4f42-8737-46345c09c238",
        ] {
            let parsed = parse_guid_str(raw).expect("valid overlay guid");
            assert_eq!(format_guid_str(&parsed), raw);
        }
        assert!(parse_guid_str("not-a-guid").is_none());
        let active = get_power_overlay_scheme();
        assert!(active.is_some(), "PowerGetEffectiveOverlayScheme should succeed on Windows");
    }

    #[test]
    fn flushes_dns_resolver_cache_natively_without_elevation() {
        assert!(
            flush_dns_resolver_cache_native(),
            "dnsapi.dll!DnsFlushResolverCache should succeed without elevation"
        );
    }
}
