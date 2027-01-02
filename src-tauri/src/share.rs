use crate::{
    Library,
    catalog::{File, Result},
    i18n::t,
};
use tauri::{Manager, WebviewWindow};

#[cfg(windows)]
mod windows;

use std::{collections::HashSet, path::PathBuf};

// Resolve the entire selection against one snapshot before opening the picker.
fn originals(library: &Library, ids: &[String]) -> Result<Vec<PathBuf>> {
    if ids.is_empty() {
        return Err(t("shareUnavailable").into());
    }
    let files = {
        let album = library.browsing.read().unwrap();
        let mut seen = HashSet::new();
        ids.iter()
            .filter(|id| seen.insert(id.as_str()))
            .map(|id| album.get(id).map(|p| p.jpg.clone()))
            .collect::<Result<Vec<_>>>()?
    };
    files
        .into_iter()
        .map(|jpg| {
            if File::read(&jpg.path).ok().as_ref() != Some(&jpg) {
                let name = jpg
                    .path
                    .file_name()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .into_owned();
                return Err(crate::i18n::message("shareChanged", &[("name", name)]));
            }
            Ok(jpg.path)
        })
        .collect()
}

#[tauri::command]
pub async fn share_photos(window: WebviewWindow, ids: Vec<String>, anchor: [f64; 4]) -> Result<()> {
    let app = window.app_handle().clone();
    let paths =
        tauri::async_runtime::spawn_blocking(move || originals(&app.state::<Library>(), &ids))
            .await
            .map_err(|e| e.to_string())??;
    let (send, receive) = tokio::sync::oneshot::channel();
    let owner = window.clone();
    window
        .run_on_main_thread(move || {
            #[cfg(target_os = "macos")]
            let shown = picker(&owner, &paths, anchor);
            #[cfg(windows)]
            let shown = {
                let _ = anchor;
                owner
                    .hwnd()
                    .is_ok_and(|hwnd| windows::show(hwnd, &paths, t("shareUnavailable")).is_ok())
            };
            #[cfg(not(any(target_os = "macos", windows)))]
            let shown = {
                let _ = (owner, paths, anchor);
                false
            };
            let _ = send.send(shown);
        })
        .map_err(|_| t("shareUnavailable"))?;
    if receive.await.unwrap_or(false) {
        Ok(())
    } else {
        Err(t("shareUnavailable").into())
    }
}

#[cfg(target_os = "macos")]
fn picker(window: &WebviewWindow, paths: &[PathBuf], anchor: [f64; 4]) -> bool {
    use objc2::{AnyThread, rc::Retained};
    use objc2_app_kit::{NSSharingServicePicker, NSView};
    use objc2_foundation::{NSArray, NSPoint, NSRect, NSRectEdge, NSSize, NSURL};
    use std::cell::RefCell;
    thread_local! {
        static PICKER: RefCell<Option<Retained<NSSharingServicePicker>>> = const { RefCell::new(None) };
    }
    let Ok(raw) = window.ns_view() else {
        return false;
    };
    // SAFETY: Tauri owns the live content view and calls us on the main thread.
    let Some(view) = (unsafe { raw.cast::<NSView>().as_ref() }) else {
        return false;
    };
    let Some(urls) = paths
        .iter()
        .map(NSURL::from_file_path)
        .collect::<Option<Vec<_>>>()
    else {
        return false;
    };
    let refs: Vec<&objc2::runtime::AnyObject> = urls.iter().map(|url| url.as_ref()).collect();
    let items = NSArray::from_slice(&refs);
    // SAFETY: every file NSURL implements NSPasteboardWriting. One picker
    // receives all originals so AirDrop can send them together.
    let picker =
        unsafe { NSSharingServicePicker::initWithItems(NSSharingServicePicker::alloc(), &items) };
    let [x, y, w, h] = anchor;
    if !anchor
        .iter()
        .all(|v| v.is_finite() && (0.0..=1.0).contains(v))
    {
        return false;
    }
    let bounds = view.bounds();
    let (top, edge) = if view.isFlipped() {
        (y, NSRectEdge::MaxY)
    } else {
        (1.0 - y - h, NSRectEdge::MinY)
    };
    let rect = NSRect::new(
        NSPoint::new(
            bounds.origin.x + x * bounds.size.width,
            bounds.origin.y + top * bounds.size.height,
        ),
        NSSize::new(w * bounds.size.width, h * bounds.size.height),
    );
    picker.showRelativeToRect_ofView_preferredEdge(rect, view, edge);
    PICKER.with(|slot| slot.replace(Some(picker)));
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    #[test]
    fn share_unchanged_jpegs_as_one_ordered_batch_or_fail() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("旅行 01.JPG");
        fs::write(&path, b"original").unwrap();
        fs::write(dir.path().join("旅行 01.ARW"), b"raw").unwrap();
        let second = dir.path().join("旅行 02.jpeg");
        fs::write(&second, b"second").unwrap();
        let state = Library::default();
        let album = crate::catalog::scan(dir.path().to_owned(), false).unwrap();
        let first = album.photos[0].id.clone();
        let next = album.photos[1].id.clone();
        let batch = [next.clone(), first.clone(), next.clone()];
        assert!(originals(&state, &batch).is_err());
        *state.browsing.write().unwrap() = album;
        assert!(originals(&state, &[]).is_err());
        assert_eq!(
            originals(&state, &batch).unwrap(),
            [second.clone(), path.clone()]
        );
        assert!(originals(&state, &[next.clone(), path.display().to_string()]).is_err());
        fs::write(&path, b"replacement").unwrap();
        assert!(
            originals(&state, &batch)
                .unwrap_err()
                .contains("旅行 01.JPG")
        );
        fs::remove_file(path).unwrap();
        assert!(originals(&state, &batch).is_err());
        assert_eq!(originals(&state, &[next]).unwrap(), [second]);
    }
}
