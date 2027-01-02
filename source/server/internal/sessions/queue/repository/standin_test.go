package repository

import (
	"errors"
	"slices"
	"testing"

	"github.com/pedromvgomes/agentic-toolkit-factory/source/server/internal/platform/notificationsapi"
	"github.com/pedromvgomes/agentic-toolkit-factory/source/server/internal/platform/sessionsapi"
)

func TestASessionIsAddedOnceAndRemovedOnlyUnstarted(t *testing.T) {
	store := NewStandIn()
	first := sessionsapi.NewSession{Name: "first", Instructions: "do"}
	add := func(id string, s sessionsapi.NewSession, want error) {
		t.Helper()
		if _, err := store.Add(t.Context(), id, s); !errors.Is(err, want) {
			t.Errorf("Add(%q, %q) = %v, want %v", id, s.Name, err, want)
		}
	}
	move := func(id string, from, to sessionsapi.Status, want error) {
		t.Helper()
		if err := store.Move(t.Context(), id, from, to); !errors.Is(err, want) {
			t.Errorf("Move(%q, %s, %s) = %v, want %v", id, from, to, err, want)
		}
	}
	remove := func(id string, want error) {
		t.Helper()
		if err := store.Remove(t.Context(), id); !errors.Is(err, want) {
			t.Errorf("Remove(%q) = %v, want %v", id, err, want)
		}
	}
	list := func(want []string, statuses ...sessionsapi.Status) {
		t.Helper()
		records, err := store.List(t.Context(), statuses...)
		var got []string
		for _, r := range records {
			got = append(got, r.ID)
		}
		if err != nil || !slices.Equal(got, want) {
			t.Errorf("List(%v) = %v, %v, want %v", statuses, got, err, want)
		}
	}

	add("a", first, nil)
	add("b", first, nil)
	same := first
	same.References = []string{}
	add("a", same, nil)
	add("a", sessionsapi.NewSession{Name: "other"}, sessionsapi.ErrIDConflict)
	list([]string{"b", "a"})
	add("queued", first, nil)
	remove("queued", nil)
	list([]string{"b", "a"})

	move("unknown", sessionsapi.Queued, sessionsapi.Running, sessionsapi.ErrNotFound)
	move("a", sessionsapi.Running, sessionsapi.Succeeded, ErrNotInStatus)
	move("a", sessionsapi.Queued, sessionsapi.Running, nil)
	move("b", sessionsapi.Queued, sessionsapi.Cancelled, nil)
	list([]string{"a"}, sessionsapi.Running)
	add("a", first, nil)

	remove("a", sessionsapi.ErrStarted)
	remove("b", nil)
	remove("b", nil)
	if _, err := store.Get(t.Context(), "b"); !errors.Is(err, sessionsapi.ErrNotFound) {
		t.Errorf("Get of a removed session = %v", err)
	}
	add("b", sessionsapi.NewSession{Name: "other"}, nil)

	move("a", sessionsapi.Running, sessionsapi.Succeeded, nil)
	a, err := store.Get(t.Context(), "a")
	if err != nil || a.StartedAt == nil || a.EndedAt == nil || a.Instructions != "do" {
		t.Errorf("Get = %+v, %v", a, err)
	}
	remove("a", sessionsapi.ErrStarted)
}

func TestAMessageStaysPendingUntilItIsDelivered(t *testing.T) {
	store := NewStandIn()
	send := Message{ID: "sessions-1", Notification: &notificationsapi.Notification{Title: "title"}}
	settle := Message{ID: "sessions-1"}
	for _, m := range []Message{send, settle} {
		if err := store.AddMessage(t.Context(), m); err != nil {
			t.Fatal(err)
		}
	}
	entries, err := store.Pending(t.Context())
	if err != nil || len(entries) != 2 || *entries[0].Message.Notification != *send.Notification || entries[1].Message != settle {
		t.Fatalf("Pending = %v, %v", entries, err)
	}
	for range 2 {
		if err := store.MarkDelivered(t.Context(), entries[0].Number); err != nil {
			t.Fatal(err)
		}
	}
	left, err := store.Pending(t.Context())
	if err != nil || !slices.Equal(left, entries[1:]) {
		t.Errorf("Pending = %v, %v", left, err)
	}
}

func TestAMoveAddsItsMessagesOnlyWhenItIsNotRefused(t *testing.T) {
	store := NewStandIn()
	if _, err := store.Add(t.Context(), "a", sessionsapi.NewSession{Name: "first"}); err != nil {
		t.Fatal(err)
	}
	send, settle := Message{ID: "sessions-1"}, Message{ID: "sessions-2"}
	if err := store.Move(t.Context(), "a", sessionsapi.Queued, sessionsapi.Running, send, settle); err != nil {
		t.Fatal(err)
	}
	refused := Message{ID: "sessions-3"}
	if err := store.Move(t.Context(), "a", sessionsapi.Queued, sessionsapi.Running, refused); !errors.Is(err, ErrNotInStatus) {
		t.Errorf("Move = %v, want %v", err, ErrNotInStatus)
	}
	if err := store.Move(t.Context(), "unknown", sessionsapi.Queued, sessionsapi.Running, refused); !errors.Is(err, sessionsapi.ErrNotFound) {
		t.Errorf("Move = %v, want %v", err, sessionsapi.ErrNotFound)
	}
	entries, err := store.Pending(t.Context())
	if err != nil || len(entries) != 2 || entries[0].Message != send || entries[1].Message != settle {
		t.Errorf("Pending = %v, %v", entries, err)
	}
}
