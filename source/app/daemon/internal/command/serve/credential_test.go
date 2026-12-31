package serve

import (
	"bufio"
	"bytes"
	"context"
	"errors"
	"io"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	cli "go.vipengele.org/cli/core"
	"go.vipengele.org/cli/spec"
)

const (
	// credential has the least length a credential may have.
	credential = "0123456789abcdef!~ABCDEFGHIJKLMN"
	page       = "http://localhost:5173"
)

// daemon is a running "serve".
type daemon struct {
	address    string
	interrupts chan struct{}
	events     *output       // what follows the address on standard output
	drained    chan struct{} // closed once events holds everything
	stderr     bytes.Buffer  // read only after wait
	exit       chan int
}

// output is a text that is written while it is read.
type output struct {
	mu   sync.Mutex
	text bytes.Buffer
}

func (o *output) Write(p []byte) (int, error) {
	o.mu.Lock()
	defer o.mu.Unlock()
	return o.text.Write(p)
}

func (o *output) String() string {
	o.mu.Lock()
	defer o.mu.Unlock()
	return o.text.String()
}

// start runs "serve --mock --port 0" with args and stdin, and returns once it prints its address.
func start(t *testing.T, stdin io.Reader, args ...string) *daemon {
	t.Helper()
	return startCommand(t, New(testCases), stdin, append([]string{"--mock"}, args...)...)
}

// startCommand runs command, a "serve", with "--port 0", args and stdin, and returns once it prints
// its address.
func startCommand(t *testing.T, command *spec.Command, stdin io.Reader, args ...string) *daemon {
	t.Helper()
	reader, writer := io.Pipe()
	d := &daemon{
		interrupts: make(chan struct{}, 1), events: &output{}, drained: make(chan struct{}), exit: make(chan int, 1),
	}
	go func() {
		env := &spec.Env{Stdin: stdin, Stdout: writer, Stderr: &d.stderr, Interrupts: d.interrupts}
		code := executeCommand(command, env, append([]string{"--port", "0"}, args...)...)
		_ = writer.Close()
		d.exit <- code
	}()
	stdout := bufio.NewReader(reader)
	line, err := stdout.ReadString('\n')
	if err != nil {
		t.Fatalf("no address printed: %v", err)
	}
	d.address = strings.TrimSuffix(line, "\n")
	go func() {
		defer close(d.drained)
		_, _ = io.Copy(d.events, stdout)
	}()
	return d
}

// wait waits for the daemon to end well, and returns everything it wrote.
func (d *daemon) wait(t *testing.T) string {
	t.Helper()
	select {
	case code := <-d.exit:
		if code != cli.ExitOK {
			t.Errorf("exit code = %d, want %d; stderr %q", code, cli.ExitOK, d.stderr.String())
		}
	case <-time.After(10 * time.Second):
		t.Fatal("serve did not end")
	}
	<-d.drained
	return d.address + d.events.String() + d.stderr.String()
}

// request sends a request whose headers are the name and value pairs, "Host" included, and returns
// the response and everything in it as text.
func (d *daemon) request(t *testing.T, method, path string, headers ...string) (*http.Response, string) {
	t.Helper()
	request, err := http.NewRequestWithContext(t.Context(), method, d.address+path, nil)
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < len(headers); i += 2 {
		if headers[i] == "Host" {
			request.Host = headers[i+1]
			continue
		}
		request.Header.Add(headers[i], headers[i+1])
	}
	client := &http.Client{Transport: &http.Transport{DisableKeepAlives: true}, Timeout: 10 * time.Second}
	response, err := client.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = response.Body.Close() }()
	var text bytes.Buffer
	if err := response.Write(&text); err != nil {
		t.Fatal(err)
	}
	return response, text.String()
}

// startWithCredential starts a daemon that admits credential, for a page at page, and returns it with
// the writing end of its standard input.
func startWithCredential(t *testing.T) (*daemon, *io.PipeWriter) {
	t.Helper()
	stdin, input := io.Pipe()
	t.Cleanup(func() { _ = input.Close() })
	go func() { _, _ = io.WriteString(input, credential+"\nmore input\n") }()
	return start(t, stdin, "--credential-stdin", "--allow-origin", page), input
}

func TestOnlyWhoHoldsTheCredentialIsAdmitted(t *testing.T) {
	d, input := startWithCredential(t)
	const version = "/api/v1/version"
	right := []string{"Authorization", "Bearer " + credential}
	for _, tc := range []struct {
		name, method, path string
		headers            []string
		status             int
	}{
		{"the credential", http.MethodGet, version, right, http.StatusOK},
		{"the credential from the page", http.MethodGet, version, append([]string{"Origin", page}, right...), http.StatusOK},
		{"a preflight from the page", http.MethodOptions, version,
			[]string{"Origin", page, "Access-Control-Request-Method", http.MethodGet}, http.StatusNoContent},

		{"no credential", http.MethodGet, version, nil, http.StatusUnauthorized},
		{"no credential from the page", http.MethodGet, version, []string{"Origin", page}, http.StatusUnauthorized},
		{"OPTIONS that is no preflight", http.MethodOptions, version, []string{"Origin", page}, http.StatusUnauthorized},
		{"a preflight without an origin", http.MethodOptions, version,
			[]string{"Access-Control-Request-Method", http.MethodGet}, http.StatusUnauthorized},
		{"an empty one", http.MethodGet, version, []string{"Authorization", "Bearer "}, http.StatusUnauthorized},
		{"a wrong one", http.MethodGet, version,
			[]string{"Authorization", "Bearer " + strings.Repeat("x", len(credential))}, http.StatusUnauthorized},
		{"one in another case", http.MethodGet, version,
			[]string{"Authorization", "Bearer " + strings.ToLower(credential)}, http.StatusUnauthorized},
		{"a part of it", http.MethodGet, version,
			[]string{"Authorization", "Bearer " + credential[:len(credential)-1]}, http.StatusUnauthorized},
		{"one with something after it", http.MethodGet, version,
			[]string{"Authorization", "Bearer " + credential + "x"}, http.StatusUnauthorized},
		{"one with a second word", http.MethodGet, version,
			[]string{"Authorization", "Bearer " + credential + " x"}, http.StatusUnauthorized},
		{"one with something before it", http.MethodGet, version,
			[]string{"Authorization", "Bearer x" + credential}, http.StatusUnauthorized},
		{"another scheme", http.MethodGet, version, []string{"Authorization", "Basic " + credential}, http.StatusUnauthorized},
		{"no scheme", http.MethodGet, version, []string{"Authorization", credential}, http.StatusUnauthorized},

		// Routes the contract, or its server, opens to a caller without credentials.
		{"no credential for the return from GitHub", http.MethodGet, "/api/v1/github/callback?state=s&code=c", nil,
			http.StatusUnauthorized},
		{"no credential for /livez", http.MethodGet, "/livez", nil, http.StatusUnauthorized},
		{"no credential for /readyz", http.MethodGet, "/readyz", nil, http.StatusUnauthorized},
		{"no credential for an unknown path", http.MethodGet, "/nothing", nil, http.StatusUnauthorized},

		{"a foreign origin", http.MethodGet, version, append([]string{"Origin", "https://evil.example"}, right...),
			http.StatusForbidden},
		{"a foreign origin without a credential", http.MethodGet, version, []string{"Origin", "https://evil.example"},
			http.StatusForbidden},
		{"a preflight from a foreign origin", http.MethodOptions, version,
			[]string{"Origin", "https://evil.example", "Access-Control-Request-Method", http.MethodGet}, http.StatusForbidden},
		{"a foreign host", http.MethodGet, version, append([]string{"Host", "evil.example"}, right...),
			http.StatusMisdirectedRequest},
		{"a foreign host without a credential", http.MethodGet, version, []string{"Host", "evil.example"},
			http.StatusMisdirectedRequest},
	} {
		response, text := d.request(t, tc.method, tc.path, tc.headers...)
		if response.StatusCode != tc.status {
			t.Errorf("%s: status = %d, want %d", tc.name, response.StatusCode, tc.status)
		}
		if challenge := response.Header.Get("WWW-Authenticate"); (challenge == "Bearer") != (tc.status == http.StatusUnauthorized) {
			t.Errorf("%s: WWW-Authenticate = %q", tc.name, challenge)
		}
		if strings.Contains(text, credential) {
			t.Errorf("%s: the response holds the credential", tc.name)
		}
	}
	if err := input.Close(); err != nil {
		t.Fatal(err)
	}
	output := d.wait(t)
	if !strings.Contains(output, "/api/v1/version") {
		t.Errorf("output = %q, want the requests logged", output)
	}
	if strings.Contains(output, credential) {
		t.Error("the output holds the credential")
	}
}

func TestADaemonWithACredentialEndsWithItsInputOrAnInterrupt(t *testing.T) {
	for name, end := range map[string]func(*daemon, *io.PipeWriter){
		"end of input":  func(_ *daemon, input *io.PipeWriter) { _ = input.Close() },
		"failing input": func(_ *daemon, input *io.PipeWriter) { _ = input.CloseWithError(errors.New("broken")) },
		"interrupt":     func(d *daemon, _ *io.PipeWriter) { d.interrupts <- struct{}{} },
	} {
		t.Run(name, func(t *testing.T) {
			d, input := startWithCredential(t)
			d.request(t, http.MethodGet, "/api/v1/version")
			select {
			case code := <-d.exit:
				t.Fatalf("serve ended by itself with exit code %d", code)
			default:
			}
			end(d, input)
			d.wait(t)
		})
	}
}

func TestAnInputThatEndsDuringTheStartEndsTheDaemon(t *testing.T) {
	start(t, strings.NewReader(credential+"\n"), "--credential-stdin").wait(t)
}

// endless is an input that never ends and holds no newline.
type endless struct{}

func (endless) Read(p []byte) (int, error) {
	for i := range p {
		p[i] = 'a'
	}
	return len(p), nil
}

func TestABadFirstLineEndsTheStart(t *testing.T) {
	for name, tc := range map[string]struct {
		input  io.Reader
		secret string // a part of the line, which no output may hold
	}{
		"no input":              {strings.NewReader(""), ""},
		"an empty line":         {strings.NewReader("\n" + credential + "\n"), credential},
		"a short line":          {strings.NewReader(credential[1:] + "\n"), credential[1:]},
		"a line without an end": {strings.NewReader(credential), credential},
		"an endless line":       {endless{}, "aaaa"},
		"a space":               {strings.NewReader(credential + " x\n"), credential},
		"a tab":                 {strings.NewReader(credential + "\tx\n"), credential},
		"a carriage return":     {strings.NewReader(credential + "\r\n"), credential},
		"a delete character":    {strings.NewReader(credential + "\x7f\n"), credential},
		"a letter beyond ASCII": {strings.NewReader(credential + "é\n"), credential},
		"a byte beyond ASCII":   {strings.NewReader(credential + "\xff\n"), credential},
	} {
		t.Run(name, func(t *testing.T) {
			var stdout, stderr bytes.Buffer
			code := execute(testCases, &spec.Env{Stdin: tc.input, Stdout: &stdout, Stderr: &stderr},
				"--mock", "--port", "0", "--credential-stdin")
			if code == cli.ExitOK {
				t.Errorf("exit code = %d, want a failure", code)
			}
			if stdout.Len() != 0 {
				t.Errorf("stdout = %q, want no address", stdout.String())
			}
			if !strings.Contains(stderr.String(), "standard input") {
				t.Errorf("stderr = %q, want standard input named", stderr.String())
			}
			if tc.secret != "" && strings.Contains(stderr.String(), tc.secret) {
				t.Errorf("stderr = %q repeats the line", stderr.String())
			}
		})
	}
}

func TestARefusedLineYieldsNoCredential(t *testing.T) {
	cancelled, cancel := context.WithCancel(t.Context())
	cancel()
	blocked, input := io.Pipe()
	t.Cleanup(func() { _ = input.Close() })
	for name, tc := range map[string]struct {
		ctx   context.Context
		input io.Reader
	}{
		"a line without an end": {t.Context(), strings.NewReader(credential)},
		"an endless line":       {t.Context(), endless{}},
		"a short line":          {t.Context(), strings.NewReader(credential[1:] + "\n")},
		"a cancelled wait":      {cancelled, blocked},
	} {
		got, err := awaitCredential(tc.ctx, tc.input, func() {})
		if err == nil || got != "" {
			t.Errorf("%s: credential = %q, error = %v, want no credential and an error", name, got, err)
		}
	}
}

func TestAnInterruptEndsTheWaitForTheCredential(t *testing.T) {
	stdin, input := io.Pipe()
	defer func() { _ = input.Close() }()
	interrupts := make(chan struct{}, 1)
	var stdout bytes.Buffer
	exit := make(chan int, 1)
	go func() {
		exit <- execute(testCases, &spec.Env{Stdin: stdin, Stdout: &stdout, Interrupts: interrupts},
			"--mock", "--port", "0", "--credential-stdin")
	}()
	// The write returns once the command has read it, so the command is waiting for the rest of the line.
	if _, err := io.WriteString(input, credential); err != nil {
		t.Fatal(err)
	}
	interrupts <- struct{}{}
	select {
	case code := <-exit:
		if code != cli.ExitInterrupted {
			t.Errorf("exit code = %d, want %d", code, cli.ExitInterrupted)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("serve did not end after the interrupt")
	}
	if stdout.Len() != 0 {
		t.Errorf("stdout = %q, want no address", stdout.String())
	}
}

// unread is an input that must not be read.
type unread struct{ t *testing.T }

func (u unread) Read([]byte) (int, error) {
	u.t.Error("standard input is read")
	return 0, io.EOF
}

func TestWithoutTheOptionAnyProgramIsAdmittedAndInputIsNotRead(t *testing.T) {
	d := start(t, unread{t})
	for _, headers := range [][]string{nil, {"Authorization", "Bearer anything"}, {"Authorization", "nonsense"}} {
		if response, _ := d.request(t, http.MethodGet, "/api/v1/version", headers...); response.StatusCode != http.StatusOK {
			t.Errorf("%q: status = %d, want 200", headers, response.StatusCode)
		}
	}
	if response, _ := d.request(t, http.MethodGet, "/livez"); response.StatusCode != http.StatusOK {
		t.Errorf("/livez: status = %d, want 200", response.StatusCode)
	}
	d.interrupts <- struct{}{}
	d.wait(t)
}
