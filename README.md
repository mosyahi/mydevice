<div align="center">
  <img src="public/logo.png" alt="MyDevice Logo" width="120" height="120" />
  <h1>MyDevice</h1>
  <p><strong>Fast, lightweight, privacy-first Windows system monitor, safe storage cleaner, and local security auditor — powered by Rust &amp; Tauri v2.</strong></p>

  <p>
    <a href="https://github.com/mosyahi/mydevice/stargazers"><img src="https://img.shields.io/github/stars/mosyahi/mydevice?style=flat&logo=github" alt="GitHub Stars" /></a>
    <a href="https://github.com/mosyahi/mydevice/issues"><img src="https://img.shields.io/github/issues/mosyahi/mydevice" alt="GitHub Issues" /></a>
    <img src="https://img.shields.io/badge/Rust-1.80+-orange?logo=rust&logoColor=white" alt="Rust" />
    <img src="https://img.shields.io/badge/Tauri-v2-24C8DB?logo=tauri&logoColor=white" alt="Tauri v2" />
    <img src="https://img.shields.io/badge/React-18%20%2B%20TypeScript-3178C6?logo=typescript&logoColor=white" alt="TypeScript" />
    <img src="https://img.shields.io/badge/Platform-Windows%2010%2F11%20x64-0078D6?logo=windows&logoColor=white" alt="Windows" />
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-green.svg" alt="MIT License" /></a>
  </p>

  <p>
    <a href="#why-mydevice">Why MyDevice</a> &bull;
    <a href="#features">Features</a> &bull;
    <a href="#safety--privacy">Safety &amp; Privacy</a> &bull;
    <a href="#architecture">Architecture</a> &bull;
    <a href="#getting-started">Getting Started</a> &bull;
    <a href="#roadmap">Roadmap</a> &bull;
    <a href="#contributing">Contributing</a>
  </p>
</div>

---

## Why MyDevice?

Most Windows maintenance and monitoring tools force you to choose between bloated commercial suites packed with ads/upsells, heavy Electron apps consuming hundreds of megabytes of RAM, or juggling five separate single-purpose utilities.

**MyDevice** unifies hardware telemetry, storage analysis, safe cleaning, and local security auditing into a single native **Rust + Tauri v2** desktop application.

| Feature | MyDevice | Commercial Cleaners | Typical Electron Utilities |
| :--- | :---: | :---: | :---: |
| **Memory Footprint** | **~48 MB RAM** | 120 – 300 MB | 200 – 450 MB |
| **Installer Size** | **~4 MB (NSIS)** | 40 – 90 MB | 80 – 150 MB |
| **Telemetry / Tracking** | **None (100% Local)** | Often bundled | Varies |
| **Ads / Upsell Popups** | **None** | Frequent | Rare |
| **Multi-Threaded Disk & Hash Engine** | **Rust (`jwalk` + `BLAKE3`)** | Proprietary | Single-threaded JS |
| **Open Source** | **MIT License** | Closed source | Varies |

---

## Features

### 1. Real-Time System Monitoring
- **Processor:** Global CPU load, clock frequency, physical/logical core count, per-thread utilization grid, and live sparkline history.
- **Memory:** Physical RAM usage, available memory, and Windows pagefile/swap telemetry.
- **Graphics (GPU):** GPU utilization, dedicated VRAM usage, and temperature (via `nvidia-smi` for NVIDIA GPUs and Windows Performance Counters for Intel/AMD iGPUs).
- **Network & Disk I/O:** Live download/upload throughput (B/s), cumulative RX/TX counters, and live aggregate Disk Read/Write rates.
- **Drives, Battery & Thermal Sensors:** Partition capacity bars, battery charge/AC status, system uptime, and detected thermal sensors.

### 2. Smart Process Manager
- **Grouped Application View:** Automatically groups multi-process applications (such as Brave, Chrome, Edge, VS Code, and Electron apps) into a single expandable row showing combined CPU, combined RAM, and process count.
- **Clean App Termination:** End an entire multi-process application cleanly in one click, or expand a group to inspect and terminate individual PIDs.
- **Quick Inspection:** Real-time search by name/PID/path, multi-column sorting, and one-click **Open File Location** in Windows Explorer.

### 3. Storage & Cleaning Suite
- **Safe System Cleaner:** Preview exact sizes and file counts before cleaning `%TEMP%`, Recycle Bin, browser caches (Chrome, Edge, Brave, Firefox), crash dumps, shader caches, Windows Temp, and Windows Update download cache.
- **Developer Cache & Project Junk Cleaner:**
  - Detect and clean package manager caches (`npm`, `pnpm`, `Yarn`, `Cargo`, `pip`, `uv`, `Gradle`).
  - Scan workspace folders for heavy build/dependency directories (`node_modules`, Rust `target`, `.venv`, `.next`, `__pycache__`) and move selected folders safely to the Recycle Bin.
- **Interactive Disk Analyzer & Treemap:** Blazing-fast parallel directory traversal powered by Rust `jwalk`, visual treemap with click-to-drill-down navigation, and a Top 50 largest individual files list.
- **Duplicate File Finder:** 3-stage parallel deduplication (exact file size → partial 8 KB **BLAKE3** → full **BLAKE3** hash) with auto-select extra copies and safe Recycle Bin removal.
- **Installed Apps Manager:** Fast native Windows Registry reader listing installed software, publisher, version, estimated size, install folder shortcut, and native uninstaller launcher.

### 4. Security Center & Privacy Auditor
- **Windows Security Posture Audit:** Automated security score (0–100) evaluating Windows Defender Real-Time Protection & signature age, Windows Firewall profiles, UAC (`EnableLUA`), BitLocker drive encryption, and Windows Update recency.
- **Threat Radar:** Flags active processes running from high-risk locations (`%TEMP%`, `Downloads`, `Users\Public`) or unsigned binaries maintaining active external network connections.
- **Camera & Microphone Privacy Log:** Reads Windows `CapabilityAccessManager` Registry logs to show which desktop & UWP apps accessed your camera or microphone, timestamps, and live **Active Now** indicators.
- **Startup & Scheduled Tasks Auditor:** Inspect and remove Registry Run keys (`HKCU`/`HKLM`), Startup folder shortcuts, and active non-Microsoft Windows Scheduled Tasks.
- **Wi-Fi, Latency & Open Ports Monitor:** View Wi-Fi SSID, signal percentage, gateway, DNS servers, live ICMP ping to `1.1.1.1` & `8.8.8.8`, and active `ESTABLISHED`/`LISTENING` TCP & UDP ports mapped to process names.
- **Crash & Event Log Viewer:** Displays the latest 25 Critical and Error events from Windows System and Application logs.
- **File Hash & Security Scanner:** Single-pass streaming calculation of **MD5, SHA-1, SHA-256, and BLAKE3**, Windows Authenticode digital signature verification, direct VirusTotal link, and optional **VirusTotal API v3** lookup.

### 5. System Tools & Desktop Experience
- **SSD / HDD Health (S.M.A.R.T.):** Drive model, interface/bus type, health status, temperature, wear percentage, power-on hours, and read/write error counts.
- **Battery Health Report:** Design capacity vs. full charge capacity, battery health percentage, cycle count, and one-click native `powercfg /batteryreport` generation.
- **1-Click Power Plan Switcher:** Switch between Windows Power Plans directly from the app or System Tray menu.
- **Export Device Health Report (HTML):** Generate a standalone styled HTML diagnostic report saved to your Desktop.
- **Desktop Integration:** System Tray with live CPU/RAM/Battery tooltip, Auto-Start with Windows (`--minimized`), Smart Alerts desktop notifications, Mini Floating HUD Widget, theme customization, and global shortcut (`Ctrl + Shift + M`).

---

## Safety & Privacy

MyDevice is designed with strict local-first safety principles:

- **100% Local Execution:** No analytics, no telemetry, no background cloud sync. The only outbound network calls are explicit user actions: ICMP ping diagnostics (`1.1.1.1` / `8.8.8.8`) and optional VirusTotal hash lookups when you provide your own API key.
- **Browser Data Protection:** Browser cleaning targets *only* cache directories (`Cache_Data`, `Code Cache`, `GPUCache`, `cache2\entries`). Cookies, saved passwords, bookmarks, extensions, and sessions are **never touched**.
- **Reversible Deletion:** Disk Analyzer, Duplicate Finder, Dev Project Junk, and Startup shortcut removal move items to the **Windows Recycle Bin** via the Rust `trash` crate instead of permanently destroying files.
- **Protected System Processes:** Core Windows kernel/session processes (`System`, `csrss.exe`, `lsass.exe`, `dwm.exe`, `svchost.exe`, etc.) are blocked from bulk termination.
- **Standard User vs. Administrator Mode:** Most features work without elevation. Only privileged checks/cleaners (e.g., `C:\Windows\Temp`, `SoftwareDistribution\Download`, BitLocker status, `HKLM` startup deletion, and certain S.M.A.R.T. counters) benefit from clicking **Restart as Administrator**.

---

## Architecture

```mermaid
flowchart LR
    UI["React + TypeScript + Tailwind UI<br/>(WebView2 Frontend)"] <-->|Tauri v2 IPC Commands| Core["Rust Backend (src-tauri/src)"]
    Core --> Mon["monitor.rs<br/>sysinfo • GPU • Disk I/O • Process Kill"]
    Core --> Sto["storage.rs<br/>jwalk • BLAKE3 • rayon • trash • winreg"]
    Core --> Sec["security.rs<br/>Defender • Netstat • Privacy • Authenticode • VT"]
    Core --> Tls["tools.rs<br/>S.M.A.R.T. • Powercfg • Battery • HTML Report"]
    Core --> Sys["Desktop Shell (lib.rs)<br/>System Tray • Hotkey • Notifications • HUD"]
```

All heavy operations (directory traversal, hashing, PowerShell/CIM queries, file I/O) run off the main UI thread via Tokio `spawn_blocking` and Rayon thread pools, while background Windows subprocesses execute with `CREATE_NO_WINDOW` (`0x08000000`) to prevent console window flicker.

---

## Project Structure

```text
mydevice/
├── .github/
│   ├── ISSUE_TEMPLATE/
│   │   ├── bug_report.md
│   │   └── feature_request.md
│   └── PULL_REQUEST_TEMPLATE.md
├── public/
│   └── logo.png                    # Transparent 512x512 app logo
├── src/                            # React + TypeScript Frontend
│   ├── api.ts                      # Typed Tauri IPC command wrapper
│   ├── types.ts                    # Shared TypeScript interfaces
│   ├── App.tsx                     # App shell, polling, Smart Alerts & HUD route
│   ├── components/                 # Sidebar, Sparkline, Treemap, WidgetHud, SettingsModal, Toast
│   ├── pages/                      # Dashboard, Processes, Storage, Security, Tools
│   └── utils/                      # Byte, speed, and duration formatters
├── src-tauri/                      # Native Rust Backend (Tauri v2)
│   ├── Cargo.toml
│   ├── tauri.conf.json
│   ├── capabilities/default.json
│   ├── icons/                      # App icons (.png & multi-size .ico)
│   └── src/
│       ├── main.rs                 # Windows GUI entry point
│       ├── lib.rs                  # Tauri builder, Tray, Hotkey, IPC registration
│       ├── models.rs               # Serde data models
│       ├── monitor.rs              # CPU, RAM, GPU, Disk I/O, Process Manager
│       ├── storage.rs              # Safe/Dev Cleaner, Analyzer, BLAKE3 Duplicates, Installed Apps
│       ├── security.rs             # Audit, Threat Radar, Privacy, Startup/Tasks, Net, Events, Scanner
│       └── tools.rs                # S.M.A.R.T., Battery, Power Plans, Auto-Start, HTML Report
├── AGENTS.md                       # GitHub Flow & engineering standards
├── LICENSE                         # MIT License
└── README.md
```

---

## Getting Started

### Prerequisites

- **OS:** Windows 10 (1903+) or Windows 11 (x64) with Microsoft Edge WebView2 Runtime
- **Rust:** `rustup` / `cargo` 1.80+ (`x86_64-pc-windows-msvc` target)
- **C++ Build Tools:** Visual Studio 2022 with *Desktop development with C++* workload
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

Build outputs are created under `src-tauri/target/release/`:
- **Portable Executable:** `src-tauri/target/release/mydevice.exe`
- **NSIS Installer:** `src-tauri/target/release/bundle/nsis/MyDevice_<version>_x64-setup.exe`
- **MSI Installer:** `src-tauri/target/release/bundle/msi/MyDevice_<version>_x64_en-US.msi`

---

## Shortcuts & System Tray

| Control | Action |
| :--- | :--- |
| `Ctrl + Shift + M` | Global toggle to show/hide MyDevice from anywhere |
| **Tray Left-Click** | Restore and focus main window |
| **Tray Hover** | Live tooltip (`CPU % \| RAM % \| Battery %`) |
| **Tray Right-Click** | Open app, toggle Mini HUD Widget, switch Power Plan, or Quit |

---

## Roadmap

- [ ] **UI Polish & Native Light/Dark Design System** (true semantic light/dark themes & richer dashboard telemetry)
- [ ] **Multi-Language Support (i18n)** — English (default) & Bahasa Indonesia switcher
- [ ] **GitHub Actions CI/CD** — Automated `cargo check`, `tsc`, and tagged Windows installer releases
- [ ] **Sensor Accuracy & Security Hardening** — Deeper verification of GPU/VRAM, S.M.A.R.T., and process authenticity
- [ ] **Winget / Scoop Package Manifests** — Easy CLI installation on Windows

---

## Contributing

Contributions, bug reports, and feature ideas are very welcome! Please read [AGENTS.md](AGENTS.md) before opening a Pull Request:

1. Fork this repository and branch off `main` (`feat/...`, `fix/...`, `docs/...`, `refactor/...`).
2. Follow [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:`, `chore:`).
3. Ensure both `npm run build` and `cargo check` pass with zero errors.
4. Submit a Pull Request using the repository PR template.

---

## License

Distributed under the **MIT License**. See [LICENSE](LICENSE) for full details.

Copyright &copy; 2026 **Moch Syarif Hidayat**.
