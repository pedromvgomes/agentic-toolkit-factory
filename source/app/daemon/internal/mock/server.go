// Package mock serves the REST API contract from written cases, to any caller or only to those that
// hold a credential, and without reaching anything else.
package mock

import (
	"context"
	"embed"
	"encoding/json"
	"fmt"
	"io/fs"
	"maps"
	"net/http"
	"slices"
	"strings"

	restapi "github.com/pedromvgomes/agentic-toolkit-factory/contracts/rest-api"
	"go.vipengele.org/commons/logging"
	"go.vipengele.org/commons/securityctx"
	"go.vipengele.org/httpserver"
	"go.vipengele.org/httpserver/openapi"
)

//go:embed cases
var embedded embed.FS

// Cases are the mock cases the daemon is built with.
var Cases fs.FS = embedded

// New returns the server of the contract's operations, answered from the .yaml files of cases.
// A nil credential asks no caller for credentials. Otherwise every request, but for a CORS preflight
// from one of origins, needs the bearer token credential returns, and an empty one admits nobody. A
// request that carries an Origin header is served only when origins lists it. addr is the loopback
// address the server is to be served on.
func New(
	ctx context.Context, cases fs.FS, addr string, origins []string, credential func() string, logger *logging.Logger,
) (*http.Server, error) {
	loaded, err := openapi.LoadCases(ctx, cases, restapi.Document)
	if err != nil {
		return nil, fmt.Errorf("mock cases: %w", err)
	}
	api := openapi.New(restapi.Document).CatchAll(checked(loaded.Answer)).Authorizer(allowAll{})
	var builder *httpserver.Builder
	if credential == nil {
		builder = httpserver.New(api).Authenticator(httpserver.Static(acceptAll{}))
	} else {
		builder = httpserver.New(closed{api}).BearerTokenFunc(credential, caller)
	}
	builder.Addr(addr).Logger(logger).AllowedOrigins(origins...)
	// Without CORS the server still refuses every Origin, and Build refuses CORS with no origin.
	if len(origins) > 0 {
		methods, err := contractMethods()
		if err != nil {
			return nil, err
		}
		builder.CORS(httpserver.CORSOptions{
			Methods:       methods,
			Headers:       []string{"Authorization", "Content-Type", "If-None-Match"},
			ExposeHeaders: []string{"ETag"},
		})
	}
	return builder.Build(ctx)
}

// checked refuses a listPullRequests query the contract calls invalid, and has answer answer every
// other request. A case cannot express the refusal: it names values a request has, not ones it
// lacks, and the contract's schema does not tie state, since and cursor together.
func checked(answer openapi.Handler[any, any]) openapi.Handler[any, any] {
	return func(ctx context.Context, req *openapi.Request[any]) (*openapi.Response[any], error) {
		if req.Operation.ID == "listPullRequests" {
			states, _ := req.Query["state"].([]any)
			merged := slices.Contains(states, any("merged"))
			_, since := req.Query["since"]
			_, cursor := req.Query["cursor"]
			var broken string
			switch {
			case merged && slices.ContainsFunc(states, func(state any) bool { return state != "merged" }):
				broken = "state=merged is asked alone"
			case merged && !since:
				broken = "state=merged requires since"
			case !merged && (since || cursor):
				broken = "since and cursor require state=merged"
			}
			if broken != "" {
				return nil, &httpserver.Rejection{Status: http.StatusBadRequest, Code: httpserver.CodeBadRequest, Message: broken}
			}
		}
		return answer(ctx, req)
	}
}

// contractMethods returns every HTTP method an operation of the contract has.
func contractMethods() ([]string, error) {
	var document struct {
		Paths map[string]map[string]json.RawMessage `json:"paths"`
	}
	if err := json.Unmarshal(restapi.Document, &document); err != nil {
		return nil, fmt.Errorf("contract: %w", err)
	}
	methods := map[string]bool{}
	for _, item := range document.Paths {
		for key := range item {
			// The other keys of a path item, such as "parameters", are not methods.
			switch method := strings.ToUpper(key); method {
			case http.MethodGet, http.MethodHead, http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete:
				methods[method] = true
			}
		}
	}
	return slices.Sorted(maps.Keys(methods)), nil
}

// caller is whom every request that is let in runs as.
var caller = securityctx.User("mock")

// closed is an API none of whose requests skips authentication. An openapi.API on its own opens the
// health probes and every operation the contract declares without security.
type closed struct{ *openapi.API }

func (c closed) ConfigureServer(ctx context.Context, info httpserver.ServerInfo) (httpserver.HandlerConfig, error) {
	config, err := c.API.ConfigureServer(ctx, info)
	config.Unauthenticated = nil
	return config, err
}

// acceptAll authenticates every request, whatever credentials it carries or lacks. Only the mock
// server may use it.
type acceptAll struct{}

func (acceptAll) Authenticate(*http.Request) (securityctx.Principal, error) {
	return caller, nil
}

func (acceptAll) Challenge() string { return "" }

// allowAll lets every caller run every operation. Only the mock server may use it.
type allowAll struct{}

func (allowAll) Authorize(context.Context, securityctx.Principal, *openapi.Declaration) (bool, error) {
	return true, nil
}
