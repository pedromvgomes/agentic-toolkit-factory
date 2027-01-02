package gateway

import (
	"context"
	"slices"
	"sync"

	"github.com/pedromvgomes/agentic-toolkit-factory/source/server/internal/platform/notificationsapi"
)

// Pushed is a push that reached a phone.
type Pushed struct {
	Token, ID    string
	Notification notificationsapi.Notification
}

// StandIn is a Pusher that reaches no phone, and records what it would send. It reaches the tokens
// that are registered with it and refuses every other.
type StandIn struct {
	mu     sync.Mutex
	tokens map[string]bool
	pushed []Pushed
}

var _ Pusher = (*StandIn)(nil)

// NewStandIn returns a stand-in that reaches the phones of tokens.
func NewStandIn(tokens ...string) *StandIn {
	s := &StandIn{tokens: map[string]bool{}}
	for _, token := range tokens {
		s.tokens[token] = true
	}
	return s
}

// Unregister makes the token reach no phone, as when the app is removed from it.
func (s *StandIn) Unregister(token string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.tokens, token)
}

// Push implements Pusher.
func (s *StandIn) Push(_ context.Context, token, id string, n notificationsapi.Notification) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.tokens[token] {
		return ErrUnregistered
	}
	s.pushed = append(s.pushed, Pushed{Token: token, ID: id, Notification: n})
	return nil
}

// Pushed returns what reached a phone, in the order it was sent.
func (s *StandIn) Pushed() []Pushed {
	s.mu.Lock()
	defer s.mu.Unlock()
	return slices.Clone(s.pushed)
}
