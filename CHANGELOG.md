# Changelog

All notable changes to **MyDevice** are documented here.

## [3.3.2] - 2026-12-28

### Fixed
- **Active Shield False Positives on Signed Updaters:** Added lazy, mtime-cached Windows Authenticode verification (`Get-AuthenticodeSignature` via safe stdin helper, zero `MonitorState` lock contention, UNC/control-char guards) so `Valid` binaries signed by trusted publishers (e.g., Microsoft Corporation Visual Studio `BackgroundDownload.exe` in `%TEMP%`) no longer trigger false drop-zone or high-severity outbound alerts, while suspicious C2 ports and LOLBin command-line detections remain strictly enforced.
- **Outbound Alert Spam & Multi-IP Aggregation:** Grouped outbound Active Shield alerts per `(PID, rule)` so multi-endpoint connections from one process collapse into a single summary alert card (e.g., `(6 connections) — 13.85.16.224:443 & 5 more`), with a 10-minute TTL dedup window.
- **1-Click Whitelist & Alert Center Cleanup:** Extended Active Shield whitelist matching to support full executable paths in addition to process names and fingerprints, deduplicated unread shield alerts in Alert Center, and made `+ Trust (Whitelist)` dismiss all matching threat cards and mark matching unread alerts as read in one click.

## [3.3.1] - 2026-12-28

### Fixed
- **Startup Freeze / `Not Responding` Deadlock:** Eliminated an AB-BA deadlock on startup between `TrayMenuState` mutex locking (from `async fn set_tray_icon_mode`) and main-thread Tauri commands (`set_app_language`, `update_global_shortcuts`, `sync_tray_focus_state`) by cloning `TrayMenuItems` handles and releasing the lock prior to menu updates, and converting all three commands to `async fn`.
- **Manual Update Check Sync:** Clicking *Check for Updates* in *Help & Guide* now also triggers Tauri's signed auto-updater check so the Titlebar *Restart to Update* button appears immediately without restarting the app.

## [3.3.0] - 2026-12-28

### Added
- **System Tray Pro:** Redesigned the native Windows System Tray menu with live `CheckMenuItem` state indicators, a **Taskbar Icon Mode** submenu (*Temp °C* / *CPU %* / *Logo*), adaptive **Power & OEM Thermal** submenu (with fast Lenovo LOQ/Legion detection), 1-click **Quick Clean (`%TEMP%` + Recycle Bin)**, **Active Shield Scan**, **Focus Mode**, quick page jump, system actions, and dynamic shortcut hints.
- **Custom Keyboard Shortcuts (Global & In-App):** Added `shortcuts.rs` and a dedicated **Shortcuts** tab in Settings featuring a Click-to-Record keybinding editor, real-time OS re-registration for Global hotkeys (*Toggle Window*, *Toggle Mini HUD*, *Trim RAM*, *Quick Diagnose*), customizable In-App navigation/action hotkeys, and OS-reserved/duplicate guards.
- **Antivirus Companion (Windows Defender Custom Scan & Signature Update):** Added native `defender.rs` (`MpCmdRun.exe`) integration inside *Security → Audit* for on-demand Folder, File, or USB drive scans (`-Scan -ScanType 3 -File`) and 1-click Defender definition updates (`-SignatureUpdate`).
- **Active Shield Whitelist Manager & Live Pulse:** Added `ActiveShieldWhitelist` management UI, a `+ Trust (Whitelist)` button per alert (trusts process name or fingerprint), and live scan pulse/metadata inside *Security → Active Shield*.
- **Mode Hemat RAM (Lite Mode):** Added a low-RAM toggle across the Titlebar, Status Bar, and Settings that slows polling (`≥ 3.5s` visible / `≥ 15s` tray), strips compositor-heavy CSS blur/shadows/animations (`html.lite-mode`), and trims WebView2 working set on activation (`trim_app_memory`).
- **Live Status Bar Footer & Dark/Light UI Polish:** Added a desktop-native `StatusBar` footer showing Active Shield status, Lite Mode toggle, Focus/Boost badge, primary temperature, free RAM, CPU %, battery, and version, plus refined Light Theme card elevation, border contrast, `<kbd>` readability, and `prefers-reduced-motion` support.

### Fixed
- **Active Shield State Lookup & Async Execution:** Fixed `run_active_shield_scan` Tauri state lookup panic (`State<'_, Arc<Mutex<MonitorState>>>`) and moved scanning off the UI thread (`async fn` + `spawn_blocking`).
- **Decoupled LOLBins Refresh Cadence:** Separated `last_cmd_refresh` from snapshot polling inside `ShieldBaseline` so background Active Shield scans are never starved by UI telemetry ticks.
- **Auto-Updater Post-Update Flag:** Persisted `mydevice_post_update_v1` only after download/install finishes, with cleanup on error.
- **Localization & Consistency Polish:** Wrapped remaining hardcoded Indonesian Rust error messages with `tr()` / `i18n::err()`, synced `privacyMask` to the Mini HUD Classic header, and removed the legacy `"MyDevice Pro"` heading from exported HTML health reports.

### Security & Dependencies
- **Expanded Main-Window IPC Guards:** Enforced `ensure_main_window` across all new and hardened privileged commands (`run_defender_custom_scan`, `run_defender_signature_update`, `run_active_shield_scan`, `update_global_shortcuts`, `sync_tray_focus_state`, `trim_app_memory`, `toggle_widget`, `set_app_language`, `send_desktop_notification`).
- **Defender Scan Target Hardening:** Enforced absolute `MpCmdRun.exe` resolution, `CREATE_NO_WINDOW`, zero `cmd.exe`, and strict UNC/control-char/non-absolute/symlink rejection for custom scan paths.
- **Compatible Dependency Updates:** Updated `package-lock.json` and `Cargo.lock` compatible SemVer packages (`@types/react`, `field-offset`, `zbus`, `chrono`, `tokio`, `rustls`, `trash`, `hyper`, `tauri-plugin`, `muda`) with `0` npm vulnerabilities.

## [3.2.0] - 2026-12-20

### Added
- **Signed Auto-Updater (`Restart to Update`):** Integrated official Tauri v2 `tauri-plugin-updater` and `tauri-plugin-process` with Ed25519 signature verification against GitHub Releases (`latest.json` + `.sig`, zero API rate limits). Clicking **Restart to Update** in the Titlebar downloads, verifies, installs passively, and relaunches automatically.
- **Post-Update "What's New" Banner & Modal:** Shows a dismissible update banner after upgrading so users can review release notes in one click (without bothering first-time installs).
- **Active Shield (Real-Time Local Protection):** Added dedicated `active_shield.rs` engine with 5 toggleable sensors complementing Windows Defender — *LOLBins & Temp/Downloads execution*, *Outbound C2 / suspicious port monitor* (`iphlpapi.dll`), *Hosts `BLAKE3` integrity & Startup persistence*, *Wi-Fi ARP / MITM gateway MAC guard* (`GetIpForwardTable` + `GetIpNetTable`), and *Camera/Mic privacy log* — plus 1-click containment (*Block Firewall*, *End Process*, *Check Hash*, *Allow/Whitelist*).
- **Titlebar Alert Center:** Added a unified notification bell popover combining Active Shield detections and system warnings (CPU/RAM/Temp/Battery) with read/clear actions.
- **Adaptive Power Mode & OEM Thermal Control:** Added dynamic `powrprof.dll` **Windows Power Mode Overlays** (*Best Efficiency* / *Balanced* / *Best Performance*) for Modern Standby laptops (classic `powercfg` plans remain automatic on desktops), plus auto-detected **Lenovo LOQ/Legion OEM Thermal Mode** (`Quiet` / `Balance` / `Performance`) via `LENOVO_GAMEZONE_DATA` WMI.
- **Redesigned System Tools & Privacy Hardening (14 Tweaks):** Grouped quick actions (including **Restart Explorer**), streamlined Auto-Booster Command Center, and expanded reversible HKCU privacy controls from 4 to 14 tweaks across 3 categories (including *Show File Extensions*, *Block Silent Bloatware*, *Clipboard Cloud Sync*, and *Windows Recall Guard*) with live Privacy Score and 1-click *Apply All Safe*.
- **Hardware Health+ & 1-Click `Optimize Now`:** Added a Unified Device Health Score (`0–100`) banner with clickable status pills, **NVMe Deep S.M.A.R.T.** (TBW, Total Read, Media Errors, Unsafe Shutdowns, Available Spare %, NTFS TRIM status), local **Battery Wear History** sparkline, **Session Peak Thermal & Throttling** tracker, **Device Manager Driver Error Checker** (`ConfigManagerErrorCode != 0`), and a safe 1-click **Optimize Now** button on Overview (*Trim RAM* + *24h-protected Temp clean* + *Flush DNS*).
- **Optional Periodic Support Prompt:** Respectful Saweria modal shown at most once every 30 days after 5+ opens (paused during Focus/Auto-Booster, with permanent opt-out).

### Performance
- **Native Win32 Migrations:** Replaced periodic PowerShell battery polling with `powrprof.dll::CallNtPowerInformation`, migrated Storage/Cleaner/Duplicate directory walking to parallel Win32 `FindFirstFileExW` (`FindExInfoBasic` + `FIND_FIRST_EX_LARGE_FETCH` + Rayon) with 256 KB BLAKE3 buffers, and switched TCP/UDP connection listing to native `iphlpapi.dll` (`GetExtendedTcpTable` / `GetExtendedUdpTable`).
- **Caching & Parallelism:** Added 750 ms `MonitorState` snapshot cache, 45 s Security Audit TTL cache, 60 s driver check cache, 30-minute community stats cache, and parallelized Network Diagnostics via `std::thread::scope`.
- **Frontend Efficiency:** Memoized 24-hour chart calculations (`useMemo`), lazy-loaded Storage & Security sub-tabs, wrapped `Titlebar`/`Sidebar` in `React.memo`, added `isVisible` hide-to-tray polling guards, and moved `jwalk` to non-Windows targets.

### Fixed
- **Native Flush DNS on Windows 11 24H2+/25H2:** Switched DNS flushing to native `dnsapi.dll::DnsFlushResolverCache()` so **Flush DNS** works instantly without elevation (falling back to `ipconfig /flushdns` with clear error reporting).
- **AC Bypass / Conservation Mode Badge:** Battery Health and Mini HUD now accurately show `AC Bypass / Conservation Mode` when plugged in at `0.0 W` instead of mislabeling as charging.
- **Anti-403 GitHub Updates & Community Stats:** Added non-API `releases/latest` redirect fallback for update checks and disk cache + CDN `img.shields.io` JSON fallback so Download & Star badges remain visible under API rate limits.
- **Mini HUD, Settings & Specs Polish:** Fixed Light Mode text contrast across all 4 HUD presets, true frameless transparency, System Tray *Unlock Mini HUD Click-Through*, 64-bit GPU VRAM in Specs, dynamic `getVersion()` label in Help, and simplified Settings Tab 5 (*Auto-Clean & Reset*).

### Security
- **Main-Window IPC Gate:** Enforced `ensure_main_window` across 25 privileged backend Tauri commands.
- **Hardened Execution & Path Validation:** Removed relative binary fallbacks in `sysbin.rs`, qualified `powercfg.exe` and `manage-bde.exe`, added strict Startup Registry/folder allowlists and Registry-verified uninstaller launch, enforced UNC/control-char/reparse-point/cloud-only guards across file/storage/firewall/lock paths, moved battery reports to `%LOCALAPPDATA%\MyDevice\reports`, and required printable ASCII for stored API keys.
- **Dynamic System32 DLL Loading:** Loaded optional Win32 APIs (`PowerGetEffectiveOverlayScheme`, `PowerSetActiveOverlayScheme`, `DnsFlushResolverCache`) strictly from System32 using `LOAD_LIBRARY_SEARCH_SYSTEM32`.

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
