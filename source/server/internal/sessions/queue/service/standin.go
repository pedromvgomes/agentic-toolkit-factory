package service

import (
	"context"
	"maps"
	"sync"

	"github.com/pedromvgomes/agentic-toolkit-factory/source/server/internal/platform/sessionsapi"
)

// StandIn is a Lifecycle that launches nothing. It holds only the status of each session.
type StandIn struct {
	mu       sync.Mutex
	statuses map[string]sessionsapi.Status
}

var _ Lifecycle = (*StandIn)(nil)

// NewStandIn returns a stand-in that holds the sessions of statuses.
func NewStandIn(statuses map[string]sessionsapi.Status) *StandIn {
	s := &StandIn{statuses: map[string]sessionsapi.Status{}}
	maps.Copy(s.statuses, statuses)
	return s
}

// Status returns the status of the session of id, and whether there is such a session.
func (s *StandIn) Status(id string) (sessionsapi.Status, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	status, known := s.statuses[id]
	return status, known
}

// Start implements Lifecycle.
func (s *StandIn) Start(_ context.Context, id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	status, known := s.statuses[id]
	if !known {
		return sessionsapi.ErrNotFound
	}
	if status != sessionsapi.Queued {
		return ErrNotQueued
	}
	s.statuses[id] = sessionsapi.Running
	return nil
}

// Cancel implements Lifecycle.
func (s *StandIn) Cancel(_ context.Context, id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	status, known := s.statuses[id]
	if !known {
		return sessionsapi.ErrNotFound
	}
	switch status {
	case sessionsapi.Queued, sessionsapi.Running, sessionsapi.Waiting, sessionsapi.Paused:
		s.statuses[id] = sessionsapi.Cancelled
	}
	return nil
}
