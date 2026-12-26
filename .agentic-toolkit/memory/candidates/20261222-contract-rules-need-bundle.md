---
about: "The contract's custom Redocly rules check nothing on the unbundled openapi.yaml"
saw: ["contracts/rest-api/rules.js"]
---

`deref` in `contracts/rest-api/rules.js` follows only `#/` refs, so linting `openapi.yaml`
directly (every path item is an external `$ref`) reports none of the `contract/*` rules and
looks clean. `npm test` bundles first and lints `openapi.bundle.json`
(`contracts/rest-api/package.json`).
