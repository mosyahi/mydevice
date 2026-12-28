//! Customizable Global Shortcut parsing, validation, and dynamic runtime state.
//! Rejects OS-reserved combinations, modifier-only bindings, and duplicates.

use crate::i18n::{is_en, tr};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use tauri_plugin_global_shortcut::{Code, Modifiers, Shortcut};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GlobalShortcutsConfig {
    #[serde(default = "default_toggle_window")]
    pub toggle_window: String,
    #[serde(default = "default_toggle_widget")]
    pub toggle_widget: String,
    #[serde(default = "default_trim_ram")]
    pub trim_ram: String,
    #[serde(default = "default_quick_diagnose")]
    pub quick_diagnose: String,
}

fn default_toggle_window() -> String {
    "Ctrl+Shift+M".to_string()
}
fn default_toggle_widget() -> String {
    "Ctrl+Shift+W".to_string()
}
fn default_trim_ram() -> String {
    "Ctrl+Shift+R".to_string()
}
fn default_quick_diagnose() -> String {
    "Ctrl+Shift+D".to_string()
}

impl Default for GlobalShortcutsConfig {
    fn default() -> Self {
        Self {
            toggle_window: default_toggle_window(),
            toggle_widget: default_toggle_widget(),
            trim_ram: default_trim_ram(),
            quick_diagnose: default_quick_diagnose(),
        }
    }
}

const RESERVED_SHORTCUTS: &[&str] = &[
    "Alt+F4",
    "Ctrl+C",
    "Ctrl+V",
    "Ctrl+X",
    "Ctrl+A",
    "Ctrl+Z",
    "Ctrl+Y",
    "Ctrl+W",
    "Ctrl+Q",
    "Ctrl+S",
    "Ctrl+P",
    "Ctrl+F",
    "Alt+Tab",
    "Ctrl+Shift+Esc",
    "Ctrl+Alt+Delete",
];

fn parse_key_token(token: &str) -> Option<(String, Code)> {
    let trimmed = token.trim();
    if trimmed.is_empty() {
        return None;
    }
    let upper = trimmed.to_ascii_uppercase();
    if upper.len() == 1 {
        let ch = upper.chars().next()?;
        return match ch {
            'A' => Some(("A".into(), Code::KeyA)),
            'B' => Some(("B".into(), Code::KeyB)),
            'C' => Some(("C".into(), Code::KeyC)),
            'D' => Some(("D".into(), Code::KeyD)),
            'E' => Some(("E".into(), Code::KeyE)),
            'F' => Some(("F".into(), Code::KeyF)),
            'G' => Some(("G".into(), Code::KeyG)),
            'H' => Some(("H".into(), Code::KeyH)),
            'I' => Some(("I".into(), Code::KeyI)),
            'J' => Some(("J".into(), Code::KeyJ)),
            'K' => Some(("K".into(), Code::KeyK)),
            'L' => Some(("L".into(), Code::KeyL)),
            'M' => Some(("M".into(), Code::KeyM)),
            'N' => Some(("N".into(), Code::KeyN)),
            'O' => Some(("O".into(), Code::KeyO)),
            'P' => Some(("P".into(), Code::KeyP)),
            'Q' => Some(("Q".into(), Code::KeyQ)),
            'R' => Some(("R".into(), Code::KeyR)),
            'S' => Some(("S".into(), Code::KeyS)),
            'T' => Some(("T".into(), Code::KeyT)),
            'U' => Some(("U".into(), Code::KeyU)),
            'V' => Some(("V".into(), Code::KeyV)),
            'W' => Some(("W".into(), Code::KeyW)),
            'X' => Some(("X".into(), Code::KeyX)),
            'Y' => Some(("Y".into(), Code::KeyY)),
            'Z' => Some(("Z".into(), Code::KeyZ)),
            '0' => Some(("0".into(), Code::Digit0)),
            '1' => Some(("1".into(), Code::Digit1)),
            '2' => Some(("2".into(), Code::Digit2)),
            '3' => Some(("3".into(), Code::Digit3)),
            '4' => Some(("4".into(), Code::Digit4)),
            '5' => Some(("5".into(), Code::Digit5)),
            '6' => Some(("6".into(), Code::Digit6)),
            '7' => Some(("7".into(), Code::Digit7)),
            '8' => Some(("8".into(), Code::Digit8)),
            '9' => Some(("9".into(), Code::Digit9)),
            ',' => Some((",".into(), Code::Comma)),
            '.' => Some((".".into(), Code::Period)),
            '/' => Some(("/".into(), Code::Slash)),
            '-' => Some(("-".into(), Code::Minus)),
            '=' => Some(("=".into(), Code::Equal)),
            '`' => Some(("`".into(), Code::Backquote)),
            _ => None,
        };
    }

    match upper.as_str() {
        "F1" => Some(("F1".into(), Code::F1)),
        "F2" => Some(("F2".into(), Code::F2)),
        "F3" => Some(("F3".into(), Code::F3)),
        "F4" => Some(("F4".into(), Code::F4)),
        "F5" => Some(("F5".into(), Code::F5)),
        "F6" => Some(("F6".into(), Code::F6)),
        "F7" => Some(("F7".into(), Code::F7)),
        "F8" => Some(("F8".into(), Code::F8)),
        "F9" => Some(("F9".into(), Code::F9)),
        "F10" => Some(("F10".into(), Code::F10)),
        "F11" => Some(("F11".into(), Code::F11)),
        "F12" => Some(("F12".into(), Code::F12)),
        "SPACE" => Some(("Space".into(), Code::Space)),
        "TAB" => Some(("Tab".into(), Code::Tab)),
        "ESC" | "ESCAPE" => Some(("Esc".into(), Code::Escape)),
        "DELETE" | "DEL" => Some(("Delete".into(), Code::Delete)),
        "COMMA" => Some((",".into(), Code::Comma)),
        "PERIOD" => Some((".".into(), Code::Period)),
        "SLASH" => Some(("/".into(), Code::Slash)),
        "MINUS" => Some(("-".into(), Code::Minus)),
        "EQUAL" => Some(("=".into(), Code::Equal)),
        "BACKQUOTE" => Some(("`".into(), Code::Backquote)),
        _ => None,
    }
}

pub fn parse_shortcut_combo(raw: &str) -> Result<(String, Shortcut), String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(tr("Pintasan kosong.", "Shortcut is empty.").into());
    }

    let mut has_ctrl = false;
    let mut has_alt = false;
    let mut has_shift = false;
    let mut primary: Option<(String, Code)> = None;

    for token in trimmed.split('+') {
        let t = token.trim();
        if t.is_empty() {
            continue;
        }
        match t.to_ascii_lowercase().as_str() {
            "ctrl" | "control" => has_ctrl = true,
            "alt" => has_alt = true,
            "shift" => has_shift = true,
            "win" | "meta" | "super" | "cmd" | "os" => {
                return Err(tr(
                    "Tombol Windows/Meta tidak diizinkan untuk pintasan global demi keamanan OS.",
                    "Windows/Meta key is not allowed for global shortcuts for OS safety.",
                )
                .into());
            }
            _ => {
                if primary.is_some() {
                    return Err(if is_en() {
                        format!("Shortcut '{trimmed}' must contain only one primary key.")
                    } else {
                        format!("Pintasan '{trimmed}' hanya boleh memiliki satu tombol utama.")
                    });
                }
                let parsed = parse_key_token(t).ok_or_else(|| {
                    if is_en() {
                        format!("Unsupported key '{t}' in shortcut '{trimmed}'.")
                    } else {
                        format!("Tombol '{t}' pada pintasan '{trimmed}' tidak didukung.")
                    }
                })?;
                primary = Some(parsed);
            }
        }
    }

    if !has_ctrl && !has_alt && !has_shift {
        return Err(tr(
            "Pintasan harus memakai minimal satu modifier (Ctrl, Alt, atau Shift).",
            "Shortcut must include at least one modifier (Ctrl, Alt, or Shift).",
        )
        .into());
    }

    let (key_label, code) = primary.ok_or_else(|| {
        tr(
            "Pintasan harus memiliki tombol utama (misalnya M, W, R, atau F9).",
            "Shortcut must include a primary key (e.g. M, W, R, or F9).",
        )
        .to_string()
    })?;

    let mut mods = Modifiers::empty();
    let mut parts: Vec<&str> = Vec::new();
    if has_ctrl {
        mods |= Modifiers::CONTROL;
        parts.push("Ctrl");
    }
    if has_alt {
        mods |= Modifiers::ALT;
        parts.push("Alt");
    }
    if has_shift {
        mods |= Modifiers::SHIFT;
        parts.push("Shift");
    }
    parts.push(&key_label);
    let canonical = parts.join("+");

    if RESERVED_SHORTCUTS
        .iter()
        .any(|r| r.eq_ignore_ascii_case(&canonical))
    {
        return Err(if is_en() {
            format!("Shortcut '{canonical}' is reserved by Windows or standard apps.")
        } else {
            format!("Pintasan '{canonical}' dicadangkan oleh Windows atau aplikasi standar.")
        });
    }

    Ok((canonical, Shortcut::new(Some(mods), code)))
}

pub fn validate_and_parse_config(
    cfg: &GlobalShortcutsConfig,
) -> Result<(GlobalShortcutsConfig, Vec<(Shortcut, &'static str)>), String> {
    let entries: [(&str, &'static str); 4] = [
        (&cfg.toggle_window, "toggle_window"),
        (&cfg.toggle_widget, "toggle_widget"),
        (&cfg.trim_ram, "trim_ram"),
        (&cfg.quick_diagnose, "quick_diagnose"),
    ];

    let mut normalized = GlobalShortcutsConfig {
        toggle_window: String::new(),
        toggle_widget: String::new(),
        trim_ram: String::new(),
        quick_diagnose: String::new(),
    };
    let mut seen: HashSet<String> = HashSet::new();
    let mut bindings: Vec<(Shortcut, &'static str)> = Vec::new();

    for (raw, action_id) in entries {
        let trimmed = raw.trim();
        let canonical = if trimmed.is_empty() {
            String::new()
        } else {
            let (norm, sc) = parse_shortcut_combo(trimmed)?;
            if !seen.insert(norm.to_ascii_lowercase()) {
                return Err(if is_en() {
                    format!("Duplicate global shortcut detected: '{norm}'.")
                } else {
                    format!("Pintasan global duplikat terdeteksi: '{norm}'.")
                });
            }
            bindings.push((sc, action_id));
            norm
        };
        match action_id {
            "toggle_window" => normalized.toggle_window = canonical,
            "toggle_widget" => normalized.toggle_widget = canonical,
            "trim_ram" => normalized.trim_ram = canonical,
            "quick_diagnose" => normalized.quick_diagnose = canonical,
            _ => {}
        }
    }

    Ok((normalized, bindings))
}

pub fn format_label_with_shortcut(base_label: &str, shortcut: &str) -> String {
    let sc = shortcut.trim();
    if sc.is_empty() {
        base_label.to_string()
    } else {
        format!("{base_label} ({sc})")
    }
}

pub struct GlobalShortcutsState {
    bindings: Mutex<HashMap<Shortcut, &'static str>>,
    config: Mutex<GlobalShortcutsConfig>,
}

impl GlobalShortcutsState {
    pub fn new() -> Self {
        Self {
            bindings: Mutex::new(HashMap::new()),
            config: Mutex::new(GlobalShortcutsConfig::default()),
        }
    }

    pub fn action_for(&self, sc: &Shortcut) -> Option<&'static str> {
        self.bindings.lock().ok()?.get(sc).copied()
    }

    pub fn set_bindings(&self, cfg: GlobalShortcutsConfig, list: Vec<(Shortcut, &'static str)>) {
        if let Ok(mut b) = self.bindings.lock() {
            b.clear();
            for (sc, action) in list {
                b.insert(sc, action);
            }
        }
        if let Ok(mut c) = self.config.lock() {
            *c = cfg;
        }
    }

    pub fn get_config(&self) -> GlobalShortcutsConfig {
        self.config
            .lock()
            .map(|c| c.clone())
            .unwrap_or_default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_and_normalizes_valid_global_shortcuts() {
        let (label, sc) = parse_shortcut_combo("shift + ctrl + m").expect("valid combo");
        assert_eq!(label, "Ctrl+Shift+M");
        assert_eq!(
            sc,
            Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::KeyM)
        );

        let (label2, _) = parse_shortcut_combo("alt+f9").expect("valid F9 combo");
        assert_eq!(label2, "Alt+F9");

        let (label3, _) = parse_shortcut_combo("ctrl+comma").expect("valid comma combo");
        assert_eq!(label3, "Ctrl+,");
    }

    #[test]
    fn rejects_os_reserved_and_modifierless_shortcuts() {
        assert!(parse_shortcut_combo("Alt+F4").is_err());
        assert!(parse_shortcut_combo("Ctrl+C").is_err());
        assert!(parse_shortcut_combo("ctrl+shift+esc").is_err());
        assert!(parse_shortcut_combo("Win+L").is_err());
        assert!(parse_shortcut_combo("M").is_err());
        assert!(parse_shortcut_combo("Ctrl+Shift").is_err());
        assert!(parse_shortcut_combo("Ctrl+A+B").is_err());
    }

    #[test]
    fn detects_duplicate_shortcuts_across_actions() {
        let cfg = GlobalShortcutsConfig {
            toggle_window: "Ctrl+Shift+M".into(),
            toggle_widget: "shift+ctrl+m".into(),
            trim_ram: "Ctrl+Shift+R".into(),
            quick_diagnose: "Ctrl+Shift+D".into(),
        };
        assert!(validate_and_parse_config(&cfg).is_err());
    }

    #[test]
    fn allows_empty_shortcut_to_disable_single_action() {
        let cfg = GlobalShortcutsConfig {
            toggle_window: "Ctrl+Shift+M".into(),
            toggle_widget: "".into(),
            trim_ram: "Ctrl+Alt+R".into(),
            quick_diagnose: "   ".into(),
        };
        let (norm, bindings) = validate_and_parse_config(&cfg).expect("should succeed");
        assert_eq!(norm.toggle_window, "Ctrl+Shift+M");
        assert_eq!(norm.toggle_widget, "");
        assert_eq!(norm.trim_ram, "Ctrl+Alt+R");
        assert_eq!(norm.quick_diagnose, "");
        assert_eq!(bindings.len(), 2);
        assert_eq!(
            format_label_with_shortcut("Mini HUD Widget", &norm.toggle_widget),
            "Mini HUD Widget"
        );
        assert_eq!(
            format_label_with_shortcut("Open MyDevice", &norm.toggle_window),
            "Open MyDevice (Ctrl+Shift+M)"
        );
    }
}
