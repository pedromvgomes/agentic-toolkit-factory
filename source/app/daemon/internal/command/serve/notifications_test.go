package serve

import (
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	cli "go.vipengele.org/cli/core"
	"go.vipengele.org/cli/spec"
	"go.vipengele.org/commons/logging"

	"github.com/pedromvgomes/agentic-toolkit-factory/source/app/daemon/internal/mock"
	"github.com/pedromvgomes/agentic-toolkit-factory/source/app/daemon/internal/notify"
)

// says waits until the events after the address are want, one a line.
func (d *daemon) says(t *testing.T, want ...string) {
	t.Helper()
	text := strings.Join(want, "\n") + "\n"
	for deadline := time.Now().Add(10 * time.Second); d.events.String() != text; time.Sleep(time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatalf("events:\n%swant:\n%s", d.events.String(), text)
		}
	}
}

func TestMockModeNotifiesOfItsOwnInbox(t *testing.T) {
	d := startCommand(t, New(mock.Cases), strings.NewReader(""), "--mock")
	post := func(path string) {
		t.Helper()
		if response, text := d.request(t, http.MethodPost, path); response.StatusCode != http.StatusNoContent {
			t.Fatalf("%s: %s", path, text)
		}
	}
	d.says(t, `{"event":"count","count":18}`)
	// The cases set quiet hours, which would hold a notification at night.
	if response, text := d.request(t, http.MethodDelete, "/api/v1/notifications/quiet-hours"); response.StatusCode != http.StatusNoContent {
		t.Fatal(text)
	}
	post("/daemon/v1/mock/arrival")
	arrived := `{"event":"notify","id":"inbox-arrival-1","typeLabel":"Decision to make",` +
		`"title":"Should a render keep the order of the manifest?","reference":"pedromvgomes/agentic-toolkit#402",` +
		`"route":"/detailing"}`
	d.says(t, `{"event":"count","count":18}`, `{"event":"count","count":19}`, arrived)
	post("/daemon/v1/mock/settlement")
	d.says(t, `{"event":"count","count":18}`, `{"event":"count","count":19}`, arrived,
		`{"event":"count","count":18}`, `{"event":"remove","id":"inbox-arrival-1"}`)
	d.interrupts <- struct{}{}
	d.wait(t)
}

func TestMockDataIsConvertedWhole(t *testing.T) {
	items := itemsOf([]mock.Item{{
		ID: "a", Type: "pr_to_merge", TypeLabel: "PR to merge", Repository: "o/r", Title: "title", ExecutionID: "e",
		Issue: &mock.Ref{Repository: "o/r", Number: 1}, PullRequest: &mock.Ref{Repository: "o/r", Number: 2},
	}})
	if got := items[0]; got.ID != "a" || got.Type != "pr_to_merge" || got.TypeLabel != "PR to merge" ||
		got.Repository != "o/r" || got.Title != "title" || got.ExecutionID != "e" || got.Issue.Number != 1 ||
		got.PullRequest.Number != 2 || got.PullRequest.Repository != "o/r" {
		t.Errorf("item = %+v", got)
	}
	settings := settingsOf(mock.Settings{
		Kinds:      []mock.NotificationKind{{Kind: "ready_to_merge", Enabled: true}},
		QuietHours: &mock.QuietHours{From: "22:00", To: "08:00", TimeZone: "Europe/Lisbon"},
	})
	if len(settings.Kinds) != 1 || settings.Kinds[0].Kind != "ready_to_merge" || !settings.Kinds[0].Enabled ||
		settings.QuietHours == nil || settings.QuietHours.From != "22:00" || settings.QuietHours.To != "08:00" ||
		settings.QuietHours.TimeZone != "Europe/Lisbon" {
		t.Errorf("settings = %+v", settings)
	}
	if settingsOf(mock.Settings{}).QuietHours != nil {
		t.Error("no quiet hours become some")
	}
}

// The server has no signal route.
func TestTheServersInboxIsReadAtTheStartAndClearedAtASignOut(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.RequestURI {
		case "/api/v1/inbox":
			_, _ = io.WriteString(w, `{"items":[{"id":"a"},{"id":"b"}]}`)
		case "/api/v1/notifications/settings":
			_, _ = io.WriteString(w, `{"kinds":[]}`)
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(server.Close)
	handled := filepath.Join(t.TempDir(), "notifications.json")
	who := signedInWith("token-1")
	stdin, input := io.Pipe()
	go func() { _, _ = io.WriteString(input, credential+"\n") }()
	d := startCommand(t, commandKeeping(server.URL, who, handled), stdin, "--credential-stdin")
	d.says(t, `{"event":"count","count":2}`)
	// The count is written before what was handled is kept.
	for deadline := time.Now().Add(10 * time.Second); ; time.Sleep(time.Millisecond) {
		_, err := os.Stat(handled)
		if err == nil {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("what was handled is not kept: %v", err)
		}
	}
	who.start(nil)
	d.says(t, `{"event":"count","count":2}`, `{"event":"count","count":0}`)
	if _, err := os.Stat(handled); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("what was handled is kept after the sign-out: %v", err)
	}
	_ = input.Close()
	d.wait(t)
}

// addressOnly is an output that takes the address and fails at the first event.
type addressOnly struct{}

func (addressOnly) Write(p []byte) (int, error) {
	if strings.HasPrefix(string(p), "http://") {
		return len(p), nil
	}
	return 0, errors.New("nobody reads")
}

func TestAFeedThatCannotBeWrittenEndsItsWatch(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		watched := false
		err := feed{
			read: func(context.Context) ([]notify.Item, notify.Settings, error) { return nil, notify.Settings{}, nil },
			watch: func(ctx context.Context, _ func(context.Context) error) error {
				<-ctx.Done()
				watched = true
				return nil
			},
		}.run(t.Context(), addressOnly{}, logging.Discard())
		if err == nil || !watched {
			t.Errorf("run: %v, the watch ended: %v", err, watched)
		}
	})
}

// broken is a listener that accepts nothing.
type broken struct{ err error }

func (b broken) Accept() (net.Conn, error) { return nil, b.err }
func (broken) Close() error                { return nil }
func (broken) Addr() net.Addr              { return &net.TCPAddr{} }

func TestAServerThatFailsEndsTheNotifications(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		start := time.Now()
		failure := errors.New("no more connections")
		idle := feed{read: func(context.Context) ([]notify.Item, notify.Settings, error) {
			return nil, notify.Settings{}, nil
		}}
		server := &http.Server{ReadHeaderTimeout: time.Second}
		err := serveAndNotify(t.Context(), server, broken{failure}, idle, io.Discard, logging.Discard())
		if !errors.Is(err, failure) {
			t.Errorf("error = %v, want %v", err, failure)
		}
		if waited := time.Since(start); waited != 0 {
			t.Errorf("the end took %v, want no wait for notifications that go on", waited)
		}
	})
}

func TestADaemonWhoseEventsCannotBeWrittenEnds(t *testing.T) {
	var stderr output
	exit := make(chan int, 1)
	go func() {
		exit <- execute(testCases, &spec.Env{Stdout: addressOnly{}, Stderr: &stderr}, "--mock", "--port", "0")
	}()
	select {
	case code := <-exit:
		if code == cli.ExitOK || !strings.Contains(stderr.String(), "nobody reads") {
			t.Errorf("exit code = %d, stderr = %q, want the failure", code, stderr.String())
		}
	case <-time.After(10 * time.Second):
		t.Fatal("serve did not end")
	}
}
