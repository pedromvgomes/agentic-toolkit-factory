// Package notificationsapi carries the notifications API contract as one OpenAPI document.
package notificationsapi

import _ "embed"

// Document is the bundled OpenAPI document, as JSON. `pnpm test` generates the file it embeds from
// openapi.yaml.
//
//go:embed openapi.bundle.json
var Document []byte
