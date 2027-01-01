package api

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"go.vipengele.org/commons/logging"
	"go.vipengele.org/commons/securityctx"
	"go.vipengele.org/httpserver/openapi"

	"github.com/pedromvgomes/agentic-toolkit-factory/source/server/internal/api/version/controller"
)

const version = "/api/v1/version"

var dev = controller.Version{Version: "dev", Commit: "dev"}

type admitAll struct{}

func (admitAll) Authenticate(*http.Request) (securityctx.Principal, error) {
	return securityctx.User("maintainer"), nil
}

func (admitAll) Challenge() string { return "Bearer" }

func (admitAll) Authorize(context.Context, securityctx.Principal, *openapi.Declaration) (bool, error) {
	return true, nil
}

func admitting(t *testing.T, release controller.Version) http.Handler {
	t.Helper()
	server, err := newServer(t.Context(), "127.0.0.1:0", logging.Discard(), release, "api.example.com", admitAll{}, admitAll{})
	if err != nil {
		t.Fatal(err)
	}
	return server.Handler
}

func answer(handler http.Handler, method, target string, header ...string) *httptest.ResponseRecorder {
	request := httptest.NewRequest(method, "http://localhost"+target, nil)
	request.Header.Set("Authorization", "Bearer token")
	for i := 0; i+1 < len(header); i += 2 {
		request.Header.Set(header[i], header[i+1])
	}
	recorder := httptest.NewRecorder()
	handler.ServeHTTP(recorder, request)
	return recorder
}

func assertRefused(t *testing.T, handler http.Handler, method, target string, status int, code string, header ...string) {
	t.Helper()
	got := answer(handler, method, target, header...)
	var problem struct{ Code string }
	if err := json.Unmarshal(got.Body.Bytes(), &problem); err != nil {
		t.Errorf("%s %s: body %q: %v", method, target, got.Body, err)
	}
	if got.Code != status || problem.Code != code {
		t.Errorf("%s %s = %d %q, want %d %q", method, target, got.Code, problem.Code, status, code)
	}
}

var (
	undeclared = version + "?undeclared=1"
	overLong   = "/api/v1/executions?issue=" + strings.Repeat("a", 201)
)

func TestServerAdmitsNobodyWithoutSettings(t *testing.T) {
	t.Setenv("APP_GOOGLE_CLIENT_IDS", "")
	t.Setenv("APP_ALLOWED_EMAIL", "")
	server, err := Server(t.Context(), "127.0.0.1:0", logging.Discard())
	if err != nil {
		t.Fatal(err)
	}
	for _, request := range [][2]string{
		{"GET", version},
		{"GET", "/api/v1/nothing"},
		{"POST", version},
		{"GET", undeclared},
		{"GET", overLong},
	} {
		assertRefused(t, server.Handler, request[0], request[1], 401, "unauthorized")
	}
	// The GitHub callback is the one open operation.
	assertRefused(t, server.Handler, "GET", "/api/v1/github/callback?state=s", 501, "not_implemented")
	for _, probe := range []string{"/livez", "/readyz"} {
		if got := answer(server.Handler, "GET", probe); got.Code != 200 || got.Body.String() != "ok\n" {
			t.Errorf("GET %s = %d %q", probe, got.Code, got.Body)
		}
	}
}

func TestServerRefusesWhatTheContractDoesNotServe(t *testing.T) {
	handler := admitting(t, dev)
	assertRefused(t, handler, "GET", "/api/v1/nothing", 404, "not_found")
	assertRefused(t, handler, "POST", version, 405, "method_not_allowed")
	assertRefused(t, handler, "GET", undeclared, 400, "bad_request")
	assertRefused(t, handler, "GET", overLong, 400, "bad_request")
	assertRefused(t, handler, "GET", "/api/v1/inbox", 501, "not_implemented")
	assertRefused(t, handler, "GET", version, 403, "forbidden_origin", "Origin", "http://localhost")
}

func TestServerServesTheAllowedHostAndNoOtherName(t *testing.T) {
	handler := admitting(t, dev)
	for host, want := range map[string]int{
		"api.example.com": 200, "localhost:8787": 200, "127.0.0.1:8787": 200, "[::1]:8787": 200, "other.example.com": 421,
	} {
		request := httptest.NewRequest("GET", "https://"+host+version, nil)
		request.Header.Set("Authorization", "Bearer token")
		recorder := httptest.NewRecorder()
		handler.ServeHTTP(recorder, request)
		if recorder.Code != want {
			t.Errorf("Host %s = %d, want %d", host, recorder.Code, want)
		}
	}
}

func TestVersionIsServedUnderAnETagOfBothValues(t *testing.T) {
	etagOf := func(release controller.Version) string {
		return answer(admitting(t, release), "GET", version).Header().Get("ETag")
	}
	release := controller.Version{Version: "0.1.0", Commit: "e9077b3"}
	got := answer(admitting(t, release), "GET", version)
	if want := `{"version":"0.1.0","commit":"e9077b3"}`; got.Code != 200 || got.Body.String() != want {
		t.Errorf("GET = %d %q, want 200 %q", got.Code, got.Body, want)
	}
	etag := got.Header().Get("ETag")
	if len(etag) < 3 || strings.Trim(etag, `"`) != etag[1:len(etag)-1] {
		t.Errorf("ETag = %q, want a quoted tag", etag)
	}
	if etagOf(release) != etag {
		t.Error("one release has two tags")
	}
	for _, other := range []controller.Version{{Version: "0.1.1", Commit: "e9077b3"}, {Version: "0.1.0", Commit: "f000000"}} {
		if etagOf(other) == etag {
			t.Errorf("%v shares the tag %q", other, etag)
		}
		if got := answer(admitting(t, other), "GET", version, "If-None-Match", etag); got.Code != 200 {
			t.Errorf("If-None-Match of another release = %d, want 200", got.Code)
		}
	}
}

func TestVersionIsNotSentAgain(t *testing.T) {
	handler := admitting(t, dev)
	etag := answer(handler, "GET", version).Header().Get("ETag")
	for _, ifNoneMatch := range []string{etag, "W/" + etag, `"other", ` + etag, "*"} {
		got := answer(handler, "GET", version, "If-None-Match", ifNoneMatch)
		if got.Code != 304 || got.Body.Len() != 0 || got.Header().Get("ETag") != etag {
			t.Errorf("If-None-Match %q = %d %q, ETag %q", ifNoneMatch, got.Code, got.Body, got.Header().Get("ETag"))
		}
	}
}
