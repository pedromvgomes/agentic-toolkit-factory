package mock

import (
	"context"
	"encoding/json"
	"io"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"

	restapi "github.com/pedromvgomes/agentic-toolkit-factory/contracts/rest-api"
	"go.vipengele.org/commons/logging"
)

const (
	page = "http://localhost:5173"
	kind = "/api/v1/notifications/kinds/ready_to_merge"
)

var testCases = fstest.MapFS{"cases.yaml": {Data: []byte(`
- operation: getVersion
  response:
    body: {version: dev, commit: dev}
- operation: setNotificationKind
  response:
    body: {kinds: []}
`)}}

// newServer returns the server of the mock of cases.
func newServer(
	ctx context.Context, cases fs.FS, addr string, origins []string, credential func() string, logger *logging.Logger,
) (*http.Server, error) {
	m, err := Load(ctx, cases)
	if err != nil {
		return nil, err
	}
	return m.Server(ctx, addr, origins, credential, logger)
}

func serve(t *testing.T, cases fs.FS, origins ...string) *httptest.Server {
	t.Helper()
	built, err := newServer(t.Context(), cases, "127.0.0.1:0", origins, nil, logging.Discard())
	if err != nil {
		t.Fatal(err)
	}
	server := httptest.NewServer(built.Handler)
	t.Cleanup(server.Close)
	return server
}

// call sends a request whose headers are the name and value pairs, and returns the response and
// its body.
func call(t *testing.T, server *httptest.Server, method, path, body string, headers ...string) (*http.Response, string) {
	t.Helper()
	request, err := http.NewRequestWithContext(t.Context(), method, server.URL+path, strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	if body != "" {
		request.Header.Set("Content-Type", "application/json")
	}
	for i := 0; i < len(headers); i += 2 {
		request.Header.Set(headers[i], headers[i+1])
	}
	response, err := server.Client().Do(request)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = response.Body.Close() }()
	data, err := io.ReadAll(response.Body)
	if err != nil {
		t.Fatal(err)
	}
	return response, string(data)
}

func TestARouteAnswersWithoutCredentialsAndWithAny(t *testing.T) {
	server := serve(t, testCases)
	for _, authorization := range []string{"", "Bearer not-a-token", "Basic dXNlcjpwYXNz", "nonsense"} {
		var headers []string
		if authorization != "" {
			headers = []string{"Authorization", authorization}
		}
		response, body := call(t, server, http.MethodGet, "/api/v1/version", "", headers...)
		if response.StatusCode != http.StatusOK || !strings.Contains(body, `"dev"`) {
			t.Errorf("Authorization %q: %d %s", authorization, response.StatusCode, body)
		}
	}
}

func TestAnEmptyCredentialAdmitsNobody(t *testing.T) {
	built, err := newServer(t.Context(), testCases, "127.0.0.1:0", nil, func() string { return "" }, logging.Discard())
	if err != nil {
		t.Fatal(err)
	}
	server := httptest.NewServer(built.Handler)
	defer server.Close()
	for _, authorization := range []string{"", "Bearer", "Bearer ", "Bearer x"} {
		response, body := call(t, server, http.MethodGet, "/api/v1/version", "", "Authorization", authorization)
		if response.StatusCode != http.StatusUnauthorized {
			t.Errorf("Authorization %q: %d %s, want 401", authorization, response.StatusCode, body)
		}
	}
}

func TestARequestForTheTagItHoldsIsNotModified(t *testing.T) {
	server := serve(t, testCases)
	first, _ := call(t, server, http.MethodGet, "/api/v1/version", "")
	response, _ := call(t, server, http.MethodGet, "/api/v1/version", "", "If-None-Match", first.Header.Get("ETag"))
	if response.StatusCode != http.StatusNotModified {
		t.Errorf("status = %d, want 304", response.StatusCode)
	}
}

func TestWhatTheContractDoesNotDefineIsRefused(t *testing.T) {
	server := serve(t, testCases)
	for _, tc := range []struct {
		name, method, path, body string
		status                   int
	}{
		{"path", http.MethodGet, "/api/v1/nothing", "", http.StatusNotFound},
		{"method", http.MethodPost, "/api/v1/version", "", http.StatusMethodNotAllowed},
		{"query parameter", http.MethodGet, "/api/v1/version?extra=1", "", http.StatusBadRequest},
		{"body field", http.MethodPut, kind, `{"enabled":true,"extra":1}`, http.StatusBadRequest},
	} {
		response, body := call(t, server, tc.method, tc.path, tc.body)
		if response.StatusCode != tc.status {
			t.Errorf("undefined %s: %d %s, want %d", tc.name, response.StatusCode, body, tc.status)
		}
	}
}

func TestAValidRequestWithoutACaseNamesItsOperation(t *testing.T) {
	server := serve(t, testCases)
	response, body := call(t, server, http.MethodGet, "/api/v1/dispatch", "")
	if response.StatusCode != http.StatusNotImplemented ||
		response.Header.Get("Content-Type") != "application/problem+json" || !strings.Contains(body, "getDispatch") {
		t.Errorf("%d %q %s", response.StatusCode, response.Header.Get("Content-Type"), body)
	}
}

func TestAPageAtAGivenOriginMayCall(t *testing.T) {
	server := serve(t, testCases, page)

	preflight, _ := call(t, server, http.MethodOptions, kind, "", "Origin", page,
		"Access-Control-Request-Method", http.MethodPut,
		"Access-Control-Request-Headers", "authorization, content-type, if-none-match")
	if preflight.StatusCode != http.StatusNoContent ||
		preflight.Header.Get("Access-Control-Allow-Origin") != page ||
		preflight.Header.Get("Access-Control-Allow-Methods") != http.MethodPut ||
		preflight.Header.Get("Access-Control-Allow-Headers") != "Authorization, Content-Type, If-None-Match" {
		t.Errorf("preflight: %d %v", preflight.StatusCode, preflight.Header)
	}

	response, body := call(t, server, http.MethodPut, kind, `{"enabled":true}`, "Origin", page)
	if response.StatusCode != http.StatusOK || response.Header.Get("Access-Control-Allow-Origin") != page {
		t.Errorf("PUT: %d %s %v", response.StatusCode, body, response.Header)
	}

	get, _ := call(t, server, http.MethodGet, "/api/v1/version", "", "Origin", page)
	if get.Header.Get("Access-Control-Expose-Headers") != "ETag" || get.Header.Get("ETag") == "" {
		t.Errorf("GET: %v", get.Header)
	}
}

func TestAPageMayUseEveryMethodOfTheContract(t *testing.T) {
	var document struct {
		Paths map[string]map[string]json.RawMessage `json:"paths"`
	}
	if err := json.Unmarshal(restapi.Document, &document); err != nil {
		t.Fatal(err)
	}
	server := serve(t, testCases, page)
	for path, item := range document.Paths {
		for key, value := range item {
			var operation struct {
				OperationID string `json:"operationId"`
			}
			if key == "parameters" || json.Unmarshal(value, &operation) != nil || operation.OperationID == "" {
				continue
			}
			method := strings.ToUpper(key)
			response, _ := call(t, server, http.MethodOptions, path, "", "Origin", page,
				"Access-Control-Request-Method", method)
			if got := response.Header.Get("Access-Control-Allow-Methods"); got != method {
				t.Errorf("%s %s: allowed methods = %q", method, path, got)
			}
		}
	}
}

func TestAPageAtAnyOtherOriginIsRefused(t *testing.T) {
	for name, origins := range map[string][]string{"another given": {page}, "none given": nil} {
		t.Run(name, func(t *testing.T) {
			server := serve(t, testCases, origins...)
			for _, origin := range []string{"http://localhost:8080", "https://evil.example", "null"} {
				for _, method := range []string{http.MethodGet, http.MethodOptions} {
					response, body := call(t, server, method, "/api/v1/version", "", "Origin", origin,
						"Access-Control-Request-Method", http.MethodGet)
					if response.StatusCode != http.StatusForbidden ||
						response.Header.Get("Access-Control-Allow-Origin") != "" {
						t.Errorf("%s from %s: %d %s", method, origin, response.StatusCode, body)
					}
				}
			}
		})
	}
}

func TestTheBuiltInCasesFitTheContract(t *testing.T) {
	serve(t, Cases)
}

func TestACaseThatDoesNotFitTheContractIsNamed(t *testing.T) {
	cases := fstest.MapFS{"wrong.yaml": {Data: []byte("- operation: noSuchOperation\n  response: {}\n")}}
	_, err := newServer(t.Context(), cases, "127.0.0.1:0", nil, nil, logging.Discard())
	if err == nil || !strings.Contains(err.Error(), "wrong.yaml") || !strings.Contains(err.Error(), "noSuchOperation") {
		t.Errorf("err = %v", err)
	}
}
