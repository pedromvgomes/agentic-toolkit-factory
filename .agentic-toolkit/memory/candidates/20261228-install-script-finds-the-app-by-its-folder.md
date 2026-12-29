---
about: "Why the Mac app's install script finds the running app by its install folder, not by the path text or the bundle"
saw:
  - source/app/install.sh
  - source/app/install_test.sh
---

`app_pids` in `source/app/install.sh` compares the folder of each process's executable with the install
folder through `-ef`. Two simpler ways miss a running app, which is then replaced while it runs:
comparing the path as text misses a folder reached through a link or in another letter case, and
comparing the bundle itself misses an app whose bundle was deleted while it runs. `wait_for_app_to_end`
answers "cannot tell" apart from "ended", so a failing `ps` never counts as ended.
`source/app/install_test.sh` covers each case, the letter case on a Mac only.
