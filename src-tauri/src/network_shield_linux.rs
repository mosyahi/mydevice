//! Linux (stub skeleton) implementation of hosts file & DNS management.
//! The Windows implementation lives in `network_shield.rs`.

use crate::models::{ActionResponse, DnsStatusReport, HostsReport};

pub fn inspect_hosts_file() -> Result<HostsReport, String> {
    Err("Belum diimplementasikan di Linux.".into())
}

pub fn clean_suspicious_hosts() -> Result<ActionResponse, String> {
    Err("Belum diimplementasikan di Linux.".into())
}

pub fn get_dns_status_and_benchmark(_run_benchmark: bool) -> DnsStatusReport {
    DnsStatusReport {
        is_admin: false,
        elapsed_ms: 0,
        adapters: Vec::new(),
        presets: Vec::new(),
    }
}

pub fn apply_dns_preset(_interface_alias: &str, _preset_id: &str) -> Result<ActionResponse, String> {
    Err("Belum diimplementasikan di Linux.".into())
}
