package repository

import (
	"context"
	"slices"
	"sync"

	"github.com/pedromvgomes/agentic-toolkit-factory/source/server/internal/platform/notificationsapi"
)

// StandIn is the Notifications of memory.
type StandIn struct {
	mu      sync.Mutex
	kept    []Kept
	settled map[string]bool
}

var _ Notifications = (*StandIn)(nil)

// NewStandIn returns a stand-in that holds nothing.
func NewStandIn() *StandIn { return &StandIn{settled: map[string]bool{}} }

// Put implements Notifications.
func (s *StandIn) Put(_ context.Context, id string, n notificationsapi.Notification) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if i := slices.IndexFunc(s.kept, func(k Kept) bool { return k.ID == id }); i >= 0 {
		if s.kept[i].Notification != n {
			return false, notificationsapi.ErrIDConflict
		}
		return false, nil
	}
	s.kept = append(s.kept, Kept{ID: id, Notification: n})
	return true, nil
}

// Settle implements Notifications.
func (s *StandIn) Settle(_ context.Context, id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	// An id that is settled before it is put stays unsettled once put.
	if slices.ContainsFunc(s.kept, func(k Kept) bool { return k.ID == id }) {
		s.settled[id] = true
	}
	return nil
}

// Unsettled implements Notifications.
func (s *StandIn) Unsettled(context.Context) ([]Kept, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return slices.DeleteFunc(slices.Clone(s.kept), func(k Kept) bool { return s.settled[k.ID] }), nil
}
