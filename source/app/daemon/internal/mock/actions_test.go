package mock

import (
	"encoding/json"
	"fmt"
	"maps"
	"net/http"
	"net/http/httptest"
	"reflect"
	"slices"
	"strings"
	"testing"

	"go.vipengele.org/httpserver/openapi"
)

// action is a request of the maintainer.
type action struct{ method, path, body string }

var (
	answerSeeded  = action{http.MethodPut, "/api/v1/executions/exec-358/questions/q-358-1/answer", `{"option":0}`}
	answerArrived = action{http.MethodPut, "/api/v1/executions/exec-402/questions/q-402-1/answer", `{"option":1}`}
	merge59       = merge(factory, 59, "59e0f259e0f259e0f259e0f259e0f259e0f259e0")
	merge71       = merge(factory, 71, "71b2e471b2e471b2e471b2e471b2e471b2e471b2")
	pauseAll      = action{http.MethodPut, "/api/v1/dispatch/pause", ""}
	resumeAll     = action{http.MethodDelete, "/api/v1/dispatch/pause", ""}
)

func merge(repository string, number int, headCommit string) action {
	return action{http.MethodPut, fmt.Sprintf("/api/v1/pull-requests/%s/%d/merge", repository, number),
		`{"headCommit":"` + headCommit + `","confirmed":true}`}
}

func hashOf(number int) string {
	return "sha256:" + strings.Repeat(fmt.Sprintf("%03db", number), 16)
}

func queue(repository string, number int, rest string) action {
	return action{http.MethodPut, fmt.Sprintf("/api/v1/backlog/%s/%d/queue", repository, number),
		`{"bodyHash":"` + hashOf(number) + `"` + rest + `}`}
}

func cancel(id string) action {
	return action{http.MethodPut, "/api/v1/executions/" + id + "/cancellation", ""}
}

// do sends a, which must succeed.
func do(t *testing.T, server *httptest.Server, a action) {
	t.Helper()
	if response, body := call(t, server, a.method, a.path, a.body); response.StatusCode != http.StatusOK {
		t.Fatalf("%s %s: %d %s", a.method, a.path, response.StatusCode, body)
	}
}

// inboxIDs reads the ids of the inbox.
func inboxIDs(t *testing.T, server *httptest.Server) []string {
	t.Helper()
	return ids(read[inbox](t, server, "/api/v1/inbox").Items)
}

func without(all []string, gone ...string) []string {
	return slices.DeleteFunc(slices.Clone(all), func(id string) bool { return slices.Contains(gone, id) })
}

func TestAnActionRemovesTheItemItIsAbout(t *testing.T) {
	m, server := start(t, nil)
	feature := fmt.Sprintf(`,"items":[{"repository":%q,"number":391,"bodyHash":%q},{"repository":%q,"number":393,"bodyHash":%q}]`,
		toolkit, hashOf(391), toolkit, hashOf(393))
	for name, tc := range map[string]struct {
		action action
		gone   []string
		crate  string
	}{
		"an answer": {answerSeeded, []string{"inbox-358"}, "detailing: A Feature is queued as a whole"},
		"an answer to an arrival, which waits twice": {
			answerArrived, []string{"inbox-arrival-1", "inbox-arrival-6"}, "detailing: " + arrivals[0].Title,
		},
		"a merge":               {merge59, []string{"inbox-59"}, "merge: Copy the Initiative, Feature and Stub terms"},
		"a merge of an arrival": {merge71, []string{"inbox-arrival-2"}, "merge: " + arrivals[1].Title},
		"a queue":               {queue(toolkit, 391, ""), []string{"inbox-391"}, "backlog: Declare a critical surface"},
		"a queue of an arrival": {queue(toolkit, 395, ""), []string{"inbox-arrival-5"}, "backlog: " + arrivals[4].Title},
		"a queue again":         {queue(toolkit, 394, ""), []string{"inbox-arrival-3"}, "build: " + arrivals[2].Title},
		"a queue of a Feature": {
			queue(toolkit, 390, feature), []string{"inbox-391", "inbox-393"}, "backlog: Name the critical files in the review summary",
		},
		"a queue with an answer": {
			queue(toolkit, 150, `,"answer":"lean"`), []string{"inbox-150"}, "build: Collect from onboarded repos with an opt-in stack",
		},
		"passes": {queue(toolkit, 389, `,"passes":2`), []string{"inbox-389"}, "build: Let any manifest node say inherit"},
		"fixes": {
			action{http.MethodPost, "/api/v1/pull-requests/" + factory + "/47/fixes", `{"headCommit":"47c3d847c3d847c3d847c3d847c3d847c3d847c3"}`},
			[]string{"inbox-47"}, "review: Bump vipengele cli core from 0.1.0 to 0.4.0",
		},
	} {
		t.Run(name, func(t *testing.T) {
			change(t, server, reset)
			for range len(arrivals) + 1 {
				change(t, server, arrival)
			}
			before, placed := inboxIDs(t, server), crates(t, server)
			changes, stop := m.Subscribe()
			defer stop()
			do(t, server, tc.action)
			if !signalled(changes) {
				t.Error("it signals nothing")
			}
			if got, want := inboxIDs(t, server), without(before, tc.gone...); len(want) != len(before)-len(tc.gone) || !slices.Equal(got, want) {
				t.Errorf("it leaves %v, want %v", got, want)
			}
			if !slices.Contains(placed, tc.crate) || slices.Contains(crates(t, server), tc.crate) {
				t.Errorf("crate %q does not leave the stations", tc.crate)
			}
			checkCounts(t, m, server)
			do(t, server, tc.action)
			if signalled(changes) {
				t.Error("the same request again signals a change")
			}
		})
	}
}

func TestAnActionLeavesTheItemsItIsNotAbout(t *testing.T) {
	m, server := start(t, nil)
	change(t, server, arrival)
	before := inboxIDs(t, server)
	changes, stop := m.Subscribe()
	defer stop()
	for name, a := range map[string]action{
		"another question of the Execution":     {http.MethodPut, "/api/v1/executions/exec-358/questions/q-358-0/answer", `{"option":0}`},
		"an Execution with no item":             {http.MethodPut, "/api/v1/executions/exec-407/questions/q-358-1/answer", `{"option":0}`},
		"the same number in another repository": merge(toolkit, 59, "59e0f259e0f259e0f259e0f259e0f259e0f259e0"),
		"an issue with a pull request's number": queue(factory, 59, ""),
		"a pull request with an issue's number": merge(toolkit, 391, "59e0f259e0f259e0f259e0f259e0f259e0f259e0"),
		"an issue whose Execution asks":         queue(toolkit, 402, ""),
	} {
		do(t, server, a)
		if got := inboxIDs(t, server); !slices.Equal(got, before) || signalled(changes) {
			t.Errorf("%s: leaves %v, want %v and no signal", name, got, before)
		}
	}
	// A refused request has no effect.
	if response, _ := call(t, server, merge59.method, merge59.path, `{}`); response.StatusCode != http.StatusBadRequest {
		t.Errorf("a merge without headCommit: %d, want 400", response.StatusCode)
	}
	if got := inboxIDs(t, server); !slices.Equal(got, before) {
		t.Errorf("a refused merge leaves %v", got)
	}
}

// A settlement takes the newest arrival that is left, and an item of the cases only when none is.
func TestASettlementAfterAnActionTakesArrivalsFirst(t *testing.T) {
	_, server := start(t, nil)
	seeded := inboxIDs(t, server)
	check := func(after string, want ...string) {
		t.Helper()
		if got := inboxIDs(t, server); !slices.Equal(got, want) {
			t.Fatalf("after %s: %v, want %v", after, got, want)
		}
	}
	for range 3 {
		change(t, server, arrival)
	}
	do(t, server, merge71)
	left := slices.Concat(seeded, []string{"inbox-arrival-1", "inbox-arrival-3"})
	check("a merge of the second arrival", left...)
	do(t, server, merge59)
	check("a merge of an item of the cases", without(left, "inbox-59")...)
	change(t, server, settlement)
	check("a settlement", without(left, "inbox-59", "inbox-arrival-3")...)
	change(t, server, arrival)
	check("another arrival", append(without(left, "inbox-59", "inbox-arrival-3"), "inbox-arrival-4")...)
	change(t, server, settlement)
	do(t, server, answerArrived)
	check("an answer to the last arrival", without(seeded, "inbox-59")...)
	change(t, server, settlement)
	check("a settlement with no arrival left", without(seeded, "inbox-59")[1:]...)
}

// Every order of five arrivals, actions and settlements leaves what a list that marks each item as
// arrived or not leaves, and a crate for the work of each item that arrived.
func TestEveryOrderOfArrivalsActionsAndSettlements(t *testing.T) {
	m, err := Load(t.Context(), Cases)
	if err != nil {
		t.Fatal(err)
	}
	type waiting struct {
		id      string
		arrived bool
	}
	var seeded []waiting
	for _, id := range ids(m.Inbox()) {
		seeded = append(seeded, waiting{id, false})
	}
	merged := func(number int64) {
		if err := m.rememberPullRequest(t.Context(), &openapi.Request[any]{
			Path: map[string]any{"owner": "pedromvgomes", "name": "agentic-toolkit-factory", "number": number},
		}); err != nil {
			t.Fatal(err)
		}
	}
	// The arrivals come round after five, so the second, the seventh and the twelfth are pull request 71.
	steps := []string{"arrival", "settlement", "merge 71", "merge 59"}
	const length = 5
	total := 1
	for range length {
		total *= len(steps)
	}
	for order := range total {
		// Each order runs from the cases, and from more than one round of arrivals.
		for _, before := range []int{0, len(arrivals) + 2} {
			m.reset()
			model, arrived := slices.Clone(seeded), 0
			arrive := func() {
				m.arrive()
				arrived++
				model = append(model, waiting{fmt.Sprintf("inbox-arrival-%d", arrived), true})
			}
			for range before {
				arrive()
			}
			var taken []string
			for rest, i := order, 0; i < length; rest, i = rest/len(steps), i+1 {
				step := steps[rest%len(steps)]
				taken = append(taken, step)
				switch step {
				case "arrival":
					arrive()
				case "settlement":
					m.settle()
					at := 0
					if last := len(model) - 1; model[last].arrived {
						at = last
					}
					model = slices.Delete(model, at, at+1)
				case "merge 71":
					merged(71)
					model = slices.DeleteFunc(model, func(w waiting) bool {
						return w.id == "inbox-arrival-2" || w.id == "inbox-arrival-7" || w.id == "inbox-arrival-12"
					})
				case "merge 59":
					merged(59)
					model = slices.DeleteFunc(model, func(w waiting) bool { return w.id == "inbox-59" })
				}
				items := m.Inbox()
				if !slices.EqualFunc(items, model, func(item Item, w waiting) bool { return item.ID == w.id }) {
					t.Fatalf("%d arrivals, then %v: %v, want %v", before, taken, ids(items), model)
				}
				for _, item := range items {
					if strings.HasPrefix(item.ID, "inbox-arrival-") && !slices.ContainsFunc(m.stations, func(s Station) bool {
						return slices.ContainsFunc(s.Crates, func(crate Crate) bool { return sameWork(item, crate) })
					}) {
						t.Fatalf("%d arrivals, then %v: %s waits with no crate", before, taken, item.ID)
					}
				}
			}
		}
	}
}

// executionsByID reads the list, whose query may be "".
func executionsByID(t *testing.T, server *httptest.Server, query string) map[string]map[string]any {
	t.Helper()
	found := map[string]map[string]any{}
	for _, row := range read[struct {
		Executions []map[string]any `json:"executions"`
	}](t, server, "/api/v1/executions"+query).Executions {
		found[row["id"].(string)] = row
	}
	return found
}

// heldOn returns the free slots and the leases held on each harness.
func heldOn(t *testing.T, server *httptest.Server) (int, map[string]int) {
	t.Helper()
	dispatch := read[struct {
		Slots struct {
			Free int `json:"free"`
		} `json:"slots"`
		Harnesses []harnessRow `json:"harnesses"`
	}](t, server, "/api/v1/dispatch")
	held := map[string]int{}
	for _, harness := range dispatch.Harnesses {
		held[harness.Harness] = harness.Leases.Held
	}
	return dispatch.Slots.Free, held
}

func TestACancellationEndsTheExecutionAndFreesItsSlot(t *testing.T) {
	m, server := start(t, nil)
	detail := read[map[string]any](t, server, "/api/v1/executions/exec-407")
	waiting, queued := inboxIDs(t, server), executionsByID(t, server, "?status=queued")
	changes, stop := m.Subscribe()
	defer stop()

	// Twice, since the second request succeeds and frees nothing more.
	for _, signals := range []bool{true, false} {
		do(t, server, cancel("exec-407"))
		if signalled(changes) != signals {
			t.Errorf("a cancellation signals: %t, want %t", !signals, signals)
		}
		if running := slices.Collect(maps.Keys(executionsByID(t, server, "?status=running"))); !slices.Equal(running, []string{"exec-448"}) {
			t.Errorf("%v run, want exec-448", running)
		}
		if free, held := heldOn(t, server); free != 2 || held["claude"] != 1 || held["codex"] != 0 {
			t.Errorf("%d slots are free and %v leases held, want 2 and 1 of claude", free, held)
		}
	}
	ended := executionsByID(t, server, "?status=cancelled")["exec-407"]
	if ended == nil || ended["endedAt"] == nil || ended["progress"] != nil {
		t.Errorf("the cancelled Execution is listed as %v", ended)
	}
	if got := executionsByID(t, server, "?status=queued"); !reflect.DeepEqual(got, queued) {
		t.Errorf("the queued are %v, want %v", got, queued)
	}
	if got := read[map[string]any](t, server, "/api/v1/executions/exec-407"); !reflect.DeepEqual(got, detail) {
		t.Errorf("the detail is %v, want %v", got, detail)
	}
	if got := inboxIDs(t, server); !slices.Equal(got, waiting) {
		t.Errorf("the inbox holds %v, want %v", got, waiting)
	}

	// One that is queued has no slot, and one that has ended stays as it ended.
	do(t, server, cancel("exec-408"))
	if row := executionsByID(t, server, "")["exec-408"]; row["status"] != "cancelled" || row["queue"] != nil || !signalled(changes) {
		t.Errorf("a queued Execution is listed as %v after its cancellation", row)
	}
	do(t, server, cancel("exec-389"))
	if row := executionsByID(t, server, "")["exec-389"]; row["status"] != "succeeded" || signalled(changes) {
		t.Errorf("an Execution that had ended is listed as %v after a cancellation", row)
	}
	if free, _ := heldOn(t, server); free != 2 {
		t.Errorf("%d slots are free, want 2", free)
	}
}

func TestAPauseHoldsTheQueuedUntilTheResume(t *testing.T) {
	m, server := start(t, nil)
	dispatch, all := read[map[string]any](t, server, "/api/v1/dispatch"), executionsByID(t, server, "")
	changes, stop := m.Subscribe()
	defer stop()

	do(t, server, pauseAll)
	if !signalled(changes) {
		t.Error("a pause signals nothing")
	}
	paused := read[map[string]any](t, server, "/api/v1/dispatch")
	if pause, _ := paused["pause"].(map[string]any); pause["by"] != "person" {
		t.Errorf("the pause is %v", paused["pause"])
	}
	delete(paused, "pause")
	if !reflect.DeepEqual(paused, dispatch) {
		t.Errorf("a pause changes dispatch to %v, want %v", paused, dispatch)
	}
	queued := 0
	for id, row := range executionsByID(t, server, "") {
		if row["status"] != "queued" {
			if !reflect.DeepEqual(row, all[id]) {
				t.Errorf("a pause changes %s to %v", id, row)
			}
			continue
		}
		queued++
		if held := row["queue"].(map[string]any)["heldBy"]; !reflect.DeepEqual(held, map[string]any{"kind": "dispatch_paused"}) {
			t.Errorf("%s is held by %v", id, held)
		}
	}
	if queued != 2 {
		t.Errorf("%d are queued, want 2", queued)
	}

	// What is written answers with the state after it, a slot freed meanwhile included.
	do(t, server, cancel("exec-407"))
	<-changes
	_, body := call(t, server, resumeAll.method, resumeAll.path, "")
	if !signalled(changes) || !strings.Contains(body, `"free":2`) {
		t.Errorf("a resume signals nothing or answers %s", body)
	}
	if got := read[map[string]any](t, server, "/api/v1/dispatch"); got["pause"] != nil {
		t.Errorf("the pause after the resume is %v", got["pause"])
	}
	for id, row := range executionsByID(t, server, "?status=queued") {
		if !reflect.DeepEqual(row, all[id]) {
			t.Errorf("a resume leaves %s as %v, want %v", id, row, all[id])
		}
	}
}

// The case a dispatch is answered from may be written with a pause, which is not one the maintainer set.
func TestDispatchHasNoPauseWhileNoneIsKept(t *testing.T) {
	m, _ := start(t, nil)
	body := map[string]json.RawMessage{
		"slots":     json.RawMessage(`{"total":1,"free":1}`),
		"harnesses": json.RawMessage(`[]`),
		"pause":     json.RawMessage(`{"by":"person"}`),
	}
	if err := m.updateDispatch(nil, body); err != nil {
		t.Fatal(err)
	}
	if pause, ok := body["pause"]; ok {
		t.Errorf("dispatch has the pause %s", pause)
	}
}

func TestAResetForgetsTheActions(t *testing.T) {
	_, server := start(t, nil)
	answers := func() []map[string]any {
		var all []map[string]any
		for _, path := range []string{"/api/v1/inbox", "/api/v1/summary", "/api/v1/executions", "/api/v1/dispatch"} {
			all = append(all, read[map[string]any](t, server, path))
		}
		return all
	}
	seeded := answers()
	// Twice, so that an action after a reset leaves what the next one puts back.
	for range 2 {
		for _, a := range []action{answerSeeded, merge59, cancel("exec-407"), pauseAll} {
			do(t, server, a)
		}
		change(t, server, reset)
		if got := answers(); !reflect.DeepEqual(got, seeded) {
			t.Errorf("after a reset: %v, want %v", got, seeded)
		}
	}
}

// inPlace are the actions that are done without opening the item.
var inPlace = []string{"merge", "review_release", "queue", "allow_passes", "send_for_fixes"}

// The detail is what a dialog shows and sends, so that of another item vouches for the wrong body or
// merges the wrong commit.
func TestEveryItemWithAnInPlaceActionReadsItsOwnDetail(t *testing.T) {
	m, server := start(t, nil)
	for range arrivals {
		change(t, server, arrival)
	}
	offers := func(actions []Action, want Action) bool {
		return slices.ContainsFunc(actions, func(a Action) bool { return a.Kind == want.Kind && a.Confirm == want.Confirm })
	}
	hashes, seen := map[string]string{}, map[string]int{}
	for _, item := range m.Inbox() {
		if item.Type == "decision_to_make" && item.ExecutionID != "" {
			seen["answer"]++
			detail := read[struct {
				ID       string `json:"id"`
				Status   string `json:"status"`
				Feature  *Ref   `json:"feature"`
				Question struct {
					Kind    string `json:"kind"`
					Text    string `json:"text"`
					Options []any  `json:"options"`
				} `json:"question"`
			}](t, server, "/api/v1/executions/"+item.ExecutionID)
			if detail.ID != item.ExecutionID || detail.Status != "waiting" || detail.Question.Kind != "question" ||
				detail.Question.Text != item.Title || len(detail.Question.Options) == 0 ||
				detail.Feature == nil || *detail.Feature != *item.Issue {
				t.Errorf("%s reads %s", item.ID, show(detail))
			}
		}
		for _, a := range item.Actions {
			if !slices.Contains(inPlace, a.Kind) {
				continue
			}
			seen[a.Kind]++
			if item.PullRequest != nil {
				detail := read[struct {
					PullRequest Ref    `json:"pullRequest"`
					HeadCommit  string `json:"headCommit"`
					State       string `json:"state"`
				}](t, server, fmt.Sprintf("/api/v1/pull-requests/%s/%d", item.PullRequest.Repository, item.PullRequest.Number))
				state := "ready"
				if a.Kind == "send_for_fixes" {
					state = "needs_you"
				}
				if detail.PullRequest != *item.PullRequest || detail.HeadCommit != item.HeadCommit || detail.State != state {
					t.Errorf("%s, of %s, reads %s", item.ID, item.HeadCommit, show(detail))
				}
				continue
			}
			detail := read[struct {
				Kind     string   `json:"kind"`
				Issue    Ref      `json:"issue"`
				BodyHash string   `json:"bodyHash"`
				Actions  []Action `json:"actions"`
			}](t, server, fmt.Sprintf("/api/v1/backlog/%s/%d", item.Issue.Repository, item.Issue.Number))
			// The cases write the number of an item into its hash, which the inbox does not hold.
			if detail.Kind != "item" || detail.Issue != *item.Issue || detail.BodyHash != hashOf(item.Issue.Number) ||
				!offers(detail.Actions, a) {
				t.Errorf("%s reads %s", item.ID, show(detail))
			}
			hashes[fmt.Sprint(item.Issue.Number)] = detail.BodyHash
		}
	}
	for _, kind := range append([]string{"answer"}, inPlace...) {
		if seen[kind] == 0 {
			t.Errorf("no item has the action %s", kind)
		}
	}
	feature := read[struct {
		Items []struct {
			Issue    Ref    `json:"issue"`
			BodyHash string `json:"bodyHash"`
		} `json:"items"`
	}](t, server, "/api/v1/backlog/"+toolkit+"/390")
	for _, item := range feature.Items {
		if item.BodyHash != hashes[fmt.Sprint(item.Issue.Number)] {
			t.Errorf("the Feature has %s for item %d, whose own detail has %s", item.BodyHash, item.Issue.Number, hashes[fmt.Sprint(item.Issue.Number)])
		}
	}
}
