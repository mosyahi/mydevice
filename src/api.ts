import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import type {
  ActionResponse,
  ActiveShieldConfig,
  ActiveShieldScanResult,
  AppBandwidthEntry,
  AppLanguage,
  BatteryHealthReport,
  CleanResult,
  CleanerCategory,
  DefenderScanResult,
  DevJunkScanResult,
  DeviceDriverHealthReport,
  DiagnosticReport,
  DiskHealthInfo,
  DnsStatusReport,
  DuplicateScanResult,
  FileLockReport,
  FileSecurityReport,
  FirewallRuleItem,
  GithubCommunityStats,
  GlobalShortcutsConfig,
  GlobalShortcutsUpdateResult,
  HardwareSpec,
  HistoryPoint,
  HostsReport,
  InstalledApp,
  LanDevice,
  NetworkConnection,
  NetworkDiagnostics,
  OemThermalState,
  PowerPlanInfo,
  PrivacyAccessEntry,
  PrivacyTweakItem,
  ProcessEntry,
  RamHealthReport,
  RamTrimResult,
  ScheduledTaskItem,
  SecurityAuditReport,
  StabilityHealthReport,
  StartupItem,
  StorageAnalysis,
  SuspiciousProcess,
  SystemEventItem,
  SystemSnapshot,
  ThermalGpuHealthReport,
  TrayIconMode,
  UpdateCheckResult,
  WakeLockReport,
  WidgetLayer,
  WidgetRuntimeConfig,
  WidgetSnapCorner,
  WingetUpgradeList,
} from "./types";

export const api = {
  getSystemSnapshot: () => invoke<SystemSnapshot>("get_system_snapshot"),
  setTrayTempMode: (enabled: boolean) => invoke<boolean>("set_tray_temp_mode", { enabled }),
  setTrayIconMode: (mode: TrayIconMode) => invoke<TrayIconMode>("set_tray_icon_mode", { mode }),
  getTrayTempMode: () => invoke<boolean>("get_tray_temp_mode"),
  setCloseToTray: (enabled: boolean) => invoke<boolean>("set_close_to_tray", { enabled }),
  configureWidget: (config: WidgetRuntimeConfig) => invoke<boolean>("configure_widget", { config }),
  snapWidgetPosition: (corner: WidgetSnapCorner) =>
    invoke<boolean>("snap_widget_position", { corner }),
  setWidgetLayerFromWidget: (layer: WidgetLayer) =>
    invoke<string>("set_widget_layer_from_widget", { layer }),
  getWidgetConfig: () => invoke<WidgetRuntimeConfig>("get_widget_config"),
  getProcesses: () => invoke<ProcessEntry[]>("get_processes"),
  killProcess: (pid: number, killTree = false) =>
    invoke<string>("kill_process", { pid, killTree }),
  killAppByName: (name: string) => invoke<string>("kill_app_by_name", { name }),
  trimRam: () => invoke<RamTrimResult>("trim_ram"),
  runQuickDiagnostics: () => invoke<DiagnosticReport>("run_quick_diagnostics"),
  findRunningMatchingApp: (exeNames: string[]) =>
    invoke<string | null>("find_running_matching_app", { exeNames }),
  getAppBandwidth: () => invoke<AppBandwidthEntry[]>("get_app_bandwidth"),
  getTelemetryHistory: (hours = 24) => invoke<HistoryPoint[]>("get_telemetry_history", { hours }),
  clearTelemetryHistory: () => invoke<string>("clear_telemetry_history"),

  scanCleaner: () => invoke<CleanerCategory[]>("scan_cleaner"),
  scanQuickCleanerBytes: () => invoke<number>("scan_quick_cleaner_bytes"),
  runCleaner: (categoryIds: string[]) => invoke<CleanResult>("run_cleaner", { categoryIds }),
  analyzeStorage: (path: string) => invoke<StorageAnalysis>("analyze_storage", { path }),
  findDuplicates: (path: string, minSizeKb: number) =>
    invoke<DuplicateScanResult>("find_duplicates", { path, minSizeKb }),
  scanDevJunk: (path: string) => invoke<DevJunkScanResult>("scan_dev_junk", { path }),
  getInstalledApps: () => invoke<InstalledApp[]>("get_installed_apps"),
  uninstallApp: (uninstallString: string) => invoke<string>("uninstall_app", { uninstallString }),
  moveToTrash: (paths: string[]) => invoke<CleanResult>("move_to_trash", { paths }),
  findFileLocks: (path: string) => invoke<FileLockReport>("find_file_locks", { path }),
  checkWingetUpdates: () => invoke<WingetUpgradeList>("check_winget_updates"),
  upgradeWingetApp: (packageId: string) =>
    invoke<ActionResponse>("upgrade_winget_app", { packageId }),

  runSecurityAudit: () => invoke<SecurityAuditReport>("run_security_audit"),
  getStartupItems: () => invoke<StartupItem[]>("get_startup_items"),
  setStartupItemEnabled: (id: string, enabled: boolean) =>
    invoke<string>("set_startup_item_enabled", { id, enabled }),
  deleteStartupItem: (id: string) => invoke<string>("delete_startup_item", { id }),
  getNetworkConnections: () => invoke<NetworkConnection[]>("get_network_connections"),
  scanSuspiciousProcesses: () => invoke<SuspiciousProcess[]>("scan_suspicious_processes"),
  runActiveShieldScan: (config: ActiveShieldConfig, manualScan = false) =>
    invoke<ActiveShieldScanResult>("run_active_shield_scan", { config, manualScan }),
  getScheduledTasks: () => invoke<ScheduledTaskItem[]>("get_scheduled_tasks"),
  setScheduledTaskEnabled: (taskPath: string, taskName: string, enabled: boolean) =>
    invoke<string>("set_scheduled_task_enabled", { taskPath, taskName, enabled }),
  getPrivacyAccess: () => invoke<PrivacyAccessEntry[]>("get_privacy_access"),
  getNetworkDiagnostics: () => invoke<NetworkDiagnostics>("get_network_diagnostics"),
  getSystemEvents: () => invoke<SystemEventItem[]>("get_system_events"),
  scanFileSecurity: (path: string) =>
    invoke<FileSecurityReport>("scan_file_security", { path }),
  runDefenderCustomScan: (path: string) =>
    invoke<DefenderScanResult>("run_defender_custom_scan", { path }),
  runDefenderSignatureUpdate: () =>
    invoke<ActionResponse>("run_defender_signature_update"),
  saveVtApiKey: (key: string) => invoke<string>("save_vt_api_key", { key }),
  hasVtApiKey: () => invoke<boolean>("has_vt_api_key"),
  clearVtApiKey: () => invoke<string>("clear_vt_api_key"),
  listFirewallBlocks: () => invoke<FirewallRuleItem[]>("list_firewall_blocks"),
  blockAppFirewall: (exePath: string) => invoke<string>("block_app_firewall", { exePath }),
  unblockAppFirewall: (displayName: string) =>
    invoke<string>("unblock_app_firewall", { displayName }),
  scanLanDevices: () => invoke<LanDevice[]>("scan_lan_devices"),
  inspectHostsFile: () => invoke<HostsReport>("inspect_hosts_file"),
  cleanSuspiciousHosts: () => invoke<ActionResponse>("clean_suspicious_hosts"),
  getDnsStatus: (runBenchmark = true) =>
    invoke<DnsStatusReport>("get_dns_status", { runBenchmark }),
  applyDnsPreset: (interfaceAlias: string, presetId: string) =>
    invoke<ActionResponse>("apply_dns_preset", { interfaceAlias, presetId }),

  getPrivacyTweaks: () => invoke<PrivacyTweakItem[]>("get_privacy_tweaks"),
  setPrivacyTweak: (id: string, harden: boolean) =>
    invoke<string>("set_privacy_tweak", { id, harden }),
  restorePrivacyDefaults: () => invoke<string>("restore_privacy_defaults"),
  applyAllPrivacyTweaks: () => invoke<string>("apply_all_privacy_tweaks"),
  checkGithubUpdates: () => invoke<UpdateCheckResult>("check_github_updates"),
  getGithubCommunityStats: () => invoke<GithubCommunityStats>("get_github_community_stats"),

  getHardwareSpec: () => invoke<HardwareSpec>("get_hardware_spec"),
  getDiskHealth: () => invoke<DiskHealthInfo[]>("get_disk_health"),
  getDeviceDriverHealth: (refresh = false) =>
    invoke<DeviceDriverHealthReport>("get_device_driver_health", { refresh }),
  getRamHealth: (refresh = false) => invoke<RamHealthReport>("get_ram_health", { refresh }),
  getPowerPlans: () => invoke<PowerPlanInfo[]>("get_power_plans"),
  setPowerPlan: (guid: string) => invoke<string>("set_power_plan", { guid }),
  getOemThermalMode: () => invoke<OemThermalState | null>("get_oem_thermal_mode"),
  setOemThermalMode: (modeId: number) => invoke<string>("set_oem_thermal_mode", { modeId }),
  getAutostart: () => invoke<boolean>("get_autostart"),
  setAutostart: (enabled: boolean) => invoke<string>("set_autostart", { enabled }),
  exportHealthReport: () => invoke<string>("export_health_report"),
  getBatteryHealth: (refresh = false) =>
    invoke<BatteryHealthReport>("get_battery_health", { refresh }),
  getThermalGpuHealth: () => invoke<ThermalGpuHealthReport>("get_thermal_gpu_health"),
  getStabilityReport: () => invoke<StabilityHealthReport>("get_stability_report"),
  getWakeLocks: () => invoke<WakeLockReport>("get_wake_locks"),
  openInExplorer: (path: string) => invoke<string>("open_in_explorer", { path }),
  runQuickAction: (action: string) => invoke<ActionResponse>("run_quick_action", { action }),
  getUserHome: () => invoke<string>("get_user_home"),
  hideToTray: () => invoke<void>("hide_to_tray"),
  trimAppMemory: () => invoke<void>("trim_app_memory"),
  toggleWidget: () => invoke<boolean>("toggle_widget"),
  setWidgetVisible: (visible: boolean) => invoke<boolean>("set_widget_visible", { visible }),
  isWidgetVisible: () => invoke<boolean>("is_widget_visible"),
  showMainWindow: () => invoke<void>("show_main_window"),
  setAppLanguage: (language: AppLanguage) => invoke<boolean>("set_app_language", { language }),
  updateGlobalShortcuts: (config: GlobalShortcutsConfig) =>
    invoke<GlobalShortcutsUpdateResult>("update_global_shortcuts", { config }),
  setGlobalShortcutsPaused: (paused: boolean) =>
    invoke<void>("set_global_shortcuts_paused", { paused }),
  syncTrayFocusState: (active: boolean) =>
    invoke<void>("sync_tray_focus_state", { active }),
  sendNotification: (title: string, body: string) =>
    invoke<void>("send_desktop_notification", { title, body }),

  pickFolder: async (defaultPath?: string, title?: string): Promise<string | null> => {
    const resolvedTitle =
      title ?? (document.documentElement.lang === "en" ? "Select Folder" : "Pilih Folder");
    const selected = await open({
      directory: true,
      multiple: false,
      defaultPath,
      title: resolvedTitle,
    });
    return typeof selected === "string" ? selected : null;
  },

  pickFile: async (title?: string): Promise<string | null> => {
    const resolvedTitle =
      title ??
      (document.documentElement.lang === "en" ? "Select File to Scan" : "Pilih File untuk Dipindai");
    const selected = await open({
      directory: false,
      multiple: false,
      title: resolvedTitle,
    });
    return typeof selected === "string" ? selected : null;
  },

  openExternalUrl: (url: string) => openUrl(url),
};
