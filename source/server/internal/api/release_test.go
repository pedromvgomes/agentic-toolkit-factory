package api

import (
	"fmt"
	"os"
	"os/exec"
	"strings"
	"testing"
)

// printRelease has the test binary print its release and do nothing else.
const printRelease = "API_TEST_PRINT_RELEASE"

// The linker ignores an -X that names no variable, so only a stamped build shows that release reads
// what a release build sets.
func TestReleaseIsWhatTheLinkerStamped(t *testing.T) {
	if os.Getenv(printRelease) != "" {
		r := release()
		fmt.Printf("release=%s:%s\n", r.Version, r.Commit)
		return
	}
	const variable = "go.vipengele.org/cli/core/buildinfo."
	for ldflags, want := range map[string]string{
		"": "release=dev:dev",
		"-X " + variable + "version=v1.2.3 -X " + variable + "commit=e9077b3": "release=v1.2.3:e9077b3",
	} {
		// buildvcs has the binary carry what Go records of the checkout, which must not show through.
		command := exec.CommandContext(t.Context(), "go", "test", "-count=1", "-v", "-buildvcs=true",
			"-run", "^TestReleaseIsWhatTheLinkerStamped$", "-ldflags", ldflags, ".")
		command.Env = append(os.Environ(), printRelease+"=1")
		output, err := command.CombinedOutput()
		if err != nil || !strings.Contains(string(output), want+"\n") {
			t.Errorf("-ldflags %q: %v, output %q, want %q", ldflags, err, output, want)
		}
	}
}
