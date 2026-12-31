package factory

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
	"weak"

	"go.vipengele.org/commons/logging"
	"go.vipengele.org/keychain"
	"go.vipengele.org/oauth"
)

const (
	credential = "the-credential-of-the-app-0123456789"
	page       = "http://localhost:5173"
	version    = "/api/v1/version"
)

// vault is a Keychain that holds one secret. It fails every read with locked and every change with err.
// Before a write it calls writing, if any, and fails the write with its error. Before a removal it calls
// removing, if any.
type vault struct {
	mu          sync.Mutex
	value       string
	locked, err error
	writing     func() error
	removing    func(ctx context.Context)
}

func (v *vault) Get(context.Context, string, string) (string, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	if v.locked != nil {
		return "", v.locked
	}
	if v.value == "" {
		return "", keychain.ErrNotFound
	}
	return v.value, nil
}

func (v *vault) Set(_ context.Context, _, _, value string) error {
	if v.writing != nil {
		if err := v.writing(); err != nil {
			return err
		}
	}
	v.mu.Lock()
	defer v.mu.Unlock()
	if v.err == nil {
		v.value = value
	}
	return v.err
}

func (v *vault) Delete(ctx context.Context, _, _ string) error {
	if v.removing != nil {
		v.removing(ctx)
	}
	v.mu.Lock()
	defer v.mu.Unlock()
	if v.err == nil && v.value == "" {
		return keychain.ErrNotFound
	}
	if v.err == nil {
		v.value = ""
	}
	return v.err
}

func (v *vault) fail(err error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	v.err = err
}

func (v *vault) lock(err error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	v.locked = err
}

func (v *vault) holds() string {
	v.mu.Lock()
	defer v.mu.Unlock()
	return v.value
}

// output is a log that is written while it is read.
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

// idToken returns an ID token of email that n tells apart from the others.
func idToken(email string, n int) string {
	claims, _ := json.Marshal(map[string]any{"email": email, "exp": time.Now().Add(time.Hour).Unix(), "n": n})
	return "e30." + base64.RawURLEncoding.EncodeToString(claims) + ".token-signature"
}

// world is a daemon with a fake Google, Factory, browser and Keychain. A test sets the functions before
// the requests that reach them.
type world struct {
	t                *testing.T
	google, factory  *httptest.Server
	handler          http.Handler
	inbox            *Inbox
	signIn           *Google
	vault            *vault
	log              *output
	browse           func(callback string) // ends the browser step at callback, which carries a code
	exchange         http.HandlerFunc      // answers a sign-in's code
	renew, answer    http.HandlerFunc
	mu               sync.Mutex
	issued           int
	revoked, bearers []string
	authorizations   []url.Values
}

// issue answers with new tokens of email, and with refresh as the refresh token unless it is empty.
func (w *world) issue(rw http.ResponseWriter, email, refresh string) {
	w.mu.Lock()
	w.issued++
	n := w.issued
	w.mu.Unlock()
	rw.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(rw).Encode(map[string]any{
		"access_token": "token-access", "token_type": "Bearer", "expires_in": 3600,
		"id_token": idToken(email, n), "refresh_token": refresh,
	})
}

func (w *world) revocations() []string {
	w.mu.Lock()
	defer w.mu.Unlock()
	return slices.Clone(w.revoked)
}

// newWorld starts a daemon whose Keychain holds stored. Google signs in me@example.com, renews with no new
// refresh token, and the Factory answers 200.
func newWorld(t *testing.T, stored string) *world {
	t.Helper()
	w := &world{t: t, vault: &vault{value: stored}, log: &output{}}
	w.browse = func(callback string) { get(callback) }
	w.exchange = func(rw http.ResponseWriter, r *http.Request) {
		w.issue(rw, "me@example.com", "token-refresh-"+r.Form.Get("code"))
	}
	w.renew = func(rw http.ResponseWriter, _ *http.Request) { w.issue(rw, "me@example.com", "") }
	w.answer = func(rw http.ResponseWriter, _ *http.Request) { _, _ = io.WriteString(rw, "{}") }

	w.google = httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) {
		_ = r.ParseForm()
		switch {
		case r.URL.Path == "/revoke":
			w.mu.Lock()
			w.revoked = append(w.revoked, r.Form.Get("token"))
			w.mu.Unlock()
		case r.Form.Get("grant_type") == "refresh_token":
			w.renew(rw, r)
		default:
			w.exchange(rw, r)
		}
	}))
	w.factory = httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) {
		w.mu.Lock()
		w.bearers = append(w.bearers, r.Header.Get("Authorization"))
		w.mu.Unlock()
		w.answer(rw, r)
	}))
	w.start()
	t.Cleanup(func() {
		w.signIn.Stop(context.Background())
		w.google.Close()
		w.factory.Close()
		for _, secret := range []string{"token-", "@example.com", credential, "the-secret"} {
			if strings.Contains(w.log.String(), secret) {
				t.Errorf("the log holds %q: %s", secret, w.log)
			}
		}
	})
	return w
}

func get(address string) {
	if response, err := http.Get(address); err == nil {
		_ = response.Body.Close()
	}
}

// start starts the daemon, again when it has run before.
func (w *world) start() {
	w.t.Helper()
	logger, err := logging.New(logging.Options{Writer: w.log})
	if err != nil {
		w.t.Fatal(err)
	}
	if w.signIn != nil {
		w.signIn.Stop(w.t.Context())
	}
	w.signIn, err = newGoogle(w.factory.URL, oauth.Config{
		AuthorizationURL: w.google.URL + "/auth", TokenURL: w.google.URL + "/token",
		RevocationURL: w.google.URL + "/revoke", ClientID: "client",
	}, "the-secret", w.vault, w.openBrowser, logger)
	if err != nil {
		w.t.Fatal(err)
	}
	server, inbox, err := New(w.t.Context(), Settings{Server: w.factory.URL, SignIn: w.signIn}, "127.0.0.1:4710",
		[]string{page}, func() string { return credential }, logger)
	if err != nil {
		w.t.Fatal(err)
	}
	w.handler, w.inbox = server.Handler, inbox
}

func (w *world) openBrowser(_ context.Context, address string) error {
	u, err := url.Parse(address)
	if err != nil {
		return err
	}
	query := u.Query()
	w.mu.Lock()
	w.authorizations = append(w.authorizations, query)
	code := strconv.Itoa(len(w.authorizations))
	w.mu.Unlock()
	go w.browse(query.Get("redirect_uri") + "?" + url.Values{"code": {code}, "state": {query.Get("state")}}.Encode())
	return nil
}

// send sends a request with the credential.
func (w *world) send(method, path string) *httptest.ResponseRecorder {
	request := httptest.NewRequest(method, "http://127.0.0.1:4710"+path, nil)
	request.Header.Set("Authorization", "Bearer "+credential)
	recorder := httptest.NewRecorder()
	w.handler.ServeHTTP(recorder, request)
	return recorder
}

// session sends method to the session and returns the one it answers.
func (w *world) session(method string) Session {
	w.t.Helper()
	answer := w.send(method, sessionPath)
	var s Session
	if err := json.Unmarshal(answer.Body.Bytes(), &s); err != nil || answer.Code != http.StatusOK {
		w.t.Fatalf("%s: %d %s", method, answer.Code, answer.Body)
	}
	return s
}

// expect checks that s has the state, the email and the code of a problem, each empty for none.
func (w *world) expect(s Session, state, email, code string) {
	w.t.Helper()
	got := ""
	if s.Problem != nil {
		got = s.Problem.Code
	}
	if s.State != state || s.Email != email || got != code {
		w.t.Errorf("session = %+v with the problem %q, want %q, %q and %q", s, got, state, email, code)
	}
}

// settled signs in and returns the session once the sign-in has ended.
func (w *world) settled() Session {
	w.t.Helper()
	w.expect(w.session(http.MethodPost), stateSigningIn, "", "")
	w.signIn.running.Wait()
	return w.session(http.MethodGet)
}

// logs reports whether the log holds a record of level and message with every one of details.
func (w *world) logs(level, message string, details ...string) bool {
	record := "level=" + level + " msg=" + strconv.Quote(message)
	for line := range strings.Lines(w.log.String()) {
		missing := func(detail string) bool { return !strings.Contains(line, detail) }
		if strings.Contains(line, record) && !slices.ContainsFunc(details, missing) {
			return true
		}
	}
	return false
}

func eventually(t *testing.T, what string, done func() bool) {
	t.Helper()
	for deadline := time.Now().Add(10 * time.Second); !done(); time.Sleep(time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatalf("%s did not happen", what)
		}
	}
}

func forbidden(rw http.ResponseWriter, _ *http.Request) {
	rw.WriteHeader(http.StatusForbidden)
	_, _ = io.WriteString(rw, `{"code":"forbidden"}`)
}

func TestASignInIsKeptAcrossARestart(t *testing.T) {
	w := newWorld(t, "")
	w.expect(w.session(http.MethodGet), stateSignedOut, "", "")
	w.expect(w.settled(), stateSignedIn, "me@example.com", "")

	query := w.authorizations[0]
	if query.Get("scope") != "openid email profile" || query.Get("access_type") != "offline" || query.Get("prompt") != "consent" {
		t.Errorf("authorization = %v", query)
	}
	if got := w.vault.holds(); got != "token-refresh-1" {
		t.Errorf("the Keychain holds %q, want the refresh token alone", got)
	}
	if w.logs("ERROR", "the sign-in in the Keychain cannot be changed") {
		t.Errorf("a write that succeeds is logged as failed: %s", w.log)
	}
	w.start()
	w.expect(w.session(http.MethodGet), stateSignedIn, "", "")
	if answer := w.send(http.MethodGet, version); answer.Code != http.StatusOK {
		t.Errorf("%d %s, want it forwarded", answer.Code, answer.Body)
	}
	w.expect(w.session(http.MethodGet), stateSignedIn, "me@example.com", "")
	if len(w.bearers) != 2 {
		t.Errorf("the Factory got %d requests, want the check and the forwarded one", len(w.bearers))
	}
	for i, bearer := range w.bearers {
		if emailOf(bearer) != "me@example.com" {
			t.Errorf("request %d did not carry an ID token", i)
		}
	}
}

func TestASignInTheKeychainDoesNotKeepSaysSo(t *testing.T) {
	w := newWorld(t, "")
	w.vault.fail(errors.New("locked"))
	w.expect(w.settled(), stateSignedIn, "me@example.com", codeSignInFailed)
	if !w.logs("ERROR", "the sign-in in the Keychain cannot be changed", "error=locked") {
		t.Errorf("the log does not hold the failed write: %s", w.log)
	}
	if answer := w.send(http.MethodGet, version); answer.Code != http.StatusOK {
		t.Errorf("%d %s, want it forwarded", answer.Code, answer.Body)
	}
}

func TestASignInTheKeychainDoesNotKeepDoesNotPromiseToEnd(t *testing.T) {
	w := newWorld(t, "token-refresh")
	w.vault.lock(errors.New("locked"))
	w.vault.fail(errors.New("locked"))
	s := w.settled()
	w.expect(s, stateSignedIn, "me@example.com", codeSignInFailed)
	if s.Problem != nil && strings.Contains(s.Problem.Message, "ends") {
		t.Errorf("message = %q, but the next start takes up the token still stored", s.Problem.Message)
	}
	w.vault.lock(nil)
	w.start()
	w.expect(w.session(http.MethodGet), stateSignedIn, "", "")
}

func TestAFailedSignOutStillSaysThatTheKeychainDidNotKeepTheSignIn(t *testing.T) {
	for name, whileStoring := range map[string]bool{"after the store": false, "while the store runs": true} {
		t.Run(name, func(t *testing.T) {
			w := newWorld(t, "")
			w.vault.fail(errors.New("locked"))
			storing, release := make(chan struct{}), make(chan struct{})
			w.vault.writing = func() error {
				close(storing)
				<-release
				return nil
			}
			w.session(http.MethodPost)
			<-storing
			if !whileStoring {
				close(release)
				w.signIn.running.Wait()
			}
			var signOut sync.WaitGroup
			signOut.Go(func() {
				if answer := w.send(http.MethodDelete, sessionPath); answer.Code != http.StatusInternalServerError {
					t.Errorf("%d %s, want 500", answer.Code, answer.Body)
				}
			})
			if whileStoring {
				eventually(t, "the sign-out", func() bool { return w.signIn.Session().State != stateSigningIn })
				close(release)
			}
			signOut.Wait()
			w.signIn.running.Wait()
			w.expect(w.session(http.MethodGet), stateSignedIn, "me@example.com", codeSignInFailed)
		})
	}
}

func TestWhatFollowsASignInThatIsBeingStoredWins(t *testing.T) {
	for method, want := range map[string]struct{ state, email, holds string }{
		http.MethodDelete: {stateSignedOut, "", ""},
		http.MethodPost:   {stateSignedIn, "me@example.com", "token-refresh-2"},
	} {
		t.Run(method, func(t *testing.T) {
			w := newWorld(t, "")
			storing, release := make(chan struct{}), make(chan struct{})
			first := true
			w.vault.writing = func() error {
				if !first {
					return nil
				}
				first = false
				close(storing)
				<-release
				return errors.New("locked")
			}
			w.session(http.MethodPost)
			<-storing
			w.expect(w.session(http.MethodGet), stateSigningIn, "", "")

			current := func() *attempt {
				w.signIn.mu.Lock()
				defer w.signIn.mu.Unlock()
				return w.signIn.attempt
			}
			before := current()
			var next sync.WaitGroup
			next.Go(func() { w.send(method, sessionPath) })
			eventually(t, method, func() bool { return current() != before })
			close(release)
			next.Wait()
			w.signIn.running.Wait()
			w.expect(w.session(http.MethodGet), want.state, want.email, "")
			if got := w.vault.holds(); got != want.holds {
				t.Errorf("the Keychain holds %q, want %q", got, want.holds)
			}
		})
	}
}

func TestTheSessionNeedsTheCredential(t *testing.T) {
	w := newWorld(t, "token-refresh")
	for _, method := range []string{http.MethodGet, http.MethodPost, http.MethodDelete} {
		recorder := httptest.NewRecorder()
		w.handler.ServeHTTP(recorder, httptest.NewRequest(method, "http://127.0.0.1:4710"+sessionPath, nil))
		if recorder.Code != http.StatusUnauthorized {
			t.Errorf("%s: status = %d, want 401", method, recorder.Code)
		}
		preflight := httptest.NewRequest(http.MethodOptions, "http://127.0.0.1:4710"+sessionPath, nil)
		preflight.Header.Set("Origin", page)
		preflight.Header.Set("Access-Control-Request-Method", method)
		recorder = httptest.NewRecorder()
		w.handler.ServeHTTP(recorder, preflight)
		if !strings.Contains(recorder.Header().Get("Access-Control-Allow-Methods"), method) {
			t.Errorf("%s: a preflight from the page answers %v", method, recorder.Header())
		}
	}
	w.expect(w.session(http.MethodGet), stateSignedIn, "", "")
}

func TestTheSessionIsJSONThatIsNotStored(t *testing.T) {
	// The routes alone, since the server puts a Cache-Control of its own on every answer.
	mux := http.NewServeMux()
	handleSession(mux, SignedOut{})
	recorder := httptest.NewRecorder()
	mux.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, sessionPath, nil))
	header := recorder.Header()
	if got := header.Get("Content-Type"); got != "application/json" {
		t.Errorf("Content-Type = %q", got)
	}
	if got := header.Get("Cache-Control"); got != "no-store" {
		t.Errorf("Cache-Control = %q", got)
	}
}

func TestSigningOutRevokesAndForgets(t *testing.T) {
	for name, googleAnswers := range map[string]bool{"Google answers": true, "Google is gone": false} {
		t.Run(name, func(t *testing.T) {
			w := newWorld(t, "token-refresh")
			if !googleAnswers {
				w.google.Close()
			}
			code := ""
			if !googleAnswers {
				code = codeNotRevoked
			}
			w.expect(w.session(http.MethodDelete), stateSignedOut, "", code)
			if got := w.vault.holds(); got != "" {
				t.Errorf("the Keychain holds %q", got)
			}
			if got := w.revocations(); googleAnswers && !slices.Equal(got, []string{"token-refresh"}) {
				t.Errorf("revoked %q", got)
			}
			if got := w.logs("WARN", "the sign-in cannot be revoked at Google", "error="); got == googleAnswers {
				t.Errorf("a failed revocation is logged: %t, want %t: %s", got, !googleAnswers, w.log)
			}
			if answer := w.send(http.MethodGet, version); answer.Code != http.StatusUnauthorized {
				t.Errorf("status = %d, want 401", answer.Code)
			}
		})
	}
}

func TestASignOutThatLeavesTheTokenInTheKeychainFailsAndCanBeRepeated(t *testing.T) {
	w := newWorld(t, "token-refresh")
	w.vault.fail(errors.New("locked"))
	if answer := w.send(http.MethodDelete, sessionPath); answer.Code != http.StatusInternalServerError {
		t.Errorf("%d %s, want 500", answer.Code, answer.Body)
	}
	w.expect(w.session(http.MethodGet), stateSignedIn, "", "")
	if got := w.revocations(); len(got) != 0 {
		t.Errorf("revoked %q, want nothing while the person is signed in", got)
	}
	if answer := w.send(http.MethodGet, version); answer.Code != http.StatusOK {
		t.Errorf("%d %s, want it forwarded", answer.Code, answer.Body)
	}
	w.vault.fail(nil)
	w.expect(w.session(http.MethodDelete), stateSignedOut, "", "")
	if got := w.vault.holds(); got != "" {
		t.Errorf("the Keychain holds %q", got)
	}
	if got := w.revocations(); !slices.Equal(got, []string{"token-refresh"}) {
		t.Errorf("revoked %q", got)
	}
}

func TestARenewalAfterAFailedSignOutIsStored(t *testing.T) {
	w := newWorld(t, "token-refresh")
	w.renew = func(rw http.ResponseWriter, _ *http.Request) { w.issue(rw, "me@example.com", "token-refresh-new") }
	w.vault.fail(errors.New("locked"))
	w.send(http.MethodDelete, sessionPath)
	w.vault.fail(nil)
	w.send(http.MethodGet, version)
	if got := w.vault.holds(); got != "token-refresh-new" {
		t.Errorf("the Keychain holds %q, want the token of the renewal", got)
	}
}

func TestAFailedSignOutStillSaysThatTheKeychainHoldsAnUnreadSignIn(t *testing.T) {
	w := newWorld(t, "token-refresh")
	w.vault.lock(errors.New("locked"))
	w.vault.fail(errors.New("locked"))
	if answer := w.send(http.MethodDelete, sessionPath); answer.Code != http.StatusInternalServerError {
		t.Errorf("%d %s, want 500", answer.Code, answer.Body)
	}
	w.expect(w.session(http.MethodGet), stateSignedOut, "", codeSignInFailed)
	w.vault.lock(nil)
	w.expect(w.session(http.MethodPost), stateSignedIn, "", "")
}

func TestOnlyASignOutThatSucceedsAnnouncesTheEndOfAnUnreadSignIn(t *testing.T) {
	w := newWorld(t, "token-refresh")
	w.vault.lock(errors.New("locked"))
	changed := w.signIn.Changed()
	announced := func() bool {
		select {
		case <-changed:
			return true
		default:
			return false
		}
	}
	w.vault.fail(errors.New("locked"))
	if err := w.signIn.End(t.Context()); err == nil || announced() {
		t.Errorf("a sign-out that fails: %v, announced: %v", err, announced())
	}
	w.vault.fail(nil)
	if err := w.signIn.End(t.Context()); err != nil || !announced() {
		t.Errorf("a sign-out: %v, announced: %v", err, announced())
	}
}

// Watch takes the channel before the source, so a change here would end the connection it has just begun.
func TestTakingUpTheStoredSignInIsNoChange(t *testing.T) {
	w := newWorld(t, "token-refresh")
	changed := w.signIn.Changed()
	if w.signIn.Source() == nil {
		t.Fatal("the stored sign-in is not taken up")
	}
	select {
	case <-changed:
		t.Error("taking up the stored sign-in is announced as a change")
	default:
	}
}

func TestASignInTheKeychainCouldNotGiveIsTakenUpBySigningIn(t *testing.T) {
	w := newWorld(t, "token-refresh")
	w.vault.lock(errors.New("locked"))
	w.expect(w.session(http.MethodGet), stateSignedOut, "", codeSignInFailed)
	if !w.logs("ERROR", "the stored sign-in cannot be read", "error=locked") {
		t.Errorf("the log does not hold the failed read: %s", w.log)
	}
	w.vault.lock(nil)
	if answer := w.send(http.MethodGet, version); answer.Code != http.StatusUnauthorized {
		t.Errorf("status = %d, want 401: only signing in reads the Keychain again", answer.Code)
	}
	w.expect(w.session(http.MethodGet), stateSignedOut, "", codeSignInFailed)
	w.expect(w.session(http.MethodPost), stateSignedIn, "", "")
	if len(w.authorizations) != 0 {
		t.Errorf("the browser was opened %d times", len(w.authorizations))
	}
	if answer := w.send(http.MethodGet, version); answer.Code != http.StatusOK {
		t.Errorf("%d %s, want it forwarded", answer.Code, answer.Body)
	}
}

func TestASignInOpensTheBrowserWhenTheKeychainGivesNone(t *testing.T) {
	for name, signOut := range map[string]bool{"it still cannot be read": false, "after a sign-out": true} {
		t.Run(name, func(t *testing.T) {
			w := newWorld(t, "token-refresh")
			w.vault.lock(errors.New("locked"))
			if signOut {
				w.expect(w.session(http.MethodDelete), stateSignedOut, "", codeNotRevoked)
				w.vault.lock(nil)
			}
			w.expect(w.settled(), stateSignedIn, "me@example.com", "")
			if got := w.vault.holds(); got != "token-refresh-1" {
				t.Errorf("the Keychain holds %q", got)
			}
		})
	}
}

func TestASignOutWithNothingInAnUnreadKeychainHasNothingToRevoke(t *testing.T) {
	w := newWorld(t, "")
	w.vault.lock(errors.New("locked"))
	w.expect(w.session(http.MethodDelete), stateSignedOut, "", "")
}

func TestASignInTheServerDoesNotTakeIsNotKept(t *testing.T) {
	for name, tc := range map[string]struct {
		answer  http.HandlerFunc
		code    string
		status  string // in the log, or empty when the answer is not logged
		revoked []string
	}{
		"the account is refused": {forbidden, codeAccountNotAllowed, "", []string{"token-refresh-1"}},
		"another 403": {func(rw http.ResponseWriter, _ *http.Request) { rw.WriteHeader(http.StatusForbidden) },
			codeServerUnreachable, "status=403 ", nil},
		"the token is refused": {func(rw http.ResponseWriter, _ *http.Request) { rw.WriteHeader(http.StatusUnauthorized) },
			codeSignInFailed, "status=401 ", nil},
		"no answer": {func(http.ResponseWriter, *http.Request) { panic(http.ErrAbortHandler) },
			codeServerUnreachable, "status=0 ", nil},
	} {
		t.Run(name, func(t *testing.T) {
			w := newWorld(t, "")
			w.answer = tc.answer
			w.expect(w.settled(), stateSignedOut, "", tc.code)
			if got := w.vault.holds(); got != "" {
				t.Errorf("the Keychain holds %q", got)
			}
			if got := w.revocations(); !slices.Equal(got, tc.revoked) {
				t.Errorf("revoked %q, want %q", got, tc.revoked)
			}
			if got := w.logs("WARN", "the server did not take the sign-in", tc.status); got != (tc.status != "") {
				t.Errorf("the log holds the answer: %t, want it with %q: %s", got, tc.status, w.log)
			}
		})
	}
}

func TestASignInWithoutAnIDTokenFails(t *testing.T) {
	w := newWorld(t, "")
	w.exchange = func(rw http.ResponseWriter, _ *http.Request) {
		rw.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(rw, `{"access_token":"token-access","token_type":"Bearer","refresh_token":"token-refresh"}`)
	}
	w.expect(w.settled(), stateSignedOut, "", codeSignInFailed)
	if !w.logs("WARN", "the sign-in with Google failed", "Google issued no ID token") {
		t.Errorf("the log does not say why the sign-in failed: %s", w.log)
	}
	if len(w.bearers) != 0 {
		t.Errorf("the Factory got %d requests, want none", len(w.bearers))
	}
}

func TestAnAccountRefusedLaterIsRevokedAndForgotten(t *testing.T) {
	w := newWorld(t, "token-refresh")
	w.answer = forbidden
	if answer := w.send(http.MethodGet, version); answer.Code != http.StatusForbidden {
		t.Errorf("status = %d, want 403", answer.Code)
	}
	w.expect(w.session(http.MethodGet), stateSignedOut, "", codeAccountNotAllowed)
	if got := w.vault.holds(); got != "" {
		t.Errorf("the Keychain holds %q", got)
	}
	if got := w.revocations(); !slices.Equal(got, []string{"token-refresh"}) {
		t.Errorf("revoked %q", got)
	}
}

func TestAnAccountRefusedLaterWhoseGrantMayLiveOnSaysBoth(t *testing.T) {
	w := newWorld(t, "token-refresh")
	w.answer = func(rw http.ResponseWriter, r *http.Request) {
		w.google.Close()
		forbidden(rw, r)
	}
	w.send(http.MethodGet, version)
	s := w.session(http.MethodGet)
	w.expect(s, stateSignedOut, "", codeNotRevoked)
	if s.Problem != nil && !strings.HasPrefix(s.Problem.Message, messageNotAllowed) {
		t.Errorf("message = %q, want it to say that the account is not allowed", s.Problem.Message)
	}
}

func TestAFailedRevocationKeepsTheProblemOfALaterSignIn(t *testing.T) {
	w := newWorld(t, "")
	w.exchange = func(rw http.ResponseWriter, _ *http.Request) { rw.WriteHeader(http.StatusBadRequest) }
	w.expect(w.settled(), stateSignedOut, "", codeSignInFailed)
	w.signIn.revokeEnded(t.Context(), nil, nil)
	w.expect(w.session(http.MethodGet), stateSignedOut, "", codeSignInFailed)
}

func TestRemovingASignInLeavesTimeForTheRevoking(t *testing.T) {
	for name, end := range map[string]func(w *world){
		"a sign-out":         func(w *world) { w.send(http.MethodDelete, sessionPath) },
		"an account refused": func(w *world) { w.send(http.MethodGet, version) },
	} {
		t.Run(name, func(t *testing.T) {
			w := newWorld(t, "token-refresh")
			w.answer = forbidden
			var left time.Duration
			w.vault.removing = func(ctx context.Context) {
				deadline, _ := ctx.Deadline()
				left = time.Until(deadline)
			}
			end(w)
			if left <= 0 || left > keychainTimeout {
				t.Errorf("the Keychain has %s, want at most %s", left, keychainTimeout)
			}
		})
	}
}

func TestStopWaitsForWhatChangesTheKeychainUntilItsContextEnds(t *testing.T) {
	grantEnded := func(rw http.ResponseWriter, _ *http.Request) {
		rw.WriteHeader(http.StatusBadRequest)
		_, _ = io.WriteString(rw, `{"error":"invalid_grant"}`)
	}
	for name, tc := range map[string]struct {
		method, path  string
		answer, renew http.HandlerFunc
		holds         string
		revoked       []string
	}{
		"a sign-in":          {method: http.MethodPost, path: sessionPath, holds: "token-refresh-1"},
		"a sign-out":         {method: http.MethodDelete, path: sessionPath, revoked: []string{"token-refresh"}},
		"an account refused": {method: http.MethodGet, path: version, answer: forbidden, revoked: []string{"token-refresh"}},
		"a grant ended":      {method: http.MethodGet, path: version, renew: grantEnded},
	} {
		t.Run(name, func(t *testing.T) {
			w := newWorld(t, "token-refresh")
			if tc.answer != nil {
				w.answer = tc.answer
			}
			if tc.renew != nil {
				w.renew = tc.renew
			}
			changing, release := make(chan struct{}), make(chan struct{})
			w.vault.removing = func(context.Context) {
				close(changing)
				<-release
			}
			w.vault.writing = func() error {
				w.vault.removing(t.Context())
				return nil
			}
			var request sync.WaitGroup
			request.Go(func() { w.send(tc.method, tc.path) })
			<-changing

			ended, cancel := context.WithCancel(t.Context())
			cancel()
			w.signIn.Stop(ended)

			stopped := make(chan struct{})
			go func() {
				w.signIn.Stop(context.Background())
				close(stopped)
			}()
			select {
			case <-stopped:
				t.Error("Stop returned while the Keychain was being changed")
			case <-time.After(50 * time.Millisecond):
			}
			close(release)
			<-stopped
			if got := w.vault.holds(); got != tc.holds {
				t.Errorf("the Keychain holds %q, want %q", got, tc.holds)
			}
			if got := w.revocations(); !slices.Equal(got, tc.revoked) {
				t.Errorf("revoked %q, want %q", got, tc.revoked)
			}
			request.Wait()
		})
	}
}

func TestNothingBeginsAfterStop(t *testing.T) {
	w := newWorld(t, "token-refresh")
	source := w.signIn.Source()
	w.signIn.Stop(t.Context())
	w.signIn.Forget(t.Context(), source)
	if err := w.signIn.End(t.Context()); err == nil {
		t.Error("a sign-out after Stop succeeded")
	}
	w.expect(w.session(http.MethodPost), stateSignedIn, "", "")
	if got := w.vault.holds(); got != "token-refresh" {
		t.Errorf("the Keychain holds %q", got)
	}
}

func TestASignInRefusedWhileStoppingHoldsNothing(t *testing.T) {
	w := newWorld(t, "")
	w.signIn.Stop(t.Context())
	type key struct{}
	// A context that is not cancelled stays reachable from its timer until the sign-in would time out.
	held := func() weak.Pointer[[64]byte] {
		value := new([64]byte)
		w.signIn.Start(context.WithValue(t.Context(), key{}, value))
		return weak.Make(value)
	}()
	eventually(t, "the release of the sign-in's context", func() bool {
		runtime.GC()
		return held.Value() == nil
	})
}

func TestWhatEndsASignInCancelsIt(t *testing.T) {
	for name, end := range map[string]func(w *world){
		"another sign-in": func(w *world) { w.session(http.MethodPost) },
		"a sign-out":      func(w *world) { w.session(http.MethodDelete) },
		"a stop": func(w *world) {
			ctx, cancel := context.WithTimeout(w.t.Context(), 10*time.Second)
			defer cancel()
			w.signIn.Stop(ctx)
		},
	} {
		t.Run(name, func(t *testing.T) {
			w := newWorld(t, "")
			w.browse = func(string) {}
			// Longer than eventually waits, and short enough for the cleanup to wait for a sign-in left running.
			w.signIn.timeout = 15 * time.Second
			w.session(http.MethodPost)
			end(w)
			eventually(t, "the end of the first sign-in", func() bool {
				return w.logs("WARN", "the sign-in with Google failed", context.Canceled.Error())
			})
		})
	}
}

func TestASignInClearsTheProblemOfTheAccountBefore(t *testing.T) {
	w := newWorld(t, "token-refresh")
	callbacks := make(chan string, 1)
	w.browse = func(callback string) { callbacks <- callback }
	allowed := w.answer
	w.answer = forbidden
	w.session(http.MethodPost)
	callback := <-callbacks
	w.send(http.MethodGet, version)
	w.answer = allowed
	get(callback)
	w.signIn.running.Wait()
	w.expect(w.session(http.MethodGet), stateSignedIn, "me@example.com", "")
}

func TestASignInNobodyFinishesEndsAndKeepsTheOneBefore(t *testing.T) {
	for stored, state := range map[string]string{"": stateSignedOut, "token-refresh": stateSignedIn} {
		w := newWorld(t, stored)
		w.browse = func(string) {}
		w.signIn.timeout = 10 * time.Millisecond
		w.expect(w.settled(), state, "", codeSignInFailed)
		if got := w.vault.holds(); got != stored {
			t.Errorf("the Keychain holds %q, want %q", got, stored)
		}
	}
	if signInTimeout != 5*time.Minute {
		t.Errorf("a person has %s", signInTimeout)
	}
}

func TestASecondSignInReplacesTheFirst(t *testing.T) {
	w := newWorld(t, "")
	callbacks := make(chan string, 2)
	w.browse = func(callback string) { callbacks <- callback }
	w.session(http.MethodPost)
	first := <-callbacks
	w.session(http.MethodPost)
	second := <-callbacks
	get(first)
	w.expect(w.session(http.MethodGet), stateSigningIn, "", "")
	get(second)
	w.signIn.running.Wait()
	w.expect(w.session(http.MethodGet), stateSignedIn, "me@example.com", "")
	if got := w.vault.holds(); got != "token-refresh-2" {
		t.Errorf("the Keychain holds %q", got)
	}
}

func TestASignOutEndsASignInThatIsBeingChecked(t *testing.T) {
	w := newWorld(t, "")
	checking := make(chan struct{})
	release := make(chan struct{})
	w.answer = func(http.ResponseWriter, *http.Request) {
		close(checking)
		<-release
	}
	defer close(release)
	w.session(http.MethodPost)
	<-checking
	w.expect(w.session(http.MethodDelete), stateSignedOut, "", "")
	w.signIn.running.Wait()
	w.expect(w.session(http.MethodGet), stateSignedOut, "", "")
	if got := w.vault.holds(); got != "" {
		t.Errorf("the Keychain holds %q", got)
	}
	if got := w.revocations(); !slices.Equal(got, []string{"token-refresh-1"}) {
		t.Errorf("revoked %q", got)
	}
}

func TestARenewalStoresANewRefreshToken(t *testing.T) {
	w := newWorld(t, "token-refresh")
	w.renew = func(rw http.ResponseWriter, _ *http.Request) { w.issue(rw, "me@example.com", "token-refresh-new") }
	w.send(http.MethodGet, version)
	if got := w.vault.holds(); got != "token-refresh-new" {
		t.Errorf("the Keychain holds %q", got)
	}
}

func TestOnlyARefusedRenewalForgetsTheSignIn(t *testing.T) {
	w := newWorld(t, "token-refresh")
	w.renew = func(rw http.ResponseWriter, _ *http.Request) { rw.WriteHeader(http.StatusServiceUnavailable) }
	if answer := w.send(http.MethodGet, version); answer.Code != http.StatusBadGateway {
		t.Errorf("status = %d, want 502", answer.Code)
	}
	w.expect(w.session(http.MethodGet), stateSignedIn, "", "")

	w.renew = func(rw http.ResponseWriter, _ *http.Request) {
		rw.WriteHeader(http.StatusUnauthorized)
		_, _ = io.WriteString(rw, `{"error":"invalid_client"}`)
	}
	answer := w.send(http.MethodGet, version)
	if answer.Code != http.StatusBadGateway || !strings.Contains(answer.Body.String(), "google_client_refused") {
		t.Errorf("%d %s, want 502 google_client_refused", answer.Code, answer.Body)
	}
	w.expect(w.session(http.MethodGet), stateSignedIn, "", "")
	if got := w.vault.holds(); got != "token-refresh" {
		t.Errorf("the Keychain holds %q", got)
	}

	w.renew = func(rw http.ResponseWriter, _ *http.Request) {
		rw.WriteHeader(http.StatusBadRequest)
		_, _ = io.WriteString(rw, `{"error":"invalid_grant"}`)
	}
	if answer := w.send(http.MethodGet, version); answer.Code != http.StatusUnauthorized {
		t.Errorf("status = %d, want 401", answer.Code)
	}
	w.expect(w.session(http.MethodGet), stateSignedOut, "", codeSignInFailed)
	if !w.logs("WARN", "Google refused to renew the sign-in", "invalid_grant") {
		t.Errorf("the log does not hold the refusal: %s", w.log)
	}
	if got := w.vault.holds(); got != "" {
		t.Errorf("the Keychain holds %q", got)
	}
}

func TestALateRenewalDoesNotRestoreASignInThatEnded(t *testing.T) {
	w := newWorld(t, "token-refresh")
	renewing := make(chan struct{})
	release := make(chan struct{})
	w.renew = func(rw http.ResponseWriter, _ *http.Request) {
		close(renewing)
		<-release
		w.issue(rw, "me@example.com", "token-refresh-new")
	}
	var requests sync.WaitGroup
	requests.Go(func() { w.send(http.MethodGet, version) })
	<-renewing
	requests.Go(func() { w.send(http.MethodDelete, sessionPath) })
	eventually(t, "the sign-out", func() bool { return w.vault.holds() == "" })
	close(release)
	requests.Wait()
	w.expect(w.session(http.MethodGet), stateSignedOut, "", "")
	if got := w.vault.holds(); got != "" {
		t.Errorf("the Keychain holds %q", got)
	}
	if got := w.revocations(); !slices.Equal(got, []string{"token-refresh-new"}) {
		t.Errorf("revoked %q, want the token of the renewal", got)
	}
}

func TestTheBrowserCommandKeepsTheAddressOutOfItsArguments(t *testing.T) {
	const address = "https://accounts.google.com/o/oauth2/v2/auth?code_challenge=c&state=s"
	cmd, err := browserCommand(context.Background(), address)
	if err != nil {
		t.Fatal(err)
	}
	if slices.ContainsFunc(cmd.Args, func(a string) bool { return strings.Contains(a, address) }) {
		t.Errorf("an argument holds the address: %q", cmd.Args)
	}
	script, err := io.ReadAll(cmd.Stdin)
	if err != nil {
		t.Fatal(err)
	}
	if want := `open location "` + address + `"`; string(script) != want {
		t.Errorf("standard input holds %q, want %q", script, want)
	}
	for _, bad := range []string{address + `"`, address + `\`} {
		if _, err := browserCommand(context.Background(), bad); err == nil || strings.Contains(err.Error(), address) {
			t.Errorf("for %q the error is %v, want a refusal that does not quote the address", bad, err)
		}
	}
}
