package api

import (
	"encoding/base64"
	"errors"
	"fmt"
	"os"
	"regexp"
	"slices"

	"go.vipengele.org/commons/logging"
	"go.vipengele.org/config"
	"go.vipengele.org/github"

	"github.com/pedromvgomes/agentic-toolkit-factory/source/server/internal/api/github/gateway"
)

// githubSettings are read from the variables of their names under APP. Each has to be set.
type githubSettings struct {
	// GithubAppId is the Factory App's client ID or app ID.
	GithubAppId string
	// GithubPrivateKey is the PEM file of the App's private key, encoded as base64.
	GithubPrivateKey string
	// GithubAllowedOwners are the accounts the App acts for. An empty list is nobody.
	GithubAllowedOwners []string
}

// githubName matches an app ID, a client ID and an account's name.
var githubName = regexp.MustCompile(`^[A-Za-z0-9._-]+$`)

// GitHubApp returns the gateway to GitHub of the Factory App that the settings name.
func GitHubApp(logger *logging.Logger) (*gateway.FactoryApp, error) {
	return configuredGitHubApp(logger, os.LookupEnv)
}

// configuredGitHubApp returns the gateway of the settings lookup finds. Its errors name a setting and
// never its value.
func configuredGitHubApp(
	logger *logging.Logger, lookup func(string) (string, bool), options ...github.Option,
) (*gateway.FactoryApp, error) {
	loaded, err := config.Load(githubSettings{}, config.Env("APP", lookup))
	if err != nil {
		return nil, err
	}
	settings := loaded.Value()
	if !githubName.MatchString(settings.GithubAppId) {
		return nil, errors.New("APP_GITHUB_APP_ID is missing or is not an app ID or a client ID")
	}
	// Only a variable that is not set leaves the list nil.
	if settings.GithubAllowedOwners == nil {
		return nil, errors.New("APP_GITHUB_ALLOWED_OWNERS is missing")
	}
	for _, owner := range settings.GithubAllowedOwners {
		if !githubName.MatchString(owner) {
			return nil, errors.New("APP_GITHUB_ALLOWED_OWNERS is not a list of account names separated by commas")
		}
	}
	key, err := base64.StdEncoding.DecodeString(settings.GithubPrivateKey)
	if err != nil || len(key) == 0 {
		return nil, errors.New("APP_GITHUB_PRIVATE_KEY is missing or is not base64")
	}
	allowed := func(account string) bool {
		return slices.ContainsFunc(settings.GithubAllowedOwners, func(owner string) bool {
			return equalFoldASCII(account, owner)
		})
	}
	app, err := gateway.NewFactoryApp(settings.GithubAppId, key, allowed, logger, options...)
	if err != nil {
		// The other arguments are checked, and the library's error about a key quotes none of it.
		return nil, fmt.Errorf("APP_GITHUB_PRIVATE_KEY: %w", err)
	}
	return app, nil
}
