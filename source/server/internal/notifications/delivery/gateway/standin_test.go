package gateway

import (
	"errors"
	"slices"
	"testing"

	"github.com/pedromvgomes/agentic-toolkit-factory/source/server/internal/platform/notificationsapi"
)

func TestAPushReachesOnlyARegisteredToken(t *testing.T) {
	phones := NewStandIn("phone")
	n := notificationsapi.Notification{Title: "title"}
	if err := phones.Push(t.Context(), "phone", "api-1", n); err != nil {
		t.Fatal(err)
	}
	phones.Unregister("phone")
	for _, token := range []string{"phone", "other"} {
		if err := phones.Push(t.Context(), token, "api-2", n); !errors.Is(err, ErrUnregistered) {
			t.Errorf("Push(%q) = %v", token, err)
		}
	}
	if got := phones.Pushed(); !slices.Equal(got, []Pushed{{"phone", "api-1", n}}) {
		t.Errorf("Pushed = %v", got)
	}
}
