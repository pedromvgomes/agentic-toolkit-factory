package gateway

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"

	"go.vipengele.org/commons/logging"
	"go.vipengele.org/github"
	"go.vipengele.org/github/app"
)

const userAgent = "agtk-factory-api"

// FactoryApp is the App that GitHub answers. Each operation asks which account the repository's
// installation is of and mints a token of its own, since a repository can move to another account.
type FactoryApp struct {
	app     *app.App
	allowed func(account string) bool
	options []github.Option
}

var _ App = (*FactoryApp)(nil)

// NewFactoryApp returns the Factory App whose app ID or client ID is id and whose private key is the PEM
// file key. It acts only on installations whose account, as GitHub reports it, is allowed. logger
// receives a record of each request, and options are applied after the gateway's own.
func NewFactoryApp(
	id string, key []byte, allowed func(account string) bool, logger *logging.Logger, options ...github.Option,
) (*FactoryApp, error) {
	options = append([]github.Option{github.WithLogger(logger), github.WithRateLimitCeiling(0)}, options...)
	a, err := app.New(userAgent, id, key, options...)
	if err != nil {
		return nil, err
	}
	return &FactoryApp{app: a, allowed: allowed, options: options}, nil
}

// ListRepositories implements App.
func (a *FactoryApp) ListRepositories(ctx context.Context) ([]Repository, error) {
	installations, err := a.app.Installations(ctx, github.ListOptions{})
	if err != nil {
		return nil, refusal(err)
	}
	list := []Repository{}
	for _, installation := range installations {
		if !a.allowed(installation.Account.Login) || !installation.SuspendedAt.IsZero() {
			continue
		}
		repositories, err := a.repositoriesOf(ctx, installation.ID)
		// It can be suspended after the installations are listed.
		if errors.Is(err, github.ErrSuspended) {
			continue
		}
		if err != nil {
			return nil, refusal(err)
		}
		for _, repository := range repositories {
			list = append(list, Repository{Name: repository.FullName, Archived: repository.Archived})
		}
	}
	slices.SortFunc(list, func(a, b Repository) int {
		return cmp.Compare(strings.ToLower(a.Name), strings.ToLower(b.Name))
	})
	return list, nil
}

// repositoriesOf takes the one token that is not for one repository: GitHub lists the repositories of an
// installation only to a token over all of it.
func (a *FactoryApp) repositoriesOf(ctx context.Context, id int64) ([]github.InstallationRepository, error) {
	installation, err := a.app.InstallationByID(id, limitedTo(Permissions{Metadata: ReadAccess}))
	if err != nil {
		return nil, err
	}
	client, err := github.NewClient(userAgent, installation, a.options...)
	if err != nil {
		return nil, err
	}
	return client.InstallationRepositories(ctx, github.ListOptions{})
}

// ReadIssue implements App.
func (a *FactoryApp) ReadIssue(ctx context.Context, repository string, number int) (Read[Issue], error) {
	r, err := a.reach(ctx, repository, ReadAccess)
	if err != nil {
		return Read[Issue]{}, err
	}
	issue, err := r.issue(ctx, number)
	if err != nil {
		return Read[Issue]{}, err
	}
	subIssues, err := r.client.SubIssues(ctx, r.owner, r.name, number, github.ListOptions{})
	if err != nil {
		return Read[Issue]{}, refusal(err)
	}
	blockedBy, err := r.client.BlockedBy(ctx, r.owner, r.name, number, github.ListOptions{})
	if err != nil {
		return Read[Issue]{}, refusal(err)
	}
	read := Issue{
		Number: issue.Number, Title: issue.Title, Body: issue.Body,
		State: State(issue.State), StateReason: closedBecause(*issue),
		SubIssues: references(subIssues), BlockedBy: references(blockedBy),
	}
	for _, label := range issue.Labels {
		read.Labels = append(read.Labels, label.Name)
	}
	return now(read), nil
}

// UpdateIssue implements App.
func (a *FactoryApp) UpdateIssue(ctx context.Context, repository string, number int, update IssueUpdate) error {
	if err := update.check(); err != nil {
		return err
	}
	r, err := a.reach(ctx, repository, WriteAccess)
	if err != nil {
		return err
	}
	change := github.IssueUpdate{Title: update.Title, Body: update.Body}
	if update.State != nil {
		change.State = new(string(*update.State))
		if *update.State == Closed {
			change.StateReason = new(string(cmp.Or(update.StateReason, Completed)))
		}
	}
	_, err = r.client.UpdateIssue(ctx, r.owner, r.name, number, change)
	return refusal(err)
}

// AddLabels implements App.
func (a *FactoryApp) AddLabels(ctx context.Context, repository string, number int, labels ...string) error {
	if err := checkLabels(labels); err != nil {
		return err
	}
	r, err := a.reach(ctx, repository, WriteAccess)
	if err != nil || len(labels) == 0 {
		return err
	}
	_, err = r.client.AddLabels(ctx, r.owner, r.name, number, labels)
	return refusal(err)
}

// RemoveLabels implements App.
func (a *FactoryApp) RemoveLabels(ctx context.Context, repository string, number int, labels ...string) error {
	r, err := a.reach(ctx, repository, WriteAccess)
	if err != nil {
		return err
	}
	return r.removeLabels(ctx, number, labels...)
}

// Queue implements App.
func (a *FactoryApp) Queue(ctx context.Context, repository string, number int) error {
	return a.queue(ctx, repository, number, QueuedLabel)
}

// QueueFeature implements App.
func (a *FactoryApp) QueueFeature(ctx context.Context, repository string, number int) error {
	return a.queue(ctx, repository, number, FeatureQueuedLabel)
}

// queue takes label off before it adds it, since GitHub records nothing when a label that the issue
// carries is added. A failure between the two leaves the issue without the label, so not queued.
func (a *FactoryApp) queue(ctx context.Context, repository string, number int, label string) error {
	r, err := a.reach(ctx, repository, WriteAccess)
	if err != nil {
		return err
	}
	if err := r.removeLabels(ctx, number, label); err != nil {
		return err
	}
	_, err = r.client.AddLabels(ctx, r.owner, r.name, number, []string{label})
	return refusal(err)
}

// Token implements App.
func (a *FactoryApp) Token(ctx context.Context, repository string, permissions Permissions) (Token, error) {
	if err := permissions.check(); err != nil {
		return Token{}, err
	}
	owner, name, _ := strings.Cut(repository, "/")
	installation, err := a.installation(ctx, owner, name, permissions)
	if err != nil {
		return Token{}, err
	}
	value, expiresAt, err := installation.Token(ctx)
	if err != nil {
		return Token{}, refusal(err)
	}
	return Token{Value: string(value), ExpiresAt: expiresAt}, nil
}

// installation returns the installation on the repository, with its token limited to that repository and
// to permissions, or why the repository is refused. It mints no token. The installation is named by its
// ID, so that it stays the one whose account was checked when its token is replaced after a 401.
func (a *FactoryApp) installation(
	ctx context.Context, owner, name string, permissions Permissions,
) (*app.Installation, error) {
	info, err := a.app.RepositoryInstallation(ctx, owner, name)
	if err != nil {
		return nil, refusal(err)
	}
	if !a.allowed(info.Account.Login) {
		return nil, ErrOwnerNotAllowed
	}
	if !info.SuspendedAt.IsZero() {
		return nil, ErrInstallationSuspended
	}
	// GitHub redirects the old name of a repository that moved. Its new account can have another
	// repository of the same name, which the token would be for.
	if !strings.EqualFold(info.Account.Login, owner) {
		return nil, ErrNotInstalled
	}
	installation, err := a.app.InstallationByID(info.ID, app.WithRepositories(name), limitedTo(permissions))
	return installation, refusal(err)
}

func limitedTo(permissions Permissions) app.InstallationOption {
	named := make(map[string]string, len(permissions))
	for permission, access := range permissions {
		named[string(permission)] = string(access)
	}
	return app.WithPermissions(named)
}

// reached is a repository and a client whose token is for its issues alone.
type reached struct {
	client      *github.Client
	owner, name string
}

// reach returns the repository with access to its issues, for one operation.
func (a *FactoryApp) reach(ctx context.Context, repository string, access Access) (reached, error) {
	owner, name, _ := strings.Cut(repository, "/")
	installation, err := a.installation(ctx, owner, name, Permissions{Issues: access})
	if err != nil {
		return reached{}, err
	}
	client, err := github.NewClient(userAgent, installation, a.options...)
	return reached{client: client, owner: owner, name: name}, refusal(err)
}

// issue returns the issue of number. A pull request, which GitHub answers as an issue too, is
// ErrNotFound, and so is an issue that was transferred, whose old number GitHub redirects to another
// repository.
func (r reached) issue(ctx context.Context, number int) (*github.Issue, error) {
	issue, err := r.client.Issue(ctx, r.owner, r.name, number)
	if err != nil {
		return nil, refusal(err)
	}
	if issue.IsPullRequest || !strings.EqualFold(issue.Repository.FullName, r.owner+"/"+r.name) {
		return nil, ErrNotFound
	}
	return issue, nil
}

// removeLabels reads which of labels the issue carries, since GitHub answers the same for a label that it
// does not carry and for an issue that does not exist.
func (r reached) removeLabels(ctx context.Context, number int, labels ...string) error {
	issue, err := r.issue(ctx, number)
	if err != nil {
		return err
	}
	for _, carried := range issue.Labels {
		if !slices.ContainsFunc(labels, func(label string) bool { return strings.EqualFold(carried.Name, label) }) {
			continue
		}
		err := r.client.RemoveLabel(ctx, r.owner, r.name, number, carried.Name)
		// Someone else can take it off after the issue is read.
		if err != nil && !errors.Is(err, github.ErrNotFound) {
			return refusal(err)
		}
	}
	return nil
}

func references(issues []github.Issue) []IssueRef {
	var refs []IssueRef
	for _, issue := range issues {
		refs = append(refs, IssueRef{
			Repository: issue.Repository.FullName, Number: issue.Number,
			State: State(issue.State), StateReason: closedBecause(issue),
		})
	}
	return refs
}

// closedBecause is empty for an open issue, for which GitHub can give the reason it was reopened.
func closedBecause(issue github.Issue) StateReason {
	if State(issue.State) != Closed {
		return ""
	}
	return StateReason(issue.StateReason)
}

// refusal returns the error of this package that err, one of the library's, amounts to, and err itself
// when there is none. The library's errors hold no token, key or JWT.
func refusal(err error) error {
	if limited, ok := errors.AsType[*github.RateLimitError](err); ok {
		return &RateLimitError{Reset: limited.RetryAt}
	}
	status, _ := errors.AsType[*github.StatusError](err)
	switch {
	case status == nil:
		return err
	case errors.Is(err, github.ErrSuspended):
		return fmt.Errorf("%w: %w", ErrInstallationSuspended, err)
	// It matches github.ErrNotFound too.
	case errors.Is(err, app.ErrNotInstalled):
		return fmt.Errorf("%w: %w", ErrNotInstalled, err)
	// A deleted issue is gone.
	case status.StatusCode == http.StatusNotFound, status.StatusCode == http.StatusGone:
		return fmt.Errorf("%w: %w", ErrNotFound, err)
	case status.StatusCode == http.StatusUnprocessableEntity:
		return fmt.Errorf("%w: %w", ErrInvalid, err)
	}
	return err
}
