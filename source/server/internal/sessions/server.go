// Package sessions is the sessions service. It serves no operation of contracts/sessions-api: it
// answers its health probes and refuses every other request.
package sessions

import "github.com/pedromvgomes/agentic-toolkit-factory/source/server/internal/platform/closed"

// Server returns the service's server.
var Server = closed.Server
