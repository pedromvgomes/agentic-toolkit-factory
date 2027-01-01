// Package api is the api service: it serves the REST API of contracts/rest-api.
package api

import (
	"context"
	"net/http"
	"os"

	restapi "github.com/pedromvgomes/agentic-toolkit-factory/contracts/rest-api"
	"go.vipengele.org/commons/logging"
	"go.vipengele.org/config"
	"go.vipengele.org/httpserver"
	"go.vipengele.org/httpserver/openapi"

	"github.com/pedromvgomes/agentic-toolkit-factory/source/server/internal/api/version/controller"
)

// settings are read from the variables of their names under APP.
type settings struct {
	// GoogleClientIds holds the OAuth client IDs a token may be issued for. While it is empty or holds an
	// empty one, nobody is admitted.
	GoogleClientIds []string
	// AllowedEmail is the one Google account that is admitted, or empty for nobody.
	AllowedEmail string
	// AllowedHost is a host name that is served beside localhost and IP literals, or empty for none.
	AllowedHost string
}

// Server returns the service's server, which admits the Google account its settings name.
func Server(ctx context.Context, addr string, logger *logging.Logger) (*http.Server, error) {
	return configuredServer(ctx, addr, logger, os.LookupEnv, http.DefaultTransport)
}

// configuredServer returns the server of the settings lookup finds. It fetches Google's keys through
// transport.
func configuredServer(
	ctx context.Context, addr string, logger *logging.Logger,
	lookup func(string) (string, bool), transport http.RoundTripper,
) (*http.Server, error) {
	loaded, err := config.Load(settings{}, config.Env("APP", lookup))
	if err != nil {
		return nil, err
	}
	signIn := newGoogleSignIn(ctx, loaded.Value(), logger, transport)
	return newServer(ctx, addr, logger, release(), loaded.Value().AllowedHost, signIn, signIn)
}

// newServer returns the server of the whole contract. An operation no controller serves is a 501.
// Beside localhost and IP literals it serves only allowedHost, where an empty one names no host.
func newServer(
	ctx context.Context, addr string, logger *logging.Logger, version controller.Version, allowedHost string,
	authenticator httpserver.Authenticator, authorizer openapi.Authorizer,
) (*http.Server, error) {
	api := openapi.New(restapi.Document).
		Controller(controller.New(version)).
		CatchAll(notImplemented).
		Authorizer(authorizer)
	return httpserver.New(api).Addr(addr).Logger(logger).AllowedHosts(allowedHost).
		Authenticator(httpserver.Static(authenticator)).Build(ctx)
}

func notImplemented(context.Context, *openapi.Request[any]) (*openapi.Response[any], error) {
	return nil, &httpserver.Rejection{Status: http.StatusNotImplemented, Code: "not_implemented", Message: "not implemented"}
}
