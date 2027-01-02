use crate::{catalog::Result, database, i18n::t};
use rusqlite::OptionalExtension;
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    fs,
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::Mutex,
};
use tauri::{AppHandle, Manager};

#[derive(Default, Clone, Serialize, Deserialize, PartialEq)]
pub struct Config {
    pub root: Option<PathBuf>,
    pub shared: BTreeMap<String, String>,
}

#[derive(Serialize, Deserialize, PartialEq)]
pub struct Launch {
    pub config: Config,
    pub code: String,
    pub language: String,
}
#[derive(Default)]
pub struct Service {
    child: Option<Child>,
    launch: Option<Launch>,
    addresses: Vec<String>,
}

impl Service {
    fn stop(&mut self) {
        if let Some(mut child) = self.child.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
        self.addresses.clear();
    }

    fn sync(&mut self, config: &Config, language: String, restart: bool) -> std::io::Result<()> {
        let code = self
            .launch
            .as_ref()
            .filter(|l| l.config.root == config.root && !l.config.shared.is_empty())
            .map(|l| l.code.clone())
            .unwrap_or_else(|| uuid::Uuid::new_v4().simple().to_string()[..12].to_owned());
        let launch = Launch {
            config: config.clone(),
            code,
            language,
        };
        if !restart
            && self.launch.as_ref() == Some(&launch)
            && let Some(child) = &mut self.child
            && child.try_wait()?.is_none()
        {
            return Ok(());
        }
        self.stop();
        let mut cmd = Command::new(std::env::current_exe()?);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }
        cmd.arg("--lan-worker");
        if std::env::args_os()
            .nth(2)
            .is_some_and(|s| s == "--loopback")
        {
            cmd.arg("--loopback");
        }
        let mut child = cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).spawn()?;
        writeln!(
            child.stdin.as_mut().unwrap(),
            "{}",
            serde_json::to_string(&launch)?
        )?;
        let mut line = String::new();
        BufReader::new(child.stdout.take().unwrap()).read_line(&mut line)?;
        self.addresses = serde_json::from_str(&line)?;
        self.launch = Some(launch);
        self.child = Some(child);
        Ok(())
    }
}

impl Drop for Service {
    fn drop(&mut self) {
        self.stop();
    }
}

pub fn valid(name: &str) -> bool {
    !name.is_empty()
        && !name.starts_with('.')
        && !name.ends_with(['.', ' '])
        && name != crate::i18n::review_folder()
        && !name.contains(['/', '\\', ':', '*', '?', '"', '<', '>', '|'])
        && !name.chars().any(char::is_control)
}

pub fn plain(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & (0x400 | 0x2) != 0 {
            return false;
        }
    }
    !meta.is_symlink()
}

// A newly created directory with a previously shared name must stay private.
pub fn identity(path: &Path) -> Option<String> {
    let meta = path.symlink_metadata().ok()?;
    if !meta.is_dir() || !plain(&meta) {
        return None;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        Some(format!(
            "{}-{}-{}",
            meta.dev(),
            meta.ino(),
            meta.created()
                .ok()
                .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
                .map_or(0, |d| d.as_nanos())
        ))
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        Some(meta.creation_time().to_string())
    }
}

impl Config {
    pub fn album(&self, name: &str) -> Option<PathBuf> {
        let root = self.root.as_ref()?;
        if !valid(name) || identity(root).is_none() {
            return None;
        }
        let path = root.join(name);
        (self.shared.get(name)? == &identity(&path)?).then_some(path)
    }
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase")]
pub enum Request {
    Status,
    Refresh,
    Select { path: PathBuf, name: Option<String> },
    Create { name: String },
    Share { name: String, enabled: bool },
    Reveal { name: String },
    Stop,
}
#[derive(Serialize)]
pub struct Album {
    name: String,
    path: PathBuf,
    shared: bool,
}
#[derive(Serialize)]
pub struct Status {
    root: Option<PathBuf>,
    albums: Vec<Album>,
    addresses: Vec<String>,
    code: Option<String>,
    error: Option<String>,
    sharing: bool,
}

fn create(parent: &Path, name: &str) -> Result<PathBuf> {
    if !valid(name) {
        return Err(t("invalidFolder").into());
    }
    let path = parent.join(name);
    fs::create_dir(&path).map_err(|e| e.to_string())?;
    Ok(path)
}

fn update(app: AppHandle, request: Request) -> Result<Status> {
    let state = app.state::<Mutex<Service>>();
    let mut service = state.lock().unwrap();
    let db = database(&app)?;
    let fail = |e: rusqlite::Error| e.to_string();
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS library(id INTEGER PRIMARY KEY, data TEXT NOT NULL)",
    )
    .map_err(fail)?;
    let json: Option<String> = db
        .query_row("SELECT data FROM library WHERE id=1", [], |r| r.get(0))
        .optional()
        .map_err(fail)?;
    let mut config: Config = match json {
        Some(s) => serde_json::from_str(&s).map_err(|e| e.to_string())?,
        None => Config::default(),
    };
    let refresh = matches!(request, Request::Refresh);
    let changed = !matches!(
        request,
        Request::Status | Request::Refresh | Request::Reveal { .. }
    );
    match request {
        Request::Select { path, name } => {
            if !path.is_absolute() || identity(&path).is_none() {
                return Err(t("offline").into());
            }
            let root = if let Some(name) = name {
                create(&path, &name)?
            } else {
                path
            };
            if config.root.as_ref() != Some(&root) {
                config = Config {
                    root: Some(root),
                    ..Default::default()
                };
            }
        }
        Request::Create { name } => {
            let path = config.root.as_ref().ok_or(t("offline"))?;
            if identity(path).is_none() {
                return Err(t("offline").into());
            }
            create(path, &name)?;
        }
        Request::Share { name, enabled } => {
            if enabled {
                if !valid(&name) {
                    return Err(t("invalidFolder").into());
                }
                let root = config.root.as_ref().ok_or(t("offline"))?;
                let id = identity(&root.join(&name)).ok_or(t("offline"))?;
                config.shared.insert(name, id);
            } else {
                config.shared.remove(&name);
            }
        }
        Request::Reveal { name } => {
            if !valid(&name) {
                return Err(t("invalidFolder").into());
            }
            let path = config.root.as_ref().ok_or(t("offline"))?.join(name);
            if identity(&path).is_none() {
                return Err(t("offline").into());
            }
            let tool = if cfg!(windows) {
                "explorer.exe"
            } else {
                "/usr/bin/open"
            };
            Command::new(tool)
                .arg(path)
                .spawn()
                .map_err(|e| e.to_string())?;
        }
        Request::Stop => config.shared.clear(),
        _ => {}
    }
    if changed {
        db.execute(
            "INSERT OR REPLACE INTO library VALUES(1,?1)",
            [serde_json::to_string(&config).map_err(|e| e.to_string())?],
        )
        .map_err(fail)?;
    }
    let mut error = None;
    let sharing = !config.shared.is_empty();
    if service
        .sync(&config, crate::i18n::language().into(), refresh)
        .is_err()
        || (sharing && service.addresses.is_empty())
    {
        error = Some(t("serverOffline").to_owned());
    }
    let mut albums = Vec::new();
    if let Some(root) = &config.root {
        if let Some(entries) = identity(root).and_then(|_| fs::read_dir(root).ok()) {
            for entry in entries.flatten() {
                if let Ok(name) = entry.file_name().into_string()
                    && valid(&name)
                    && identity(&entry.path()).is_some()
                {
                    albums.push(Album {
                        shared: config.album(&name).is_some(),
                        name,
                        path: entry.path(),
                    });
                }
            }
            albums.sort_by(|a, b| natord::compare_ignore_case(&a.name, &b.name));
        } else {
            error = Some(t("offline").into())
        }
    }
    let code = service
        .launch
        .as_ref()
        .filter(|_| !service.addresses.is_empty())
        .map(|l| l.code.clone());
    Ok(Status {
        root: config.root,
        albums,
        sharing,
        addresses: service.addresses.clone(),
        code,
        error,
    })
}

#[tauri::command]
pub async fn manage_library(app: AppHandle, request: Request) -> Result<Status> {
    tauri::async_runtime::spawn_blocking(move || update(app, request))
        .await
        .map_err(|e| e.to_string())?
}
