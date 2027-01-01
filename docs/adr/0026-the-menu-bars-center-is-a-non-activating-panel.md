# The menu bar's center is a non-activating panel

A left click on the menu bar icon opens the notification center, the page `panel.html`, under the icon.
It takes the keyboard while the app in front stays in front, a full-screen one included, and Factory
stays behind or hidden. Only an `NSPanel` with the non-activating style does this. AppKit makes a panel
non-activating only when the style is there at its `init`, so the shell creates a new `NSPanel`, moves
into it the content view of a window that Tauri made, and never shows that window.

Showing Tauri's own window under the icon was rejected: a click on it activates Factory. Turning that
window into a panel, or giving it the style later, was rejected: it still activates the app unless the
private `_setPreventsActivation:` is called, which a macOS release may change without notice.

Consequences: the shell has AppKit code of its own for the panel, and Tauri's calls that show, place or
restyle a window do not reach the panel the page is in. Tests cover where the panel goes and when it is
open, and how macOS treats it is checked on a Mac
([the checks](../../source/app/README.md#checks-on-a-mac)).
