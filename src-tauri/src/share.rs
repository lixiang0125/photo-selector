use crate::{
    Library,
    catalog::{File, Result},
    i18n::t,
};
use tauri::{Manager, WebviewWindow};

#[cfg(windows)]
mod windows;

fn original(library: &Library, id: &str) -> Result<File> {
    let jpg = library.browsing.read().unwrap().get(id)?.jpg.clone();
    if File::read(&jpg.path).ok().as_ref() != Some(&jpg) {
        return Err(t("changed").into());
    }
    Ok(jpg)
}

// Only accept an ID in the currently browsed album, never a path from the UI.
#[tauri::command]
pub async fn share_photo(window: WebviewWindow, id: String, anchor: [f64; 4]) -> Result<()> {
    let app = window.app_handle().clone();
    let jpg = tauri::async_runtime::spawn_blocking(move || original(&app.state::<Library>(), &id))
        .await
        .map_err(|e| e.to_string())??;
    let (send, receive) = tokio::sync::oneshot::channel();
    let owner = window.clone();
    window
        .run_on_main_thread(move || {
            #[cfg(target_os = "macos")]
            let shown = picker(&owner, &jpg, anchor);
            #[cfg(windows)]
            let shown = {
                let _ = anchor;
                owner
                    .hwnd()
                    .is_ok_and(|hwnd| windows::show(hwnd, &jpg.path, t("shareUnavailable")).is_ok())
            };
            #[cfg(not(any(target_os = "macos", windows)))]
            let shown = {
                let _ = (owner, jpg, anchor);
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
fn picker(window: &WebviewWindow, jpg: &File, anchor: [f64; 4]) -> bool {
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
    let Some(url) = NSURL::from_file_path(&jpg.path) else {
        return false;
    };
    let items = NSArray::from_slice(&[url.as_ref()]);
    // SAFETY: a file NSURL implements NSPasteboardWriting. The system can
    // offer AirDrop and other services for the unmodified original.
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
    fn only_share_the_current_unchanged_jpeg() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("旅行 01.JPG");
        fs::write(&path, b"original").unwrap();
        fs::write(dir.path().join("旅行 01.ARW"), b"raw").unwrap();
        let state = Library::default();
        let album = crate::catalog::scan(dir.path().to_owned(), false).unwrap();
        let id = album.photos[0].id.clone();
        assert!(original(&state, &id).is_err());
        *state.browsing.write().unwrap() = album;
        assert_eq!(original(&state, &id).unwrap().path, path);
        assert!(original(&state, path.to_str().unwrap()).is_err());
        fs::write(&path, b"replacement").unwrap();
        assert!(original(&state, &id).is_err());
        fs::remove_file(path).unwrap();
        assert!(original(&state, &id).is_err());
    }
}
