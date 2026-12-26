//! Shows the web demo in a window. It defines no commands and grants no permissions, so the
//! page can do nothing that it could not do in a browser. See ADR-011.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
    thread,
    time::{Duration, Instant},
};

use tauri::{
    AppHandle, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent,
    webview::NewWindowResponse,
};

const NOTICES: &str = "third-party-notices.txt";

/// The address at which Tauri serves the files inside the program. No server is involved.
fn is_own_page(url: &Url) -> bool {
    match url.scheme() {
        "http" => url.host_str() == Some("tauri.localhost") && url.port().is_none(),
        "tauri" => url.host_str() == Some("localhost"),
        _ => false,
    }
}

/// The app window has no back button, so the license texts get a window of their own.
fn show_notices(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("notices") {
        let _ = window.set_focus();
        return;
    }
    let window = WebviewWindowBuilder::new(app, "notices", WebviewUrl::App(NOTICES.into()))
        .title("AI Hub")
        .inner_size(760.0, 640.0)
        .prevent_overflow()
        .zoom_hotkeys_enabled(true)
        .on_navigation(is_own_page)
        .build();
    if let Err(error) = window {
        eprintln!("The license window could not be opened: {error}");
    }
}

/// Set while the main window waits to close.
#[derive(Default)]
struct IsClosing(AtomicBool);

#[derive(Clone, Copy, PartialEq)]
enum Page {
    Saved,
    Unsaved,
    /// Unsaved, and the person has seen the warning.
    Warned,
}

/// Reads the mark that the page sets while something is not stored yet. See unsaved.ts. The
/// page gets no command for this. `None` means that it does not answer.
fn ask_page(window: &WebviewWindow) -> Option<Page> {
    let (sender, receiver) = mpsc::channel();
    window
        .eval_with_callback(
            "document.documentElement.getAttribute('data-unsaved')",
            move |answer| {
                let _ = sender.send(match answer.as_str() {
                    "null" => Page::Saved,
                    "\"warned\"" => Page::Warned,
                    _ => Page::Unsaved,
                });
            },
        )
        .ok()?;
    receiver.recv_timeout(Duration::from_millis(500)).ok()
}

/// Closes the window once the page has stored everything. If that takes too long, the window
/// stays open with a warning, unless the person was warned before or the page hangs.
fn close_when_saved(window: &WebviewWindow) {
    let start = Instant::now();
    let mut page = None;
    while page != Some(Page::Saved) && start.elapsed() < Duration::from_secs(3) {
        // The last key can still be on its way to the page.
        thread::sleep(Duration::from_millis(100));
        page = ask_page(window);
    }
    if page == Some(Page::Unsaved) {
        let _ = window.eval("dispatchEvent(new Event('ai-hub:close-refused'))");
        window.state::<IsClosing>().0.store(false, Ordering::SeqCst);
    } else {
        // This thread reaches the window through a hidden window of the program. A tool such as
        // taskkill can close that one instead of the visible one, also at the moment in which the
        // visible one closes. The request is then lost, or the program waits forever without any
        // window. So this repeats the request until the program has ended. Once the hidden window
        // is gone, the request fails, and nothing but ending the program is left. If the page
        // could not be asked, it had the 3 seconds to store the text.
        while window.destroy().is_ok() {
            thread::sleep(Duration::from_millis(100));
        }
        window.app_handle().exit(0);
    }
}

fn main() {
    tauri::Builder::default()
        .manage(IsClosing::default())
        .setup(|app| {
            let handle = app.handle().clone();
            WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
                .title("AI Hub")
                .inner_size(1280.0, 800.0)
                .min_inner_size(400.0, 480.0)
                .prevent_overflow()
                .zoom_hotkeys_enabled(true)
                // The page translates its own title.
                .on_document_title_changed(|window, title| {
                    let _ = window.set_title(&title);
                })
                .on_navigation(is_own_page)
                // Nothing opens outside the app.
                .on_new_window(move |url, _| {
                    if is_own_page(&url) && url.path().trim_start_matches('/') == NOTICES {
                        show_notices(&handle);
                    }
                    NewWindowResponse::Deny
                })
                .build()?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() != "main" {
                return;
            }
            let app = window.app_handle();
            match event {
                WindowEvent::CloseRequested { api, .. } => {
                    let Some(main) = app.get_webview_window("main") else {
                        return;
                    };
                    api.prevent_close();
                    if !window.state::<IsClosing>().0.swap(true, Ordering::SeqCst) {
                        thread::spawn(move || close_when_saved(&main));
                    }
                }
                // The license window alone would keep the app running.
                WindowEvent::Destroyed => {
                    if let Some(notices) = app.get_webview_window("notices") {
                        let _ = notices.close();
                    }
                }
                _ => {}
            }
        })
        .run(tauri::generate_context!())
        .expect("AI Hub could not start");
}

#[cfg(test)]
mod tests {
    use super::is_own_page;

    #[test]
    fn only_the_files_of_the_app_are_its_own_pages() {
        let is_own = |url: &str| is_own_page(&url.parse().unwrap());
        assert!(is_own("http://tauri.localhost/"));
        assert!(is_own("http://tauri.localhost/third-party-notices.txt"));
        assert!(is_own("tauri://localhost/#research"));
        for url in [
            "https://example.com/",
            "http://tauri.localhost.example.com/",
            "http://tauri.localhost@example.com/",
            "http://tauri.localhost:8080/",
            "http://localhost/",
            "file:///C:/Windows/",
            "about:blank",
        ] {
            assert!(!is_own(url), "{url}");
        }
    }
}
