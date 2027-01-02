//! Integration driver. Only runs against the CI-created disposable roll.
use tauri::{Listener, webview::PageLoadEvent};
fn main() {
    assert_eq!(std::env::var("GITHUB_ACTIONS").as_deref(), Ok("true"));
    if std::env::args_os()
        .nth(1)
        .is_some_and(|s| s == "--lan-worker")
    {
        photo_selector_lib::run();
        return;
    }
    let root = std::path::PathBuf::from(std::env::args_os().nth(1).unwrap());
    assert!(root.starts_with(std::env::temp_dir()));
    assert_eq!(
        std::fs::read(root.join("DSC00002.ARW")).unwrap(),
        b"pair fixture"
    );
    std::thread::spawn(|| {
        std::thread::sleep(std::time::Duration::from_secs(75));
        eprintln!("Desktop test timed out");
        std::process::exit(1)
    });
    photo_selector_lib::builder()
        .on_page_load(|window, payload| {
            if payload.event() != PageLoadEvent::Finished {
                return;
            }
            println!("Loaded native WebView");
            let app = window.clone();
            window.listen("smoke", move |e| {
                println!("WebView report: {}", e.payload());
                if e.payload() == "\"passed\"" {
                    app.app_handle().exit(0)
                } else {
                    app.app_handle().exit(1)
                }
            });
            window
                .eval(include_str!("../../tests/native-driver.js"))
                .unwrap();
        })
        .run(tauri::generate_context!())
        .unwrap();
}
use tauri::Manager;
