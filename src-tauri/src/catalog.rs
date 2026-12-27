use serde::Serialize;
use std::{
    collections::{HashMap, hash_map::DefaultHasher},
    hash::{Hash, Hasher},
    path::{Path, PathBuf},
    time::SystemTime,
};
use walkdir::WalkDir;

pub type Result<T> = std::result::Result<T, String>;

#[derive(Clone, Debug, Eq, PartialEq, Hash)]
pub struct File {
    pub path: PathBuf,
    pub size: u64,
    modified: SystemTime,
    created: Option<SystemTime>,
    pub readonly: bool,
}

impl File {
    pub fn read(path: &Path) -> Result<Self> {
        let meta = path.symlink_metadata().map_err(|e| e.to_string())?;
        if !meta.is_file() {
            return Err(crate::i18n::t("typeChanged").into());
        }
        Ok(Self {
            path: path.to_owned(),
            size: meta.len(),
            modified: meta.modified().map_err(|e| e.to_string())?,
            created: meta.created().ok(),
            readonly: meta.permissions().readonly(),
        })
    }
}

#[derive(Clone, Serialize, PartialEq, Debug)]
pub struct Photo {
    pub id: String,
    pub name: String,
    pub paired: bool,
    pub conflict: bool,
    pub bytes: u64,
    #[serde(skip)]
    pub jpg: File,
    #[serde(skip)]
    pub raw: Option<File>,
}

#[derive(Serialize, Default)]
pub struct Catalog {
    pub root: PathBuf,
    pub recursive: bool,
    pub photos: Vec<Photo>,
    pub orphan: usize,
    pub errors: Vec<String>,
    #[serde(skip)]
    pub index: HashMap<String, usize>,
}

impl Catalog {
    pub fn get(&self, id: &str) -> Result<&Photo> {
        self.index
            .get(id)
            .map(|i| &self.photos[*i])
            .ok_or_else(|| crate::i18n::t("photoChanged").into())
    }
}

#[derive(Default)]
struct Group {
    jpg: Vec<File>,
    raw: Vec<File>,
}

pub fn scan(root: PathBuf, recursive: bool) -> Result<Catalog> {
    if !root.is_dir() {
        return Err(crate::i18n::t("offline").into());
    }
    let mut groups = HashMap::new();
    let mut album = Catalog {
        root: root.clone(),
        recursive,
        ..Default::default()
    };
    let walker = WalkDir::new(&root)
        .min_depth(1)
        .max_depth(if recursive { usize::MAX } else { 1 })
        .into_iter()
        .filter_entry(|e| {
            !e.file_name().to_string_lossy().starts_with('.')
                && e.file_name() != crate::i18n::review_folder()
        });
    for item in walker {
        let entry = match item {
            Ok(v) => v,
            Err(e) => {
                album.errors.push(e.to_string());
                continue;
            }
        };
        if !entry.file_type().is_file() {
            continue;
        }
        let path = entry.path();
        let raw = match path
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_ascii_lowercase()
            .as_str()
        {
            "jpg" | "jpeg" => false,
            "arw" => true,
            _ => continue,
        };
        if path.to_str().is_none() {
            album.errors.push(crate::i18n::t("encoding").into());
            continue;
        }
        let key = (
            path.parent().unwrap().to_owned(),
            path.file_stem().unwrap().to_string_lossy().to_lowercase(),
        );
        let group = groups.entry(key).or_insert_with(Group::default);
        match File::read(path) {
            Ok(file) => {
                if raw {
                    group.raw.push(file)
                } else {
                    group.jpg.push(file)
                }
            }
            Err(e) => album.errors.push(format!("{}: {e}", path.display())),
        }
    }
    for group in groups.into_values() {
        if group.jpg.is_empty() {
            album.orphan += group.raw.len();
            continue;
        }
        let conflict = group.jpg.len() > 1 || group.raw.len() > 1;
        for jpg in group.jpg {
            let raw = if conflict {
                None
            } else {
                group.raw.first().cloned()
            };
            let mut hash = DefaultHasher::new();
            (&jpg, &raw, conflict).hash(&mut hash);
            let name = jpg
                .path
                .strip_prefix(&root)
                .unwrap()
                .to_string_lossy()
                .into_owned();
            album.photos.push(Photo {
                id: format!("{:016x}", hash.finish()),
                name,
                paired: raw.is_some(),
                conflict,
                bytes: jpg.size + raw.as_ref().map_or(0, |f| f.size),
                jpg,
                raw,
            });
        }
    }
    album
        .photos
        .sort_by(|a, b| natord::compare_ignore_case(&a.name, &b.name).then(a.name.cmp(&b.name)));
    for (i, p) in album.photos.iter().enumerate() {
        if album.index.insert(p.id.clone(), i).is_some() {
            return Err(crate::i18n::t("duplicate").into());
        }
    }
    Ok(album)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    #[test]
    fn pairs_by_directory_and_skips_hidden() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::create_dir(root.join("sub")).unwrap();
        for name in [
            "DSC10.JPG",
            "DSC2.jpeg",
            "dsc2.ArW",
            "._DSC2.jpg",
            "clip.mp4",
            "sub/DSC10.arw",
            "lonely.ARW",
        ] {
            fs::write(root.join(name), [1, 2]).unwrap()
        }
        let c = scan(root.into(), true).unwrap();
        assert_eq!((c.photos.len(), c.orphan), (2, 2));
        assert_eq!(c.photos[0].name, "DSC2.jpeg");
        assert_eq!(c.photos[0].bytes, 4);
        assert!(!c.photos[1].paired);
        fs::write(root.join("DSC2.jpg"), [3]).unwrap();
        assert_eq!(
            scan(root.into(), false)
                .unwrap()
                .photos
                .iter()
                .filter(|p| p.conflict)
                .count(),
            2
        );
    }
}
