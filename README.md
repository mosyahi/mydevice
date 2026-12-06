<div align="center">
  <img src="public/logo.png" alt="MyDevice Logo" width="116" height="116" />
  <h1>MyDevice</h1>
  <p><strong>Lightweight, open-source Windows desktop suite for real-time system monitoring, safe storage cleaning, and local security auditing — built with Rust &amp; Tauri v2.</strong></p>

  <p>
    <a href="https://github.com/mosyahi/mydevice/releases/latest"><img src="https://img.shields.io/github/v/release/mosyahi/mydevice?label=Download&color=10b981" alt="Latest Release" /></a>
    <a href="https://github.com/mosyahi/mydevice/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/mosyahi/mydevice/ci.yml?label=CI" alt="CI Status" /></a>
    <a href="https://github.com/mosyahi/mydevice/stargazers"><img src="https://img.shields.io/github/stars/mosyahi/mydevice?style=flat&logo=github" alt="GitHub Stars" /></a>
    <img src="https://img.shields.io/badge/Rust-1.80+-orange?logo=rust&logoColor=white" alt="Rust" />
    <img src="https://img.shields.io/badge/Tauri-v2-24C8DB?logo=tauri&logoColor=white" alt="Tauri v2" />
    <img src="https://img.shields.io/badge/Platform-Windows%2010%2F11%20x64-0078D6?logo=windows&logoColor=white" alt="Windows" />
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-green.svg" alt="MIT License" /></a>
  </p>

  <p>
    <a href="#screenshots">Screenshots</a> &bull;
    <a href="#why-mydevice">Why MyDevice</a> &bull;
    <a href="#features">Features</a> &bull;
    <a href="#safety--privacy">Safety &amp; Privacy</a> &bull;
    <a href="#architecture">Architecture</a> &bull;
    <a href="#getting-started">Getting Started</a> &bull;
    <a href="#contributing">Contributing</a>
  </p>

  <br />

  <img src="docs/screenshots/dashboard.png" alt="MyDevice System Overview Dashboard" width="100%" />
</div>

---

## Screenshots

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/storage.png" alt="Storage & Dev Cleaner" /><br />
      <sub><strong>Safe &amp; Developer Cache Cleaner</strong> — detects GBs of Temp, Browser, npm, Cargo, Pip &amp; Update caches</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/tools.png" alt="System Tools & Privacy Tweaker" /><br />
      <sub><strong>System Tools &amp; Privacy Tweaker</strong> — 1-click Power Plans, reversible Privacy tweaks &amp; S.M.A.R.T.</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/command-palette.png" alt="Command Palette Ctrl+K" /><br />
      <sub><strong>Command Palette (<code>Ctrl+K</code>)</strong> — instant keyboard navigation &amp; quick actions</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/help.png" alt="Help & Guide" /><br />
      <sub><strong>Built-in Guide, Shortcuts &amp; Update Checker</strong> — EN/ID bilingual support</sub>
    </td>
  </tr>
</table>

---

## Why MyDevice?

Most Windows monitoring and maintenance utilities force you to pick between ad-heavy commercial cleaners, sluggish Electron apps eating hundreds of megabytes of RAM, or juggling five separate single-purpose tools.

**MyDevice** brings real-time hardware telemetry, multi-threaded Rust disk analysis, safe cleaning, and local security auditing into a single native **Rust + Tauri v2** desktop app with zero telemetry and zero ads.

| Capability | MyDevice v2.8.1 | Commercial Cleaners | Typical Electron Utilities |
| :--- | :---: | :---: | :---: |
| **Installer Size** | **2.75 MB (NSIS, LTO)** | 40 – 90 MB | 80 – 150 MB |
| **Steady-State CPU (`mydevice.exe`)** | **~0.1–0.3% (Native Win32/PDH)** | 1 – 5% + services | 1 – 4% |
| **Core Process RAM** | **~15.5 MB private** | 120 – 400 MB | 200 – 500 MB |
| **Background RAM (System Tray)** | **~18 MB total (Auto-Trim)** | 100 – 300 MB | 180 – 450 MB |
| **Telemetry / Tracking** | **None (100% Local)** | Often bundled | Varies |
| **Ads / Upsell Popups** | **None** | Frequent | Rare |
| **Disk & Duplicate Engine** | **Rust (`jwalk` + `BLAKE3` + `rayon`)** | Proprietary | Single-threaded JS |
| **Frameless Native Dark & Light UI** | **Built-in + 4 Accent Themes** | Limited | Heavy |
| **License** | **MIT Open Source** | Closed source | Varies |

---

## Features

### 1. Real-Time System Overview Dashboard
- **System Health Insight Banner & Quick Actions:** Live 1-line status diagnosis (RAM pressure, low disk C:, active camera/mic) alongside 1-click *Safe RAM Trim* (`K32EmptyWorkingSet`), *Quick Clean*, *Flush DNS*, *Focus Mode*, *Export HTML*, *Compact / Full View* toggle, and inline *Power Plan* switching.
- **Live Taskbar Temperature Icon (Core Temp Mode):** Continuously renders a high-contrast, color-coded temperature badge (`<55°C` Sky Blue, `55–74°C` Amber, `>=75°C` Coral Red) directly in the Windows System Tray via native PDH ACPI thermal zones (no Admin required, runs in background at <0.05% CPU even while minimized to tray), toggleable from Settings or the Tray right-click menu.
- **Persistent 24-Hour Telemetry History:** Lightweight local 1-minute ring buffer (`%LOCALAPPDATA%\MyDevice\telemetry_24h.json`, ~90 KB max) with `1H` / `6H` / `24H` CPU & RAM trend visualization and Peak/Avg stats — plus live System Tray hover tooltip (Temp, CPU, RAM GB, GPU, Battery).
- **Processor & Per-Thread Matrix:** Global CPU load, clock speed, physical/logical core count, sparkline history, and live per-thread distribution grid.
- **Memory & Swap:** Used, available, and pagefile/swap usage in real time.
- **GPU & Accurate 64-Bit VRAM:** Live GPU load, temperature, and exact 64-bit VRAM detection (reads `nvidia-smi` for NVIDIA GPUs and 64-bit Windows Display Class Registry `qwMemorySize` for Intel Arc / AMD / iGPUs to avoid the 32-bit WMI 2 GB/4 GB cap).
- **Network & Physical Disk I/O:** Live download/upload throughput, cumulative RX/TX, physical disk Read/Write speeds, Wi-Fi SSID/signal/link speed, gateway, and live ping (`1.1.1.1` / `8.8.8.8`).
- **Top Active Applications & Cleaner Preview:** Live top-6 RAM/CPU consumers right on the dashboard plus instant cleanable cache estimates.

### 2. Smart Process Manager, Dev Port Killer & Per-App Bandwidth
- **Grouped Application View:** Automatically combines multi-process apps (Brave, Chrome, Edge, VS Code, Electron apps) into one expandable row with combined RAM, CPU, and process count badge.
- **Dev Port Manager & 1-Click Port Killer:** Inspect active listening TCP/UDP ports with instant `DEV` highlights (`3000`, `5173`, `8000`, `8080`, `3306`, `5432`, etc.) and free stuck dev servers in 1 click while protecting critical Windows system processes.
- **Per-App Bandwidth & Socket Monitor:** Track live network/socket transfer rates, session totals, and remote endpoints per application using native Win32 `GetProcessIoCounters` — with 1-click **Block Internet** in Windows Firewall directly from any row.
- **Complete App Termination:** End an entire multi-process application cleanly in one click (`taskkill /F /T /IM`), or expand to inspect and terminate individual PIDs.
- **Search, Sort & Inspect:** Instant search by name, port, PID, or path + 1-click **Open File Location** in Windows Explorer.

### 3. Storage & Cleaning Suite
- **Safe System & Developer Cleaner + Scheduled Auto-Clean:** Preview exact sizes and file counts before cleaning `%TEMP%`, Recycle Bin, browser caches (Chrome, Edge, Brave, Firefox — *never touches logins or cookies*), crash dumps, shader caches, and developer caches (`npm`, `pnpm`, `Yarn`, `Cargo`, `pip`, `uv`, `Gradle`) — plus optional scheduled & low-disk `%TEMP%` auto-clean in Settings.
- **Visual Interactive Treemap & Disk Analyzer:** Parallel Rust `jwalk` directory traversal with click-to-drill-down treemap tiles and Top 50 largest individual files.
- **BLAKE3 Duplicate File Finder:** 3-stage parallel deduplication (exact size → 8 KB partial **BLAKE3** → full **BLAKE3**) with auto-select extra copies and safe Recycle Bin removal.
- **Dev Project Junk & Installed Apps Manager:** Find heavy `node_modules`, Rust `target`, `.venv`, `.next`, and `__pycache__` folders, and browse/uninstall installed Windows apps directly from Registry.

### 4. Security Center, Watchdog & Firewall
- **Windows Security Posture Audit (0–100):** Checks Windows Defender Real-Time Protection & signature age, Windows Firewall profiles, UAC (`EnableLUA`), BitLocker encryption, Windows Update recency, SmartScreen Filter, Remote Desktop (RDP) exposure, and Controlled Folder Access.
- **Live Security & Privacy Watchdog:** Background monitor that alerts you via Windows desktop notifications and logs whenever an app starts accessing your Camera/Microphone or adds a new Startup entry.
- **1-Click App Firewall Blocker:** Block or unblock inbound & outbound internet access for any `.exe` via Windows Defender Firewall rules managed cleanly under `MyDevice Block - *`.
- **LAN / Wi-Fi Device Scanner:** Discovers active devices on your local network (IP, MAC address, interface) from the Windows ARP table.
- **Threat Radar:** Flags running processes executing from risky paths (`%TEMP%`, `Downloads`, `Users\Public`) or unsigned binaries maintaining external network connections.
- **Camera & Microphone Privacy Log:** Reads Windows `CapabilityAccessManager` Registry keys with live **Active Now** badges and last-used timestamps.
- **Startup Impact & Scheduled Tasks Auditor** (`High`/`Medium`/`Low` boot impact ratings), **Open Ports & Wi-Fi Monitor**, **Crash/Event Log Viewer**, and **File Hash Scanner** (MD5, SHA-1, SHA-256, BLAKE3 + Authenticode digital signature + optional VirusTotal API v3).

### 5. System Tools, Productivity & UX
- **Windows Privacy & Telemetry Tweaker:** 4 safe, reversible HKCU privacy toggles (*Advertising ID*, *Tailored Experiences*, *Start Menu Bing Search*, *Windows Tips*) with a 1-click **Restore Default Windows** button.
- **Focus / Gaming Mode:** 1-click switches Power Plan to High Performance (restoring your previous plan when turned off), launches the Mini Floating HUD Widget, and mutes non-critical alerts.
- **Command Palette (`Ctrl + K`):** Fast keyboard-first palette to jump to any module or trigger system actions instantly.
- **SSD S.M.A.R.T. Health, Battery Health & HTML Report Export:** Inspect drive wear/temperature, battery capacity/cycle count, and export a standalone styled HTML Health Report to your Desktop.
- **Desktop Native Polish:** Custom frameless titlebar matching Dark & Light themes, 4 full-app accent palettes (*Steel Blue*, *Emerald*, *Amber*, *Indigo*), Dual Language (**EN / ID**), Single-Instance lock, System Tray live tooltip, global hotkey (`Ctrl + Shift + M`), built-in **Help & Guide**, and **GitHub Releases Update Checker**.

---

## Safety & Privacy

- **100% Local & Zero Telemetry:** No analytics, no tracking, no accounts. Outbound requests happen only on explicit user actions (ICMP ping, optional VirusTotal hash lookup with your own key, or clicking *Check for Updates*).
- **Strict Security Hardening:**
  - Enforced **Content Security Policy (CSP)** in `tauri.conf.json` and **least-privilege Tauri v2 Capabilities** (Mini HUD `widget` window is isolated without dialog, opener, or notification permissions).
  - **Zero `cmd.exe` shell invocations** across the entire Rust backend — file opening and UAC elevation use native Win32 `ShellExecuteW`, and uninstallers spawn executables directly.
  - **Symlink & NTFS Reparse-Point Protection:** Cleaner and Trash operations explicitly reject symlinks, directory junctions (`FILE_ATTRIBUTE_REPARSE_POINT`), drive roots, and critical Windows system directories.
  - Untrusted file paths passed to PowerShell via **stdin** (`Stdio::piped`), strict RFC 4122 UUID validation for Power Plans, and **HTTPS-only + 10s timeout** on all outbound TLS requests.
  - Full HTML escaping on exported diagnostic reports.
- **Reversible Operations:** Disk Analyzer, Duplicate Finder, Dev Project Junk, and Startup shortcut removal move items safely to the **Windows Recycle Bin** via the Rust `trash` crate. Browser cleaning never touches cookies, sessions, bookmarks, or passwords.
- **Protected Windows Core Processes:** Critical OS processes (`System`, `csrss.exe`, `lsass.exe`, `dwm.exe`, `svchost.exe`, `MsMpEng.exe`, `explorer.exe`, etc.) cannot be bulk-terminated or blocked via Windows Firewall.

---

## Architecture

```mermaid
flowchart LR
    UI["React 18 + TypeScript + Tailwind v4<br/>Frameless Titlebar • Command Palette • Themes"] <-->|Tauri v2 Typed IPC| Core["Native Rust Backend (src-tauri/src)"]
    Core --> Mon["monitor.rs<br/>sysinfo • 64-bit GPU • Physical Disk I/O • Process Killer"]
    Core --> Sto["storage.rs<br/>jwalk • BLAKE3 • rayon • trash • winreg"]
    Core --> Sec["security.rs<br/>Audit • Firewall Blocker • LAN ARP • Privacy • VT v3"]
    Core --> Tls["tools.rs<br/>S.M.A.R.T. • Privacy Tweaker • Powercfg • HTML Report"]
    Core --> Sys["Desktop Shell (lib.rs)<br/>Single-Instance • Tray • Global Hotkey • Mini HUD"]
```

---

## Shortcuts & System Tray

| Control | Action |
| :--- | :--- |
| `Ctrl + K` | Open Command Palette (quick navigation & system actions) |
| `Ctrl + Shift + M` | Global hotkey to show / hide MyDevice from anywhere |
| `Esc` | Close active modal or Command Palette |
| **Tray Left-Click** | Restore and focus main window |
| **Tray Hover** | Live tooltip (`CPU % \| RAM % \| Battery %`) |
| **Tray Right-Click** | Open app, toggle Mini HUD Widget, switch Power Plan, or Quit |

---

## Getting Started

### Prerequisites

- **OS:** Windows 10 (1903+) or Windows 11 (x64) with Microsoft Edge WebView2 Runtime
- **Rust:** `rustup` / `cargo` 1.80+ (`x86_64-pc-windows-msvc` target)
- **C++ Build Tools:** Visual Studio 2022 with *Desktop development with C++*
- **Node.js:** v20+ and `npm`

### Local Development

```powershell
# 1. Clone the repository
git clone https://github.com/mosyahi/mydevice.git
cd mydevice

# 2. Install frontend dependencies
npm install

# 3. Launch in development mode (Vite HMR + Rust live rebuild)
npm run tauri dev
```

### Production Build

```powershell
# Verify TypeScript & Vite bundle
npm run build

# Verify Rust backend
cd src-tauri; cargo check; cd ..

# Build optimized Windows portable .exe & installers (.msi / NSIS .exe)
npm run tauri build
```

Production outputs are generated under `src-tauri/target/release/`:
- **Portable Executable:** `src-tauri/target/release/mydevice.exe`
- **NSIS Installer:** `src-tauri/target/release/bundle/nsis/MyDevice_2.5.0_x64-setup.exe`
- **MSI Installer:** `src-tauri/target/release/bundle/msi/MyDevice_2.5.0_x64_en-US.msi`

---

## Roadmap

- [ ] **GitHub Actions CI/CD Auto-Release** — automated `cargo check`, `tsc`, and tagged Windows installer releases
- [ ] **Native Rust WMI/Win32 Migration** — replace remaining PowerShell CIM queries with direct `windows` crate bindings for even faster cold start
- [ ] **Full i18n String Coverage** — complete English & Indonesian translations across every secondary tab
- [ ] **Winget & Scoop Manifests** — one-command installation on Windows (`winget install mosyahi.mydevice`)

---

## Contributing

Contributions, bug reports, and feature ideas are welcome! Please review [AGENTS.md](AGENTS.md) before opening a Pull Request:

1. Fork this repository and branch off `main` (`feat/...`, `fix/...`, `docs/...`, `refactor/...`).
2. Follow [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:`, `chore:`).
3. Ensure both `npm run build` and `cargo check` pass with zero errors.
4. Submit a Pull Request using the repository PR template.

---

## License

Distributed under the **MIT License**. See [LICENSE](LICENSE) for full details.

Copyright &copy; 2026 **Mosyahi**.
