package gateway

import (
	"errors"
	"slices"
	"testing"
	"time"
)

func installed() *StandIn {
	s := NewStandIn("Owner")
	s.Install(Repository{Name: "owner/b", Archived: true})
	s.Install(Repository{Name: "owner/a"})
	s.Install(Repository{Name: "stranger/a"})
	s.SetIssue("owner/a", Issue{Number: 2, Title: "closed", State: Closed})
	s.SetIssue("owner/a", Issue{Number: 1, Title: "open", State: Open, Labels: []string{"kept"}})
	s.SetPullRequest("owner/a", PullRequest{Number: 3, State: Open, Threads: []Thread{{Comments: []Comment{{Body: "said"}}}}})
	return s
}

func TestReadsAnswerWhatIsHeldAndWhenItWasRead(t *testing.T) {
	s := installed()
	issues, err := s.ListIssues(t.Context(), "Owner/A")
	if err != nil || len(issues.Value) != 1 || issues.Value[0].Number != 1 || issues.At.IsZero() {
		t.Fatalf("ListIssues = %+v, %v", issues, err)
	}
	issues.Value[0].Labels[0] = "changed"
	issue, err := s.ReadIssue(t.Context(), "owner/a", 1)
	if err != nil || !slices.Equal(issue.Value.Labels, []string{"kept"}) {
		t.Errorf("ReadIssue = %+v, %v", issue, err)
	}
	pulls, err := s.ListPullRequests(t.Context(), "owner/a")
	if err != nil || len(pulls.Value) != 1 {
		t.Fatalf("ListPullRequests = %+v, %v", pulls, err)
	}
	pulls.Value[0].Threads[0].Comments[0].Body = "changed"
	pull, err := s.ReadPullRequest(t.Context(), "owner/a", 3)
	if err != nil || pull.Value.Threads[0].Comments[0].Body != "said" {
		t.Errorf("ReadPullRequest = %+v, %v", pull, err)
	}
	repositories, err := s.ListRepositories(t.Context())
	want := []Repository{{Name: "owner/a"}, {Name: "owner/b", Archived: true}}
	if err != nil || !slices.Equal(repositories, want) {
		t.Errorf("ListRepositories = %v, %v", repositories, err)
	}
}

func TestOpenIssuesAndPullRequestsAreListedByNumber(t *testing.T) {
	s := NewStandIn("owner")
	s.Install(Repository{Name: "owner/a"})
	var want []int
	for i := range 20 {
		want = append(want, i+1)
		s.SetIssue("owner/a", Issue{Number: 20 - i, State: Open})
		s.SetPullRequest("owner/a", PullRequest{Number: 20 - i, State: Open})
	}
	issues, err := s.ListIssues(t.Context(), "owner/a")
	var got []int
	for _, issue := range issues.Value {
		got = append(got, issue.Number)
	}
	if err != nil || !slices.Equal(got, want) {
		t.Errorf("ListIssues = %v, %v, want %v", got, err, want)
	}
	pulls, err := s.ListPullRequests(t.Context(), "owner/a")
	got = nil
	for _, pull := range pulls.Value {
		got = append(got, pull.Number)
	}
	if err != nil || !slices.Equal(got, want) {
		t.Errorf("ListPullRequests = %v, %v, want %v", got, err, want)
	}
}

func TestEveryRequestIsRefusedForARepositoryThatCannotBeReached(t *testing.T) {
	s := installed()
	requests := func(repository string, number int) map[string]error {
		ctx := t.Context()
		_, read := s.ReadIssue(ctx, repository, number)
		_, pull := s.ReadPullRequest(ctx, repository, number)
		return map[string]error{
			"ReadIssue": read, "ReadPullRequest": pull,
			"UpdateIssue":  s.UpdateIssue(ctx, repository, number, IssueUpdate{}),
			"AddLabels":    s.AddLabels(ctx, repository, number, "x"),
			"RemoveLabels": s.RemoveLabels(ctx, repository, number, "x"),
			"Queue":        s.Queue(ctx, repository, number),
			"QueueFeature": s.QueueFeature(ctx, repository, number),
		}
	}
	refused := func(repository string, number int, want error) {
		t.Helper()
		for name, err := range requests(repository, number) {
			if !errors.Is(err, want) {
				t.Errorf("%s of %s#%d = %v, want %v", name, repository, number, err, want)
			}
		}
	}
	refused("stranger/a", 1, ErrOwnerNotAllowed)
	refused("owner/c", 1, ErrNotInstalled)
	refused("owner/a", 9, ErrNotFound)
	s.Fail(ErrInstallationSuspended)
	refused("owner/a", 1, ErrInstallationSuspended)
	reset := time.Date(2027, 1, 1, 12, 0, 0, 0, time.UTC)
	s.Fail(&RateLimitError{Reset: reset})
	var limited *RateLimitError
	if _, err := s.ListRepositories(t.Context()); !errors.As(err, &limited) || !limited.Reset.Equal(reset) {
		t.Errorf("ListRepositories = %v", err)
	}
}

func TestOnlyQueueQueues(t *testing.T) {
	s := installed()
	labels := func(want ...string) {
		t.Helper()
		issue, err := s.ReadIssue(t.Context(), "owner/a", 1)
		if err != nil || !slices.Equal(issue.Value.Labels, want) {
			t.Errorf("labels = %v, %v, want %v", issue.Value.Labels, err, want)
		}
	}
	for _, label := range []string{QueuedLabel, FeatureQueuedLabel, " AGTK:Queued "} {
		if err := s.AddLabels(t.Context(), "owner/a", 1, "other", label); !errors.Is(err, ErrQueuingLabel) {
			t.Errorf("AddLabels(%q) = %v", label, err)
		}
	}
	labels("kept")
	for range 2 {
		if err := s.Queue(t.Context(), "owner/a", 1); err != nil {
			t.Fatal(err)
		}
	}
	labels("kept", QueuedLabel)
	if err := s.QueueFeature(t.Context(), "owner/a", 1); err != nil {
		t.Fatal(err)
	}
	labels("kept", QueuedLabel, FeatureQueuedLabel)
	if err := s.RemoveLabels(t.Context(), "owner/a", 1, "KEPT", "absent"); err != nil {
		t.Fatal(err)
	}
	labels(QueuedLabel, FeatureQueuedLabel)
}

func TestAnIssueIsUpdatedAsGitHubWould(t *testing.T) {
	s := installed()
	title, blank, closed := "new", " ", Closed
	if err := s.UpdateIssue(t.Context(), "owner/a", 1, IssueUpdate{Title: &blank}); !errors.Is(err, ErrInvalid) {
		t.Errorf("UpdateIssue with a blank title = %v", err)
	}
	if err := s.UpdateIssue(t.Context(), "owner/a", 1, IssueUpdate{Title: &title, State: &closed}); err != nil {
		t.Fatal(err)
	}
	issue, err := s.ReadIssue(t.Context(), "owner/a", 1)
	if got := issue.Value; err != nil || got.Title != title || got.State != Closed || got.StateReason != Completed {
		t.Errorf("ReadIssue = %+v, %v", got, err)
	}
}

func TestATokenHoldsOnlyWhatTheAppHas(t *testing.T) {
	s := installed()
	token, err := s.Token(t.Context(), "owner/a", Permissions{Issues: WriteAccess, Checks: ReadAccess})
	if err != nil || token.Value == "" || !token.ExpiresAt.After(time.Now()) {
		t.Errorf("Token = %+v, %v", token, err)
	}
	another, err := s.Token(t.Context(), "owner/a", Permissions{Issues: WriteAccess, Checks: ReadAccess})
	if err != nil || another.Value == token.Value {
		t.Errorf("Token again = %+v, %v, want another value than %q", another, err, token.Value)
	}
	for _, permissions := range []Permissions{nil, {Checks: WriteAccess}, {"administration": ReadAccess}, {Issues: "admin"}} {
		if _, err := s.Token(t.Context(), "owner/a", permissions); !errors.Is(err, ErrInvalid) {
			t.Errorf("Token(%v) = %v", permissions, err)
		}
	}
	if _, err := s.Token(t.Context(), "stranger/a", Permissions{Issues: ReadAccess}); !errors.Is(err, ErrOwnerNotAllowed) {
		t.Errorf("Token of a stranger's repository = %v", err)
	}
}
