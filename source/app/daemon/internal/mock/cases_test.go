package mock

import (
	"encoding/json"
	"net/http"
	"slices"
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

func TestCasesAnswerAMergedQueryWithMergedRows(t *testing.T) {
	const factory = "pedromvgomes/agentic-toolkit-factory"
	const merged = "/api/v1/pull-requests?state=merged&since=2001-02-03T04%3A05%3A06Z"
	server := serve(t, Cases)
	for _, path := range []string{merged, merged + "&repository=pedromvgomes%2Fagentic-toolkit-factory"} {
		response, body := call(t, server, http.MethodGet, path, "")
		var answer struct {
			Total        *int `json:"total"`
			PullRequests []struct {
				State       string `json:"state"`
				PullRequest struct {
					Repository string `json:"repository"`
				} `json:"pullRequest"`
			} `json:"pullRequests"`
		}
		if response.StatusCode != http.StatusOK || json.Unmarshal([]byte(body), &answer) != nil {
			t.Fatalf("%s: %d %s", path, response.StatusCode, body)
		}
		if answer.Total == nil || *answer.Total != len(answer.PullRequests) {
			t.Errorf("%s: total is not the number of rows: %s", path, body)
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
			t.Errorf("%s: total is not 0: %s", path, body)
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
