use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, RunEvent, State, WebviewWindow, WindowEvent};
#[cfg(not(target_os = "macos"))]
use tauri::{LogicalSize, PhysicalPosition, PhysicalSize, Position, Size};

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

fn save_export_file_to_dir(
    target_dir: &Path,
    display_prefix: &str,
    filename: &str,
    content: &str,
) -> Result<String, String> {
    let (stem, ext) = sanitize_export_parts(filename);
    let safe_name = format!("{stem}.{ext}");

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
    Ok(format!("{display_prefix}/{final_name}"))
}

#[tauri::command]
async fn save_export_file(filename: String, content: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let home =
            std::env::var("HOME").map_err(|_| "Could not resolve HOME directory".to_string())?;
        let downloads_dir = PathBuf::from(&home).join("Downloads");
        let (target_dir, display_prefix) = if downloads_dir.is_dir() {
            (downloads_dir, "~/Downloads")
        } else {
            (PathBuf::from(&home), "~")
        };
        save_export_file_to_dir(&target_dir, display_prefix, &filename, &content)
    })
    .await
    .map_err(|e| format!("Export task failed: {e}"))?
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

struct MenuBarState {
    visible: AtomicBool,
    tray_visible: AtomicBool,
}

fn is_menu_bar_already_synced(
    state_visible: bool,
    tray_exists: bool,
    tray_visible: bool,
    target_visible: bool,
) -> bool {
    if state_visible != target_visible {
        return false;
    }
    if target_visible {
        tray_exists && tray_visible
    } else {
        !tray_exists || !tray_visible
    }
}

const MIN_SHEET_WIDTH_LOGICAL: f64 = 380.0;
const MIN_SHEET_HEIGHT_LOGICAL: f64 = 420.0;
const MAX_WING_WIDTH_LOGICAL: f64 = 600.0;
#[cfg(target_os = "macos")]
const FIXED_LEFT_WING_SLOT_LOGICAL: f64 = 250.0;
#[cfg(target_os = "macos")]
const FIXED_RIGHT_WING_SLOT_LOGICAL: f64 = 278.0;

#[derive(Default, Clone, Copy, Debug, PartialEq)]
struct WingWindowTracker {
    applied_left: f64,
    applied_right: f64,
    nudge_x_phys: i32,
}

#[derive(Default)]
struct SideWingsState {
    applying: AtomicBool,
    tracker: Mutex<WingWindowTracker>,
}

#[derive(serde::Serialize, Debug, PartialEq)]
struct SideWingsLayoutResult {
    fits: bool,
}

#[derive(Debug, PartialEq)]
struct WingFramePlan {
    fits: bool,
    target_x: i32,
    target_width: u32,
    min_width_logical: f64,
    sheet_width_logical: f64,
    next_tracker: WingWindowTracker,
}

#[derive(Clone, Copy, Debug)]
struct WingWindowMetrics {
    current_x: i32,
    current_width: u32,
    scale: f64,
    monitor_bounds: Option<(i32, u32)>,
}

fn compute_wing_window_frame(
    metrics: WingWindowMetrics,
    tracker: WingWindowTracker,
    req_left_logical: f64,
    req_right_logical: f64,
) -> WingFramePlan {
    let WingWindowMetrics {
        current_x,
        current_width,
        scale,
        monitor_bounds,
    } = metrics;
    let safe_scale = if scale.is_finite() && scale > 0.0 {
        scale
    } else {
        1.0
    };
    let mut new_left = if req_left_logical.is_finite() {
        req_left_logical.clamp(0.0, MAX_WING_WIDTH_LOGICAL)
    } else {
        0.0
    };
    let mut new_right = if req_right_logical.is_finite() {
        req_right_logical.clamp(0.0, MAX_WING_WIDTH_LOGICAL)
    } else {
        0.0
    };

    let prev_left_phys = (tracker.applied_left * safe_scale).round() as i32;
    let prev_right_phys = (tracker.applied_right * safe_scale).round() as i32;
    let mut new_left_phys = (new_left * safe_scale).round() as i32;
    let mut new_right_phys = (new_right * safe_scale).round() as i32;
    let min_sheet_phys = (MIN_SHEET_WIDTH_LOGICAL * safe_scale).round().max(1.0) as i32;
    let base_sheet_phys =
        ((current_width as i32) - prev_left_phys - prev_right_phys).max(min_sheet_phys);
    let mut target_width_i32 = base_sheet_phys + new_left_phys + new_right_phys;

    let mut fits = true;
    if let Some((_, mon_w)) = monitor_bounds {
        if (new_left_phys > 0 || new_right_phys > 0) && target_width_i32 > mon_w as i32 {
            fits = false;
            new_left = 0.0;
            new_right = 0.0;
            new_left_phys = 0;
            new_right_phys = 0;
            target_width_i32 = base_sheet_phys;
        }
    }

    let delta_left = new_left_phys - prev_left_phys;
    let all_closed = new_left_phys == 0 && new_right_phys == 0;
    let desired_x = if all_closed {
        current_x - delta_left - tracker.nudge_x_phys
    } else {
        current_x - delta_left
    };

    let (target_x, next_nudge) = if let Some((mon_x, mon_w)) = monitor_bounds {
        let min_x = mon_x;
        let max_x = (mon_x + mon_w as i32 - target_width_i32).max(min_x);
        let clamped_x = desired_x.clamp(min_x, max_x);
        let nudge = if all_closed {
            0
        } else {
            tracker.nudge_x_phys + (clamped_x - desired_x)
        };
        (clamped_x, nudge)
    } else {
        (desired_x, if all_closed { 0 } else { tracker.nudge_x_phys })
    };

    WingFramePlan {
        fits,
        target_x,
        target_width: target_width_i32.max(1) as u32,
        min_width_logical: MIN_SHEET_WIDTH_LOGICAL + new_left + new_right,
        sheet_width_logical: (base_sheet_phys as f64 / safe_scale).round(),
        next_tracker: WingWindowTracker {
            applied_left: new_left,
            applied_right: new_right,
            nudge_x_phys: next_nudge,
        },
    }
}

#[cfg(target_os = "macos")]
fn sync_macos_fixed_canvas_webview(
    ns_window: &objc2_app_kit::NSWindow,
    sheet_width_logical: f64,
    window_height_logical: f64,
    applied_left_logical: f64,
) {
    use objc2_foundation::{NSPoint, NSRect, NSSize};

    let Some(content_view) = ns_window.contentView() else {
        return;
    };
    content_view.setAutoresizesSubviews(false);
    let has_clips: bool = unsafe {
        objc2::msg_send![&*content_view, respondsToSelector: objc2::sel!(setClipsToBounds:)]
    };
    if has_clips {
        content_view.setClipsToBounds(true);
    }

    let target_x = -FIXED_LEFT_WING_SLOT_LOGICAL + applied_left_logical;
    let target_w =
        sheet_width_logical + FIXED_LEFT_WING_SLOT_LOGICAL + FIXED_RIGHT_WING_SLOT_LOGICAL;
    let target_h = window_height_logical;

    let subviews = content_view.subviews();
    for webview in subviews.iter() {
        let cur = webview.frame();
        if (cur.size.width - target_w).abs() < 0.5 && (cur.size.height - target_h).abs() < 0.5 {
            if (cur.origin.x - target_x).abs() >= 0.5 || cur.origin.y.abs() >= 0.5 {
                webview.setFrameOrigin(NSPoint::new(target_x, 0.0));
            }
        } else {
            webview.setFrame(NSRect::new(
                NSPoint::new(target_x, 0.0),
                NSSize::new(target_w, target_h),
            ));
        }
    }
}

#[cfg(target_os = "macos")]
fn init_macos_fixed_canvas(window: &WebviewWindow) {
    let apply = |win: &WebviewWindow| {
        if let Ok(ns_window_ptr) = win.ns_window() {
            if !ns_window_ptr.is_null() {
                // SAFETY: Called on the macOS main thread while Tauri keeps NSWindow alive.
                let ns_window: &objc2_app_kit::NSWindow =
                    unsafe { &*(ns_window_ptr as *const objc2_app_kit::NSWindow) };
                let frame = ns_window.frame();
                sync_macos_fixed_canvas_webview(
                    ns_window,
                    frame.size.width,
                    frame.size.height,
                    0.0,
                );
            }
        }
    };

    if objc2::MainThreadMarker::new().is_some() {
        apply(window);
    } else {
        let win_clone = window.clone();
        let _ = window.run_on_main_thread(move || apply(&win_clone));
    }
}

#[cfg(target_os = "macos")]
#[derive(Clone, Copy)]
struct MacWingFrameArgs {
    pos_x: i32,
    cur_width: u32,
    safe_scale: f64,
    target_x: i32,
    target_width: u32,
    min_width_logical: f64,
    sheet_width_logical: f64,
    applied_left_logical: f64,
}

#[cfg(target_os = "macos")]
fn apply_macos_wing_frame_on_main(
    window: &WebviewWindow,
    args: MacWingFrameArgs,
) -> Result<(), String> {
    use objc2_app_kit::NSWindow;
    use objc2_foundation::{NSPoint, NSRect, NSSize};

    let ns_window_ptr = window
        .ns_window()
        .map_err(|e| format!("Failed to access NSWindow: {e}"))?;
    if ns_window_ptr.is_null() {
        return Err("NSWindow pointer was null".to_string());
    }
    // SAFETY: Caller ensures this runs on the macOS main thread and Tauri keeps the NSWindow alive.
    let ns_window: &NSWindow = unsafe { &*(ns_window_ptr as *const NSWindow) };

    let old_frame = ns_window.frame();
    let dx_logical = (args.target_x - args.pos_x) as f64 / args.safe_scale;
    let target_width_logical = args.target_width as f64 / args.safe_scale;
    let new_frame = NSRect::new(
        NSPoint::new(old_frame.origin.x + dx_logical, old_frame.origin.y),
        NSSize::new(target_width_logical, old_frame.size.height),
    );
    let min_size = NSSize::new(args.min_width_logical, MIN_SHEET_HEIGHT_LOGICAL);

    #[allow(deprecated)]
    {
        ns_window.disableFlushWindow();
        if args.target_width <= args.cur_width {
            ns_window.setContentMinSize(min_size);
            ns_window.setFrame_display(new_frame, false);
        } else {
            ns_window.setFrame_display(new_frame, false);
            ns_window.setContentMinSize(min_size);
        }
        sync_macos_fixed_canvas_webview(
            ns_window,
            args.sheet_width_logical,
            old_frame.size.height,
            args.applied_left_logical,
        );
        ns_window.enableFlushWindow();
        ns_window.flushWindowIfNeeded();
    }
    ns_window.invalidateShadow();
    Ok(())
}

struct ApplyingWingGuard<'a>(&'a AtomicBool);

impl<'a> ApplyingWingGuard<'a> {
    fn enter(flag: &'a AtomicBool) -> Self {
        flag.store(true, Ordering::SeqCst);
        Self(flag)
    }
}

impl Drop for ApplyingWingGuard<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

fn apply_wing_layout_with<F>(
    wings_state: &SideWingsState,
    is_fullscreen: bool,
    metrics: WingWindowMetrics,
    left_width: f64,
    right_width: f64,
    apply_frame: F,
) -> Result<SideWingsLayoutResult, String>
where
    F: FnOnce(&WingFramePlan) -> Result<(), String>,
{
    if is_fullscreen && (left_width > 0.0 || right_width > 0.0) {
        return Ok(SideWingsLayoutResult { fits: false });
    }

    let current_tracker = {
        let guard = wings_state
            .tracker
            .lock()
            .map_err(|_| "Failed to lock wing layout state".to_string())?;
        *guard
    };

    let plan = compute_wing_window_frame(metrics, current_tracker, left_width, right_width);

    if plan.target_width != metrics.current_width || plan.target_x != metrics.current_x {
        let _guard = ApplyingWingGuard::enter(&wings_state.applying);
        apply_frame(&plan)?;
    }

    if let Ok(mut guard) = wings_state.tracker.lock() {
        *guard = plan.next_tracker;
    }

    Ok(SideWingsLayoutResult { fits: plan.fits })
}

fn read_sheet_window_size(window: &WebviewWindow) -> Result<tauri::PhysicalSize<u32>, String> {
    #[cfg(target_os = "macos")]
    let res = window.outer_size();
    #[cfg(not(target_os = "macos"))]
    let res = window.inner_size();
    res.map_err(|e| format!("Failed to read window size: {e}"))
}

#[tauri::command]
async fn set_side_wings_layout(
    window: WebviewWindow,
    state: State<'_, SideWingsState>,
    left_width: f64,
    right_width: f64,
) -> Result<SideWingsLayoutResult, String> {
    let _ = &state;
    let (tx, rx) = tokio::sync::oneshot::channel();
    let win_clone = window.clone();

    window
        .run_on_main_thread(move || {
            let result = (|| -> Result<SideWingsLayoutResult, String> {
                let scale = win_clone.scale_factor().unwrap_or(1.0);
                let safe_scale = if scale.is_finite() && scale > 0.0 {
                    scale
                } else {
                    1.0
                };
                let is_fullscreen = win_clone.is_fullscreen().unwrap_or(false);
                if is_fullscreen && (left_width > 0.0 || right_width > 0.0) {
                    return Ok(SideWingsLayoutResult { fits: false });
                }

                let pos = win_clone
                    .outer_position()
                    .map_err(|e| format!("Failed to read window position: {e}"))?;
                let size = read_sheet_window_size(&win_clone)?;
                let monitor_bounds = win_clone
                    .current_monitor()
                    .ok()
                    .flatten()
                    .map(|m| (m.position().x, m.size().width));

                let wings = win_clone.app_handle().state::<SideWingsState>();
                let metrics = WingWindowMetrics {
                    current_x: pos.x,
                    current_width: size.width,
                    scale: safe_scale,
                    monitor_bounds,
                };

                apply_wing_layout_with(
                    &wings,
                    is_fullscreen,
                    metrics,
                    left_width,
                    right_width,
                    |plan| {
                        #[cfg(target_os = "macos")]
                        {
                            let args = MacWingFrameArgs {
                                pos_x: pos.x,
                                cur_width: size.width,
                                safe_scale,
                                target_x: plan.target_x,
                                target_width: plan.target_width,
                                min_width_logical: plan.min_width_logical,
                                sheet_width_logical: plan.sheet_width_logical,
                                applied_left_logical: plan.next_tracker.applied_left,
                            };
                            apply_macos_wing_frame_on_main(&win_clone, args)
                        }
                        #[cfg(not(target_os = "macos"))]
                        {
                            let min_size = Some(Size::Logical(LogicalSize::new(
                                plan.min_width_logical,
                                MIN_SHEET_HEIGHT_LOGICAL,
                            )));
                            let target_size =
                                Size::Physical(PhysicalSize::new(plan.target_width, size.height));
                            let target_pos =
                                Position::Physical(PhysicalPosition::new(plan.target_x, pos.y));

                            if plan.target_width <= size.width {
                                win_clone
                                    .set_min_size(min_size)
                                    .and_then(|_| win_clone.set_size(target_size))
                                    .and_then(|_| win_clone.set_position(target_pos))
                            } else {
                                win_clone
                                    .set_size(target_size)
                                    .and_then(|_| win_clone.set_position(target_pos))
                                    .and_then(|_| win_clone.set_min_size(min_size))
                            }
                            .map_err(|e| format!("Failed to update window frame: {e}"))
                        }
                    },
                )
            })();
            let _ = tx.send(result);
        })
        .map_err(|e| format!("Failed to dispatch window frame update to main thread: {e}"))?;

    rx.await
        .map_err(|_| "Main thread dropped wing frame update result".to_string())?
}

fn parse_menu_bar_pref(raw: &str) -> bool {
    !matches!(
        raw.trim().to_ascii_lowercase().as_str(),
        "0" | "false" | "off"
    )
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

fn write_menu_bar_pref_at(path: &Path, visible: bool) {
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let _ = fs::write(path, if visible { "1" } else { "0" });
}

fn open_main_window(app: &AppHandle) {
    #[cfg(target_os = "macos")]
    let _ = app.show();
    if let Some(window) = app.get_webview_window("main") {
        let was_hidden_or_minimized =
            !window.is_visible().unwrap_or(true) || window.is_minimized().unwrap_or(false);
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        if was_hidden_or_minimized {
            let _ = window.emit("onc://window-opened", ());
        }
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
async fn set_menu_bar_icon_visible(
    app: AppHandle,
    state: State<'_, MenuBarState>,
    visible: bool,
) -> Result<(), String> {
    let tray_opt = app.tray_by_id(TRAY_ID);
    let state_vis = state.visible.load(Ordering::SeqCst);
    let tray_vis = state.tray_visible.load(Ordering::SeqCst);
    if is_menu_bar_already_synced(state_vis, tray_opt.is_some(), tray_vis, visible) {
        return Ok(());
    }

    if visible {
        if let Some(tray) = tray_opt {
            tray.set_visible(true)
                .map_err(|e| format!("Failed to show menu bar icon: {e}"))?;
        } else {
            ensure_tray_icon(&app).map_err(|e| format!("Failed to create menu bar icon: {e}"))?;
        }
    } else if let Some(tray) = tray_opt {
        tray.set_visible(false)
            .map_err(|e| format!("Failed to hide menu bar icon: {e}"))?;
    }

    state.tray_visible.store(visible, Ordering::SeqCst);
    state.visible.store(visible, Ordering::SeqCst);

    if let Some(pref_path) = menu_bar_pref_path(&app) {
        tauri::async_runtime::spawn_blocking(move || {
            write_menu_bar_pref_at(&pref_path, visible);
        })
        .await
        .map_err(|e| format!("Failed to persist menu bar preference: {e}"))?;
    }

    Ok(())
}

#[tauri::command]
async fn open_release_page(version: Option<String>) -> Result<(), String> {
    let url = build_release_page_url(version.as_deref());
    #[cfg(target_os = "macos")]
    {
        tauri::async_runtime::spawn_blocking(move || {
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
        })
        .await
        .map_err(|e| format!("Failed to join browser launch task: {e}"))?
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = url;
        Err("Unsupported platform".to_string())
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build());
    #[cfg(target_os = "macos")]
    let builder =
        builder.append_invoke_initialization_script("window.__ONC_MACOS_FIXED_CANVAS__ = true;");

    let app = builder
        .setup(|app| {
            let initial_visible = read_menu_bar_pref(app.handle());
            app.manage(MenuBarState {
                visible: AtomicBool::new(initial_visible),
                tray_visible: AtomicBool::new(initial_visible),
            });
            app.manage(SideWingsState::default());
            if initial_visible {
                ensure_tray_icon(app.handle())?;
            }
            #[cfg(target_os = "macos")]
            if let Some(main_win) = app.get_webview_window("main") {
                init_macos_fixed_canvas(&main_win);
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "main" {
                match event {
                    WindowEvent::CloseRequested { api, .. } => {
                        let keep_in_menu_bar = window
                            .app_handle()
                            .state::<MenuBarState>()
                            .visible
                            .load(Ordering::SeqCst);
                        if keep_in_menu_bar {
                            api.prevent_close();
                            let _ = window.hide();
                        }
                    }
                    WindowEvent::Moved(_) => {
                        let wings = window.app_handle().state::<SideWingsState>();
                        if !wings.applying.load(Ordering::SeqCst) {
                            if let Ok(mut tracker) = wings.tracker.try_lock() {
                                tracker.nudge_x_phys = 0;
                            }
                        }
                    }
                    #[cfg(target_os = "macos")]
                    WindowEvent::Resized(_) => {
                        let wings = window.app_handle().state::<SideWingsState>();
                        if !wings.applying.load(Ordering::SeqCst)
                            && objc2::MainThreadMarker::new().is_some()
                        {
                            if let Ok(tracker) = wings.tracker.try_lock() {
                                if let Ok(ns_window_ptr) = window.ns_window() {
                                    if !ns_window_ptr.is_null() {
                                        // SAFETY: Verified on macOS main thread above.
                                        let ns_window: &objc2_app_kit::NSWindow = unsafe {
                                            &*(ns_window_ptr as *const objc2_app_kit::NSWindow)
                                        };
                                        let win_frame = ns_window.frame();
                                        let sheet_w = (win_frame.size.width
                                            - tracker.applied_left
                                            - tracker.applied_right)
                                            .max(MIN_SHEET_WIDTH_LOGICAL);
                                        sync_macos_fixed_canvas_webview(
                                            ns_window,
                                            sheet_w,
                                            win_frame.size.height,
                                            tracker.applied_left,
                                        );
                                    }
                                }
                            }
                        }
                    }
                    _ => {}
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            save_export_file,
            open_release_page,
            set_menu_bar_icon_visible,
            set_side_wings_layout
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
        apply_wing_layout_with, build_release_page_url, build_tray_icon_image,
        compute_wing_window_frame, is_menu_bar_already_synced, parse_menu_bar_pref,
        sanitize_export_parts, save_export_file_to_dir, write_menu_bar_pref_at,
        SideWingsLayoutResult, SideWingsState, WingWindowMetrics, WingWindowTracker,
        RELEASES_LATEST_URL, TRAY_ICON_ALPHA, TRAY_ICON_HEIGHT, TRAY_ICON_WIDTH,
    };
    use std::sync::atomic::Ordering;

    #[test]
    fn left_wing_expands_and_restores_anchored_sheet_on_retina() {
        let scale = 2.0;
        let monitor = Some((0, 2880));
        // Sheet at logical x=500, w=490 -> physical x=1000, w=980
        let open_plan = compute_wing_window_frame(
            WingWindowMetrics {
                current_x: 1000,
                current_width: 980,
                scale,
                monitor_bounds: monitor,
            },
            WingWindowTracker::default(),
            250.0,
            0.0,
        );
        assert!(open_plan.fits);
        assert_eq!(open_plan.target_x, 500);
        assert_eq!(open_plan.target_width, 1480);
        assert_eq!(open_plan.min_width_logical, 630.0);

        let close_plan = compute_wing_window_frame(
            WingWindowMetrics {
                current_x: open_plan.target_x,
                current_width: open_plan.target_width,
                scale,
                monitor_bounds: monitor,
            },
            open_plan.next_tracker,
            0.0,
            0.0,
        );
        assert!(close_plan.fits);
        assert_eq!(close_plan.target_x, 1000);
        assert_eq!(close_plan.target_width, 980);
        assert_eq!(close_plan.min_width_logical, 380.0);
    }

    #[test]
    fn right_wing_expands_without_moving_x() {
        let plan = compute_wing_window_frame(
            WingWindowMetrics {
                current_x: 400,
                current_width: 490,
                scale: 1.0,
                monitor_bounds: Some((0, 1440)),
            },
            WingWindowTracker::default(),
            0.0,
            278.0,
        );
        assert!(plan.fits);
        assert_eq!(plan.target_x, 400);
        assert_eq!(plan.target_width, 768);
    }

    #[test]
    fn clamps_to_left_monitor_edge_and_restores_origin_unless_dragged() {
        let open_plan = compute_wing_window_frame(
            WingWindowMetrics {
                current_x: 40,
                current_width: 490,
                scale: 1.0,
                monitor_bounds: Some((0, 1440)),
            },
            WingWindowTracker::default(),
            250.0,
            0.0,
        );
        assert!(open_plan.fits);
        assert_eq!(open_plan.target_x, 0);
        assert_eq!(open_plan.target_width, 740);
        assert_eq!(open_plan.next_tracker.nudge_x_phys, 210);

        // Closing without user drag restores x=40
        let close_plan = compute_wing_window_frame(
            WingWindowMetrics {
                current_x: open_plan.target_x,
                current_width: open_plan.target_width,
                scale: 1.0,
                monitor_bounds: Some((0, 1440)),
            },
            open_plan.next_tracker,
            0.0,
            0.0,
        );
        assert_eq!(close_plan.target_x, 40);
        assert_eq!(close_plan.target_width, 490);

        // If user dragged window to x=300 (clearing nudge_x_phys), closing keeps sheet anchored at 550
        let mut dragged_tracker = open_plan.next_tracker;
        dragged_tracker.nudge_x_phys = 0;
        let dragged_close = compute_wing_window_frame(
            WingWindowMetrics {
                current_x: 300,
                current_width: 740,
                scale: 1.0,
                monitor_bounds: Some((0, 1440)),
            },
            dragged_tracker,
            0.0,
            0.0,
        );
        assert_eq!(dragged_close.target_x, 550);
        assert_eq!(dragged_close.target_width, 490);
    }

    #[test]
    fn returns_fits_false_when_monitor_too_narrow() {
        let plan = compute_wing_window_frame(
            WingWindowMetrics {
                current_x: 20,
                current_width: 490,
                scale: 1.0,
                monitor_bounds: Some((0, 640)),
            },
            WingWindowTracker::default(),
            250.0,
            0.0,
        );
        assert!(!plan.fits);
        assert_eq!(plan.target_width, 490);
    }

    #[test]
    fn tray_template_icon_decodes_cleanly() {
        assert_eq!(
            TRAY_ICON_ALPHA.len(),
            (TRAY_ICON_WIDTH * TRAY_ICON_HEIGHT) as usize
        );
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
        assert_eq!(
            build_release_page_url(Some("1.3.2?x=1")),
            RELEASES_LATEST_URL
        );
        assert_eq!(build_release_page_url(Some("")), RELEASES_LATEST_URL);
    }

    #[test]
    fn updater_config_defines_https_endpoint_and_signed_version_enforcement() {
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json"))
            .expect("valid tauri.conf.json");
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

    #[test]
    fn save_export_file_writes_async_dedupes_and_sanitizes() {
        let tmp_dir = std::env::temp_dir().join(format!("onc-export-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp_dir);
        std::fs::create_dir_all(&tmp_dir).expect("create temp dir");

        let dir_for_first = tmp_dir.clone();
        let first = tauri::async_runtime::block_on(async move {
            tauri::async_runtime::spawn_blocking(move || {
                save_export_file_to_dir(&dir_for_first, "~/Downloads", "../budget.csv", "a,b\n1,2")
            })
            .await
            .expect("join first export")
        })
        .expect("first export succeeds");
        assert_eq!(first, "~/Downloads/budget.csv");
        assert_eq!(
            std::fs::read_to_string(tmp_dir.join("budget.csv")).expect("read first"),
            "a,b\n1,2"
        );

        let dir_for_second = tmp_dir.clone();
        let second = tauri::async_runtime::block_on(async move {
            tauri::async_runtime::spawn_blocking(move || {
                save_export_file_to_dir(&dir_for_second, "~/Downloads", "budget.csv", "second")
            })
            .await
            .expect("join second export")
        })
        .expect("second export succeeds");
        assert_eq!(second, "~/Downloads/budget (2).csv");
        assert_eq!(
            std::fs::read_to_string(tmp_dir.join("budget (2).csv")).expect("read second"),
            "second"
        );

        let _ = std::fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn menu_bar_sync_check_is_idempotent_and_pref_writer_persists_state() {
        assert!(is_menu_bar_already_synced(true, true, true, true));
        assert!(is_menu_bar_already_synced(false, false, false, false));
        assert!(is_menu_bar_already_synced(false, true, false, false));

        assert!(!is_menu_bar_already_synced(true, false, false, true));
        assert!(!is_menu_bar_already_synced(true, true, false, true));
        assert!(!is_menu_bar_already_synced(true, true, true, false));
        assert!(!is_menu_bar_already_synced(false, true, true, false));

        let pref_path = std::env::temp_dir()
            .join(format!("onc-pref-test-{}", std::process::id()))
            .join("menu-bar-icon.txt");
        let _ = std::fs::remove_file(&pref_path);
        write_menu_bar_pref_at(&pref_path, false);
        assert_eq!(std::fs::read_to_string(&pref_path).expect("read off"), "0");
        write_menu_bar_pref_at(&pref_path, true);
        assert_eq!(std::fs::read_to_string(&pref_path).expect("read on"), "1");
        if let Some(parent) = pref_path.parent() {
            let _ = std::fs::remove_dir_all(parent);
        }
    }

    #[test]
    fn wing_layout_state_transitions_and_applying_guard_behave_atomically() {
        let state = SideWingsState::default();
        let metrics = WingWindowMetrics {
            current_x: 400,
            current_width: 490,
            scale: 1.0,
            monitor_bounds: Some((0, 1440)),
        };

        // Fullscreen short-circuits without invoking apply_frame or mutating tracker
        let mut called = false;
        let fs_res = apply_wing_layout_with(&state, true, metrics, 250.0, 0.0, |_| {
            called = true;
            Ok(())
        })
        .expect("fullscreen returns Ok");
        assert_eq!(fs_res, SideWingsLayoutResult { fits: false });
        assert!(!called);
        assert!(!state.applying.load(Ordering::SeqCst));
        assert_eq!(*state.tracker.lock().unwrap(), WingWindowTracker::default());

        // Error during apply_frame resets applying guard via RAII and preserves previous tracker
        let err = apply_wing_layout_with(&state, false, metrics, 250.0, 0.0, |_| {
            assert!(state.applying.load(Ordering::SeqCst));
            Err("simulated failure".to_string())
        })
        .expect_err("propagates frame error");
        assert_eq!(err, "simulated failure");
        assert!(!state.applying.load(Ordering::SeqCst));
        assert_eq!(*state.tracker.lock().unwrap(), WingWindowTracker::default());

        // Successful apply_frame updates tracker and resets applying guard
        let ok_res = apply_wing_layout_with(&state, false, metrics, 250.0, 0.0, |plan| {
            assert!(state.applying.load(Ordering::SeqCst));
            assert_eq!(plan.target_width, 740);
            assert_eq!(plan.target_x, 150);
            Ok(())
        })
        .expect("apply succeeds");
        assert_eq!(ok_res, SideWingsLayoutResult { fits: true });
        assert!(!state.applying.load(Ordering::SeqCst));
        assert_eq!(state.tracker.lock().unwrap().applied_left, 250.0);

        // Identical frame skips apply_frame callback
        let mut noop_called = false;
        let noop_metrics = WingWindowMetrics {
            current_x: 150,
            current_width: 740,
            scale: 1.0,
            monitor_bounds: Some((0, 1440)),
        };
        let noop_res = apply_wing_layout_with(&state, false, noop_metrics, 250.0, 0.0, |_| {
            noop_called = true;
            Ok(())
        })
        .expect("noop succeeds");
        assert_eq!(noop_res, SideWingsLayoutResult { fits: true });
        assert!(!noop_called);
    }

    #[test]
    fn wing_layout_oneshot_dispatch_delivers_result_and_handles_dropped_sender() {
        let delivered = tauri::async_runtime::block_on(async {
            let (tx, rx) = tokio::sync::oneshot::channel::<Result<SideWingsLayoutResult, String>>();
            let _ = tx.send(Ok(SideWingsLayoutResult { fits: true }));
            rx.await
                .map_err(|_| "Main thread dropped wing frame update result".to_string())?
        })
        .expect("oneshot delivers result");
        assert_eq!(delivered, SideWingsLayoutResult { fits: true });

        let dropped_err = tauri::async_runtime::block_on(async {
            let (tx, rx) = tokio::sync::oneshot::channel::<Result<SideWingsLayoutResult, String>>();
            drop(tx);
            rx.await
                .map_err(|_| "Main thread dropped wing frame update result".to_string())?
        })
        .expect_err("dropped sender returns error");
        assert_eq!(dropped_err, "Main thread dropped wing frame update result");
    }
}
