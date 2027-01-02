// Package notificationsapi is the notifications API of contracts/notifications-api: its interface, the
// client of it and a stand-in server of it.
package notificationsapi

import (
	"context"
	"net/http"
	"net/url"

	"github.com/pedromvgomes/agentic-toolkit-factory/source/server/internal/platform/contractclient"
)

// ErrIDConflict refuses a notification sent under an id that holds other content.
const ErrIDConflict = contractclient.Code("id_conflict")

// Kind is the kind of notification that the maintainer turns on or off. The empty Kind is that of an
// inbox item of no kind, which always notifies.
type Kind string

// The kinds of notification.
const (
	SessionQuestions Kind = "session_questions"
	StoppedItems     Kind = "stopped_items"
	PullRequests     Kind = "pull_requests"
	ReadyToMerge     Kind = "ready_to_merge"
)

// Notification is what the apps show, and what opening it shows.
type Notification struct {
	Kind      Kind   `json:"kind,omitempty"`
	TypeLabel string `json:"typeLabel"`
	Title     string `json:"title"`
	ItemID    string `json:"itemId"`
}

// Notifications is what the api and sessions services ask of the notifications service.
type Notifications interface {
	// Send keeps n under id, which starts with its sender's name, "api-" or "sessions-". The same content
	// again delivers nothing more, and other content under the id is ErrIDConflict.
	// n.Title is the text the notification shows: the sender shortens a longer text to 512 characters before
	// sending, and a longer title is a 400 that no retry changes.
	Send(ctx context.Context, id string, n Notification) error
	// Settle takes the notification away from the apps. An unknown id succeeds.
	Settle(ctx context.Context, id string) error
	// Signal tells open apps to read again.
	Signal(ctx context.Context) error
}

const notificationsPath = "/factory/v1/notifications"

// Client is the Notifications of a notifications service.
type Client struct{ service contractclient.Client }

var _ Notifications = Client{}

// NewClient returns the client of the service at base, which sends through client.
func NewClient(base string, client *http.Client) Client {
	return Client{contractclient.New(base, client)}
}

// Send implements Notifications.
func (c Client) Send(ctx context.Context, id string, n Notification) error {
	return c.service.Do(ctx, http.MethodPut, path(id), n, http.StatusNoContent, nil)
}

// Settle implements Notifications.
func (c Client) Settle(ctx context.Context, id string) error {
	return c.service.Do(ctx, http.MethodDelete, path(id), nil, http.StatusNoContent, nil)
}

// Signal implements Notifications.
func (c Client) Signal(ctx context.Context) error {
	return c.service.Do(ctx, http.MethodPost, notificationsPath, nil, http.StatusNoContent, nil)
}

func path(id string) string { return notificationsPath + "/" + url.PathEscape(id) }
