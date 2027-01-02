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
	put := func(id string, n notificationsapi.Notification, wantPending bool, wantErr error) {
		t.Helper()
		pending, err := store.Put(t.Context(), id, n)
		if pending != wantPending || !errors.Is(err, wantErr) {
			t.Errorf("Put(%q, %q) = %t, %v", id, n.Title, pending, err)
		}
	}
	settle := func(id string) {
		t.Helper()
		if err := store.Settle(t.Context(), id); err != nil {
			t.Errorf("Settle(%q) = %v", id, err)
		}
	}
	markDelivered := func(id string) {
		t.Helper()
		if err := store.MarkDelivered(t.Context(), id); err != nil {
			t.Errorf("MarkDelivered(%q) = %v", id, err)
		}
	}
	unsettled := func(want ...Kept) {
		t.Helper()
		got, err := store.Unsettled(t.Context())
		if err != nil || !slices.Equal(got, want) {
			t.Errorf("Unsettled = %v, %v, want %v", got, err, want)
		}
	}

	put("api-1", first, true, nil)
	settle("api-2")
	markDelivered("api-2")
	put("api-2", other, true, nil)
	put("api-1", first, true, nil)
	put("api-1", other, false, notificationsapi.ErrIDConflict)
	unsettled(Kept{"api-1", first}, Kept{"api-2", other})

	markDelivered("api-2")
	markDelivered("api-2")
	put("api-2", other, false, nil)
	unsettled(Kept{"api-1", first}, Kept{"api-2", other})

	settle("api-1")
	settle("api-1")
	put("api-1", first, false, nil)
	put("api-1", other, false, notificationsapi.ErrIDConflict)
	unsettled(Kept{"api-2", other})
}
