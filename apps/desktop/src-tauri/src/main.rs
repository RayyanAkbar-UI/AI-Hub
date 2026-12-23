//! Shows the web demo in a window. It defines no commands and grants no permissions, so the
//! page can do nothing that it could not do in a browser. See ADR-011.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::{
    AppHandle, Manager, Url, WebviewUrl, WebviewWindowBuilder, WindowEvent,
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

fn main() {
    tauri::Builder::default()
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
        // The license window alone would keep the app running without its main window.
        .on_window_event(|window, event| {
            if window.label() == "main"
                && matches!(event, WindowEvent::Destroyed)
                && let Some(notices) = window.app_handle().get_webview_window("notices")
            {
                let _ = notices.close();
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
