---
description: In the Mac app's web UI, open an address from an API answer with `useOpenGitHub`, never as a link's `href`.
---

# Open an address from an API answer with `useOpenGitHub`, never as an `href`

The webview's context menu can follow an `href`, which passes the host's check of the address.

## Applies to

Links to GitHub in `source/app/ui/src/`, in the window's page and the panel's.

## Example

`<Link as="button" type="button" onClick={...}>` calling `openGitHub(ref.url, back)`, never `<Link href={ref.url}>`.
