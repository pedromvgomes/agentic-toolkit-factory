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
	// Put keeps n under id and reports whether the notification under id is still to be delivered,
	// which it is until it is marked delivered or settled. The same content again changes nothing, and
	// other content under the id is notificationsapi.ErrIDConflict.
	Put(ctx context.Context, id string, n notificationsapi.Notification) (pending bool, err error)
	// MarkDelivered notes that the notification under id is sent. An unknown or delivered id succeeds.
	MarkDelivered(ctx context.Context, id string) error
	// Settle marks the notification under id as settled. An unknown or settled id succeeds.
	Settle(ctx context.Context, id string) error
	// Unsettled returns the notifications that are not settled, in the order they were put.
	Unsettled(ctx context.Context) ([]Kept, error)
}
