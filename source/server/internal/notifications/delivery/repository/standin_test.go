package repository

import (
	"errors"
	"slices"
	"testing"

	"github.com/pedromvgomes/agentic-toolkit-factory/source/server/internal/platform/notificationsapi"
)

func TestANotificationIsPutOnceUnderItsID(t *testing.T) {
	store := NewStandIn()
	first := notificationsapi.Notification{Title: "first"}
	other := notificationsapi.Notification{Title: "other"}
	put := func(id string, n notificationsapi.Notification, wantAdded bool, wantErr error) {
		t.Helper()
		added, err := store.Put(t.Context(), id, n)
		if added != wantAdded || !errors.Is(err, wantErr) {
			t.Errorf("Put(%q, %q) = %t, %v", id, n.Title, added, err)
		}
	}
	settle := func(id string) {
		t.Helper()
		if err := store.Settle(t.Context(), id); err != nil {
			t.Errorf("Settle(%q) = %v", id, err)
		}
	}
	unsettled := func(want ...Kept) {
		t.Helper()
		got, err := store.Unsettled(t.Context())
		if err != nil || !slices.Equal(got, want) {
			t.Errorf("Unsettled = %v, %v, want %v", got, err, want)
		}
	}

	settle("api-2")
	put("api-1", first, true, nil)
	put("api-2", other, true, nil)
	put("api-1", first, false, nil)
	put("api-1", other, false, notificationsapi.ErrIDConflict)
	unsettled(Kept{"api-1", first}, Kept{"api-2", other})

	settle("api-1")
	settle("api-1")
	put("api-1", first, false, nil)
	put("api-1", other, false, notificationsapi.ErrIDConflict)
	unsettled(Kept{"api-2", other})
}
