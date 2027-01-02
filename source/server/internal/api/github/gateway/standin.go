package gateway

import (
	"cmp"
	"context"
	"fmt"
	"maps"
	"slices"
	"strings"
	"sync"
	"time"
)

// appPermissions holds the furthest access the Factory App has of each of its permissions.
var appPermissions = Permissions{
	Issues: WriteAccess, Contents: WriteAccess, PullRequests: WriteAccess,
	Checks: ReadAccess, Statuses: ReadAccess, Actions: ReadAccess, Metadata: ReadAccess,
}

// StandIn is a Reader and an App of memory. What is written to it is what it reads.
type StandIn struct {
	mu           sync.Mutex
	err          error
	owners       []string
	repositories map[string]*held // by name in lower case
	tokens       int
}

type held struct {
	repository Repository
	issues     map[int]Issue
	pulls      map[int]PullRequest
}

var (
	_ Reader = (*StandIn)(nil)
	_ App    = (*StandIn)(nil)
)

// NewStandIn returns a stand-in that acts for owners and has no repository.
func NewStandIn(owners ...string) *StandIn {
	return &StandIn{owners: owners, repositories: map[string]*held{}}
}

// Install makes the Factory App installed on the repository, whoever owns it.
func (s *StandIn) Install(repository Repository) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.repositories[strings.ToLower(repository.Name)] = &held{
		repository: repository, issues: map[int]Issue{}, pulls: map[int]PullRequest{},
	}
}

// SetIssue puts the issue in the installed repository.
func (s *StandIn) SetIssue(repository string, issue Issue) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.repositories[strings.ToLower(repository)].issues[issue.Number] = copyIssue(issue)
}

// SetPullRequest puts the pull request in the installed repository.
func (s *StandIn) SetPullRequest(repository string, pull PullRequest) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.repositories[strings.ToLower(repository)].pulls[pull.Number] = copyPull(pull)
}

// Fail makes every request from now on return err, or be answered again when err is nil.
func (s *StandIn) Fail(err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.err = err
}

// ListRepositories implements App.
func (s *StandIn) ListRepositories(context.Context) ([]Repository, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.err != nil {
		return nil, s.err
	}
	list := []Repository{}
	for _, name := range slices.Sorted(maps.Keys(s.repositories)) {
		if s.allowed(name) {
			list = append(list, s.repositories[name].repository)
		}
	}
	return list, nil
}

// ListIssues implements Reader.
func (s *StandIn) ListIssues(_ context.Context, repository string) (Read[[]Issue], error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	h, err := s.repository(repository)
	if err != nil {
		return Read[[]Issue]{}, err
	}
	issues := []Issue{}
	for _, issue := range h.issues {
		if issue.State == Open {
			issues = append(issues, copyIssue(issue))
		}
	}
	slices.SortFunc(issues, func(a, b Issue) int { return cmp.Compare(a.Number, b.Number) })
	return now(issues), nil
}

// ReadIssue implements Reader and App.
func (s *StandIn) ReadIssue(_ context.Context, repository string, number int) (Read[Issue], error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, issue, err := s.issue(repository, number)
	if err != nil {
		return Read[Issue]{}, err
	}
	return now(copyIssue(issue)), nil
}

// ListPullRequests implements Reader.
func (s *StandIn) ListPullRequests(_ context.Context, repository string) (Read[[]PullRequest], error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	h, err := s.repository(repository)
	if err != nil {
		return Read[[]PullRequest]{}, err
	}
	pulls := []PullRequest{}
	for _, pull := range h.pulls {
		if pull.State == Open {
			pulls = append(pulls, copyPull(pull))
		}
	}
	slices.SortFunc(pulls, func(a, b PullRequest) int { return cmp.Compare(a.Number, b.Number) })
	return now(pulls), nil
}

// ReadPullRequest implements Reader.
func (s *StandIn) ReadPullRequest(_ context.Context, repository string, number int) (Read[PullRequest], error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	h, err := s.repository(repository)
	if err != nil {
		return Read[PullRequest]{}, err
	}
	pull, known := h.pulls[number]
	if !known {
		return Read[PullRequest]{}, ErrNotFound
	}
	return now(copyPull(pull)), nil
}

// UpdateIssue implements App.
func (s *StandIn) UpdateIssue(_ context.Context, repository string, number int, update IssueUpdate) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	h, issue, err := s.issue(repository, number)
	if err != nil {
		return err
	}
	if update.Title != nil {
		if strings.TrimSpace(*update.Title) == "" {
			return fmt.Errorf("blank title: %w", ErrInvalid)
		}
		issue.Title = *update.Title
	}
	if update.Body != nil {
		issue.Body = *update.Body
	}
	if update.State != nil {
		switch *update.State {
		case Open:
			issue.State, issue.StateReason = Open, ""
		case Closed:
			issue.State, issue.StateReason = Closed, cmp.Or(update.StateReason, Completed)
		default:
			return fmt.Errorf("state %q: %w", *update.State, ErrInvalid)
		}
	}
	h.issues[number] = issue
	return nil
}

// AddLabels implements App.
func (s *StandIn) AddLabels(_ context.Context, repository string, number int, labels ...string) error {
	for _, label := range labels {
		// GitHub takes a label's name in any case, and without the space around it.
		name := strings.TrimSpace(label)
		if strings.EqualFold(name, QueuedLabel) || strings.EqualFold(name, FeatureQueuedLabel) {
			return ErrQueuingLabel
		}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.label(repository, number, labels...)
}

// RemoveLabels implements App.
func (s *StandIn) RemoveLabels(_ context.Context, repository string, number int, labels ...string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	h, issue, err := s.issue(repository, number)
	if err != nil {
		return err
	}
	issue.Labels = slices.DeleteFunc(slices.Clone(issue.Labels), func(carried string) bool {
		return slices.ContainsFunc(labels, func(label string) bool { return strings.EqualFold(carried, label) })
	})
	h.issues[number] = issue
	return nil
}

// Queue implements App.
func (s *StandIn) Queue(_ context.Context, repository string, number int) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.label(repository, number, QueuedLabel)
}

// Token implements App.
func (s *StandIn) Token(_ context.Context, repository string, permissions Permissions) (Token, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, err := s.repository(repository); err != nil {
		return Token{}, err
	}
	// GitHub gives a token that names no permission all of the App's.
	if len(permissions) == 0 {
		return Token{}, fmt.Errorf("no permission: %w", ErrInvalid)
	}
	for permission, access := range permissions {
		furthest, has := appPermissions[permission]
		if !has || access != ReadAccess && access != furthest {
			return Token{}, fmt.Errorf("permission %s: %s: %w", permission, access, ErrInvalid)
		}
	}
	s.tokens++
	return Token{Value: fmt.Sprintf("token-%d", s.tokens), ExpiresAt: time.Now().UTC().Add(time.Hour)}, nil
}

// label puts labels on an issue, leaving those it carries.
func (s *StandIn) label(repository string, number int, labels ...string) error {
	h, issue, err := s.issue(repository, number)
	if err != nil {
		return err
	}
	issue.Labels = slices.Clone(issue.Labels)
	for _, label := range labels {
		if !slices.ContainsFunc(issue.Labels, func(carried string) bool { return strings.EqualFold(carried, label) }) {
			issue.Labels = append(issue.Labels, label)
		}
	}
	h.issues[number] = issue
	return nil
}

func (s *StandIn) issue(repository string, number int) (*held, Issue, error) {
	h, err := s.repository(repository)
	if err != nil {
		return nil, Issue{}, err
	}
	issue, known := h.issues[number]
	if !known {
		return nil, Issue{}, ErrNotFound
	}
	return h, issue, nil
}

// repository returns the repository a request is for, or why the request is refused.
func (s *StandIn) repository(name string) (*held, error) {
	if s.err != nil {
		return nil, s.err
	}
	if !s.allowed(name) {
		return nil, ErrOwnerNotAllowed
	}
	h, known := s.repositories[strings.ToLower(name)]
	if !known {
		return nil, ErrNotInstalled
	}
	return h, nil
}

func (s *StandIn) allowed(repository string) bool {
	owner, _, _ := strings.Cut(repository, "/")
	return slices.ContainsFunc(s.owners, func(allowed string) bool { return strings.EqualFold(owner, allowed) })
}

func now[T any](value T) Read[T] { return Read[T]{Value: value, At: time.Now().UTC()} }

// copyIssue returns the issue with nothing of it shared.
func copyIssue(i Issue) Issue {
	i.Labels = slices.Clone(i.Labels)
	i.SubIssues, i.BlockedBy = slices.Clone(i.SubIssues), slices.Clone(i.BlockedBy)
	return i
}

// copyPull returns the pull request with nothing of it shared.
func copyPull(p PullRequest) PullRequest {
	p.Reviews, p.Checks, p.Statuses = slices.Clone(p.Reviews), slices.Clone(p.Checks), slices.Clone(p.Statuses)
	p.Threads = slices.Clone(p.Threads)
	for i := range p.Threads {
		p.Threads[i].Comments = slices.Clone(p.Threads[i].Comments)
	}
	return p
}
