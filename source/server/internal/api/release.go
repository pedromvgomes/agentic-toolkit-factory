package api

import (
	"cmp"

	"go.vipengele.org/cli/core/buildinfo"

	"github.com/pedromvgomes/agentic-toolkit-factory/source/server/internal/api/version/controller"
)

// release returns the release the program was stamped as, "dev" for what is not known. A build that
// is not a release is "dev" throughout, because buildinfo.Read fills an unstamped value from what Go
// records of the checkout.
func release() controller.Version {
	info := buildinfo.Read()
	if info.IsDev() {
		return controller.Version{Version: "dev", Commit: "dev"}
	}
	return controller.Version{Version: info.Version, Commit: cmp.Or(info.Commit, "dev")}
}
