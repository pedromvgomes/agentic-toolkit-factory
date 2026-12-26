// Command agtk-factory-app-daemon is the daemon of the Factory's Mac app.
package main

import (
	"os"

	cli "go.vipengele.org/cli/core"
	"go.vipengele.org/cli/spec"

	"github.com/pedromvgomes/agentic-toolkit-factory/source/app/daemon/internal/command/serve"
	"github.com/pedromvgomes/agentic-toolkit-factory/source/app/daemon/internal/mock"
)

func main() {
	os.Exit(newApp().Execute())
}

// identity is the tool's identity: the binary's name, its repository, the prefix of its
// environment variables and the directory it owns under the platform's roots.
func identity() spec.Identity {
	return spec.Identity{
		Name:      "agtk-factory-app-daemon",
		Owner:     "pedromvgomes",
		Repo:      "agentic-toolkit-factory",
		EnvPrefix: "AGTK_FACTORY_APP_DAEMON",
		DirName:   "agtk-factory-app-daemon",
	}
}

// newApp builds the App with the standard -v and --json flags and the daemon's commands. opts
// follow the standard options, so a test fixes what "version" prints with cli.WithBuildInfo. The App
// adds "version" itself; a command of that name added here makes the tree invalid.
func newApp(opts ...cli.Option) *cli.App {
	app := cli.New(identity(), append([]cli.Option{cli.WithVerbose(), cli.WithJSON()}, opts...)...)
	app.Add(serve.New(mock.Cases))
	return app
}
