//! The panel's `NSPanel`. Everything here is called on the main thread, where Tauri runs the closure
//! of `with_webview` at once.

use std::ptr::NonNull;

use block2::RcBlock;
use objc2::{MainThreadMarker, MainThreadOnly};
use objc2_app_kit::{
    NSBackingStoreType, NSPanel, NSScreen, NSStatusWindowLevel, NSView, NSWindow,
    NSWindowCollectionBehavior, NSWindowDidResignKeyNotification, NSWindowStyleMask,
    NSWindowTitleVisibility,
};
use objc2_foundation::{NSNotification, NSNotificationCenter, NSPoint, NSRect, NSSize};
use tauri::webview::PlatformWebview;
use tauri::{Manager, WebviewWindow};

use super::{Rect, place};
use crate::TRAY;

/// Moves the page from the window Tauri made, which never shows, into an `NSPanel`, which is the
/// page's window from here on. `lost_focus` is called each time the keys stop going to the panel.
///
/// The panel is a new one because macOS keeps a panel from activating its app only when the panel is
/// non-activating from its `init` on. A window turned into a panel, or given the style later, still
/// activates the app when it is clicked.
pub fn make(window: &WebviewWindow, lost_focus: impl Fn() + Send + 'static) -> tauri::Result<()> {
    window.with_webview(move |webview| {
        let main_thread = MainThreadMarker::new().expect("the main thread makes the panel");
        let window = window_of(&webview);
        let page = window.contentView().expect("the page is in a window");
        let panel = NSPanel::initWithContentRect_styleMask_backing_defer(
            NSPanel::alloc(main_thread),
            page.frame(),
            // A title bar gives the round corners.
            NSWindowStyleMask::Titled
                | NSWindowStyleMask::FullSizeContentView
                | NSWindowStyleMask::NonactivatingPanel,
            NSBackingStoreType::Buffered,
            false,
        );
        panel.setTitle(&window.title());
        panel.setTitleVisibility(NSWindowTitleVisibility::Hidden);
        panel.setTitlebarAppearsTransparent(true);
        panel.setMovable(false);
        // It stays while Factory is hidden or another app is in front.
        panel.setCanHide(false);
        panel.setHidesOnDeactivate(false);
        panel.setLevel(NSStatusWindowLevel);
        panel.setCollectionBehavior(
            NSWindowCollectionBehavior::CanJoinAllSpaces
                | NSWindowCollectionBehavior::CanJoinAllApplications
                | NSWindowCollectionBehavior::FullScreenAuxiliary,
        );
        // Tauri panics on a window without a content view.
        window.setContentView(Some(&NSView::new(main_thread)));
        panel.setContentView(Some(&page));
        let resigned = RcBlock::new(move |_: NonNull<NSNotification>| lost_focus());
        // SAFETY: the object is a window, as the notification's is. Without a queue the block runs on
        // the thread that posts, which for a window is the main thread, where it was made.
        unsafe {
            NSNotificationCenter::defaultCenter().addObserverForName_object_queue_usingBlock(
                Some(NSWindowDidResignKeyNotification),
                Some(&panel),
                None,
                &resigned,
            );
        }
        // Nothing else keeps the panel, which has to last as long as the app.
        std::mem::forget(panel);
    })
}

/// Opens the panel with the keyboard focus. Factory stays as it is: in front, behind or hidden.
pub fn show(window: &WebviewWindow) -> tauri::Result<()> {
    let icon = match window.app_handle().tray_by_id(TRAY) {
        Some(tray) => tray.with_inner_tray_icon(|tray| {
            let button = tray.ns_status_item()?.button(MainThreadMarker::new()?)?;
            let window = button.window()?;
            Some((
                from_appkit(window.frame()),
                from_appkit(window.screen()?.visibleFrame()),
            ))
        })?,
        None => None,
    };
    window.with_webview(move |webview| {
        let main_thread = MainThreadMarker::new().expect("the main thread shows the panel");
        let frame = match icon {
            Some((icon, screen)) => place(Some(icon), screen),
            None => {
                let screen = NSScreen::mainScreen(main_thread).expect("the icon is on a screen");
                place(None, from_appkit(screen.visibleFrame()))
            }
        };
        let panel = window_of(&webview);
        panel.setFrame_display(
            NSRect::new(
                NSPoint::new(frame.x, frame.y),
                NSSize::new(frame.width, frame.height),
            ),
            true,
        );
        // `makeKeyAndOrderFront` leaves the window of an app that is not in front behind others.
        panel.orderFrontRegardless();
        panel.makeKeyWindow();
        // SAFETY: Tauri passes a `WKWebView`, which is a view and lives for the call.
        let view: &NSView = unsafe { &*webview.inner().cast() };
        panel.makeFirstResponder(Some(view));
    })
}

pub fn hide(window: &WebviewWindow) -> tauri::Result<()> {
    window.with_webview(|webview| window_of(&webview).orderOut(None))
}

/// The window the page is in, which is the panel once `make` has run.
fn window_of(webview: &PlatformWebview) -> &NSWindow {
    // SAFETY: Tauri passes the page's `NSWindow`, which outlives the closure: the panel is never
    // released, and Tauri keeps its own window.
    unsafe { &*webview.ns_window().cast() }
}

fn from_appkit(rect: NSRect) -> Rect {
    Rect {
        x: rect.origin.x,
        y: rect.origin.y,
        width: rect.size.width,
        height: rect.size.height,
    }
}
