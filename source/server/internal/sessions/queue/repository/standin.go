package repository

import (
	"cmp"
	"context"
	"reflect"
	"slices"
	"sync"
	"time"

	"github.com/pedromvgomes/agentic-toolkit-factory/source/server/internal/platform/sessionsapi"
)

// StandIn is the Sessions and the Outbox of memory.
type StandIn struct {
	mu      sync.Mutex
	held    map[string]*held
	pending []Entry
	number  int
}

type held struct {
	added  sessionsapi.NewSession
	record Record
}

var (
	_ Sessions = (*StandIn)(nil)
	_ Outbox   = (*StandIn)(nil)
)

// NewStandIn returns a stand-in that holds nothing.
func NewStandIn() *StandIn { return &StandIn{held: map[string]*held{}} }

// Add implements Sessions.
func (s *StandIn) Add(_ context.Context, id string, added sessionsapi.NewSession) (Record, error) {
	added.References = append([]string{}, added.References...) // no references and an empty list are the same content
	added.Item, added.Feature = clone(added.Item), clone(added.Feature)
	s.mu.Lock()
	defer s.mu.Unlock()
	h, known := s.held[id]
	if !known {
		h = &held{added: added, record: Record{
			SessionDetail: sessionsapi.SessionDetail{
				Session: sessionsapi.Session{
					ID: id, Type: added.Type, Name: added.Name, References: added.References,
					Item: added.Item, Feature: added.Feature, Status: sessionsapi.Queued, QueuedAt: time.Now().UTC(),
				},
				Questions: []sessionsapi.Question{},
			},
			Instructions: added.Instructions,
		}}
		s.held[id] = h
	} else if !reflect.DeepEqual(h.added, added) {
		return Record{}, sessionsapi.ErrIDConflict
	}
	return h.copy(), nil
}

// Remove implements Sessions.
func (s *StandIn) Remove(_ context.Context, id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if h, known := s.held[id]; known {
		// A session cancelled while queued has not started.
		status := h.record.Status
		if h.record.StartedAt != nil || status != sessionsapi.Queued && status != sessionsapi.Cancelled {
			return sessionsapi.ErrStarted
		}
		delete(s.held, id)
	}
	return nil
}

// Get implements Sessions.
func (s *StandIn) Get(_ context.Context, id string) (Record, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	h, known := s.held[id]
	if !known {
		return Record{}, sessionsapi.ErrNotFound
	}
	return h.copy(), nil
}

// List implements Sessions.
func (s *StandIn) List(_ context.Context, statuses ...sessionsapi.Status) ([]Record, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	records := []Record{}
	for _, h := range s.held {
		if len(statuses) == 0 || slices.Contains(statuses, h.record.Status) {
			records = append(records, h.copy())
		}
	}
	slices.SortFunc(records, func(a, b Record) int {
		return cmp.Or(b.QueuedAt.Compare(a.QueuedAt), cmp.Compare(b.ID, a.ID))
	})
	return records, nil
}

// Move implements Sessions.
func (s *StandIn) Move(_ context.Context, id string, from, to sessionsapi.Status, messages ...Message) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	h, known := s.held[id]
	if !known {
		return sessionsapi.ErrNotFound
	}
	if h.record.Status != from {
		return ErrNotInStatus
	}
	h.record.Status = to
	now := time.Now().UTC()
	switch to {
	case sessionsapi.Running:
		if h.record.StartedAt == nil {
			h.record.StartedAt = &now
		}
	case sessionsapi.Succeeded, sessionsapi.Failed, sessionsapi.Blocked, sessionsapi.Lost, sessionsapi.Cancelled:
		h.record.EndedAt = &now
	}
	s.add(messages...)
	return nil
}

// AddMessage implements Outbox.
func (s *StandIn) AddMessage(_ context.Context, m Message) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.add(m)
	return nil
}

// add puts messages in the outbox. The caller holds mu.
func (s *StandIn) add(messages ...Message) {
	for _, m := range messages {
		m.Notification = clone(m.Notification)
		s.number++
		s.pending = append(s.pending, Entry{Number: s.number, Message: m})
	}
}

// Pending implements Outbox.
func (s *StandIn) Pending(context.Context) ([]Entry, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	entries := slices.Clone(s.pending)
	for i := range entries {
		entries[i].Message.Notification = clone(entries[i].Message.Notification)
	}
	return entries, nil
}

// MarkDelivered implements Outbox.
func (s *StandIn) MarkDelivered(_ context.Context, number int) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.pending = slices.DeleteFunc(s.pending, func(e Entry) bool { return e.Number == number })
	return nil
}

// copy returns the record with nothing of it shared with the stand-in.
func (h *held) copy() Record {
	r := h.record
	r.References = slices.Clone(r.References)
	r.Questions = slices.Clone(r.Questions)
	r.Item, r.Feature = clone(r.Item), clone(r.Feature)
	r.StartedAt, r.EndedAt = clone(r.StartedAt), clone(r.EndedAt)
	return r
}

func clone[T any](p *T) *T {
	if p == nil {
		return nil
	}
	c := *p
	return &c
}
