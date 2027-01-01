// Command sessions is the Factory's sessions service.
package main

import (
	"os"

	"github.com/pedromvgomes/agentic-toolkit-factory/source/server/internal/platform/serve"
	"github.com/pedromvgomes/agentic-toolkit-factory/source/server/internal/sessions"
)

func main() {
	os.Exit(serve.App("agtk-factory-sessions", 8789, sessions.Server).Execute())
}
