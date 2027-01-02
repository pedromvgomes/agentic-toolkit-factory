// Package repository keeps the notifications that are delivered to the apps.
package repository

import (
	"context"

	"github.com/pedromvgomes/agentic-toolkit-factory/source/server/internal/platform/notificationsapi"
)

// Kept is a notification under the id its sender chose.
type Kept struct {
	ID           string
	Notification notificationsapi.Notification
}

// Notifications is the store of notifications.
type Notifications interface {
	// Put keeps n under id and reports whether the id was new, which is when n is to be delivered. The
	// same content again changes nothing, even once settled, and other content under the id is
	// notificationsapi.ErrIDConflict.
	Put(ctx context.Context, id string, n notificationsapi.Notification) (added bool, err error)
	// Settle marks the notification under id as settled. An unknown or settled id succeeds.
	Settle(ctx context.Context, id string) error
	// Unsettled returns the notifications that are not settled, in the order they were put.
	Unsettled(ctx context.Context) ([]Kept, error)
}
