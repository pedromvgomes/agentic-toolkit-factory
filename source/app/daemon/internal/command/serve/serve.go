// Package serve provides the "serve" command, which serves the REST API contract on a loopback
// port, from the Factory's server or from mock cases, until it is interrupted or, when it reads its
// credential there, its standard input ends.
package serve

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"go.vipengele.org/cli/spec"
	"go.vipengele.org/commons/logging"
	"go.vipengele.org/httpserver"

	"github.com/pedromvgomes/agentic-toolkit-factory/source/app/daemon/internal/factory"
	"github.com/pedromvgomes/agentic-toolkit-factory/source/app/daemon/internal/mock"
)

const (
	defaultPort = 4710
	// drainGrace is how long requests in flight have to finish after an interrupt.
	drainGrace = 5 * time.Second
)

// ErrNoCredential is the error the command returns without --mock when it is given no credential: the
// daemon then acts for the maintainer, so it never admits any program on the machine.
var ErrNoCredential = errors.New("serve without --mock requires --credential-stdin")

// New returns the "serve" command, whose mock mode answers from cases. Without --mock nobody is
// signed in, so the server, a name that never resolves, is not called.
func New(cases fs.FS) *spec.Command {
	return newCommand(cases, func(*spec.Invocation) (factory.Settings, error) {
		return factory.Settings{Server: "https://factory.invalid", SignIn: factory.SignedOut{}}, nil
	})
}

// newCommand returns the "serve" command. settings is called only without --mock.
func newCommand(cases fs.FS, settings func(*spec.Invocation) (factory.Settings, error)) *spec.Command {
	mockFlag := spec.BoolFlag("mock", "serve mock data; nothing is stored and no setting is read")
	portFlag := spec.IntFlag("port", "port on 127.0.0.1; 0 takes a free one", spec.Default(defaultPort))
	originFlag := spec.StringSliceFlag("allow-origin",
		"origin of a web page that may call the daemon, such as http://localhost:5173; repeatable")
	credentialFlag := spec.BoolFlag("credential-stdin",
		"read a credential from the first line of standard input, admit only requests that carry it as a "+
			"bearer token, and end when standard input ends; required without --mock")
	return &spec.Command{
		Name:    "serve",
		Summary: "Serve the REST API on this machine",
		Description: "Serve the REST API on 127.0.0.1 until interrupted, and print the address it " +
			"listens on.",
		Flags: []spec.Flag{mockFlag, portFlag, originFlag, credentialFlag},
		Run: func(ctx context.Context, inv *spec.Invocation) error {
			if !mockFlag.Get(inv) && !credentialFlag.Get(inv) {
				return ErrNoCredential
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
			serving, end := context.WithCancel(ctx)
			defer end()
			var credential func() string
			if credentialFlag.Get(inv) {
				line, err := awaitCredential(ctx, inv.Env.Stdin, end)
				if err != nil {
					return err
				}
				credential = func() string { return line }
			}
			addr := net.JoinHostPort("127.0.0.1", strconv.Itoa(portFlag.Get(inv)))
			var server *http.Server
			if mockFlag.Get(inv) {
				server, err = mock.New(ctx, cases, addr, origins, credential, logger)
			} else {
				var configured factory.Settings
				if configured, err = settings(inv); err != nil {
					return err
				}
				server, err = factory.New(ctx, configured, addr, origins, credential, logger)
			}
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
			// Only serving ends with standard input: an input that ends during the start would otherwise
			// fail the start instead of ending the daemon as an interrupt does.
			return httpserver.ServeListener(serving, server, listener, drainGrace)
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
