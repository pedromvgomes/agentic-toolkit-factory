package service

import (
	"errors"
	"testing"

	"github.com/pedromvgomes/agentic-toolkit-factory/source/server/internal/platform/sessionsapi"
)

func TestOnlyAQueuedSessionStartsAndAnEndedOneIsLeftAsItIs(t *testing.T) {
	sessions := NewStandIn(map[string]sessionsapi.Status{
		"queued": sessionsapi.Queued, "next": sessionsapi.Queued, "waiting": sessionsapi.Waiting,
		"paused": sessionsapi.Paused, "ended": sessionsapi.Succeeded,
	})
	start := func(id string, want error) {
		t.Helper()
		if err := sessions.Start(t.Context(), id); !errors.Is(err, want) {
			t.Errorf("Start(%q) = %v, want %v", id, err, want)
		}
	}
	cancel := func(id string, want sessionsapi.Status) {
		t.Helper()
		if err := sessions.Cancel(t.Context(), id); err != nil {
			t.Errorf("Cancel(%q) = %v", id, err)
		}
		if got, _ := sessions.Status(id); got != want {
			t.Errorf("status of %q = %s, want %s", id, got, want)
		}
	}

	start("queued", nil)
	start("queued", ErrNotQueued)
	start("ended", ErrNotQueued)
	start("unknown", sessionsapi.ErrNotFound)
	for _, id := range []string{"queued", "next", "waiting", "paused"} {
		cancel(id, sessionsapi.Cancelled)
	}
	start("next", ErrNotQueued)
	cancel("ended", sessionsapi.Succeeded)
	if err := sessions.Cancel(t.Context(), "unknown"); !errors.Is(err, sessionsapi.ErrNotFound) {
		t.Errorf("Cancel of an unknown session = %v", err)
	}
}
