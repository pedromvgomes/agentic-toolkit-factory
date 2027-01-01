// Package githubsync is the github-sync service. No contract declares an operation of it, so it
// answers its health probes and refuses every other request.
package githubsync

import "github.com/pedromvgomes/agentic-toolkit-factory/source/server/internal/platform/closed"

// Server returns the service's server.
var Server = closed.Server
