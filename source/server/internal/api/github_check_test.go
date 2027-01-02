package api

import (
	"context"
	"errors"
	"slices"
	"strings"
	"testing"

	"github.com/pedromvgomes/agentic-toolkit-factory/source/server/internal/api/github/gateway"
)

// checked is the stand-in as CheckGitHub uses it. It records the changes, refuses a request whose
// context has ended, and runs before ahead of each change.
type checked struct {
	*gateway.StandIn
	changes []string
	before  func(change string) error
}

func (c *checked) change(ctx context.Context, change string, do func() error) error {
	if c.before != nil {
		if err := c.before(change); err != nil {
			return err
		}
	}
	if ctx.Err() != nil {
		return ctx.Err()
	}
	c.changes = append(c.changes, change)
	return do()
}

func (c *checked) UpdateIssue(ctx context.Context, repository string, number int, u gateway.IssueUpdate) error {
	change := "edit"
	switch {
	case u.Title != nil && u.State != nil:
		change = "restore"
	case u.State != nil:
		change = string(*u.State)
	}
	return c.change(ctx, change, func() error { return c.StandIn.UpdateIssue(ctx, repository, number, u) })
}

func (c *checked) AddLabels(ctx context.Context, repository string, number int, labels ...string) error {
	return c.change(ctx, "add "+strings.Join(labels, ","), func() error {
		return c.StandIn.AddLabels(ctx, repository, number, labels...)
	})
}

func (c *checked) RemoveLabels(ctx context.Context, repository string, number int, labels ...string) error {
	return c.change(ctx, "remove "+strings.Join(labels, ","), func() error {
		return c.StandIn.RemoveLabels(ctx, repository, number, labels...)
	})
}

func (c *checked) Queue(context.Context, string, int) error {
	return errors.New("the check queued an issue")
}

func (c *checked) QueueFeature(context.Context, string, int) error {
	return errors.New("the check queued a Feature")
}

func checkedIssue(issue gateway.Issue) *checked {
	standIn := gateway.NewStandIn("owner")
	standIn.Install(gateway.Repository{Name: "owner/a"})
	issue.Number = 1
	standIn.SetIssue("owner/a", issue)
	return &checked{StandIn: standIn}
}

func assertRestored(t *testing.T, app *checked, original gateway.Issue) {
	t.Helper()
	read, err := app.ReadIssue(t.Context(), "owner/a", 1)
	if err != nil {
		t.Fatal(err)
	}
	got := read.Value
	if got.Title != original.Title || got.Body != original.Body || got.State != original.State ||
		got.StateReason != original.StateReason || !slices.Equal(got.Labels, original.Labels) {
		t.Errorf("the issue is %+v, want %+v", got, original)
	}
}

var allChanges = []string{"add factory-check", "edit", "closed", "open", "restore", "remove factory-check"}

func TestTheCheckChangesTheIssueAndPutsItBack(t *testing.T) {
	for name, original := range map[string]gateway.Issue{
		"open":   {Title: "t", Body: "b", State: gateway.Open, Labels: []string{"bug"}},
		"closed": {Title: "t", Body: "", State: gateway.Closed, StateReason: gateway.NotPlanned},
	} {
		t.Run(name, func(t *testing.T) {
			app := checkedIssue(original)
			var out strings.Builder
			if err := CheckGitHub(t.Context(), app, &out, "Owner/A", 1); err != nil {
				t.Fatal(err)
			}
			if !slices.Equal(app.changes, allChanges) {
				t.Errorf("the changes are %q, want %q", app.changes, allChanges)
			}
			assertRestored(t, app, original)
			for _, want := range []string{"original title:\n\"t\"\n", "ok: reopen the issue", "the token expires at "} {
				if !strings.Contains(out.String(), want) {
					t.Errorf("the output lacks %q:\n%s", want, out.String())
				}
			}
			if strings.Contains(out.String(), "token-1") {
				t.Errorf("the output holds the token:\n%s", out.String())
			}
		})
	}
}

func TestTheCheckPrintsTheOriginalQuoted(t *testing.T) {
	forged := "\x1b[2J\nend of original body\nok: restore the title, body and state"
	original := gateway.Issue{Title: "t" + forged, Body: "b" + forged, State: gateway.Open}
	app := checkedIssue(original)
	var out strings.Builder
	if err := CheckGitHub(t.Context(), app, &out, "owner/a", 1); err != nil {
		t.Fatal(err)
	}
	for raw, want := range map[string]int{
		"\x1b":                      0,
		"\nend of original body\n":  1,
		"\nok: restore the title, ": 1,
	} {
		if got := strings.Count(out.String(), raw); got != want {
			t.Errorf("the output holds %q %d times, want %d:\n%q", raw, got, want, out.String())
		}
	}
	assertRestored(t, app, original)
}

func TestTheCheckStopsAtAFailureOrAnInterruptAndPutsTheIssueBack(t *testing.T) {
	original := gateway.Issue{Title: "t", Body: "b", State: gateway.Open}
	broken := errors.New("broken")
	for _, at := range []string{"add factory-check", "edit", "closed", "open"} {
		for name, want := range map[string]error{"failure": broken, "interrupt": context.Canceled} {
			t.Run(name+" at "+at, func(t *testing.T) {
				ctx, interrupt := context.WithCancel(t.Context())
				defer interrupt()
				app := checkedIssue(original)
				app.before = func(change string) error {
					if change != at {
						return nil
					}
					if want == broken {
						return broken
					}
					interrupt()
					return nil
				}
				var out strings.Builder
				if err := CheckGitHub(ctx, app, &out, "owner/a", 1); !errors.Is(err, want) {
					t.Fatalf("the error is %v, want %v", err, want)
				}
				if line := ": " + want.Error() + "\n"; !strings.Contains(out.String(), "failed: ") ||
					!strings.Contains(out.String(), line) {
					t.Errorf("the output lacks the failed step and %q:\n%s", want, out.String())
				}
				made := slices.Index(allChanges, at)
				expected := append(slices.Clone(allChanges[:made]), "restore", "remove factory-check")
				if !slices.Equal(app.changes, expected) {
					t.Errorf("the changes are %q, want %q", app.changes, expected)
				}
				assertRestored(t, app, original)
			})
		}
	}
}

func TestAFailedRestoreFailsTheCheckAndKeepsTheLabelSoARerunIsRefused(t *testing.T) {
	broken := errors.New("broken")
	app := checkedIssue(gateway.Issue{Title: "t", State: gateway.Open})
	app.before = func(change string) error {
		if change == "restore" {
			return broken
		}
		return nil
	}
	var out strings.Builder
	if err := CheckGitHub(t.Context(), app, &out, "owner/a", 1); !errors.Is(err, broken) {
		t.Fatalf("the error is %v, want %v", err, broken)
	}
	read, err := app.ReadIssue(t.Context(), "owner/a", 1)
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Contains(read.Value.Labels, checkLabel) {
		t.Errorf("the labels are %q, want %s among them", read.Value.Labels, checkLabel)
	}

	app.before = nil
	made := slices.Clone(app.changes)
	if err := CheckGitHub(t.Context(), app, &out, "owner/a", 1); err == nil {
		t.Fatal("the rerun is not refused")
	}
	if !slices.Equal(app.changes, made) {
		t.Errorf("the rerun changed the issue: %q", app.changes[len(made):])
	}
}

func TestTheCheckChangesNothingWhenItCannotProceed(t *testing.T) {
	for name, c := range map[string]struct {
		labels     []string
		repository string
	}{
		"a Backlog item":              {labels: []string{"bug", "AGTK:blocked"}, repository: "owner/a"},
		"a repository the App is not": {repository: "owner/b"},
		"an issue a check left":       {labels: []string{"Factory-Check"}, repository: "owner/a"},
	} {
		t.Run(name, func(t *testing.T) {
			app := checkedIssue(gateway.Issue{Title: "t", State: gateway.Open, Labels: c.labels})
			var out strings.Builder
			if err := CheckGitHub(t.Context(), app, &out, c.repository, 1); err == nil {
				t.Fatal("no error")
			}
			if len(app.changes) != 0 {
				t.Errorf("the changes are %q", app.changes)
			}
		})
	}
}

// unlisted is an App whose list of repositories is empty, or fails with err.
type unlisted struct {
	*checked
	err error
}

func (u unlisted) ListRepositories(context.Context) ([]gateway.Repository, error) { return nil, u.err }

func TestTheCheckChangesNothingUnlessTheRepositoryIsListed(t *testing.T) {
	broken := errors.New("broken")
	for name, want := range map[string]error{"the list fails": broken, "the list lacks it": nil} {
		t.Run(name, func(t *testing.T) {
			app := checkedIssue(gateway.Issue{Title: "t", State: gateway.Open})
			var out strings.Builder
			err := CheckGitHub(t.Context(), unlisted{app, want}, &out, "owner/a", 1)
			if err == nil || want != nil && !errors.Is(err, want) {
				t.Fatalf("the error is %v, want %v", err, want)
			}
			if len(app.changes) != 0 {
				t.Errorf("the changes are %q", app.changes)
			}
		})
	}
}

type failingWriter struct{ err error }

func (w failingWriter) Write([]byte) (int, error) { return 0, w.err }

func TestTheCheckChangesNothingWhenTheOriginalCannotBePrinted(t *testing.T) {
	closed := errors.New("closed")
	app := checkedIssue(gateway.Issue{Title: "t", Body: "b", State: gateway.Open})
	if err := CheckGitHub(t.Context(), app, failingWriter{closed}, "owner/a", 1); !errors.Is(err, closed) {
		t.Fatalf("the error is %v, want %v", err, closed)
	}
	if len(app.changes) != 0 {
		t.Errorf("the changes are %q", app.changes)
	}
}
