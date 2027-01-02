use crate::{catalog::Result, database, i18n::t};
use rusqlite::OptionalExtension;
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashSet},
    fs,
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::Mutex,
};
use tauri::{AppHandle, Manager};

#[derive(Default, Clone, Serialize, Deserialize, PartialEq)]
pub struct Config {
    pub roots: BTreeMap<String, PathBuf>,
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
            .filter(|l| !l.config.shared.is_empty())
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

pub fn folder_name(path: &Path) -> String {
    path.file_name()
        .unwrap_or(path.as_os_str())
        .to_string_lossy()
        .into_owned()
}

impl Config {
    fn add(&mut self, paths: Vec<PathBuf>) -> Result<()> {
        let mut known: HashSet<_> = self
            .roots
            .values()
            .map(|p| p.canonicalize().unwrap_or_else(|_| p.clone()))
            .collect();
        for path in paths {
            if !path.is_absolute() || identity(&path).is_none() {
                return Err(t("offline").into());
            }
            if known.insert(path.canonicalize().map_err(|e| e.to_string())?) {
                self.roots.insert(uuid::Uuid::new_v4().to_string(), path);
            }
        }
        Ok(())
    }

    fn remove(&mut self, key: &str) {
        if self.roots.remove(key).is_some() {
            let prefix = format!("{key}/");
            self.shared
                .retain(|k, _| k != key && !k.starts_with(&prefix));
        }
    }

    // Keys use "/" on both platforms. Check every component, including ancestors,
    // so a link or Windows junction cannot redirect a previously shared branch.
    fn resolve(&self, key: &str) -> Option<(PathBuf, String)> {
        let mut parts = key.split('/');
        let mut path = self.roots.get(parts.next()?)?.clone();
        let mut id = identity(&path)?;
        for part in parts {
            if !valid(part) {
                return None;
            }
            path.push(part);
            id = identity(&path)?;
        }
        Some((path, id))
    }

    pub fn album(&self, key: &str) -> Option<PathBuf> {
        let expected = self.shared.get(key)?;
        let (path, id) = self.resolve(key)?;
        (!key.is_empty() && expected == &id).then_some(path)
    }
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase")]
pub enum Request {
    Status,
    Refresh,
    Add { paths: Vec<PathBuf> },
    New { path: PathBuf, name: String },
    Remove { name: String },
    Create { name: String, parent: String },
    Share { name: String, enabled: bool },
    Reveal { name: String },
    Stop,
}
#[derive(Serialize)]
pub struct Album {
    name: String,
    relative: String,
    branch: bool,
    offline: bool,
    children: Vec<Album>,
    path: PathBuf,
    shared: bool,
}
#[derive(Serialize)]
pub struct Status {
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

fn folders(parent: &Path) -> std::io::Result<impl Iterator<Item = (String, PathBuf)>> {
    Ok(fs::read_dir(parent)?.flatten().filter_map(|entry| {
        if !entry.file_type().ok()?.is_dir() {
            return None;
        }
        let name = entry.file_name().into_string().ok()?;
        let path = entry.path();
        (valid(&name) && plain(&path.symlink_metadata().ok()?)).then_some((name, path))
    }))
}

// Read only expanded branches. For a closed row stop at its first child folder.
fn albums(
    config: &Config,
    parent: Option<(&str, &Path)>,
    expanded: &HashSet<String>,
) -> std::io::Result<Vec<Album>> {
    let entries: Vec<_> = match parent {
        None => config
            .roots
            .iter()
            .map(|(id, p)| (id.clone(), p.clone()))
            .collect(),
        Some((key, path)) => folders(path)?
            .map(|(name, path)| (format!("{key}/{name}"), path))
            .collect(),
    };
    let mut rows = Vec::new();
    for (relative, path) in entries {
        let mut children = Vec::new();
        let status = if identity(&path).is_none() {
            None
        } else if expanded.contains(&relative) {
            albums(config, Some((&relative, &path)), expanded)
                .ok()
                .map(|items| {
                    children = items;
                    !children.is_empty()
                })
        } else {
            folders(&path)
                .ok()
                .map(|mut entries| entries.next().is_some())
        };
        rows.push(Album {
            shared: config.shared.contains_key(&relative)
                && (status.is_none() || config.album(&relative).is_some()),
            name: folder_name(&path),
            path,
            relative,
            branch: status.unwrap_or(false),
            offline: status.is_none(),
            children,
        });
    }
    rows.sort_by(|a, b| {
        natord::compare_ignore_case(&a.name, &b.name).then_with(|| a.path.cmp(&b.path))
    });
    Ok(rows)
}

fn read_config(db: &rusqlite::Connection) -> Result<Config> {
    let fail = |e: rusqlite::Error| e.to_string();
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS library(id INTEGER PRIMARY KEY, data TEXT NOT NULL)",
    )
    .map_err(fail)?;
    let json: Option<String> = db
        .query_row("SELECT data FROM library WHERE id=1", [], |r| r.get(0))
        .optional()
        .map_err(fail)?;
    let Some(json) = json else {
        return Ok(Config::default());
    };
    // Old libraries used keys relative to a single root. Keep the prefix stable
    // until the next edit persists the upgraded configuration.
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum Stored {
        Multi(Config),
        Single {
            root: Option<PathBuf>,
            shared: BTreeMap<String, String>,
        },
    }
    let config = match serde_json::from_str(&json).map_err(|e| e.to_string())? {
        Stored::Multi(config) => config,
        Stored::Single { root, shared } => Config {
            roots: root
                .into_iter()
                .map(|path| ("legacy".into(), path))
                .collect(),
            shared: shared
                .into_iter()
                .map(|(key, id)| (format!("legacy/{key}"), id))
                .collect(),
        },
    };
    Ok(config)
}

fn browse(config: &Config, relative: &str, state: &crate::Library) -> Result<serde_json::Value> {
    let (path, _) = config.resolve(relative).ok_or(t("offline"))?;
    let mut children: Vec<_> = folders(&path)
        .map_err(|e| e.to_string())?
        .map(|(name, _)| name)
        .collect();
    children.sort_by(|a, b| natord::compare_ignore_case(a, b));
    let album = crate::catalog::scan(path, false)?;
    let mut data = serde_json::to_value(&album).map_err(|e| e.to_string())?;
    data["folders"] = serde_json::json!(children);
    *state.browsing.write().unwrap() = album;
    Ok(data)
}

#[tauri::command]
pub async fn browse_album(app: AppHandle, relative: String) -> Result<serde_json::Value> {
    tauri::async_runtime::spawn_blocking(move || {
        let config = read_config(&database(&app)?)?;
        browse(&config, &relative, &app.state::<crate::Library>())
    })
    .await
    .map_err(|e| e.to_string())?
}

fn update(app: AppHandle, request: Request, expanded: Option<Vec<String>>) -> Result<Status> {
    let state = app.state::<Mutex<Service>>();
    let mut service = state.lock().unwrap();
    let db = database(&app)?;
    let mut config = read_config(&db)?;
    let refresh = matches!(request, Request::Refresh);
    let changed = !matches!(
        request,
        Request::Status | Request::Refresh | Request::Reveal { .. }
    );
    match request {
        Request::Add { paths } => config.add(paths)?,
        Request::New { path, name } => {
            if !path.is_absolute() || identity(&path).is_none() {
                return Err(t("offline").into());
            }
            config.add(vec![create(&path, &name)?])?;
        }
        Request::Remove { name } => config.remove(&name),
        Request::Create { name, parent } => {
            let (path, _) = config.resolve(&parent).ok_or(t("offline"))?;
            create(&path, &name)?;
        }
        Request::Share { name, enabled } => {
            if enabled {
                if name.is_empty() {
                    return Err(t("invalidFolder").into());
                }
                let (_, id) = config.resolve(&name).ok_or(t("offline"))?;
                config.shared.insert(name, id);
            } else {
                config.shared.remove(&name);
            }
        }
        Request::Reveal { name } => {
            let (path, _) = config.resolve(&name).ok_or(t("offline"))?;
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
        .map_err(|e| e.to_string())?;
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
    let rows = match expanded {
        Some(keys) => {
            albums(&config, None, &keys.into_iter().collect()).map_err(|e| e.to_string())?
        }
        None => Vec::new(),
    };
    let code = service
        .launch
        .as_ref()
        .filter(|_| !service.addresses.is_empty())
        .map(|l| l.code.clone());
    Ok(Status {
        albums: rows,
        sharing,
        addresses: service.addresses.clone(),
        code,
        error,
    })
}

#[tauri::command]
pub async fn manage_library(
    app: AppHandle,
    request: Request,
    expanded: Option<Vec<String>>,
) -> Result<Status> {
    tauri::async_runtime::spawn_blocking(move || update(app, request, expanded))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migrate_single_library_and_keep_same_named_roots_independent() {
        let db = rusqlite::Connection::open_in_memory().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let first = create(&create(dir.path(), "drive1").unwrap(), "Trip").unwrap();
        let other = create(&create(dir.path(), "drive2").unwrap(), "Trip").unwrap();
        let child = create(&first, "Day1").unwrap();
        let jpg = child.join("p.JPG");
        let raw = child.join("p.ARW");
        fs::write(&jpg, b"original").unwrap();
        fs::write(&raw, b"raw").unwrap();
        let old = serde_json::json!({"root":first,"shared":{"Day1":identity(&child).unwrap()}});
        read_config(&db).unwrap();
        db.execute("INSERT INTO library VALUES(1,?1)", [old.to_string()])
            .unwrap();
        let mut config = read_config(&db).unwrap();
        config
            .add(vec![first.clone(), other.clone(), other.clone()])
            .unwrap();
        assert_eq!(config.roots.len(), 2);
        let rows = albums(&config, None, &HashSet::from(["legacy".into()])).unwrap();
        assert_eq!(rows[0].name, rows[1].name);
        assert!(!rows[0].shared && !rows[1].shared);
        assert!(rows[0].children[0].shared);
        let key = &rows[1].relative;
        config.shared.insert(key.clone(), identity(&other).unwrap());
        db.execute(
            "UPDATE library SET data=?1",
            [serde_json::to_string(&config).unwrap()],
        )
        .unwrap();
        let mut config = read_config(&db).unwrap();
        assert_eq!(config.album("legacy/Day1"), Some(child.clone()));
        assert_eq!(config.album(key), Some(other.clone()));
        config.remove("legacy");
        assert_eq!(config.shared.len(), 1);
        assert_eq!(config.album(key), Some(other.clone()));
        assert_eq!(fs::read(jpg).unwrap(), b"original");
        assert_eq!(fs::read(raw).unwrap(), b"raw");
        fs::rename(&other, dir.path().join("disconnected")).unwrap();
        config.add(vec![first]).unwrap();
        let rows = albums(&config, None, &HashSet::new()).unwrap();
        assert!(!rows[0].offline && rows[1].offline);
        assert!(config.album(key).is_none());
    }

    #[test]
    fn browse_one_level_without_changing_selection() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let child = create(root, "Trip").unwrap();
        fs::write(root.join("one.JPG"), b"test").unwrap();
        fs::write(child.join("two.jpeg"), b"test").unwrap();
        let config = Config {
            roots: BTreeMap::from([("r".to_owned(), root.to_owned())]),
            ..Default::default()
        };
        let state = crate::Library::default();
        *state.catalog.write().unwrap() =
            std::sync::Arc::new(crate::catalog::scan(root.to_owned(), false).unwrap());
        let parent = browse(&config, "r", &state).unwrap();
        assert_eq!(parent["folders"], serde_json::json!(["Trip"]));
        assert_eq!(parent["photos"].as_array().unwrap().len(), 1);
        let nested = browse(&config, "r/Trip", &state).unwrap();
        let id = nested["photos"][0]["id"].as_str().unwrap();
        assert_eq!(state.lookup(id).unwrap().jpg.path, child.join("two.jpeg"));
        assert!(state.catalog.read().unwrap().get(id).is_err());
        assert!(
            state
                .lookup(parent["photos"][0]["id"].as_str().unwrap())
                .is_ok()
        );
        assert!(browse(&config, "r/Trip/..", &state).is_err());
    }

    #[test]
    fn nested_albums_are_scoped_by_path() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let mut config = Config {
            roots: BTreeMap::from([("r".to_owned(), root.to_owned())]),
            ..Config::default()
        };
        for parent in ["A", "B"] {
            let year = create(root, parent).unwrap();
            let trip = create(&year, "Trip").unwrap();
            create(&trip, "Summer").unwrap();
        }
        let key = "r/A/Trip/Summer";
        let (path, id) = config.resolve(key).unwrap();
        config.shared.insert(key.into(), id);
        let rows = albums(
            &config,
            Some(("r", root)),
            &HashSet::from(["r/A".into(), "r/A/Trip".into()]),
        )
        .unwrap();
        assert_eq!(rows.len(), 2);
        assert!(rows[1].branch && rows[1].children.is_empty());
        let trip = &rows[0].children[0];
        assert!(!trip.shared && trip.children[0].shared);
        assert_eq!(trip.children[0].relative, key);
        assert_eq!(config.album(key), Some(path));
        assert!(config.album("r/B/Trip/Summer").is_none());
        for key in ["A/../B", "A//Trip", "/A", "A\\Trip", "A/.hidden"] {
            assert!(config.resolve(&format!("r/{key}")).is_none());
        }
        #[cfg(unix)]
        {
            fs::rename(root.join("A"), root.join("moved")).unwrap();
            std::os::unix::fs::symlink(root.join("moved"), root.join("A")).unwrap();
            assert!(config.album(key).is_none());
        }
    }
}
