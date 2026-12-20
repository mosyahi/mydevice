# Changelog

All notable changes to **MyDevice** are documented here.

## [3.1.0] - 2026-12-20

### Added
- **Hardware Health Hub (6 Tabs):** Consolidated hardware diagnostics into one dedicated section covering Battery Health (live wattage with `0.0 W` AC Bypass / Conservation Mode support and cached static capacity), SSD S.M.A.R.T., RAM Health (native Win32 `K32GetPerformanceInfo` counters, SMBIOS DIMM slot details, 30-day WHEA checks, and Windows Memory Diagnostic launch), Thermal & GPU Driver / Display Hz monitor, System Stability (30-day BSOD, Kernel-Power 41, and App Crash/Hang logs with strict `ProviderName` filtering), and redesigned Device Specifications.
- **Redesigned Device Specifications & Screenshot Mode:** Added a Device Identity Banner (`UEFI`, `Secure Boot`, `TPM`, `VT-x`), 6 categorized cards (CPU cache/socket, GPU/Display, RAM upgrade headroom bar, Storage, Motherboard/BIOS, OS/Network/Audio), and a **Screenshot Mode** toggle that masks Serial Number, IPv4, and MAC address in the UI and clipboard copy.
- **Single-Page Application Settings:** Replaced the popup modal with a full 5-tab settings page (*General & Appearance*, *Startup & Tray*, *Widget & Mini HUD*, *Monitoring & Alerts*, *Auto-Clean & Data*) adding default startup page, `°C`/`°F` temperature unit, close-to-tray vs. quit action, tray icon mode (`Temp °C` / `CPU %` / `Logo`), auto Power Saver below 20% battery, temperature and low-battery alert thresholds, JSON settings export, 24-hour telemetry history clearing, and reset-to-defaults.
- **Mini HUD Widget Studio (4 Styles):** Added live preview and 4 floating HUD presets (*Compact Pill Bar*, *Classic Telemetry Card*, *Gamer Performance HUD* with live sparkline & 1-click Trim RAM, and *Power & Thermal Monitor*) with opacity slider (`70–100%`), metric visibility toggles, Always on Top, Click-Through lock, and auto-show on startup.

### Changed & Improved
- **Cleaner Desktop Navigation:** Simplified the sidebar to a flat 7-item layout with no nested accordions or duplicate sub-navigation bars.
- **Completed EN / ID Localization:** Localized remaining Rust backend error messages, file/folder picker titles, Dashboard secondary cache invalidation on language switch, wake-lock refresh, and updated the built-in Help guide.

### Security & Dependencies
- **Windows Credential Manager (`cred_store.rs`):** Moved VirusTotal API key storage out of `localStorage` into native Windows Credential Manager with automatic migration.
- **Absolute System Binaries (`sysbin.rs`) & Path Hardening:** Centralized absolute Windows system executable paths across all Rust modules and blocked UNC / control-char paths in the Explorer helper.
- **Capability & Dependency Hardening:** Tightened `opener:allow-open-url` allowlist, removed insecure HTTPS client fallback, and upgraded Tauri (`2.13.1`), `sysinfo` (`0.40.5`), `reqwest` (`0.13.5` with Windows `native-tls`), `winreg` (`0.56.0`), and Vite (`6.4.6`) (`0` npm vulnerabilities).
- **Hardened CI/CD:** Updated GitHub Actions workflows with least-privilege permissions, 40-char commit SHA pinning, `npm audit`, `cargo audit`, and `.github/dependabot.yml`.

## [3.0.1] - 2026-12-13

### Added
- **Optional Support Link (Saweria):** Added a subtle *Support (Saweria)* button and info modal in the *Help & Guide* footer (alongside *Report Bug* and *Request Feature*) plus a badge in `README.md` to help fund Windows Code Signing and ongoing open-source maintenance.

## [3.0.0] - 2026-12-13

### Added
- **1-Click Quick Diagnose:** Instant (< 50 ms) local root-cause analysis for slow or overheating PCs correlating CPU, temperatures, RAM, Disk I/O, Drive C: free space, and high-impact startup entries, with safe 1-click actions.
- **Auto-Booster (Smart App Rules):** Automatically switches to High Performance, trims idle RAM, opens Mini HUD, and mutes non-critical alerts when user-selected apps/games launch, then restores everything on exit. Supports picking directly from currently running apps or any `.exe`.
- **File Lock Hunter:** Native Win32 Restart Manager (`rstrtmgr.dll`, < 5 ms) tool in *Storage & Clean* to find and safely unlock processes holding open file or folder handles.
- **1-Click Winget App Updater:** On-demand outdated app detection and single/batch silent upgrades directly inside *Installed Apps*.
- **DNS Speed Switcher & Hosts Shield:** Pure-Rust parallel UDP DNS latency benchmark (Cloudflare, Cloudflare Malware Shield, AdGuard Block Ads, Quad9, Google, Automatic DHCP) with 1-click switching + auto DNS flush, plus Windows `hosts` hijack detection with timestamped backup and neutralization.
- **Battery Drain Wattage & Insomnia Detective:** Live battery wattage (`W`/`mW`), voltage, remaining mWh, and efficiency indicator alongside `powercfg /requests` wake-lock detection.
- **Full EN / ID Localization:** Complete English and Indonesian translation across all frontend pages, System Tray menu, Mini HUD, Rust backend messages, and exported HTML Health Reports.
- **Zero-Telemetry Community Stats:** Read-only GitHub Releases download count and Stars badge in *Help & Guide* and `README.md`.
- **Upgraded System Tray Menu:** Organized with separators and a `Power Plan` submenu (with confirmation notifications), plus direct 1-click *Quick Diagnose*, *Safe RAM Trim*, and *Flush DNS Cache* actions.

### Improved & Hardened
- **Cleaner & Duplicate Finder Safety:**
  - Separated `GPU Shader Cache` (`D3DSCache`, `NVIDIA\DXCache`, `AMD\DxCache`) into an opt-in Moderate category (never auto-checked).
  - Added a 24-hour grace period for `%TEMP%` and `C:\Windows\Temp` so active installers and running apps stay safe.
  - Stopped auto-checking `Windows Recycle Bin` by default.
  - Protected game/app directories (`Steam`, `Epic Games`, `Riot Games`, etc.) and binary extensions (`.exe`, `.dll`, `.pak`, `.asar`, etc.) in Duplicate Finder.
- **Hardware Sensor Reliability:**
  - Added automatic `powercfg /batteryreport /xml` fallback so `Design Capacity` and `Battery Health` work accurately on Lenovo and modern ACPI laptops where WMI `BatteryStaticData` fails.
  - Added native Win32 NVMe S.M.A.R.T. Health Log Page (`0x02`) fallback via `IOCTL_STORAGE_QUERY_PROPERTY` for NVMe Power-On Hours.
- **Process & CPU Alert Stability:**
  - Protected `msedgewebview2.exe`, `mydevice.exe`, and MyDevice's own WebView2 child PIDs from termination so the UI can never blank out.
  - Added `>= 700 ms` CPU refresh throttling in `MonitorState` and 3-tick sustained CPU alert debouncing to eliminate false 100% CPU notifications.
  - Fixed Light Mode contrast for the Quick Diagnose button and confirmation banners.
- **Security, Watchdog & Non-English Windows Compatibility:**
  - Base64 UTF-8 stdin piping for PowerShell 5.1 (fixes OEM Unicode path corruption and 4 KB pipe deadlocks).
  - Locale-independent parsers for `powercfg /list`, `powercfg /requests`, `ping`, `arp -a`, and `netsh`, plus UTF-8 char-boundary safety.
  - Security Audit now recognizes third-party antivirus via `SecurityCenter2`, strict BitLocker protection, UAC `ConsentPromptBehaviorAdmin`, and SmartScreen policies.
  - Fixed Threat Radar RFC1918/ULA filtering, StartupApproved disabled filtering, Watchdog self-exclusion, and OneDrive-aware Desktop report export.

## [2.8.2] - 2026-12-06
- Added safe Windows Update service pause/resume (`wuauserv`/`BITS`) during Update Cache cleanup and Storage/Cleaner hardening.

## [2.8.1] - 2026-12-06
- Fixed close-to-tray reopen recovery and stability audit improvements.

## [2.8.0] - 2026-12-06
- Added live System Tray temperature icon (Core Temp mode) via native PDH thermal zones.
