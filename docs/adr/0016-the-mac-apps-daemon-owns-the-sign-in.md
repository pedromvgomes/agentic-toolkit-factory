# The Mac app's daemon owns the sign-in and every call to the Worker

The macOS app is a web UI, a small native shell and a Go daemon. The daemon signs the maintainer in
through their normal browser, keeps the Google token in the Keychain and makes every call to the
Worker. The page asks the daemon and never holds the token; the shell draws the window, the menu bar
item and the notifications.

The daemon keeps watching with the window closed, so it needs the token anyway, and a Linux
container can run the same page against the same daemon without a native shell. A shell that owns
the token was rejected because Linux would need a stand-in copying its behaviour, and a page that
owns it because the token would sit where stored content is rendered.

Consequence: the daemon's local interface acts for the signed-in maintainer, so it has to admit only
the app.
