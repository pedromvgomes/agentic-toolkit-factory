//! Shows what the daemon says about the inbox: the count beside the menu bar icon, and notifications.
//!
//! The daemon decides what notifies. Its texts come from GitHub, so here they are only ever shown.

use serde::Deserialize;
use tauri::{AppHandle, Manager};

use crate::{Shell, TRAY, WINDOW, show_window};

#[cfg_attr(target_os = "macos", path = "notifications/macos.rs")]
#[cfg_attr(not(target_os = "macos"), path = "notifications/none.rs")]
mod center;

pub use center::Center;

/// The page that lists everything that waits.
const EVERYTHING: &str = "/floor";

/// One line of the daemon's output after its address.
#[derive(Debug, Deserialize, PartialEq)]
#[serde(
    tag = "event",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Event {
    /// How many items wait.
    Count { count: u64 },
    /// A new item waits.
    Notify {
        id: String,
        type_label: String,
        title: String,
        reference: String,
        route: String,
    },
    /// So many new items wait, which do not notify one by one.
    Summary { count: u64 },
    /// The item waits no more.
    Remove { id: String },
    /// No daemon runs, so nothing is known to wait. The shell's own, as is `Switched`: no line of the
    /// daemon is read as either.
    #[serde(skip)]
    Down,
    /// The daemons from here on are in the other mode, so what was shown is not theirs.
    #[serde(skip)]
    Switched,
}

/// What macOS is given to show. One with the `id` of another takes its place.
#[derive(Debug, PartialEq)]
struct Notification {
    id: String,
    title: String,
    subtitle: String,
    body: String,
    /// The page a click opens.
    route: String,
}

/// Shows `event`, when the main thread gets to it. Without a `center` there is only the count.
pub fn show(app: &AppHandle, center: Option<Center>, event: Event) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || match event {
        Event::Count { count } => {
            show_count(&handle, count);
            // The daemon takes no summary away by its id.
            if count == 0
                && let Some(center) = center
            {
                center.clear();
            }
        }
        Event::Notify {
            id,
            type_label,
            title,
            reference,
            route,
        } => {
            if let Some(center) = center {
                center.add(&Notification {
                    id,
                    title: type_label,
                    subtitle: reference,
                    body: literal_body(&title),
                    route,
                });
            }
        }
        Event::Summary { count } => {
            if let Some(center) = center {
                center.add(&summary(count));
            }
        }
        Event::Remove { id } => {
            if let Some(center) = center {
                center.remove(&id);
            }
        }
        Event::Down => show_count(&handle, 0),
        Event::Switched => {
            if let Some(center) = center {
                center.clear();
            }
        }
    });
}

/// macOS reads a notification's body as a format string: `%%` shows one percent sign, and other
/// escapes are stripped.
fn literal_body(text: &str) -> String {
    text.replace('%', "%%")
}

fn show_count(app: &AppHandle, count: u64) {
    if let Some(tray) = app.tray_by_id(TRAY)
        && let Err(error) = tray.set_title(beside_the_icon(count))
    {
        eprintln!("the count could not be shown: {error}");
    }
}

fn beside_the_icon(count: u64) -> Option<String> {
    (count > 0).then(|| count.to_string())
}

fn summary(count: u64) -> Notification {
    Notification {
        id: "summary".to_owned(),
        title: match count {
            1 => "1 new item needs you".to_owned(),
            _ => format!("{count} new items need you"),
        },
        subtitle: String::new(),
        body: String::new(),
        route: EVERYTHING.to_owned(),
    }
}

/// Shows the window at `route`, or as it is when `route` is no page's address.
pub fn open(app: &AppHandle, route: &str) {
    let handle = app.clone();
    let route = is_page(route).then(|| route.to_owned());
    let _ = app.run_on_main_thread(move || {
        show_window(&handle);
        if let Some(route) = route {
            let due = handle.state::<Shell>().page.lock().unwrap().open(route);
            go(&handle, due);
        }
    });
}

/// To be called on the main thread each time the page has loaded.
pub fn page_loaded(app: &AppHandle) {
    let due = app.state::<Shell>().page.lock().unwrap().loaded();
    go(app, due);
}

fn go(app: &AppHandle, route: Option<String>) {
    if let (Some(route), Some(window)) = (route, app.get_webview_window(WINDOW))
        && let Err(error) = window.eval(script(&route))
    {
        eprintln!("the page could not be opened at {route}: {error}");
    }
}

/// The page's router follows the hash.
fn script(route: &str) -> String {
    format!("window.location.hash = {}", serde_json::json!(route))
}

/// Whether `route` matches `^/[a-z-]+$`.
fn is_page(route: &str) -> bool {
    route.strip_prefix('/').is_some_and(|name| {
        !name.is_empty() && name.bytes().all(|b| b == b'-' || b.is_ascii_lowercase())
    })
}

/// The page in the window. While it loads, a route would be lost, so it is kept until then.
#[derive(Default)]
pub struct Page {
    is_loaded: bool,
    route: Option<String>,
}

impl Page {
    /// The page loads again.
    pub fn reload(&mut self) {
        self.is_loaded = false;
    }

    /// Asks for `route`, and returns the one to go to now.
    fn open(&mut self, route: String) -> Option<String> {
        self.route = Some(route);
        self.due()
    }

    /// The page has loaded. Returns the route to go to now.
    fn loaded(&mut self) -> Option<String> {
        self.is_loaded = true;
        self.due()
    }

    fn due(&mut self) -> Option<String> {
        self.is_loaded.then(|| self.route.take()).flatten()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(line: &str) -> Option<Event> {
        serde_json::from_str(line).ok()
    }

    #[test]
    fn the_daemons_lines_are_read() {
        assert_eq!(
            read(r#"{"event":"count","count":18}"#),
            Some(Event::Count { count: 18 })
        );
        assert_eq!(
            read(
                r#"{"event":"notify","id":"a","typeLabel":"PR to merge","title":"\"</script>","reference":"o/r#1","route":"/merge"}"#
            ),
            Some(Event::Notify {
                id: "a".to_owned(),
                type_label: "PR to merge".to_owned(),
                title: "\"</script>".to_owned(),
                reference: "o/r#1".to_owned(),
                route: "/merge".to_owned(),
            })
        );
        assert_eq!(
            read(r#"{"event":"summary","count":5}"#),
            Some(Event::Summary { count: 5 })
        );
        assert_eq!(
            read(r#"{"event":"remove","id":"a"}"#),
            Some(Event::Remove { id: "a".to_owned() })
        );
        for line in [
            "",
            "no json",
            "{}",
            r#"{"event":"another"}"#,
            r#"{"event":"down"}"#,
            r#"{"event":"switched"}"#,
            r#"{"event":"count","count":-1}"#,
            r#"{"event":"notify","id":"a"}"#,
        ] {
            assert_eq!(read(line), None, "{line}");
        }
    }

    #[test]
    fn nothing_stands_beside_the_icon_when_nothing_waits() {
        assert_eq!(beside_the_icon(0), None);
        assert_eq!(beside_the_icon(18).as_deref(), Some("18"));
    }

    #[test]
    fn a_body_keeps_its_percent_signs() {
        assert_eq!(literal_body("100% of %s and %%"), "100%% of %%s and %%%%");
        assert_eq!(literal_body("no sign"), "no sign");
    }

    #[test]
    fn a_summary_says_how_many_and_opens_a_page() {
        assert_eq!(summary(1).title, "1 new item needs you");
        assert_eq!(summary(5).title, "5 new items need you");
        assert!(is_page(&summary(5).route));
    }

    #[test]
    fn only_a_pages_address_is_a_route() {
        for route in ["/floor", "/pull-requests"] {
            assert!(is_page(route), "{route}");
        }
        for route in [
            "", "/", "floor", "/Floor", "/floor/", "//floor", "/floor\n", "/a\"", "/flöor", "/a1",
        ] {
            assert!(!is_page(route), "{route:?}");
        }
        assert_eq!(script("/floor"), r#"window.location.hash = "/floor""#);
    }

    #[test]
    fn a_route_waits_until_the_page_has_loaded() {
        let route = |name: &str| Some(name.to_owned());
        let mut page = Page::default();
        assert_eq!(page.open("/merge".to_owned()), None);
        assert_eq!(page.open("/floor".to_owned()), None);
        assert_eq!(page.loaded(), route("/floor"));
        assert_eq!(page.open("/merge".to_owned()), route("/merge"));

        page.reload();
        assert_eq!(page.open("/backlog".to_owned()), None);
        assert_eq!(page.loaded(), route("/backlog"));
        page.reload();
        assert_eq!(page.loaded(), None);
    }
}
