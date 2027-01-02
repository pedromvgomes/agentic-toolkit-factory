package mock

import "time"

// Item is an inbox item of the contract, one thing that needs the maintainer.
type Item struct {
	ID           string    `json:"id"`
	Type         string    `json:"type"`
	TypeLabel    string    `json:"typeLabel"`
	State        string    `json:"state"`
	Repository   string    `json:"repository"`
	Issue        *Ref      `json:"issue,omitempty"`
	PullRequest  *Ref      `json:"pullRequest,omitempty"`
	HeadCommit   string    `json:"headCommit,omitempty"`
	Title        string    `json:"title"`
	Headline     string    `json:"headline,omitempty"`
	Reason       string    `json:"reason"`
	Risk         *Risk     `json:"risk,omitempty"`
	Since        time.Time `json:"since"`
	HoldsUpItems int       `json:"holdsUpItems"`
	ExecutionID  string    `json:"executionId,omitempty"`
	Actions      []Action  `json:"actions"`
}

// Risk is the merge gate's assessment of a pull request.
type Risk struct {
	Level  string `json:"level"`
	Reason string `json:"reason"`
}

// Station is a station of the summary and the work that stands at it.
type Station struct {
	Station string  `json:"station"`
	Count   int     `json:"count"`
	Crates  []Crate `json:"crates"`
}

// Crate is one piece of work at a Station.
type Crate struct {
	State       string `json:"state"`
	Repository  string `json:"repository"`
	Title       string `json:"title"`
	Issue       *Ref   `json:"issue,omitempty"`
	PullRequest *Ref   `json:"pullRequest,omitempty"`
	ExecutionID string `json:"executionId,omitempty"`
}

// Ref is an issue or a pull request on GitHub.
type Ref struct {
	Repository string `json:"repository"`
	Number     int    `json:"number"`
	URL        string `json:"url"`
}

// names reports whether r and other are the same issue or pull request, whatever their URLs.
func (r Ref) names(other Ref) bool {
	return r.Repository == other.Repository && r.Number == other.Number
}

// Action is what can be done about an Item from the list.
type Action struct {
	Kind    string `json:"kind"`
	Label   string `json:"label"`
	Confirm bool   `json:"confirm"`
}

// Settings are the notification settings of the contract.
type Settings struct {
	Kinds []NotificationKind `json:"kinds"`
	// QuietHours is nil when there are none.
	QuietHours *QuietHours `json:"quietHours,omitempty"`
}

// NotificationKind is a kind of inbox item that notifies while it is enabled.
type NotificationKind struct {
	Kind    string `json:"kind"`
	Label   string `json:"label"`
	Enabled bool   `json:"enabled"`
}

// QuietHours are the times of day, as hh:mm in an IANA time zone, between which nothing is shown.
type QuietHours struct {
	From     string `json:"from"`
	To       string `json:"to"`
	TimeZone string `json:"timeZone"`
}

const (
	toolkit = "pedromvgomes/agentic-toolkit"
	factory = "pedromvgomes/agentic-toolkit-factory"
)

// arrivedAt is when the cases say GitHub was read, the present of the mock data.
var arrivedAt = time.Date(2026, time.December, 14, 9, 26, 0, 0, time.UTC)

// arrivals are the made-up items that can be added to the inbox, in turn and without an ID: one of
// each kind of notification, and one of no kind.
var arrivals = []Item{
	{
		Type: "decision_to_make", TypeLabel: "Decision to make", State: "waiting", Repository: toolkit,
		Issue: &Ref{Repository: toolkit, Number: 402, URL: "https://github.com/" + toolkit + "/issues/402"},
		Title: "Should a render keep the order of the manifest?", Reason: "session is waiting", Since: arrivedAt,
		ExecutionID: "exec-402", Actions: []Action{{Kind: "answer", Label: "Answer"}},
	},
	{
		Type: "pr_to_merge", TypeLabel: "PR to merge", State: "ready", Repository: factory,
		PullRequest: &Ref{Repository: factory, Number: 71, URL: "https://github.com/" + factory + "/pull/71"},
		HeadCommit:  "71b2e471b2e471b2e471b2e471b2e471b2e471b2",
		Title:       "Bump checkout from 5.0.0 to 5.1.0", Reason: "all green", Since: arrivedAt,
		Actions: []Action{{Kind: "merge", Label: "Merge", Confirm: true}},
	},
	{
		Type: "stopped_item", TypeLabel: "Stopped item", State: "stopped", Repository: toolkit,
		Issue: &Ref{Repository: toolkit, Number: 394, URL: "https://github.com/" + toolkit + "/issues/394"},
		Title: "The tests failed three times in a row", Reason: "retry cap reached", Since: arrivedAt,
		Actions: []Action{{Kind: "look", Label: "Look"}, {Kind: "queue", Label: "Queue again", Confirm: true}},
	},
	{
		Type: "pr_to_settle", TypeLabel: "PR to settle", State: "waiting", Repository: factory,
		PullRequest: &Ref{Repository: factory, Number: 72, URL: "https://github.com/" + factory + "/pull/72"},
		HeadCommit:  "72c3f572c3f572c3f572c3f572c3f572c3f572c3",
		Title:       "Queue an Execution once its Predecessors are done", Reason: "2 findings to answer", Since: arrivedAt,
		HoldsUpItems: 1, Actions: []Action{{Kind: "settle", Label: "Settle"}},
	},
	{
		Type: "item_to_queue", TypeLabel: "Item to queue", State: "waiting", Repository: toolkit,
		Issue: &Ref{Repository: toolkit, Number: 395, URL: "https://github.com/" + toolkit + "/issues/395"},
		Title: "List the critical files of a repository", Reason: "detailed and not queued", Since: arrivedAt,
		Actions: []Action{{Kind: "read", Label: "Read"}, {Kind: "queue", Label: "Queue", Confirm: true}},
	},
}
