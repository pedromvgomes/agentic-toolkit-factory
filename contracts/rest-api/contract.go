// Package restapi carries the REST API contract as one OpenAPI document.
package restapi

import _ "embed"

// Document is the bundled OpenAPI document, as JSON. `npm test` generates the file it embeds from
// openapi.yaml.
//
//go:embed openapi.bundle.json
var Document []byte
