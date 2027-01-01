// Package closed serves a service that has no operation.
package closed

import (
	"context"
	"net/http"

	"go.vipengele.org/commons/logging"
	"go.vipengele.org/httpserver"
	"go.vipengele.org/httpserver/health"
)

// Server returns a server that answers /livez and /readyz and refuses every other request with 404.
func Server(ctx context.Context, addr string, logger *logging.Logger) (*http.Server, error) {
	probes := health.New().Handler()
	handler := httpserver.Handler(func(w http.ResponseWriter, r *http.Request) error {
		if path := r.URL.EscapedPath(); path == "/livez" || path == "/readyz" {
			probes.ServeHTTP(w, r)
			return nil
		}
		return &httpserver.Rejection{Status: http.StatusNotFound, Code: httpserver.CodeNotFound, Message: "not found"}
	})
	return httpserver.New(handler).Addr(addr).Logger(logger).ErrorHandler(httpserver.ProblemDetails()).Build(ctx)
}
