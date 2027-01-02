package notificationsapi

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	"github.com/pedromvgomes/agentic-toolkit-factory/source/server/internal/platform/contractclient"
)

const id = "sessions-detailing-1-q-1"

var question = Notification{
	Kind: SessionQuestions, TypeLabel: "Decision to make", Title: "Which one?", ItemID: "decision-detailing-1",
}

func serve(t *testing.T) (*StandIn, Client) {
	t.Helper()
	standIn, err := NewStandIn(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	server := httptest.NewServer(standIn)
	t.Cleanup(server.Close)
	return standIn, NewClient(server.URL+"/", server.Client())
}

func assertRefused(t *testing.T, err error, status int, code contractclient.Code) {
	t.Helper()
	var refusal *contractclient.Refusal
	if !errors.As(err, &refusal) || refusal.Status != status || !errors.Is(err, code) {
		t.Errorf("error = %v, want %d %s", err, status, code)
	}
}

func TestANotificationIsDeliveredOnceUnderItsID(t *testing.T) {
	standIn, client := serve(t)
	for range 2 {
		if err := client.Send(t.Context(), id, question); err != nil {
			t.Fatal(err)
		}
	}
	other := question
	other.Title = "Another"
	assertRefused(t, client.Send(t.Context(), id, other), 409, ErrIDConflict)
	if got := standIn.Unsettled(); len(got) != 1 || got[id] != question {
		t.Errorf("Unsettled = %v", got)
	}

	for _, settled := range []string{id, id, "api-unknown"} {
		if err := client.Settle(t.Context(), settled); err != nil {
			t.Errorf("Settle(%q) = %v", settled, err)
		}
	}
	// A settled notification still holds its id.
	if err := client.Send(t.Context(), id, question); err != nil {
		t.Error(err)
	}
	assertRefused(t, client.Send(t.Context(), id, other), 409, ErrIDConflict)
	if got := standIn.Unsettled(); len(got) != 0 {
		t.Errorf("Unsettled = %v", got)
	}
	if got := standIn.Sent(); !slices.Equal(got, []string{id}) {
		t.Errorf("Sent = %q", got)
	}
}

func TestANotificationOfNoKindIsAccepted(t *testing.T) {
	standIn, client := serve(t)
	unkinded := question
	unkinded.Kind = ""
	if err := client.Send(t.Context(), id, unkinded); err != nil {
		t.Fatal(err)
	}
	if got := standIn.Unsettled(); got[id] != unkinded {
		t.Errorf("Unsettled = %v", got)
	}
}

func TestASignalIsCounted(t *testing.T) {
	standIn, client := serve(t)
	if err := client.Signal(t.Context()); err != nil {
		t.Fatal(err)
	}
	if got := standIn.Signals(); got != 1 {
		t.Errorf("Signals = %d", got)
	}
}

func TestAnInvalidRequestIsRefused(t *testing.T) {
	standIn, client := serve(t)
	for _, bad := range []string{"other-1", "api-", "api-a b", "api-a/b", "api-" + strings.Repeat("a", 125)} {
		assertRefused(t, client.Send(t.Context(), bad, question), 400, "bad_request")
		assertRefused(t, client.Settle(t.Context(), bad), 400, "bad_request")
	}
	for name, spoil := range map[string]func(*Notification){
		"an unknown kind": func(n *Notification) { n.Kind = "other" },
		"no type label":   func(n *Notification) { n.TypeLabel = "" },
		"a long title":    func(n *Notification) { n.Title = strings.Repeat("a", 513) },
		"no item":         func(n *Notification) { n.ItemID = "" },
	} {
		spoilt := question
		spoil(&spoilt)
		t.Run(name, func(t *testing.T) { assertRefused(t, client.Send(t.Context(), id, spoilt), 400, "bad_request") })
	}
	if got := standIn.Sent(); len(got) != 0 {
		t.Errorf("Sent = %q", got)
	}
}

func TestTheStandInRefusesWhatTheClientNeverSends(t *testing.T) {
	standIn, _ := serve(t)
	for name, test := range map[string]struct {
		method, target, body, contentType, origin string
		status                                    int
	}{
		"an origin":           {method: "POST", origin: "http://localhost", status: 403},
		"a body on a signal":  {method: "POST", body: "{}", contentType: "application/json", status: 415},
		"an undeclared query": {method: "POST", target: "?sort=id", status: 400},
		"a body too large": {
			method: "PUT", target: "/" + id, body: `"` + strings.Repeat("a", 1<<20) + `"`,
			contentType: "application/json", status: 413,
		},
		"an undeclared member": {
			method: "PUT", target: "/" + id, contentType: "application/json", status: 400,
			body: `{"kind":"ready_to_merge","typeLabel":"a","title":"b","itemId":"c","more":1}`,
		},
	} {
		request := httptest.NewRequest(test.method, "http://localhost"+notificationsPath+test.target,
			strings.NewReader(test.body))
		if test.contentType != "" {
			request.Header.Set("Content-Type", test.contentType)
		}
		if test.origin != "" {
			request.Header.Set("Origin", test.origin)
		}
		answer := httptest.NewRecorder()
		standIn.ServeHTTP(answer, request)
		if answer.Code != test.status {
			t.Errorf("%s = %d %q, want %d", name, answer.Code, answer.Body, test.status)
		}
	}
}

func TestAnAnswerThatIsNotProblemDetailsIsARefusalOfItsStatus(t *testing.T) {
	server := httptest.NewServer(http.NotFoundHandler())
	defer server.Close()
	assertRefused(t, NewClient(server.URL, server.Client()).Signal(t.Context()), 404, "")
}
