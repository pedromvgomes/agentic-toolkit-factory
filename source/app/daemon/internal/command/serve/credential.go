package serve

import (
	"bufio"
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
)

const (
	minCredentialLength = 32
	// maxCredentialLine bounds the first line, its newline included, so that an endless one ends the
	// start.
	maxCredentialLine = 4096
)

// errBadCredential does not repeat the line, which may be a credential with a typing error.
var errBadCredential = fmt.Errorf(
	"the first line of standard input is not a credential of %d to %d visible ASCII characters",
	minCredentialLength, maxCredentialLine-1)

// awaitCredential returns the credential on the first line of input, or ctx's error when ctx ends
// first. It calls ended once input ends or fails, however much follows the line. The goroutine that
// reads input outlives the call, since a blocked read cannot be cancelled.
func awaitCredential(ctx context.Context, input io.Reader, ended func()) (string, error) {
	type result struct {
		credential string
		err        error
	}
	first := make(chan result, 1)
	go func() {
		defer ended()
		// One reader for the line and the rest: what it buffers past the line is not lost.
		reader := bufio.NewReaderSize(input, maxCredentialLine)
		credential, err := readCredential(reader)
		first <- result{credential, err}
		if err == nil {
			_, _ = io.Copy(io.Discard, reader)
		}
	}()
	select {
	case r := <-first:
		return r.credential, r.err
	case <-ctx.Done():
		return "", ctx.Err()
	}
}

// readCredential reads the first line of reader and returns it without its newline. A line cut off by
// the end of the input is refused, as it may be part of a credential.
func readCredential(reader *bufio.Reader) (string, error) {
	line, err := reader.ReadSlice('\n')
	switch {
	case errors.Is(err, io.EOF):
		return "", errors.New("standard input ended before the end of its first line, the credential")
	case errors.Is(err, bufio.ErrBufferFull):
		return "", errBadCredential
	case err != nil:
		return "", fmt.Errorf("read the credential from standard input: %w", err)
	}
	line = line[:len(line)-1]
	invisible := func(r rune) bool { return r < '!' || r > '~' }
	if len(line) < minCredentialLength || bytes.ContainsFunc(line, invisible) {
		return "", errBadCredential
	}
	return string(line), nil
}
