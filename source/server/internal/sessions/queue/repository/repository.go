// Package repository keeps the sessions and what is still to be told of them.
package repository

import (
	"context"

	"github.com/pedromvgomes/agentic-toolkit-factory/source/server/internal/platform/contractclient"
	"github.com/pedromvgomes/agentic-toolkit-factory/source/server/internal/platform/notificationsapi"
	"github.com/pedromvgomes/agentic-toolkit-factory/source/server/internal/platform/sessionsapi"
)

// ErrNotInStatus refuses the move of a session that is not in the status it is to be moved from.
const ErrNotInStatus = contractclient.Code("session_not_in_status")

// Record is a session as it is kept. Its Queue is nil: the place of a queued session is worked out
// from the queued ones when it is read.
type Record struct {
	sessionsapi.SessionDetail
	Instructions string
}

// Sessions is the store of sessions.
type Sessions interface {
	// Add keeps s as a queued session under id. The same content again changes nothing, whatever has
	// become of the session, and other content under the id is sessionsapi.ErrIDConflict. Either way
	// without an error, it returns the session as it is.
	Add(ctx context.Context, id string, s sessionsapi.NewSession) (Record, error)
	// Remove takes out a session that has not started, and is sessionsapi.ErrStarted for one that has.
	// An unknown id succeeds, and a removed id can be added again.
	Remove(ctx context.Context, id string) error
	// Get returns one session, or sessionsapi.ErrNotFound.
	Get(ctx context.Context, id string) (Record, error)
	// List returns the sessions in any of statuses, or all of them when none is named, the latest
	// queued first and, of those queued at once, the greatest id first.
	List(ctx context.Context, statuses ...sessionsapi.Status) ([]Record, error)
	// Move takes the session from one status to another in one step, noting when it first runs and
	// when it ends. One that is not in from is ErrNotInStatus and stays as it is, and an unknown id is
	// sessionsapi.ErrNotFound. The messages are put in the outbox in the same step as the move, and
	// none of them when the move is refused.
	Move(ctx context.Context, id string, from, to sessionsapi.Status, messages ...Message) error
}

// Message is what the notifications service is still to be told: to send Notification under ID, or,
// when Notification is nil, that the notification under ID is settled.
type Message struct {
	ID           string
	Notification *notificationsapi.Notification
}

// Entry is a message in the outbox.
type Entry struct {
	// Number names the entry, since a notification and its settlement share an ID.
	Number  int
	Message Message
}

// Outbox holds messages until they are delivered.
type Outbox interface {
	// AddMessage puts m in the outbox.
	AddMessage(ctx context.Context, m Message) error
	// Pending returns the entries that are not delivered, in the order they were added.
	Pending(ctx context.Context) ([]Entry, error)
	// MarkDelivered takes the entry out of the pending ones. An unknown or delivered number succeeds.
	MarkDelivered(ctx context.Context, number int) error
}
