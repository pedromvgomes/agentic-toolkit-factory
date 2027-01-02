// Package gateway reaches the phones that notifications are pushed to.
package gateway

import (
	"context"
	"errors"

	"github.com/pedromvgomes/agentic-toolkit-factory/source/server/internal/platform/notificationsapi"
)

// ErrUnregistered refuses a push to a token that reaches no phone, which no retry changes.
var ErrUnregistered = errors.New("the token reaches no phone")

// Pusher sends a push to a phone.
type Pusher interface {
	// Push sends the notification under id to the phone of token. A token that reaches no phone is
	// ErrUnregistered.
	Push(ctx context.Context, token, id string, n notificationsapi.Notification) error
}
