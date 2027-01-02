use std::{cell::Cell, path::PathBuf};
use windows::{
    ApplicationModel::DataTransfer::{DataRequestedEventArgs, DataTransferManager},
    Foundation::TypedEventHandler,
    Storage::{IStorageItem, StorageFile},
    System::Threading::{ThreadPool, WorkItemHandler},
    Win32::{Foundation::HWND, UI::Shell::IDataTransferManagerInterop},
    core::{HSTRING, Interface, Result, factory},
};
use windows_collections::IIterable;

pub fn show(hwnd: HWND, paths: &[PathBuf], failure: &'static str) -> Result<()> {
    // One active DataRequested subscription for the main window.
    thread_local! {static TOKEN: Cell<Option<i64>>=const{Cell::new(None)};}
    let interop = factory::<DataTransferManager, IDataTransferManagerInterop>()?;
    // SAFETY: this is the live Tauri window on its owning UI thread.
    let manager: DataTransferManager = unsafe { interop.GetForWindow(hwnd) }?;
    if let Some(previous) = TOKEN.take() {
        manager.RemoveDataRequested(previous)?;
    }
    let title = if paths.len() == 1 {
        HSTRING::from(paths[0].file_name().unwrap_or_default())
    } else {
        HSTRING::from(crate::i18n::message(
            "count",
            &[("count", paths.len().to_string())],
        ))
    };
    let paths: Vec<_> = paths.iter().map(|p| HSTRING::from(p.as_os_str())).collect();
    let handler = TypedEventHandler::<DataTransferManager, DataRequestedEventArgs>::new(
        move |sender, args| {
            if let Some(token) = TOKEN.take() {
                sender.ok()?.RemoveDataRequested(token)?;
            }
            let request = args.ok()?.Request()?;
            request.Data()?.Properties()?.SetTitle(&title)?;
            let paths = paths.clone();
            let deferral = request.GetDeferral()?;
            let done = deferral.clone();
            // Resolve files on a WinRT worker, keeping the UI thread free.
            ThreadPool::RunAsync(&WorkItemHandler::new(move |_| {
                let provide = || -> Result<()> {
                    let mut files = Vec::with_capacity(paths.len());
                    for path in &paths {
                        let file: IStorageItem =
                            StorageFile::GetFileFromPathAsync(path)?.join()?.cast()?;
                        files.push(Some(file));
                    }
                    let items: IIterable<IStorageItem> = files.into();
                    request.Data()?.SetStorageItemsReadOnly(&items)
                };
                if provide().is_err() {
                    let _ = request.FailWithDisplayText(&HSTRING::from(failure));
                }
                done.Complete()
            }))
            .map(|_| ())
            .inspect_err(|_| {
                let _ = deferral.Complete();
            })
        },
    );
    TOKEN.set(Some(manager.DataRequested(&handler)?));
    // SAFETY: the same window owns the registered data provider.
    unsafe { interop.ShowShareUIForWindow(hwnd) }.inspect_err(|_| {
        if let Some(token) = TOKEN.take() {
            let _ = manager.RemoveDataRequested(token);
        }
    })
}
