package serve

import (
	"bytes"
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"regexp"
	"slices"
	"strings"
	"syscall"
	"testing"

	cli "go.vipengele.org/cli/core"
	"go.vipengele.org/cli/spec"
	"go.vipengele.org/commons/logging"
	"go.vipengele.org/httpserver"
)

type listener struct {
	net.Listener
	closed bool
}

func (l *listener) Close() error { l.closed = true; return nil }

// fakeListen fails each address as failures says and records every call.
type fakeListen struct {
	failures map[string]error
	asked    []string
	opened   []*listener
}

func (f *fakeListen) listen(_ context.Context, network, address string) (net.Listener, error) {
	f.asked = append(f.asked, network+" "+address)
	if err := f.failures[address]; err != nil {
		return nil, &net.OpError{Op: "listen", Net: network, Err: os.NewSyscallError("bind", err)}
	}
	l := &listener{}
	f.opened = append(f.opened, l)
	return l, nil
}

func TestBindSkipsAnAddressWhoseFamilyTheMachineLacks(t *testing.T) {
	for _, lack := range []error{syscall.EAFNOSUPPORT, syscall.EADDRNOTAVAIL} {
		fake := &fakeListen{failures: map[string]error{"[::1]:8787": lack}}
		var log bytes.Buffer
		logger, err := NewLogger(&log)
		if err != nil {
			t.Fatal(err)
		}
		got, err := bind(t.Context(), fake.listen, []string{"127.0.0.1", "[::1]"}, 8787, logger)
		if err != nil || len(got) != 1 {
			t.Errorf("%v: bind = %d listeners, %v, want 1", lack, len(got), err)
		}
		if want := []string{"tcp4 127.0.0.1:8787", "tcp6 [::1]:8787"}; !slices.Equal(fake.asked, want) {
			t.Errorf("asked = %q, want %q", fake.asked, want)
		}
		for _, logged := range []string{"skipped an address whose family this machine lacks", "[::1]:8787"} {
			if !strings.Contains(log.String(), logged) {
				t.Errorf("%v: log = %q, want %q", lack, &log, logged)
			}
		}
	}
}

func TestBindFails(t *testing.T) {
	for name, test := range map[string]struct {
		hosts    []string
		failures map[string]error
		want     error
	}{
		"when no address binds": {
			hosts:    []string{"127.0.0.1", "::1"},
			failures: map[string]error{"127.0.0.1:8787": syscall.EAFNOSUPPORT, "[::1]:8787": syscall.EADDRNOTAVAIL},
		},
		"when an address is held": {
			hosts:    []string{"127.0.0.1", "::1"},
			failures: map[string]error{"[::1]:8787": syscall.EADDRINUSE},
			want:     syscall.EADDRINUSE,
		},
		"when an address that is not loopback is not the machine's": {
			hosts:    []string{"127.0.0.1", "192.0.2.1"},
			failures: map[string]error{"192.0.2.1:8787": syscall.EADDRNOTAVAIL},
			want:     syscall.EADDRNOTAVAIL,
		},
		"on an empty address": {hosts: []string{"127.0.0.1", ""}},
		"on a host name":      {hosts: []string{"127.0.0.1", "localhost"}},
	} {
		fake := &fakeListen{failures: test.failures}
		got, err := bind(t.Context(), fake.listen, test.hosts, 8787, logging.Discard())
		if err == nil || got != nil || (test.want != nil && !errors.Is(err, test.want)) {
			t.Errorf("%s: bind = %v, %v", name, got, err)
		}
		for _, l := range fake.opened {
			if !l.closed {
				t.Errorf("%s: a listener was left open", name)
			}
		}
	}
}

func TestServeListensOnTheAddressesOfItsSetting(t *testing.T) {
	for setting, want := range map[string][]string{
		"":            {"tcp4 127.0.0.1:8787", "tcp6 [::1]:8787"},
		"0.0.0.0":     {"tcp4 0.0.0.0:8787"},
		"0.0.0.0, ::": {"tcp4 0.0.0.0:8787", "tcp6 [::]:8787"},
	} {
		// The machine lacks every address's family, so bind skips each one and the command ends after
		// asking for all of them.
		fake := &fakeListen{failures: map[string]error{}}
		for _, asked := range want {
			_, address, _ := strings.Cut(asked, " ")
			fake.failures[address] = syscall.EAFNOSUPPORT
		}
		app := cli.New(spec.Identity{Name: "tool", EnvPrefix: "TOOL", DirName: "tool"})
		app.Add(command(8787, nil, fake.listen))
		env := &spec.Env{LookupEnv: func(key string) (string, bool) {
			return setting, key == "APP_LISTEN" && setting != ""
		}}
		if code := app.ExecuteArgs(env, []string{"serve"}); code != cli.ExitError {
			t.Errorf("APP_LISTEN=%q: exit code = %d", setting, code)
		}
		if !slices.Equal(fake.asked, want) {
			t.Errorf("APP_LISTEN=%q: asked = %q, want %q", setting, fake.asked, want)
		}
	}
}

func TestServeAllServesEachListenerUntilItsContextEnds(t *testing.T) {
	var listeners []net.Listener
	for range 2 {
		l, err := (&net.ListenConfig{}).Listen(t.Context(), "tcp4", "127.0.0.1:0")
		if err != nil {
			t.Fatal(err)
		}
		listeners = append(listeners, l)
	}
	build := func(ctx context.Context, addr string, logger *logging.Logger) (*http.Server, error) {
		return httpserver.New(http.NotFoundHandler()).Addr(addr).Logger(logger).Build(ctx)
	}
	ctx, end := context.WithCancel(t.Context())
	var log bytes.Buffer
	logger, err := NewLogger(&log)
	if err != nil {
		t.Fatal(err)
	}
	done := make(chan error)
	go func() { done <- serveAll(ctx, build, listeners, logger) }()
	for _, l := range listeners {
		request, err := http.NewRequestWithContext(t.Context(), http.MethodGet, "http://"+l.Addr().String(), nil)
		if err != nil {
			t.Fatal(err)
		}
		response, err := http.DefaultClient.Do(request)
		if err != nil {
			t.Fatal(err)
		}
		_ = response.Body.Close()
	}
	end()
	if err := <-done; err != nil {
		t.Errorf("serveAll = %v", err)
	}
	for _, l := range listeners {
		listening := regexp.MustCompile(`listening.*` + regexp.QuoteMeta(l.Addr().String()))
		if !listening.MatchString(log.String()) {
			t.Errorf("log = %q, want that it says it is listening on %s", &log, l.Addr())
		}
	}
}

func TestTheLogDoesNotHoldTheQueryOfARequest(t *testing.T) {
	var out bytes.Buffer
	logger, err := NewLogger(&out)
	if err != nil {
		t.Fatal(err)
	}
	handler := httpserver.Log(logger)(http.NotFoundHandler())
	handler.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest("GET", "/callback?code=hidden-value", nil))
	if log, _ := io.ReadAll(&out); !bytes.Contains(log, []byte("/callback")) || bytes.Contains(log, []byte("hidden-value")) {
		t.Errorf("log = %q", log)
	}
}
