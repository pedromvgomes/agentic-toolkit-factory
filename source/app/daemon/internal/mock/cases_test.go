package mock

import (
	"cmp"
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"net/http/httptest"
	"net/url"
	"reflect"
	"slices"
	"strings"
	"testing"

	restapi "github.com/pedromvgomes/agentic-toolkit-factory/contracts/rest-api"
	"go.vipengele.org/httpserver/openapi"
)

// A route without a general case is logged and not failed, so that a route can join the contract
// before it has one.
func TestCasesFitTheContract(t *testing.T) {
	cases, err := openapi.LoadCases(t.Context(), Cases, restapi.Document)
	if err != nil {
		t.Fatal(err)
	}
	for _, operation := range cases.WithoutGeneral() {
		t.Logf("no general case: %s (%s %s)", operation.ID, operation.Method, operation.Path)
	}
}

func TestCasesNarrowToOneRepository(t *testing.T) {
	const narrowed = "repository=pedromvgomes%2Fagentic-toolkit-factory"
	const several = narrowed + "&repository=pedromvgomes%2Fagentic-toolkit"
	const factory = "pedromvgomes/agentic-toolkit-factory"
	server := serve(t, Cases)
	get := func(path string) (string, map[string]any) {
		t.Helper()
		response, body := call(t, server, http.MethodGet, path, "")
		var answer map[string]any
		if response.StatusCode != http.StatusOK || json.Unmarshal([]byte(body), &answer) != nil {
			t.Fatalf("%s: %d %s", path, response.StatusCode, body)
		}
		return body, answer
	}
	for _, path := range []string{
		"/api/v1/inbox", "/api/v1/summary", "/api/v1/executions", "/api/v1/pull-requests",
		"/api/v1/backlog", "/api/v1/deferred-findings",
	} {
		general, _ := get(path)
		body, answer := get(path + "?" + narrowed)
		if body == general {
			t.Errorf("%s: narrowed answers the general case", path)
		}
		// The inbox, the summary's stations and the Executions are narrowed to each choice of
		// repositories.
		narrows := slices.Contains([]string{"/api/v1/inbox", "/api/v1/summary", "/api/v1/executions"}, path)
		if other, _ := get(path + "?" + several); !narrows && other != general {
			t.Errorf("%s: several repositories do not answer the general case", path)
		}
		// elsewhere is about the repositories left out.
		delete(answer, "elsewhere")
		// An Initiative with work in the repository is shown whole, its items in others included.
		if path == "/api/v1/backlog" {
			for _, initiative := range answer["initiatives"].([]any) {
				if !slices.Contains(repositories(initiative), factory) {
					t.Errorf("%s: an Initiative has no work in %s", path, factory)
				}
			}
			delete(answer, "initiatives")
		}
		for _, repository := range repositories(answer) {
			if repository != factory {
				t.Errorf("%s: narrowed holds an entry of %s", path, repository)
			}
		}
	}
}

func TestCasesNarrowTheInboxToEveryChoiceOfRepositories(t *testing.T) {
	const toolkit = "pedromvgomes/agentic-toolkit"
	const factory = "pedromvgomes/agentic-toolkit-factory"
	const driver = "pedromvgomes/agentic-driver"
	type elsewhere struct {
		NeedsYou     int            `json:"needsYou"`
		MostBlocking map[string]any `json:"mostBlocking"`
		Repositories []struct {
			Repository string `json:"repository"`
			NeedsYou   int    `json:"needsYou"`
		} `json:"repositories"`
	}
	type inbox struct {
		GitHub    map[string]any   `json:"github"`
		Items     []map[string]any `json:"items"`
		Elsewhere *elsewhere       `json:"elsewhere"`
	}
	server := serve(t, Cases)
	get := func(path string, answer any) {
		t.Helper()
		response, body := call(t, server, http.MethodGet, path, "")
		if response.StatusCode != http.StatusOK || json.Unmarshal([]byte(body), answer) != nil {
			t.Fatalf("%s: %d %s", path, response.StatusCode, body)
		}
	}
	var general inbox
	get("/api/v1/inbox", &general)
	var covered struct {
		Repositories []struct {
			Repository string `json:"repository"`
			NeedsYou   int    `json:"needsYou"`
		} `json:"repositories"`
	}
	get("/api/v1/repositories", &covered)
	for _, chosen := range [][]string{
		{toolkit}, {factory}, {driver}, {toolkit, factory}, {toolkit, driver}, {factory, driver},
	} {
		query := url.Values{"repository": chosen}.Encode()
		var answer inbox
		get("/api/v1/inbox?"+query, &answer)
		var want, rest []map[string]any
		for _, item := range general.Items {
			if repository, _ := item["repository"].(string); slices.Contains(chosen, repository) {
				want = append(want, item)
			} else {
				rest = append(rest, item)
			}
		}
		if !slices.EqualFunc(answer.Items, want, func(a, b map[string]any) bool { return reflect.DeepEqual(a, b) }) {
			t.Errorf("%s: holds %v, want %v", query, answer.Items, want)
		}
		if !reflect.DeepEqual(answer.GitHub, general.GitHub) {
			t.Errorf("%s: github is %v", query, answer.GitHub)
		}
		var left, counted []string
		needsYou := 0
		for _, row := range covered.Repositories {
			if !slices.Contains(chosen, row.Repository) {
				left = append(left, fmt.Sprint(row.Repository, " ", row.NeedsYou))
				needsYou += row.NeedsYou
			}
		}
		if needsYou != len(rest) {
			t.Errorf("%s: listRepositories counts %d left out, the general case holds %d", query, needsYou, len(rest))
		}
		if answer.Elsewhere == nil {
			if len(rest) > 0 {
				t.Errorf("%s: no elsewhere, %d items are left out", query, len(rest))
			}
			continue
		}
		for _, row := range answer.Elsewhere.Repositories {
			counted = append(counted, fmt.Sprint(row.Repository, " ", row.NeedsYou))
		}
		if answer.Elsewhere.NeedsYou != needsYou || !slices.Equal(counted, left) {
			t.Errorf("%s: elsewhere counts %d as %v, want %d as %v",
				query, answer.Elsewhere.NeedsYou, counted, needsYou, left)
		}
		if len(rest) == 0 || !reflect.DeepEqual(answer.Elsewhere.MostBlocking, rest[0]) {
			t.Errorf("%s: mostBlocking is %v", query, answer.Elsewhere.MostBlocking)
		}
	}
}

func TestCasesNarrowTheStationsAndExecutionsToEveryChoiceOfRepositories(t *testing.T) {
	const toolkit = "pedromvgomes/agentic-toolkit"
	const factory = "pedromvgomes/agentic-toolkit-factory"
	const driver = "pedromvgomes/agentic-driver"
	type summary struct {
		totals   map[string]any
		stations []Station
	}
	server := serve(t, Cases)
	get := func(path string, answer any) {
		t.Helper()
		response, body := call(t, server, http.MethodGet, path, "")
		if response.StatusCode != http.StatusOK || json.Unmarshal([]byte(body), answer) != nil {
			t.Fatalf("%s: %d %s", path, response.StatusCode, body)
		}
	}
	summaryOf := func(query string) summary {
		t.Helper()
		var answer summary
		var stations struct {
			Stations []Station `json:"stations"`
		}
		get("/api/v1/summary?"+query, &answer.totals)
		get("/api/v1/summary?"+query, &stations)
		delete(answer.totals, "stations")
		answer.stations = stations.Stations
		return answer
	}
	type list struct {
		Executions []execution `json:"executions"`
	}
	general, narrowedToFactory := summaryOf(""), summaryOf(url.Values{"repository": {factory}}.Encode())
	var all list
	get("/api/v1/executions", &all)
	for _, chosen := range [][]string{
		{toolkit}, {factory}, {driver}, {toolkit, factory}, {toolkit, driver}, {factory, driver},
	} {
		query := url.Values{"repository": chosen}.Encode()
		answer := summaryOf(query)
		totals := general.totals
		if slices.Equal(chosen, []string{factory}) {
			totals = narrowedToFactory.totals
		}
		if !reflect.DeepEqual(answer.totals, totals) {
			t.Errorf("%s: totals are %s, want %s", query, show(answer.totals), show(totals))
		}
		var want []Station
		for _, station := range general.stations {
			kept := Station{Station: station.Station, Crates: []Crate{}}
			for _, placed := range station.Crates {
				if slices.Contains(chosen, placed.Repository) {
					kept.Crates = append(kept.Crates, placed)
					if station.Station != "build" || placed.State == "running" {
						kept.Count++
					}
				}
			}
			want = append(want, kept)
		}
		if !reflect.DeepEqual(answer.stations, want) {
			t.Errorf("%s: stations are %s, want %s", query, show(answer.stations), show(want))
		}
		var narrowed list
		get("/api/v1/executions?"+query, &narrowed)
		kept := []execution{}
		for _, e := range all.Executions {
			if slices.Contains(chosen, e.Repository) {
				kept = append(kept, e)
			}
		}
		if !reflect.DeepEqual(narrowed.Executions, kept) {
			t.Errorf("%s: executions are %s, want %s", query, show(narrowed.Executions), show(kept))
		}
	}
}

func TestCasesFilterTheExecutionsByStatus(t *testing.T) {
	const factory = "pedromvgomes/agentic-toolkit-factory"
	server := serve(t, Cases)
	list := func(query url.Values) []execution {
		t.Helper()
		response, body := call(t, server, http.MethodGet, "/api/v1/executions?"+query.Encode(), "")
		var answer struct {
			Executions []execution `json:"executions"`
		}
		if response.StatusCode != http.StatusOK || json.Unmarshal([]byte(body), &answer) != nil {
			t.Fatalf("%v: %d %s", query, response.StatusCode, body)
		}
		return answer.Executions
	}
	all := list(nil)
	for _, query := range []url.Values{
		{"status": {"running"}},
		{"status": {"queued", "waiting"}},
		{"status": {"waiting"}, "repository": {factory}},
		{"status": {"paused"}},
	} {
		want := []execution{}
		for _, e := range all {
			if slices.Contains(query["status"], e.Status) &&
				(!query.Has("repository") || slices.Contains(query["repository"], e.Repository)) {
				want = append(want, e)
			}
		}
		if got := list(query); !reflect.DeepEqual(got, want) {
			t.Errorf("%v: holds %s, want %s", query, show(got), show(want))
		}
	}
}

func TestCasesOrderTheInboxByAge(t *testing.T) {
	const toolkit = "pedromvgomes/agentic-toolkit"
	server := serve(t, Cases)
	list := func(query url.Values) []Item {
		t.Helper()
		response, body := call(t, server, http.MethodGet, "/api/v1/inbox?"+query.Encode(), "")
		var answer struct {
			Items []Item `json:"items"`
		}
		if response.StatusCode != http.StatusOK || json.Unmarshal([]byte(body), &answer) != nil {
			t.Fatalf("%v: %d %s", query, response.StatusCode, body)
		}
		return answer.Items
	}
	byAge := func(a, b Item) int { return a.Since.Compare(b.Since) }
	for _, query := range []url.Values{{}, {"repository": {toolkit}}} {
		want := list(query)
		if slices.IsSortedFunc(want, byAge) {
			t.Fatalf("%v: most blocking first is also oldest first", query)
		}
		slices.SortStableFunc(want, byAge)
		query.Set("order", "oldest")
		if got := list(query); !reflect.DeepEqual(got, want) {
			t.Errorf("%v: holds %s, want %s", query, show(got), show(want))
		}
	}
}

type pullRequestRow struct {
	State       string `json:"state"`
	PullRequest struct {
		Repository string `json:"repository"`
		Number     int    `json:"number"`
	} `json:"pullRequest"`
}

type pullRequestList struct {
	Total        *int             `json:"total"`
	PullRequests []pullRequestRow `json:"pullRequests"`
	Elsewhere    any              `json:"elsewhere"`
}

func listPullRequests(t *testing.T, server *httptest.Server, path string) pullRequestList {
	t.Helper()
	response, body := call(t, server, http.MethodGet, path, "")
	var answer pullRequestList
	if response.StatusCode != http.StatusOK || json.Unmarshal([]byte(body), &answer) != nil {
		t.Fatalf("%s: %d %s", path, response.StatusCode, body)
	}
	return answer
}

func TestCasesAnswerAStateQueryWithRowsOfThoseStates(t *testing.T) {
	const factory = "pedromvgomes/agentic-toolkit-factory"
	const list = "/api/v1/pull-requests?"
	const narrowed = "repository=pedromvgomes%2Fagentic-toolkit-factory"
	server := serve(t, Cases)
	for _, repository := range []string{"", narrowed} {
		all := listPullRequests(t, server, list+repository)
		for _, states := range [][]string{{"needs_you"}, {"moving"}, {"ready"}, {"held"}, {"ready", "held"}} {
			path := list + "state=" + strings.Join(states, "&state=")
			if repository != "" {
				path += "&" + repository
			}
			answer := listPullRequests(t, server, path)
			var want []pullRequestRow
			for _, row := range all.PullRequests {
				if slices.Contains(states, row.State) {
					want = append(want, row)
				}
			}
			if !slices.Equal(answer.PullRequests, want) {
				t.Errorf("%s: holds %v, want %v", path, answer.PullRequests, want)
			}
			if repository == "" && len(answer.PullRequests) == 0 {
				t.Errorf("%s: holds no row", path)
			}
			for _, row := range answer.PullRequests {
				if repository != "" && row.PullRequest.Repository != factory {
					t.Errorf("%s: holds a row of %s", path, row.PullRequest.Repository)
				}
			}
			if answer.Total != nil || !reflect.DeepEqual(answer.Elsewhere, all.Elsewhere) {
				t.Errorf("%s: total or elsewhere differs from the answer without state", path)
			}
		}
	}
}

func TestCasesAnswerAMergedQueryWithMergedRows(t *testing.T) {
	const factory = "pedromvgomes/agentic-toolkit-factory"
	const merged = "/api/v1/pull-requests?state=merged&since=2001-02-03T04%3A05%3A06Z"
	server := serve(t, Cases)
	for _, path := range []string{merged, merged + "&repository=pedromvgomes%2Fagentic-toolkit-factory"} {
		answer := listPullRequests(t, server, path)
		if answer.Total == nil || *answer.Total != len(answer.PullRequests) {
			t.Errorf("%s: total is not the number of rows", path)
		}
		if path == merged && len(answer.PullRequests) == 0 {
			t.Errorf("%s: holds no row", path)
		}
		for _, row := range answer.PullRequests {
			if row.State != "merged" {
				t.Errorf("%s: holds a %s row", path, row.State)
			}
			if path != merged && row.PullRequest.Repository != factory {
				t.Errorf("%s: holds a row of %s", path, row.PullRequest.Repository)
			}
		}
		if path != merged && (answer.Total == nil || *answer.Total != 0) {
			t.Errorf("%s: total is not 0", path)
		}
	}
}

func TestCasesRefuseAQueryThatBreaksTheMergedRules(t *testing.T) {
	const list = "/api/v1/pull-requests?"
	const since = "since=2001-02-03T04%3A05%3A06Z"
	server := serve(t, Cases)
	for query, status := range map[string]int{
		"state=merged":                      http.StatusBadRequest,
		"state=merged&state=ready&" + since: http.StatusBadRequest,
		since:                               http.StatusBadRequest,
		"cursor=eyJwIjoyfQ":                 http.StatusBadRequest,
		"state=merged&cursor=eyJwIjoyfQ&" + since: http.StatusOK,
	} {
		response, body := call(t, server, http.MethodGet, list+query, "")
		var problem struct {
			Code string `json:"code"`
		}
		if response.StatusCode != status {
			t.Errorf("%s: %d %s", query, response.StatusCode, body)
		} else if status == http.StatusBadRequest &&
			(response.Header.Get("Content-Type") != "application/problem+json" ||
				json.Unmarshal([]byte(body), &problem) != nil || problem.Code != "bad_request") {
			t.Errorf("%s: %s %s", query, response.Header.Get("Content-Type"), body)
		}
	}
}

// The patches hold no context lines, so a hunk header counts exactly its `-` and `+` lines.
func TestCasesCountTheLinesTheirPatchesHold(t *testing.T) {
	const pullRequest = "/api/v1/pull-requests/pedromvgomes/agentic-toolkit/465"
	server := serve(t, Cases)
	type lines struct {
		LinesAdded   int `json:"linesAdded"`
		LinesRemoved int `json:"linesRemoved"`
	}
	var files struct {
		Files []struct {
			lines
			Path  string `json:"path"`
			Patch string `json:"patch"`
		} `json:"files"`
	}
	var detail struct {
		Changes lines `json:"changes"`
	}
	for path, answer := range map[string]any{pullRequest + "/files": &files, pullRequest: &detail} {
		response, body := call(t, server, http.MethodGet, path, "")
		if response.StatusCode != http.StatusOK || json.Unmarshal([]byte(body), answer) != nil {
			t.Fatalf("%s: %d %s", path, response.StatusCode, body)
		}
	}
	var sum lines
	for _, file := range files.Files {
		var patched, headed lines
		for line := range strings.Lines(file.Patch) {
			switch line[0] {
			case '+':
				patched.LinesAdded++
			case '-':
				patched.LinesRemoved++
			case '@':
				var from, removed, to, added int
				if _, err := fmt.Sscanf(line, "@@ -%d,%d +%d,%d @@", &from, &removed, &to, &added); err != nil {
					t.Fatalf("%s: %q: %v", file.Path, line, err)
				}
				headed.LinesAdded += added
				headed.LinesRemoved += removed
			}
		}
		if patched != file.lines || headed != file.lines {
			t.Errorf("%s: states %+v, the patch holds %+v and its headers count %+v",
				file.Path, file.lines, patched, headed)
		}
		sum.LinesAdded += file.LinesAdded
		sum.LinesRemoved += file.LinesRemoved
	}
	if len(files.Files) == 0 || sum != detail.Changes {
		t.Errorf("the files sum to %+v, the pull request states %+v", sum, detail.Changes)
	}
}

type ref struct {
	Repository string `json:"repository"`
	Number     int    `json:"number"`
	URL        string `json:"url"`
}

type crate struct {
	State       string `json:"state"`
	Repository  string `json:"repository"`
	Title       string `json:"title"`
	Issue       *ref   `json:"issue"`
	PullRequest *ref   `json:"pullRequest"`
	ExecutionID string `json:"executionId"`
}

type node struct {
	Issue  ref    `json:"issue"`
	Title  string `json:"title"`
	Status struct {
		Kind string `json:"kind"`
	} `json:"status"`
	Items []node `json:"items"`
}

type execution struct {
	ID         string `json:"id"`
	Action     string `json:"action"`
	Repository string `json:"repository"`
	Title      string `json:"title"`
	WorkID     string `json:"workId"`
	Status     string `json:"status"`
	QueuedAt   string `json:"queuedAt"`
	Initiative *ref   `json:"initiative"`
	Feature    *ref   `json:"feature"`
}

// plannedWork returns the crate at new_work of each piece of work that has one, by its workId.
func plannedWork(executions []execution) map[string]crate {
	latest, written := map[string]execution{}, map[string]bool{}
	for _, e := range executions {
		if e.Action != "plan" {
			continue
		}
		written[e.WorkID] = written[e.WorkID] || e.Initiative != nil
		if e.Status != "cancelled" && e.QueuedAt > latest[e.WorkID].QueuedAt {
			latest[e.WorkID] = e
		}
	}
	crates := map[string]crate{}
	for work, e := range latest {
		placed := crate{Repository: e.Repository, Title: e.Title, ExecutionID: e.ID}
		switch e.Status {
		case "waiting":
			placed.State = "waiting"
		case "queued", "running", "paused":
			placed.State = "running"
		case "failed", "blocked", "lost":
			if written[work] {
				continue
			}
			placed.State = "stopped"
		default:
			continue
		}
		crates[work] = placed
	}
	return crates
}

func TestAPieceOfPlannedWorkHasOneCrate(t *testing.T) {
	plan := func(id, work, status string, initiative *ref) execution {
		return execution{ID: id, Action: "plan", WorkID: work, Title: "Same title", Status: status, QueuedAt: id, Initiative: initiative}
	}
	written := &ref{Number: 1}
	for name, test := range map[string]struct {
		executions []execution
		want       map[string]string
	}{
		"a live session that wrote its Initiative stays": {
			[]execution{plan("1", "a", "running", written), plan("2", "b", "waiting", written)},
			map[string]string{"a": "running 1", "b": "waiting 2"},
		},
		"a later attempt takes the place of a stopped one": {
			[]execution{plan("2", "a", "queued", nil), plan("1", "a", "failed", nil)},
			map[string]string{"a": "running 2"},
		},
		"a cancelled attempt leaves the work stopped": {
			[]execution{plan("2", "a", "cancelled", nil), plan("1", "a", "lost", nil)},
			map[string]string{"a": "stopped 1"},
		},
		"a third attempt after a cancelled one shares the crate": {
			[]execution{plan("3", "a", "blocked", nil), plan("2", "a", "cancelled", nil), plan("1", "a", "failed", nil)},
			map[string]string{"a": "stopped 3"},
		},
		"work with the same title keeps its own crate": {
			[]execution{plan("2", "b", "running", nil), plan("1", "a", "failed", nil)},
			map[string]string{"a": "stopped 1", "b": "running 2"},
		},
		"work whose Initiative is written does not stop": {
			[]execution{plan("2", "a", "cancelled", written), plan("1", "a", "failed", nil), plan("3", "b", "failed", written)},
			map[string]string{},
		},
		"finished work leaves": {
			[]execution{plan("2", "a", "succeeded", written), plan("1", "a", "failed", nil)},
			map[string]string{},
		},
	} {
		got := map[string]string{}
		for work, placed := range plannedWork(test.executions) {
			got[work] = placed.State + " " + placed.ExecutionID
		}
		if !reflect.DeepEqual(got, test.want) {
			t.Errorf("%s: %v, want %v", name, got, test.want)
		}
	}
}

// The narrowed cases keep the crates of the repository asked for: an Initiative in the narrowed
// backlog holds work of other repositories too.
func TestCasesPlaceTheWorkAtTheStations(t *testing.T) {
	const factory = "pedromvgomes/agentic-toolkit-factory"
	server := serve(t, Cases)
	for _, narrowed := range []string{"", factory} {
		get := func(path string, answer any) {
			t.Helper()
			if narrowed != "" {
				path += "?" + url.Values{"repository": {narrowed}}.Encode()
			}
			response, body := call(t, server, http.MethodGet, path, "")
			if response.StatusCode != http.StatusOK || json.Unmarshal([]byte(body), answer) != nil {
				t.Fatalf("%s: %d %s", path, response.StatusCode, body)
			}
		}
		var summary struct {
			Stations []struct {
				Station string  `json:"station"`
				Count   int     `json:"count"`
				Crates  []crate `json:"crates"`
			} `json:"stations"`
		}
		var inbox struct {
			Items []struct {
				State       string `json:"state"`
				PullRequest *ref   `json:"pullRequest"`
			} `json:"items"`
		}
		var backlog struct {
			Initiatives []struct {
				Features []node `json:"features"`
			} `json:"initiatives"`
			Unparented []node `json:"unparented"`
		}
		var pullRequests struct {
			PullRequests []struct {
				State       string `json:"state"`
				Title       string `json:"title"`
				PullRequest ref    `json:"pullRequest"`
				Item        *ref   `json:"item"`
			} `json:"pullRequests"`
		}
		var executions struct {
			Executions []execution `json:"executions"`
		}
		get("/api/v1/summary", &summary)
		get("/api/v1/inbox", &inbox)
		get("/api/v1/backlog", &backlog)
		get("/api/v1/pull-requests", &pullRequests)
		get("/api/v1/executions", &executions)

		want := map[string][]crate{}
		place := func(station string, placed crate) {
			if narrowed == "" || placed.Repository == narrowed {
				want[station] = append(want[station], placed)
			}
		}
		itemCrate := func(state string, item node) crate {
			return crate{State: state, Repository: item.Issue.Repository, Title: item.Title, Issue: &item.Issue}
		}

		items := slices.Clone(backlog.Unparented)
		var features []node
		for _, initiative := range backlog.Initiatives {
			for _, feature := range initiative.Features {
				features = append(features, feature)
				items = append(items, feature.Items...)
			}
		}
		stopped, onTheLine := map[ref]bool{}, map[ref]bool{}
		for _, item := range items {
			stopped[item.Issue] = item.Status.Kind == "stopped"
		}
		for _, row := range pullRequests.PullRequests {
			if row.Item != nil && stopped[*row.Item] {
				continue
			}
			placed := crate{
				Repository: row.PullRequest.Repository, Title: row.Title,
				Issue: row.Item, PullRequest: &row.PullRequest,
			}
			station := "review"
			switch row.State {
			case "needs_you":
				for _, entry := range inbox.Items {
					if entry.PullRequest != nil && *entry.PullRequest == row.PullRequest {
						placed.State = entry.State
					}
				}
			case "moving":
				placed.State = "running"
			case "ready":
				station, placed.State = "merge", "ready"
			default:
				continue
			}
			if row.Item != nil {
				onTheLine[*row.Item] = true
			}
			place(station, placed)
		}
		for _, item := range items {
			switch kind := item.Status.Kind; {
			case kind == "stopped":
				place("build", itemCrate("stopped", item))
			case onTheLine[item.Issue]:
			case kind == "running":
				place("build", itemCrate("running", item))
			case kind == "read_and_queue":
				place("backlog", itemCrate("waiting", item))
			}
		}
		for _, item := range backlog.Unparented {
			if item.Status.Kind == "needs_detailing" || item.Status.Kind == "needs_information" {
				place("detailing", itemCrate("idle", item))
			}
		}
		for _, feature := range features {
			placed := itemCrate("idle", feature)
			latest := ""
			for _, execution := range executions.Executions {
				if execution.Action != "detail" || execution.Feature == nil || *execution.Feature != feature.Issue ||
					execution.QueuedAt < latest {
					continue
				}
				latest = execution.QueuedAt
				placed.State, placed.ExecutionID = "idle", ""
				switch execution.Status {
				case "waiting":
					placed.State, placed.ExecutionID = "waiting", execution.ID
				case "queued", "running", "paused":
					placed.State, placed.ExecutionID = "running", execution.ID
				}
			}
			if placed.State == "idle" && len(feature.Items) > 0 && !slices.ContainsFunc(feature.Items, func(item node) bool {
				return item.Status.Kind == "needs_detailing" || item.Status.Kind == "needs_information"
			}) {
				continue
			}
			place("detailing", placed)
		}
		for _, execution := range executions.Executions {
			if (execution.Action == "plan") != (execution.WorkID != "") {
				t.Errorf("%q: %s is a %s with the workId %q", narrowed, execution.ID, execution.Action, execution.WorkID)
			}
		}
		for _, placed := range plannedWork(executions.Executions) {
			place("new_work", placed)
		}

		states := []string{"waiting", "running", "ready", "idle", "stopped"}
		// A crate with neither a pull request nor an issue has no number and sorts last.
		number := func(c crate) int {
			switch {
			case c.PullRequest != nil:
				return c.PullRequest.Number
			case c.Issue != nil:
				return c.Issue.Number
			}
			return math.MaxInt
		}
		var stations []string
		for _, station := range summary.Stations {
			name := station.Station
			stations = append(stations, name)
			count := len(station.Crates)
			if name == "build" {
				count = 0
				for _, c := range station.Crates {
					if c.State == "running" {
						count++
					}
				}
			}
			if station.Count != count {
				t.Errorf("%q: %s counts %d, want %d", narrowed, name, station.Count, count)
			}
			slices.SortFunc(want[name], func(a, b crate) int {
				return cmp.Or(
					cmp.Compare(slices.Index(states, a.State), slices.Index(states, b.State)),
					cmp.Compare(a.Repository, b.Repository),
					cmp.Compare(number(a), number(b)),
					cmp.Compare(a.ExecutionID, b.ExecutionID))
			})
			if len(station.Crates)+len(want[name]) > 0 && !reflect.DeepEqual(station.Crates, want[name]) {
				t.Errorf("%q: %s holds %s, want %s", narrowed, name, show(station.Crates), show(want[name]))
			}
		}
		if order := []string{"new_work", "detailing", "backlog", "build", "review", "merge"}; !slices.Equal(stations, order) {
			t.Errorf("%q: the stations are %v, want %v", narrowed, stations, order)
		}
	}
}

func TestAPlanMayNameTheWorkItPlansAgain(t *testing.T) {
	const plan = `"action":"plan","startId":"91c6f0d2-5e7a-4b38-8d14-c2a90b7e3f65",` +
		`"repository":"pedromvgomes/agentic-toolkit","request":"Report what the reviews cost"`
	const detail = `"action":"detail","issue":{"repository":"pedromvgomes/agentic-toolkit","number":358}`
	server := serve(t, Cases)
	for body, status := range map[string]int{
		`{` + plan + `}`: http.StatusCreated,
		`{` + plan + `,"workId":"work-review-cost"}`:                 http.StatusCreated,
		`{` + plan + `,"workId":"` + strings.Repeat("x", 201) + `"}`: http.StatusBadRequest,
		`{` + plan + `,"replaces":"exec-plan-review-cost-1"}`:        http.StatusBadRequest,
		`{` + detail + `,"workId":"work-review-cost"}`:               http.StatusBadRequest,
	} {
		if response, answer := call(t, server, http.MethodPost, "/api/v1/executions", body); response.StatusCode != status {
			t.Errorf("%s: %d %s, want %d", body, response.StatusCode, answer, status)
		}
	}
}

// The contract's examples and the mock's cases are two datasets. A start that names a piece of work
// is queued only while that work is stopped, so the example of one names stopped work in both.
func TestTheExampleThatPlansAgainNamesStoppedWork(t *testing.T) {
	type list struct {
		Executions []execution `json:"executions"`
	}
	type examples[T any] struct {
		Content map[string]struct {
			Examples map[string]struct {
				Value T `json:"value"`
			} `json:"examples"`
		} `json:"content"`
	}
	var document struct {
		Paths map[string]struct {
			Get struct {
				Responses map[string]json.RawMessage `json:"responses"`
			} `json:"get"`
			Post struct {
				RequestBody json.RawMessage `json:"requestBody"`
			} `json:"post"`
		} `json:"paths"`
	}
	decode := func(from []byte, into any) {
		t.Helper()
		if err := json.Unmarshal(from, into); err != nil {
			t.Fatal(err)
		}
	}
	decode(restapi.Document, &document)
	path := document.Paths["/api/v1/executions"]
	var starts examples[struct {
		Repository string `json:"repository"`
		WorkID     string `json:"workId"`
	}]
	var lists examples[list]
	decode(path.Post.RequestBody, &starts)
	decode(path.Get.Responses["200"], &lists)
	var cases list
	_, body := call(t, serve(t, Cases), http.MethodGet, "/api/v1/executions", "")
	decode([]byte(body), &cases)

	start := starts.Content["application/json"].Examples["plan_again"].Value
	for dataset, executions := range map[string][]execution{
		"contract": lists.Content["application/json"].Examples["all_repositories"].Value.Executions,
		"mock":     cases.Executions,
	} {
		placed := plannedWork(executions)[start.WorkID]
		if placed.State != "stopped" || placed.Repository != start.Repository {
			t.Errorf("%s: plan_again names %q in %s, whose crate is %s", dataset, start.WorkID, start.Repository, show(placed))
		}
	}
}

type queuedExecution struct {
	ID        string   `json:"id"`
	Status    string   `json:"status"`
	Harnesses []string `json:"harnesses"`
	Queue     *struct {
		Position int `json:"position"`
		HeldBy   *struct {
			Kind    string `json:"kind"`
			Harness string `json:"harness"`
		} `json:"heldBy"`
	} `json:"queue"`
}

// The schema does not tie queue to status, nor the harness of heldBy to its kind.
func TestCasesGiveAQueueToQueuedExecutionsAlone(t *testing.T) {
	server := serve(t, Cases)
	check := func(from string, executions ...queuedExecution) {
		t.Helper()
		for _, e := range executions {
			if (e.Queue != nil) != (e.Status == "queued") {
				t.Errorf("%s: %s is %s, with a queue: %t", from, e.ID, e.Status, e.Queue != nil)
				continue
			}
			if e.Queue == nil || e.Queue.HeldBy == nil {
				continue
			}
			held := e.Queue.HeldBy
			if named := held.Kind == "no_lease" || held.Kind == "harness_paused"; named != (held.Harness != "") {
				t.Errorf("%s: %s is held by %s with the harness %q", from, e.ID, held.Kind, held.Harness)
			}
		}
	}
	for _, query := range []string{
		"", "?status=running", "?status=queued", "?repository=pedromvgomes%2Fagentic-toolkit-factory",
	} {
		path := "/api/v1/executions" + query
		check(path, read[struct {
			Executions []queuedExecution `json:"executions"`
		}](t, server, path).Executions...)
	}
	check("getExecution", read[queuedExecution](t, server, "/api/v1/executions/exec-358"))
	response, body := call(t, server, http.MethodPost, "/api/v1/executions",
		`{"action":"detail","issue":{"repository":"pedromvgomes/agentic-toolkit","number":358}}`)
	var started queuedExecution
	if response.StatusCode != http.StatusCreated || json.Unmarshal([]byte(body), &started) != nil {
		t.Fatalf("startExecution: %d %s", response.StatusCode, body)
	}
	check("startExecution", started)
}

func TestCasesListTheRunningAndTheQueuedAsDispatchHasThem(t *testing.T) {
	server := serve(t, Cases)
	list := func(query string) []queuedExecution {
		t.Helper()
		return read[struct {
			Executions []queuedExecution `json:"executions"`
		}](t, server, "/api/v1/executions"+query).Executions
	}
	all := list("")
	for _, status := range []string{"running", "queued"} {
		var want []queuedExecution
		for _, e := range all {
			if e.Status == status {
				want = append(want, e)
			}
		}
		if got := list("?status=" + status); !reflect.DeepEqual(got, want) {
			t.Errorf("status=%s holds %s, want %s", status, show(got), show(want))
		}
	}

	dispatch := read[struct {
		Slots struct {
			Total int `json:"total"`
			Free  int `json:"free"`
		} `json:"slots"`
		Harnesses []struct {
			Harness string `json:"harness"`
			Leases  struct {
				Held  int `json:"held"`
				Total int `json:"total"`
			} `json:"leases"`
			Pause *struct{} `json:"pause"`
		} `json:"harnesses"`
	}](t, server, "/api/v1/dispatch")
	running := list("?status=running")
	if taken := dispatch.Slots.Total - dispatch.Slots.Free; len(running) != taken {
		t.Errorf("%d run, %d slots are taken", len(running), taken)
	}
	paused, free := map[string]bool{}, map[string]bool{}
	for _, harness := range dispatch.Harnesses {
		paused[harness.Harness] = harness.Pause != nil
		free[harness.Harness] = harness.Leases.Held < harness.Leases.Total
		held := 0
		for _, e := range running {
			if slices.Contains(e.Harnesses, harness.Harness) {
				held++
			}
		}
		if held != harness.Leases.Held {
			t.Errorf("%d run on %s, which has %d leases held", held, harness.Harness, harness.Leases.Held)
		}
	}

	var positions []int
	for _, e := range list("?status=queued") {
		if e.Queue == nil {
			t.Fatalf("%s has no queue", e.ID)
		}
		positions = append(positions, e.Queue.Position)
		if held := e.Queue.HeldBy; held == nil {
			if dispatch.Slots.Free == 0 || slices.ContainsFunc(e.Harnesses, func(h string) bool { return paused[h] || !free[h] }) {
				t.Errorf("%s is held by nothing, and dispatch holds it", e.ID)
			}
		} else if held.Kind != "harness_paused" || !paused[held.Harness] || !slices.Contains(e.Harnesses, held.Harness) {
			t.Errorf("%s is held by %s %s, which dispatch does not show", e.ID, held.Kind, held.Harness)
		}
	}
	slices.Sort(positions)
	if !slices.Equal(positions, []int{1, 2}) {
		t.Errorf("the positions are %v, want 1 and 2", positions)
	}
}

func show(value any) string {
	text, _ := json.Marshal(value)
	return string(text)
}

// repositories returns every value of a member named repository, at any depth.
func repositories(value any) []string {
	var found []string
	switch value := value.(type) {
	case map[string]any:
		for name, member := range value {
			if repository, ok := member.(string); ok && name == "repository" {
				found = append(found, repository)
			}
			found = append(found, repositories(member)...)
		}
	case []any:
		for _, member := range value {
			found = append(found, repositories(member)...)
		}
	}
	return found
}

// A repository is either covered or not, so the two lists share none, and some are not covered.
func TestCasesAgreeOnTheCoveredRepositories(t *testing.T) {
	server := serve(t, Cases)
	list := func(query string, covered bool) []string {
		t.Helper()
		response, body := call(t, server, http.MethodGet, "/api/v1/repositories"+query, "")
		var answer struct {
			Repositories []struct {
				Repository string `json:"repository"`
				Covered    *bool  `json:"covered"`
			} `json:"repositories"`
		}
		if response.StatusCode != http.StatusOK || json.Unmarshal([]byte(body), &answer) != nil {
			t.Fatalf("%q: %d %s", query, response.StatusCode, body)
		}
		var names []string
		for _, row := range answer.Repositories {
			if row.Covered == nil || *row.Covered != covered {
				t.Errorf("%q: %s does not say covered is %t", query, row.Repository, covered)
			}
			names = append(names, row.Repository)
		}
		return names
	}
	listed, uncovered := list("", true), list("?covered=false", false)
	if explicit := list("?covered=true", true); !slices.Equal(explicit, listed) {
		t.Errorf("covered=true lists %v, its absence %v", explicit, listed)
	}
	if len(listed) == 0 {
		t.Error("no repository is covered")
	}
	if len(uncovered) < 2 {
		t.Errorf("%d repositories are not covered, want at least 2", len(uncovered))
	}
	for _, repository := range uncovered {
		if slices.Contains(listed, repository) {
			t.Errorf("%s is both covered and not", repository)
		}
	}
	// UTF-8 compares byte by byte in code point order.
	if !slices.IsSortedFunc(uncovered, func(a, b string) int {
		return strings.Compare(strings.ToLower(a), strings.ToLower(b))
	}) {
		t.Errorf("not ordered by repository: %v", uncovered)
	}
}

func TestCasesAnswerAFeatureByItsNumber(t *testing.T) {
	response, body := call(t, serve(t, Cases), http.MethodGet,
		"/api/v1/backlog/pedromvgomes/agentic-toolkit/390", "")
	var answer struct {
		Kind  string `json:"kind"`
		Issue struct {
			Number int `json:"number"`
		} `json:"issue"`
	}
	if response.StatusCode != http.StatusOK || json.Unmarshal([]byte(body), &answer) != nil ||
		answer.Kind != "feature" || answer.Issue.Number != 390 {
		t.Errorf("%d %s", response.StatusCode, body)
	}
}
