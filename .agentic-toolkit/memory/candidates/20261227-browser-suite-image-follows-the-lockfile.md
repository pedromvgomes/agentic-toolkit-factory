---
about: "Why the web UI's browser suite names Playwright's image by version tag and runs it isolated, not by digest"
saw:
  - .github/workflows/ci-test.yml
  - docs/THREAT_MODEL.md
---

The `app-ui-browser` job in `.github/workflows/ci-test.yml` reads the image's version from
`source/app/ui/package-lock.json`. An image and an `@playwright/test` of different versions do not work
together, so an image pinned by digest turns every Dependabot update of `@playwright/test` red until a
person edits the workflow. The owner rejected that. The moving tag is held instead by isolation: no
network, no credential, `source/` read-only, and only regular PNG files are collected afterwards. The
accepted risk is in `docs/THREAT_MODEL.md`.
