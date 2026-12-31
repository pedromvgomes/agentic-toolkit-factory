// Package serve provides the "serve" command, which serves the REST API contract on a loopback
// port, from the Factory's server or from mock cases, until it is interrupted or, when it reads its
// credential there, its standard input ends. After the address it prints the events of package notify.
package serve

import (
	"context"
	"errors"
	"fmt"
	"io"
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

// New returns the "serve" command, whose mock mode answers from cases.
func New(cases fs.FS) *spec.Command { return newCommand(cases, googleSettings) }

// newCommand returns the "serve" command. settings is called only without --mock.
func newCommand(cases fs.FS, settings func(*logging.Logger) (factory.Settings, error)) *spec.Command {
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
			"listens on. After it, one JSON object on each line says what the inbox gives to notify.",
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
			var notifications feed
			if mockFlag.Get(inv) {
				var data *mock.Mock
				if data, err = mock.Load(ctx, cases); err != nil {
					return err
				}
				notifications = mockFeed(data)
				server, err = data.Server(ctx, addr, origins, credential, logger)
			} else {
				var configured factory.Settings
				if configured, err = settings(logger); err != nil {
					return err
				}
				defer func() {
					stopping, cancel := context.WithTimeout(context.WithoutCancel(ctx), drainGrace)
					defer cancel()
					configured.SignIn.Stop(stopping)
				}()
				var inbox *factory.Inbox
				if server, inbox, err = factory.New(ctx, configured, addr, origins, credential, logger); err != nil {
					return err
				}
				notifications = factoryFeed(inbox, configured.Handled)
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
			return serveAndNotify(serving, server, listener, notifications, inv.Env.Stdout, logger)
		},
	}
}

// serveAndNotify serves server on listener and writes the events of notifications to out, until ctx ends
// or one of the two fails, which ends the other.
func serveAndNotify(
	ctx context.Context, server *http.Server, listener net.Listener, notifications feed, out io.Writer,
	logger *logging.Logger,
) error {
	ctx, end := context.WithCancel(ctx)
	defer end()
	notified := make(chan error, 1)
	go func() {
		// Without its events the daemon is of no use to the app, so it ends when one cannot be written.
		defer end()
		notified <- notifications.run(ctx, out, logger)
	}()
	err := httpserver.ServeListener(ctx, server, listener, drainGrace)
	end()
	select {
	case failed := <-notified:
		return errors.Join(err, failed)
	case <-time.After(drainGrace):
		return err // an output that nobody reads holds the write of an event
	}
}

// isOrigin reports whether s is scheme://host[:port] and nothing more, the form of an Origin
// header. Anything else, "*" and "null" included, would match no request.
func isOrigin(s string) bool {
	u, err := url.Parse(s)
	return err == nil && u.Scheme != "" && u.Hostname() != "" && !strings.HasSuffix(u.Host, ":") &&
		strings.EqualFold(s, u.Scheme+"://"+u.Host)
}
