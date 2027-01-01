package mock

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
	restapi "github.com/pedromvgomes/agentic-toolkit-factory/contracts/rest-api"
	"go.vipengele.org/commons/logging"
	"go.vipengele.org/httpserver/openapi"
)

const (
	arrival    = "/daemon/v1/mock/arrival"
	settlement = "/daemon/v1/mock/settlement"
	clearance  = "/daemon/v1/mock/clearance"
	outage     = "/daemon/v1/mock/outage"
	recovery   = "/daemon/v1/mock/recovery"
	reset      = "/daemon/v1/mock/reset"
	signals    = "/api/v1/inbox/signals"
	settings   = "/api/v1/notifications/settings"
	quietHours = "/api/v1/notifications/quiet-hours"
	driver     = "pedromvgomes/agentic-driver"
)

// start serves a mock of the built-in cases, and returns both.
func start(t *testing.T, credential func() string, origins ...string) (*Mock, *httptest.Server) {
	t.Helper()
	m, err := Load(t.Context(), Cases)
	if err != nil {
		t.Fatal(err)
	}
	return m, serveMock(t, m, credential, func(*http.Server) {}, origins...)
}

// serveMock serves m on a server configure changes before it starts.
func serveMock(
	t *testing.T, m *Mock, credential func() string, configure func(*http.Server), origins ...string,
) *httptest.Server {
	t.Helper()
	built, err := m.Server(t.Context(), "127.0.0.1:0", origins, credential, logging.Discard())
	if err != nil {
		t.Fatal(err)
	}
	configure(built)
	server := httptest.NewUnstartedServer(nil)
	server.Config = built
	server.Start()
	t.Cleanup(server.Close)
	return server
}

// read decodes the answer of GET on path, which must be a 200.
func read[T any](t *testing.T, server *httptest.Server, path string) T {
	t.Helper()
	response, body := call(t, server, http.MethodGet, path, "")
	var answer T
	if response.StatusCode != http.StatusOK || json.Unmarshal([]byte(body), &answer) != nil {
		t.Fatalf("%s: %d %s", path, response.StatusCode, body)
	}
	return answer
}

// change posts to one of the mock's own routes.
func change(t *testing.T, server *httptest.Server, path string) {
	t.Helper()
	if response, body := call(t, server, http.MethodPost, path, ""); response.StatusCode != http.StatusNoContent {
		t.Fatalf("%s: %d %s", path, response.StatusCode, body)
	}
}

// signalled reports whether changes receives at once.
func signalled(changes <-chan struct{}) bool {
	select {
	case <-changes:
		return true
	default:
		return false
	}
}

func ids(items []Item) []string {
	var found []string
	for _, item := range items {
		found = append(found, item.ID)
	}
	return found
}

func TestTheStateStartsAsItsCases(t *testing.T) {
	written, err := openapi.LoadCases(t.Context(), Cases, restapi.Document)
	if err != nil {
		t.Fatal(err)
	}
	server := serve(t, Cases)
	for _, path := range []string{"/api/v1/inbox", settings, "/api/v1/repositories"} {
		var want map[string]any
		if found, err := general(t.Context(), written, path, &want); !found || err != nil {
			t.Fatalf("%s: found %t, %v", path, found, err)
		}
		if got := read[map[string]any](t, server, path); !reflect.DeepEqual(got, want) {
			t.Errorf("%s: %v, want %v", path, got, want)
		}
	}
}

// checkCounts compares every answer that counts inbox items with the items of m.
func checkCounts(t *testing.T, m *Mock, server *httptest.Server) {
	t.Helper()
	items := m.Inbox()
	covered := []string{toolkit, factory, driver}
	rows := read[struct {
		Repositories []repositoryRow `json:"repositories"`
	}](t, server, "/api/v1/repositories")
	for i, row := range rows.Repositories {
		if row.Repository != covered[i] || row.NeedsYou != count(items, row.Repository) {
			t.Errorf("repositories: %v, want %d", row, count(items, covered[i]))
		}
	}
	for _, chosen := range [][]string{
		nil, {toolkit}, {factory}, {driver}, {toolkit, factory}, {toolkit, driver}, {factory, driver}, covered,
	} {
		query := "?" + url.Values{"repository": chosen}.Encode()
		var kept, rest []Item
		for _, item := range items {
			if len(chosen) == 0 || slices.Contains(chosen, item.Repository) {
				kept = append(kept, item)
			} else {
				rest = append(rest, item)
			}
		}
		answer := read[inbox](t, server, "/api/v1/inbox"+query)
		if !slices.Equal(ids(answer.Items), ids(kept)) {
			t.Errorf("%s: holds %v, want %v", query, ids(answer.Items), ids(kept))
		}
		paths := []string{"/api/v1/inbox"}
		if slices.Equal(chosen, []string{factory}) {
			paths = append(paths, "/api/v1/backlog", "/api/v1/deferred-findings", "/api/v1/pull-requests")
		}
		for _, path := range paths {
			left := read[inbox](t, server, path+query).Elsewhere
			switch {
			case len(rest) == 0:
				if left != nil {
					t.Errorf("%s%s: elsewhere is %v, nothing waits there", path, query, left)
				}
			case left == nil || left.NeedsYou != len(rest) || left.MostBlocking.ID != rest[0].ID:
				t.Errorf("%s%s: elsewhere is %v, want %d", path, query, left, len(rest))
			default:
				for _, row := range left.Repositories {
					if row.NeedsYou != count(rest, row.Repository) || slices.Contains(chosen, row.Repository) {
						t.Errorf("%s%s: elsewhere counts %v", path, query, row)
					}
				}
			}
		}
	}
}

func TestAnArrivalAndASettlementShowEverywhere(t *testing.T) {
	m, server := start(t, nil)
	seeded := ids(m.Inbox())

	// One more than there are, so that the first comes round again.
	want := slices.Clone(seeded)
	for i := range len(arrivals) + 1 {
		change(t, server, arrival)
		want = append(want, fmt.Sprintf("inbox-arrival-%d", i+1))
		if got := ids(m.Inbox()); !slices.Equal(got, want) {
			t.Fatalf("after arrival %d: %v, want %v", i+1, got, want)
		}
		checkCounts(t, m, server)
	}
	for len(want) > len(seeded) {
		change(t, server, settlement)
		want = want[:len(want)-1]
	}
	if got := ids(m.Inbox()); !slices.Equal(got, seeded) {
		t.Fatalf("without what was added: %v, want %v", got, seeded)
	}
	change(t, server, settlement)
	if got := ids(m.Inbox()); !slices.Equal(got, seeded[1:]) {
		t.Fatalf("with nothing added, a settlement leaves %v, want %v", got, seeded[1:])
	}
	checkCounts(t, m, server)
	for range seeded {
		change(t, server, settlement)
	}
	if got := m.Inbox(); len(got) != 0 {
		t.Errorf("settling everything leaves %v", got)
	}
	checkCounts(t, m, server)
}

func TestAChangeGivesTheAnswerAnotherTag(t *testing.T) {
	_, server := start(t, nil)
	paths := []string{
		"/api/v1/inbox", "/api/v1/repositories", "/api/v1/pull-requests?repository=" + url.QueryEscape(factory),
	}
	tags := map[string]string{}
	status := func(path string) int {
		response, _ := call(t, server, http.MethodGet, path, "", "If-None-Match", tags[path])
		tags[path] = response.Header.Get("ETag")
		return response.StatusCode
	}
	for _, path := range paths {
		if first, second := status(path), status(path); first != http.StatusOK || second != http.StatusNotModified {
			t.Errorf("%s: %d then %d, want 200 then 304", path, first, second)
		}
	}
	change(t, server, arrival)
	for _, path := range paths {
		if got := status(path); got != http.StatusOK {
			t.Errorf("%s after an arrival: %d, want 200", path, got)
		}
	}
}

func TestTheSettingsKeepWhatIsWritten(t *testing.T) {
	m, server := start(t, nil)
	before := m.Settings()
	changes, stop := m.Subscribe()
	defer stop()
	for _, tc := range []struct {
		method, path, body string
		status             int
		change             func(*Settings)
	}{
		{http.MethodPut, kind, `{"enabled":true}`, http.StatusOK, func(s *Settings) { s.Kinds[3].Enabled = true }},
		{http.MethodPut, "/api/v1/notifications/kinds/session_questions", `{"enabled":false}`, http.StatusOK,
			func(s *Settings) { s.Kinds[0].Enabled = false }},
		{http.MethodPut, quietHours, `{"from":"21:30","to":"07:15","timeZone":"Europe/Paris"}`, http.StatusOK,
			func(s *Settings) { s.QuietHours = &QuietHours{"21:30", "07:15", "Europe/Paris"} }},
		{http.MethodDelete, quietHours, "", http.StatusNoContent, func(s *Settings) { s.QuietHours = nil }},
	} {
		want := m.Settings()
		tc.change(&want)
		response, body := call(t, server, tc.method, tc.path, tc.body)
		if response.StatusCode != tc.status {
			t.Fatalf("%s %s: %d %s", tc.method, tc.path, response.StatusCode, body)
		}
		if tc.status == http.StatusOK {
			var answer Settings
			if err := json.Unmarshal([]byte(body), &answer); err != nil || !reflect.DeepEqual(answer, want) {
				t.Errorf("%s %s answers %s, want %v", tc.method, tc.path, body, want)
			}
		}
		if got := read[Settings](t, server, settings); !reflect.DeepEqual(got, want) || !reflect.DeepEqual(m.Settings(), want) {
			t.Errorf("after %s %s: %v and %v, want %v", tc.method, tc.path, got, m.Settings(), want)
		}
		if !signalled(changes) {
			t.Errorf("%s %s signals nothing", tc.method, tc.path)
		}
	}
	if before.Kinds[3].Enabled || before.QuietHours == nil {
		t.Errorf("a write changed settings read before it: %v", before)
	}

	response, body := call(t, server, http.MethodPut, "/api/v1/notifications/kinds/nothing", `{"enabled":true}`)
	if response.StatusCode != http.StatusNotFound || !strings.Contains(body, `"unknown_notification_kind"`) {
		t.Errorf("an unknown kind: %d %s", response.StatusCode, body)
	}
	if signalled(changes) {
		t.Error("an unknown kind signals a change")
	}
}

func TestASubscriberGetsOneSignalForSeveralChanges(t *testing.T) {
	m, server := start(t, nil)
	changes, stop := m.Subscribe()
	change(t, server, arrival)
	change(t, server, settlement)
	if !signalled(changes) || signalled(changes) {
		t.Error("two changes are not one signal")
	}
	stop()
	change(t, server, arrival)
	if signalled(changes) {
		t.Error("a signal came after stop")
	}
}

// dial opens the signal route with the header name and value pairs.
func dial(t *testing.T, server *httptest.Server, headers ...string) (*websocket.Conn, int) {
	t.Helper()
	header := http.Header{}
	for i := 0; i < len(headers); i += 2 {
		header.Set(headers[i], headers[i+1])
	}
	conn, response, err := websocket.Dial(t.Context(), server.URL+signals, &websocket.DialOptions{HTTPHeader: header})
	if response == nil {
		t.Fatal(err)
	}
	if conn != nil {
		t.Cleanup(func() { _ = conn.CloseNow() })
	}
	return conn, response.StatusCode
}

// awaitSignal fails unless a message arrives on conn within ten seconds.
func awaitSignal(t *testing.T, conn *websocket.Conn) {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	if _, _, err := conn.Read(ctx); err != nil {
		t.Fatalf("no signal: %v", err)
	}
}

func TestTheSignalRouteOutlivesTheTimeoutsOfTheServer(t *testing.T) {
	const timeout = 200 * time.Millisecond
	m, err := Load(t.Context(), Cases)
	if err != nil {
		t.Fatal(err)
	}
	server := serveMock(t, m, nil, func(built *http.Server) {
		if built.WriteTimeout == 0 {
			t.Error("the server has no write timeout to outlive")
		}
		built.ReadHeaderTimeout, built.ReadTimeout, built.WriteTimeout, built.IdleTimeout = timeout, timeout, timeout, timeout
	})
	conn, status := dial(t, server)
	if status != http.StatusSwitchingProtocols {
		t.Fatalf("status = %d", status)
	}
	for range 2 {
		time.Sleep(3 * timeout)
		change(t, server, arrival)
		awaitSignal(t, conn)
	}
}

func TestAClosedSignalConnectionEndsItsSubscription(t *testing.T) {
	m, server := start(t, nil)
	subscribers := func() int {
		m.mu.Lock()
		defer m.mu.Unlock()
		return len(m.subscribers)
	}
	conn, _ := dial(t, server)
	if got := subscribers(); got != 1 {
		t.Fatalf("%d subscribers, want 1", got)
	}
	_ = conn.CloseNow()
	for deadline := time.Now().Add(10 * time.Second); subscribers() != 0; time.Sleep(10 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatal("the subscription outlives its connection")
		}
	}
}

func TestTheRoutesBesideTheContractAskForTheCredential(t *testing.T) {
	m, server := start(t, func() string { return "secret" })
	before := ids(m.Inbox())
	for _, authorization := range []string{"", "Bearer wrong"} {
		for _, path := range []string{arrival, settlement, clearance, outage, recovery, reset} {
			response, _ := call(t, server, http.MethodPost, path, "", "Authorization", authorization)
			if response.StatusCode != http.StatusUnauthorized {
				t.Errorf("%s with %q: %d, want 401", path, authorization, response.StatusCode)
			}
		}
		if _, status := dial(t, server, "Authorization", authorization); status != http.StatusUnauthorized {
			t.Errorf("signals with %q: %d, want 401", authorization, status)
		}
	}
	if got := ids(m.Inbox()); !slices.Equal(got, before) {
		t.Errorf("a refused request changed the inbox to %v", got)
	}

	conn, status := dial(t, server, "Authorization", "Bearer secret")
	if status != http.StatusSwitchingProtocols {
		t.Fatalf("signals with the credential: %d", status)
	}
	response, _ := call(t, server, http.MethodPost, arrival, "", "Authorization", "Bearer secret")
	if response.StatusCode != http.StatusNoContent {
		t.Fatalf("arrival with the credential: %d", response.StatusCode)
	}
	awaitSignal(t, conn)
}

func TestOnlyAListedOriginOpensTheRoutesBesideTheContract(t *testing.T) {
	_, server := start(t, nil, page)
	for origin, want := range map[string]int{
		page: http.StatusSwitchingProtocols, "https://evil.example": http.StatusForbidden,
	} {
		if _, status := dial(t, server, "Origin", origin); status != want {
			t.Errorf("signals from %s: %d, want %d", origin, status, want)
		}
	}
	response, _ := call(t, server, http.MethodPost, arrival, "", "Origin", "https://evil.example")
	if response.StatusCode != http.StatusForbidden {
		t.Errorf("arrival from another origin: %d, want 403", response.StatusCode)
	}
}

func TestARequestThatIsNoUpgradeIsRefused(t *testing.T) {
	_, server := start(t, nil)
	response, body := call(t, server, http.MethodGet, signals, "")
	if response.StatusCode != http.StatusBadRequest ||
		response.Header.Get("Content-Type") != "application/problem+json" || !strings.Contains(body, "bad_request") {
		t.Errorf("%d %q %s", response.StatusCode, response.Header.Get("Content-Type"), body)
	}
	if response, _ := call(t, server, http.MethodPost, signals, ""); response.StatusCode != http.StatusMethodNotAllowed {
		t.Errorf("POST: %d, want 405", response.StatusCode)
	}
}
