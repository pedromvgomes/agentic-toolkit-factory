package main

import (
	"testing"
	"time"
)

func TestInterval(t *testing.T) {
	for _, c := range []struct {
		kind string
		open time.Duration
		want time.Duration
	}{
		{"detailing", 0, 10 * time.Second},
		{"detailing", 2 * time.Minute, 30 * time.Second},
		{"detailing", 10 * time.Minute, time.Minute},
		{"detailing", time.Hour, 5 * time.Minute},
		{"implementation", 0, time.Minute},
		{"implementation", 59 * time.Minute, time.Minute},
		{"implementation", time.Hour, 5 * time.Minute},
	} {
		if got := interval(c.kind, c.open); got != c.want {
			t.Errorf("interval(%s, %s) = %s, want %s", c.kind, c.open, got, c.want)
		}
	}
}
