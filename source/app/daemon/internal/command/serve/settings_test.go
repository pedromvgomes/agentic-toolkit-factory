package serve

import (
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"go.vipengele.org/commons/logging"

	"github.com/pedromvgomes/agentic-toolkit-factory/source/app/daemon/internal/factory"
)

func TestSettingsThatAreNotUsableAreNamedWithoutTheirValues(t *testing.T) {
	const google = "google:\n  client_id: v4lue\n  client_secret: v4lue\n"
	for name, tc := range map[string]struct {
		content string
		named   []string
	}{
		"empty":                 {"", []string{"server.url", "google.client_id", "google.client_secret"}},
		"one key missing":       {"server.url: https://f.example\ngoogle.client_id: v4lue\n", []string{"google.client_secret"}},
		"an unknown key":        {"server.url: https://f.example\nclientsecret: v4lue\n", []string{`"clientsecret"`}},
		"a value for a group":   {"google: v4lue\n", []string{`"google"`}},
		"a list":                {"server.url: [v4lue]\n", []string{`"server.url"`}},
		"not YAML":              {"google.client_secret: *v4lue\n", []string{"google.client_secret"}},
		"a value alone":         {"v4lue\n", []string{"server.url"}},
		"a server with a path":  {"server.url: https://v4lue.example/\n" + google, []string{"server.url"}},
		"a server without TLS":  {"server.url: http://v4lue.example\n" + google, []string{"server.url"}},
		"a server with no host": {"server.url: v4lue\n" + google, []string{"server.url"}},
	} {
		t.Run(name, func(t *testing.T) {
			path := filepath.Join(t.TempDir(), "config.yaml")
			if err := os.WriteFile(path, []byte(tc.content), 0o600); err != nil {
				t.Fatal(err)
			}
			_, problem := readSettings(path)
			for _, want := range append(tc.named, path) {
				if !strings.Contains(problem, want) {
					t.Errorf("problem = %q, want %q in it", problem, want)
				}
			}
			if strings.Contains(problem, "v4lue") {
				t.Errorf("problem = %q, want no value", problem)
			}
		})
	}
}

func TestSettingsAreReadFromTheFile(t *testing.T) {
	path := filepath.Join(t.TempDir(), "config.yaml")
	content := "server:\n  url: http://localhost:8787\ngoogle:\n  client_id: id\n  client_secret: secret\n"
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
	got, problem := readSettings(path)
	if problem != "" || got.Server.URL != "http://localhost:8787" || got.Google.ClientID != "id" ||
		got.Google.ClientSecret != "secret" {
		t.Errorf("settings = %+v, problem = %q", got, problem)
	}
}

func TestWhatWasHandledIsKeptBesideTheSettings(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("XDG_CONFIG_HOME", filepath.Join(home, ".config"))
	config, err := os.UserConfigDir()
	if err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(config, "agtk-factory-app-daemon")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	content := "server.url: https://f.example\ngoogle:\n  client_id: id\n  client_secret: secret\n"
	if err := os.WriteFile(filepath.Join(dir, "config.yaml"), []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
	settings, err := googleSettings(logging.Discard())
	if err != nil {
		t.Fatal(err)
	}
	if want := filepath.Join(dir, "notifications.json"); settings.Handled != want {
		t.Errorf("the file is %q, want %q", settings.Handled, want)
	}
}

func TestADaemonWithoutASettingsFileSaysSo(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("XDG_CONFIG_HOME", filepath.Join(home, ".config"))
	stdin, input := io.Pipe()
	t.Cleanup(func() { _ = input.Close() })
	go func() { _, _ = io.WriteString(input, credential+"\n") }()
	d := startCommand(t, New(testCases), stdin, "--credential-stdin")
	d.refused(t, http.MethodGet, http.StatusUnauthorized, "unauthorized")
	for _, method := range []string{http.MethodGet, http.MethodPost, http.MethodDelete} {
		response, body := d.send(t, method, "/daemon/v1/session", "", nil)
		if response.StatusCode != http.StatusOK || !strings.Contains(body, `"state":"signed_out"`) ||
			!strings.Contains(body, `"code":"not_configured"`) || !strings.Contains(body, "agtk-factory-app-daemon/config.yaml") {
			t.Errorf("%s: %d %s", method, response.StatusCode, body)
		}
	}
}

func TestMockModeReadsNoSettings(t *testing.T) {
	command := newCommand(testCases, func(*logging.Logger) (factory.Settings, error) {
		t.Error("the settings are read")
		return factory.Settings{}, nil
	})
	d := startCommand(t, command, strings.NewReader(""), "--mock")
	d.interrupts <- struct{}{}
	d.wait(t)
}
