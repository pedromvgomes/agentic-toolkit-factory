// Package race is what smoke.sh tests with the race detector inside the image, which needs cgo, a C
// compiler and the libc headers.
package race

import (
	"sync"
	"testing"
)

func TestConcurrentIncrements(t *testing.T) {
	var (
		mu    sync.Mutex
		wg    sync.WaitGroup
		count int
	)
	for range 100 {
		wg.Go(func() {
			mu.Lock()
			defer mu.Unlock()
			count++
		})
	}
	wg.Wait()
	if count != 100 {
		t.Fatalf("count = %d, want 100", count)
	}
}
