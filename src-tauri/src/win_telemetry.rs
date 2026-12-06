//! Native Windows Win32 & PDH telemetry — zero PowerShell spawning, sub-millisecond overhead.

#[cfg(windows)]
mod imp {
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

    #[link(name = "kernel32")]
    extern "system" {
        fn GetSystemPowerStatus(lp_system_power_status: *mut SystemPowerStatus) -> i32;
        fn OpenProcess(dw_desired_access: u32, b_inherit_handle: i32, dw_process_id: u32) -> *mut c_void;
        fn K32EmptyWorkingSet(h_process: *mut c_void) -> i32;
        fn GetProcessIoCounters(h_process: *mut c_void, lp_io_counters: *mut IoCounters) -> i32;
        fn CreateToolhelp32Snapshot(dw_flags: u32, th32_process_id: u32) -> *mut c_void;
        fn Process32FirstW(h_snapshot: *mut c_void, lppe: *mut ProcessEntry32W) -> i32;
        fn Process32NextW(h_snapshot: *mut c_void, lppe: *mut ProcessEntry32W) -> i32;
        fn GetLastError() -> u32;
        fn CloseHandle(h_object: *mut c_void) -> i32;
    }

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
    }

    /// Opens a file or executable cleanly via native ShellExecuteW (zero cmd.exe shell invocation).
    pub fn shell_execute_open(target: &str) -> Result<(), String> {
        let op = to_wide_null("open");
        let file = to_wide_null(target);
        let res = unsafe {
            ShellExecuteW(
                ptr::null_mut(),
                op.as_ptr(),
                file.as_ptr(),
                ptr::null(),
                ptr::null(),
                SW_SHOWNORMAL,
            )
        };
        if res > 32 {
            Ok(())
        } else {
            Err(format!("Gagal membuka '{}' (kode ShellExecute {}).", target, res))
        }
    }

    /// Launches an executable elevated via native Windows UAC (zero PowerShell / zero string interpolation).
    pub fn shell_execute_runas(exe_path: &str) -> Result<(), String> {
        let op = to_wide_null("runas");
        let file = to_wide_null(exe_path);
        let res = unsafe {
            ShellExecuteW(
                ptr::null_mut(),
                op.as_ptr(),
                file.as_ptr(),
                ptr::null(),
                ptr::null(),
                SW_SHOWNORMAL,
            )
        };
        if res > 32 {
            Ok(())
        } else {
            let err = unsafe { GetLastError() };
            if err == 1223 || res == 5 {
                Err("Permintaan Administrator dibatalkan oleh pengguna.".into())
            } else {
                Err(format!(
                    "Gagal membuka ulang sebagai Administrator (kode {}).",
                    if err != 0 { err as isize } else { res }
                ))
            }
        }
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
            .open_subkey(r"SYSTEM\ControlSet001\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}")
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
            Some((best_mem_bytes + 524_288) / 1_048_576)
        } else {
            None
        };

        Some((best_name, vram_mb))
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
}

#[cfg(not(windows))]
mod imp {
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

    pub fn trim_working_sets(_pids: &[u32]) -> usize {
        0
    }

    pub fn get_process_other_io_bytes(_pid: u32) -> Option<u64> {
        None
    }

    pub fn shell_execute_open(_target: &str) -> Result<(), String> {
        Err("Hanya didukung di Windows.".into())
    }

    pub fn shell_execute_runas(_exe_path: &str) -> Result<(), String> {
        Err("Hanya didukung di Windows.".into())
    }

    pub fn trim_self_and_webview_memory() -> usize {
        0
    }
}

pub use imp::{
    get_battery_native, get_gpu_adapter_static, get_process_other_io_bytes, shell_execute_open,
    shell_execute_runas, trim_self_and_webview_memory, trim_working_sets, PdhTelemetry,
};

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

        let trimmed = trim_self_and_webview_memory();
        assert!(trimmed >= 1, "Should safely trim at least the current process");
    }
}
