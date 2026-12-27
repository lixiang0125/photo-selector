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
    let url = |path: &Path| NSURL::from_file_path(path).ok_or("路径无效");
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
    let url = NSURL::from_file_path(path).ok_or("无效路径")?;
    let mut dest = None;
    let manager = NSFileManager::defaultManager();
    manager
        .trashItemAtURL_resultingItemURL_error(&url, Some(&mut dest))
        .map_err(|e| e.to_string())?;
    Ok(Box::new(move || {
        let source = dest.ok_or("系统未提供废纸篓路径")?;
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
            return Err("无法唯一确认回收站文件".into());
        }
        trash::os_limited::restore_all(matches).map_err(|e| e.to_string())
    }))
}

fn target(path: &Path) -> PathBuf {
    path.parent()
        .unwrap()
        .join("废片待复核")
        .join(path.file_name().unwrap())
}

fn apply(p: &Photo, review: bool) -> Result<()> {
    let mut undo: Option<Undo> = None;
    for f in std::iter::once(&p.jpg).chain(&p.raw) {
        let result = (|| {
            if File::read(&f.path)? != *f {
                return Err("文件已变化".into());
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
                return Err("待复核路径不安全".into());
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
                    return Err(format!(
                        "{} 失败：{e}。JPG 未能还原：{reason}，请立即核对原目录和目标位置",
                        f.path.display()
                    ));
                }
                return Err(format!("{}：{e}", f.path.display()));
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
        return Err("未选择照片或包含重复项".into());
    }
    let now = scan(old.root.clone(), old.recursive)?;
    if !now.errors.is_empty() {
        return Err("目录扫描不完整，已停止操作".into());
    }
    let mut batch = Vec::new();
    for id in ids {
        let p = old.get(&id)?;
        if p.conflict || now.get(&id)? != p {
            return Err(format!("{} 配对发生变化或存在歧义", p.name));
        }
        for f in std::iter::once(&p.jpg).chain(&p.raw) {
            if f.readonly || (review && target(&f.path).try_exists().unwrap_or(true)) {
                return Err(format!("{} 只读或目标已存在", f.path.display()));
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
            report.error = Some(format!("操作记录保存失败：{e}。请刷新并核对目录。{err:?}"));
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
        fs::create_dir(root.join("废片待复核")).unwrap();
        let collision = root.join("废片待复核/a.ARW");
        fs::write(&collision, [2]).unwrap();
        assert!(apply(&c.photos[0], true).is_err());
        assert!(root.join("a.JPG").exists());
        assert_eq!(fs::read(collision).unwrap(), [2]);
    }
}
