//! The panel a click on the menu bar icon opens: the page `panel.html`, under the icon.

use std::time::{Duration, Instant};

use tauri::tray::MouseButton;
use tauri::webview::PageLoadEvent;
use tauri::{AppHandle, Manager, WebviewWindowBuilder};

use crate::{Shell, theme};

#[cfg_attr(target_os = "macos", path = "panel/macos.rs")]
#[cfg_attr(not(target_os = "macos"), path = "panel/none.rs")]
mod native;

/// The panel's label, which `capabilities/panel.json` names too.
pub const PANEL: &str = "panel";

/// The page reads everything again on this event, `shownEvent` in the page's `panel.tsx`. The flag is for
/// a page that does not listen yet, which reads when it mounts.
const SHOWN: &str =
    "window.factoryPanelShown = true; window.dispatchEvent(new Event('factory:panel-shown'))";

/// The page drops what it holds on this event, `hiddenEvent` in the page's `panel.tsx`.
const HIDDEN: &str =
    "window.factoryPanelShown = false; window.dispatchEvent(new Event('factory:panel-hidden'))";

/// A press on the icon this soon after the panel lost the focus is the one that took the focus.
const ONE_PRESS: Duration = Duration::from_millis(300);

/// Makes the panel, hidden. To be called on the main thread, as `pressed` is.
pub fn make(app: &AppHandle) -> tauri::Result<()> {
    let appearance = app.state::<Shell>().settings.lock().unwrap().appearance;
    let window = WebviewWindowBuilder::from_config(app, &app.config().app.windows[1])?
        .theme(theme(appearance))
        // Tauri's debug builds have the inspector unless it is switched off.
        .devtools(cfg!(feature = "inspector"))
        // A page reads nothing until it is told that the panel is open, and a page that loads while it
        // is open has not been told.
        .on_page_load(|window, load| {
            if load.event() == PageLoadEvent::Finished
                && with_openness(window.app_handle(), |openness| openness.is_open())
                && let Err(error) = window.eval(SHOWN)
            {
                eprintln!("the panel's page could not be told that it is open: {error}");
            }
        })
        .build()?;
    let handle = app.clone();
    native::make(&window, move || {
        if with_openness(&handle, |openness| openness.lose_focus(Instant::now())) {
            order_out(&handle);
        }
    })
}

/// The icon is pressed. The left button opens the panel or closes it, and any other closes it.
pub fn pressed(app: &AppHandle, button: MouseButton) {
    let Some(window) = app.get_webview_window(PANEL) else {
        return;
    };
    if button != MouseButton::Left || !with_openness(app, |openness| openness.press(Instant::now()))
    {
        hide(app);
        return;
    }
    if let Err(error) = native::show(&window).and_then(|()| window.eval(SHOWN)) {
        eprintln!("the panel could not be shown: {error}");
    }
}

/// Closes the panel, when the main thread gets to it.
pub fn hide(app: &AppHandle) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        with_openness(&handle, Openness::close);
        order_out(&handle);
    });
}

fn order_out(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(PANEL)
        && let Err(error) = window.eval(HIDDEN).and(native::hide(&window))
    {
        eprintln!("the panel could not be closed: {error}");
    }
}

/// It is unlocked again before macOS is told to show or hide the panel, because the panel loses the
/// focus during that call.
fn with_openness<T>(app: &AppHandle, work: impl FnOnce(&mut Openness) -> T) -> T {
    work(&mut app.state::<Shell>().panel.lock().unwrap())
}

/// Whether the panel is open. The press on the icon that takes the focus from the panel, and so
/// closes it, must not open it again.
#[derive(Default)]
pub struct Openness {
    is_open: bool,
    lost_focus: Option<Instant>,
}

impl Openness {
    /// The icon is pressed. Returns whether the panel is open from here on.
    fn press(&mut self, now: Instant) -> bool {
        let closed_it = self
            .lost_focus
            .take()
            .is_some_and(|lost| now.duration_since(lost) < ONE_PRESS);
        self.is_open = !self.is_open && !closed_it;
        self.is_open
    }

    /// The panel is no more where the keys go. Returns whether that closes it.
    fn lose_focus(&mut self, now: Instant) -> bool {
        let closes = self.is_open;
        if closes {
            self.is_open = false;
            self.lost_focus = Some(now);
        }
        closes
    }

    fn close(&mut self) {
        self.is_open = false;
    }

    fn is_open(&self) -> bool {
        self.is_open
    }
}

/// A rectangle as AppKit has them: in points, from the bottom left corner.
#[cfg(any(target_os = "macos", test))]
#[derive(Clone, Copy, Debug, PartialEq)]
struct Rect {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

/// Where the panel opens: centred under `icon`, or at the top right without one, and inside `screen`,
/// the part of the icon's screen that the menu bar and the Dock leave free.
#[cfg(any(target_os = "macos", test))]
fn place(icon: Option<Rect>, screen: Rect) -> Rect {
    const WIDTH: f64 = 440.0;
    const HEIGHT: f64 = 640.0;
    const GAP: f64 = 8.0;
    let right = screen.x + screen.width - WIDTH - GAP;
    let left = screen.x + GAP;
    let x = icon.map_or(right, |icon| icon.x + (icon.width - WIDTH) / 2.0);
    let screen_top = screen.y + screen.height;
    // Over a full-screen app the free part reaches under the menu bar.
    let top = icon.map_or(screen_top, |icon| icon.y.min(screen_top)) - GAP;
    let height = HEIGHT.min(top - screen.y - GAP);
    Rect {
        x: x.min(right).max(left),
        y: top - height,
        width: WIDTH,
        height,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SCREEN: Rect = Rect {
        x: 0.0,
        y: 70.0,
        width: 1440.0,
        height: 805.0,
    };

    fn icon(x: f64, y: f64) -> Option<Rect> {
        Some(Rect {
            x,
            y,
            width: 40.0,
            height: 25.0,
        })
    }

    fn panel(x: f64, y: f64, height: f64) -> Rect {
        Rect {
            x,
            y,
            width: 440.0,
            height,
        }
    }

    #[test]
    fn the_panel_opens_centred_under_the_icon() {
        assert_eq!(
            place(icon(900.0, 875.0), SCREEN),
            panel(700.0, 227.0, 640.0)
        );
    }

    #[test]
    fn the_panel_stays_on_the_icons_screen() {
        assert_eq!(place(icon(1390.0, 875.0), SCREEN).x, 992.0);
        assert_eq!(place(icon(10.0, 875.0), SCREEN).x, 8.0);
        let left_of_it = Rect {
            x: -1920.0,
            y: 200.0,
            width: 1920.0,
            height: 1055.0,
        };
        assert_eq!(
            place(icon(-60.0, 1255.0), left_of_it),
            panel(-448.0, 607.0, 640.0)
        );
        let low = Rect {
            height: 500.0,
            ..SCREEN
        };
        assert_eq!(place(icon(900.0, 570.0), low), panel(700.0, 78.0, 484.0));
    }

    #[test]
    fn the_panel_is_under_the_menu_bar_that_covers_a_full_screen_app() {
        let whole = Rect {
            x: 0.0,
            y: 0.0,
            width: 1440.0,
            height: 900.0,
        };
        assert_eq!(place(icon(900.0, 875.0), whole), panel(700.0, 227.0, 640.0));
    }

    #[test]
    fn without_an_icon_the_panel_opens_at_the_top_right() {
        assert_eq!(place(None, SCREEN), panel(992.0, 227.0, 640.0));
    }

    #[test]
    fn a_press_on_the_icon_opens_the_panel_and_the_next_closes_it() {
        let now = Instant::now();
        let mut openness = Openness::default();
        assert!(!openness.is_open());
        assert!(openness.press(now));
        assert!(openness.is_open());
        assert!(!openness.press(now));
        assert!(openness.press(now));
        openness.close();
        assert!(!openness.is_open());
        assert!(openness.press(now));
    }

    #[test]
    fn the_press_that_takes_the_focus_does_not_open_the_panel_again() {
        let now = Instant::now();
        let mut openness = Openness::default();
        openness.press(now);
        assert!(openness.lose_focus(now));
        assert!(!openness.press(now + Duration::from_millis(20)));
        assert!(openness.press(now + Duration::from_millis(40)));
    }

    #[test]
    fn a_press_after_a_click_elsewhere_opens_the_panel() {
        let now = Instant::now();
        let mut openness = Openness::default();
        openness.press(now);
        assert!(openness.lose_focus(now));
        assert!(openness.press(now + ONE_PRESS));
    }

    #[test]
    fn a_closed_panel_loses_no_focus() {
        let now = Instant::now();
        let mut openness = Openness::default();
        openness.press(now);
        openness.close();
        assert!(!openness.lose_focus(now));
        assert!(openness.press(now));
    }
}
