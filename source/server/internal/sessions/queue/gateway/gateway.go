// Package gateway reaches what runs the sessions.
package gateway

import (
	"context"

	"github.com/pedromvgomes/agentic-toolkit-factory/source/server/internal/platform/sessionsapi"
)

// Run is the reference to a launched run.
type Run string

// Launcher launches the run of a session. It does not stop one: a running session is told to stop
// when it asks whether to go on.
type Launcher interface {
	// Launch starts a run of the kind of work, called name, that does what instructions say. An error
	// comes with no reference.
	Launch(ctx context.Context, kind sessionsapi.Type, name, instructions string) (Run, error)
}
