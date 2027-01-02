// Package service starts and cancels sessions.
package service

import (
	"context"

	"github.com/pedromvgomes/agentic-toolkit-factory/source/server/internal/platform/contractclient"
)

// ErrNotQueued refuses the start of a session that is not queued.
const ErrNotQueued = contractclient.Code("session_not_queued")

// Lifecycle starts and cancels sessions. An unknown id is sessionsapi.ErrNotFound to both.
type Lifecycle interface {
	// Start sets a queued session running, and is ErrNotQueued for any other.
	Start(ctx context.Context, id string) error
	// Cancel ends a session that has not ended, and does nothing to one that has.
	Cancel(ctx context.Context, id string) error
}
