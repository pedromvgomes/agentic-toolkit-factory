package gateway

import (
	"context"
	"slices"
	"strconv"
	"sync"

	"github.com/pedromvgomes/agentic-toolkit-factory/source/server/internal/platform/sessionsapi"
)

// Launched is a run that a StandIn was asked for.
type Launched struct {
	Run                Run
	Kind               sessionsapi.Type
	Name, Instructions string
}

// StandIn is a Launcher that runs nothing, and records what it would run.
type StandIn struct {
	mu       sync.Mutex
	err      error
	launched []Launched
}

var _ Launcher = (*StandIn)(nil)

// NewStandIn returns a stand-in that launches every run.
func NewStandIn() *StandIn { return &StandIn{} }

// Fail makes every launch from now on return err, or succeed again when err is nil.
func (s *StandIn) Fail(err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.err = err
}

// Launch implements Launcher.
func (s *StandIn) Launch(_ context.Context, kind sessionsapi.Type, name, instructions string) (Run, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.err != nil {
		return "", s.err
	}
	run := Run("run-" + strconv.Itoa(len(s.launched)+1))
	s.launched = append(s.launched, Launched{Run: run, Kind: kind, Name: name, Instructions: instructions})
	return run, nil
}

// Launched returns the runs that were launched, in the order they were.
func (s *StandIn) Launched() []Launched {
	s.mu.Lock()
	defer s.mu.Unlock()
	return slices.Clone(s.launched)
}
