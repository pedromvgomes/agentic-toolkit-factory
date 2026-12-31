package notify

import (
	"slices"
	"strconv"
	"time"
	_ "time/tzdata" // the time zones on a machine that has none
)

// Item is what a notification needs of the contract's inbox item, whose JSON it decodes.
type Item struct {
	ID          string `json:"id"`
	Type        string `json:"type"`
	TypeLabel   string `json:"typeLabel"`
	Repository  string `json:"repository"`
	Issue       *Ref   `json:"issue"`
	PullRequest *Ref   `json:"pullRequest"`
	Title       string `json:"title"`
	ExecutionID string `json:"executionId"`
}

// Ref is an issue or a pull request on GitHub.
type Ref struct {
	Repository string `json:"repository"`
	Number     int    `json:"number"`
}

// Settings are the contract's notification settings, whose JSON they decode.
type Settings struct {
	Kinds []Kind `json:"kinds"`
	// QuietHours is nil when there are none.
	QuietHours *QuietHours `json:"quietHours"`
}

// Kind is a kind of inbox item that notifies while it is enabled.
type Kind struct {
	Kind    string `json:"kind"`
	Enabled bool   `json:"enabled"`
}

// QuietHours are the times of day, as hh:mm in an IANA time zone, between which nothing is shown.
type QuietHours struct {
	From     string `json:"from"`
	To       string `json:"to"`
	TimeZone string `json:"timeZone"`
}

// reference returns owner/repo#N, or only the repository of an item with no issue or pull request.
func (i Item) reference() string {
	for _, ref := range []*Ref{i.Issue, i.PullRequest} {
		if ref != nil {
			return ref.Repository + "#" + strconv.Itoa(ref.Number)
		}
	}
	return i.Repository
}

// route returns the page's address that shows the item, as entryOf in ui/src/window/counts.ts maps it,
// and /floor for a type the daemon does not know.
func (i Item) route() string {
	switch i.Type {
	case "decision_to_make":
		switch {
		case i.Issue == nil:
			return "/new-work"
		case i.ExecutionID != "":
			return "/detailing"
		}
		return "/stopped-items"
	case "plan_to_approve", "mock_to_check":
		if i.Issue == nil {
			return "/new-work"
		}
		return "/detailing"
	case "feature_to_detail":
		return "/detailing"
	case "stopped_item":
		return "/stopped-items"
	case "item_to_queue":
		return "/backlog"
	case "pr_to_settle":
		return "/pull-requests"
	case "pr_to_merge":
		return "/merge"
	}
	return "/floor"
}

// kind returns the kind of notification the item is of, or nothing for one of no kind.
func (i Item) kind() string {
	switch {
	case i.ExecutionID != "":
		return "session_questions"
	case i.Type == "stopped_item":
		return "stopped_items"
	case i.Type == "pr_to_settle":
		return "pull_requests"
	case i.Type == "pr_to_merge":
		return "ready_to_merge"
	}
	return ""
}

// notifies reports whether the kind of item is not turned off.
func (s Settings) notifies(item Item) bool {
	return !slices.Contains(s.Kinds, Kind{Kind: item.kind()})
}

// contain reports whether now is in the quiet hours, from included and to not. Hours that start and end
// at the same time are none. An unknown time zone is read as the machine's.
func (q *QuietHours) contain(now time.Time) bool {
	if q == nil {
		return false
	}
	zone, err := time.LoadLocation(q.TimeZone)
	if err != nil {
		zone = time.Local
	}
	// hh:mm sorts as text.
	at := now.In(zone).Format("15:04")
	if q.From <= q.To {
		return q.From <= at && at < q.To
	}
	return at >= q.From || at < q.To
}
