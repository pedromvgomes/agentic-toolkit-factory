package mock

import (
	"net/http"
	"net/http/httptest"
	"reflect"
	"slices"
	"strings"
	"testing"
)

type summaryAnswer struct {
	GitHub struct {
		Reachable bool `json:"reachable"`
	} `json:"github"`
	Stations []Station `json:"stations"`
}

// crates returns the station and the title of every crate of the summary.
func crates(t *testing.T, server *httptest.Server) []string {
	t.Helper()
	var found []string
	for _, station := range read[summaryAnswer](t, server, "/api/v1/summary").Stations {
		running := 0
		for _, crate := range station.Crates {
			found = append(found, station.Station+": "+crate.Title)
			if crate.State == "running" {
				running++
			}
		}
		want := len(station.Crates)
		if station.Station == "build" {
			want = running
		}
		if station.Count != want {
			t.Errorf("%s counts %d, want %d", station.Station, station.Count, want)
		}
	}
	return found
}

func TestASettledItemTakesItsCrateOffTheStations(t *testing.T) {
	m, server := start(t, nil)
	gone := map[string]string{
		// By the issue, by the pull request and, with neither, by the Execution.
		"inbox-358":                      "detailing: A Feature is queued as a whole",
		"inbox-465":                      "review: Add agtk monitor to start and stop the collector",
		"inbox-planning-start-execution": "new_work: Start an Execution from the apps",
	}
	for _, item := range m.Inbox() {
		before := crates(t, server)
		change(t, server, settlement)
		after := crates(t, server)
		want, named := gone[item.ID]
		if !named {
			continue
		}
		left := slices.DeleteFunc(before, func(crate string) bool { return crate == want })
		if !slices.Equal(after, left) {
			t.Errorf("settling %s leaves %v, want %v", item.ID, after, left)
		}
	}
}

func TestAnIssueAloneLeavesTheCrateOfAPullRequest(t *testing.T) {
	issue := &Ref{Number: 1}
	item := Item{Issue: issue}
	if sameWork(item, Crate{Issue: issue, PullRequest: &Ref{Number: 2}}) || !sameWork(item, Crate{Issue: issue}) {
		t.Error("an item with an issue and no pull request is the crate with neither more nor less")
	}
	if sameWork(Item{}, Crate{}) {
		t.Error("an item that names no work has a crate")
	}
}

func TestTheFirstStationTakesACrate(t *testing.T) {
	m := &Mock{stations: []Station{{Station: "new_work"}}}
	m.addCrate(Item{Type: "decision_to_make", ExecutionID: "a"})
	if len(m.stations[0].Crates) != 1 {
		t.Errorf("the first station holds %v", m.stations[0].Crates)
	}
}

func TestAnArrivalStandsOnceAtItsStation(t *testing.T) {
	_, server := start(t, nil)
	seeded := crates(t, server)
	for range arrivals {
		change(t, server, arrival)
	}
	added := crates(t, server)
	for _, want := range []string{
		"detailing: " + arrivals[0].Title, "merge: " + arrivals[1].Title, "build: " + arrivals[2].Title,
		"review: " + arrivals[3].Title, "backlog: " + arrivals[4].Title,
	} {
		if !slices.Contains(added, want) {
			t.Errorf("no crate %q in %v", want, added)
		}
	}
	// An arrival stands among the crates in the contract's order, not after them.
	for _, pair := range [][2]string{
		{"detailing: Fan-in of Go declarations across modules", "detailing: " + arrivals[0].Title},
		{"review: " + arrivals[3].Title, "review: Add the collector's loopback receiver"},
	} {
		if i := slices.Index(added, pair[0]); i < 0 || i+1 == len(added) || added[i+1] != pair[1] {
			t.Errorf("%q does not stand right before %q in %v", pair[0], pair[1], added)
		}
	}
	change(t, server, arrival)
	if got := crates(t, server); len(got) != len(seeded)+len(arrivals) || !slices.Equal(got, added) {
		t.Errorf("work that has a crate gets another: %v", got)
	}
}

func TestACrateStandsWhileAnItemOfItsWorkWaits(t *testing.T) {
	m, server := start(t, nil)
	for range len(arrivals) + 1 {
		change(t, server, arrival)
	}
	want := "detailing: " + arrivals[0].Title
	change(t, server, settlement)
	if got := crates(t, server); !slices.Contains(got, want) {
		t.Errorf("no crate %q in %v, though an item of its work waits", want, got)
	}
	for range m.Inbox() {
		change(t, server, settlement)
	}
	if got := crates(t, server); slices.Contains(got, want) {
		t.Errorf("crate %q stays in %v with no item of its work", want, got)
	}
}

func TestAClearanceLeavesOnlyWhatRuns(t *testing.T) {
	m, server := start(t, nil)
	changes, stop := m.Subscribe()
	defer stop()
	change(t, server, clearance)
	if !signalled(changes) {
		t.Error("a clearance signals nothing")
	}
	if got := read[inbox](t, server, "/api/v1/inbox").Items; got == nil || len(got) != 0 {
		t.Errorf("the inbox holds %v", got)
	}
	found := 0
	for _, station := range read[summaryAnswer](t, server, "/api/v1/summary").Stations {
		for _, crate := range station.Crates {
			found++
			if crate.State != "running" {
				t.Errorf("%s keeps %v", station.Station, crate)
			}
		}
	}
	if found == 0 {
		t.Error("no running crate is left")
	}
	checkCounts(t, m, server)
}

func TestAnOutageShowsUntilTheRecovery(t *testing.T) {
	m, server := start(t, nil)
	changes, stop := m.Subscribe()
	defer stop()
	paths := []string{"/api/v1/inbox", "/api/v1/summary", "/api/v1/repositories"}
	// The repositories that are not covered are read from GitHub at each request.
	uncovered := "/api/v1/repositories?covered=false"
	for path, want := range map[string]bool{outage: false, recovery: true} {
		change(t, server, outage)
		<-changes
		change(t, server, path)
		if !signalled(changes) {
			t.Errorf("%s signals nothing", path)
		}
		for _, answered := range paths {
			if got := read[summaryAnswer](t, server, answered).GitHub.Reachable; got != want {
				t.Errorf("%s after %s: reachable is %t", answered, path, got)
			}
		}
		status, code := http.StatusOK, ""
		if !want {
			status, code = http.StatusServiceUnavailable, "github_unreachable"
		}
		response, body := call(t, server, http.MethodGet, uncovered, "")
		if response.StatusCode != status || !strings.Contains(body, code) {
			t.Errorf("%s after %s: %d %s", uncovered, path, response.StatusCode, body)
		}
	}
}

func TestAResetPutsTheCasesBack(t *testing.T) {
	m, server := start(t, nil)
	paths := []string{"/api/v1/inbox", "/api/v1/summary", "/api/v1/repositories", settings}
	answers := func() []map[string]any {
		var all []map[string]any
		for _, path := range paths {
			all = append(all, read[map[string]any](t, server, path))
		}
		return all
	}
	seeded := answers()
	changes, stop := m.Subscribe()
	defer stop()
	// Twice, so that a change after a reset leaves what the next one puts back.
	for range 2 {
		for _, path := range []string{arrival, settlement, settlement, outage, clearance, arrival} {
			change(t, server, path)
		}
		m.setKind(m.Settings().Kinds[0].Kind, false)
		<-changes
		change(t, server, reset)
		if !signalled(changes) {
			t.Error("a reset signals nothing")
		}
		if got := answers(); !reflect.DeepEqual(got, seeded) {
			t.Errorf("after a reset: %v, want %v", got, seeded)
		}
	}
	change(t, server, arrival)
	if items := m.Inbox(); items[len(items)-1].ID != "inbox-arrival-1" {
		t.Errorf("the first arrival after a reset is %s", items[len(items)-1].ID)
	}
}
