<div align="center">
  <img src="public/logo.png" alt="MyDevice Logo" width="112" height="112" />
  <h1>MyDevice</h1>
  <p><strong>Lightweight, open-source Windows desktop utility for real-time system monitoring, safe storage cleaning, and local security auditing — built with Rust &amp; Tauri v2.</strong></p>

  <p>
    <img src="https://img.shields.io/badge/Rust-1.80+-orange?logo=rust&logoColor=white" alt="Rust" />
    <img src="https://img.shields.io/badge/Tauri-v2-24C8DB?logo=tauri&logoColor=white" alt="Tauri v2" />
    <img src="https://img.shields.io/badge/Platform-Windows%2010%2F11-0078D6?logo=windows&logoColor=white" alt="Windows" />
    <img src="https://img.shields.io/badge/License-MIT-green.svg" alt="MIT License" />
  </p>
</div>

---

## Overview

**MyDevice** is an all-in-one, privacy-first Windows desktop application designed to replace bloated system utilities. Powered by a native **Rust** backend and a lightweight **Tauri v2 + React** UI, it runs locally with zero telemetry, zero ads, and a tiny memory footprint (~48 MB RAM).

## Key Features

- **Real-Time System Monitoring:** Live CPU (total & per-thread), RAM & Swap, GPU & VRAM, Network throughput, Disk I/O, uptime, battery status, and temperature sensors.
- **Smart Process Manager:** Grouped app view for multi-process applications (e.g., Chromium browsers / Electron apps), sortable by CPU/RAM/PID, with safe process & process-tree termination.
- **Storage & Cleaning Suite:**
  - **Safe Cleaner:** Preview & clean `%TEMP%`, Recycle Bin, browser caches (without touching logins/cookies), crash dumps, and developer package caches (`npm`, `pnpm`, `pip`, `cargo`, `gradle`).
  - **Visual Disk Analyzer & Treemap:** Multi-threaded Rust (`jwalk`) directory scanner with interactive drill-down treemap and top-50 largest files list.
  - **Duplicate Finder:** Fast 3-stage duplicate file detection powered by parallel **BLAKE3** hashing.
  - **Dev Project Junk & Installed Apps:** Find heavy `node_modules` / `target` / `.venv` folders and manage installed Windows applications.
- **Security Center & Privacy Audit:**
  - Windows Security posture audit (Defender, Firewall, UAC, BitLocker, Windows Update).
  - **Threat Radar:** Flags processes running from risky folders (`%TEMP%`, `Downloads`, `Public`) or unsigned binaries with external connections.
  - **Camera & Microphone Privacy Log:** Tracks apps that accessed webcam/microphone via Windows Registry.
  - **Startup & Scheduled Tasks Auditor**, **Wi-Fi / Ping & Open Ports Monitor**, **Event Log Viewer**, and **File Hash Scanner** (MD5, SHA-1, SHA-256, BLAKE3 + Authenticode + optional VirusTotal v3 lookup).
- **System Tools:** SSD/HDD S.M.A.R.T. health, Battery Health report, 1-click Power Plan switcher, Auto-Start with Windows, HTML Health Report export, System Tray integration, Mini HUD Widget, and global hotkey (`Ctrl+Shift+M`).

## Tech Stack

- **Backend:** Rust (`tauri`, `sysinfo`, `jwalk`, `blake3`, `rayon`, `trash`, `winreg`, `tokio`, `reqwest`)
- **Frontend:** React 18, TypeScript, Tailwind CSS v4, Vite, Lucide Icons
- **Desktop Runtime:** Tauri v2 (Windows WebView2)

## Getting Started (Local Development)

### Prerequisites

- **Windows 10 / 11** (with WebView2 Runtime — pre-installed on Windows 11)
- **Rust toolchain** (`rustup` / `cargo` with MSVC target)
- **Visual Studio Build Tools** (Desktop development with C++)
- **Node.js 20+** and `npm`

### Installation & Run

```powershell
# 1. Clone the repository
git clone https://github.com/mosyahi/mydevice.git
cd mydevice

# 2. Install frontend dependencies
npm install

# 3. Run in development mode (hot-reload)
npm run tauri dev

# 4. Build production desktop binary & installers (.exe / .msi)
npm run tauri build
```

Production outputs are generated in `src-tauri/target/release/`:
- Portable executable: `src-tauri/target/release/mydevice.exe`
- NSIS Installer: `src-tauri/target/release/bundle/nsis/`
- MSI Installer: `src-tauri/target/release/bundle/msi/`

## Contributing

Contributions are welcome! Please follow our workflow in [AGENTS.md](AGENTS.md):
1. Fork the repo and create a feature/fix branch (`feat/...`, `fix/...`, `docs/...`).
2. Follow Conventional Commits (`feat:`, `fix:`, `chore:`, `docs:`, `refactor:`).
3. Open a Pull Request using our PR template.

## License

This project is licensed under the [MIT License](LICENSE) — Copyright (c) 2026 Moch Syarif Hidayat.
