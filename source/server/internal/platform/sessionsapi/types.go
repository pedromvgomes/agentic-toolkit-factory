package sessionsapi

import "time"

// Type is the kind of work of a session.
type Type string

// The types of session.
const (
	Planning     Type = "planning"
	Detailing    Type = "detailing"
	Implementing Type = "implementing"
	Fixing       Type = "fixing"
	Reviewing    Type = "reviewing"
)

// Status is where a session stands.
type Status string

// The statuses of a session.
const (
	Queued    Status = "queued"
	Running   Status = "running"
	Waiting   Status = "waiting"
	Paused    Status = "paused"
	Succeeded Status = "succeeded"
	Failed    Status = "failed"
	Blocked   Status = "blocked"
	Lost      Status = "lost"
	Cancelled Status = "cancelled"
)

// IssueRef is a Feature or a Backlog item.
type IssueRef struct {
	Repository string `json:"repository"`
	Number     int    `json:"number"`
	URL        string `json:"url"`
}

// NewSession is what a session is queued with.
type NewSession struct {
	Type         Type      `json:"type"`
	Name         string    `json:"name"`
	Instructions string    `json:"instructions"`
	References   []string  `json:"references"`
	Item         *IssueRef `json:"item,omitempty"`
	Feature      *IssueRef `json:"feature,omitempty"`
}

// Session is a session as a list shows it.
type Session struct {
	ID         string      `json:"id"`
	Type       Type        `json:"type"`
	Name       string      `json:"name"`
	References []string    `json:"references"`
	Item       *IssueRef   `json:"item,omitempty"`
	Feature    *IssueRef   `json:"feature,omitempty"`
	Status     Status      `json:"status"`
	QueuedAt   time.Time   `json:"queuedAt"`
	StartedAt  *time.Time  `json:"startedAt,omitempty"`
	EndedAt    *time.Time  `json:"endedAt,omitempty"`
	Queue      *Queue      `json:"queue,omitempty"`
	WaitingFor *WaitingFor `json:"waitingFor,omitempty"`
	Pause      *Pause      `json:"pause,omitempty"`
	Progress   *Progress   `json:"progress,omitempty"`
}

// Queue is the place of a queued session.
type Queue struct {
	Position int     `json:"position"`
	HeldBy   *HeldBy `json:"heldBy,omitempty"`
}

// HeldBy is what keeps a queued session from starting: "no_slot", "no_lease" or "dispatch_paused".
type HeldBy struct {
	Kind string `json:"kind"`
}

// WaitingFor is what a waiting session put to the maintainer.
type WaitingFor struct {
	Kind  QuestionKind `json:"kind"`
	Since time.Time    `json:"since"`
}

// Pause is why a paused session stands still.
type Pause struct {
	Since     time.Time  `json:"since"`
	ResetsAt  *time.Time `json:"resetsAt,omitempty"`
	Automatic bool       `json:"automatic"`
}

// Progress is what a session last reported.
type Progress struct {
	Summary   string     `json:"summary"`
	Tasks     *Tasks     `json:"tasks,omitempty"`
	Decisions *Decisions `json:"decisions,omitempty"`
}

// Tasks counts the tasks of an implementing session.
type Tasks struct {
	Done  int `json:"done"`
	Total int `json:"total"`
}

// Decisions counts the decisions of a session.
type Decisions struct {
	Settled int `json:"settled"`
	Left    int `json:"left"`
}

// SessionDetail is a session with its questions and result.
type SessionDetail struct {
	Session
	Questions        []Question        `json:"questions"`
	SettledDecisions []SettledDecision `json:"settledDecisions,omitempty"`
	Result           *Result           `json:"result,omitempty"`
}

// QuestionKind is the kind of what a session asks.
type QuestionKind string

// The kinds of question.
const (
	Choice QuestionKind = "question"
	Plan   QuestionKind = "plan"
	Mock   QuestionKind = "mock"
	// Message is what a session said outside the ask tool.
	Message QuestionKind = "message"
)

// Question is what a session asked. AnsweredAt and Answer are present together once it is answered,
// and absent while it is open and when it closed without an answer. Their absence does not say it is
// open. On the conversation, a question is open once it is sent on the current connection and until
// `settled` is sent for it. In this contract, a session has an open question while its status is
// `waiting`, and `waitingFor` says of which kind and since when. A session that has ended has none.
// Kind says which of the fields after Answer it has: a Choice has Text, Background, Options and
// Recommended, a Plan has Title and Body, a Mock has Title and Note, and a Message has Text.
type Question struct {
	ID          string       `json:"id"`
	Kind        QuestionKind `json:"kind"`
	Since       time.Time    `json:"since"`
	AnsweredAt  *time.Time   `json:"answeredAt,omitempty"`
	Answer      *Answer      `json:"answer,omitempty"`
	Text        string       `json:"text,omitempty"`
	Background  string       `json:"background,omitempty"`
	Options     []Option     `json:"options,omitempty"`
	Recommended *int         `json:"recommended,omitempty"`
	Title       string       `json:"title,omitempty"`
	Body        string       `json:"body,omitempty"`
	Note        string       `json:"note,omitempty"`
}

// Option is one answer a Choice offers.
type Option struct {
	Label       string `json:"label"`
	Description string `json:"description"`
}

// Answer is the maintainer's answer as it is kept, in one of four forms: Option with the Label of that
// option, or Text, for a Choice; Approved or Notes for a Plan or a Mock; Text for a Message.
type Answer struct {
	Option   *int   `json:"option,omitempty"`
	Label    string `json:"label,omitempty"`
	Text     string `json:"text,omitempty"`
	Approved bool   `json:"approved,omitempty"`
	Notes    string `json:"notes,omitempty"`
}

// SettledDecision is one decision a session holds as settled.
type SettledDecision struct {
	Question string `json:"question"`
	Answer   string `json:"answer"`
}

// Result is how a session ended.
type Result struct {
	Summary          string   `json:"summary"`
	ClaudeSessionIDs []string `json:"claudeSessionIds"`
}

// Page is one page of a list of sessions.
type Page struct {
	Sessions []Session `json:"sessions"`
	// NextCursor reads the next page, and is empty on the last one.
	NextCursor string `json:"nextCursor,omitempty"`
}

// ListQuery selects a page of sessions.
type ListQuery struct {
	// Statuses are those to list. None means every status.
	Statuses []Status
	// Cursor is the NextCursor of the page before, or empty for the first one.
	Cursor string
}
