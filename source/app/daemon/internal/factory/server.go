// Package factory serves the REST API by forwarding each request to the Factory's server as the
// signed-in account.
package factory

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"sync"
	"time"

	"go.vipengele.org/commons/logging"
	"go.vipengele.org/commons/securityctx"
	"go.vipengele.org/httpclient"
	"go.vipengele.org/httpserver"

	"github.com/pedromvgomes/agentic-toolkit-factory/source/app/daemon/internal/admission"
)

// answerTimeout bounds one exchange with the server. It is shorter than the time the daemon's own
// server has to write an answer, so the page is told of a server that stalls.
const answerTimeout = 25 * time.Second

// Settings are what the daemon forwards with.
type Settings struct {
	// Server is the origin of the Factory's server: https, or http on a loopback host.
	Server string
	SignIn SignIn
}

// SignIn holds whom the daemon is signed in as. It is safe for concurrent use.
type SignIn interface {
	// Source returns the source of the account's Google ID tokens, or nil while nobody is signed in.
	// Each sign-in has a source of its own, a pointer: a token is kept for as long as Source returns
	// the source it came from.
	Source() httpclient.TokenSource

	// Forget ends the sign-in that source belongs to, because the server does not allow its account.
	// It leaves a later sign-in alone.
	Forget(ctx context.Context, source httpclient.TokenSource)
}

// SignedOut is the SignIn of nobody.
type SignedOut struct{}

// Source returns nil.
func (SignedOut) Source() httpclient.TokenSource { return nil }

// Forget does nothing.
func (SignedOut) Forget(context.Context, httpclient.TokenSource) {}

// New returns the server that forwards /api/v1/ to settings.Server. Every request, but for a CORS
// preflight from one of origins, needs the bearer token credential returns, and that token is never
// sent on. A request that carries an Origin header is served only when origins lists it. addr is the
// loopback address the server is to be served on.
func New(
	ctx context.Context, settings Settings, addr string, origins []string, credential func() string,
	logger *logging.Logger,
) (*http.Server, error) {
	origin, err := parseOrigin(settings.Server)
	if err != nil {
		return nil, err
	}
	client, err := httpclient.New(
		httpclient.WithLogger(logger),
		// The client's own filter of this name sends on the correlation ID of the request.
		httpclient.WithFilter(httpclient.NewFilter("execution-context", httpclient.OrderExecutionContext,
			func(next httpclient.Transport) httpclient.Transport { return next })),
	)
	if err != nil {
		return nil, err
	}
	forward := &forwarder{origin: origin, signIn: settings.SignIn, anonymous: client}
	mux := http.NewServeMux()
	mux.Handle("/api/v1/", httpserver.Handler(forward.serve))
	builder, err := admission.New(mux, addr, origins, logger)
	if err != nil {
		return nil, err
	}
	return builder.ErrorHandler(httpserver.ProblemDetails()).
		BearerTokenFunc(credential, securityctx.User("app")).Build(ctx)
}

// parseOrigin returns the URL of server, which is an origin that a token may be sent to: anything but
// https would send it in cleartext over the network.
func parseOrigin(server string) (*url.URL, error) {
	u, err := url.Parse(server)
	if err != nil || u.Hostname() == "" || server != u.Scheme+"://"+u.Host {
		return nil, fmt.Errorf("the server %q is not an origin, such as https://factory.example", server)
	}
	ip := net.ParseIP(u.Hostname())
	loopback := u.Hostname() == "localhost" || ip != nil && ip.IsLoopback()
	if u.Scheme != "https" && (u.Scheme != "http" || !loopback) {
		return nil, fmt.Errorf("the server %q is not https, which only a loopback address may be", server)
	}
	return u, nil
}

// forwarder sends requests on to the server.
type forwarder struct {
	origin *url.URL
	signIn SignIn
	// anonymous sends no token. The client of each sign-in is derived from it.
	anonymous *httpclient.Client

	mu     sync.Mutex
	source httpclient.TokenSource
	client *httpclient.Client // sends the tokens of source
}

// clientOf returns the client that sends the tokens of source. The client keeps the token it last
// got, so another sign-in never shares it.
func (f *forwarder) clientOf(source httpclient.TokenSource) (*httpclient.Client, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.source == source {
		return f.client, nil
	}
	auth, err := httpclient.OAuth2(source, httpclient.WithOAuth2BoundOrigin(f.origin.String()))
	if err != nil {
		return nil, err
	}
	client, err := f.anonymous.With(httpclient.WithFilter(auth))
	if err != nil {
		return nil, err
	}
	f.source, f.client = source, client
	return client, nil
}

func (f *forwarder) serve(w http.ResponseWriter, r *http.Request) error {
	source := f.signIn.Source()
	if source == nil {
		return signedOut()
	}
	client, err := f.clientOf(source)
	if err != nil {
		return err
	}
	// Held whole, so that the request can be sent again with a renewed token.
	body, err := io.ReadAll(r.Body)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(r.Context(), answerTimeout)
	defer cancel()
	target := *r.URL
	target.Scheme, target.Host = f.origin.Scheme, f.origin.Host
	request, err := http.NewRequestWithContext(ctx, r.Method, target.String(), bytes.NewReader(body))
	if err != nil {
		return err
	}
	copyHeaders(request.Header, r.Header, "Content-Type", "Accept", "If-None-Match")

	response, err := client.RoundTrip(request)
	if refused := (*httpclient.TokenRefusedError)(nil); errors.As(err, &refused) {
		return signedOut()
	}
	if err != nil {
		return unreachable(r.Method, err)
	}
	defer func() { _ = response.Body.Close() }()
	// Read whole before anything is answered, so that an answer cut short is not passed on as complete.
	answer, err := io.ReadAll(response.Body)
	if err != nil {
		return unreachable(r.Method, err)
	}
	if response.StatusCode == http.StatusForbidden && codeOf(answer) == "forbidden" {
		f.signIn.Forget(ctx, source)
		return &httpserver.Rejection{
			Status: http.StatusForbidden, Code: "account_not_allowed", Message: "This account is not allowed.",
		}
	}
	copyHeaders(w.Header(), response.Header, "Content-Type", "ETag")
	w.WriteHeader(response.StatusCode)
	_, _ = w.Write(answer) // fails only when the caller is gone
	return nil
}

// copyHeaders sets each of names in to as it is in from. One that from lacks is set to nil, which
// keeps net/http from guessing a Content-Type.
func copyHeaders(to, from http.Header, names ...string) {
	for _, name := range names {
		to[http.CanonicalHeaderKey(name)] = from.Values(name)
	}
}

// codeOf returns the code of a problem, or nothing when body holds none.
func codeOf(body []byte) string {
	var problem struct {
		Code string `json:"code"`
	}
	_ = json.Unmarshal(body, &problem)
	return problem.Code
}

func signedOut() error {
	return &httpserver.Rejection{
		Status: http.StatusUnauthorized, Code: httpserver.CodeUnauthenticated, Message: "Not signed in",
	}
}

// unreachable is the answer when the server gave none. The page shows the message of a code it does
// not know, so this one is worded as the page words a daemon it cannot reach.
func unreachable(method string, err error) error {
	message := "The Factory cannot be reached."
	if method != http.MethodGet && method != http.MethodHead {
		message = "The Factory cannot be reached, so it is not known whether this was done."
	}
	return &httpserver.Rejection{
		Status: http.StatusBadGateway, Code: "factory_unreachable", Message: message, Err: err,
	}
}
