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
	"strings"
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
	// Handled is the file that keeps what became of each inbox item's notification, or empty to keep none.
	Handled string
}

// SignIn holds whom the daemon is signed in as. It is safe for concurrent use.
type SignIn interface {
	// Source returns the source of the account's Google ID tokens, or nil while nobody is signed in.
	// Each sign-in has a source of its own, a pointer: a token is kept for as long as Source returns
	// the source it came from.
	Source() httpclient.TokenSource

	// Unread reports whether a stored sign-in could not be read and may still be taken up. Source returns
	// nil meanwhile, although nobody has signed out.
	Unread() bool

	// Changed returns a channel that is closed once Source returns another source than now, or once a
	// sign-in that was Unread is signed out. It is nil when neither ever happens.
	Changed() <-chan struct{}

	// Forget ends the sign-in that source belongs to, because the server does not allow its account.
	// It leaves a later sign-in alone.
	Forget(ctx context.Context, source httpclient.TokenSource)

	// Session returns the session now.
	Session() Session

	// Start starts a sign-in and returns at once. Session tells what becomes of it.
	Start(ctx context.Context)

	// End signs out, and fails when the sign-in could not be forgotten for good.
	End(ctx context.Context) error

	// Stop is called once, before the daemon exits and after its last request. It waits for what a
	// renewal still has to store.
	Stop(ctx context.Context)
}

// New returns the server that forwards /api/v1/ to settings.Server and serves the session of
// settings.SignIn. Every request, but for a CORS preflight from one of origins, needs the bearer token
// credential returns, and that token is never sent on. A request that carries an Origin header is served
// only when origins lists it. addr is the loopback address the server is to be served on. The Inbox reads
// from the same server and is signalled when a request changes the notification settings.
func New(
	ctx context.Context, settings Settings, addr string, origins []string, credential func() string,
	logger *logging.Logger,
) (*http.Server, *Inbox, error) {
	origin, err := ParseOrigin(settings.Server)
	if err != nil {
		return nil, nil, err
	}
	client, err := newClient(logger)
	if err != nil {
		return nil, nil, err
	}
	forward := &forwarder{
		origin: origin, signIn: settings.SignIn, anonymous: client, direct: httpclient.NewEngineWithRedirects(stay),
	}
	inbox := newInbox(forward, logger)
	forward.settingsWritten = inbox.signal
	mux := http.NewServeMux()
	mux.Handle("/api/v1/", httpserver.Handler(forward.serve))
	handleSession(mux, settings.SignIn)
	builder, err := admission.New(mux, addr, origins, logger)
	if err != nil {
		return nil, nil, err
	}
	server, err := builder.ErrorHandler(httpserver.ProblemDetails()).
		BearerTokenFunc(credential, securityctx.User("app")).Build(ctx)
	if err != nil {
		return nil, nil, err
	}
	return server, inbox, nil
}

// newClient returns a client that sends no token.
func newClient(logger *logging.Logger) (*httpclient.Client, error) {
	return httpclient.New(
		httpclient.WithLogger(logger),
		// The client's own filter of this name sends on the correlation ID of the request.
		httpclient.WithFilter(httpclient.NewFilter("execution-context", httpclient.OrderExecutionContext,
			func(next httpclient.Transport) httpclient.Transport { return next })),
	)
}

// clientOf returns client with the tokens of source, which it sends to origin alone. A path is resolved
// against origin.
func clientOf(client *httpclient.Client, origin *url.URL, source httpclient.TokenSource) (*httpclient.Client, error) {
	auth, err := httpclient.OAuth2(source, httpclient.WithOAuth2BoundOrigin(origin.String()))
	if err != nil {
		return nil, err
	}
	return client.With(httpclient.WithBaseURL(origin.String()), httpclient.WithFilter(auth))
}

// ParseOrigin returns the URL of server, which is an origin that a token may be sent to: anything but
// https would send it in cleartext over the network.
func ParseOrigin(server string) (*url.URL, error) {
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
	// direct follows no redirect.
	direct *httpclient.Engine
	// settingsWritten is called after a request that may have changed the notification settings.
	settingsWritten func()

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
	client, err := clientOf(f.anonymous, f.origin, source)
	if err != nil {
		return nil, err
	}
	f.source, f.client = source, client
	return client, nil
}

// directClientOf returns the client that sends the tokens of source and follows no redirect. It shares its
// token with the one clientOf returns.
func (f *forwarder) directClientOf(source httpclient.TokenSource) (*httpclient.Client, error) {
	client, err := f.clientOf(source)
	if err != nil {
		return nil, err
	}
	return client.With(httpclient.WithEngine(f.direct))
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
	request, err := http.NewRequestWithContext(ctx, r.Method, f.origin.String(), bytes.NewReader(body))
	if err != nil {
		return err
	}
	request.URL.Path, request.URL.RawPath, request.URL.RawQuery = r.URL.Path, r.URL.RawPath, r.URL.RawQuery
	copyHeaders(request.Header, r.Header, "Content-Type", "Accept", "If-None-Match")

	if r.Method != http.MethodGet && r.Method != http.MethodHead && strings.HasPrefix(r.URL.Path, notificationsPath) {
		// Whatever becomes of the answer, since the server may have done it all the same.
		defer f.settingsWritten()
	}
	response, err := client.RoundTrip(request)
	if refused := (*httpclient.TokenRefusedError)(nil); errors.As(err, &refused) {
		if endsGrant(refused) {
			return signedOut()
		}
		return clientRefused(err)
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
	if notAllowed(response.StatusCode, answer) {
		f.signIn.Forget(ctx, source)
		return &httpserver.Rejection{
			Status: http.StatusForbidden, Code: codeAccountNotAllowed, Message: messageNotAllowed,
		}
	}
	copyHeaders(w.Header(), response.Header, "Content-Type", "ETag")
	w.WriteHeader(response.StatusCode)
	// nosemgrep: go.lang.security.audit.xss.no-direct-write-to-responsewriter.no-direct-write-to-responsewriter -- the server's API answer goes on under its own Content-Type, and no HTML is built here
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

// notAllowed reports whether an answer of the server says that it does not allow the account.
func notAllowed(status int, body []byte) bool {
	var problem struct {
		Code string `json:"code"`
	}
	_ = json.Unmarshal(body, &problem)
	return status == http.StatusForbidden && problem.Code == "forbidden"
}

func signedOut() error {
	return &httpserver.Rejection{
		Status: http.StatusUnauthorized, Code: httpserver.CodeUnauthenticated, Message: "Not signed in",
	}
}

// clientRefused is the answer when Google will not renew for the app's client. The sign-in is kept.
func clientRefused(err error) error {
	return &httpserver.Rejection{
		Status: http.StatusBadGateway, Code: "google_client_refused",
		Message: "Google did not accept the app's client. Check google.client_id and google.client_secret in config.yaml.",
		Err:     err,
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
