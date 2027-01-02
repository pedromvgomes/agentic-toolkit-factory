package main

import (
	"crypto/rand"
	"crypto/rsa"
	"crypto/x509"
	"encoding/base64"
	"encoding/pem"
	"errors"
	"os"
	"os/exec"
	"strings"
	"testing"
)

// asCheck makes the test binary run "github check" in place of the tests.
const asCheck = "TEST_AS_GITHUB_CHECK"

func TestMain(m *testing.M) {
	if os.Getenv(asCheck) != "" {
		// A repository with no owner is refused before any request, and the check says so on stdout.
		os.Args = []string{os.Args[0], "github", "check", "--repo", "throwaway", "--issue", "1"}
		main()
	}
	os.Exit(m.Run())
}

// A check that a closed pipe ends never reaches the code that puts its issue back.
func TestGitHubCheckOutlivesTheReaderOfItsOutput(t *testing.T) {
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

	var stderr strings.Builder
	check := exec.Command(os.Args[0])
	check.Env = append(os.Environ(), asCheck+"=1",
		"APP_GITHUB_APP_ID=Iv1.app",
		"APP_GITHUB_PRIVATE_KEY="+base64.StdEncoding.EncodeToString(block),
		"APP_GITHUB_ALLOWED_OWNERS=someone")
	check.Stdout, check.Stderr = writer, &stderr

	// An exit code of -1 is a process that a signal ended.
	var exit *exec.ExitError
	if err := check.Run(); !errors.As(err, &exit) || exit.ExitCode() <= 0 {
		t.Fatalf("the check ended with %v, not with its own failure: %s", err, stderr.String())
	}
	if !strings.Contains(stderr.String(), "read the issue") {
		t.Fatalf("the check did not get to its first step: %s", stderr.String())
	}
}
