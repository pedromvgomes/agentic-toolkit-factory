# The Android app is sideloaded from a toleo release

The Android app is a toleo module of its own. Its release carries an APK signed with the maintainer's
release key, which the maintainer installs on the phone from the GitHub Release. The app is for one
person's phone, so it needs no store listing, and Google Play testing was rejected for the developer
account and the uploads to Google it needs.

Consequences: updates are not automatic unless a tool on the phone watches the releases. The release key
identifies the app both to Android and to Google sign-in: without it a new build cannot be installed
over the old one, and the sign-in's OAuth client names its fingerprint.
