package api

import (
	"bytes"
	"crypto/x509"
	"encoding/base64"
	"encoding/pem"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"go.vipengele.org/commons/logging"
	"go.vipengele.org/github"

	"github.com/pedromvgomes/agentic-toolkit-factory/source/server/internal/api/github/gateway"
	"github.com/pedromvgomes/agentic-toolkit-factory/source/server/internal/platform/serve"
)

func githubVariables() map[string]string {
	key := pem.EncodeToMemory(&pem.Block{Type: "RSA PRIVATE KEY", Bytes: x509.MarshalPKCS1PrivateKey(otherKey)})
	return map[string]string{
		"APP_GITHUB_APP_ID":         "Iv1.app",
		"APP_GITHUB_PRIVATE_KEY":    base64.StdEncoding.EncodeToString(key),
		"APP_GITHUB_ALLOWED_OWNERS": "Other, Kim-Desk",
	}
}

func lookupIn(variables map[string]string) func(string) (string, bool) {
	return func(name string) (string, bool) { value, set := variables[name]; return value, set }
}

func TestAGitHubSettingThatIsMissingOrMalformedIsNamedWithoutItsValue(t *testing.T) {
	const unset = "unset"
	text := base64.StdEncoding.EncodeToString([]byte("sentinel"))
	block := base64.StdEncoding.EncodeToString(pem.EncodeToMemory(&pem.Block{Type: "RSA PRIVATE KEY", Bytes: []byte("sentinel")}))
	for name, values := range map[string][]string{
		"APP_GITHUB_APP_ID":         {unset, "", " ", "sentinel id"},
		"APP_GITHUB_PRIVATE_KEY":    {unset, "", "sentinel!", text, block},
		"APP_GITHUB_ALLOWED_OWNERS": {unset, "sentinel,,other", "sentinel/repository", "sentinel other", ","},
	} {
		for _, value := range values {
			variables := githubVariables()
			if variables[name] = value; value == unset {
				delete(variables, name)
			}
			_, err := configuredGitHubApp(logging.Discard(), lookupIn(variables))
			if err == nil || !strings.Contains(err.Error(), name) {
				t.Errorf("%s=%q: %v", name, value, err)
				continue
			}
			for _, part := range []string{"sentinel", text, block} {
				if strings.Contains(err.Error(), part) {
					t.Errorf("%s: the error holds the value: %v", name, err)
				}
			}
		}
	}
}

func TestGitHubAppReadsTheEnvironment(t *testing.T) {
	for name, value := range githubVariables() {
		t.Setenv(name, value)
	}
	if _, err := GitHubApp(logging.Discard()); err != nil {
		t.Error(err)
	}
}

func TestTheAppActsOnlyForTheAllowedOwners(t *testing.T) {
	for _, c := range []struct {
		owners, account string
		allowed         bool
	}{
		{"Other, Kim-Desk", "kim-desk", true},
		{"Other, Kim-Desk", "OTHER", true},
		{"Other, Kim-Desk", "kim", false},
		{"Other, Kim-Desk", "\u212aim-desk", false}, // the Kelvin sign, which Unicode folds to k
		{"Other, Kim-Desk", "", false},
		{"", "kim-desk", false},
		{"", "", false},
	} {
		t.Run(fmt.Sprintf("%q of %q", c.account, c.owners), func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Method == http.MethodPost {
					_, _ = fmt.Fprint(w, `{"token": "ghs_secret", "expires_at": "2100-01-01T00:00:00Z"}`)
					return
				}
				_, _ = fmt.Fprintf(w, `{"id": 1, "account": {"login": %q}}`, c.account)
			}))
			defer server.Close()
			var log bytes.Buffer
			logger, err := serve.NewLogger(&log)
			if err != nil {
				t.Fatal(err)
			}
			variables := githubVariables()
			variables["APP_GITHUB_ALLOWED_OWNERS"] = c.owners
			app, err := configuredGitHubApp(logger, lookupIn(variables), github.WithAPIURL(server.URL))
			if err != nil {
				t.Fatal(err)
			}
			owner := c.account
			if owner == "" {
				owner = "kim-desk"
			}
			_, err = app.Token(t.Context(), owner+"/a", gateway.Permissions{gateway.Issues: gateway.ReadAccess})
			if c.allowed && err != nil || !c.allowed && !errors.Is(err, gateway.ErrOwnerNotAllowed) {
				t.Errorf("Token = %v", err)
			}
			if log.Len() == 0 || strings.Contains(log.String(), "ghs_") || strings.Contains(log.String(), "eyJ") {
				t.Errorf("log = %q", log.String())
			}
		})
	}
}
