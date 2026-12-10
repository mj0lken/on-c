use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, RunEvent, State, WindowEvent};

fn sanitize_export_parts(filename: &str) -> (String, &'static str) {
    let base_name = Path::new(filename)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("onc-sheet.md");

    let raw_stem = Path::new(base_name)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("onc-sheet")
        .trim()
        .trim_start_matches('.');

    let stem = if raw_stem.is_empty() {
        "onc-sheet".to_string()
    } else {
        raw_stem.to_string()
    };

    let ext = match Path::new(base_name)
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .as_deref()
    {
        Some("csv") => "csv",
        Some("txt") => "txt",
        _ => "md",
    };

    (stem, ext)
}

#[tauri::command]
fn save_export_file(filename: String, content: String) -> Result<String, String> {
    let (stem, ext) = sanitize_export_parts(&filename);
    let safe_name = format!("{stem}.{ext}");

    let home = std::env::var("HOME").map_err(|_| "Could not resolve HOME directory".to_string())?;
    let downloads_dir = PathBuf::from(&home).join("Downloads");
    let target_dir = if downloads_dir.is_dir() {
        downloads_dir
    } else {
        PathBuf::from(&home)
    };

    let mut candidate = target_dir.join(&safe_name);
    let mut counter = 2u32;
    while candidate.exists() && counter < 1000 {
        candidate = target_dir.join(format!("{stem} ({counter}).{ext}"));
        counter += 1;
    }

    fs::write(&candidate, content.as_bytes()).map_err(|e| format!("Export failed: {e}"))?;

    let final_name = candidate
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or(&safe_name);
    Ok(format!("~/Downloads/{final_name}"))
}

const RELEASES_BASE_URL: &str = "https://github.com/mj0lken/on-c/releases";
const RELEASES_LATEST_URL: &str = "https://github.com/mj0lken/on-c/releases/latest";

fn build_release_page_url(version: Option<&str>) -> String {
    let Some(raw) = version else {
        return RELEASES_LATEST_URL.to_string();
    };
    let cleaned = raw.trim().trim_start_matches(['v', 'V']);
    let valid_semver = !cleaned.is_empty()
        && cleaned.len() <= 32
        && !cleaned.contains("..")
        && cleaned
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-')
        && cleaned
            .split('-')
            .next()
            .map(|core| {
                let mut parts = core.split('.');
                matches!(
                    (parts.next(), parts.next(), parts.next(), parts.next()),
                    (Some(a), Some(b), Some(c), None)
                        if !a.is_empty()
                            && !b.is_empty()
                            && !c.is_empty()
                            && a.bytes().all(|x| x.is_ascii_digit())
                            && b.bytes().all(|x| x.is_ascii_digit())
                            && c.bytes().all(|x| x.is_ascii_digit())
                )
            })
            .unwrap_or(false);

    if valid_semver {
        format!("{RELEASES_BASE_URL}/tag/v{cleaned}")
    } else {
        RELEASES_LATEST_URL.to_string()
    }
}
const TRAY_ID: &str = "main-tray";
const MENU_BAR_PREF_FILE: &str = "menu-bar-icon.txt";
const TRAY_ICON_WIDTH: u32 = 124;
const TRAY_ICON_HEIGHT: u32 = 72;
const TRAY_ICON_ALPHA: &[u8] = include_bytes!("../icons/tray-template.alpha");

fn build_tray_icon_image() -> tauri::image::Image<'static> {
    let mut rgba = Vec::with_capacity(TRAY_ICON_ALPHA.len() * 4);
    for &a in TRAY_ICON_ALPHA {
        rgba.extend_from_slice(&[0, 0, 0, a]);
    }
    tauri::image::Image::new_owned(rgba, TRAY_ICON_WIDTH, TRAY_ICON_HEIGHT)
}

struct MenuBarState(AtomicBool);

fn parse_menu_bar_pref(raw: &str) -> bool {
    !matches!(raw.trim().to_ascii_lowercase().as_str(), "0" | "false" | "off")
}

fn menu_bar_pref_path(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .app_config_dir()
        .ok()
        .map(|dir| dir.join(MENU_BAR_PREF_FILE))
}

fn read_menu_bar_pref(app: &AppHandle) -> bool {
    menu_bar_pref_path(app)
        .and_then(|path| fs::read_to_string(path).ok())
        .map(|raw| parse_menu_bar_pref(&raw))
        .unwrap_or(true)
}

fn write_menu_bar_pref(app: &AppHandle, visible: bool) {
    if let Some(path) = menu_bar_pref_path(app) {
        if let Some(parent) = path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let _ = fs::write(path, if visible { "1" } else { "0" });
    }
}

fn open_main_window(app: &AppHandle) {
    #[cfg(target_os = "macos")]
    let _ = app.show();
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn ensure_tray_icon(app: &AppHandle) -> tauri::Result<TrayIcon> {
    if let Some(existing) = app.tray_by_id(TRAY_ID) {
        return Ok(existing);
    }
    let icon = build_tray_icon_image();
    TrayIconBuilder::with_id(TRAY_ID)
        .icon_templated(icon)
        .tooltip("on/c")
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                open_main_window(tray.app_handle());
            }
        })
        .build(app)
}

#[tauri::command]
fn set_menu_bar_icon_visible(
    app: AppHandle,
    state: State<'_, MenuBarState>,
    visible: bool,
) -> Result<(), String> {
    state.0.store(visible, Ordering::SeqCst);
    write_menu_bar_pref(&app, visible);

    if visible {
        if let Some(tray) = app.tray_by_id(TRAY_ID) {
            tray.set_visible(true)
                .map_err(|e| format!("Failed to show menu bar icon: {e}"))?;
        } else {
            ensure_tray_icon(&app)
                .map_err(|e| format!("Failed to create menu bar icon: {e}"))?;
        }
    } else if let Some(tray) = app.tray_by_id(TRAY_ID) {
        tray.set_visible(false)
            .map_err(|e| format!("Failed to hide menu bar icon: {e}"))?;
    }

    Ok(())
}

#[tauri::command]
fn open_release_page(version: Option<String>) -> Result<(), String> {
    let url = build_release_page_url(version.as_deref());
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("/usr/bin/open")
            .arg(&url)
            .status()
            .map_err(|e| format!("Failed to open browser: {e}"))
            .and_then(|status| {
                if status.success() {
                    Ok(())
                } else {
                    Err("Failed to launch browser for release page".to_string())
                }
            })
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = url;
        Err("Unsupported platform".to_string())
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let initial_visible = read_menu_bar_pref(app.handle());
            app.manage(MenuBarState(AtomicBool::new(initial_visible)));
            if initial_visible {
                ensure_tray_icon(app.handle())?;
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "main" {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    let keep_in_menu_bar = window
                        .app_handle()
                        .state::<MenuBarState>()
                        .0
                        .load(Ordering::SeqCst);
                    if keep_in_menu_bar {
                        api.prevent_close();
                        let _ = window.hide();
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            save_export_file,
            open_release_page,
            set_menu_bar_icon_visible
        ])
        .build(tauri::generate_context!())
        .expect("error while building on/c application");

    app.run(|app_handle, event| {
        #[cfg(target_os = "macos")]
        if let RunEvent::Reopen { .. } = event {
            open_main_window(app_handle);
        }
        #[cfg(not(target_os = "macos"))]
        let _ = (app_handle, event);
    });
}

#[cfg(test)]
mod tests {
    use super::{
        RELEASES_LATEST_URL, TRAY_ICON_ALPHA, TRAY_ICON_HEIGHT, TRAY_ICON_WIDTH,
        build_release_page_url, build_tray_icon_image, parse_menu_bar_pref, sanitize_export_parts,
    };

    #[test]
    fn tray_template_icon_decodes_cleanly() {
        assert_eq!(TRAY_ICON_ALPHA.len(), (TRAY_ICON_WIDTH * TRAY_ICON_HEIGHT) as usize);
        let img = build_tray_icon_image();
        assert_eq!(img.width(), TRAY_ICON_WIDTH);
        assert_eq!(img.height(), TRAY_ICON_HEIGHT);
        assert!(img.rgba().iter().skip(3).step_by(4).any(|&a| a > 200));
    }

    #[test]
    fn menu_bar_pref_defaults_on_and_parses_off_values() {
        assert!(parse_menu_bar_pref(""));
        assert!(parse_menu_bar_pref("1"));
        assert!(parse_menu_bar_pref("true"));
        assert!(!parse_menu_bar_pref("0"));
        assert!(!parse_menu_bar_pref("false\n"));
        assert!(!parse_menu_bar_pref("OFF"));
    }

    #[test]
    fn release_fallback_url_uses_https_github_releases() {
        assert!(RELEASES_LATEST_URL.starts_with("https://github.com/mj0lken/on-c/releases/"));
        assert_eq!(build_release_page_url(None), RELEASES_LATEST_URL);
        assert_eq!(
            build_release_page_url(Some("1.3.2")),
            "https://github.com/mj0lken/on-c/releases/tag/v1.3.2"
        );
        assert_eq!(
            build_release_page_url(Some("v1.3.2-rc.1")),
            "https://github.com/mj0lken/on-c/releases/tag/v1.3.2-rc.1"
        );
        assert_eq!(build_release_page_url(Some("../evil")), RELEASES_LATEST_URL);
        assert_eq!(build_release_page_url(Some("1.3.2?x=1")), RELEASES_LATEST_URL);
        assert_eq!(build_release_page_url(Some("")), RELEASES_LATEST_URL);
    }

    #[test]
    fn updater_config_defines_https_endpoint_and_signed_version_enforcement() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).expect("valid tauri.conf.json");
        let updater = &conf["plugins"]["updater"];
        let pubkey = updater["pubkey"].as_str().expect("updater pubkey string");
        assert!(pubkey.len() > 40);
        let endpoints = updater["endpoints"].as_array().expect("endpoints array");
        assert_eq!(
            endpoints[0].as_str(),
            Some("https://github.com/mj0lken/on-c/releases/latest/download/latest.json")
        );
        assert_eq!(updater["requireSignedVersion"].as_bool(), Some(true));
    }

    #[test]
    fn preserves_supported_extensions() {
        assert_eq!(
            sanitize_export_parts("studio-trip.md"),
            ("studio-trip".to_string(), "md")
        );
        assert_eq!(
            sanitize_export_parts("budget-2026.CSV"),
            ("budget-2026".to_string(), "csv")
        );
        assert_eq!(
            sanitize_export_parts("notes.txt"),
            ("notes".to_string(), "txt")
        );
    }

    #[test]
    fn strips_traversal_dotfiles_and_disallowed_extensions() {
        assert_eq!(
            sanitize_export_parts("../../etc/passwd"),
            ("passwd".to_string(), "md")
        );
        assert_eq!(
            sanitize_export_parts("../.zshrc"),
            ("zshrc".to_string(), "md")
        );
        assert_eq!(
            sanitize_export_parts("autorun.command"),
            ("autorun".to_string(), "md")
        );
        assert_eq!(sanitize_export_parts(".."), ("onc-sheet".to_string(), "md"));
    }
}
