use std::{cell::Cell, path::Path};
use windows::{
    ApplicationModel::DataTransfer::{DataRequestedEventArgs, DataTransferManager},
    Foundation::TypedEventHandler,
    Storage::{IStorageItem, StorageFile},
    Win32::{Foundation::HWND, UI::Shell::IDataTransferManagerInterop},
    core::{HSTRING, Interface, Result, factory},
};
use windows_collections::IIterable;

pub fn show(hwnd: HWND, path: &Path, failure: &'static str) -> Result<()> {
    // One active DataRequested subscription for the main window.
    thread_local! {static TOKEN: Cell<Option<i64>>=const{Cell::new(None)};}
    let interop = factory::<DataTransferManager, IDataTransferManagerInterop>()?;
    // SAFETY: this is the live Tauri window on its owning UI thread.
    let manager: DataTransferManager = unsafe { interop.GetForWindow(hwnd) }?;
    if let Some(previous) = TOKEN.take() {
        manager.RemoveDataRequested(previous)?;
    }
    let title = HSTRING::from(path.file_name().unwrap_or_default());
    let path = HSTRING::from(path.as_os_str());
    let handler = TypedEventHandler::<DataTransferManager, DataRequestedEventArgs>::new(
        move |sender, args| {
            if let Some(token) = TOKEN.take() {
                sender.ok()?.RemoveDataRequested(token)?;
            }
            let request = args.ok()?.Request()?;
            request.Data()?.Properties()?.SetTitle(&title)?;
            let operation = StorageFile::GetFileFromPathAsync(&path)?;
            let deferral = request.GetDeferral()?;
            let done = deferral.clone();
            operation
                .when(move |result| {
                    let provide = || -> Result<()> {
                        let file: IStorageItem = result?.cast()?;
                        let items: IIterable<IStorageItem> = vec![Some(file)].into();
                        request.Data()?.SetStorageItemsReadOnly(&items)
                    };
                    if provide().is_err() {
                        let _ = request.FailWithDisplayText(&HSTRING::from(failure));
                    }
                    let _ = done.Complete();
                })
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
