// Command api is the Factory's api service.
package main

import (
	"os"

	"github.com/pedromvgomes/agentic-toolkit-factory/source/server/internal/api"
	"github.com/pedromvgomes/agentic-toolkit-factory/source/server/internal/platform/serve"
)

func main() {
	app := serve.App("agtk-factory-api", 8787, api.Server)
	app.Add(githubCommand())
	os.Exit(app.Execute())
}
