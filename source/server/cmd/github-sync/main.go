// Command github-sync is the Factory's github-sync service.
package main

import (
	"os"

	"github.com/pedromvgomes/agentic-toolkit-factory/source/server/internal/githubsync"
	"github.com/pedromvgomes/agentic-toolkit-factory/source/server/internal/platform/serve"
)

func main() {
	os.Exit(serve.App("agtk-factory-github-sync", 8788, githubsync.Server).Execute())
}
