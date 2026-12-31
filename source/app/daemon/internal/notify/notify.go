// Package notify decides which inbox items notify, and writes what the app is to show as events, one
// JSON object on each line:
//
//	{"event":"count","count":18}
//	{"event":"notify","id":"…","typeLabel":"…","title":"…","reference":"owner/repo#1","route":"/merge"}
//	{"event":"summary","count":5}
//	{"event":"remove","id":"…"}
//
// count is how many items the inbox has, and is written when it changes and after the first read. At 0
// nothing waits, so no notification, a summary included, is to be left showing.
package notify

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"maps"
	"slices"
	"sync"
	"time"

	"go.vipengele.org/commons/logging"
)

// mostAtOnce is how many new items notify one by one. More of them give one summary.
const mostAtOnce = 3

// ErrSignedOut is what a Read returns while nobody is signed in.
var ErrSignedOut = errors.New("nobody is signed in")

// Read reads every item of the inbox, narrowed to no repository, and the notification settings.
type Read func(context.Context) ([]Item, Settings, error)

// Notifier writes the events of one inbox. An item notifies once for as long as it waits: what became of
// its id is kept until the inbox no longer has it, so an item that comes back is new. It is safe for
// concurrent use.
type Notifier struct {
	out    *json.Encoder
	store  store
	logger *logging.Logger

	mu sync.Mutex
	// items is what became of each id that waits, or nil before the first inbox, which is silent.
	items map[string]fate
	// unsaved is whether the store lacks a change of items.
	unsaved bool
	// count is the last one written, or -1.
	count int
	// quiet is the quiet hours last read.
	quiet *QuietHours
	// session changes at each SignOut, so that a read of an earlier session is known.
	session int
}

// New returns a Notifier that writes its events to out. It keeps what it has handled in the file at
// path, or only in memory when path is empty. A file that cannot be read counts as none.
func New(path string, out io.Writer, logger *logging.Logger) *Notifier {
	n := &Notifier{out: json.NewEncoder(out), store: store(path), logger: logger, count: -1}
	items, err := n.store.load()
	if err != nil {
		logger.WarnContext(context.Background(), "the handled notifications cannot be read", "error", err)
	}
	n.items = items
	return n
}

// Run reads the inbox at once, after each signal, and when quiet hours that held an item end, until ctx
// ends or an event cannot be written. A read that fails is repeated within a minute. Reads follow one
// another, never overlapping, so an older inbox cannot arrive after a newer one. signals must hold one
// signal that is sent during a read, and must not be closed. Run is called once.
func (n *Notifier) Run(ctx context.Context, signals <-chan struct{}, read Read) error {
	failing := false
	for {
		session := n.currentSession()
		items, settings, err := read(ctx)
		if ctx.Err() != nil {
			return nil //nolint:nilerr // the end of ctx is how Run is stopped
		}
		switch {
		case errors.Is(err, ErrSignedOut):
			failing = false
			if err := n.SignOut(ctx); err != nil {
				return err
			}
		case err != nil:
			if !failing {
				n.logger.WarnContext(ctx, "the inbox cannot be read for notifications", "error", err)
			}
			failing = true
		default:
			failing = false
			if err := n.apply(ctx, session, items, settings); err != nil {
				return err
			}
		}
		if !n.wait(ctx, signals, failing) {
			return nil
		}
	}
}

// wait returns true when the inbox is to be read again, and false when ctx ends.
func (n *Notifier) wait(ctx context.Context, signals <-chan struct{}, failing bool) bool {
	for {
		// Quiet hours end on a full minute. A longer timer would run late by the time the machine slept.
		now := time.Now()
		minute := time.NewTimer(now.Truncate(time.Minute).Add(time.Minute).Sub(now))
		select {
		case <-ctx.Done():
			minute.Stop()
			return false
		case <-signals:
			minute.Stop()
			return true
		case <-minute.C:
			if failing || n.summaryDue() {
				return true
			}
		}
	}
}

// SignOut clears the count and what was shown, and forgets every handled item, so that the next inbox is
// silent. It is called once no Read that starts can return the inbox of the session that ended. What a
// Read that already runs returns is dropped. It fails when an event cannot be written.
func (n *Notifier) SignOut(ctx context.Context) error {
	n.mu.Lock()
	defer n.mu.Unlock()
	n.session++
	shown := n.items
	n.items, n.unsaved, n.quiet = nil, false, nil
	if err := n.store.remove(); err != nil {
		n.logger.ErrorContext(ctx, "the handled notifications cannot be removed", "error", err)
	}
	if err := n.writeCount(0); err != nil {
		return err
	}
	for _, id := range slices.Sorted(maps.Keys(shown)) {
		if shown[id] == notified {
			if err := n.out.Encode(removeEvent{"remove", id}); err != nil {
				return err
			}
		}
	}
	return nil
}

func (n *Notifier) currentSession() int {
	n.mu.Lock()
	defer n.mu.Unlock()
	return n.session
}

// summaryDue reports whether quiet hours held an item and are over.
func (n *Notifier) summaryDue() bool {
	n.mu.Lock()
	defer n.mu.Unlock()
	return !n.quiet.contain(time.Now()) && slices.Contains(slices.Collect(maps.Values(n.items)), held)
}

// apply writes the events that inbox, read in session, gives.
func (n *Notifier) apply(ctx context.Context, session int, inbox []Item, settings Settings) error {
	n.mu.Lock()
	defer n.mu.Unlock()
	if session != n.session {
		return nil
	}
	n.quiet = settings.QuietHours
	quiet := n.quiet.contain(time.Now())
	first := n.items == nil
	if first {
		n.items, n.unsaved = map[string]fate{}, true
	}

	waiting := map[string]bool{}
	var fresh []Item
	summed := 0
	for _, item := range inbox {
		waiting[item.ID] = true
		was, known := n.items[item.ID]
		switch {
		case !known && (first || !settings.notifies(item)):
			n.set(item.ID, silent)
		case !known && quiet:
			n.set(item.ID, held)
		case !known:
			n.set(item.ID, notified)
			fresh = append(fresh, item)
		case was == held && !quiet && settings.notifies(item):
			n.set(item.ID, silent)
			summed++
		}
	}
	if len(fresh) > mostAtOnce {
		for _, item := range fresh {
			n.set(item.ID, silent)
		}
		summed += len(fresh)
		fresh = nil
	}

	if err := n.writeCount(len(inbox)); err != nil {
		return err
	}
	for _, id := range slices.Sorted(maps.Keys(n.items)) {
		switch {
		case !waiting[id]:
			if n.items[id] == notified {
				if err := n.out.Encode(removeEvent{"remove", id}); err != nil {
					return err
				}
			}
			delete(n.items, id)
			n.unsaved = true
		case n.items[id] == held && !quiet:
			n.set(id, silent) // its kind is off
		}
	}
	// Saved before anything is shown: an end in between loses a notification, and never repeats one.
	if n.unsaved {
		if err := n.store.save(n.items); err != nil {
			n.logger.ErrorContext(ctx, "the handled notifications cannot be kept", "error", err)
		} else {
			n.unsaved = false
		}
	}
	if summed > 0 {
		if err := n.out.Encode(countEvent{"summary", summed}); err != nil {
			return err
		}
	}
	for _, item := range fresh {
		if err := n.out.Encode(notifyEvent{
			"notify", item.ID, item.TypeLabel, item.Title, item.reference(), item.route(),
		}); err != nil {
			return err
		}
	}
	return nil
}

func (n *Notifier) set(id string, to fate) {
	n.items[id] = to
	n.unsaved = true
}

func (n *Notifier) writeCount(count int) error {
	if count == n.count {
		return nil
	}
	n.count = count
	return n.out.Encode(countEvent{"count", count})
}

type countEvent struct {
	Event string `json:"event"`
	Count int    `json:"count"`
}

type notifyEvent struct {
	Event     string `json:"event"`
	ID        string `json:"id"`
	TypeLabel string `json:"typeLabel"`
	Title     string `json:"title"`
	Reference string `json:"reference"`
	Route     string `json:"route"`
}

type removeEvent struct {
	Event string `json:"event"`
	ID    string `json:"id"`
}
