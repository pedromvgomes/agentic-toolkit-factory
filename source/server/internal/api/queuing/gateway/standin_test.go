package gateway

import (
	"errors"
	"testing"
)

func TestACheckGivesVerifiedTextARefusalOrAnError(t *testing.T) {
	checker := NewStandIn()
	checker.Verify("Owner/name", 1, "abc")
	checker.Refuse("owner/name", 2, "not queued by the Factory App")
	for number, want := range map[int]Result{
		1: {Text: "abc", SHA256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"},
		2: {Refusal: "not queued by the Factory App"},
	} {
		if got, err := checker.Check(t.Context(), "owner/name", number); err != nil || got != want {
			t.Errorf("Check(%d) = %+v, %v, want %+v", number, got, err, want)
		}
	}
	if got, err := checker.Check(t.Context(), "owner/name", 3); err == nil || got != (Result{}) {
		t.Errorf("Check of an unknown item = %+v, %v", got, err)
	}
	down := errors.New("down")
	checker.Fail(down)
	if got, err := checker.Check(t.Context(), "owner/name", 1); !errors.Is(err, down) || got != (Result{}) {
		t.Errorf("Check = %+v, %v", got, err)
	}
}
