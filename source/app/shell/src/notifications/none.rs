//! Notifications are macOS's. Elsewhere, where the app is only built and tested, nothing shows them.

use super::Notification;

#[derive(Clone, Copy)]
pub struct Center;

impl Center {
    pub fn start(_opened: impl Fn(&str) + Send + Sync + 'static) -> Self {
        Self
    }

    pub(super) fn add(self, _notification: &Notification) {}

    pub(super) fn remove(self, _id: &str) {}

    pub(super) fn clear(self) {}
}
