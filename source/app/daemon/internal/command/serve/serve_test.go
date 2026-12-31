package serve

import (
	"bufio"
	"bytes"
	"io"
	"io/fs"
	"net"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	cli "go.vipengele.org/cli/core"
	"go.vipengele.org/cli/spec"
)

var testCases = fstest.MapFS{"cases.yaml": {Data: []byte(`
- operation: getVersion
  response:
    body: {version: dev, commit: dev}
`)}}

// execute runs "serve" with args, answering from cases, and writing to stdout.
func execute(cases fs.FS, env *spec.Env, args ...string) int {
	return executeCommand(New(cases), env, args...)
}

// executeCommand runs command, a "serve", with args, and writing to stdout.
func executeCommand(command *spec.Command, env *spec.Env, args ...string) int {
	app := cli.New(spec.Identity{
		Name: "daemon", Owner: "o", Repo: "r", EnvPrefix: "DAEMON", DirName: "daemon",
	})
	app.Add(command)
	return app.ExecuteArgs(env, append([]string{"serve"}, args...))
}

// failed runs "serve" with args that must end the start, and returns what it wrote to stderr.
func failed(t *testing.T, cases fs.FS, args ...string) string {
	t.Helper()
	var stdout, stderr bytes.Buffer
	if code := execute(cases, &spec.Env{Stdout: &stdout, Stderr: &stderr}, args...); code == cli.ExitOK {
		t.Errorf("exit code = %d, want a failure", code)
	}
	if stdout.Len() != 0 {
		t.Errorf("stdout = %q, want empty: no address is printed when nothing listens", stdout.String())
	}
	return stderr.String()
}

func TestServeListensOnLoopbackUntilInterrupted(t *testing.T) {
	reader, writer := io.Pipe()
	interrupts := make(chan struct{}, 1)
	var stderr bytes.Buffer
	exit := make(chan int, 1)
	go func() {
		code := execute(testCases, &spec.Env{Stdout: writer, Stderr: &stderr, Interrupts: interrupts},
			"--mock", "--port", "0")
		_ = writer.Close()
		exit <- code
	}()

	stdout := bufio.NewReader(reader)
	line, err := stdout.ReadString('\n')
	if err != nil {
		t.Fatalf("no address printed: %v", err)
	}
	address := strings.TrimSuffix(line, "\n")
	if !regexp.MustCompile(`^http://127\.0\.0\.1:[1-9][0-9]*$`).MatchString(address) {
		t.Fatalf("stdout = %q, want the address", line)
	}
	client := &http.Client{Transport: &http.Transport{DisableKeepAlives: true}, Timeout: 10 * time.Second}
	response, err := client.Get(address + "/api/v1/version")
	if err != nil {
		t.Fatal(err)
	}
	_ = response.Body.Close()
	if response.StatusCode != http.StatusOK {
		t.Errorf("status = %d, want 200", response.StatusCode)
	}

	// The notifier writes to a pipe, so the interrupt waits until the first event is there to be read.
	if _, err := stdout.Peek(1); err != nil {
		t.Fatal(err)
	}
	interrupts <- struct{}{}
	rest, err := io.ReadAll(stdout)
	if err != nil {
		t.Fatal(err)
	}
	if got := string(rest); got != "{\"event\":\"count\",\"count\":0}\n" {
		t.Errorf("stdout after the address = %q, want the count of an empty inbox", got)
	}
	select {
	case code := <-exit:
		if code != cli.ExitOK {
			t.Errorf("exit code = %d, want %d; stderr %q", code, cli.ExitOK, stderr.String())
		}
	case <-time.After(10 * time.Second):
		t.Fatal("serve did not end after the interrupt")
	}
}

func TestServeWithoutMockOrACredentialOpensNoPort(t *testing.T) {
	taken, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := strconv.Itoa(taken.Addr().(*net.TCPAddr).Port)
	if err := taken.Close(); err != nil {
		t.Fatal(err)
	}
	if got := failed(t, testCases, "--port", port); !strings.Contains(got, ErrNoCredential.Error()) {
		t.Errorf("stderr = %q", got)
	}
	free, err := net.Listen("tcp4", "127.0.0.1:"+port)
	if err != nil {
		t.Fatalf("the port is in use: %v", err)
	}
	_ = free.Close()
}

func TestAPortInUseIsNamed(t *testing.T) {
	taken, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = taken.Close() }()
	port := strconv.Itoa(taken.Addr().(*net.TCPAddr).Port)
	if got := failed(t, testCases, "--mock", "--port", port); !strings.Contains(got, "127.0.0.1:"+port) {
		t.Errorf("stderr = %q, want the address", got)
	}
}

func TestWhatIsNotAnOriginIsNamed(t *testing.T) {
	for _, value := range []string{
		"*", "null", "localhost:5173", "http://localhost:5173/", "http://localhost:5173/app",
		"http://user@localhost", "http://:5173", "http://localhost:", "http://localhost?q=1",
	} {
		got := failed(t, testCases, "--mock", "--port", "0", "--allow-origin", "http://a.example", "--allow-origin", value)
		if !strings.Contains(got, strconv.Quote(value)) {
			t.Errorf("%q: stderr = %q, want it named", value, got)
		}
	}
}

func TestAnOriginIsSchemeHostAndPort(t *testing.T) {
	for _, value := range []string{"http://localhost:5173", "https://App.example", "http://[::1]:80", "app://factory"} {
		if !isOrigin(value) {
			t.Errorf("isOrigin(%q) = false", value)
		}
	}
}

func TestABadCaseEndsTheStart(t *testing.T) {
	cases := fstest.MapFS{"wrong.yaml": {Data: []byte("- operation: noSuchOperation\n  response: {}\n")}}
	if got := failed(t, cases, "--mock", "--port", "0"); !strings.Contains(got, "wrong.yaml") {
		t.Errorf("stderr = %q, want the file", got)
	}
}
