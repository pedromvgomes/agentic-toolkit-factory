// Package serve provides the "serve" command, which serves the REST API contract on a loopback
// port until it is interrupted.
package serve

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"net"
	"net/url"
	"strconv"
	"strings"
	"time"

	"go.vipengele.org/cli/spec"
	"go.vipengele.org/commons/logging"
	"go.vipengele.org/httpserver"

	"github.com/pedromvgomes/agentic-toolkit-factory/source/app/daemon/internal/mock"
)

const (
	defaultPort = 4710
	// drainGrace is how long requests in flight have to finish after an interrupt.
	drainGrace = 5 * time.Second
)

// ErrMockOnly is the error the command returns without --mock: it has no other mode.
var ErrMockOnly = errors.New("only mock mode exists: run serve --mock")

// New returns the "serve" command, whose mock mode answers from cases.
func New(cases fs.FS) *spec.Command {
	mockFlag := spec.BoolFlag("mock", "serve mock data; nothing is stored and no setting is read")
	portFlag := spec.IntFlag("port", "port on 127.0.0.1; 0 takes a free one", spec.Default(defaultPort))
	originFlag := spec.StringSliceFlag("allow-origin",
		"origin of a web page that may call the daemon, such as http://localhost:5173; repeatable")
	return &spec.Command{
		Name:    "serve",
		Summary: "Serve the REST API on this machine",
		Description: "Serve the REST API on 127.0.0.1 until interrupted, and print the address it " +
			"listens on.",
		Flags: []spec.Flag{mockFlag, portFlag, originFlag},
		Run: func(ctx context.Context, inv *spec.Invocation) error {
			if !mockFlag.Get(inv) {
				return ErrMockOnly
			}
			origins := originFlag.Get(inv)
			for _, origin := range origins {
				if !isOrigin(origin) {
					return fmt.Errorf("--allow-origin %q is not an origin, such as http://localhost:5173", origin)
				}
			}
			logger, err := logging.New(logging.Options{Writer: inv.Env.Stderr})
			if err != nil {
				return err
			}
			addr := net.JoinHostPort("127.0.0.1", strconv.Itoa(portFlag.Get(inv)))
			server, err := mock.New(ctx, cases, addr, origins, logger)
			if err != nil {
				return err
			}
			listener, err := (&net.ListenConfig{}).Listen(ctx, "tcp4", addr)
			if err != nil {
				return err
			}
			if _, err := fmt.Fprintf(inv.Env.Stdout, "http://%s\n", listener.Addr()); err != nil {
				return errors.Join(err, listener.Close())
			}
			return httpserver.ServeListener(ctx, server, listener, drainGrace)
		},
	}
}

// isOrigin reports whether s is scheme://host[:port] and nothing more, the form of an Origin
// header. Anything else, "*" and "null" included, would match no request.
func isOrigin(s string) bool {
	u, err := url.Parse(s)
	return err == nil && u.Scheme != "" && u.Hostname() != "" && !strings.HasSuffix(u.Host, ":") &&
		strings.EqualFold(s, u.Scheme+"://"+u.Host)
}
