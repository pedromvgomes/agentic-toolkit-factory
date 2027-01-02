package repository

import (
	"errors"
	"slices"
	"testing"
)

func TestARepositoryIsCoveredWithPickUpOffUntilSwitchedOn(t *testing.T) {
	store := NewStandIn()
	list := func(want ...Covered) {
		t.Helper()
		if got, err := store.List(t.Context()); err != nil || !slices.Equal(got, want) {
			t.Errorf("List = %v, %v, want %v", got, err, want)
		}
	}
	do := func(err, want error) {
		t.Helper()
		if !errors.Is(err, want) {
			t.Errorf("error = %v, want %v", err, want)
		}
	}

	do(store.SetAutomaticPickUp(t.Context(), "o/a", true), ErrNotCovered)
	do(store.Add(t.Context(), "o/b"), nil)
	do(store.Add(t.Context(), "O/a"), nil)
	list(Covered{Repository: "O/a"}, Covered{Repository: "o/b"})
	do(store.SetAutomaticPickUp(t.Context(), "o/A", true), nil)
	do(store.Add(t.Context(), "o/a"), nil)
	list(Covered{Repository: "O/a", AutomaticPickUp: true}, Covered{Repository: "o/b"})
	do(store.Remove(t.Context(), "o/a"), nil)
	do(store.Remove(t.Context(), "o/a"), nil)
	list(Covered{Repository: "o/b"})
	do(store.Add(t.Context(), "o/a"), nil)
	list(Covered{Repository: "o/a"}, Covered{Repository: "o/b"})
}
