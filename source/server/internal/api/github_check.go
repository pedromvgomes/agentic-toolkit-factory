package api

import (
	"context"
	"errors"
	"fmt"
	"io"
	"slices"
	"strings"
	"time"

	"github.com/pedromvgomes/agentic-toolkit-factory/source/server/internal/api/github/gateway"
)

// checkLabel is the label that CheckGitHub adds to its issue.
const checkLabel = "factory-check"

// restoreGrace is how long CheckGitHub has to put its issue back.
const restoreGrace = time.Minute

// CheckGitHub proves app against an issue that is there to be changed: it edits, labels, closes and
// reopens it, and puts it back, also when a step fails or ctx ends. It writes each step's outcome to out
// and stops at the first that fails. An issue with an agtk: label is refused, so that no Backlog item is
// disturbed. It never tries to add a queue label, since a refusal that does not hold would queue the
// issue. An issue that already carries the label factory-check is refused: an earlier check left it changed,
// and what this one reads is not the original to restore.
func CheckGitHub(
	ctx context.Context, app gateway.App, out io.Writer, repository string, number int,
) (err error) {
	say := func(format string, args ...any) {
		_, _ = fmt.Fprintf(out, format, args...) // a check nobody can read still has to restore the issue
	}
	step := func(ctx context.Context, name string, do func(context.Context) error) error {
		failed := ctx.Err()
		if failed == nil {
			failed = do(ctx)
		}
		if failed != nil {
			say("failed: %s: %v\n", name, failed)
			return fmt.Errorf("%s: %w", name, failed)
		}
		say("ok: %s\n", name)
		return nil
	}

	var original gateway.Issue
	if err := step(ctx, "read the issue", func(ctx context.Context) error {
		read, err := app.ReadIssue(ctx, repository, number)
		if err != nil {
			return err
		}
		original = read.Value
		if slices.ContainsFunc(original.Labels, func(label string) bool {
			return strings.HasPrefix(strings.ToLower(label), "agtk:")
		}) {
			return errors.New("the issue carries an agtk: label, so it is a Backlog item; use a throwaway issue")
		}
		if slices.ContainsFunc(original.Labels, func(label string) bool {
			return strings.EqualFold(label, checkLabel)
		}) {
			return errors.New("the issue carries the label " + checkLabel + ", so an earlier check left it changed; " +
				"restore its title, body and state by hand and remove " + checkLabel + " first")
		}
		return nil
	}); err != nil {
		return err
	}
	if err := step(ctx, "list the repositories", func(ctx context.Context) error {
		repositories, err := app.ListRepositories(ctx)
		if err != nil {
			return err
		}
		if !slices.ContainsFunc(repositories, func(r gateway.Repository) bool {
			return strings.EqualFold(r.Name, repository)
		}) {
			return fmt.Errorf("%s is not among the %d listed", repository, len(repositories))
		}
		return nil
	}); err != nil {
		return err
	}

	// Without this copy there is nothing to restore by hand from, so an unwritten one stops the check.
	// Quoted, so that the issue's text can neither steer the terminal nor forge a line of this output.
	if _, err := fmt.Fprintf(out, "original title:\n%q\noriginal body:\n%q\nend of original body\n",
		original.Title, original.Body); err != nil {
		return fmt.Errorf("print the original title and body: %w", err)
	}
	// A change that fails can still have been made, so the issue is put back from the first one on. The label
	// stays on an issue that could not be restored, so that a later check refuses it.
	defer func() {
		ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), restoreGrace)
		defer cancel()
		if failed := step(ctx, "restore the title, body and state", func(ctx context.Context) error {
			return app.UpdateIssue(ctx, repository, number, gateway.IssueUpdate{
				Title: &original.Title, Body: &original.Body,
				State: &original.State, StateReason: original.StateReason,
			})
		}); failed != nil {
			err = errors.Join(err, failed)
			return
		}
		err = errors.Join(err, step(ctx, "remove the label "+checkLabel, func(ctx context.Context) error {
			return app.RemoveLabels(ctx, repository, number, checkLabel)
		}))
	}()

	update := func(change gateway.IssueUpdate) func(context.Context) error {
		return func(ctx context.Context) error { return app.UpdateIssue(ctx, repository, number, change) }
	}
	steps := []struct {
		name string
		do   func(context.Context) error
	}{
		{"add the label " + checkLabel, func(ctx context.Context) error {
			return app.AddLabels(ctx, repository, number, checkLabel)
		}},
		{"edit the title and body", update(gateway.IssueUpdate{
			Title: new(original.Title + " (" + checkLabel + ")"), Body: new(original.Body + "\n\n" + checkLabel),
		})},
		{"close the issue", update(gateway.IssueUpdate{State: new(gateway.Closed)})},
		{"reopen the issue", update(gateway.IssueUpdate{State: new(gateway.Open)})},
		{"get a token with issues: read", func(ctx context.Context) error {
			token, err := app.Token(ctx, repository, gateway.Permissions{gateway.Issues: gateway.ReadAccess})
			if err != nil {
				return err
			}
			say("the token expires at %s\n", token.ExpiresAt.UTC().Format(time.RFC3339))
			return nil
		}},
	}
	for _, s := range steps {
		if err := step(ctx, s.name, s.do); err != nil {
			return err
		}
	}
	return nil
}
