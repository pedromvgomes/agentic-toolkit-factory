package notify

import (
	"encoding/json"
	"regexp"
	"slices"
	"testing"
	"time"

	restapi "github.com/pedromvgomes/agentic-toolkit-factory/contracts/rest-api"
)

// contract is the part of the REST API contract that names the item types and the kinds.
type contract struct {
	Components struct {
		Schemas struct {
			InboxItem struct {
				Properties struct {
					Type struct{ Enum []string }
				}
			}
			Settings struct {
				Properties struct {
					Kinds struct {
						Items struct {
							Properties struct {
								Kind struct{ Enum []string }
							}
						}
					}
				}
			}
		}
	}
}

func readContract(t *testing.T) (types, kinds []string) {
	t.Helper()
	var document contract
	if err := json.Unmarshal(restapi.Document, &document); err != nil {
		t.Fatal(err)
	}
	types = document.Components.Schemas.InboxItem.Properties.Type.Enum
	kinds = document.Components.Schemas.Settings.Properties.Kinds.Items.Properties.Kind.Enum
	if len(types) == 0 || len(kinds) == 0 {
		t.Fatalf("the contract names %d types and %d kinds", len(types), len(kinds))
	}
	return types, kinds
}

func TestEveryItemTypeOfTheContractHasARouteAndAKind(t *testing.T) {
	// The routes are those of entryOf in source/app/ui/src/window/counts.ts.
	type routes struct{ bare, execution, issue, both string }
	same := func(route string) routes { return routes{route, route, route, route} }
	want := map[string]struct {
		routes
		kind string
	}{
		"decision_to_make":  {routes{"/new-work", "/new-work", "/stopped-items", "/detailing"}, ""},
		"plan_to_approve":   {routes{"/new-work", "/new-work", "/detailing", "/detailing"}, ""},
		"mock_to_check":     {routes{"/new-work", "/new-work", "/detailing", "/detailing"}, ""},
		"feature_to_detail": {same("/detailing"), ""},
		"stopped_item":      {same("/stopped-items"), "stopped_items"},
		"item_to_queue":     {same("/backlog"), ""},
		"pr_to_settle":      {same("/pull-requests"), "pull_requests"},
		"pr_to_merge":       {same("/merge"), "ready_to_merge"},
	}
	accepted := regexp.MustCompile(`^/[a-z-]+$`)
	types, kinds := readContract(t)
	for _, name := range types {
		expected, known := want[name]
		if !known {
			t.Errorf("%s has no expected route", name)
			continue
		}
		issue := &Ref{Repository: "o/r", Number: 1}
		for _, c := range []struct {
			item        Item
			route, kind string
		}{
			{Item{Type: name}, expected.bare, expected.kind},
			{Item{Type: name, ExecutionID: "e"}, expected.execution, "session_questions"},
			{Item{Type: name, Issue: issue}, expected.issue, expected.kind},
			{Item{Type: name, Issue: issue, ExecutionID: "e"}, expected.both, "session_questions"},
		} {
			if got := c.item.route(); got != c.route || !accepted.MatchString(got) {
				t.Errorf("route of %+v = %q, want %q", c.item, got, c.route)
			}
			got := c.item.kind()
			if got != c.kind {
				t.Errorf("kind of %+v = %q, want %q", c.item, got, c.kind)
			}
			if got != "" && !slices.Contains(kinds, got) {
				t.Errorf("the contract has no kind %q", got)
			}
		}
	}
}

func TestAnUnknownTypeOpensTheFloor(t *testing.T) {
	if got := (Item{Type: "new_in_the_contract"}).route(); got != "/floor" {
		t.Errorf("route = %q", got)
	}
}

func TestReference(t *testing.T) {
	for want, item := range map[string]Item{
		"o/r#1": {Repository: "o/r", Issue: &Ref{"o/r", 1}},
		"o/r#2": {Repository: "o/r", PullRequest: &Ref{"o/r", 2}},
		"o/r":   {Repository: "o/r"},
	} {
		if got := item.reference(); got != want {
			t.Errorf("reference = %q, want %q", got, want)
		}
	}
}

func TestQuietHours(t *testing.T) {
	local := time.Local
	t.Cleanup(func() { time.Local = local })
	time.Local = time.FixedZone("the machine's", 5*60*60)

	night := func(zone string) *QuietHours { return &QuietHours{"22:00", "08:00", zone} }
	for _, c := range []struct {
		name  string
		hours *QuietHours
		at    string
		want  bool
	}{
		{"none", nil, "2026-01-10T23:00:00Z", false},
		{"before the start", night("UTC"), "2026-01-10T21:59:59Z", false},
		{"at the start", night("UTC"), "2026-01-10T22:00:00Z", true},
		{"after midnight", night("UTC"), "2026-01-11T07:59:59Z", true},
		{"at the end", night("UTC"), "2026-01-11T08:00:00Z", false},
		{"at the start within a day", &QuietHours{"12:00", "13:00", "UTC"}, "2026-01-10T12:00:00Z", true},
		{"within a day", &QuietHours{"12:00", "13:00", "UTC"}, "2026-01-10T12:30:00Z", true},
		{"outside within a day", &QuietHours{"12:00", "13:00", "UTC"}, "2026-01-10T13:00:00Z", false},
		{"no length", &QuietHours{"12:00", "12:00", "UTC"}, "2026-01-10T12:00:00Z", false},
		{"winter time", night("Europe/Lisbon"), "2026-01-10T21:30:00Z", false},
		{"summer time", night("Europe/Lisbon"), "2026-07-10T21:30:00Z", true},
		{"an unknown zone is the machine's", night("Not/A_Zone"), "2026-01-10T17:00:00Z", true},
		{"an unknown zone is not UTC", night("Not/A_Zone"), "2026-01-10T23:00:00Z", true},
		{"an unknown zone ends too", night("Not/A_Zone"), "2026-01-10T03:00:00Z", false},
	} {
		at, err := time.Parse(time.RFC3339, c.at)
		if err != nil {
			t.Fatal(err)
		}
		if got := c.hours.contain(at); got != c.want {
			t.Errorf("%s: %v, want %v", c.name, got, c.want)
		}
	}
}
