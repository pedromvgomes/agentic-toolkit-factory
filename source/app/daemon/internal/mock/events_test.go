package mock

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"reflect"
	"slices"
	"testing"
	"time"
)

type event struct {
	ID          string `json:"id"`
	Kind        string `json:"kind"`
	Repository  string `json:"repository"`
	PullRequest *Ref   `json:"pullRequest"`
	Count       int    `json:"count"`
}

func listEvents(t *testing.T, server *httptest.Server, chosen ...string) []event {
	t.Helper()
	path := "/api/v1/events?" + url.Values{"repository": chosen}.Encode()
	response, body := call(t, server, http.MethodGet, path, "")
	var answer struct {
		Events []event `json:"events"`
	}
	if response.StatusCode != http.StatusOK || json.Unmarshal([]byte(body), &answer) != nil {
		t.Fatalf("%s: %d %s", path, response.StatusCode, body)
	}
	return answer.Events
}

func TestCasesNarrowTheEventsToEveryChoiceOfRepositories(t *testing.T) {
	const driver = "pedromvgomes/agentic-driver"
	server := serve(t, Cases)
	all := listEvents(t, server)
	for _, chosen := range [][]string{
		{toolkit}, {factory}, {driver}, {toolkit, factory}, {toolkit, driver}, {factory, driver},
	} {
		want := []event{}
		for _, e := range all {
			repository := e.Repository
			if e.PullRequest != nil {
				repository = e.PullRequest.Repository
			}
			// Every entry the held event counts is of toolkit.
			if e.Kind == "held" {
				repository = toolkit
			}
			if slices.Contains(chosen, repository) {
				want = append(want, e)
			}
		}
		if got := listEvents(t, server, chosen...); !reflect.DeepEqual(got, want) {
			t.Errorf("%v: events are %s, want %s", chosen, show(got), show(want))
		}
	}
}

// notificationKind returns the kind of notification the item is of, or nothing for one of no kind, as
// the daemon's notify package decides it.
func notificationKind(item Item) string {
	switch {
	case item.ExecutionID != "":
		return "session_questions"
	case item.Type == "stopped_item":
		return "stopped_items"
	case item.Type == "pr_to_settle":
		return "pull_requests"
	case item.Type == "pr_to_merge":
		return "ready_to_merge"
	}
	return ""
}

// The quiet hours of the cases, 22:00 to 08:00 in Lisbon, are the same in UTC in December.
func TestTheHeldEventCountsWhatTheQuietPeriodHeld(t *testing.T) {
	m, server := start(t, nil)
	enabled := map[string]bool{}
	for _, kind := range m.Settings().Kinds {
		enabled[kind.Kind] = kind.Enabled
	}
	from, to := time.Date(2026, 12, 13, 22, 0, 0, 0, time.UTC), time.Date(2026, 12, 14, 8, 0, 0, 0, time.UTC)
	held := []string{}
	for _, item := range m.Inbox() {
		if !item.Since.Before(from) && item.Since.Before(to) && enabled[notificationKind(item)] {
			held = append(held, item.ID)
		}
	}
	slices.Sort(held)
	if want := slices.Sorted(slices.Values(heldEntries)); !slices.Equal(held, want) {
		t.Errorf("the quiet period held %v, want %v", held, want)
	}
	listed := false
	for _, e := range listEvents(t, server) {
		if e.Kind != "held" {
			continue
		}
		listed = true
		if e.Count != len(held) {
			t.Errorf("%s counts %d, want %d", e.ID, e.Count, len(held))
		}
	}
	if !listed {
		t.Error("no held event is listed")
	}
}
