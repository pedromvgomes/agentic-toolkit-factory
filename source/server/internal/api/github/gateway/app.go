package gateway

import (
	"context"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/pedromvgomes/agentic-toolkit-factory/source/server/internal/platform/contractclient"
)

// The labels that queue work. Adding them is not adding labels: see Queue and QueueFeature.
const (
	QueuedLabel        = "agtk:queued"
	FeatureQueuedLabel = "agtk:feature-queued"
)

// The refusals of a change and of a token.
const (
	// ErrQueuingLabel refuses the addition of a label that queues work.
	ErrQueuingLabel = contractclient.Code("queuing_label")
	// ErrInvalid refuses a change or a token that GitHub would not make.
	ErrInvalid = contractclient.Code("invalid_request")
)

// Repository is a repository that the Factory App reaches.
type Repository struct {
	Name     string
	Archived bool
}

// IssueUpdate is what to change of an issue. What is nil stays as it is.
type IssueUpdate struct {
	Title *string
	Body  *string
	State *State
	// StateReason says why an issue is closed by State, and is Completed when empty.
	StateReason StateReason
}

// check refuses an update that GitHub would not make.
func (u IssueUpdate) check() error {
	if u.Title != nil && strings.TrimSpace(*u.Title) == "" {
		return fmt.Errorf("blank title: %w", ErrInvalid)
	}
	if u.State != nil && *u.State != Open && *u.State != Closed {
		return fmt.Errorf("state %q: %w", *u.State, ErrInvalid)
	}
	return nil
}

// checkLabels refuses labels when one of them queues work. GitHub takes a label's name in any case, and
// without the space around it.
func checkLabels(labels []string) error {
	if slices.ContainsFunc(labels, func(label string) bool {
		name := strings.TrimSpace(label)
		return strings.EqualFold(name, QueuedLabel) || strings.EqualFold(name, FeatureQueuedLabel)
	}) {
		return ErrQueuingLabel
	}
	return nil
}

// Permission is a permission of the Factory App, as GitHub names it.
type Permission string

// The permissions of the Factory App.
const (
	Issues       Permission = "issues"
	Contents     Permission = "contents"
	PullRequests Permission = "pull_requests"
	Checks       Permission = "checks"
	Statuses     Permission = "statuses"
	Actions      Permission = "actions"
	Workflows    Permission = "workflows"
	Metadata     Permission = "metadata"
)

// Access is how far a permission reaches.
type Access string

// The accesses.
const (
	ReadAccess  Access = "read"
	WriteAccess Access = "write"
)

// Permissions are the permissions of a token.
type Permissions map[Permission]Access

// appPermissions holds the furthest access the Factory App has of each of its permissions.
var appPermissions = Permissions{
	Issues: WriteAccess, Contents: WriteAccess, PullRequests: WriteAccess, Workflows: WriteAccess,
	Checks: ReadAccess, Statuses: ReadAccess, Actions: ReadAccess, Metadata: ReadAccess,
}

// check refuses permissions that a token of the Factory App cannot be limited to.
func (p Permissions) check() error {
	// GitHub gives a token that names no permission all of the App's.
	if len(p) == 0 {
		return fmt.Errorf("no permission: %w", ErrInvalid)
	}
	for permission, access := range p {
		furthest, has := appPermissions[permission]
		if !has || access != ReadAccess && access != furthest {
			return fmt.Errorf("permission %s: %s: %w", permission, access, ErrInvalid)
		}
	}
	return nil
}

// Token is an installation token.
type Token struct {
	Value     string
	ExpiresAt time.Time
}

// App is what the server does on GitHub as the Factory App. Every method can be refused with any error
// of this package.
type App interface {
	// ListRepositories returns the repositories that the installations of allowed owners reach, ordered
	// by their names in lower case. A suspended installation contributes none.
	ListRepositories(ctx context.Context) ([]Repository, error)
	// ReadIssue returns one issue, or ErrNotFound.
	ReadIssue(ctx context.Context, repository string, number int) (Read[Issue], error)
	// UpdateIssue changes the title, body or state of an issue. A blank title is ErrInvalid.
	UpdateIssue(ctx context.Context, repository string, number int, update IssueUpdate) error
	// AddLabels adds labels to an issue. When one of them is QueuedLabel or FeatureQueuedLabel, in any
	// case, it is ErrQueuingLabel and none is added.
	AddLabels(ctx context.Context, repository string, number int, labels ...string) error
	// RemoveLabels takes labels off an issue. One that the issue does not carry succeeds.
	RemoveLabels(ctx context.Context, repository string, number int, labels ...string) error
	// Queue puts QueuedLabel on an issue, so that GitHub names the Factory App as the one who queued it,
	// also when the issue carries the label already. It is for the maintainer's queuing in the app and
	// for the release of a blocked item. A blocked item is released only when GitHub names the Factory App
	// as the one who queued it before and nobody has edited its body since that queuing, so a queue label
	// that any person's account applied never leads to a release. An item edited since stays blocked.
	Queue(ctx context.Context, repository string, number int) error
	// QueueFeature puts FeatureQueuedLabel on a Feature, as Queue puts QueuedLabel on an item.
	QueueFeature(ctx context.Context, repository string, number int) error
	// Token returns an installation token for the one repository with just permissions. None, or one that
	// the App does not have, is ErrInvalid.
	Token(ctx context.Context, repository string, permissions Permissions) (Token, error)
}
