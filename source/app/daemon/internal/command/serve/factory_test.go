package serve

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	cli "go.vipengele.org/cli/core"
	"go.vipengele.org/cli/spec"
	"go.vipengele.org/commons/logging"
	"go.vipengele.org/httpclient"

	"github.com/pedromvgomes/agentic-toolkit-factory/source/app/daemon/internal/factory"
)

const version = "/api/v1/version"

// source hands out its tokens one at a time, and the last one from then on, or fails with err.
type source struct {
	mu     sync.Mutex
	tokens []string
	err    error
}

func (s *source) Token(context.Context) (httpclient.Token, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.err != nil {
		return httpclient.Token{}, s.err
	}
	token := s.tokens[0]
	if len(s.tokens) > 1 {
		s.tokens = s.tokens[1:]
	}
	return httpclient.Token{AccessToken: token}, nil
}

// signIn is a sign-in that a test starts and that Forget ends.
type signIn struct {
	factory.SignedOut
	mu      sync.Mutex
	source  httpclient.TokenSource
	changed chan struct{} // made when first asked for
}

func (s *signIn) Changed() <-chan struct{} {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.changed == nil {
		s.changed = make(chan struct{})
	}
	return s.changed
}

// set makes source the one signed in. The caller holds mu.
func (s *signIn) set(source httpclient.TokenSource) {
	s.source = source
	if s.changed != nil {
		close(s.changed)
		s.changed = nil
	}
}

func (s *signIn) Source() httpclient.TokenSource {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.source
}

func (s *signIn) Forget(_ context.Context, source httpclient.TokenSource) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.source == source {
		s.set(nil)
	}
}

func (s *signIn) start(source httpclient.TokenSource) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.set(source)
}

func signedInWith(tokens ...string) *signIn { return &signIn{source: &source{tokens: tokens}} }

// received is a request a server got.
type received struct {
	method, uri, body string
	header            http.Header
}

// backend is a server that records every request and answers it with answer. What the daemon asks by itself,
// for the notifications, gets a 404 and is not recorded.
type backend struct {
	*httptest.Server
	mu       sync.Mutex
	requests []received
}

func newBackend(t *testing.T, answer http.HandlerFunc) *backend {
	t.Helper()
	b := &backend{}
	b.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v1/inbox", "/api/v1/inbox/signals", "/api/v1/notifications/settings":
			http.NotFound(w, r)
			return
		}
		body, _ := io.ReadAll(r.Body)
		b.mu.Lock()
		b.requests = append(b.requests, received{r.Method, r.RequestURI, string(body), r.Header.Clone()})
		b.mu.Unlock()
		answer(w, r)
	}))
	t.Cleanup(b.Close)
	return b
}

func (b *backend) received() []received {
	b.mu.Lock()
	defer b.mu.Unlock()
	return slices.Clone(b.requests)
}

// authorizations returns the Authorization of each request b got.
func (b *backend) authorizations() []string {
	var all []string
	for _, r := range b.received() {
		all = append(all, r.header.Get("Authorization"))
	}
	return all
}

func command(server string, who factory.SignIn) *spec.Command {
	return commandKeeping(server, who, "")
}

// commandKeeping is command with handled as the file of what became of each notification.
func commandKeeping(server string, who factory.SignIn, handled string) *spec.Command {
	return newCommand(testCases, func(*logging.Logger) (factory.Settings, error) {
		return factory.Settings{Server: server, SignIn: who, Handled: handled}, nil
	})
}

// startFactory starts a daemon that forwards to server as who, and checks at the end of the test that
// it wrote none of its credential, tokens, which all hold "token", or the email in an answer.
func startFactory(t *testing.T, server string, who factory.SignIn) *daemon {
	t.Helper()
	stdin, input := io.Pipe()
	go func() { _, _ = io.WriteString(input, credential+"\n") }()
	d := startCommand(t, command(server, who), stdin, "--credential-stdin", "--allow-origin", page)
	t.Cleanup(func() {
		_ = input.Close()
		output := d.wait(t)
		for _, secret := range []string{credential, "token-", "@example.com"} {
			if strings.Contains(output, secret) {
				t.Errorf("the output holds %q: %s", secret, output)
			}
		}
	})
	return d
}

// send sends a request with the credential and the header, and returns the answer and its body.
func (d *daemon) send(t *testing.T, method, uri, body string, header http.Header) (*http.Response, string) {
	t.Helper()
	request, err := http.NewRequestWithContext(t.Context(), method, d.address+uri, strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	if header != nil {
		request.Header = header.Clone()
	}
	request.Header.Set("Authorization", "Bearer "+credential)
	client := &http.Client{Transport: &http.Transport{DisableKeepAlives: true}, Timeout: 10 * time.Second}
	response, err := client.Do(request)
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

// refused sends a request that must be answered with a problem of status and code, and returns the
// problem's detail.
func (d *daemon) refused(t *testing.T, method string, status int, code string) string {
	t.Helper()
	response, body := d.send(t, method, version, "", nil)
	var problem struct{ Code, Detail string }
	if err := json.Unmarshal([]byte(body), &problem); err != nil {
		t.Fatalf("%d %s: %v", response.StatusCode, body, err)
	}
	if response.StatusCode != status || problem.Code != code ||
		response.Header.Get("Content-Type") != "application/problem+json" {
		t.Errorf("%s: %d %s, want the problem %d %s", method, response.StatusCode, body, status, code)
	}
	return problem.Detail
}

func problem(status int, code string) http.HandlerFunc {
	return func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/problem+json")
		w.WriteHeader(status)
		_, _ = io.WriteString(w, `{"code":"`+code+`","detail":"me@example.com"}`)
	}
}

func ok(w http.ResponseWriter, _ *http.Request) { _, _ = io.WriteString(w, "{}") }

func TestTheFactoryIsReachedOnlyWithTheCredentialFromTheApp(t *testing.T) {
	server := newBackend(t, ok)
	d := startFactory(t, server.URL, signedInWith("token-1"))
	right := []string{"Authorization", "Bearer " + credential}
	for _, tc := range []struct {
		name, method, path string
		headers            []string
		status             int
	}{
		{"no credential", http.MethodGet, version, nil, http.StatusUnauthorized},
		{"a wrong one", http.MethodGet, version, []string{"Authorization", "Bearer token-1"}, http.StatusUnauthorized},
		{"no credential for the return from GitHub", http.MethodGet, "/api/v1/github/callback", nil, http.StatusUnauthorized},
		{"a foreign origin", http.MethodGet, version, append([]string{"Origin", "https://evil.example"}, right...),
			http.StatusForbidden},
		{"a foreign host", http.MethodGet, version, append([]string{"Host", "evil.example"}, right...),
			http.StatusMisdirectedRequest},
		{"a path outside the API", http.MethodGet, "/other", right, http.StatusNotFound},
		{"a preflight from the page", http.MethodOptions, version,
			[]string{"Origin", page, "Access-Control-Request-Method", http.MethodGet}, http.StatusNoContent},
	} {
		if response, _ := d.request(t, tc.method, tc.path, tc.headers...); response.StatusCode != tc.status {
			t.Errorf("%s: status = %d, want %d", tc.name, response.StatusCode, tc.status)
		}
	}
	if got := server.received(); len(got) != 0 {
		t.Errorf("the server got %v, want nothing", got)
	}
	if response, _ := d.request(t, http.MethodGet, version, append([]string{"Origin", page}, right...)...); response.StatusCode != http.StatusOK {
		t.Errorf("the page: status = %d, want 200", response.StatusCode)
	}
}

func TestARequestIsForwardedWithOnlyTheListedHeaders(t *testing.T) {
	server := newBackend(t, ok)
	d := startFactory(t, server.URL, signedInWith("token-1"))
	const uri = "/api/v1/a%2Fb/c%20d?x=1&x=%2F&y"
	d.send(t, http.MethodPut, uri, `{"not": "in the contract"}`, http.Header{
		"Content-Type": {"application/json"}, "Accept": {"application/json", "text/plain"}, "If-None-Match": {`"tag"`},
		"Origin": {page}, "Cookie": {"a=b"}, "User-Agent": {"page"}, "X-Forwarded-For": {"192.0.2.1"},
		"X-Correlation-Id": {"0123456789abcdef0123456789abcdef"}, "X-Request-Id": {"id"},
	})
	got := server.received()
	if len(got) != 1 {
		t.Fatalf("the server got %d requests, want 1", len(got))
	}
	if got[0].method != http.MethodPut || got[0].uri != uri || got[0].body != `{"not": "in the contract"}` {
		t.Errorf("the server got %s %s %s", got[0].method, got[0].uri, got[0].body)
	}
	want := map[string][]string{
		"Content-Type": {"application/json"}, "Accept": {"application/json", "text/plain"}, "If-None-Match": {`"tag"`},
		"Authorization": {"Bearer token-1"},
		// net/http's own.
		"Accept-Encoding": {"gzip"}, "Content-Length": {"26"}, "User-Agent": {"Go-http-client/1.1"},
	}
	for name, values := range got[0].header {
		if !slices.Equal(values, want[name]) {
			t.Errorf("%s = %q, want %q", name, values, want[name])
		}
		delete(want, name)
	}
	if len(want) != 0 {
		t.Errorf("the server did not get %v", want)
	}
}

func TestAnAnswerIsPassedOnWithItsStatusTypeTagAndBody(t *testing.T) {
	server := newBackend(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("ETag", `"tag"`)
		w.Header().Set("Set-Cookie", "a=b")
		w.Header().Set("X-Other", "x")
		if r.Header.Get("If-None-Match") != "" {
			w.WriteHeader(http.StatusNotModified)
			return
		}
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.WriteHeader(http.StatusAccepted)
		_, _ = io.WriteString(w, `{"a":1}`)
	})
	d := startFactory(t, server.URL, signedInWith("token-1"))

	response, body := d.send(t, http.MethodPost, version, "", nil)
	if response.StatusCode != http.StatusAccepted || body != `{"a":1}` ||
		response.Header.Get("Content-Type") != "application/json; charset=utf-8" || response.Header.Get("ETag") != `"tag"` {
		t.Errorf("%d %v %s", response.StatusCode, response.Header, body)
	}
	if response.Header.Get("Set-Cookie") != "" || response.Header.Get("X-Other") != "" {
		t.Errorf("header = %v, want no other header of the server", response.Header)
	}
	response, _ = d.send(t, http.MethodGet, version, "", http.Header{"If-None-Match": {`"tag"`}})
	if response.StatusCode != http.StatusNotModified || response.Header.Get("ETag") != `"tag"` {
		t.Errorf("%d %v, want 304 and the tag", response.StatusCode, response.Header)
	}
}

func TestARedirectToAnotherOriginGetsNoToken(t *testing.T) {
	other := newBackend(t, ok)
	for name, tc := range map[string]struct {
		location string
		status   int
		reached  int
	}{
		"another port": {other.URL, http.StatusOK, 1},
		"another host": {strings.Replace(other.URL, "127.0.0.1", "localhost", 1), http.StatusBadGateway, 0},
	} {
		t.Run(name, func(t *testing.T) {
			before := len(other.received())
			server := newBackend(t, func(w http.ResponseWriter, r *http.Request) {
				http.Redirect(w, r, tc.location+"/elsewhere", http.StatusFound)
			})
			d := startFactory(t, server.URL, signedInWith("token-1"))
			if response, body := d.send(t, http.MethodGet, version, "", nil); response.StatusCode != tc.status {
				t.Errorf("%d %s, want %d", response.StatusCode, body, tc.status)
			}
			if got := server.authorizations(); !slices.Equal(got, []string{"Bearer token-1"}) {
				t.Errorf("the server got %q", got)
			}
			got := other.authorizations()[before:]
			if len(got) != tc.reached || slices.ContainsFunc(got, func(a string) bool { return a != "" }) {
				t.Errorf("the other origin got %q, want %d requests without a token", got, tc.reached)
			}
		})
	}
}

func TestOnlyAServerThatATokenMayGoToIsAccepted(t *testing.T) {
	for _, server := range []string{
		"http://factory.example", "http://192.0.2.1:8080", "http://localhost.example", "ftp://localhost",
		"", "factory.example", "https://", "https://factory.example/path", "https://me@factory.example",
	} {
		var stdout, stderr bytes.Buffer
		env := &spec.Env{Stdin: strings.NewReader(credential + "\n"), Stdout: &stdout, Stderr: &stderr}
		code := executeCommand(command(server, signedInWith("token-1")), env, "--port", "0", "--credential-stdin")
		if code == cli.ExitOK || stdout.Len() != 0 || !strings.Contains(stderr.String(), "the server") {
			t.Errorf("%q: exit code = %d, stdout = %q, stderr = %q, want it refused", server, code, stdout.String(), stderr.String())
		}
	}
	for _, server := range []string{"https://factory.example", "http://localhost:8787", "http://[::1]:8787"} {
		startFactory(t, server, factory.SignedOut{})
	}
}

func TestNobodySignedInIsAnsweredByTheDaemon(t *testing.T) {
	server := newBackend(t, ok)
	d := startFactory(t, server.URL, factory.SignedOut{})
	d.refused(t, http.MethodGet, http.StatusUnauthorized, "unauthorized")

	// Google has ended the sign-in.
	ended := &source{err: &httpclient.TokenRefusedError{StatusCode: 400, Code: "invalid_grant"}}
	d = startFactory(t, server.URL, &signIn{source: ended})
	d.refused(t, http.MethodGet, http.StatusUnauthorized, "unauthorized")

	if got := server.received(); len(got) != 0 {
		t.Errorf("the server got %v, want nothing", got)
	}
}

func TestAServerThatDoesNotAnswerIsSaidToBeUnreachable(t *testing.T) {
	gone := newBackend(t, ok)
	gone.Close()
	cut := newBackend(t, func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Length", "100")
		_, _ = io.WriteString(w, "{")
	})
	for name, server := range map[string]string{"gone": gone.URL, "an answer cut short": cut.URL} {
		t.Run(name, func(t *testing.T) {
			d := startFactory(t, server, signedInWith("token-1"))
			if got := d.refused(t, http.MethodGet, http.StatusBadGateway, "factory_unreachable"); got != "The Factory cannot be reached." {
				t.Errorf("detail = %q", got)
			}
			if got := d.refused(t, http.MethodPost, http.StatusBadGateway, "factory_unreachable"); !strings.Contains(got, "not known whether this was done") {
				t.Errorf("detail of an action = %q", got)
			}
		})
	}
}

func TestARefusedTokenIsRenewedOnceAndTheSignInKept(t *testing.T) {
	server := newBackend(t, func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") == "Bearer token-3" {
			ok(w, r)
			return
		}
		problem(http.StatusUnauthorized, "unauthorized")(w, r)
	})
	d := startFactory(t, server.URL, signedInWith("token-1", "token-2", "token-3"))

	response, _ := d.send(t, http.MethodPost, version, "body", nil)
	if response.StatusCode != http.StatusUnauthorized {
		t.Errorf("status = %d, want 401", response.StatusCode)
	}
	if response, _ = d.send(t, http.MethodPost, version, "body", nil); response.StatusCode != http.StatusOK {
		t.Errorf("status = %d, want 200: the sign-in is kept", response.StatusCode)
	}
	want := []string{"Bearer token-1", "Bearer token-2", "Bearer token-2", "Bearer token-3"}
	if got := server.authorizations(); !slices.Equal(got, want) {
		t.Errorf("the server got %q, want %q", got, want)
	}
	for _, r := range server.received() {
		if r.body != "body" {
			t.Errorf("body = %q, want it sent each time", r.body)
		}
	}
}

func TestAnAccountThatIsNotAllowedIsSignedOut(t *testing.T) {
	server := newBackend(t, func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") == "Bearer token-1" {
			problem(http.StatusForbidden, "forbidden")(w, r)
			return
		}
		ok(w, r)
	})
	who := signedInWith("token-1")
	d := startFactory(t, server.URL, who)
	d.refused(t, http.MethodGet, http.StatusForbidden, "account_not_allowed")
	d.refused(t, http.MethodGet, http.StatusUnauthorized, "unauthorized")

	// The token of the account before is not used for the next one.
	who.start(&source{tokens: []string{"token-2"}})
	if response, body := d.send(t, http.MethodGet, version, "", nil); response.StatusCode != http.StatusOK {
		t.Errorf("another account: %d %s, want 200", response.StatusCode, body)
	}
}

func TestAnyOther403IsPassedOnAndTheSignInKept(t *testing.T) {
	server := newBackend(t, problem(http.StatusForbidden, "forbidden_origin"))
	d := startFactory(t, server.URL, signedInWith("token-1"))
	d.refused(t, http.MethodGet, http.StatusForbidden, "forbidden_origin")
	d.refused(t, http.MethodGet, http.StatusForbidden, "forbidden_origin")
}
