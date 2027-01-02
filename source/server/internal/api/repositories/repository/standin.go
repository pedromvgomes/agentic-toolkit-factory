package repository

import (
	"context"
	"maps"
	"slices"
	"strings"
	"sync"
)

// StandIn is the Repositories of memory.
type StandIn struct {
	mu      sync.Mutex
	covered map[string]Covered // by name in lower case
}

var _ Repositories = (*StandIn)(nil)

// NewStandIn returns a stand-in that covers nothing.
func NewStandIn() *StandIn { return &StandIn{covered: map[string]Covered{}} }

// List implements Repositories.
func (s *StandIn) List(context.Context) ([]Covered, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	list := []Covered{}
	for _, name := range slices.Sorted(maps.Keys(s.covered)) {
		list = append(list, s.covered[name])
	}
	return list, nil
}

// Add implements Repositories.
func (s *StandIn) Add(_ context.Context, repository string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	name := strings.ToLower(repository)
	if _, known := s.covered[name]; !known {
		s.covered[name] = Covered{Repository: repository}
	}
	return nil
}

// SetAutomaticPickUp implements Repositories.
func (s *StandIn) SetAutomaticPickUp(_ context.Context, repository string, on bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	name := strings.ToLower(repository)
	covered, known := s.covered[name]
	if !known {
		return ErrNotCovered
	}
	covered.AutomaticPickUp = on
	s.covered[name] = covered
	return nil
}

// Remove implements Repositories.
func (s *StandIn) Remove(_ context.Context, repository string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.covered, strings.ToLower(repository))
	return nil
}
