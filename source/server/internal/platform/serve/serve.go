// Package serve provides the program of a service: its "serve" command, which listens on the
// addresses of APP_LISTEN and serves the service's server until it is interrupted.
package serve

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/netip"
	"strconv"
	"strings"
	"syscall"
	"time"

	cli "go.vipengele.org/cli/core"
	"go.vipengele.org/cli/spec"
	"go.vipengele.org/commons/logging"
	"go.vipengele.org/commons/redaction"
	"go.vipengele.org/config"
	"go.vipengele.org/httpserver"
)

// drainGrace is how long requests in flight have to finish after an interrupt.
const drainGrace = 5 * time.Second

// Build returns a server of the service, which is to be served on addr.
type Build func(ctx context.Context, addr string, logger *logging.Logger) (*http.Server, error)

// listenFunc has the signature of net.ListenConfig's Listen.
type listenFunc func(ctx context.Context, network, address string) (net.Listener, error)

type settings struct {
	// Listen holds the IP addresses to listen on, each on the service's port.
	Listen []string
}

// App returns the program called name, whose "serve" command serves build on port.
func App(name string, port int, build Build) *cli.App {
	app := cli.New(spec.Identity{
		Name:      name,
		Owner:     "pedromvgomes",
		Repo:      "agentic-toolkit-factory",
		EnvPrefix: strings.ToUpper(strings.ReplaceAll(name, "-", "_")),
		DirName:   name,
	}, cli.WithVerbose(), cli.WithJSON())
	app.Add(command(port, build, (&net.ListenConfig{}).Listen))
	return app
}

func command(port int, build Build, listen listenFunc) *spec.Command {
	return &spec.Command{
		Name:    "serve",
		Summary: "Serve the service",
		Description: fmt.Sprintf("Serve until interrupted, on port %d of each address in APP_LISTEN, "+
			"which is a list separated by commas and by default 127.0.0.1 and [::1].", port),
		Run: func(ctx context.Context, inv *spec.Invocation) error {
			loaded, err := config.Load(
				settings{Listen: []string{"127.0.0.1", "::1"}}, config.Env("APP", inv.Env.LookupEnv))
			if err != nil {
				return err
			}
			logger, err := NewLogger(inv.Env.Stderr)
			if err != nil {
				return err
			}
			listeners, err := bind(ctx, listen, loaded.Value().Listen, port, logger)
			if err != nil {
				return err
			}
			return serveAll(ctx, build, listeners, logger)
		},
	}
}

// NewLogger returns a logger that redacts the query of a request, which can carry a code.
func NewLogger(w io.Writer) (*logging.Logger, error) {
	return logging.New(logging.Options{Writer: w, Redaction: redaction.NewRedaction().Keys("query")})
}

// bind listens on port of each host. A host whose address family the machine lacks is skipped. Any
// other failure is an error, so that the service never runs beside a program that holds one of its
// addresses, and so receives what is meant for it.
func bind(
	ctx context.Context, listen listenFunc, hosts []string, port int, logger *logging.Logger,
) ([]net.Listener, error) {
	var listeners []net.Listener
	var skipped []error
	fail := func(err error) ([]net.Listener, error) {
		closeAll(listeners)
		return nil, err
	}
	for _, host := range hosts {
		host = strings.TrimSuffix(strings.TrimPrefix(host, "["), "]")
		// A name binds only one of the addresses it resolves to, and an empty host binds every interface.
		ip, err := netip.ParseAddr(host)
		if err != nil {
			return fail(fmt.Errorf("APP_LISTEN holds %q, which is not an IP address", host))
		}
		// "tcp" would bind 0.0.0.0 to IPv6 too, and then "::" could not be listed beside it.
		network := "tcp6"
		if ip.Is4() {
			network = "tcp4"
		}
		address := net.JoinHostPort(host, strconv.Itoa(port))
		listener, err := listen(ctx, network, address)
		switch {
		case err == nil:
			listeners = append(listeners, listener)
		// A loopback address that is not available is one the machine has no interface for.
		case errors.Is(err, syscall.EAFNOSUPPORT), errors.Is(err, syscall.EADDRNOTAVAIL) && ip.IsLoopback():
			logger.WarnContext(ctx, "skipped an address whose family this machine lacks", "address", address)
			skipped = append(skipped, err)
		default:
			return fail(fmt.Errorf("listen on %s: %w", address, err))
		}
	}
	if len(listeners) == 0 {
		return nil, fmt.Errorf("no address could be listened on: %w", errors.Join(skipped...))
	}
	return listeners, nil
}

func closeAll(listeners []net.Listener) {
	for _, listener := range listeners {
		_ = listener.Close() // the error that made the caller give up is the one to report
	}
}

// serveAll serves one server on each listener, since one cannot listen twice, until ctx ends or one
// of them fails, which ends the others.
func serveAll(ctx context.Context, build Build, listeners []net.Listener, logger *logging.Logger) error {
	servers := make([]*http.Server, len(listeners))
	for i, listener := range listeners {
		server, err := build(ctx, listener.Addr().String(), logger)
		if err != nil {
			closeAll(listeners)
			return err
		}
		servers[i] = server
	}
	ctx, end := context.WithCancel(ctx)
	defer end()
	served := make(chan error, len(listeners))
	for i, listener := range listeners {
		logger.InfoContext(ctx, "listening", "address", listener.Addr().String())
		go func() {
			defer end()
			served <- httpserver.ServeListener(ctx, servers[i], listener, drainGrace)
		}()
	}
	var failed []error
	for range listeners {
		failed = append(failed, <-served)
	}
	return errors.Join(failed...)
}
