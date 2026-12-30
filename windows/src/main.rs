#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
// The Windows shell around the shared code in ../core and ../widget:
// three small windows, a screenshot function and the two engine programs.

use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Write},
    os::windows::process::CommandExt,
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::Duration,
};

use tauri::{
    ipc::Response,
    menu::{CheckMenuItem, Menu, MenuItem},
    tray::TrayIconBuilder,
    AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, PhysicalSize, RunEvent, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};
use tauri_plugin_autostart::ManagerExt;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const BELOW_NORMAL: u32 = 0x0000_4000;
const BUBBLE: f64 = 56.0;
const CARD: (f64, f64) = (300.0, 236.0);

#[derive(Default)]
struct Engines(Mutex<HashMap<String, Child>>);

fn engine_path(app: &AppHandle, name: &str) -> Option<std::path::PathBuf> {
    let file = match name {
        "stockfish" => "stockfish.exe",
        // Reckless ships for processors with AVX2; without it Stockfish works alone.
        "reckless" if std::is_x86_feature_detected!("avx2") => "reckless.exe",
        _ => return None,
    };
    let p = app.path().resource_dir().ok()?.join("engines").join(file);
    p.exists().then_some(p)
}

#[tauri::command]
fn engine_start(app: AppHandle, engines: State<Engines>, name: String) -> Result<bool, String> {
    let mut map = engines.0.lock().unwrap();
    if let Some(mut old) = map.remove(&name) {
        let _ = old.kill();
    }
    let Some(path) = engine_path(&app, &name) else { return Ok(false) };
    let mut child = Command::new(path)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW | BELOW_NORMAL)
        .spawn()
        .map_err(|e| e.to_string())?;
    let out = child.stdout.take().unwrap();
    let (event, id, own) = (format!("engine-{name}"), child.id(), name.clone());
    std::thread::spawn(move || {
        for line in BufReader::new(out).lines().map_while(Result::ok) {
            let _ = app.emit_to("bubble", &event, line);
        }
        // Ended without being asked to: say so, unless a newer copy took its place.
        let engines = app.state::<Engines>();
        let mut map = engines.0.lock().unwrap();
        if map.get(&own).is_some_and(|c| c.id() == id) {
            map.remove(&own);
            drop(map);
            let _ = app.emit_to("bubble", &event, "gone");
        }
    });
    map.insert(name, child);
    Ok(true)
}

#[tauri::command]
fn engine_send(engines: State<Engines>, name: String, line: String) -> Result<(), String> {
    let mut map = engines.0.lock().unwrap();
    let child = map.get_mut(&name).ok_or("engine is not running")?;
    let pipe = child.stdin.as_mut().ok_or("engine has no input")?;
    writeln!(pipe, "{line}").and_then(|_| pipe.flush()).map_err(|e| e.to_string())
}

#[tauri::command]
fn engine_stop(engines: State<Engines>, name: String) {
    if let Some(mut c) = engines.0.lock().unwrap().remove(&name) {
        let _ = c.kill();
    }
}

fn stop_all(app: &AppHandle) {
    for (_, mut c) in app.state::<Engines>().0.lock().unwrap().drain() {
        let _ = c.kill();
    }
}

/// Is the arrow layer meant to be on screen right now?
static ARROW: AtomicBool = AtomicBool::new(false);

fn covers(w: &WebviewWindow, area: (i32, i32, i32)) -> bool {
    let (Ok(p), Ok(s)) = (w.outer_position(), w.outer_size()) else { return true };
    let (x, y, n) = area;
    p.x < x + n && p.x + s.width as i32 > x && p.y < y + n && p.y + s.height as i32 > y
}

/// Photographs the monitor the bubble is on, without the widget in the way.
/// `area` (x, y, size on that monitor) is where the board was: windows that do
/// not cover it can stay, and only that part is taken, with one square around it.
/// Layout: width, height, left, top (u32), then RGBA.
#[tauri::command]
async fn capture(app: AppHandle, area: Option<[f64; 3]>) -> Result<Response, String> {
    let bubble = app.get_webview_window("bubble").ok_or("no bubble")?;
    let m = bubble.current_monitor().map_err(|e| e.to_string())?.ok_or("no monitor")?;
    let (pos, size) = (*m.position(), *m.size());
    let area = area.map(|[x, y, n]| (pos.x + x as i32, pos.y + y as i32, n as i32));
    let (mut back, mut hidden) = (Vec::new(), false);
    for name in ["overlay", "card", "bubble"] {
        let Some(w) = app.get_webview_window(name) else { continue };
        if !w.is_visible().unwrap_or(false) || (name != "overlay" && area.is_some_and(|a| !covers(&w, a))) {
            continue;
        }
        conceal(&w);
        hidden = true;
        if name == "bubble" || (name == "card" && area.is_some()) {
            back.push(w);
        }
    }
    let shot = tauri::async_runtime::spawn_blocking(move || {
        if hidden {
            std::thread::sleep(Duration::from_millis(50));
        }
        unsafe {
            let _ = windows::Win32::Graphics::Dwm::DwmFlush();
        }
        let (w, h) = (size.width as i32, size.height as i32);
        let (l, t, r, b) = match area {
            Some((x, y, n)) => {
                let (x, y, m) = (x - pos.x, y - pos.y, n / 8 + 8);
                ((x - m).clamp(0, w - 1), (y - m).clamp(0, h - 1), (x + n + m).clamp(1, w), (y + n + m).clamp(1, h))
            }
            None => (0, 0, w, h),
        };
        grab(pos.x, pos.y, l, t, r - l, b - t)
    })
    .await
    .map_err(|e| e.to_string());
    for w in back {
        show_quietly(&w);
    }
    shot?.map(Response::new)
}

/// A 64 x 64 RGB thumbnail of the board (or the whole monitor) as it looks now.
/// Live mode compares these to notice that something moved.
#[tauri::command]
async fn peek(app: AppHandle, area: Option<[f64; 3]>) -> Result<Response, String> {
    let bubble = app.get_webview_window("bubble").ok_or("no bubble")?;
    let m = bubble.current_monitor().map_err(|e| e.to_string())?.ok_or("no monitor")?;
    let (p, s) = (*m.position(), *m.size());
    let (x, y, w, h) = match area {
        Some([x, y, n]) => (p.x + x as i32, p.y + y as i32, n as i32, n as i32),
        None => (p.x, p.y, s.width as i32, s.height as i32),
    };
    tauri::async_runtime::spawn_blocking(move || thumb(x, y, w, h)).await.map_err(|e| e.to_string())?.map(Response::new)
}

#[tauri::command]
fn restore(app: AppHandle) {
    if ARROW.load(Ordering::Relaxed) {
        if let Some(w) = app.get_webview_window("overlay") {
            show_quietly(&w);
        }
    }
}

fn thumb(x: i32, y: i32, w: i32, h: i32) -> Result<Vec<u8>, String> {
    use windows::Win32::Graphics::Gdi::*;
    const N: i32 = 64;
    unsafe {
        let screen = GetDC(None);
        let dc = CreateCompatibleDC(Some(screen));
        let bmp = CreateCompatibleBitmap(screen, N, N);
        let old = SelectObject(dc, bmp.into());
        SetStretchBltMode(dc, HALFTONE);
        let _ = SetBrushOrgEx(dc, 0, 0, None);
        let ok = StretchBlt(dc, 0, 0, N, N, Some(screen), x, y, w, h, SRCCOPY).as_bool();
        let mut info = header(N, N);
        let mut px = vec![0u8; (N * N * 4) as usize];
        let rows = GetDIBits(dc, bmp, 0, N as u32, Some(px.as_mut_ptr().cast()), &mut info, DIB_RGB_COLORS);
        SelectObject(dc, old);
        let _ = DeleteObject(bmp.into());
        let _ = DeleteDC(dc);
        ReleaseDC(None, screen);
        if !ok || rows == 0 {
            return Err("the screen could not be read".into());
        }
        Ok(px.chunks_exact(4).flat_map(|p| [p[2], p[1], p[0]]).collect())
    }
}

fn header(w: i32, h: i32) -> windows::Win32::Graphics::Gdi::BITMAPINFO {
    use windows::Win32::Graphics::Gdi::*;
    let mut info = BITMAPINFO::default();
    info.bmiHeader = BITMAPINFOHEADER {
        biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
        biWidth: w,
        biHeight: -h, // rows from the top
        biPlanes: 1,
        biBitCount: 32,
        ..Default::default()
    };
    info
}

/// `w` by `h` pixels from (`left`, `top`) on the monitor that starts at (`x`, `y`).
fn grab(x: i32, y: i32, left: i32, top: i32, w: i32, h: i32) -> Result<Vec<u8>, String> {
    use windows::Win32::Graphics::Gdi::*;
    unsafe {
        let screen = GetDC(None);
        let dc = CreateCompatibleDC(Some(screen));
        let bmp = CreateCompatibleBitmap(screen, w, h);
        let old = SelectObject(dc, bmp.into());
        let copied = BitBlt(dc, 0, 0, w, h, Some(screen), x + left, y + top, SRCCOPY);
        let mut info = header(w, h);
        let n = (w * h * 4) as usize;
        let mut out = vec![0u8; 16 + n];
        for (i, v) in [w, h, left, top].into_iter().enumerate() {
            out[i * 4..i * 4 + 4].copy_from_slice(&(v as u32).to_le_bytes());
        }
        let rows = GetDIBits(dc, bmp, 0, h as u32, Some(out[16..].as_mut_ptr().cast()), &mut info, DIB_RGB_COLORS);
        SelectObject(dc, old);
        let _ = DeleteObject(bmp.into());
        let _ = DeleteDC(dc);
        ReleaseDC(None, screen);
        copied.map_err(|e| e.to_string())?;
        if rows == 0 {
            return Err("the screen could not be read".into());
        }
        for p in out[16..].chunks_exact_mut(4) {
            p.swap(0, 2);
            p[3] = 255;
        }
        Ok(out)
    }
}

/// Shows a window without taking the keyboard away from the page being read.
fn show_quietly(w: &WebviewWindow) {
    use windows::Win32::UI::WindowsAndMessaging::*;
    if let Ok(h) = w.hwnd() {
        unsafe {
            let _ = ShowWindow(h, SW_SHOWNOACTIVATE);
            let _ = SetWindowPos(h, Some(HWND_TOPMOST), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
        }
    }
}

/// The counterpart of `show_quietly`. The toolkit's own hide() does nothing for
/// windows it did not show itself.
fn conceal(w: &WebviewWindow) {
    use windows::Win32::UI::WindowsAndMessaging::*;
    if let Ok(h) = w.hwnd() {
        unsafe {
            let _ = ShowWindow(h, SW_HIDE);
        }
    }
}

/// Puts the arrow layer over the monitor and tells it what to draw.
#[tauri::command]
fn show_overlay(app: AppHandle, data: serde_json::Value) -> Result<(), String> {
    let bubble = app.get_webview_window("bubble").ok_or("no bubble")?;
    let overlay = app.get_webview_window("overlay").ok_or("no overlay")?;
    let m = bubble.current_monitor().map_err(|e| e.to_string())?.ok_or("no monitor")?;
    let _ = overlay.set_position(*m.position());
    let _ = overlay.set_size(*m.size());
    let _ = overlay.set_ignore_cursor_events(true);
    app.emit_to("overlay", "draw", data).map_err(|e| e.to_string())?;
    ARROW.store(true, Ordering::Relaxed);
    show_quietly(&overlay);
    show_quietly(&bubble);
    Ok(())
}

/// Puts the card beside the bubble, on whichever side has room.
fn place_card(app: &AppHandle, width: f64, height: f64) -> Result<WebviewWindow, String> {
    let bubble = app.get_webview_window("bubble").ok_or("no bubble")?;
    let card = app.get_webview_window("card").ok_or("no card")?;
    let m = bubble.current_monitor().map_err(|e| e.to_string())?.ok_or("no monitor")?;
    let k = m.scale_factor();
    let (mp, ms) = (*m.position(), *m.size());
    let bp = bubble.outer_position().map_err(|e| e.to_string())?;
    let b = (BUBBLE * k) as i32;
    let (cw, ch) = ((width.clamp(80.0, 420.0) * k).ceil() as i32, (height.clamp(40.0, 420.0) * k).ceil() as i32);
    let gap = (4.0 * k) as i32;
    let left_side = bp.x + b / 2 > mp.x + ms.width as i32 / 2;
    let x = if left_side { bp.x - cw - gap } else { bp.x + b + gap };
    let y = (bp.y + b / 2 - ch / 2).clamp(mp.y + gap, (mp.y + ms.height as i32 - ch - gap).max(mp.y + gap));
    let _ = card.set_size(PhysicalSize::new(cw as u32, ch as u32));
    let _ = card.set_position(PhysicalPosition::new(x, y));
    Ok(card)
}

#[tauri::command]
fn show_card(app: AppHandle, data: serde_json::Value, width: Option<f64>, height: Option<f64>) -> Result<(), String> {
    let card = place_card(&app, width.unwrap_or(CARD.0), height.unwrap_or(CARD.1))?;
    app.emit_to("card", "card", data).map_err(|e| e.to_string())?;
    show_quietly(&card);
    Ok(())
}

/// The card asks for more room when its text turns out longer than expected.
#[tauri::command]
fn fit_card(app: AppHandle, width: Option<f64>, height: f64) -> Result<(), String> {
    place_card(&app, width.unwrap_or(CARD.0), height).map(|_| ())
}

#[tauri::command]
fn hide_window(app: AppHandle, name: String) {
    if name == "overlay" {
        ARROW.store(false, Ordering::Relaxed);
        let _ = app.emit_to("overlay", "clear", ());
    }
    if name != "bubble" {
        if let Some(w) = app.get_webview_window(&name) {
            conceal(&w);
        }
    }
}

/// The only page the widget ever opens is this project's own site.
#[tauri::command]
fn open_site(app: AppHandle, fen: Option<String>) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let mut url = String::from("https://clleb.github.io/bestmove/");
    if let Some(f) = fen {
        if f.len() < 100 && f.chars().all(|c| c.is_ascii_alphanumeric() || " /-".contains(c)) {
            url += &format!("#fen={}", f.replace(' ', "_"));
        }
    }
    app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())
}

fn small_window(app: &AppHandle, name: &str, w: f64, h: f64) -> tauri::Result<WebviewWindow> {
    WebviewWindowBuilder::new(app, name, WebviewUrl::App(format!("{name}.html").into()))
        .title("Bestmove")
        .inner_size(w, h)
        .min_inner_size(40.0, 40.0) // Windows would not go below 132 otherwise
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .focused(false)
        .focusable(false)
        .visible(false)
        .build()
}

fn place_file(app: &AppHandle) -> Option<std::path::PathBuf> {
    app.path().app_local_data_dir().ok().map(|d| d.join("place.json"))
}

fn main() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(w) = app.get_webview_window("bubble") {
                show_quietly(&w);
            }
        }))
        .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, None))
        .plugin(tauri_plugin_opener::init())
        .manage(Engines::default())
        .invoke_handler(tauri::generate_handler![
            engine_start, engine_send, engine_stop, capture, peek, restore, show_overlay, show_card, fit_card, hide_window, open_site
        ])
        .setup(|app| {
            let h = app.handle().clone();
            small_window(&h, "overlay", 400.0, 300.0)?.set_ignore_cursor_events(true)?;
            small_window(&h, "card", CARD.0, CARD.1)?;
            let bubble = small_window(&h, "bubble", BUBBLE, BUBBLE)?;
            bubble.set_size(LogicalSize::new(BUBBLE, BUBBLE))?;
            if let Some(m) = bubble.primary_monitor()? {
                let (k, p, s) = (m.scale_factor(), *m.position(), *m.size());
                let b = (BUBBLE * k) as i32;
                let mut at = PhysicalPosition::new(p.x + s.width as i32 - b - (18.0 * k) as i32, p.y + s.height as i32 / 2 - b / 2);
                // Come back where it was left, if that spot is still on a screen.
                if let Some([x, y]) = place_file(&h).and_then(|f| std::fs::read(f).ok()).and_then(|t| serde_json::from_slice::<[i32; 2]>(&t).ok()) {
                    let on = bubble.available_monitors()?.iter().any(|m| {
                        let (p, s) = (m.position(), m.size());
                        x >= p.x && y >= p.y && x + b <= p.x + s.width as i32 && y + b <= p.y + s.height as i32
                    });
                    if on {
                        at = PhysicalPosition::new(x, y);
                    }
                }
                bubble.set_position(at)?;
            }
            show_quietly(&bubble);

            let show = MenuItem::with_id(app, "show", "Show or hide the widget", true, None::<&str>)?;
            let auto = CheckMenuItem::with_id(app, "auto", "Start with Windows", true, app.autolaunch().is_enabled().unwrap_or(false), None::<&str>)?;
            let site = MenuItem::with_id(app, "site", "Open the website", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show, &auto, &site, &quit])?;
            let tick = auto.clone();
            TrayIconBuilder::new()
                .icon(app.default_window_icon().unwrap().clone())
                .tooltip("Bestmove")
                .menu(&menu)
                .on_menu_event(move |app, e| match e.id().as_ref() {
                    "show" => {
                        if let Some(w) = app.get_webview_window("bubble") {
                            if w.is_visible().unwrap_or(false) {
                                let _ = app.emit_to("bubble", "card-action", serde_json::json!({ "do": "stop" }));
                                for n in ["bubble", "card", "overlay"] {
                                    if let Some(w) = app.get_webview_window(n) {
                                        conceal(&w);
                                    }
                                }
                            } else {
                                show_quietly(&w);
                            }
                        }
                    }
                    "auto" => {
                        let l = app.autolaunch();
                        let on = l.is_enabled().unwrap_or(false);
                        let _ = if on { l.disable() } else { l.enable() };
                        let _ = tick.set_checked(l.is_enabled().unwrap_or(false));
                    }
                    "site" => {
                        let _ = open_site(app.clone(), None);
                    }
                    "quit" => app.exit(0),
                    _ => {}
                })
                .build(app)?;
            Ok(())
        })
        .on_window_event(|w, e| {
            if let (tauri::WindowEvent::Moved(p), "bubble") = (e, w.label()) {
                if let Some(f) = place_file(w.app_handle()) {
                    let _ = f.parent().map(std::fs::create_dir_all);
                    let _ = std::fs::write(f, format!("[{},{}]", p.x, p.y));
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("Bestmove could not start");
    app.run(|app, e| {
        if let RunEvent::Exit = e {
            stop_all(app);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Photographs the screen this runs on. Nothing is shown, saved or printed but numbers.
    #[test]
    fn photograph_and_thumbnail_agree() {
        let (w, h) = (960, 720);
        let t = std::time::Instant::now();
        let full = grab(0, 0, 0, 0, w, h).unwrap();
        let a = t.elapsed();
        let small = thumb(0, 0, w, h).unwrap();
        println!("photograph {a:?}, thumbnail {:?}", t.elapsed() - a);
        assert_eq!(full.len(), 16 + (w * h * 4) as usize);
        assert_eq!(small.len(), 64 * 64 * 3);
        assert_eq!((full[0] as i32 + full[1] as i32 * 256, full[4] as i32 + full[5] as i32 * 256), (w, h));
        assert!(full[16..].chunks_exact(4).any(|p| p[0] != full[16] || p[1] != full[17] || p[2] != full[18]), "a blank picture");
        // A part of the screen shows the same as that part of the whole.
        let (l, t, n) = (120, 80, 200);
        let part = grab(0, 0, l, t, n, n).unwrap();
        assert_eq!((part[8], part[12]), (l as u8, t as u8));
        let differs = (0..(n * n) as usize).filter(|k| {
            let at = 16 + ((t as usize + k / n as usize) * w as usize + l as usize + k % n as usize) * 4;
            part[16 + k * 4..19 + k * 4] != full[at..at + 3]
        });
        assert!(differs.count() < (n * n / 20) as usize, "the part is not where it should be");
        let (cw, ch) = (w as usize / 64, h as usize / 64);
        let mut off = 0.0;
        for j in 0..64 {
            for i in 0..64 {
                for c in 0..3 {
                    let mut sum = 0u32;
                    for y in 0..ch {
                        for x in 0..cw {
                            sum += full[16 + ((j * h as usize / 64 + y) * w as usize + i * cw + x) * 4 + c] as u32;
                        }
                    }
                    off += (sum as f64 / (cw * ch) as f64 - small[(j * 64 + i) * 3 + c] as f64).abs();
                }
            }
        }
        let off = off / (64.0 * 64.0 * 3.0);
        println!("mean difference {off:.2} of 255");
        assert!(off < 6.0, "the two do not show the same thing: {off}");
    }
}
