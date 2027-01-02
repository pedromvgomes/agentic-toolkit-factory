package sessionsapi

import (
	"errors"
	"net/http/httptest"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/pedromvgomes/agentic-toolkit-factory/source/server/internal/platform/contractclient"
)

const id = "implementing-8c41d07a5b2e"

func work() NewSession {
	return NewSession{
		Type: Implementing, Name: "AFT: o/r#408 (IMPLEMENTING)", Instructions: "Implement the item.",
		References: []string{"https://github.com/o/r/issues/408"},
		Item:       &IssueRef{Repository: "o/r", Number: 408, URL: "https://github.com/o/r/issues/408"},
	}
}

func serve(t *testing.T) (*StandIn, Client) {
	t.Helper()
	standIn, err := NewStandIn(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	server := httptest.NewServer(standIn)
	t.Cleanup(server.Close)
	return standIn, NewClient(server.URL, server.Client())
}

func add(t *testing.T, client Client, id string, s NewSession) SessionDetail {
	t.Helper()
	added, err := client.Add(t.Context(), id, s)
	if err != nil {
		t.Fatal(err)
	}
	return added
}

func assertRefused(t *testing.T, err error, status int, code contractclient.Code) {
	t.Helper()
	var refusal *contractclient.Refusal
	if !errors.As(err, &refusal) || refusal.Status != status || !errors.Is(err, code) {
		t.Errorf("error = %v, want %d %s", err, status, code)
	}
}

func TestASessionIsAddedOnceUnderItsID(t *testing.T) {
	_, client := serve(t)
	added := add(t, client, id, work())
	if added.ID != id || added.Status != Queued || added.Queue == nil || added.Queue.Position != 1 ||
		added.Queue.HeldBy == nil || added.Queue.HeldBy.Kind != "no_slot" {
		t.Errorf("Add = %+v", added)
	}
	if again := add(t, client, id, work()); !reflect.DeepEqual(again, added) {
		t.Errorf("Add again = %+v, want %+v", again, added)
	}
	other := work()
	other.Item.Number = 409
	_, err := client.Add(t.Context(), id, other)
	assertRefused(t, err, 409, ErrIDConflict)
	got, err := client.Get(t.Context(), id)
	if err != nil || !reflect.DeepEqual(got, added) {
		t.Errorf("Get = %+v, %v, want %+v", got, err, added)
	}
}

func TestASessionWithNoReferencesIsAdded(t *testing.T) {
	_, client := serve(t)
	planning := NewSession{Type: Planning, Name: "AFT: o/r (PLANNING)", Instructions: "Plan."}
	if added := add(t, client, id, planning); added.References == nil {
		t.Errorf("Add = %+v", added)
	}
}

func TestOnlyASessionThatHasNotStartedIsRemoved(t *testing.T) {
	standIn, client := serve(t)
	if err := client.Remove(t.Context(), "unknown"); err != nil {
		t.Errorf("Remove of an unknown id = %v", err)
	}
	add(t, client, id, work())
	if err := client.Remove(t.Context(), id); err != nil {
		t.Fatal(err)
	}
	_, err := client.Get(t.Context(), id)
	assertRefused(t, err, 404, ErrNotFound)

	other := work()
	other.Name = "another"
	add(t, client, id, other)
	started := time.Now().UTC()
	for _, status := range []Status{Running, Waiting, Paused, Succeeded, Failed, Blocked, Lost, Cancelled} {
		standIn.Change(id, func(s *SessionDetail) { s.Status, s.StartedAt = status, &started })
		assertRefused(t, client.Remove(t.Context(), id), 409, ErrStarted)
	}
	if got := add(t, client, id, other); got.Status != Cancelled || got.Queue != nil {
		t.Errorf("Add of a started session = %+v, want it as it is", got)
	}
	standIn.Change(id, func(s *SessionDetail) { s.StartedAt = nil })
	if err := client.Remove(t.Context(), id); err != nil {
		t.Errorf("Remove of a session cancelled while queued = %v", err)
	}
	if standIn.Change(id, func(*SessionDetail) {}) {
		t.Error("Change found a removed session")
	}
}

func TestSessionsAreListedNewestFirstInPages(t *testing.T) {
	standIn, client := serve(t)
	standIn.PageSize = 2
	at := time.Date(2027, 1, 2, 9, 0, 0, 0, time.UTC)
	for i, name := range []string{"a", "b", "c", "d"} {
		add(t, client, name, work())
		standIn.Change(name, func(s *SessionDetail) { s.QueuedAt = at.Add(time.Duration(i) * time.Minute) })
	}
	standIn.Change("c", func(s *SessionDetail) { s.Status, s.StartedAt = Running, &at })

	listed := func(statuses ...Status) (ids []string, positions []int) {
		query := ListQuery{Statuses: statuses}
		for {
			page, err := client.List(t.Context(), query)
			if err != nil {
				t.Fatal(err)
			}
			if query.Cursor != "" && len(page.Sessions) == 0 {
				t.Errorf("List of %v: a cursor led to an empty page", statuses)
			}
			for _, s := range page.Sessions {
				ids = append(ids, s.ID)
				if s.Queue != nil {
					positions = append(positions, s.Queue.Position)
				}
			}
			if query.Cursor = page.NextCursor; query.Cursor == "" {
				return ids, positions
			}
		}
	}
	if ids, positions := listed(); !slices.Equal(ids, []string{"d", "c", "b", "a"}) || !slices.Equal(positions, []int{3, 2, 1}) {
		t.Errorf("List = %q, positions %v", ids, positions)
	}
	if ids, positions := listed(Running); !slices.Equal(ids, []string{"c"}) || positions != nil {
		t.Errorf("List of running = %q, positions %v", ids, positions)
	}
	if ids, positions := listed(Queued); !slices.Equal(ids, []string{"d", "b", "a"}) || !slices.Equal(positions, []int{3, 2, 1}) {
		t.Errorf("List of queued = %q, positions %v", ids, positions)
	}
	if ids, _ := listed(Lost, Failed); ids != nil {
		t.Errorf("List of lost and failed = %q", ids)
	}
}

func TestASessionIsReadWithItsQuestionsAndResult(t *testing.T) {
	standIn, client := serve(t)
	add(t, client, id, work())
	at := time.Date(2027, 1, 2, 9, 0, 0, 0, time.UTC)
	first := 0
	questions := []Question{
		{ID: "q1", Kind: Choice, Since: at, Text: "Which?", Recommended: &first,
			Options: []Option{{Label: "a", Description: "A"}, {Label: "b", Description: "B"}}},
		{ID: "q2", Kind: Plan, Since: at, AnsweredAt: &at, Title: "Plan", Body: "1. Do it."},
		{ID: "q3", Kind: Mock, Since: at, Title: "Mock"},
	}
	standIn.Change(id, func(s *SessionDetail) {
		s.Status, s.StartedAt, s.EndedAt = Succeeded, &at, &at
		s.Questions = questions
		s.Result = &Result{Summary: "Done.", ClaudeSessionIDs: []string{"one"}}
	})
	got, err := client.Get(t.Context(), id)
	if err != nil || !reflect.DeepEqual(got.Questions, questions) || got.Result == nil || got.Result.Summary != "Done." {
		t.Errorf("Get = %+v, %v", got, err)
	}
}

func TestAnInvalidRequestIsRefused(t *testing.T) {
	_, client := serve(t)
	for _, bad := range []string{"a b", "a.b", strings.Repeat("a", 65)} {
		_, err := client.Add(t.Context(), bad, work())
		assertRefused(t, err, 400, "bad_request")
		_, err = client.Get(t.Context(), bad)
		assertRefused(t, err, 400, "bad_request")
		assertRefused(t, client.Remove(t.Context(), bad), 400, "bad_request")
	}
	for name, spoil := range map[string]func(*NewSession){
		"an unknown type":        func(s *NewSession) { s.Type = "other" },
		"no name":                func(s *NewSession) { s.Name = "" },
		"no instructions":        func(s *NewSession) { s.Instructions = "" },
		"long instructions":      func(s *NewSession) { s.Instructions = strings.Repeat("a", 131073) },
		"an empty reference":     func(s *NewSession) { s.References = []string{""} },
		"too many references":    func(s *NewSession) { s.References = slices.Repeat([]string{"a"}, 101) },
		"no repository owner":    func(s *NewSession) { s.Item.Repository = "r" },
		"no issue number":        func(s *NewSession) { s.Item.Number = 0 },
		"a feature with no name": func(s *NewSession) { s.Feature = &IssueRef{} },
	} {
		spoilt := work()
		spoil(&spoilt)
		t.Run(name, func(t *testing.T) {
			_, err := client.Add(t.Context(), id, spoilt)
			assertRefused(t, err, 400, "bad_request")
		})
	}
	for name, query := range map[string]ListQuery{
		"an unknown status":              {Statuses: []Status{"other"}},
		"a long cursor":                  {Cursor: strings.Repeat("a", 513)},
		"a cursor no page has come with": {Cursor: "other"},
	} {
		t.Run(name, func(t *testing.T) {
			_, err := client.List(t.Context(), query)
			assertRefused(t, err, 400, "bad_request")
		})
	}
	page, err := client.List(t.Context(), ListQuery{})
	if err != nil || len(page.Sessions) != 0 {
		t.Errorf("List = %+v, %v, want nothing kept", page, err)
	}
}
