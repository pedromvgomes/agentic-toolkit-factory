package mock

import (
	"encoding/json"
	"fmt"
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
		// The inbox has a case for each choice of repositories.
		if other, _ := get(path + "?" + several); path != "/api/v1/inbox" && other != general {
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
				json.Unmarshal([]byte(body), &problem) != nil || problem.Code != "invalid_request") {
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
