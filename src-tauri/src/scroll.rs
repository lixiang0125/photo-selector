use block2::RcBlock;
use objc2_app_kit::{NSEvent, NSEventMask, NSEventPhase};
use std::{cell::Cell, ptr::NonNull};
use tauri::{AppHandle, Manager};

// WKWebView forwards deltas but omits the trackpad's contact and momentum phases.
// Observe only this app's scroll events, leaving native scrolling untouched.
pub fn install(app: AppHandle) {
    let last = Cell::new("wheel");
    let handler = RcBlock::new(move |event: NonNull<NSEvent>| {
        // SAFETY: AppKit lends a live NSEvent for the duration of this call.
        let scroll = unsafe { event.as_ref() };
        let phase = scroll.phase();
        let state = if phase.contains(NSEventPhase::Cancelled) {
            "cancel"
        } else if phase.contains(NSEventPhase::Ended) || !scroll.momentumPhase().is_empty() {
            "end"
        } else if phase.is_empty() {
            "wheel"
        } else if phase.contains(NSEventPhase::MayBegin) {
            return event.as_ptr();
        } else {
            "contact"
        };
        if last.replace(state) != state {
            if let Some(view) = app.get_webview_window("main") {
                let _ = view.eval(format!(
                    "window.dispatchEvent(new CustomEvent('scroll-phase',{{detail:'{state}'}}))"
                ));
            }
        }
        event.as_ptr()
    });
    // SAFETY: the process-lifetime monitor always returns its original event.
    unsafe {
        let _ = NSEvent::addLocalMonitorForEventsMatchingMask_handler(
            NSEventMask::ScrollWheel,
            &handler,
        );
    }
}
