// Package gateway reaches GitHub as the Factory App. A repository is named as "owner/name", and names
// are told apart without regard to case. No comment on an issue is read.
package gateway

import (
	"time"

	"github.com/pedromvgomes/agentic-toolkit-factory/source/server/internal/platform/contractclient"
)

// The refusals that a request for a repository can meet, beside the failures of GitHub and of the way
// to it, which are errors of their own.
const (
	// ErrOwnerNotAllowed refuses a repository of an owner that the server does not act for.
	ErrOwnerNotAllowed = contractclient.Code("owner_not_allowed")
	// ErrNotInstalled refuses a repository that the Factory App is not installed on. GitHub answers the
	// same for one whose installation is revoked.
	ErrNotInstalled = contractclient.Code("repository_not_installed")
	// ErrInstallationSuspended refuses a repository whose installation is suspended.
	ErrInstallationSuspended = contractclient.Code("installation_suspended")
	// ErrNotFound refuses an issue or pull request that the repository does not have.
	ErrNotFound = contractclient.Code("not_found")
)

// RateLimitError refuses a request that is over GitHub's rate limit. Nothing retries it.
type RateLimitError struct {
	// Reset is when requests are taken again.
	Reset time.Time
}

func (e *RateLimitError) Error() string {
	return "rate limited until " + e.Reset.UTC().Format(time.RFC3339)
}
