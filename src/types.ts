export interface GpuMetric {
  name: string;
  utilizationPercent: number | null;
  memoryUsedMb: number | null;
  memoryTotalMb: number | null;
  temperatureC: number | null;
  source: string;
}

export interface DiskEntry {
  name: string;
  mountPoint: string;
  fileSystem: string;
  kind: string;
  totalSpace: number;
  availableSpace: number;
  usedSpace: number;
  usedPercent: number;
  isRemovable: boolean;
}

export interface BatteryQuickInfo {
  percent: number;
  status: string;
  isCharging: boolean;
  estimatedMinutes: number | null;
}

export interface TempReading {
  label: string;
  celsius: number;
}

export interface SystemSnapshot {
  timestamp: number;
  hostname: string;
  osVersion: string;
  kernelVersion: string;
  uptimeSecs: number;
  username: string;
  isAdmin: boolean;
  cpuBrand: string;
  cpuUsage: number;
  cpuFrequencyMhz: number;
  cpuCores: number[];
  physicalCores: number;
  memoryTotal: number;
  memoryUsed: number;
  memoryAvailable: number;
  memoryPercent: number;
  swapTotal: number;
  swapUsed: number;
  disks: DiskEntry[];
  diskReadBytesPerSec: number;
  diskWriteBytesPerSec: number;
  netRxBytesPerSec: number;
  netTxBytesPerSec: number;
  netTotalRx: number;
  netTotalTx: number;
  processCount: number;
  battery: BatteryQuickInfo | null;
  gpu: GpuMetric | null;
  temperatures: TempReading[];
  topProcesses: ProcessEntry[];
}

export interface ProcessEntry {
  pid: number;
  parentPid: number | null;
  name: string;
  cpuUsage: number;
  memoryBytes: number;
  diskReadBytes: number;
  diskWrittenBytes: number;
  exePath: string;
  status: string;
}

export interface CleanerCategory {
  id: string;
  name: string;
  description: string;
  paths: string[];
  sizeBytes: number;
  fileCount: number;
  requiresAdmin: boolean;
  riskLevel: string;
  group: "system" | "developer";
}

export interface CleanResult {
  freedBytes: number;
  deletedFiles: number;
  skippedFiles: number;
  details: string[];
}

export interface StorageEntry {
  name: string;
  path: string;
  sizeBytes: number;
  fileCount: number;
  isDir: boolean;
  percent: number;
}

export interface StorageAnalysis {
  rootPath: string;
  totalBytes: number;
  totalFiles: number;
  totalDirs: number;
  elapsedMs: number;
  topChildren: StorageEntry[];
  largestFiles: StorageEntry[];
}

export interface DuplicateGroup {
  hash: string;
  fileSize: number;
  wastedBytes: number;
  files: string[];
}

export interface DuplicateScanResult {
  rootPath: string;
  scannedFiles: number;
  totalWastedBytes: number;
  elapsedMs: number;
  groups: DuplicateGroup[];
}

export interface DevJunkItem {
  path: string;
  projectName: string;
  kind: string;
  sizeBytes: number;
  modifiedDaysAgo: number;
}

export interface DevJunkScanResult {
  rootPath: string;
  totalBytes: number;
  elapsedMs: number;
  items: DevJunkItem[];
}

export interface InstalledApp {
  name: string;
  publisher: string;
  version: string;
  installDate: string;
  sizeKb: number;
  uninstallString: string;
  installLocation: string;
}

export interface SecurityCheckItem {
  id: string;
  title: string;
  status: "ok" | "warning" | "critical" | "unknown";
  summary: string;
  detail: string;
}

export interface SecurityAuditReport {
  score: number;
  isAdmin: boolean;
  checkedAt: string;
  checks: SecurityCheckItem[];
}

export interface StartupItem {
  id: string;
  name: string;
  command: string;
  location: string;
  scope: string;
  canDelete: boolean;
  enabled: boolean;
  canToggle: boolean;
  impact: "High" | "Medium" | "Low";
  impactReason: string;
}

export interface NetworkConnection {
  protocol: string;
  localAddress: string;
  localPort: string;
  remoteAddress: string;
  remotePort: string;
  state: string;
  pid: number;
  processName: string;
}

export interface SuspiciousProcess {
  pid: number;
  name: string;
  exePath: string;
  riskLevel: "high" | "medium";
  reasons: string[];
  signatureStatus: string;
  hasExternalConnection: boolean;
}

export interface ScheduledTaskItem {
  name: string;
  taskPath: string;
  state: string;
  execute: string;
  arguments: string;
  author: string;
}

export interface PrivacyAccessEntry {
  device: "Camera" | "Microphone";
  appName: string;
  appPath: string;
  isActiveNow: boolean;
  lastUsedAt: string;
}

export interface NetworkDiagnostics {
  wifiConnected: boolean;
  ssid: string;
  signalPercent: number | null;
  radioType: string;
  rxMbps: string;
  txMbps: string;
  gateway: string;
  dnsServers: string[];
  pingCloudflareMs: number | null;
  pingGoogleMs: number | null;
}

export interface SystemEventItem {
  time: string;
  logName: string;
  level: string;
  provider: string;
  eventId: number;
  message: string;
}

export interface VirusTotalSummary {
  found: boolean;
  malicious: number;
  suspicious: number;
  harmless: number;
  undetected: number;
  message: string;
}

export interface FileSecurityReport {
  path: string;
  fileName: string;
  sizeBytes: number;
  md5: string;
  sha1: string;
  sha256: string;
  blake3: string;
  signatureStatus: string;
  signer: string;
  virustotalUrl: string;
  vtResult: VirusTotalSummary | null;
}

export interface HardwareSpec {
  computerName: string;
  manufacturer: string;
  model: string;
  cpu: string;
  gpu: string[];
  motherboard: string;
  bios: string;
  ramSummary: string;
  osName: string;
  osBuild: string;
  ipv4Addresses: string[];
  cpuCores?: number | null;
  cpuThreads?: number | null;
  cpuBaseMhz?: number | null;
  cpuL2Kb?: number | null;
  cpuL3Kb?: number | null;
  cpuSocket?: string;
  virtualizationEnabled?: boolean | null;
  biosReleaseDate?: string;
  serialNumber?: string;
  bootMode?: string;
  secureBoot?: boolean | null;
  tpmPresent?: boolean | null;
  osDisplayVersion?: string;
  osInstallDate?: string;
  ramMaxCapacityGb?: number | null;
  ramSlotsTotal?: number | null;
  ramSlotsUsed?: number;
  macAddresses?: string[];
  audioDevices?: string[];
}

export interface SmartAttributeItem {
  id: string;
  name: string;
  value: string;
  threshold: string;
  status: "ok" | "warn" | "bad" | "info" | string;
  hintId: string;
  hintEn: string;
}

export interface DiskHealthInfo {
  friendlyName: string;
  mediaType: string;
  busType: string;
  healthStatus: string;
  sizeGb: number;
  temperatureC: number | null;
  wearPercent: number | null;
  powerOnHours: number | null;
  readErrors: number | null;
  writeErrors: number | null;
  totalBytesWritten?: number | null;
  totalBytesRead?: number | null;
  availableSparePercent?: number | null;
  unsafeShutdowns?: number | null;
  mediaErrors?: number | null;
  trimEnabled?: boolean | null;
  healthPercent?: number | null;
  dataSource?: string;
  firmwareVersion?: string | null;
  serialNumber?: string | null;
  powerCycles?: number | null;
  availableSpareThreshold?: number | null;
  criticalWarning?: number | null;
  reallocatedSectors?: number | null;
  pendingSectors?: number | null;
  uncorrectableSectors?: number | null;
  smartAttributes?: SmartAttributeItem[];
}

export interface PowerPlanInfo {
  guid: string;
  name: string;
  isActive: boolean;
  kind?: string;
}

export interface OemThermalOption {
  id: number;
  label: string;
  subtitle: string;
  accent: string;
}

export interface OemThermalState {
  vendor: string;
  modelHint: string;
  activeModeId: number;
  requiresAdmin: boolean;
  modes: OemThermalOption[];
}

export interface BatteryWearPoint {
  date: string;
  healthPercent: number;
  fullChargeMwh: number;
}

export interface DeviceDriverIssue {
  name: string;
  deviceClass: string;
  manufacturer: string;
  errorCode: number;
  errorSummary: string;
}

export interface DeviceDriverHealthReport {
  totalDevices: number;
  errorCount: number;
  issues: DeviceDriverIssue[];
}

export interface BatteryHealthReport {
  hasBattery: boolean;
  name: string;
  status: string;
  chargePercent: number;
  designCapacityMwh: number | null;
  fullChargeCapacityMwh: number | null;
  healthPercent: number | null;
  cycleCount: number | null;
  powerPlan: string;
  dischargeRateMw?: number | null;
  chargeRateMw?: number | null;
  voltageMv?: number | null;
  remainingCapacityMwh?: number | null;
  powerWatts?: number | null;
  drainLevel?: "eco" | "normal" | "heavy" | "charging" | "ac" | string;
  wearHistory?: BatteryWearPoint[];
  manufacturer?: string | null;
  chemistry?: string | null;
  serialNumber?: string | null;
  designVoltageMv?: number | null;
  estimatedRuntimeMins?: number | null;
  capacityLossMwh?: number | null;
  dataSource?: string;
}

export interface ActionResponse {
  ok: boolean;
  message: string;
  output: string | null;
}

export interface FirewallRuleItem {
  displayName: string;
  program: string;
  direction: string;
  enabled: boolean;
}

export interface LanDevice {
  ip: string;
  mac: string;
  entryType: string;
  interfaceIp: string;
}

export interface PrivacyTweakItem {
  id: string;
  title: string;
  description: string;
  isHardened: boolean;
  statusLabel: string;
  category?: "telemetry" | "ads" | "security" | string;
}

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  releaseUrl: string;
  message: string;
}

export interface GithubCommunityStats {
  totalDownloads: number;
  latestReleaseDownloads: number;
  latestTag: string;
  releasesCount: number;
  stars: number;
}

export interface RamSlotInfo {
  deviceLocator: string;
  capacityBytes: number;
  speedMhz: number | null;
  memoryType: string;
  formFactor: string;
  manufacturer: string;
  partNumber: string;
  voltageMv: number | null;
  maxSpeedMhz?: number | null;
  dataWidthBits?: number | null;
  totalWidthBits?: number | null;
  serialNumber?: string | null;
}

export interface RamHealthReport {
  totalPhysicalBytes: number;
  usedPhysicalBytes: number;
  availablePhysicalBytes: number;
  standbyCacheBytes: number;
  freeBytes: number;
  usedPercent: number;
  commitTotalBytes: number;
  commitLimitBytes: number;
  commitPercent: number;
  kernelPagedBytes: number;
  kernelNonpagedBytes: number;
  totalSlots: number | null;
  usedSlots: number;
  channelMode: string;
  speedMhz: number | null;
  memoryType: string;
  pressureLevel: "normal" | "moderate" | "high" | string;
  wheaErrorCount: number;
  slots: RamSlotInfo[];
  installedPhysicalBytes?: number;
  hardwareReservedBytes?: number;
  maxCapacityGb?: number | null;
  eccEnabled?: boolean;
  xmpLikelyInactive?: boolean;
}

export interface GpuDriverInfo {
  name: string;
  driverVersion: string;
  driverDate: string | null;
  driverAgeDays: number | null;
  isOutdated: boolean;
  vramMb: number | null;
  sharedVramMb?: number | null;
  videoProcessor?: string | null;
}

export interface DisplayModeInfo {
  adapterName: string;
  width: number;
  height: number;
  currentRefreshHz: number;
  maxRefreshHz: number;
  canIncreaseHz: boolean;
  bitsPerPixel?: number | null;
}

export interface ThermalGpuHealthReport {
  cpuName: string;
  cpuBaseMhz: number | null;
  cpuCurrentMhz: number | null;
  gpus: GpuDriverInfo[];
  displays: DisplayModeInfo[];
  cpuCores?: number | null;
  cpuThreads?: number | null;
  cpuL2Kb?: number | null;
  cpuL3Kb?: number | null;
  virtualizationEnabled?: boolean | null;
}

export interface CrashingAppSummary {
  appName: string;
  crashCount: number;
  hangCount: number;
  totalCount: number;
  lastSeen: string;
}

export interface StabilityEventItem {
  time: string;
  kind: "bsod" | "shutdown" | "crash" | "hang" | string;
  source: string;
  eventId: number;
  appName: string;
  message: string;
}

export interface StabilityHealthReport {
  score: number;
  bsodCount: number;
  unexpectedShutdownCount: number;
  appCrashCount: number;
  appHangCount: number;
  periodDays: number;
  topApps: CrashingAppSummary[];
  recentEvents: StabilityEventItem[];
}

export interface RamTrimResult {
  freedBytes: number;
  trimmedProcesses: number;
  beforePercent: number;
  afterPercent: number;
}

export interface AppBandwidthEntry {
  name: string;
  exePath: string;
  pids: number[];
  activeConnections: number;
  bytesPerSec: number;
  totalBytes: number;
  remoteHosts: string[];
}

export interface HistoryPoint {
  timestamp: number;
  cpuPercent: number;
  ramPercent: number;
  gpuPercent: number;
  netBytesPerSec: number;
  diskBytesPerSec: number;
}

export interface TrustedScriptRule {
  id: string;
  label: string;
  exePath: string;
  parentExePath: string;
  parentName: string;
  launchOptions: string;
  scriptSha256: string;
  scriptPreview: string;
  createdAt: string;
}

export interface ScriptTrustContext {
  exePath: string;
  parentExePath: string;
  parentName: string;
  launchOptions: string;
  scriptSha256: string;
  decodedScript: string;
}

export interface ActiveShieldConfig {
  lolbinsGuard: boolean;
  outboundC2Guard: boolean;
  hostsPersistenceGuard: boolean;
  arpMitmGuard: boolean;
  privacyGuard?: boolean;
  whitelist: string[];
  trustedScripts?: TrustedScriptRule[];
}

export interface ActiveShieldAlert {
  fingerprint: string;
  sensor: "lolbins" | "outbound_c2" | "hosts" | "arp_mitm" | string;
  severity: "high" | "warning" | "info";
  title: string;
  detail: string;
  pid?: number | null;
  processName?: string | null;
  exePath?: string | null;
  remoteAddr?: string | null;
  scriptTrustContext?: ScriptTrustContext | null;
}

export interface ActiveShieldScanResult {
  alerts: ActiveShieldAlert[];
  gatewayIp: string | null;
  gatewayMac: string | null;
  hostsHash: string;
  scannedProcesses: number;
  scannedConnections: number;
  scanDurationMs: number;
}

export interface ActiveShieldMeta {
  gatewayIp: string | null;
  gatewayMac: string | null;
  hostsHash: string;
  scannedProcesses: number;
  scannedConnections: number;
  scanDurationMs: number;
  lastScanTime: string | null;
}

export interface DefenderScanResult {
  targetPath: string;
  status: "clean" | "threat" | "error";
  threatsFound: number;
  exitCode: number;
  durationMs: number;
  summary: string;
  detail: string;
}

export interface AlertHistoryItem {
  id: number;
  time: string;
  severity: "high" | "warning" | "info";
  source: "shield" | "system";
  title: string;
  detail: string;
  read: boolean;
}

export interface WatchdogEvent {
  id: number;
  time: string;
  severity: "high" | "warning" | "info";
  title: string;
  detail: string;
  sensor?: "lolbins" | "outbound_c2" | "hosts" | "arp_mitm" | "privacy" | "startup" | "system";
  pid?: number;
  processName?: string;
  exePath?: string;
  remoteAddr?: string;
  fingerprint?: string;
  scriptTrustContext?: ScriptTrustContext;
}

export type NavTab =
  | "dashboard"
  | "processes"
  | "health"
  | "storage"
  | "security"
  | "tools"
  | "help"
  | "settings";

export type StartupPageTab =
  | "dashboard"
  | "processes"
  | "health"
  | "storage"
  | "security"
  | "tools";

export type AccentTheme =
  | "orange"
  | "cyan"
  | "emerald"
  | "amber"
  | "violet"
  | "rose"
  | "teal"
  | "lime";

export type AppLanguage = "id" | "en";

export type TempUnit = "C" | "F";

export type TrayIconMode = "temp" | "cpu" | "logo";

export type WidgetStyle =
  | "pill"
  | "classic"
  | "gamer"
  | "power"
  | "clock"
  | "gauges"
  | "net"
  | "vertical";

export type WidgetLayer = "desktop" | "normal" | "top";

export type WidgetSnapCorner =
  | "top-left"
  | "top-right"
  | "bottom-left"
  | "bottom-right"
  | "center";

export type SurfacePreset = "default" | "oled" | "warm";

export type UiRadius = "sharp" | "standard" | "soft";

export type UiFontStyle = "default" | "mono" | "clean";

export interface WidgetMetricsConfig {
  cpu: boolean;
  ram: boolean;
  gpu: boolean;
  temp: boolean;
  net: boolean;
  disk: boolean;
  bat: boolean;
}

export interface WidgetRuntimeConfig {
  style: WidgetStyle;
  opacity: number;
  alwaysOnTop: boolean;
  clickThrough: boolean;
  tempUnit: TempUnit;
  theme: AccentTheme;
  lightMode: boolean;
  language: AppLanguage;
  metrics: WidgetMetricsConfig;
  privacyMask?: boolean;
  layer: WidgetLayer;
  lockPosition: boolean;
  scale: number;
  showHeader: boolean;
  customAccentHex?: string | null;
  surfacePreset?: SurfacePreset;
  uiRadius?: UiRadius;
}

export interface GlobalShortcutsConfig {
  toggleWindow: string;
  toggleWidget: string;
  trimRam: string;
  quickDiagnose: string;
}

export interface InAppShortcutsConfig {
  commandPalette: string;
  navOverview: string;
  navProcesses: string;
  navHealth: string;
  navStorage: string;
  navSecurity: string;
  navTools: string;
  navSettings: string;
  toggleFocus: string;
  toggleScreenshotMask: string;
}

export interface ShortcutsConfig {
  global: GlobalShortcutsConfig;
  inApp: InAppShortcutsConfig;
}

export interface GlobalShortcutFailure {
  action: string;
  shortcut: string;
  reason: string;
}

export interface GlobalShortcutsUpdateResult {
  config: GlobalShortcutsConfig;
  registered: string[];
  failed: GlobalShortcutFailure[];
}

export interface AppSettings {
  theme: AccentTheme;
  lightMode: boolean;
  language: AppLanguage;
  pollIntervalMs: number;
  alertsEnabled: boolean;
  watchdogEnabled: boolean;
  ramAlertThreshold: number;
  diskLowGbThreshold: number;
  cpuAlertThreshold: number;
  compactMode: boolean;
  liteMode: boolean;
  autoCleanEnabled: boolean;
  autoCleanIntervalDays: number;
  autoCleanLowDiskGb: number;
  lastAutoCleanAt: number | null;
  lastAutoCleanFreed: number;
  trayTempIcon: boolean;
  defaultStartupPage: StartupPageTab;
  tempUnit: TempUnit;
  defaultPrivacyMask: boolean;
  closeToTray: boolean;
  trayIconMode: TrayIconMode;
  autoEcoOnLowBattery: boolean;
  tempAlertThreshold: number;
  batteryLowAlertThreshold: number;
  widgetStyle: WidgetStyle;
  widgetOpacity: number;
  widgetAlwaysOnTop: boolean;
  widgetClickThrough: boolean;
  widgetAutoShow: boolean;
  widgetMetrics: WidgetMetricsConfig;
  widgetLayer: WidgetLayer;
  widgetLockPosition: boolean;
  widgetScale: number;
  widgetShowHeader: boolean;
  surfacePreset: SurfacePreset;
  customAccentHex: string | null;
  uiRadius: UiRadius;
  uiFont: UiFontStyle;
  uiScale: 90 | 100 | 110;
  sidebarCompact: boolean;
  showStatusBar: boolean;
  showInstrumentTicks: boolean;
  reducedMotion: boolean;
  alertSoundEnabled: boolean;
  shortcuts: ShortcutsConfig;
}

export interface ToastMessage {
  id: number;
  type: "success" | "error" | "info";
  text: string;
}

export interface DiagnosticFinding {
  id: string;
  severity: "critical" | "warning" | "ok";
  category: "cpu" | "thermal" | "ram" | "disk" | "startup";
  title: string;
  explanation: string;
  actionId: string | null;
  actionLabel: string | null;
  actionTarget: string | null;
}

export interface DiagnosticReport {
  healthScore: number;
  verdict: string;
  summary: string;
  cpuUsage: number;
  ramPercent: number;
  maxTempC: number | null;
  diskIoMbps: number;
  generatedAt: string;
  findings: DiagnosticFinding[];
}

export interface AutoBoosterRule {
  id: string;
  label: string;
  exeName: string;
  category: "game" | "work" | "custom";
  enabled: boolean;
}

export interface AutoBoosterConfig {
  enabled: boolean;
  autoHighPerformance: boolean;
  autoTrimRam: boolean;
  autoShowHud: boolean;
  muteAlerts: boolean;
  rules: AutoBoosterRule[];
}

export interface FileLockerProcess {
  pid: number;
  name: string;
  appName: string;
  serviceName: string;
  appType: string;
  exePath: string;
  isCritical: boolean;
  restartable: boolean;
}

export interface FileLockReport {
  targetPath: string;
  isDir: boolean;
  scannedFiles: number;
  truncated: boolean;
  elapsedMs: number;
  lockers: FileLockerProcess[];
}

export interface WingetOutdatedApp {
  name: string;
  id: string;
  installedVersion: string;
  availableVersion: string;
  source: string;
}

export interface WingetUpgradeList {
  wingetAvailable: boolean;
  wingetVersion: string;
  elapsedMs: number;
  message: string;
  apps: WingetOutdatedApp[];
}

export interface HostsEntry {
  lineNumber: number;
  ip: string;
  domains: string[];
  classification: "local" | "adblock" | "suspicious" | string;
  reason: string;
}

export interface HostsReport {
  hostsPath: string;
  totalEntries: number;
  localCount: number;
  adblockCount: number;
  suspiciousCount: number;
  isAdmin: boolean;
  entries: HostsEntry[];
}

export interface DnsPresetBenchmark {
  id: string;
  name: string;
  tagline: string;
  primary: string;
  secondary: string;
  latencyMs: number | null;
  isFastest: boolean;
}

export interface NetworkAdapterDns {
  alias: string;
  description: string;
  currentDns: string[];
  activePresetId: string;
}

export interface DnsStatusReport {
  isAdmin: boolean;
  elapsedMs: number;
  adapters: NetworkAdapterDns[];
  presets: DnsPresetBenchmark[];
}

export interface WakeLockEntry {
  category: string;
  callerType: string;
  name: string;
  path: string;
  reason: string;
}

export interface WakeLockReport {
  isAdmin: boolean;
  requiresAdmin: boolean;
  activeCount: number;
  elapsedMs: number;
  message: string;
  entries: WakeLockEntry[];
}
