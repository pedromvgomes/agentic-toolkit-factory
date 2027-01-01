package factory

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/coder/websocket"
	"go.vipengele.org/commons/logging"
	"go.vipengele.org/httpclient"

	"github.com/pedromvgomes/agentic-toolkit-factory/source/app/daemon/internal/notify"
)

// desk is the inbox of the Factory of a world, and the signal connections to it.
type desk struct {
	w      *world
	path   string
	events *output

	mu sync.Mutex
	// items is the JSON of the inbox items.
	items string
	// signals answers the signal route.
	signals http.HandlerFunc
	// conns receives each connection the usual signals accepts, and closed after each has ended.
	conns  chan *websocket.Conn
	closed chan struct{}
}

func newDesk(w *world) *desk {
	d := &desk{
		w: w, path: filepath.Join(w.t.TempDir(), "notifications.json"), events: &output{},
		conns: make(chan *websocket.Conn, 100), closed: make(chan struct{}, 100),
	}
	d.signals = func(rw http.ResponseWriter, r *http.Request) {
		conn, err := websocket.Accept(rw, r, nil)
		if err != nil {
			return
		}
		d.conns <- conn
		<-conn.CloseRead(context.Background()).Done()
		d.closed <- struct{}{}
	}
	w.answer = func(rw http.ResponseWriter, r *http.Request) {
		d.mu.Lock()
		items, signals := d.items, d.signals
		d.mu.Unlock()
		switch r.URL.RequestURI() {
		case signalsPath:
			signals(rw, r)
		case inboxPath:
			_, _ = io.WriteString(rw, `{"items":[`+items+`]}`)
		case settingsPath:
			_, _ = io.WriteString(rw, `{"kinds":[]}`)
		default:
			_, _ = io.WriteString(rw, "{}")
		}
	}
	return d
}

// watch notifies of the inbox until the test ends, at pace.
func (d *desk) watch(pace pace, now func() time.Time) {
	d.w.inbox.pace, d.w.inbox.now = pace, now
	ctx, end := context.WithCancel(context.Background())
	notifier := notify.New(d.path, d.events, logging.Discard())
	var running sync.WaitGroup
	for _, run := range []func() error{
		func() error { return notifier.Run(ctx, d.w.inbox.Signals(), d.w.inbox.Read) },
		func() error { return d.w.inbox.Watch(ctx, notifier.SignOut) },
	} {
		running.Go(func() {
			if err := run(); err != nil {
				d.w.t.Error(err)
			}
		})
	}
	d.w.t.Cleanup(func() {
		end()
		running.Wait()
	})
}

func (d *desk) put(ids ...string) {
	d.mu.Lock()
	defer d.mu.Unlock()
	var items []string
	for _, id := range ids {
		items = append(items, `{"id":"`+id+`","type":"item_to_queue","repository":"o/r"}`)
	}
	d.items = strings.Join(items, ",")
}

// says waits for an event that starts with event.
func (d *desk) says(event string) {
	d.w.t.Helper()
	eventually(d.w.t, event, func() bool { return strings.Contains(d.events.String(), `{"event":`+event) })
}

func within[T any](t *testing.T, what string, from <-chan T) T {
	t.Helper()
	select {
	case value := <-from:
		return value
	case <-time.After(10 * time.Second):
		t.Fatalf("%s did not happen", what)
		panic("unreachable")
	}
}

func (w *world) authorized() []string {
	w.mu.Lock()
	defer w.mu.Unlock()
	return slices.Clone(w.bearers)
}

func TestASignalNotifiesAndASignOutClearsAndCloses(t *testing.T) {
	w := newWorld(t, "token-refresh")
	d := newDesk(w)
	d.put("old")
	d.watch(usualPace, time.Now)
	conn := within(t, "the connection", d.conns)
	d.says(`"count","count":1`)

	d.put("old", "new")
	if err := conn.Write(t.Context(), websocket.MessageText, []byte("anything")); err != nil {
		t.Fatal(err)
	}
	d.says(`"notify","id":"new"`)
	for _, bearer := range w.authorized() {
		if !strings.HasPrefix(bearer, "Bearer e30.") {
			t.Errorf("the Factory got the Authorization %q, want an ID token", bearer)
		}
	}
	if _, err := os.Stat(d.path); err != nil {
		t.Errorf("what was handled is not kept: %v", err)
	}

	w.session(http.MethodDelete)
	within(t, "the end of the connection", d.closed)
	d.says(`"count","count":0`)
	d.says(`"remove","id":"new"`)
	if _, err := os.Stat(d.path); !os.IsNotExist(err) {
		t.Errorf("what was handled is kept: %v", err)
	}
	requests := len(w.authorized())
	if _, _, err := w.inbox.Read(t.Context()); !errors.Is(err, notify.ErrSignedOut) {
		t.Errorf("a read after the sign-out: %v", err)
	}
	if len(d.conns) != 0 || requests != len(w.authorized()) {
		t.Error("the Factory is called after the sign-out")
	}
}

// Nothing else takes the signals here, so the one of the connection is gone before the message is sent, and
// the message has been handled once connect returns.
func TestAMessageSignalsBeyondTheConnection(t *testing.T) {
	w := newWorld(t, "token-refresh")
	d := newDesk(w)
	done := make(chan error, 1)
	go func() {
		_, err := w.inbox.connect(t.Context(), w.inbox.forward.signIn.Source())
		done <- err
	}()
	conn := within(t, "the connection", d.conns)
	within(t, "the signal of the connection", w.inbox.Signals())
	if err := conn.Write(t.Context(), websocket.MessageText, []byte("anything")); err != nil {
		t.Fatal(err)
	}
	_ = conn.Close(websocket.StatusNormalClosure, "")
	if err := within(t, "the end of the connection", done); err != nil {
		t.Fatal(err)
	}
	if got := len(w.inbox.Signals()); got != 1 {
		t.Errorf("%d signals after the message, want 1", got)
	}
}

// unread starts to watch while the Keychain is locked and holds a sign-in for which "old" was handled. It
// returns once the read that fails for it has been dealt with.
func unread(t *testing.T, w *world) *desk {
	t.Helper()
	w.vault.lock(errors.New("locked"))
	d := newDesk(w)
	if err := os.WriteFile(d.path, []byte(`{"old":"silent"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	d.watch(usualPace, time.Now)
	w.inbox.signal() // taken only after the first read
	eventually(t, "a second read", func() bool { return len(w.inbox.Signals()) == 0 })
	return d
}

func (d *desk) keepsHandled() {
	d.w.t.Helper()
	if _, err := os.Stat(d.path); err != nil {
		d.w.t.Errorf("what was handled is not kept: %v", err)
	}
}

func TestASignInReadLateKeepsWhatWasHandled(t *testing.T) {
	w := newWorld(t, "token-refresh")
	d := unread(t, w)
	d.keepsHandled()
	d.put("old", "new")
	w.vault.lock(nil)
	if s := w.session(http.MethodPost); s.State != stateSignedIn {
		t.Fatalf("session = %+v, want the stored sign-in", s)
	}
	d.says(`"notify","id":"new"`)
	if strings.Contains(d.events.String(), `"notify","id":"old"`) {
		t.Error("an item that was handled notifies again")
	}
}

func TestOnlyASignOutThatSucceedsForgetsWhatWasHandledForAnUnreadSignIn(t *testing.T) {
	w := newWorld(t, "token-refresh")
	var during error
	w.vault.removing = func(ctx context.Context) { _, _, during = w.inbox.Read(ctx) }
	d := unread(t, w)
	w.vault.fail(errors.New("locked"))
	if answer := w.send(http.MethodDelete, sessionPath); answer.Code != http.StatusInternalServerError {
		t.Errorf("status = %d, want 500", answer.Code)
	}
	if !errors.Is(during, errUnread) {
		t.Errorf("a read during the sign-out: %v, want %v", during, errUnread)
	}
	d.keepsHandled()

	w.vault.fail(nil)
	w.expect(w.session(http.MethodDelete), stateSignedOut, "", codeNotRevoked)
	eventually(t, "the removal of what was handled", func() bool {
		_, err := os.Stat(d.path)
		return os.IsNotExist(err)
	})
	if _, _, err := w.inbox.Read(t.Context()); !errors.Is(err, notify.ErrSignedOut) {
		t.Errorf("a read after the sign-out: %v", err)
	}
}

func TestASignInConnects(t *testing.T) {
	w := newWorld(t, "")
	d := newDesk(w)
	d.put("old")
	d.watch(usualPace, time.Now)
	d.says(`"count","count":0`)
	w.expect(w.settled(), stateSignedIn, "me@example.com", "")
	within(t, "the connection", d.conns)
	d.says(`"count","count":1`)
}

func TestTheSignalConnectionFollowsNoRedirect(t *testing.T) {
	for _, path := range []string{signalsPath, inboxPath, settingsPath} {
		t.Run(path, func(t *testing.T) {
			w := newWorld(t, "token-refresh")
			d := newDesk(w)
			reached := make(chan string, 100)
			other := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
				reached <- "another port: " + r.URL.Path
			}))
			defer other.Close()
			redirected := make(chan struct{}, 100)
			usual := w.answer
			w.answer = func(rw http.ResponseWriter, r *http.Request) {
				switch r.URL.Path {
				case "/elsewhere":
					reached <- "the same origin"
				case path:
					to := "/elsewhere"
					if len(redirected)%2 == 0 {
						to = other.URL + to
					}
					redirected <- struct{}{}
					http.Redirect(rw, r, to, http.StatusTemporaryRedirect)
				default:
					usual(rw, r)
				}
			}
			quick := usualPace
			quick.retry = time.Millisecond
			d.watch(quick, time.Now)
			eventually(t, "two redirects", func() bool {
				w.inbox.signal() // a read that failed is otherwise repeated after a minute
				return len(redirected) >= 2
			})
			// The answer to the second redirect has been handled once a third request follows.
			eventually(t, "a further request", func() bool {
				w.inbox.signal()
				return len(redirected) >= 3
			})
			if len(reached) != 0 {
				t.Errorf("a redirect is followed to %s", <-reached)
			}
		})
	}
}

func TestAnAccountTheServerDoesNotAllowIsForgotten(t *testing.T) {
	for _, path := range []string{signalsPath, inboxPath, settingsPath} {
		t.Run(path, func(t *testing.T) {
			w := newWorld(t, "token-refresh")
			d := newDesk(w)
			usual := w.answer
			w.answer = func(rw http.ResponseWriter, r *http.Request) {
				if r.URL.Path == path {
					forbidden(rw, r)
					return
				}
				usual(rw, r)
			}
			d.watch(usualPace, time.Now)
			eventually(t, "the revocation", func() bool { return len(w.revocations()) == 1 })
			w.expect(w.session(http.MethodGet), stateSignedOut, "", codeAccountNotAllowed)
			if got := w.vault.holds(); got != "" {
				t.Errorf("the Keychain holds %q", got)
			}
			d.says(`"count","count":0`)
		})
	}
}

func TestAnyOther403KeepsTheSignIn(t *testing.T) {
	w := newWorld(t, "token-refresh")
	d := newDesk(w)
	refused := make(chan struct{}, 1000)
	d.signals = func(rw http.ResponseWriter, _ *http.Request) {
		rw.WriteHeader(http.StatusForbidden)
		_, _ = io.WriteString(rw, `{"code":"forbidden_origin"}`)
		refused <- struct{}{}
	}
	quick := usualPace
	quick.retry = time.Millisecond
	d.watch(quick, time.Now)
	within(t, "a refusal", refused)
	within(t, "a second refusal", refused)
	w.expect(w.session(http.MethodGet), stateSignedIn, "me@example.com", "")
}

func TestARefusedGrantSignsOutWithoutCallingTheServer(t *testing.T) {
	w := newWorld(t, "token-refresh")
	w.renew = func(rw http.ResponseWriter, _ *http.Request) {
		rw.WriteHeader(http.StatusBadRequest)
		_, _ = io.WriteString(rw, `{"error":"invalid_grant"}`)
	}
	d := newDesk(w)
	d.watch(usualPace, time.Now)
	d.says(`"count","count":0`)
	eventually(t, "the sign-out", func() bool { return w.vault.holds() == "" })
	w.expect(w.session(http.MethodGet), stateSignedOut, "", codeSignInFailed)
	if got := w.authorized(); len(got) != 0 {
		t.Errorf("the Factory got %d requests, want none", len(got))
	}
}

func TestAConnectionThatEndsIsMadeAgainAndTheInboxRead(t *testing.T) {
	for name, tc := range map[string]struct {
		pace func(*pace)
		end  func(*websocket.Conn)
	}{
		"closed": {func(*pace) {}, func(conn *websocket.Conn) { _ = conn.Close(websocket.StatusNormalClosure, "") }},
		"cut":    {func(*pace) {}, func(conn *websocket.Conn) { _ = conn.CloseNow() }},
		"a missed pong": {func(p *pace) { p.ping, p.pong = 10*time.Millisecond, 50*time.Millisecond },
			func(*websocket.Conn) {}},
	} {
		t.Run(name, func(t *testing.T) {
			w := newWorld(t, "token-refresh")
			d := newDesk(w)
			accepted := make(chan *websocket.Conn, 100)
			ended := make(chan struct{})
			defer close(ended)
			// Reads nothing, so it answers no ping.
			d.signals = func(rw http.ResponseWriter, r *http.Request) {
				conn, err := websocket.Accept(rw, r, nil)
				if err != nil {
					return
				}
				accepted <- conn
				<-ended
				_ = conn.CloseNow()
			}
			d.put("old")
			quick := usualPace
			quick.retry = time.Millisecond
			tc.pace(&quick)
			d.watch(quick, time.Now)
			conn := within(t, "the connection", accepted)
			d.says(`"count","count":1`)
			d.put("old", "new")
			tc.end(conn)
			within(t, "a second connection", accepted)
			d.says(`"notify","id":"new"`)
		})
	}
}

func TestAWakeReplacesTheConnectionAndReads(t *testing.T) {
	w := newWorld(t, "token-refresh")
	d := newDesk(w)
	var mu sync.Mutex
	var slept time.Duration
	now := func() time.Time {
		mu.Lock()
		defer mu.Unlock()
		return time.Now().Add(slept)
	}
	pace := usualPace
	pace.clock = time.Millisecond
	d.put("old")
	d.watch(pace, now)
	within(t, "the connection", d.conns)
	d.says(`"count","count":1`)
	d.put("old", "new")
	mu.Lock()
	slept = time.Hour
	mu.Unlock()
	within(t, "the end of the connection", d.closed)
	within(t, "a second connection", d.conns)
	d.says(`"notify","id":"new"`)
}

func TestOnlyARequestThatMayChangeTheSettingsSignals(t *testing.T) {
	w := newWorld(t, "token-refresh")
	for _, tc := range []struct {
		method, path string
		status       int
		want         bool
	}{
		{http.MethodPut, "/api/v1/notifications/kinds/ready_to_merge", http.StatusOK, true},
		{http.MethodPut, "/api/v1/notifications/quiet-hours", http.StatusOK, true},
		{http.MethodDelete, "/api/v1/notifications/quiet-hours", http.StatusInternalServerError, true},
		{http.MethodGet, settingsPath, http.StatusOK, false},
		{http.MethodPost, "/api/v1/dispatch", http.StatusOK, false},
	} {
		answered := false
		w.answer = func(rw http.ResponseWriter, _ *http.Request) {
			answered = len(w.inbox.Signals()) == 0
			rw.WriteHeader(tc.status)
		}
		w.send(tc.method, tc.path)
		if !answered {
			t.Errorf("%s %s: signalled before the server answered", tc.method, tc.path)
		}
		select {
		case <-w.inbox.Signals():
			if !tc.want {
				t.Errorf("%s %s signals", tc.method, tc.path)
			}
		default:
			if tc.want {
				t.Errorf("%s %s does not signal", tc.method, tc.path)
			}
		}
	}
}

// always is somebody who stays signed in.
type always struct {
	SignedOut
	source issued
}

func (a *always) Source() httpclient.TokenSource { return &a.source }

type sender func(*http.Request) (*http.Response, error)

func (s sender) RoundTrip(r *http.Request) (*http.Response, error) { return s(r) }

// inboxOver returns the inbox of who, whose requests send answers and whose log goes to log.
func inboxOver(t *testing.T, who SignIn, log io.Writer, send sender) *Inbox {
	t.Helper()
	client, err := newClient(logging.Discard())
	if err != nil {
		t.Fatal(err)
	}
	origin, err := ParseOrigin("https://factory.example")
	if err != nil {
		t.Fatal(err)
	}
	return newInbox(&forwarder{
		origin: origin, signIn: who, anonymous: client,
		direct: httpclient.NewClientEngine(&http.Client{Transport: send}),
	}, logging.Wrap(slog.NewTextHandler(log, nil), logging.HandlerOptions{}))
}

func notFound(r *http.Request) *http.Response {
	return &http.Response{StatusCode: http.StatusNotFound, Body: http.NoBody, Request: r}
}

const unconnected = "the signal connection to the Factory cannot be made"

func TestEachRunOfFailuresToConnectIsLoggedOnce(t *testing.T) {
	w := newWorld(t, "token-refresh")
	d := newDesk(w)
	accept := d.signals
	var asked atomic.Int32
	// Two refusals, a connection, then refusals.
	d.signals = func(rw http.ResponseWriter, r *http.Request) {
		if asked.Add(1) == 3 {
			accept(rw, r)
			return
		}
		rw.WriteHeader(http.StatusNotFound)
	}
	quick := usualPace
	quick.retry, quick.maxRetry = time.Millisecond, time.Millisecond
	d.watch(quick, time.Now)
	conn := within(t, "the connection", d.conns)
	if got := strings.Count(w.log.String(), unconnected); got != 1 {
		t.Errorf("%d log lines for the first run of failures, want 1", got)
	}
	_ = conn.CloseNow()
	eventually(t, "more refusals", func() bool { return asked.Load() >= 6 })
	if got := strings.Count(w.log.String(), unconnected); got != 2 {
		t.Errorf("%d log lines for two runs of failures, want 2", got)
	}
}

// The clock is that of a synctest bubble, so the server is a function: a socket would hold the clock.
func TestAServerWithoutTheRouteIsAskedLessAndLessUntilAWake(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		var mu sync.Mutex
		var asked []time.Time
		var slept time.Duration
		log := &output{}
		inbox := inboxOver(t, &always{source: "token"}, log, func(r *http.Request) (*http.Response, error) {
			mu.Lock()
			defer mu.Unlock()
			asked = append(asked, time.Now())
			return notFound(r), nil
		})
		inbox.now = func() time.Time {
			mu.Lock()
			defer mu.Unlock()
			return time.Now().Add(slept)
		}
		ctx, end := context.WithCancel(t.Context())
		done := make(chan error, 1)
		go func() { done <- inbox.Watch(ctx, func(context.Context) error { return nil }) }()

		waits := func() []time.Duration {
			mu.Lock()
			defer mu.Unlock()
			var between []time.Duration
			for i := 1; i < len(asked); i++ {
				between = append(between, asked[i].Sub(asked[i-1]))
			}
			return between
		}
		signalled := func(after string) {
			t.Helper()
			synctest.Wait()
			select {
			case <-inbox.Signals():
			default:
				t.Errorf("%s does not signal", after)
			}
		}
		signalled("an attempt that fails")
		time.Sleep(time.Second)
		signalled("a retry that fails")
		time.Sleep(1111 * time.Second)
		synctest.Wait()
		var want []time.Duration
		for _, seconds := range []int{1, 2, 4, 8, 16, 32, 64, 128, 256, 300, 300} {
			want = append(want, time.Duration(seconds)*time.Second)
		}
		if got := waits(); !slices.Equal(got, want) {
			t.Errorf("waits %v, want %v", got, want)
		}

		mu.Lock()
		slept, asked = time.Hour, nil
		mu.Unlock()
		time.Sleep(9 * time.Second)
		synctest.Wait()
		if got := waits(); len(got) < 2 || !slices.Equal(got[:2], want[:2]) {
			t.Errorf("waits after a wake %v, want them to start over", got)
		}
		if got := strings.Count(log.String(), unconnected); got != 1 {
			t.Errorf("%d log lines for one run of failures, want 1: %s", got, log)
		}
		end()
		if err := <-done; err != nil {
			t.Error(err)
		}
	})
}

func TestAWakeDuringAnAttemptStartsNoNewRunOfFailures(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		log := &output{}
		var asked atomic.Int32
		inbox := inboxOver(t, &always{source: "token"}, log, func(r *http.Request) (*http.Response, error) {
			if asked.Add(1) == 2 {
				<-r.Context().Done()
				return nil, r.Context().Err()
			}
			return notFound(r), nil
		})
		ctx, end := context.WithCancel(t.Context())
		done := make(chan error, 1)
		go func() { done <- inbox.Watch(ctx, func(context.Context) error { return nil }) }()
		time.Sleep(inbox.pace.retry)
		synctest.Wait()
		if got := asked.Load(); got != 2 {
			t.Fatalf("%d attempts, want a failed one and one that waits", got)
		}
		offer(inbox.wakes)
		synctest.Wait()
		if got := asked.Load(); got != 3 {
			t.Errorf("%d attempts after the wake, want 3", got)
		}
		if got := strings.Count(log.String(), unconnected); got != 1 {
			t.Errorf("%d log lines for one run of failures, want 1: %s", got, log)
		}
		end()
		if err := <-done; err != nil {
			t.Error(err)
		}
	})
}

// No attempt here ever connects or fails by itself, so only the wake can signal.
func TestAWakeSignalsWhileTheServerDoesNotAnswer(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		var asked atomic.Int32
		inbox := inboxOver(t, &always{source: "token"}, io.Discard, func(r *http.Request) (*http.Response, error) {
			asked.Add(1)
			<-r.Context().Done()
			return nil, r.Context().Err()
		})
		ctx, end := context.WithCancel(t.Context())
		done := make(chan error, 1)
		go func() { done <- inbox.Watch(ctx, func(context.Context) error { return nil }) }()
		synctest.Wait()
		if got := len(inbox.Signals()); got != 0 {
			t.Errorf("%d signals before the wake, want none", got)
		}
		offer(inbox.wakes)
		synctest.Wait()
		if got := len(inbox.Signals()); got != 1 {
			t.Errorf("%d signals after the wake, want 1", got)
		}
		if got := asked.Load(); got != 2 {
			t.Errorf("%d attempts, want one before the wake and one after", got)
		}
		end()
		if err := <-done; err != nil {
			t.Error(err)
		}
	})
}

func TestOnlyAJumpOfTheClockBeyondItsLimitIsAWake(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		inbox := newInbox(nil, logging.Discard())
		var slept atomic.Int64
		inbox.now = func() time.Time { return time.Now().Add(time.Duration(slept.Load())) }
		ctx, end := context.WithCancel(t.Context())
		defer end()
		go inbox.watchClock(ctx)
		synctest.Wait()
		for _, tc := range []struct {
			jump time.Duration
			want int
		}{{inbox.pace.jump, 0}, {inbox.pace.jump + 1, 1}} {
			slept.Add(int64(tc.jump))
			time.Sleep(inbox.pace.clock)
			synctest.Wait()
			if got := len(inbox.wakes); got != tc.want {
				t.Errorf("%d wakes after a jump of %v, want %d", got, tc.jump, tc.want)
			}
		}
	})
}

func TestTheFirstReadTellsAnUnreadSignInFromNone(t *testing.T) {
	locked, empty := newWorld(t, "token-refresh"), newWorld(t, "")
	locked.vault.lock(errors.New("locked"))
	for name, tc := range map[string]struct {
		inbox *Inbox
		want  error
	}{
		"a Keychain that cannot be read":   {locked.inbox, errUnread},
		"a Keychain that holds no sign-in": {empty.inbox, notify.ErrSignedOut},
		"no settings to sign in with":      {newInbox(&forwarder{signIn: SignedOut{}}, logging.Discard()), notify.ErrSignedOut},
	} {
		if _, _, err := tc.inbox.Read(t.Context()); !errors.Is(err, tc.want) {
			t.Errorf("%s: %v, want %v", name, err, tc.want)
		}
	}
}

// A sign-out between the reader's first read and the start of Watch closes a channel nobody waits for.
func TestAWatchThatStartsAfterASignOutSignals(t *testing.T) {
	inbox := newInbox(&forwarder{signIn: SignedOut{}}, logging.Discard())
	ctx, end := context.WithCancel(t.Context())
	done := make(chan error, 1)
	go func() { done <- inbox.Watch(ctx, func(context.Context) error { return nil }) }()
	within(t, "the signal", inbox.Signals())
	end()
	if err := within(t, "the end", done); err != nil {
		t.Error(err)
	}
}

// A line logged after the end would be written to an output whose owner has stopped using it.
func TestNoAttemptToConnectOutlivesTheWatch(t *testing.T) {
	for name, failure := range map[string]error{"ctx ends": nil, "a sign-out fails": errors.New("nobody reads")} {
		t.Run(name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				var attempts atomic.Int32
				who := &leaving{source: "token", left: make(chan struct{})}
				inbox := inboxOver(t, who, io.Discard, func(r *http.Request) (*http.Response, error) {
					attempts.Add(1)
					defer attempts.Add(-1)
					<-r.Context().Done()
					time.Sleep(time.Second)
					return nil, r.Context().Err()
				})
				ctx, end := context.WithCancel(t.Context())
				defer end()
				done := make(chan error, 1)
				go func() {
					err := inbox.Watch(ctx, func(context.Context) error { return failure })
					if got := attempts.Load(); got != 0 {
						t.Errorf("%d attempts run after the end", got)
					}
					done <- err
				}()
				synctest.Wait()
				if got := attempts.Load(); got != 1 {
					t.Fatalf("%d attempts run, want 1", got)
				}
				if failure == nil {
					end()
				} else {
					close(who.left)
				}
				if err := <-done; !errors.Is(err, failure) {
					t.Errorf("Watch: %v, want %v", err, failure)
				}
			})
		})
	}
}

// leaving is somebody who is signed in until left is closed.
type leaving struct {
	SignedOut
	source issued
	left   chan struct{}
}

func (l *leaving) Changed() <-chan struct{} { return l.left }

func (l *leaving) Source() httpclient.TokenSource {
	select {
	case <-l.left:
		return nil
	default:
		return &l.source
	}
}
