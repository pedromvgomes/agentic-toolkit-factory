package gateway

import (
	"context"
	"time"
)

// Read is an answer of GitHub and the time it was read.
type Read[T any] struct {
	Value T
	At    time.Time
}

// State is whether an issue or a pull request is open.
type State string

// The states.
const (
	Open   State = "open"
	Closed State = "closed"
)

// StateReason is why an issue is closed.
type StateReason string

// The reasons. Only an issue closed as completed is done.
const (
	Completed  StateReason = "completed"
	NotPlanned StateReason = "not_planned"
)

// IssueRef is another issue that an issue is linked to, which can be of another repository.
type IssueRef struct {
	Repository  string
	Number      int
	State       State
	StateReason StateReason
}

// Issue is an issue as GitHub has it.
type Issue struct {
	Number      int
	Title       string
	Body        string
	State       State
	StateReason StateReason
	Labels      []string
	SubIssues   []IssueRef
	BlockedBy   []IssueRef
}

// Review is one review of a pull request.
type Review struct {
	Author      string
	State       string // as GitHub names it, such as APPROVED or CHANGES_REQUESTED
	Body        string
	CommitID    string
	SubmittedAt time.Time
}

// Comment is one comment of a thread.
type Comment struct {
	Author    string
	Body      string
	CreatedAt time.Time
}

// Thread is a comment thread on the changes of a pull request.
type Thread struct {
	ID       string
	Path     string
	Line     int
	Resolved bool
	Comments []Comment
}

// Check is a check run on the head of a pull request.
type Check struct {
	Name       string
	Status     string
	Conclusion string // empty until Status is completed
}

// CommitStatus is a commit status on the head of a pull request.
type CommitStatus struct {
	Context     string
	State       string
	Description string
}

// PullRequest is a pull request as GitHub has it.
type PullRequest struct {
	Number   int
	Title    string
	Body     string
	State    State
	Draft    bool
	Merged   bool
	HeadRef  string
	HeadSHA  string
	BaseRef  string
	Reviews  []Review
	Threads  []Thread
	Checks   []Check
	Statuses []CommitStatus
}

// Reader reads GitHub. Every method can be refused with any error of this package.
type Reader interface {
	// ListIssues returns the open issues of the repository, by number.
	ListIssues(ctx context.Context, repository string) (Read[[]Issue], error)
	// ReadIssue returns one issue, open or closed, or ErrNotFound.
	ReadIssue(ctx context.Context, repository string, number int) (Read[Issue], error)
	// ListPullRequests returns the open pull requests of the repository, by number.
	ListPullRequests(ctx context.Context, repository string) (Read[[]PullRequest], error)
	// ReadPullRequest returns one pull request, open or closed, or ErrNotFound.
	ReadPullRequest(ctx context.Context, repository string, number int) (Read[PullRequest], error)
}
