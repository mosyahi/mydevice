/**
 * Runtime platform detection for the webview UI.
 *
 * Tauri uses WebKitGTK on Linux (its user agent always contains "Linux") and
 * WebView2 on Windows. Keep the guards defensive so the module is safe in
 * unit tests where `navigator` may be undefined.
 */
const userAgent = typeof navigator !== "undefined" ? navigator.userAgent : "";

export const IS_LINUX = /Linux/i.test(userAgent) && !/Android/i.test(userAgent);
export const IS_WINDOWS = /Windows/i.test(userAgent);
export const IS_MACOS = /Macintosh|Mac OS X/i.test(userAgent);

export const PLATFORM_LABEL = IS_LINUX
  ? "Linux"
  : IS_WINDOWS
    ? "Windows"
    : IS_MACOS
      ? "macOS"
      : "Desktop";

/** Short name used in Linux-native UI copy for paths and commands. */
export const LINUX_UI = IS_LINUX;
