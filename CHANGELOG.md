# Changelog

All notable changes to **MyDevice** are documented here.

## [3.5.1] - 2027-01-02

### Added
- **Per-Script PowerShell Trust in Active Shield ([#47](https://github.com/mosyahi/mydevice/issues/47)):** Added **Trust Exact Script** for unambiguous encoded PowerShell alerts. Before approving, users review the locally decoded script alongside its executable, verified parent application, launch options, and full SHA-256 digest. Rules match strictly across PIDs on all four fields, log quiet `info` activity entries without notification spam, and can be inspected or revoked individually in the Whitelist card.

### Security & Hardening
- **Disabled Broad 1-Click PowerShell Whitelisting:** Active Shield no longer offers 1-click global trust for `powershell.exe` / `pwsh.exe` so unrelated scripts remain monitored. Alert Center read-marking now matches the exact alert `title` and `detail` instead of broad substring checks.
- **IPC Window Guard for `trim_ram`:** Added `ensure_app_window` (`main` or `widget`) and enforced it on `trim_ram`.
- **GitHub Actions Maintenance:** Upgraded `actions/checkout` (`v7.0.1`), `actions/setup-node` (`v6`, `node-version: 22`), `taiki-e/install-action` (`v2.91.8`), and `softprops/action-gh-release` (`v3.1.1`) to clear Node.js 20 deprecation warnings.

### Changed & Fixed
- **Smart Auto-Updater Check:** Shortened background update checks from 6 hours to **1 hour** (automatically stopping once an update is found) and added automatic checks when returning from the System Tray / refocusing the window with a **30-minute cooldown**. Manual checks in Help still run immediately.
- **Synced Initial Version Fallback:** Updated initial `appVersion` fallback in `App.tsx`, `Sidebar.tsx`, and `HelpPage.tsx` to `3.5.1`.

## [3.5.0] - 2026-12-30

### Added
- **Deep Hardware Health Diagnostics:** Fixed NVMe Log Page `0x02` priority (with critical warning, spare threshold, and power cycle fields) and added native raw ATA S.M.A.R.T. reading (`SMART_RCV_DRIVE_DATA`) with WMI fallback, honest health scoring that never fakes `100%` when wear data is unavailable, firmware/serial metadata, and collapsible S.M.A.R.T. attribute tables.
- **Expanded Battery, RAM, Thermal/GPU & Stability Telemetry:** Added Battery manufacturer, chemistry, serial, design voltage, capacity loss, and runtime estimation; RAM installed physical/hardware reserved bytes, max capacity/speed, ECC status, and inactive XMP hint; CPU cores/threads, L2/L3 cache, VT-x/AMD-V, GPU shared VRAM, and display bit depth; plus clearer plain-language explanations for stability events.
- **MSIX / Store & WOW6432Node Startup Scanning:** Extended Startup Apps to scan Microsoft Store / MSIX startup tasks (`AppModel\SystemAppData\*\*\State`, marking policy-locked tasks read-only) and `HKCU\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Run`.
- **Task Manager-Compatible Startup & Scheduled Task Toggles:** Added non-destructive Enable/Disable toggles (`set_startup_item_enabled`) using Windows `Explorer\StartupApproved` (`0x02` / `0x03`) for `Run`, `Run32`, and `StartupFolder` plus `State` (`2` / `1`) for Store apps so disabled apps stay disabled without re-creating themselves. Added `set_scheduled_task_enabled` (`schtasks.exe /Change`, guarded against Microsoft system tasks and injection) with filter chips and confirmation modal.

### Changed & Improved
- **Redesigned Help & Guide Center (`HelpPage`):** Rebuilt into a clean 4-tab MyDevice instrument layout (**Guide**, **FAQ & Solutions**, **Live Shortcuts**, **About & Version**) with zero emojis, instant FAQ search, live synced shortcuts linking directly to Settings (`initialTab`), and anonymized system info copy.
- **Startup & Tasks Management UI:** Added active/total counters, filter chips (`All`, `Active`, `Disabled`, `Store App`), a clear note explaining why Disable is safer than Delete, primary Enable/Disable toggle buttons, and kept permanent Delete as a secondary confirmed action. Disabled startup entries and non-Microsoft scheduled tasks remain visible so they can be re-enabled in one click.

### Fixed
- **Release Notes Markdown Rendering (`WhatsNewModal`):** Added a lightweight pure React Markdown parser so `###` headings, `**bold**`, `` `code` ``, and `*italic*` render cleanly instead of displaying raw asterisks or backticks.
- **Startup Confirmation Modal Overflow:** Added `overflow-hidden` and `[overflow-wrap:anywhere]` to `confirmStartup` and `confirmDisableTask` modals and truncated long registry/task names in the table with `title` tooltips so unbroken identifiers stay neatly inside the dialog.

## [3.4.2] - 2026-12-29

### Fixed
- **Independent Global Shortcut Registration & Conflict Status:** `update_global_shortcuts` now registers each global hotkey individually instead of rolling back all shortcuts when one collides with another app, and returns per-action status so Settings shows live `ACTIVE` / `CONFLICT` badges and accurate OS registration toasts.
- **Physical Key Code (`e.code`) Recording & Matching:** Rewrote `formatShortcutFromEvent` to inspect `e.code` first (with `e.key` fallback), fixing `Ctrl+Shift+1..0` and shifted symbol combos (`!`, `@`, `#`, `_`, etc.), and expanded Rust key parsing to support brackets, semicolon, quote, backslash, navigation keys (`Insert`/`Home`/`End`/`PageUp`/`PageDown`), arrows, and `Numpad0..9`.
- **Pause Global Hotkeys While Recording & Capture-Phase In-App Listener:** Added `set_global_shortcuts_paused` (guarded by `ensure_main_window`) to temporarily unregister global shortcuts during recording so existing bindings do not fire while rebinding, and switched the in-app `keydown` listener to the capture phase.

### Changed & Improved
- **Synced Shortcut Labels:** Updated the Titlebar Command Palette badge and Sidebar *To Tray* tooltip to reflect the user's configured shortcuts instead of hardcoded `Ctrl+K` / `Ctrl+Shift+M`.

## [3.4.1] - 2026-12-29

### Changed & Improved
- **MyDevice Native Windows Identity (Default Theme & Typography):** Updated default palette to **Cool Titanium** (Dark, `#111318`) and **Cool Aluminum** (Light, `#EDF1F5`) with **Cobalt Blue** (`#3B82F6` / `#2563EB`, matching the MyDevice logo) and **Windows Native** (`Segoe UI Variable Text`) typography. Added a one-time local preference migration (`mydevice_native_identity_v341`) that updates defaults cleanly while preserving Light/Dark mode and custom hex accents. *Signal Orange*, *Warm Graphite/Paper*, and *Mono* remain selectable in Settings.
- **Beginner-Safety Confirmations & Clearer Warnings:** Added confirmation modals and plain-language risk notes across high-impact actions: Storage Cleaner (permanent Recycle Bin warning & dev cache notice), bulk trash for Duplicates & Dev Projects (Recycle Bin recoverable note), Active Shield *Block Firewall* / *End Process*, Bandwidth *BLOCK FW* (with popular browser warning), and Tools *Restart Explorer* / *Memory Diagnostic* (safe actions stay 1-click).
- **Widget & DNS Guidance:** Added unlock guidance toast when enabling widget *Click-Through* mode, plus a 1-line captive-portal hint below DNS presets in Security.

### Fixed
- **Expanded Protected System Processes:** Added `msmpeng.exe`, `securityhealthservice.exe`, `sihost.exe`, `fontdrvhost.exe`, `audiodg.exe`, and `wlanext.exe` to `PROTECTED_SYSTEM_PROCS` with regression unit tests so essential Windows Defender, audio, shell, and Wi-Fi processes cannot be accidentally terminated.

## [3.4.0] - 2026-12-29

### Added
- **Design D · Industrial Hardware Instrument Redesign:** Complete visual overhaul across all 8 pages, sub-tabs, floating widgets, StatusBar, Titlebar, Sidebar, and modals (*Command Palette*, *Diagnose*, *WhatsNew*, *Saweria*, *Toast*) using matte Dark (*Matte Obsidian*) and Light (*Pale Aluminum*) hardware instrument surfaces with zero backdrop-blur or pastel washes.
- **Desktop-Pinned Widget Engine (`always_on_bottom`):** Added native 3-mode widget window layering (`Desktop` / `Normal` / `Always on Top`, defaulting to **Desktop** so widgets sit neatly behind apps without stealing focus), persistent drag position (`WindowEvent::Moved`), 1-click screen corner snap (`snap_widget_position`), quick Pin/Float header button (`set_widget_layer_from_widget`), separate **Lock Position** vs **Click-Through**, header visibility toggle, wider opacity (`40–100%`), and size scaling (`85%` / `100%` / `115%`).
- **4 New Industrial Mini HUD Widgets (8 Total Styles):** Added **Desktop Clock & Telemetry** (`clock`), **Analog Instrument Cluster** (`gauges`), **Network & Disk Radar** (`net`), and **Vertical Desktop Dock** (`vertical`) alongside *Pill*, *Classic*, *Gamer*, and *Power*, all with live previews in Widget Studio.
- **Appearance & Aesthetics Studio:** Added 3 surface material presets (*Obsidian/Aluminum*, *Carbon OLED/Pure White*, *Warm Graphite/Paper*), 8 accent themes (*Signal Orange*, *Ocean Blue*, *Emerald*, *Amber*, *Violet*, *Crimson Rose*, *Industrial Teal*, *Acid Lime*) plus a live **Custom Hex Color Picker**, corner radius presets (*Sharp* / *Standard* / *Soft*), UI scale (`90%` / `100%` / `110%`), typography presets (*Default* / *Mono* / *Clean*), **Compact Icon-Only Sidebar**, instrument ruler ticks toggle, bottom Status Bar toggle, reduced motion toggle, and Web Audio instrument alert chime with *Test Sound*.
- **Redesigned 4-Tab System Tools:** Split the dense single-tab layout into 4 focused tabs — **Power & Performance** (universal Windows Power Mode + adaptive OEM Thermal + Daily Quick Controls), **Auto-Booster** (guided 2-column layout + clean 3-source *Add App* modal), **Quick Utilities** (category filters + clear safety/impact badges + dismissible log bar), and **Privacy** (live score, status/category filter chips, and instant search).
- **Redesigned Tactical Active Shield Console:** Replaced the cramped 5-column sensor row with a compact status strip and balanced 7:5 two-column console featuring severity filter chips (`All` / `High` / `Medium` / `Info`), inset monospace alert details, 5 clean horizontal sensor rows, and a standalone **Trusted Whitelist** card.

### Changed & Improved
- **Titlebar Quick Controls:** Added a **Light / Dark** toggle button between `FOCUS` and `ID`/`EN`, switched **Alert** and **Light/Dark** buttons to crisp `26px` icon-only pills, standardized right-cluster pill heights, and refined the **Restart to Update** button with matte solid styling and green LED indicator.
- **Smaller Production Stylesheet:** Removed legacy slate/gradient/blur utility classes across all `.tsx` components (`0` remaining), shrinking the compiled CSS bundle significantly.

### Fixed
- **Dev Mode Single-Instance Guard:** Guarded `tauri_plugin_single_instance::init` with `!cfg!(debug_assertions)` in `src-tauri/src/lib.rs` so `tauri dev` can run safely alongside an installed MyDevice release binary without waking it.
- **Light/Dark Scrollbar Sync:** Updated scrollbar colors in `src/index.css` to follow `--ind-line-strong` and `--ind-muted` tokens cleanly across all surface presets.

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
