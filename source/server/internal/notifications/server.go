// Package notifications is the notifications service. Its program serves no operation, so it answers
// its health probes and refuses every other request.
package notifications

import "github.com/pedromvgomes/agentic-toolkit-factory/source/server/internal/platform/closed"

// Server returns the service's server.
var Server = closed.Server
