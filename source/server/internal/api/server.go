// Package api is the api service: it serves the REST API of contracts/rest-api.
package api

import (
	"context"
	"errors"
	"net/http"

	restapi "github.com/pedromvgomes/agentic-toolkit-factory/contracts/rest-api"
	"go.vipengele.org/commons/logging"
	"go.vipengele.org/commons/securityctx"
	"go.vipengele.org/httpserver"
	"go.vipengele.org/httpserver/openapi"

	"github.com/pedromvgomes/agentic-toolkit-factory/source/server/internal/api/version/controller"
)

// Server returns the service's server. It admits nobody: every secured request is a 401.
func Server(ctx context.Context, addr string, logger *logging.Logger) (*http.Server, error) {
	return newServer(ctx, addr, logger, release(), refuseAll{}, refuseAll{})
}

// newServer returns the server of the whole contract. An operation no controller serves is a 501.
func newServer(
	ctx context.Context, addr string, logger *logging.Logger, version controller.Version,
	authenticator httpserver.Authenticator, authorizer openapi.Authorizer,
) (*http.Server, error) {
	api := openapi.New(restapi.Document).
		Controller(controller.New(version)).
		CatchAll(notImplemented).
		Authorizer(authorizer)
	return httpserver.New(api).Addr(addr).Logger(logger).Authenticator(httpserver.Static(authenticator)).Build(ctx)
}

func notImplemented(context.Context, *openapi.Request[any]) (*openapi.Response[any], error) {
	return nil, &httpserver.Rejection{Status: http.StatusNotImplemented, Code: "not_implemented", Message: "not implemented"}
}

// refuseAll authenticates no request and authorizes no caller.
type refuseAll struct{}

func (refuseAll) Authenticate(*http.Request) (securityctx.Principal, error) {
	return nil, errors.New("nobody is admitted")
}

func (refuseAll) Challenge() string { return "Bearer" }

func (refuseAll) Authorize(context.Context, securityctx.Principal, *openapi.Declaration) (bool, error) {
	return false, nil
}
