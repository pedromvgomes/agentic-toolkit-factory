package main

import (
	"cmp"
	"crypto/rand"
	"crypto/rsa"
	"crypto/x509"
	"encoding/base64"
	"encoding/pem"
	"errors"
	"net"
	"os"
	"os/exec"
	"strings"
	"syscall"
	"testing"
	"time"
)

// asCheck makes the test binary run "github check" in place of the tests.
const asCheck = "TEST_AS_GITHUB_CHECK"

// checkedIssueNumber is the --issue of that run, 1 when unset.
const checkedIssueNumber = "TEST_GITHUB_CHECK_ISSUE"

func TestMain(m *testing.M) {
	if os.Getenv(asCheck) != "" {
		os.Args = []string{os.Args[0], "github", "check", "--repo", "someone/throwaway", "--issue", cmp.Or(os.Getenv(checkedIssueNumber), "1")}
		main()
	}
	os.Exit(m.Run())
}

// Issue numbers start at 1, so any other is refused before the App's settings are read.
func TestGitHubCheckRefusesANumberThatIsNoIssue(t *testing.T) {
	for _, number := range []string{"0", "-1"} {
		var stderr strings.Builder
		check := exec.Command(os.Args[0])
		check.Env = append(os.Environ(), asCheck+"=1", checkedIssueNumber+"="+number)
		check.Stderr = &stderr
		if err := check.Run(); err == nil || !strings.Contains(stderr.String(), "--repo and --issue have to be given") {
			t.Errorf("--issue %s ends with %v:\n%s", number, err, stderr.String())
		}
	}
}

// A check that a closed pipe or a closed terminal ends never reaches the code that puts its issue back.
func TestGitHubCheckOutlivesTheReaderOfItsOutputAndItsTerminal(t *testing.T) {
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	block := pem.EncodeToMemory(&pem.Block{Type: "RSA PRIVATE KEY", Bytes: x509.MarshalPKCS1PrivateKey(key)})

	reader, writer, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = writer.Close() }()
	if err := reader.Close(); err != nil {
		t.Fatal(err)
	}

	// The check's requests go to this proxy, so none leaves the machine, and one that has arrived says
	// that the check is under way.
	proxy, err := net.ListenTCP("tcp4", &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = proxy.Close() }()
	if err := proxy.SetDeadline(time.Now().Add(30 * time.Second)); err != nil {
		t.Fatal(err)
	}

	var stderr strings.Builder
	check := exec.Command(os.Args[0])
	check.Env = append(os.Environ(), asCheck+"=1",
		"APP_GITHUB_APP_ID=Iv1.app",
		"APP_GITHUB_PRIVATE_KEY="+base64.StdEncoding.EncodeToString(block),
		"APP_GITHUB_ALLOWED_OWNERS=someone",
		"HTTPS_PROXY=http://"+proxy.Addr().String(), "NO_PROXY=", "no_proxy=")
	check.Stdout, check.Stderr = writer, &stderr

	if err := check.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() { _ = check.Process.Kill() }()
	request, err := proxy.Accept()
	if err != nil {
		t.Fatalf("the check sent no request: %v", err)
	}
	if err := check.Process.Signal(syscall.SIGHUP); err != nil {
		t.Fatal(err)
	}
	// With the proxy gone, the request fails and so does every retry of it.
	if err := errors.Join(proxy.Close(), request.Close()); err != nil {
		t.Fatal(err)
	}

	// An exit code of -1 is a process that a signal ended.
	var exit *exec.ExitError
	if err := check.Wait(); !errors.As(err, &exit) || exit.ExitCode() <= 0 {
		t.Fatalf("the check ended with %v, not with its own failure: %s", err, stderr.String())
	}
	if !strings.Contains(stderr.String(), "read the issue") {
		t.Fatalf("the check did not get to its first step: %s", stderr.String())
	}
}
