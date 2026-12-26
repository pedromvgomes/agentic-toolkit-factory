package mock

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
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
		if other, _ := get(path + "?" + several); other != general {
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
