package mock

import (
	"context"
	"net/http"
	"strings"

	"github.com/coder/websocket"
	"go.vipengele.org/httpserver"
	"go.vipengele.org/httpserver/openapi"
)

// front is the contract's API behind a mux that serves the mock's own routes and the signal route. An
// openapi.API gives its handlers no way to take over the connection, which a WebSocket needs.
type front struct {
	*openapi.API
	mock *Mock
	// closed has no request skip authentication. The API on its own opens the health probes and every
	// operation the contract declares without security.
	closed bool
}

func (f front) ConfigureServer(ctx context.Context, info httpserver.ServerInfo) (httpserver.HandlerConfig, error) {
	config, err := f.API.ConfigureServer(ctx, info)
	if err != nil {
		return config, err
	}
	mux := http.NewServeMux()
	mux.Handle("/", config.Handler)
	mux.Handle("GET /api/v1/inbox/signals", httpserver.Handler(f.mock.serveSignals))
	for name, act := range map[string]func(){
		"arrival": f.mock.arrive, "settlement": f.mock.settle, "clearance": f.mock.clearance,
		"outage": f.mock.outage, "recovery": f.mock.recovery, "reset": f.mock.reset,
	} {
		mux.HandleFunc("POST /daemon/v1/mock/"+name, func(w http.ResponseWriter, _ *http.Request) {
			act()
			w.WriteHeader(http.StatusNoContent)
		})
	}
	config.Handler = mux
	if f.closed {
		config.Unauthenticated = nil
	}
	return config, nil
}

// serveSignals sends a message on a WebSocket after each change, until the client or the server ends.
// The timeouts of the server do not end it: net/http clears the deadlines of a connection that is
// taken over.
func (m *Mock) serveSignals(w http.ResponseWriter, r *http.Request) error {
	if r.URL.RawQuery != "" || !strings.EqualFold(r.Header.Get("Upgrade"), "websocket") {
		return &httpserver.Rejection{
			Status: http.StatusBadRequest, Code: httpserver.CodeBadRequest,
			Message: "the request is not a WebSocket upgrade without a query",
		}
	}
	// A client that is connected misses no change, so the subscription comes before the connection.
	changes, stop := m.Subscribe()
	defer stop()
	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{
		// The server has already refused every origin but the listed ones.
		InsecureSkipVerify: true,
	})
	if err != nil {
		return nil //nolint:nilerr // Accept has answered the request
	}
	defer func() { _ = conn.CloseNow() }()
	// net/http cancels the request's context when the server has stopped, and not when the client of a
	// connection that is taken over leaves. CloseRead does that.
	ctx := conn.CloseRead(r.Context())
	for {
		select {
		case <-ctx.Done():
			return nil
		case <-changes:
			if err := conn.Write(ctx, websocket.MessageText, []byte("changed")); err != nil {
				return nil //nolint:nilerr // the client has gone
			}
		}
	}
}
