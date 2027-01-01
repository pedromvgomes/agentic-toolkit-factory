package api

import (
	"bytes"
	"crypto"
	"crypto/hmac"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/sha512"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"errors"
	"io"
	"log/slog"
	"maps"
	"math/big"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"go.vipengele.org/commons/logging"
	"go.vipengele.org/commons/securityctx"

	"github.com/pedromvgomes/agentic-toolkit-factory/source/server/internal/platform/serve"
)

const callback = "/api/v1/github/callback"

var configured = map[string]string{
	"APP_GOOGLE_CLIENT_IDS": "other-client.example, client.example",
	"APP_ALLOWED_EMAIL":     "desk@example.com",
}

var googleKey, otherKey = newKey(), newKey()

func newKey() *rsa.PrivateKey {
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		panic(err)
	}
	return key
}

type signature func(content []byte) []byte

func signedWith(key *rsa.PrivateKey) signature {
	return func(content []byte) []byte {
		digest := sha256.Sum256(content)
		return pkcs1(key, crypto.SHA256, digest[:])
	}
}

func signedRS512(content []byte) []byte {
	digest := sha512.Sum512(content)
	return pkcs1(googleKey, crypto.SHA512, digest[:])
}

func pkcs1(key *rsa.PrivateKey, hash crypto.Hash, digest []byte) []byte {
	signed, err := rsa.SignPKCS1v15(rand.Reader, key, hash, digest)
	if err != nil {
		panic(err)
	}
	return signed
}

// publicKeyAsSecret is the signature a verifier accepts that takes the public key, as PEM text, for a
// shared secret.
func publicKeyAsSecret(content []byte) []byte {
	der, err := x509.MarshalPKIXPublicKey(&googleKey.PublicKey)
	if err != nil {
		panic(err)
	}
	mac := hmac.New(sha256.New, pem.EncodeToMemory(&pem.Block{Type: "PUBLIC KEY", Bytes: der}))
	mac.Write(content)
	return mac.Sum(nil)
}

func unsigned([]byte) []byte { return nil }

// fields are the claims or header fields a token differs in. A nil one is left out of the token.
type fields map[string]any

// token returns a token of the allowed account that is valid but for what is given.
func token(claims, header fields, sign signature) string {
	now := time.Now().Unix()
	encode := func(part, changes fields) string {
		maps.Copy(part, changes)
		maps.DeleteFunc(part, func(_ string, value any) bool { return value == nil })
		text, err := json.Marshal(part)
		if err != nil {
			panic(err)
		}
		return base64.RawURLEncoding.EncodeToString(text)
	}
	content := encode(fields{"alg": "RS256", "kid": "google-key"}, header) + "." + encode(fields{
		"iss": "https://accounts.google.com", "sub": "1234567890", "aud": "client.example",
		"iat": now, "exp": now + 3600, "email": "desk@example.com", "email_verified": true,
	}, claims)
	return content + "." + base64.RawURLEncoding.EncodeToString(sign([]byte(content)))
}

func with(claims fields) string { return token(claims, nil, signedWith(googleKey)) }

// network stands in for the one address the server may call.
type network struct {
	calls  atomic.Int32
	answer func(*http.Request) (*http.Response, error)
}

func (n *network) RoundTrip(r *http.Request) (*http.Response, error) {
	n.calls.Add(1)
	if r.URL.String() != "https://www.googleapis.com/oauth2/v3/certs" {
		return nil, errors.New("called " + r.URL.String())
	}
	return n.answer(r)
}

func respond(status int, body string) (*http.Response, error) {
	return &http.Response{StatusCode: status, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(body))}, nil
}

func publishedKeys(*http.Request) (*http.Response, error) {
	encode := base64.RawURLEncoding.EncodeToString
	body, err := json.Marshal(map[string]any{"keys": []any{map[string]string{
		"kty": "RSA", "use": "sig", "kid": "google-key",
		"n": encode(googleKey.N.Bytes()), "e": encode(big.NewInt(int64(googleKey.E)).Bytes()),
	}}})
	if err != nil {
		return nil, err
	}
	return respond(200, string(body))
}

// signInServer is a server as the program builds it, with its settings, network and log replaced.
type signInServer struct {
	handler http.Handler
	network *network
	log     *bytes.Buffer
}

func newSignInServer(
	t *testing.T, environment map[string]string, answer func(*http.Request) (*http.Response, error),
) *signInServer {
	t.Helper()
	s := &signInServer{network: &network{answer: answer}, log: &bytes.Buffer{}}
	// Every level and nothing redacted, so that the log shows whatever the server hands to it.
	logger, err := logging.New(logging.Options{Writer: s.log, Level: slog.LevelDebug, Format: logging.FormatJSON})
	if err != nil {
		t.Fatal(err)
	}
	lookup := func(name string) (string, bool) {
		value, ok := environment[name]
		return value, ok
	}
	server, err := configuredServer(t.Context(), "127.0.0.1:0", logger, lookup, s.network)
	if err != nil {
		t.Fatal(err)
	}
	s.handler = server.Handler
	return s
}

func (s *signInServer) send(method, target, bearer string) *httptest.ResponseRecorder {
	return answer(s.handler, method, target, "Authorization", "Bearer "+bearer)
}

func (s *signInServer) assertServed(t *testing.T, bearer string) {
	t.Helper()
	if got := s.send("GET", version, bearer); got.Code != 200 {
		t.Errorf("GET = %d %s, want 200", got.Code, got.Body)
	}
}

// assertUnauthorized checks that the answer is the 401 every refused request gets, which names no reason.
func assertUnauthorized(t *testing.T, got *httptest.ResponseRecorder) {
	t.Helper()
	var body map[string]any
	if err := json.Unmarshal(got.Body.Bytes(), &body); err != nil {
		t.Fatalf("body %q: %v", got.Body, err)
	}
	delete(body, "instance")
	delete(body, "request_id")
	want := map[string]any{
		"type": "about:blank", "title": "Unauthorized", "status": 401.0,
		"detail": "missing or invalid credentials", "code": "unauthorized",
	}
	if got.Code != 401 || !reflect.DeepEqual(body, want) {
		t.Errorf("answer = %d %v, want %v", got.Code, body, want)
	}
	if challenge := got.Header().Get("WWW-Authenticate"); challenge != "Bearer" {
		t.Errorf("WWW-Authenticate = %q, want %q", challenge, "Bearer")
	}
}

// assertLogged checks the reasons logged, and that the log names nobody and quotes neither a token nor
// an error of the library.
func (s *signInServer) assertLogged(t *testing.T, tokens []string, reasons ...string) {
	t.Helper()
	var got []string
	for line := range strings.Lines(s.log.String()) {
		var record struct{ Reason string }
		if err := json.Unmarshal([]byte(line), &record); err != nil {
			t.Fatalf("log line %q: %v", line, err)
		}
		if record.Reason != "" {
			got = append(got, record.Reason)
		}
	}
	if !reflect.DeepEqual(got, reasons) {
		t.Errorf("reasons logged = %q, want %q", got, reasons)
	}
	if !strings.Contains(s.log.String(), version) {
		t.Errorf("log = %q, want the requests", s.log)
	}
	for _, hidden := range append(tokens, "example.com", "1234567890", "oidc", "jwt") {
		if strings.Contains(s.log.String(), hidden) {
			t.Errorf("log holds %q: %s", hidden, s.log)
		}
	}
}

func TestSignInServesTheAllowedAccount(t *testing.T) {
	s := newSignInServer(t, configured, publishedKeys)
	served := []string{
		with(nil),
		with(fields{"aud": "other-client.example"}),
		with(fields{"iss": "accounts.google.com"}),
		with(fields{"email": "DESK@Example.COM"}),
	}
	for _, bearer := range served {
		s.assertServed(t, bearer)
	}
	if calls := s.network.calls.Load(); calls != 1 {
		t.Errorf("Google's keys were fetched %d times, want once", calls)
	}
	s.assertLogged(t, served)
}

func TestSignInForbidsAnotherAccount(t *testing.T) {
	s := newSignInServer(t, configured, publishedKeys)
	for name, email := range map[string]string{
		"another address":                         "somebody@example.com",
		"a long s, which Unicode folds to s":      "de\u017fk@example.com",
		"a kelvin sign, which Unicode folds to k": "des\u212a@example.com",
		"a longer address":                        "desk@example.com.example",
	} {
		t.Run(name, func(t *testing.T) {
			s.log.Reset()
			s.assertServed(t, with(nil))
			other := with(fields{"email": email})
			assertRefused(t, s.handler, "GET", version, 403, "forbidden", "Authorization", "Bearer "+other)
			assertRefused(t, s.handler, "GET", "/api/v1/inbox", 403, "forbidden", "Authorization", "Bearer "+other)
			s.assertLogged(t, []string{other}, "email-not-allowed", "email-not-allowed")
		})
	}
}

func TestEqualFoldASCIIFoldsEveryLetterFromAToZ(t *testing.T) {
	if !equalFoldASCII("ABCDEFGHIJKLMNOPQRSTUVWXYZ", "abcdefghijklmnopqrstuvwxyz") {
		t.Error("an upper-case letter does not equal its lower case")
	}
}

// Each token is the served one with one thing changed, so that the change is what refuses it.
func TestSignInRefusesAToken(t *testing.T) {
	now := time.Now().Unix()
	google := signedWith(googleKey)
	// One server, since each one built compiles the whole contract.
	s := newSignInServer(t, configured, publishedKeys)
	for name, test := range map[string]struct{ bearer, reason string }{
		"signed with another key":                    {token(nil, nil, signedWith(otherKey)), "token"},
		"signed with a key Google does not publish":  {token(nil, fields{"kid": "other"}, google), "token"},
		"of alg none":                                {token(nil, fields{"alg": "none"}, unsigned), "token"},
		"without a signature":                        {token(nil, nil, unsigned), "token"},
		"of HS256 signed with the public key":        {token(nil, fields{"alg": "HS256"}, publicKeyAsSecret), "token"},
		"of RS512":                                   {token(nil, fields{"alg": "RS512"}, signedRS512), "token"},
		"of another issuer":                          {with(fields{"iss": "https://accounts.example.com"}), "token"},
		"without an issuer":                          {with(fields{"iss": nil}), "token"},
		"that expired":                               {with(fields{"exp": now - 120}), "token"},
		"without an expiry":                          {with(fields{"exp": nil}), "token"},
		"that is not valid yet":                      {with(fields{"nbf": now + 600}), "token"},
		"that is no token":                           {"not-a-jwt", "token"},
		"for another audience":                       {with(fields{"aud": "stranger.example"}), "audience"},
		"for another audience too":                   {with(fields{"aud": []string{"client.example", "stranger.example"}}), "audience"},
		"for two configured audiences":               {with(fields{"aud": []string{"client.example", "other-client.example"}}), "audience"},
		"without an audience":                        {with(fields{"aud": nil}), "audience"},
		"whose email is not verified":                {with(fields{"email_verified": false}), "email-unverified"},
		"whose email is verified in text only":       {with(fields{"email_verified": "true"}), "email-unverified"},
		"that does not say the email is verified":    {with(fields{"email_verified": nil}), "email-unverified"},
		"that says it under a name of another case":  {with(fields{"email_verified": nil, "Email_Verified": true}), "email-unverified"},
		"without an email":                           {with(fields{"email": nil}), "email-unverified"},
		"of another account with no verified email":  {with(fields{"email": "somebody@example.com", "email_verified": false}), "email-unverified"},
		"of another account for another audience":    {with(fields{"email": "somebody@example.com", "aud": "stranger.example"}), "audience"},
		"of another account signed with another key": {token(fields{"email": "somebody@example.com"}, nil, signedWith(otherKey)), "token"},
	} {
		t.Run(name, func(t *testing.T) {
			s.log.Reset()
			s.assertServed(t, with(nil))
			assertUnauthorized(t, s.send("GET", version, test.bearer))
			s.assertLogged(t, []string{test.bearer}, test.reason)
		})
	}
}

func TestSignInComesBeforeThePathAndTheMethod(t *testing.T) {
	s := newSignInServer(t, configured, publishedKeys)
	for _, credential := range []string{"", "Bearer", "Bearer ", "Basic " + with(nil), with(nil)} {
		for _, request := range [][2]string{{"GET", version}, {"GET", "/api/v1/nothing"}, {"POST", version}} {
			assertUnauthorized(t, answer(s.handler, request[0], request[1], "Authorization", credential))
		}
	}
	for _, email := range []string{"desk@example.com", "somebody@example.com"} {
		bearer := "Bearer " + with(fields{"email": email})
		assertRefused(t, s.handler, "GET", "/api/v1/nothing", 404, "not_found", "Authorization", bearer)
		assertRefused(t, s.handler, "POST", version, 405, "method_not_allowed", "Authorization", bearer)
	}
}

func TestSignInWithoutItsSettingsRefusesEveryToken(t *testing.T) {
	for name, change := range map[string]func(environment map[string]string){
		"no settings":        func(e map[string]string) { clear(e) },
		"no client ID":       func(e map[string]string) { delete(e, "APP_GOOGLE_CLIENT_IDS") },
		"empty client IDs":   func(e map[string]string) { e["APP_GOOGLE_CLIENT_IDS"] = "" },
		"an empty client ID": func(e map[string]string) { e["APP_GOOGLE_CLIENT_IDS"] += "," },
		"no address":         func(e map[string]string) { delete(e, "APP_ALLOWED_EMAIL") },
		"an empty address":   func(e map[string]string) { e["APP_ALLOWED_EMAIL"] = "" },
	} {
		t.Run(name, func(t *testing.T) {
			newSignInServer(t, configured, publishedKeys).assertServed(t, with(nil))
			environment := maps.Clone(configured)
			change(environment)
			s := newSignInServer(t, environment, publishedKeys)
			for _, bearer := range []string{with(nil), with(nil), with(fields{"email": ""}), with(fields{"aud": ""})} {
				assertUnauthorized(t, s.send("GET", version, bearer))
			}
			if calls := s.network.calls.Load(); calls != 0 {
				t.Errorf("Google's keys were fetched %d times, want never", calls)
			}
		})
	}
}

func TestSignInRefusesWhileGooglesKeysCannotBeFetched(t *testing.T) {
	for name, failing := range map[string]func(*http.Request) (*http.Response, error){
		"unreachable": func(*http.Request) (*http.Response, error) { return nil, errors.New("unreachable") },
		"an error":    func(*http.Request) (*http.Response, error) { return respond(503, "") },
		"no keys":     func(*http.Request) (*http.Response, error) { return respond(200, "<html>") },
		// Fails only once the client gives up.
		"no answer": func(r *http.Request) (*http.Response, error) { <-r.Context().Done(); return nil, r.Context().Err() },
	} {
		t.Run(name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				s := newSignInServer(t, configured, failing)
				start := time.Now()
				assertUnauthorized(t, s.send("GET", version, with(nil)))
				if waited := time.Since(start); waited > 10*time.Second {
					t.Errorf("the answer took %v, want at most 10s", waited)
				}
				if calls := s.network.calls.Load(); calls != 1 {
					t.Errorf("Google's keys were fetched %d times, want once", calls)
				}
				s.assertLogged(t, nil, "keys-unavailable")
				// The fetch ends after the answer it fails.
				synctest.Wait()
				s.network.answer = publishedKeys
				s.assertServed(t, with(nil))
			})
		})
	}
}

// A principal made elsewhere under the same ID passed no check of a token.
func TestSignInAuthorizesOnlyThePrincipalItAdmitted(t *testing.T) {
	signIn := &googleSignIn{}
	for principal, want := range map[securityctx.Principal]bool{
		allowedAccount{securityctx.User("allowed-account")}: true,
		securityctx.User("allowed-account"):                 false,
		securityctx.User("another-account"):                 false,
	} {
		if allowed, err := signIn.Authorize(t.Context(), principal, nil); allowed != want || err != nil {
			t.Errorf("Authorize(%#v) = %v, %v, want %v", principal, allowed, err, want)
		}
	}
}

// GitHub's redirect carries a code and a state, and its request needs no sign-in.
func TestTheLogDoesNotHoldTheQueryOfTheCallback(t *testing.T) {
	var log bytes.Buffer
	logger, err := serve.NewLogger(&log)
	if err != nil {
		t.Fatal(err)
	}
	server, err := Server(t.Context(), "127.0.0.1:0", logger)
	if err != nil {
		t.Fatal(err)
	}
	assertRefused(t, server.Handler, "GET", callback+"?code=hidden-code&state=hidden-state", 501, "not_implemented")
	// A query the contract refuses is logged too.
	assertRefused(t, server.Handler, "GET", callback+"?code=hidden-code&other=hidden-state", 400, "bad_request")
	if strings.Count(log.String(), callback) < 2 || strings.Contains(log.String(), "hidden") {
		t.Errorf("log = %q, want both requests without their queries", &log)
	}
}
