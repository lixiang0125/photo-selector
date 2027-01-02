mod i18n;
mod lan;
mod library;
use library::manage_library;
#[cfg(target_os = "macos")]
mod scroll;
#[tauri::command]
fn set_language(language: String) {
    i18n::select(&language)
}
mod actions;
mod catalog;
mod metadata;
mod preview;
mod share;
#[tauri::command]
async fn photo_metadata(app: AppHandle, id: String) -> Result<metadata::Metadata> {
    let file = app.state::<Library>().lookup(&id)?.jpg;
    tauri::async_runtime::spawn_blocking(move || metadata::read(&file))
        .await
        .map_err(|e| e.to_string())?
}

use catalog::{Catalog, Result};
use rusqlite::Connection;
use std::{
    path::PathBuf,
    sync::{Arc, Mutex, RwLock},
};
use tauri::{AppHandle, Manager};

#[derive(Default)]
struct Library {
    catalog: RwLock<Arc<Catalog>>,
    browsing: RwLock<Catalog>,
    operation: Mutex<()>,
}

impl Library {
    // Preview and EXIF can read either view. File actions use catalog alone.
    fn lookup(&self, id: &str) -> Result<catalog::Photo> {
        if let Ok(photo) = self.catalog.read().unwrap().get(id) {
            return Ok(photo.clone());
        }
        self.browsing.read().unwrap().get(id).cloned()
    }
}

fn cache_dir(app: &AppHandle) -> PathBuf {
    app.path().app_cache_dir().unwrap().join("previews-v1")
}

fn database(app: &AppHandle) -> Result<Connection> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let db = Connection::open(dir.join("selector.sqlite")).map_err(|e| e.to_string())?;
    db.execute_batch("CREATE TABLE IF NOT EXISTS sessions(root TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS actions(time TEXT DEFAULT CURRENT_TIMESTAMP,jpg TEXT,raw TEXT,review INTEGER,status TEXT);").map_err(|e|e.to_string())?;
    Ok(db)
}

#[tauri::command]
async fn session(app: AppHandle, root: String, data: Option<String>) -> Result<Option<String>> {
    tauri::async_runtime::spawn_blocking(move || {
        let db = database(&app)?;
        if let Some(value) = data {
            db.execute(
                "INSERT OR REPLACE INTO sessions VALUES (?1,?2)",
                [root, value],
            )
            .map_err(|e| e.to_string())?;
            Ok(None)
        } else {
            use rusqlite::OptionalExtension;
            db.query_row("SELECT data FROM sessions WHERE root=?1", [root], |row| {
                row.get(0)
            })
            .optional()
            .map_err(|e| e.to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn open_folder(app: AppHandle, root: PathBuf, recursive: bool) -> Result<serde_json::Value> {
    tauri::async_runtime::spawn_blocking(move || {
        if !root.is_absolute() {
            return Err(crate::i18n::t("absolute").into());
        }
        let state = app.state::<Library>();
        let _guard = state.operation.lock().unwrap();
        let album = catalog::scan(root, recursive)?;
        let data = serde_json::to_value(&album).map_err(|e| e.to_string())?;
        *state.catalog.write().unwrap() = Arc::new(album);
        Ok(data)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn process(app: AppHandle, ids: Vec<String>, review: bool) -> Result<actions::Report> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Library>();
        let _guard = state.operation.lock().unwrap();
        let album = state.catalog.read().unwrap().clone();
        let report = actions::execute(&album, ids, review, &database(&app)?)?;
        for id in &report.done {
            for size in [640, 960, 1248] {
                let _ = std::fs::remove_file(cache_dir(&app).join(format!("{id}-{size}.jpg")));
            }
        }
        Ok(report)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn clear_cache(app: AppHandle) -> Result<()> {
    tauri::async_runtime::spawn_blocking(move || preview::trim(&cache_dir(&app), 0))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn startup_folder() -> Option<PathBuf> {
    let path = PathBuf::from(std::env::args_os().nth(1)?);
    (path.is_absolute() && path.is_dir()).then_some(path)
}

pub fn builder() -> tauri::Builder<tauri::Wry> {
    tauri::Builder::default()
        .manage(Library::default())
        .manage(Mutex::new(library::Service::default()))
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            #[cfg(target_os = "macos")]
            scroll::install(app.handle().clone());
            let dir = cache_dir(app.handle());
            std::fs::create_dir_all(&dir)?;
            tauri::async_runtime::spawn_blocking(move || {
                preview::trim(&dir, 2 * 1024 * 1024 * 1024)
            });
            Ok(())
        })
        .register_asynchronous_uri_scheme_protocol("photo", |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            static DECODERS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(4);
            tauri::async_runtime::spawn(async move {
                let permit = DECODERS.acquire().await.unwrap();
                tauri::async_runtime::spawn_blocking(move || {
                    let _permit = permit;
                    let result = (|| {
                        let (id, edge) = request
                            .uri()
                            .path()
                            .trim_start_matches('/')
                            .split_once('/')
                            .ok_or(crate::i18n::t("invalidPreview"))?;
                        let edge = match edge {
                            "0" => 0,
                            "640" => 640,
                            "960" => 960,
                            "1248" => 1248,
                            _ => return Err(crate::i18n::t("invalidSize").into()),
                        };
                        let photo = app.state::<Library>().lookup(id)?;
                        preview::load(
                            &photo,
                            &cache_dir(&app),
                            edge,
                            request.uri().query() != Some("nocache"),
                        )
                    })();
                    let response = tauri::http::Response::builder()
                        .header("Cache-Control", "no-store")
                        .header("Access-Control-Allow-Origin", "*");
                    responder.respond(
                        match result {
                            Ok(bytes) => response.header("Content-Type", "image/jpeg").body(bytes),
                            Err(_) => response.status(404).body(Vec::new()),
                        }
                        .unwrap(),
                    );
                });
            });
        })
        .invoke_handler(tauri::generate_handler![
            manage_library,
            library::browse_album,
            photo_metadata,
            share::share_photos,
            set_language,
            startup_folder,
            open_folder,
            process,
            session,
            clear_cache
        ])
}
pub fn run() {
    if std::env::args_os()
        .nth(1)
        .is_some_and(|arg| arg == "--lan-worker")
    {
        lan::worker();
        return;
    }
    builder()
        .run(tauri::generate_context!())
        .unwrap_or_else(|e| panic!("{} · {e}", i18n::t("startup")));
}
