// Package mock serves the REST API contract from written cases, to any caller or only to those that
// hold a credential, and without reaching anything else. The inbox and the notification settings start
// as the cases have them and change in memory.
package mock

import (
	"context"
	"embed"
	"fmt"
	"io/fs"
	"net/http"
	"slices"

	restapi "github.com/pedromvgomes/agentic-toolkit-factory/contracts/rest-api"
	"go.vipengele.org/commons/logging"
	"go.vipengele.org/commons/securityctx"
	"go.vipengele.org/httpserver"
	"go.vipengele.org/httpserver/openapi"

	"github.com/pedromvgomes/agentic-toolkit-factory/source/app/daemon/internal/admission"
)

//go:embed cases
var embedded embed.FS

// Cases are the mock cases the daemon is built with.
var Cases fs.FS = embedded

// Load returns the mock of the contract's operations, answered from the .yaml files of cases and, for
// what can change, from memory.
func Load(ctx context.Context, cases fs.FS) (*Mock, error) {
	written, err := openapi.LoadCases(ctx, cases, restapi.Document)
	if err != nil {
		return nil, fmt.Errorf("mock cases: %w", err)
	}
	// A function takes the place of an operation's cases, so what alters a case reads it from another copy.
	answering, err := openapi.LoadCases(ctx, cases, restapi.Document)
	if err != nil {
		return nil, fmt.Errorf("mock cases: %w", err)
	}
	m := &Mock{cases: answering, subscribers: map[chan struct{}]struct{}{}}
	if err := m.seed(ctx, written); err != nil {
		return nil, err
	}
	return m, nil
}

// New returns the server of the mock Load returns for cases, as Server does.
func New(
	ctx context.Context, cases fs.FS, addr string, origins []string, credential func() string, logger *logging.Logger,
) (*http.Server, error) {
	m, err := Load(ctx, cases)
	if err != nil {
		return nil, err
	}
	return m.Server(ctx, addr, origins, credential, logger)
}

// Server returns the server of the contract's operations and of the routes that change the mock's inbox.
// A nil credential asks no caller for credentials. Otherwise every request, but for a CORS preflight
// from one of origins, needs the bearer token credential returns, and an empty one admits nobody. A
// request that carries an Origin header is served only when origins lists it. addr is the loopback
// address the server is to be served on.
func (m *Mock) Server(
	ctx context.Context, addr string, origins []string, credential func() string, logger *logging.Logger,
) (*http.Server, error) {
	api := openapi.New(restapi.Document).CatchAll(checked(m.cases.Answer)).Authorizer(allowAll{})
	authenticator := httpserver.Static(acceptAll{})
	if credential != nil {
		authenticator = httpserver.Static(httpserver.BearerToken(credential, caller))
	}
	builder, err := admission.New(front{API: api, mock: m, closed: credential != nil}, addr, origins, logger)
	if err != nil {
		return nil, err
	}
	return builder.Authenticator(authenticator).Build(ctx)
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

// caller is whom every request that is let in runs as.
var caller = securityctx.User("mock")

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
