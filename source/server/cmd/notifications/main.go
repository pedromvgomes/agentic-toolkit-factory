// Command notifications is the Factory's notifications service.
package main

import (
	"os"

	"github.com/pedromvgomes/agentic-toolkit-factory/source/server/internal/notifications"
	"github.com/pedromvgomes/agentic-toolkit-factory/source/server/internal/platform/serve"
)

func main() {
	os.Exit(serve.App("agtk-factory-notifications", 8790, notifications.Server).Execute())
}
