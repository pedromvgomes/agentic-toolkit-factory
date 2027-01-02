package main

import (
	"context"
	"errors"
	"os/signal"
	"syscall"

	"go.vipengele.org/cli/spec"

	"github.com/pedromvgomes/agentic-toolkit-factory/source/server/internal/api"
	"github.com/pedromvgomes/agentic-toolkit-factory/source/server/internal/platform/serve"
)

// githubCommand is the "github" command, of what api does on GitHub.
func githubCommand() *spec.Command {
	repo := spec.StringFlag("repo", "the repository of the issue, as owner/name")
	issue := spec.IntFlag("issue", "the number of a throwaway issue")
	return &spec.Command{
		Name:    "github",
		Summary: "Act on GitHub as the Factory App",
		Commands: []*spec.Command{{
			Name:    "check",
			Summary: "Prove the Factory App against a throwaway issue",
			Description: "Read the APP_GITHUB_* settings and change an issue as the Factory App: add the label " +
				"factory-check, edit the title and body, close and reopen it, then put it back. Use a " +
				"throwaway issue. The repository keeps the factory-check label. One interrupt still puts " +
				"the issue back; a second ends the command at once.",
			Flags: []spec.Flag{repo, issue},
			Run: func(ctx context.Context, inv *spec.Invocation) error {
				if repo.Get(inv) == "" || issue.Get(inv) <= 0 {
					return errors.New("--repo and --issue have to be given")
				}
				logger, err := serve.NewLogger(inv.Env.Stderr)
				if err != nil {
					return err
				}
				app, err := api.GitHubApp(logger)
				if err != nil {
					return err
				}
				// Neither a closed pipe nor a closed terminal may end the process before the issue is put back.
				signal.Ignore(syscall.SIGPIPE, syscall.SIGHUP)
				return api.CheckGitHub(ctx, app, inv.Env.Stdout, repo.Get(inv), issue.Get(inv))
			},
		}},
	}
}
