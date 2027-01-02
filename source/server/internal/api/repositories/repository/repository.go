// Package repository keeps the repositories the Factory covers.
package repository

import (
	"context"

	"github.com/pedromvgomes/agentic-toolkit-factory/source/server/internal/platform/contractclient"
)

// ErrNotCovered refuses a setting of a repository that is not covered.
const ErrNotCovered = contractclient.Code("repository_not_covered")

// Covered is a covered repository and its settings.
type Covered struct {
	// Repository is its name, as "owner/name".
	Repository string
	// AutomaticPickUp lets the Factory start work there on its own.
	AutomaticPickUp bool
}

// Repositories is the store of covered repositories. It tells two names apart without regard to case,
// as GitHub does.
type Repositories interface {
	// List returns the covered repositories, ordered by their names in lower case.
	List(ctx context.Context) ([]Covered, error)
	// Add covers the repository, with automatic pick-up off. One that is covered stays as it is.
	Add(ctx context.Context, repository string) error
	// SetAutomaticPickUp switches automatic pick-up, and is ErrNotCovered for a repository that is not
	// covered.
	SetAutomaticPickUp(ctx context.Context, repository string, on bool) error
	// Remove stops covering the repository. One that is not covered succeeds.
	Remove(ctx context.Context, repository string) error
}
