#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Serialize;
use std::ffi::c_void;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{Manager, WindowEvent};
use windows::Media::Control::{
    GlobalSystemMediaTransportControlsSession as Session,
    GlobalSystemMediaTransportControlsSessionManager as Manager_,
    GlobalSystemMediaTransportControlsSessionPlaybackStatus as PS,
};
use windows::Storage::Streams::DataReader;
use windows::Win32::Foundation::HWND;
use windows::Win32::Graphics::Dwm::{
    DwmSetWindowAttribute, DWMWA_BORDER_COLOR, DWMWA_WINDOW_CORNER_PREFERENCE,
};
use windows::Win32::UI::WindowsAndMessaging::{
    SetWindowPos, HWND_BOTTOM, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
};

static ON_TOP: AtomicBool = AtomicBool::new(false);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Media {
    title: String,
    artist: String,
    album: String,
    position_ms: i64,
    duration_ms: i64,
    playing: bool,
    app: String,
}

fn session() -> windows::core::Result<Option<Session>> {
    let mgr = Manager_::RequestAsync()?.get()?;
    Ok(mgr.GetCurrentSession().ok())
}

fn read() -> windows::core::Result<Option<Media>> {
    let Some(s) = session()? else { return Ok(None) };
    let p = s.TryGetMediaPropertiesAsync()?.get()?;
    let t = s.GetTimelineProperties()?;
    let playing = s.GetPlaybackInfo()?.PlaybackStatus()? == PS::Playing;
    let dur = (t.EndTime()?.Duration - t.StartTime()?.Duration) / 10_000;
    let mut pos = t.Position()?.Duration / 10_000;
    if playing {
        // Приложения обновляют позицию редко: добавляем время с момента последнего обновления.
        let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis() as i64;
        let last = (t.LastUpdatedTime()?.UniversalTime - 116_444_736_000_000_000) / 10_000;
        pos += (now - last).max(0);
    }
    if dur > 0 { pos = pos.min(dur); }
    let title = p.Title()?.to_string();
    if title.is_empty() { return Ok(None); }
    Ok(Some(Media {
        title,
        artist: p.Artist()?.to_string(),
        album: p.AlbumTitle()?.to_string(),
        position_ms: pos.max(0),
        duration_ms: dur.max(0),
        playing,
        app: s.SourceAppUserModelId()?.to_string(),
    }))
}

fn thumb() -> windows::core::Result<Option<String>> {
    let Some(s) = session()? else { return Ok(None) };
    let p = s.TryGetMediaPropertiesAsync()?.get()?;
    let Ok(r) = p.Thumbnail() else { return Ok(None) };
    let st = r.OpenReadAsync()?.get()?;
    let n = st.Size()? as u32;
    if n == 0 { return Ok(None); }
    let rd = DataReader::CreateDataReader(&st.GetInputStreamAt(0)?)?;
    rd.LoadAsync(n)?.get()?;
    let mut b = vec![0u8; n as usize];
    rd.ReadBytes(&mut b)?;
    let mime = st.ContentType()?.to_string();
    Ok(Some(format!("data:{};base64,{}", mime, STANDARD.encode(b))))
}

#[tauri::command]
async fn get_media() -> Result<Option<Media>, String> {
    tauri::async_runtime::spawn_blocking(|| read().map_err(|e| e.to_string()))
        .await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn get_thumb() -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(|| thumb().map_err(|e| e.to_string()))
        .await.map_err(|e| e.to_string())?
}

fn to_bottom(raw: isize) {
    unsafe {
        let _ = SetWindowPos(HWND(raw as _), HWND_BOTTOM, 0, 0, 0, 0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
    }
}

#[tauri::command]
fn set_on_top(w: tauri::WebviewWindow, on: bool) {
    ON_TOP.store(on, Ordering::Relaxed);
    let _ = w.set_always_on_top(on);
    if !on { if let Ok(h) = w.hwnd() { to_bottom(h.0 as isize); } }
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent, None))
        .invoke_handler(tauri::generate_handler![get_media, get_thumb, set_on_top])
        .setup(|app| {
            let w = app.get_webview_window("main").unwrap();
            // Матовое стекло (Acrylic, Windows 11). Тон слабый — основную прозрачность задаёт CSS.
            let _ = window_vibrancy::apply_acrylic(&w, Some((20, 20, 24, 60)));
            if let Ok(h) = w.hwnd() {
                let raw = h.0 as isize;
                unsafe {
                    let hw = HWND(raw as _);
                    let round: u32 = 2;            // DWMWCP_ROUND
                    let none: u32 = 0xFFFF_FFFE;   // DWMWA_COLOR_NONE: без системной рамки
                    let _ = DwmSetWindowAttribute(hw, DWMWA_WINDOW_CORNER_PREFERENCE,
                        &round as *const _ as *const c_void, 4);
                    let _ = DwmSetWindowAttribute(hw, DWMWA_BORDER_COLOR,
                        &none as *const _ as *const c_void, 4);
                }
                to_bottom(raw);
            }
            Ok(())
        })
        .on_window_event(|w, e| {
            // При клике окно активируется — сразу отправляем его обратно вниз.
            if let WindowEvent::Focused(true) = e {
                if !ON_TOP.load(Ordering::Relaxed) {
                    if let Ok(h) = w.hwnd() { to_bottom(h.0 as isize); }
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running app");
}
