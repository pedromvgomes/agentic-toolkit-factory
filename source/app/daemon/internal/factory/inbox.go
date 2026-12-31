package factory

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"sync"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"
	"go.vipengele.org/commons/logging"
	"go.vipengele.org/httpclient"

	"github.com/pedromvgomes/agentic-toolkit-factory/source/app/daemon/internal/notify"
)

const (
	inboxPath         = "/api/v1/inbox"
	signalsPath       = "/api/v1/inbox/signals"
	notificationsPath = "/api/v1/notifications/"
	settingsPath      = notificationsPath + "settings"
)

// pace is how often an Inbox does what it repeats.
type pace struct {
	// ping is the time between two pings, and pong how long the answer to one may take.
	ping, pong time.Duration
	// retry is the wait after the first connection that ends. Each further one doubles it, up to maxRetry.
	retry, maxRetry time.Duration
	// clock is the time between two looks at the wall clock, and jump how much more than that has to have
	// passed for the machine to have slept.
	clock, jump time.Duration
}

var usualPace = pace{
	ping: 30 * time.Second, pong: 10 * time.Second,
	retry: time.Second, maxRetry: 5 * time.Minute,
	clock: 5 * time.Second, jump: 10 * time.Second,
}

// Inbox is the server's inbox as notifications need it. It is read as whoever is signed in.
type Inbox struct {
	forward *forwarder
	pace    pace
	now     func() time.Time
	signals chan struct{}
	wakes   chan struct{}
	logger  *logging.Logger
}

func newInbox(forward *forwarder, logger *logging.Logger) *Inbox {
	return &Inbox{
		forward: forward, logger: logger, pace: usualPace, now: time.Now,
		signals: make(chan struct{}, 1), wakes: make(chan struct{}, 1),
	}
}

// Signals returns the channel that receives when the inbox or the notification settings are to be read
// again. It is never closed.
func (i *Inbox) Signals() <-chan struct{} { return i.signals }

func (i *Inbox) signal() { offer(i.signals) }

// offer sends on to, which has a buffer of 1, unless it holds a value already.
func offer(to chan<- struct{}) {
	select {
	case to <- struct{}{}:
	default:
	}
}

// errUnread is what Read returns while a stored sign-in is still to be taken up.
var errUnread = errors.New("the stored sign-in has not been read")

// Read reads the inbox of every repository and the notification settings. It returns
// notify.ErrSignedOut when nobody is signed in, or no longer once the server or Google has answered. A
// stored sign-in that could not be read is another error, since what was handled for it still counts.
func (i *Inbox) Read(ctx context.Context) ([]notify.Item, notify.Settings, error) {
	// Asked before the source: a sign-in taken up between the two calls is then not a sign-out.
	unread := i.forward.signIn.Unread()
	source := i.forward.signIn.Source()
	if source == nil && unread {
		return nil, notify.Settings{}, errUnread
	}
	if source == nil {
		return nil, notify.Settings{}, notify.ErrSignedOut
	}
	var inbox struct {
		Items []notify.Item `json:"items"`
	}
	var settings notify.Settings
	bounded, cancel := context.WithTimeout(ctx, answerTimeout)
	defer cancel()
	err := i.get(bounded, source, inboxPath, &inbox)
	if err == nil {
		err = i.get(bounded, source, settingsPath, &settings)
	}
	if err != nil {
		return nil, notify.Settings{}, err
	}
	return inbox.Items, settings, nil
}

// get decodes the server's answer to GET on path into answer.
func (i *Inbox) get(ctx context.Context, source httpclient.TokenSource, path string, answer any) error {
	client, err := i.forward.directClientOf(source)
	if err != nil {
		return err
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, i.forward.origin.String()+path, nil)
	if err != nil {
		return err
	}
	response, err := client.RoundTrip(request)
	if refused := (*httpclient.TokenRefusedError)(nil); errors.As(err, &refused) && endsGrant(refused) {
		return notify.ErrSignedOut
	}
	if err != nil {
		return err
	}
	defer func() { _ = response.Body.Close() }()
	body, err := io.ReadAll(response.Body)
	if err != nil {
		return err
	}
	if notAllowed(response.StatusCode, body) {
		i.forward.signIn.Forget(ctx, source)
		return notify.ErrSignedOut
	}
	if response.StatusCode != http.StatusOK {
		return fmt.Errorf("GET %s: the server answered %d", path, response.StatusCode)
	}
	if err := json.Unmarshal(body, answer); err != nil {
		return fmt.Errorf("GET %s: %w", path, err)
	}
	return nil
}

// Watch signals until ctx ends: at once when nobody is signed in, when somebody signs in or out, when the
// server says that the inbox changed, when the connection it says so on is made again, after each attempt
// at it that fails, and when the machine wakes. It calls signOut once a sign-in has ended, and returns the
// error signOut returns. It is called once, beside a reader that reads at once. What it started has ended
// when it returns, so nothing is logged after it.
func (i *Inbox) Watch(ctx context.Context, signOut func(context.Context) error) error {
	var running sync.WaitGroup
	defer running.Wait()
	ctx, stop := context.WithCancel(ctx)
	defer stop() // before the wait, which an error of signOut reaches while the caller's ctx goes on
	running.Go(func() { i.watchClock(ctx) })
	for first := true; ctx.Err() == nil; first = false {
		// Taken before the source, so that no change after it is missed.
		changed := i.forward.signIn.Changed()
		source := i.forward.signIn.Source()
		if !first && source == nil {
			if err := signOut(ctx); err != nil {
				return err
			}
		}
		// The reader may have read before a sign-out that Watch started too late to see.
		if !first || source == nil {
			i.signal()
		}
		session, end := context.WithCancel(ctx)
		if source != nil {
			running.Go(func() { i.keepConnected(session, source) })
		}
		select {
		case <-changed:
		case <-ctx.Done():
		}
		end()
	}
	return nil
}

// watchClock sends a wake when the wall clock has moved on by more than the time between two looks at it.
// Timers stand still while the machine sleeps, and a connection from before may be dead.
func (i *Inbox) watchClock(ctx context.Context) {
	ticker := time.NewTicker(i.pace.clock)
	defer ticker.Stop()
	// Round takes the monotonic clock off, which may stand still too.
	last := i.now().Round(0)
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
		now := i.now().Round(0)
		if now.Sub(last) > i.pace.clock+i.pace.jump {
			offer(i.wakes)
		}
		last = now
	}
}

// keepConnected holds a connection as source until ctx ends, and makes it again when it ends. After an
// attempt that cannot connect it signals, so the inbox is read without the connection. It logs the first
// failure of each run of them.
func (i *Inbox) keepConnected(ctx context.Context, source httpclient.TokenSource) {
	type outcome struct {
		lasted bool
		err    error
	}
	wait := i.pace.retry
	failing := false
	for ctx.Err() == nil {
		attempt, end := context.WithCancel(ctx)
		ended := make(chan outcome, 1)
		go func() {
			lasted, err := i.connect(attempt, source)
			ended <- outcome{lasted, err}
		}()
		var woken bool
		select {
		case <-i.wakes:
			woken = true
			end()
			// An error here may be the wake's own doing, so it says nothing of the server.
			if (<-ended).err == nil {
				failing = false
			}
		case o := <-ended:
			if o.lasted {
				wait = i.pace.retry
			}
			switch {
			case o.err == nil:
				failing = false
			case ctx.Err() == nil:
				if !failing {
					i.logger.WarnContext(ctx, "the signal connection to the Factory cannot be made", "error", o.err)
				}
				failing = true
				i.signal()
			}
			timer := time.NewTimer(wait)
			select {
			case <-i.wakes:
				woken = true
			case <-timer.C:
			case <-ctx.Done():
			}
			timer.Stop()
			wait = min(2*wait, i.pace.maxRetry)
		}
		end()
		if woken {
			wait = i.pace.retry
			i.signal() // read even when no connection can be made
		}
	}
}

// connect opens the signal connection as source and signals at once and at each message, until the
// connection or ctx ends. It returns an error when no connection is made. lasted reports whether the
// connection lasted until the answer to a ping: a server that accepts and hangs up at once is not to be
// asked again without a growing wait.
func (i *Inbox) connect(ctx context.Context, source httpclient.TokenSource) (lasted bool, _ error) {
	client, err := i.forward.directClientOf(source)
	if err != nil {
		return false, err
	}
	// The connection ends with the context it was opened with, so a deadline there would end it too.
	ctx, end := context.WithCancel(ctx)
	defer end()
	unanswered := time.AfterFunc(answerTimeout, end)
	conn, response, err := websocket.Dial(ctx, i.forward.origin.String()+signalsPath, &websocket.DialOptions{
		HTTPClient: &http.Client{Transport: client, CheckRedirect: stay},
	})
	unanswered.Stop()
	if err != nil {
		if response != nil && response.Body != nil {
			body, _ := io.ReadAll(response.Body) // what Dial kept of it
			if notAllowed(response.StatusCode, body) {
				i.forward.signIn.Forget(ctx, source)
			}
		}
		return false, err
	}
	defer func() { _ = conn.CloseNow() }()
	i.signal() // what changed while there was no connection

	var answered atomic.Bool
	go func() {
		defer end()
		ticker := time.NewTicker(i.pace.ping)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
			}
			within, cancel := context.WithTimeout(ctx, i.pace.pong)
			err := conn.Ping(within)
			cancel()
			if err != nil {
				return
			}
			answered.Store(true)
		}
	}()
	for {
		if _, _, err := conn.Read(ctx); err != nil {
			return answered.Load(), nil
		}
		i.signal()
	}
}

// stay keeps a client from following a redirect, whose answer it returns instead.
func stay(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
