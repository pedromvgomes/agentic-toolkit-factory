package closed

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"go.vipengele.org/commons/logging"
)

func TestServerAnswersOnlyItsProbes(t *testing.T) {
	server, err := Server(t.Context(), "127.0.0.1:0", logging.Discard())
	if err != nil {
		t.Fatal(err)
	}
	for _, test := range []struct {
		method, path, origin string
		status               int
		body                 string
	}{
		{method: "GET", path: "/livez", status: 200, body: "ok\n"},
		{method: "GET", path: "/readyz", status: 200, body: "ok\n"},
		{method: "GET", path: "/status", status: 404, body: `"code":"not_found"`},
		{method: "GET", path: "/", status: 404, body: `"code":"not_found"`},
		{method: "POST", path: "/api/v1/version", status: 404, body: `"code":"not_found"`},
		{method: "GET", path: "/livez", origin: "http://localhost", status: 403, body: `"code":"forbidden_origin"`},
	} {
		request := httptest.NewRequest(test.method, "http://localhost"+test.path, nil)
		if test.origin != "" {
			request.Header.Set("Origin", test.origin)
		}
		answer := httptest.NewRecorder()
		server.Handler.ServeHTTP(answer, request)
		if answer.Code != test.status || !strings.Contains(answer.Body.String(), test.body) {
			t.Errorf("%s %s = %d %q, want %d %q", test.method, test.path, answer.Code, answer.Body, test.status, test.body)
		}
		if test.status == http.StatusNotFound && answer.Header().Get("Content-Type") != "application/problem+json" {
			t.Errorf("%s %s Content-Type = %q", test.method, test.path, answer.Header().Get("Content-Type"))
		}
	}
}
