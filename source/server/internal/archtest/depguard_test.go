// Package archtest holds the module's import rules to what they are to refuse.
package archtest

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

const module = "github.com/pedromvgomes/agentic-toolkit-factory/source/server"

func configuration(t *testing.T) string {
	t.Helper()
	content, err := os.ReadFile(filepath.Join("..", "..", ".golangci.yml"))
	if err != nil {
		t.Fatal(err)
	}
	return string(content)
}

// lint runs depguard, with configuration, over a module of the same path that holds one package
// importing imported and each of the standard library's packages in standard, and an empty package at
// imported.
func lint(t *testing.T, configuration, importer, imported string, standard ...string) (string, error) {
	t.Helper()
	source := "package importer\n\nimport _ \"" + module + "/" + imported + "\"\n"
	for _, path := range standard {
		source += "import _ \"" + path + "\"\n"
	}
	root := t.TempDir()
	for path, content := range map[string]string{
		"go.mod":                  "module " + module + "\n\ngo 1.27.5\n",
		".golangci.yml":           configuration,
		imported + "/imported.go": "package imported\n",
		importer + "/importer.go": source,
	} {
		path = filepath.Join(root, filepath.FromSlash(path))
		if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	command := exec.CommandContext(t.Context(), "golangci-lint", "run", "--config", ".golangci.yml",
		"--allow-parallel-runners", "./...")
	command.Dir = root
	output, err := command.CombinedOutput()
	return string(output), err
}

func requireLinter(t *testing.T) {
	t.Helper()
	// test-server fails without the linter, so CI never skips.
	if _, err := exec.LookPath("golangci-lint"); err != nil {
		t.Skip("golangci-lint is not installed")
	}
}

func TestDepguardRefusesAnImportThatCrosses(t *testing.T) {
	requireLinter(t)
	for name, crossing := range map[string]struct{ importer, imported string }{
		"a layer":                     {"internal/api/version/controller", "internal/api/version/repository"},
		"a layer upwards":             {"internal/api/version/repository", "internal/api/version/service"},
		"a layer through helpers":     {"internal/api/version", "internal/api/version/gateway"},
		"a service":                   {"internal/api/version/service", "internal/sessions"},
		"a service from a command":    {"cmd/sessions", "internal/githubsync"},
		"a service from platform":     {"internal/platform/serve", "internal/api"},
		"a controller from a service": {"internal/api/version/service", "internal/api/version/controller"},
		"a repository from a gateway": {"internal/api/version/gateway", "internal/api/version/repository"},
		"sessions from api":           {"internal/api", "internal/sessions"},
		"api from github-sync":        {"internal/githubsync", "internal/api"},
		"notifications from api":      {"internal/api", "internal/notifications"},
		"notifications from sessions": {"internal/sessions", "internal/notifications"},
		"notifications from a sync":   {"internal/githubsync", "internal/notifications"},
		"api from notifications":      {"internal/notifications", "internal/api"},
		"sessions from notifications": {"cmd/notifications", "internal/sessions"},
		"a sync from notifications":   {"internal/notifications", "internal/githubsync"},
		"a layer of notifications": {
			"internal/notifications/delivery/repository", "internal/notifications/delivery/gateway",
		},
	} {
		t.Run(name, func(t *testing.T) {
			output, err := lint(t, configuration(t), crossing.importer, crossing.imported)
			if err == nil || !strings.Contains(output, "(depguard)") || !strings.Contains(output, crossing.imported) {
				t.Errorf("%s imports %s: %v, output %q", crossing.importer, crossing.imported, err, output)
			}
		})
	}
}

func TestDepguardAllowsAServiceItsOwnWiring(t *testing.T) {
	requireLinter(t)
	if output, err := lint(t, configuration(t), "internal/api", "internal/api/version/controller"); err != nil {
		t.Errorf("%v, output %q", err, output)
	}
}

// A layer's permitted import is an `allow` entry, which leaves the standard library importable.
func TestDepguardAllowsWhatALayerNames(t *testing.T) {
	requireLinter(t)
	const rule, service = "        controller:\n", "internal/api/version/service"
	allowing := strings.Replace(configuration(t), rule,
		rule+"          allow:\n            - "+module+"/"+service+"\n", 1)
	if !strings.Contains(allowing, service) {
		t.Fatal("the configuration has no controller rule")
	}
	if output, err := lint(t, allowing, "internal/api/version/controller", service, "strings"); err != nil {
		t.Errorf("%v, output %q", err, output)
	}
}
