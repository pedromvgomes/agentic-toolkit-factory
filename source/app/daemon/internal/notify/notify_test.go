package notify

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"go.vipengele.org/commons/logging"
)

// bench runs a Notifier on the fake clock of a synctest bubble, which starts at midnight UTC.
type bench struct {
	t        *testing.T
	path     string
	out, log *bytes.Buffer
	signals  chan struct{}
	inbox    []Item
	settings Settings
	err      error
	reads    int
	// gate, when set, holds a read that has taken its answer until it receives.
	gate chan struct{}
	// mu orders what the test sets before a sleep with the read that the fake clock starts.
	mu sync.Mutex

	notifier *Notifier
	stop     func()
}

func (b *bench) read(context.Context) ([]Item, Settings, error) {
	b.mu.Lock()
	b.reads++
	inbox, settings, err := b.inbox, b.settings, b.err
	b.mu.Unlock()
	if b.gate != nil {
		<-b.gate
	}
	return inbox, settings, err
}

// start starts the daemon anew, and with it Run.
func (b *bench) start() {
	b.t.Helper()
	b.out, b.log = &bytes.Buffer{}, &bytes.Buffer{}
	b.signals = make(chan struct{}, 1)
	b.notifier = New(b.path, b.out, logTo(b.log))
	ctx, cancel := context.WithCancel(b.t.Context())
	done := make(chan error, 1)
	go func() { done <- b.notifier.Run(ctx, b.signals, b.read) }()
	b.stop = func() {
		cancel()
		if err := <-done; err != nil {
			b.t.Errorf("Run: %v", err)
		}
	}
	synctest.Wait()
}

func (b *bench) restart() {
	b.t.Helper()
	b.stop()
	b.start()
}

// logTo returns a logger that writes to log.
func logTo(log *bytes.Buffer) *logging.Logger {
	return logging.Wrap(slog.NewTextHandler(log, nil), logging.HandlerOptions{})
}

// logged checks that log holds only records of messages, one of each in their order.
func logged(t *testing.T, log *bytes.Buffer, messages ...string) {
	t.Helper()
	lines := slices.Collect(strings.Lines(log.String()))
	if !slices.EqualFunc(lines, messages, strings.Contains) {
		t.Errorf("log %q, want %q", lines, messages)
	}
}

const (
	unloaded  = "the handled notifications cannot be read"
	unkept    = "the handled notifications cannot be kept"
	unremoved = "the handled notifications cannot be removed"
	unread    = "the inbox cannot be read for notifications"
)

// signal sets the inbox to the items of ids and signals it.
func (b *bench) signal(ids ...string) {
	b.t.Helper()
	b.inbox = items(ids...)
	b.wake()
}

func (b *bench) wake() {
	select {
	case b.signals <- struct{}{}:
	default:
	}
	synctest.Wait()
}

// sleep moves the clock on.
func (b *bench) sleep(d time.Duration) {
	b.mu.Lock()
	b.mu.Unlock() //nolint:staticcheck // the empty section is what orders the reads after it
	time.Sleep(d)
}

// want checks the events since the last call, each in short, such as "count 2" or "notify a".
func (b *bench) want(events ...string) {
	b.t.Helper()
	synctest.Wait()
	var got []string
	for line := range strings.Lines(b.out.String()) {
		line = strings.NewReplacer(`{"event":"`, "", `","count":`, " ", `","id":"`, " ").Replace(line)
		got = append(got, strings.TrimRight(strings.SplitN(line, `"`, 2)[0], "}\n"))
	}
	b.out.Reset()
	if !reflect.DeepEqual(got, events) {
		b.t.Errorf("events %q, want %q", got, events)
	}
}

// items returns an item to queue, which is of no kind, for each id.
func items(ids ...string) []Item {
	made := []Item{}
	for _, id := range ids {
		made = append(made, Item{ID: id, Type: "item_to_queue", TypeLabel: "Item to queue", Repository: "o/r", Title: id})
	}
	return made
}

// run runs test with a started bench whose inbox is a first, silent "old", and which keeps a file.
func run(t *testing.T, test func(b *bench)) {
	t.Helper()
	path := filepath.Join(t.TempDir(), "notifications.json")
	synctest.Test(t, func(t *testing.T) {
		b := &bench{t: t, path: path, inbox: items("old")}
		b.start()
		defer func() { b.stop() }()
		b.want("count 1")
		test(b)
	})
}

func night() *QuietHours { return &QuietHours{From: "22:00", To: "08:00", TimeZone: "UTC"} }

func TestAnEventIsOneLineOfJSON(t *testing.T) {
	run(t, func(b *bench) {
		b.inbox = append(b.inbox, Item{
			ID: "a", Type: "pr_to_merge", TypeLabel: "PR to merge", Repository: "o/r",
			PullRequest: &Ref{"o/r", 7}, Title: "two\nlines",
		})
		b.wake()
		b.inbox = nil
		b.wake()
		want := `{"event":"count","count":2}
{"event":"notify","id":"a","typeLabel":"PR to merge","title":"two\nlines","reference":"o/r#7","route":"/merge"}
{"event":"count","count":0}
{"event":"remove","id":"a"}
`
		if got := b.out.String(); got != want {
			b.t.Errorf("events:\n%swant:\n%s", got, want)
		}
	})
}

func TestAnItemNotifiesOnceAndIsRemovedOnce(t *testing.T) {
	run(t, func(b *bench) {
		b.signal("old", "a")
		b.want("count 2", "notify a")
		b.signal("old", "a")
		b.want()
		b.signal("a")
		b.want("count 1")
		b.signal()
		b.want("count 0", "remove a")
		b.inbox = items("a", "old")
		b.restart()
		b.want("count 2", "notify a", "notify old")
	})
}

func TestARestartKeepsWhatWasHandled(t *testing.T) {
	run(t, func(b *bench) {
		b.signal("old", "a", "b")
		b.want("count 3", "notify a", "notify b")
		b.inbox = items("old", "b", "c")
		b.restart()
		b.want("count 3", "remove a", "notify c")
		b.restart()
		b.want("count 3")
	})
}

func TestAnEmptyFirstInboxIsAFirstRun(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		b := &bench{t: t, path: filepath.Join(t.TempDir(), "notifications.json")}
		b.start()
		defer func() { b.stop() }()
		b.want("count 0")
		b.inbox = items("a")
		b.restart()
		b.want("count 1", "notify a")
	})
}

func TestWithoutAFileEveryStartIsSilent(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		b := &bench{t: t, inbox: items("old")}
		b.start()
		defer func() { b.stop() }()
		b.want("count 1")
		b.signal("old", "a")
		b.want("count 2", "notify a")
		b.inbox = items("old", "a", "b")
		b.restart()
		b.want("count 3")
	})
}

func TestADamagedFileIsAFirstRun(t *testing.T) {
	run(t, func(b *bench) {
		if err := os.WriteFile(b.path, []byte(`{"old":`), 0o600); err != nil {
			b.t.Fatal(err)
		}
		b.inbox = items("old", "a")
		b.restart()
		b.want("count 2")
		logged(b.t, b.log, unloaded)
		b.inbox = items("old", "a", "b")
		b.restart()
		b.want("count 3", "notify b")
		logged(b.t, b.log)
	})
}

func TestMoreThanThreeAtOnceGiveOneSummary(t *testing.T) {
	run(t, func(b *bench) {
		b.signal("old", "a", "b", "c")
		b.want("count 4", "notify a", "notify b", "notify c")
		b.signal("old", "d", "e", "f", "g")
		b.want("count 5", "remove a", "remove b", "remove c", "summary 4")
		b.signal("old")
		b.want("count 1")
	})
}

func TestAKindThatIsOffIsCountedAndNeverNotifies(t *testing.T) {
	run(t, func(b *bench) {
		b.settings.Kinds = []Kind{{"ready_to_merge", false}, {"stopped_items", true}}
		b.inbox = append(b.inbox, Item{ID: "merge", Type: "pr_to_merge"}, Item{ID: "stopped", Type: "stopped_item"},
			Item{ID: "of an unlisted kind", Type: "pr_to_settle"})
		b.wake()
		b.want("count 4", "notify stopped", "notify of an unlisted kind")
		b.settings.Kinds = nil
		b.wake()
		b.want()
	})
}

func TestQuietHoursEndWithOneSummaryOfWhatStillWaits(t *testing.T) {
	run(t, func(b *bench) {
		b.signal("old", "shown")
		b.want("count 2", "notify shown")
		b.settings.QuietHours = night()
		b.signal("old", "a", "b", "gone")
		b.want("count 4", "remove shown")
		b.signal("old", "a", "b")
		b.want("count 3")
		b.sleep(8*time.Hour - time.Second)
		b.want()
		b.sleep(time.Second)
		b.want("summary 2")
		reads := b.reads
		b.sleep(13 * time.Hour)
		b.want()
		if b.reads != reads {
			b.t.Errorf("%d reads after the summary", b.reads-reads)
		}
		b.signal("old", "a", "b", "c")
		b.want("count 4", "notify c")
	})
}

func TestQuietHoursWithNothingLeftEndSilently(t *testing.T) {
	run(t, func(b *bench) {
		b.settings.QuietHours = night()
		b.signal("old", "a")
		b.signal("old")
		b.want("count 2", "count 1")
		b.sleep(9 * time.Hour)
		b.want()
	})
}

func TestAKindTurnedOffInQuietHoursIsNotInTheSummary(t *testing.T) {
	run(t, func(b *bench) {
		b.settings.QuietHours = night()
		b.inbox = append(b.inbox, Item{ID: "merge", Type: "pr_to_merge"})
		b.wake()
		b.want("count 2")
		b.settings.Kinds = []Kind{{"ready_to_merge", false}}
		b.sleep(9 * time.Hour)
		b.want()
	})
}

func TestQuietHoursThatAreClearedOrMovedEndThen(t *testing.T) {
	run(t, func(b *bench) {
		b.settings.QuietHours = night()
		b.signal("old", "a")
		b.want("count 2")
		b.settings.QuietHours = &QuietHours{From: "22:00", To: "09:00", TimeZone: "UTC"}
		b.sleep(8*time.Hour + 30*time.Minute)
		b.want()
		b.settings.QuietHours = nil
		b.wake()
		b.want("summary 1")
	})
}

func TestQuietHoursOutlastARestart(t *testing.T) {
	run(t, func(b *bench) {
		b.settings.QuietHours = night()
		b.signal("old", "a")
		b.want("count 2")
		b.restart()
		b.want("count 2")
		b.stop()
		b.sleep(10 * time.Hour)
		b.inbox = items("old", "a", "b")
		b.start()
		b.want("count 3", "summary 1", "notify b")
	})
}

func TestTheEndOfQuietHoursAndManyNewItemsShareOneSummary(t *testing.T) {
	run(t, func(b *bench) {
		b.settings.QuietHours = night()
		b.signal("old", "a")
		b.want("count 2")
		b.inbox = items("old", "a", "b", "c", "d", "e")
		b.sleep(8 * time.Hour)
		b.want("count 6", "summary 5")
	})
}

func TestTheSummaryWaitsForTheInboxToBeReadable(t *testing.T) {
	run(t, func(b *bench) {
		b.settings.QuietHours = night()
		b.signal("old", "a")
		b.want("count 2")
		b.err = errors.New("offline")
		b.sleep(9 * time.Hour)
		b.want()
		b.err = nil
		b.sleep(time.Minute)
		b.want("summary 1")
	})
}

func TestAFailedReadChangesNothingAndIsRepeated(t *testing.T) {
	run(t, func(b *bench) {
		b.signal("old", "a")
		b.want("count 2", "notify a")
		b.err = errors.New("offline")
		b.signal()
		b.want()
		b.err = nil
		b.inbox = items("old", "a", "b")
		b.sleep(time.Minute)
		b.want("count 3", "notify b")
	})
}

func TestEachRunOfFailedReadsIsLoggedOnce(t *testing.T) {
	run(t, func(b *bench) {
		b.err = errors.New("offline")
		b.wake()
		b.wake()
		logged(b.t, b.log, unread)
		b.err = nil
		b.wake()
		b.err = errors.New("offline")
		b.wake()
		logged(b.t, b.log, unread, unread)
	})
}

func TestNothingIsReadAfterTheEnd(t *testing.T) {
	run(t, func(b *bench) {
		b.stop()
		if b.reads != 1 {
			b.t.Errorf("%d reads, want only the first", b.reads)
		}
		b.start()
	})
}

// A signal during a read is a change that its answer may lack.
func TestReadsDoNotOverlapAndASignalDuringOneReadsAgain(t *testing.T) {
	run(t, func(b *bench) {
		b.gate = make(chan struct{})
		b.signal("old", "a")
		b.signal("old", "a", "b")
		b.signal("old", "b")
		if b.reads != 2 {
			b.t.Fatalf("%d reads started, want the first and the one that is held", b.reads)
		}
		b.want()
		b.gate <- struct{}{}
		b.want("count 2", "notify a")
		b.gate <- struct{}{}
		b.want("remove a", "notify b")
		b.gate = nil
	})
}

func TestSignOutClearsAndForgets(t *testing.T) {
	run(t, func(b *bench) {
		b.signal("old", "a", "b")
		b.want("count 3", "notify a", "notify b")
		b.err = ErrSignedOut
		if err := b.notifier.SignOut(b.t.Context()); err != nil {
			b.t.Fatal(err)
		}
		b.want("count 0", "remove a", "remove b")
		if _, err := os.Stat(b.path); !errors.Is(err, os.ErrNotExist) {
			b.t.Errorf("the file is still there: %v", err)
		}
		b.wake()
		b.want()
		b.err = nil
		b.signal("of another account")
		b.want("count 1")
		b.signal("of another account", "new")
		b.want("count 2", "notify new")
	})
}

func TestASignOutThatCannotForgetIsLogged(t *testing.T) {
	path := filepath.Join(t.TempDir(), "notifications.json")
	var log bytes.Buffer
	n := New(path, &bytes.Buffer{}, logTo(&log))
	if err := n.SignOut(t.Context()); err != nil {
		t.Fatal(err)
	}
	logged(t, &log)
	// A folder that holds something is not removed as a file is.
	if err := os.MkdirAll(filepath.Join(path, "something"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := n.SignOut(t.Context()); err != nil {
		t.Fatal(err)
	}
	logged(t, &log, unremoved)
}

func TestAReadThatOutlastsItsSessionIsDropped(t *testing.T) {
	run(t, func(b *bench) {
		b.gate = make(chan struct{})
		b.signal("old", "a")
		if err := b.notifier.SignOut(b.t.Context()); err != nil {
			b.t.Fatal(err)
		}
		b.want("count 0")
		b.gate <- struct{}{}
		b.gate = nil
		b.want()
		if _, err := os.Stat(b.path); !errors.Is(err, os.ErrNotExist) {
			b.t.Errorf("the dropped read left a file: %v", err)
		}
	})
}

func TestAStartThatIsSignedOutClearsWhatAnEarlierOneShowed(t *testing.T) {
	run(t, func(b *bench) {
		b.signal("old", "a")
		b.want("count 2", "notify a")
		b.err = ErrSignedOut
		b.restart()
		b.want("count 0", "remove a")
	})
}

// An end of the daemon between the two would otherwise notify again at the next start.
func TestAnItemIsKeptBeforeItIsShown(t *testing.T) {
	path := filepath.Join(t.TempDir(), "notifications.json")
	first := New(path, &bytes.Buffer{}, logging.Discard())
	if err := first.apply(t.Context(), 0, nil, Settings{}); err != nil {
		t.Fatal(err)
	}
	ended := errors.New("ended")
	second := New(path, failOn{"notify", ended}, logging.Discard())
	if err := second.apply(t.Context(), 0, items("a"), Settings{}); !errors.Is(err, ended) {
		t.Fatalf("apply: %v", err)
	}
	var out bytes.Buffer
	third := New(path, &out, logging.Discard())
	if err := third.apply(t.Context(), 0, items("a"), Settings{}); err != nil {
		t.Fatal(err)
	}
	if got, want := out.String(), fmt.Sprintln(`{"event":"count","count":1}`); got != want {
		t.Errorf("events %q, want %q", got, want)
	}
}

func TestAFileThatCannotBeKeptIsWrittenLater(t *testing.T) {
	path := filepath.Join(t.TempDir(), "absent", "notifications.json")
	var log bytes.Buffer
	n := New(path, &bytes.Buffer{}, logTo(&log))
	if err := n.apply(t.Context(), 0, items("a"), Settings{}); err != nil {
		t.Fatal(err)
	}
	logged(t, &log, unkept)
	if err := os.Mkdir(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := n.apply(t.Context(), 0, items("a"), Settings{}); err != nil {
		t.Fatal(err)
	}
	if kept, err := store(path).load(); err != nil || kept["a"] != silent {
		t.Errorf("kept %v, %v", kept, err)
	}
}

func TestRunEndsWhenAnEventCannotBeWritten(t *testing.T) {
	ended := errors.New("ended")
	n := New("", failOn{"count", ended}, logging.Discard())
	err := n.Run(t.Context(), nil, func(context.Context) ([]Item, Settings, error) { return nil, Settings{}, nil })
	if !errors.Is(err, ended) {
		t.Errorf("Run: %v", err)
	}
}

// failOn is an output that fails at the first event of a name.
type failOn struct {
	event string
	err   error
}

func (f failOn) Write(line []byte) (int, error) {
	if bytes.HasPrefix(line, []byte(`{"event":"`+f.event)) {
		return 0, f.err
	}
	return len(line), nil
}
