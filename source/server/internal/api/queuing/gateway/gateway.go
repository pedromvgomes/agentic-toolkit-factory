// Package gateway checks whether a queued Backlog item may be started.
package gateway

import "context"

// Result is what a check that could be made found: either the verified Text with its SHA256, or why
// the item is refused. A refused item has no Text and no SHA256.
type Result struct {
	// Text is the body of the item, byte for byte.
	Text string
	// SHA256 is the hash of Text, as 64 lower-case hex digits.
	SHA256 string
	// Refusal is the reason the item is refused, and empty for a verified one.
	Refusal string
}

// Checker checks a queued item as GitHub has it at that moment.
type Checker interface {
	// Check answers for the item of number in repository, named as "owner/name". Only an item that the
	// Factory App queued and whose text is trusted is verified: one that anything else queued is refused.
	// An error means that it could not be determined, which refuses nothing and is to be tried again.
	Check(ctx context.Context, repository string, number int) (Result, error)
}
