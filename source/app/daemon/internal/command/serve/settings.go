package serve

import (
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"go.vipengele.org/commons/logging"
	"go.vipengele.org/config"

	"github.com/pedromvgomes/agentic-toolkit-factory/source/app/daemon/internal/factory"
)

// handledFile keeps what became of each inbox item's notification, in configDir.
const handledFile = "notifications.json"

// configDir is the daemon's folder in the person's configuration folder.
const configDir = "agtk-factory-app-daemon"

// fileSettings are the settings in the daemon's config.yaml.
type fileSettings struct {
	Server struct {
		URL string
	}
	Google struct {
		ClientID     string
		ClientSecret string
	}
}

// googleSettings returns the settings that config.yaml holds. Without a usable file nobody can sign in,
// and the session says why.
func googleSettings(logger *logging.Logger) (factory.Settings, error) {
	dir, err := os.UserConfigDir()
	if err != nil {
		return factory.Settings{}, err
	}
	file, problem := readSettings(filepath.Join(dir, configDir, "config.yaml"))
	if problem != "" {
		// Nobody is signed in, so the server, a name that never resolves, is not called.
		return factory.Settings{Server: "https://factory.invalid", SignIn: factory.NotConfigured(problem)}, nil
	}
	google, err := factory.NewGoogle(file.Server.URL, file.Google.ClientID, file.Google.ClientSecret, logger)
	if err != nil {
		return factory.Settings{}, err
	}
	return factory.Settings{
		Server: file.Server.URL, SignIn: google, Handled: filepath.Join(dir, configDir, handledFile),
	}, nil
}

// namedKey finds the keys that an error of the config package names.
var namedKey = regexp.MustCompile(`\bkey "[^"\\]*"`)

// readSettings reads the settings in the file at path. When they are not usable, problem names the file
// and the keys to correct, and none of the values, one of which is a secret.
func readSettings(path string) (settings fileSettings, problem string) {
	loaded, err := config.Load(fileSettings{}, config.File(path))
	if err != nil {
		// The error can quote a value, so only the keys in it are repeated.
		if keys := namedKey.FindAllString(err.Error(), -1); keys != nil {
			return fileSettings{}, fmt.Sprintf("%s is not valid at %s.", path, strings.Join(keys, ", "))
		}
		return fileSettings{}, path + " cannot be read as YAML with the keys server.url, google.client_id and " +
			"google.client_secret."
	}
	settings = loaded.Value()
	var missing []string
	for _, setting := range []struct{ key, value string }{
		{"server.url", settings.Server.URL},
		{"google.client_id", settings.Google.ClientID},
		{"google.client_secret", settings.Google.ClientSecret},
	} {
		if setting.value == "" {
			missing = append(missing, setting.key)
		}
	}
	if missing != nil {
		return fileSettings{}, fmt.Sprintf("%s does not set %s.", path, strings.Join(missing, ", "))
	}
	if _, err := factory.ParseOrigin(settings.Server.URL); err != nil {
		return fileSettings{}, path + ": server.url is not an https origin, such as https://factory.example."
	}
	return settings, ""
}
