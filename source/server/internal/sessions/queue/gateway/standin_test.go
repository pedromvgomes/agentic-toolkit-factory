package gateway

import (
	"errors"
	"slices"
	"testing"

	"github.com/pedromvgomes/agentic-toolkit-factory/source/server/internal/platform/sessionsapi"
)

func TestALaunchGivesAReferenceOrAnError(t *testing.T) {
	launcher := NewStandIn()
	run, err := launcher.Launch(t.Context(), sessionsapi.Planning, "name", "instructions")
	if err != nil || run == "" {
		t.Fatalf("Launch = %q, %v", run, err)
	}
	down := errors.New("down")
	launcher.Fail(down)
	if got, err := launcher.Launch(t.Context(), sessionsapi.Planning, "name", "instructions"); got != "" || !errors.Is(err, down) {
		t.Errorf("Launch = %q, %v", got, err)
	}
	if got := launcher.Launched(); !slices.Equal(got, []Launched{{run, sessionsapi.Planning, "name", "instructions"}}) {
		t.Errorf("Launched = %v", got)
	}
}
