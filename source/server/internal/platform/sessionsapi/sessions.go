// Package sessionsapi is the sessions API of contracts/sessions-api: its interface, the client of it
// and a stand-in server of it.
package sessionsapi

import (
	"context"
	"net/http"
	"net/url"

	"github.com/pedromvgomes/agentic-toolkit-factory/source/server/internal/platform/contractclient"
)

// The refusals of the contract.
const (
	// ErrIDConflict refuses a session added under an id that holds other content.
	ErrIDConflict = contractclient.Code("id_conflict")
	// ErrStarted refuses the removal of a session that has started.
	ErrStarted = contractclient.Code("session_started")
	// ErrNotFound refuses the read of a session of which no record is kept.
	ErrNotFound = contractclient.Code("session_not_found")
)

// Sessions is what the api service asks of the sessions service.
type Sessions interface {
	// Add queues s under id. The same content again answers with the session as it is, and other content
	// under the id is ErrIDConflict.
	Add(ctx context.Context, id string, s NewSession) (SessionDetail, error)
	// Remove takes out a session that has not started, and is ErrStarted for one that has. An unknown id
	// succeeds.
	Remove(ctx context.Context, id string) error
	// List returns a page of sessions, the latest queued first.
	List(ctx context.Context, query ListQuery) (Page, error)
	// Get returns one session, or ErrNotFound.
	Get(ctx context.Context, id string) (SessionDetail, error)
}

const sessionsPath = "/factory/v1/sessions"

// Client is the Sessions of a sessions service.
type Client struct{ service contractclient.Client }

var _ Sessions = Client{}

// NewClient returns the client of the service at base, which sends through client.
func NewClient(base string, client *http.Client) Client {
	return Client{contractclient.New(base, client)}
}

// Add implements Sessions.
func (c Client) Add(ctx context.Context, id string, s NewSession) (SessionDetail, error) {
	if s.References == nil {
		s.References = []string{} // the contract takes no null
	}
	var added SessionDetail
	err := c.service.Do(ctx, http.MethodPut, path(id), s, http.StatusOK, &added)
	return added, err
}

// Remove implements Sessions.
func (c Client) Remove(ctx context.Context, id string) error {
	return c.service.Do(ctx, http.MethodDelete, path(id), nil, http.StatusNoContent, nil)
}

// List implements Sessions.
func (c Client) List(ctx context.Context, query ListQuery) (Page, error) {
	values := url.Values{}
	for _, status := range query.Statuses {
		values.Add("status", string(status))
	}
	if query.Cursor != "" {
		values.Set("cursor", query.Cursor)
	}
	target := sessionsPath
	if len(values) > 0 {
		target += "?" + values.Encode()
	}
	var page Page
	err := c.service.Do(ctx, http.MethodGet, target, nil, http.StatusOK, &page)
	return page, err
}

// Get implements Sessions.
func (c Client) Get(ctx context.Context, id string) (SessionDetail, error) {
	var session SessionDetail
	err := c.service.Do(ctx, http.MethodGet, path(id), nil, http.StatusOK, &session)
	return session, err
}

func path(id string) string { return sessionsPath + "/" + url.PathEscape(id) }
