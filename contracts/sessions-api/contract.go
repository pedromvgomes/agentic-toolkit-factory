// Package sessionsapi carries the sessions API contract as one OpenAPI document.
package sessionsapi

import _ "embed"

// Document is the bundled OpenAPI document, as JSON. `pnpm test` generates the file it embeds from
// openapi.yaml.
//
//go:embed openapi.bundle.json
var Document []byte
