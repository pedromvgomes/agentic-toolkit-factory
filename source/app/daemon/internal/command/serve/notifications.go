package serve

import (
	"context"
	"errors"
	"io"

	"go.vipengele.org/commons/logging"

	"github.com/pedromvgomes/agentic-toolkit-factory/source/app/daemon/internal/factory"
	"github.com/pedromvgomes/agentic-toolkit-factory/source/app/daemon/internal/mock"
	"github.com/pedromvgomes/agentic-toolkit-factory/source/app/daemon/internal/notify"
)

// feed is where a mode's notifications come from.
type feed struct {
	// handled is the file that keeps what became of each item, or empty to keep it in memory.
	handled string
	// signals receives when read is to be called again.
	signals <-chan struct{}
	read    notify.Read
	// watch sends the signals until its context ends, and calls signOut when a sign-in has ended. It is nil
	// when the signals come by themselves.
	watch func(ctx context.Context, signOut func(context.Context) error) error
}

// run writes the events of f to out until ctx ends. It fails when one cannot be written.
func (f feed) run(ctx context.Context, out io.Writer, logger *logging.Logger) error {
	ctx, end := context.WithCancel(ctx)
	defer end()
	notifier := notify.New(f.handled, out, logger)
	watched := make(chan error, 1)
	go func() {
		var err error
		if f.watch != nil {
			err = f.watch(ctx, notifier.SignOut)
		}
		if err != nil {
			end()
		}
		watched <- err
	}()
	err := notifier.Run(ctx, f.signals, f.read)
	end()
	return errors.Join(err, <-watched)
}

// factoryFeed returns the feed of the server's inbox.
func factoryFeed(inbox *factory.Inbox, handled string) feed {
	return feed{handled: handled, signals: inbox.Signals(), read: inbox.Read, watch: inbox.Watch}
}

// mockFeed returns the feed of m, which stores nothing. It lasts until the daemon ends.
func mockFeed(m *mock.Mock) feed {
	changes, _ := m.Subscribe()
	return feed{signals: changes, read: func(context.Context) ([]notify.Item, notify.Settings, error) {
		return itemsOf(m.Inbox()), settingsOf(m.Settings()), nil
	}}
}

func itemsOf(inbox []mock.Item) []notify.Item {
	items := make([]notify.Item, 0, len(inbox))
	for _, item := range inbox {
		items = append(items, notify.Item{
			ID: item.ID, Type: item.Type, TypeLabel: item.TypeLabel, Repository: item.Repository,
			Issue: refOf(item.Issue), PullRequest: refOf(item.PullRequest),
			Title: item.Title, ExecutionID: item.ExecutionID,
		})
	}
	return items
}

func refOf(ref *mock.Ref) *notify.Ref {
	if ref == nil {
		return nil
	}
	return &notify.Ref{Repository: ref.Repository, Number: ref.Number}
}

func settingsOf(settings mock.Settings) notify.Settings {
	var converted notify.Settings
	for _, kind := range settings.Kinds {
		converted.Kinds = append(converted.Kinds, notify.Kind{Kind: kind.Kind, Enabled: kind.Enabled})
	}
	if hours := settings.QuietHours; hours != nil {
		converted.QuietHours = &notify.QuietHours{From: hours.From, To: hours.To, TimeZone: hours.TimeZone}
	}
	return converted
}
