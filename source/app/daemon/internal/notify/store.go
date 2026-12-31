package notify

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
)

// fate is what became of an inbox item.
type fate string

const (
	// silent is an item that is not to notify and shows no notification of its own.
	silent fate = "silent"
	// held is an item that arrived in quiet hours, which the summary at their end is to cover.
	held fate = "held"
	// notified is an item whose own notification was written and not removed.
	notified fate = "notified"
)

// store is the path of the file that keeps the fate of each id, or empty to keep nothing. Ids of items
// that are gone stay in it until the person signs out, so it grows with every item.
type store string

// load returns what the file holds, or nil when there is no file or it cannot be read.
func (s store) load() (map[string]fate, error) {
	if s == "" {
		return nil, nil
	}
	data, err := os.ReadFile(string(s))
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var items map[string]fate
	if err := json.Unmarshal(data, &items); err != nil {
		return nil, fmt.Errorf("%s: %w", s, err)
	}
	return items, nil
}

// save replaces the file whole, so that an end in between leaves the earlier one.
func (s store) save(items map[string]fate) error {
	if s == "" {
		return nil
	}
	data, err := json.Marshal(items)
	if err != nil {
		return err
	}
	if err := os.WriteFile(s.partial(), data, 0o600); err != nil {
		return err
	}
	return os.Rename(s.partial(), string(s))
}

// remove removes the file, and what an unfinished save left.
func (s store) remove() error {
	if s == "" {
		return nil
	}
	var failed error
	for _, path := range []string{string(s), s.partial()} {
		if err := os.Remove(path); err != nil && !errors.Is(err, fs.ErrNotExist) {
			failed = errors.Join(failed, err)
		}
	}
	return failed
}

func (s store) partial() string { return string(s) + ".partial" }
