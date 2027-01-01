// Command api is the Factory's api service.
package main

import (
	"os"

	"github.com/pedromvgomes/agentic-toolkit-factory/source/server/internal/api"
	"github.com/pedromvgomes/agentic-toolkit-factory/source/server/internal/platform/serve"
)

func main() {
	os.Exit(serve.App("agtk-factory-api", 8787, api.Server).Execute())
}
