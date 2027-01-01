---
name: contract-lint-rules-only-run-on-bundle
kind: gotcha
description: The contract's custom Redocly rules check nothing on the unbundled openapi.yaml, which then looks clean.
anchors:
  - path: contracts/rest-api/rules.js
    blob: 265ed644faad
  - path: contracts/rest-api/package.json
    blob: d6800ea66076
confidence: verified
---

`deref` in `contracts/rest-api/rules.js:16-22` resolves only in-document `#/` refs. Path items in
`openapi.yaml` are external `$ref`s, so linting it directly reports none of the `contract/*` rules.
`npm test` bundles first and lints `openapi.bundle.json` (`contracts/rest-api/package.json:10`).
