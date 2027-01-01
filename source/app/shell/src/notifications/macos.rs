//! The notification center of macOS.

use block2::{DynBlock, RcBlock};
use objc2::rc::Retained;
use objc2::runtime::{Bool, NSObject, NSObjectProtocol, ProtocolObject};
use objc2::{AnyThread, DefinedClass, define_class, msg_send};
use objc2_foundation::{NSArray, NSError, NSString};
use objc2_user_notifications::{
    UNAuthorizationOptions, UNMutableNotificationContent, UNNotification,
    UNNotificationPresentationOptions, UNNotificationRequest, UNNotificationResponse,
    UNUserNotificationCenter, UNUserNotificationCenterDelegate,
};

use super::Notification;

/// Stands for the center, which only `start` reaches first.
#[derive(Clone, Copy)]
pub struct Center(());

impl Center {
    /// Asks for the permission to notify, which macOS puts to the user once. `opened` gets the route of
    /// each notification that is clicked, on any thread. The app must be in a bundle, because macOS
    /// aborts a program without one. It must be called before the app has finished launching, or the
    /// click that started the app is lost.
    pub fn start(opened: impl Fn(&str) + Send + Sync + 'static) -> Self {
        let center = UNUserNotificationCenter::currentNotificationCenter();
        let delegate = Delegate::new(Box::new(opened));
        center.setDelegate(Some(ProtocolObject::from_ref(&*delegate)));
        // The center does not keep its delegate, which has to last as long as the app.
        std::mem::forget(delegate);
        let answered = RcBlock::new(|_granted: Bool, error: *mut NSError| {
            // SAFETY: macOS passes null or an error that lives for the call.
            if let Some(error) = unsafe { error.as_ref() } {
                eprintln!("notifications are off: {}", error.localizedDescription());
            }
        });
        center.requestAuthorizationWithOptions_completionHandler(
            UNAuthorizationOptions::Alert,
            &answered,
        );
        Self(())
    }

    /// Without the permission macOS drops it.
    pub(super) fn add(self, notification: &Notification) {
        let content = UNMutableNotificationContent::new();
        content.setTitle(&NSString::from_str(&notification.title));
        content.setSubtitle(&NSString::from_str(&notification.subtitle));
        content.setBody(&NSString::from_str(&notification.body));
        content.setTargetContentIdentifier(Some(&NSString::from_str(&notification.route)));
        let request = UNNotificationRequest::requestWithIdentifier_content_trigger(
            &NSString::from_str(&notification.id),
            &content,
            None,
        );
        UNUserNotificationCenter::currentNotificationCenter()
            .addNotificationRequest_withCompletionHandler(&request, None);
    }

    pub(super) fn remove(self, id: &str) {
        let center = UNUserNotificationCenter::currentNotificationCenter();
        let ids = NSArray::from_retained_slice(&[NSString::from_str(id)]);
        center.removePendingNotificationRequestsWithIdentifiers(&ids);
        center.removeDeliveredNotificationsWithIdentifiers(&ids);
    }

    pub(super) fn clear(self) {
        let center = UNUserNotificationCenter::currentNotificationCenter();
        center.removeAllPendingNotificationRequests();
        center.removeAllDeliveredNotifications();
    }
}

define_class!(
    // SAFETY: NSObject asks nothing of its subclasses, and `Delegate` does not implement `Drop`.
    #[unsafe(super(NSObject))]
    #[ivars = Box<dyn Fn(&str) + Send + Sync>]
    struct Delegate;

    // SAFETY: NSObjectProtocol asks for nothing.
    unsafe impl NSObjectProtocol for Delegate {}

    // SAFETY: the methods have the types the protocol gives them, and call their handler once.
    unsafe impl UNUserNotificationCenterDelegate for Delegate {
        /// Without this, nothing shows while the app is in front.
        #[unsafe(method(userNotificationCenter:willPresentNotification:withCompletionHandler:))]
        fn will_present(
            &self,
            _center: &UNUserNotificationCenter,
            _notification: &UNNotification,
            answer: &DynBlock<dyn Fn(UNNotificationPresentationOptions)>,
        ) {
            answer.call((UNNotificationPresentationOptions::Banner
                | UNNotificationPresentationOptions::List,));
        }

        #[unsafe(method(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:))]
        fn did_receive(
            &self,
            _center: &UNUserNotificationCenter,
            response: &UNNotificationResponse,
            done: &DynBlock<dyn Fn()>,
        ) {
            let content = response.notification().request().content();
            let route = content.targetContentIdentifier();
            (self.ivars())(&route.map(|route| route.to_string()).unwrap_or_default());
            done.call(());
        }
    }
);

impl Delegate {
    fn new(opened: Box<dyn Fn(&str) + Send + Sync>) -> Retained<Self> {
        let this = Self::alloc().set_ivars(opened);
        // SAFETY: NSObject's `init` takes nothing and returns the object.
        unsafe { msg_send![super(this), init] }
    }
}
