package gateway

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"strings"
	"sync"
)

// StandIn is a Checker that answers what it is told to. Of an item it was told nothing about, it could
// not determine anything.
type StandIn struct {
	mu      sync.Mutex
	err     error
	results map[string]Result
}

var _ Checker = (*StandIn)(nil)

// NewStandIn returns a stand-in that was told about no item.
func NewStandIn() *StandIn { return &StandIn{results: map[string]Result{}} }

// Verify makes the item verified, with text as its body.
func (s *StandIn) Verify(repository string, number int, text string) {
	sum := sha256.Sum256([]byte(text))
	s.set(repository, number, Result{Text: text, SHA256: hex.EncodeToString(sum[:])})
}

// Refuse makes the item refused for reason, which is not empty.
func (s *StandIn) Refuse(repository string, number int, reason string) {
	s.set(repository, number, Result{Refusal: reason})
}

// Fail makes every check from now on return err, or answer again when err is nil.
func (s *StandIn) Fail(err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.err = err
}

// Check implements Checker.
func (s *StandIn) Check(_ context.Context, repository string, number int) (Result, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.err != nil {
		return Result{}, s.err
	}
	result, known := s.results[key(repository, number)]
	if !known {
		return Result{}, fmt.Errorf("could not determine %s#%d: no such item", repository, number)
	}
	return result, nil
}

func (s *StandIn) set(repository string, number int, result Result) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.results[key(repository, number)] = result
}

// key names an item. GitHub compares the names of repositories without regard to case.
func key(repository string, number int) string {
	return fmt.Sprintf("%s#%d", strings.ToLower(repository), number)
}
