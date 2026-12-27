use crate::catalog::{Catalog, File, Photo, Result, scan};
use rusqlite::Connection;
use serde::Serialize;
use std::{
    collections::HashSet,
    fs,
    path::{Path, PathBuf},
};

#[cfg(target_os = "macos")]
fn move_file(from: &Path, to: &Path) -> Result<()> {
    use objc2_foundation::{NSFileManager, NSURL};
    let url = |path: &Path| NSURL::from_file_path(path).ok_or(crate::i18n::t("invalidPath"));
    NSFileManager::defaultManager()
        .moveItemAtURL_toURL_error(&*url(from)?, &*url(to)?)
        .map_err(|e| e.to_string())
}

#[cfg(windows)]
fn move_file(from: &Path, to: &Path) -> Result<()> {
    use std::os::windows::ffi::OsStrExt;
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn MoveFileW(from: *const u16, to: *const u16) -> i32;
    }
    let wide = |p: &Path| {
        p.as_os_str()
            .encode_wide()
            .chain(Some(0))
            .collect::<Vec<_>>()
    };
    // MoveFileW fails if the destination exists.
    if unsafe { MoveFileW(wide(from).as_ptr(), wide(to).as_ptr()) } == 0 {
        return Err(std::io::Error::last_os_error().to_string());
    }
    Ok(())
}

type Undo = Box<dyn FnOnce() -> Result<()>>;

#[cfg(target_os = "macos")]
fn recycle(path: &Path) -> Result<Undo> {
    use objc2_foundation::{NSFileManager, NSURL};
    let url = NSURL::from_file_path(path).ok_or(crate::i18n::t("invalidPath"))?;
    let mut dest = None;
    let manager = NSFileManager::defaultManager();
    manager
        .trashItemAtURL_resultingItemURL_error(&url, Some(&mut dest))
        .map_err(|e| e.to_string())?;
    Ok(Box::new(move || {
        let source = dest.ok_or(crate::i18n::t("missingTrashPath"))?;
        manager
            .moveItemAtURL_toURL_error(&source, &url)
            .map_err(|e| e.to_string())
    }))
}

#[cfg(windows)]
fn recycle(path: &Path) -> Result<Undo> {
    let path = path.to_owned();
    let start = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64;
    trash::delete(&path).map_err(|e| e.to_string())?;
    Ok(Box::new(move || {
        let matches: Vec<_> = trash::os_limited::list()
            .map_err(|e| e.to_string())?
            .into_iter()
            .filter(|x| x.original_path() == path && x.time_deleted >= start)
            .collect();
        if matches.len() != 1 || path.exists() {
            return Err(crate::i18n::t("unknownTrash").into());
        }
        trash::os_limited::restore_all(matches).map_err(|e| e.to_string())
    }))
}

// Block writes to network shares and unrecognized volumes. The actual recycle
// API remains authoritative for local removable disks without a trash folder.
#[cfg(target_os = "macos")]
fn local_volume(path: &Path) -> bool {
    use std::{ffi::CString, mem::MaybeUninit, os::unix::ffi::OsStrExt};
    let Ok(path) = CString::new(path.as_os_str().as_bytes()) else {
        return false;
    };
    let mut info = MaybeUninit::<libc::statfs>::uninit();
    // SAFETY: path remains NUL-terminated and the buffer is read only on success.
    unsafe {
        libc::statfs(path.as_ptr(), info.as_mut_ptr()) == 0
            && info.assume_init().f_flags & libc::MNT_LOCAL as u32 != 0
    }
}

#[cfg(windows)]
fn local_volume(path: &Path) -> bool {
    use std::path::{Component, Prefix};
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetDriveTypeW(root: *const u16) -> u32;
    }
    let Some(Component::Prefix(prefix)) = path.components().next() else {
        return false;
    };
    let (Prefix::Disk(letter) | Prefix::VerbatimDisk(letter)) = prefix.kind() else {
        return false;
    };
    let root = [letter as u16, 58, 92, 0];
    // SAFETY: root is a live NUL-terminated UTF-16 drive root.
    matches!(unsafe { GetDriveTypeW(root.as_ptr()) }, 2 | 3 | 6)
}

fn target(path: &Path) -> PathBuf {
    path.parent()
        .unwrap()
        .join(crate::i18n::review_folder())
        .join(path.file_name().unwrap())
}

fn apply(p: &Photo, review: bool) -> Result<()> {
    let mut undo: Option<Undo> = None;
    for f in std::iter::once(&p.jpg).chain(&p.raw) {
        let result = (|| {
            if File::read(&f.path)? != *f {
                return Err(crate::i18n::t("changed").into());
            }
            if !review {
                return recycle(&f.path);
            }
            let from = f.path.clone();
            let dest = target(&from);
            let dir = dest.parent().unwrap();
            if !dir.exists() {
                fs::create_dir(dir).map_err(|e| e.to_string())?
            }
            if !dir.symlink_metadata().is_ok_and(|m| m.is_dir()) {
                return Err(crate::i18n::t("unsafeTarget").into());
            }
            move_file(&from, &dest)?;
            Ok(Box::new(move || move_file(&dest, &from)) as Undo)
        })();
        match result {
            Ok(rollback) => undo = Some(rollback),
            Err(e) => {
                if let Some(rollback) = undo
                    && let Err(reason) = rollback()
                {
                    return Err(crate::i18n::message(
                        "rollbackError",
                        &[
                            ("path", f.path.display().to_string()),
                            ("error", e),
                            ("reason", reason),
                        ],
                    ));
                }
                return Err(format!("{} · {e}", f.path.display()));
            }
        }
    }
    Ok(())
}

#[derive(Serialize, Default)]
pub struct Report {
    pub done: Vec<String>,
    pub error: Option<String>,
}

pub fn execute(old: &Catalog, ids: Vec<String>, review: bool, db: &Connection) -> Result<Report> {
    if ids.is_empty() || ids.iter().collect::<HashSet<_>>().len() != ids.len() {
        return Err(crate::i18n::t("invalidSelection").into());
    }
    let now = scan(old.root.clone(), old.recursive)?;
    if !now.errors.is_empty() {
        return Err(crate::i18n::t("scanError").into());
    }
    let mut batch = Vec::new();
    for id in ids {
        let p = old.get(&id)?;
        if p.conflict || now.get(&id)? != p {
            return Err(crate::i18n::message(
                "pairChanged",
                &[("path", p.name.clone())],
            ));
        }
        for f in std::iter::once(&p.jpg).chain(&p.raw) {
            if !local_volume(&f.path) {
                return Err(crate::i18n::t("network").into());
            }
            if f.readonly || (review && target(&f.path).try_exists().unwrap_or(true)) {
                return Err(crate::i18n::message(
                    "readonly",
                    &[("path", f.path.display().to_string())],
                ));
            }
        }
        batch.push(p)
    }
    let mut report = Report::default();
    for p in batch {
        let row = db.execute(
            "INSERT INTO actions(jpg,raw,review,status) VALUES (?1,?2,?3,'pending')",
            rusqlite::params![
                p.jpg.path.to_str(),
                p.raw.as_ref().and_then(|r| r.path.to_str()),
                review
            ],
        );
        if let Err(e) = row {
            report.error = Some(e.to_string());
            break;
        }
        let err = apply(p, review).err();
        if err.is_none() {
            report.done.push(p.id.clone())
        }
        if let Err(e) = db.execute(
            "UPDATE actions SET status=?1 WHERE rowid=?2",
            rusqlite::params![err.as_deref().unwrap_or("done"), db.last_insert_rowid()],
        ) {
            report.error = Some(crate::i18n::message(
                "journalError",
                &[
                    ("error", e.to_string()),
                    ("reason", err.unwrap_or_default()),
                ],
            ));
            break;
        }
        if err.is_some() {
            report.error = err;
            break;
        }
    }
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn review_rolls_back_on_collision() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path();
        for n in ["a.JPG", "a.ARW"] {
            fs::write(root.join(n), [1]).unwrap()
        }
        let c = scan(root.into(), false).unwrap();
        fs::create_dir(root.join(crate::i18n::review_folder())).unwrap();
        let collision = root.join(crate::i18n::review_folder()).join("a.ARW");
        fs::write(&collision, [2]).unwrap();
        assert!(apply(&c.photos[0], true).is_err());
        assert!(root.join("a.JPG").exists());
        assert_eq!(fs::read(collision).unwrap(), [2]);
    }

    #[test]
    fn changed_pair_aborts_entire_batch_and_review_preserves_bytes() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path();
        for name in ["a.jpg", "a.arw", "b.jpg"] {
            fs::write(root.join(name), name.as_bytes()).unwrap()
        }
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch("CREATE TABLE actions(jpg,raw,review,status)")
            .unwrap();
        let old = scan(root.into(), false).unwrap();
        let ids = |c: &Catalog| c.photos.iter().map(|p| p.id.clone()).collect();
        fs::write(root.join("b.ARW"), [5]).unwrap();
        assert!(execute(&old, ids(&old), true, &db).is_err());
        assert!(root.join("a.jpg").exists());
        let new = scan(root.into(), false).unwrap();
        let report = execute(&new, ids(&new), true, &db).unwrap();
        assert_eq!(report.done.len(), 2);
        assert_eq!(
            fs::read(root.join(crate::i18n::review_folder()).join("b.ARW")).unwrap(),
            [5]
        );
        assert!(scan(root.into(), true).unwrap().photos.is_empty());
        assert_eq!(
            db.query_row(
                "SELECT COUNT(*) FROM actions WHERE status='done'",
                [],
                |row| row.get::<_, i64>(0)
            )
            .unwrap(),
            2
        );
    }
}
