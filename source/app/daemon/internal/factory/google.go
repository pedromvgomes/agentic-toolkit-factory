package factory

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"os/exec"
	"strings"
	"sync"
	"time"

	"go.vipengele.org/commons/logging"
	"go.vipengele.org/httpclient"
	"go.vipengele.org/keychain"
	"go.vipengele.org/oauth"
)

const (
	// signInTimeout is how long a person has to finish a sign-in.
	signInTimeout = 5 * time.Minute
	// endTimeout bounds what follows a sign-in or its end: the Keychain, which may ask for its password,
	// and the revoking. It is shorter than the time the daemon's own server has to write an answer.
	endTimeout = 20 * time.Second
	// keychainTimeout is the part of endTimeout that the Keychain gets to remove a sign-in, which leaves the
	// rest to the revoking.
	keychainTimeout = 12 * time.Second

	// The name of the refresh token in the Keychain.
	keychainService = "agtk-factory-app-daemon"
	keychainAccount = "google-refresh-token"
)

// problemUnread is the problem while the Keychain may hold a sign-in that is still to be taken up.
var problemUnread = &Problem{Code: codeSignInFailed, Message: "The sign-in could not be read from the Keychain. " +
	"Signing in tries the Keychain again."}

// problemUnkept is the problem of an account whose refresh token the Keychain did not take.
var problemUnkept = &Problem{Code: codeSignInFailed, Message: "The sign-in could not be kept in the Keychain. " +
	"At the next start the app may be signed out, or signed in with an earlier sign-in. Sign out removes what is stored."}

// secretStore is the part of keychain.Store that Google uses.
type secretStore interface {
	Get(ctx context.Context, service, account string) (string, error)
	Set(ctx context.Context, service, account, value string) error
	Delete(ctx context.Context, service, account string) error
}

// Google is the SignIn of a Google account. It keeps the account's refresh token in the Keychain and
// everything else in memory.
type Google struct {
	origin  *url.URL
	client  *httpclient.Client // sends no token
	oauth   *oauth.Client
	secrets secretStore
	open    func(ctx context.Context, url string) error
	timeout time.Duration
	logger  *logging.Logger

	// load reads the Keychain once, at the first use: a locked Keychain asks for its password, which
	// must not hold up the start. After a read that fails, only Start reads again, since each read can
	// ask for that password.
	load func()
	// running counts the work that Stop waits for: the calls of signIn, End and Forget, and the end of an
	// account at a refused renewal. It grows only under mu while stopping is false, so never once Stop waits.
	running sync.WaitGroup
	// storing is held by the one call of store that changes the Keychain.
	storing sync.Mutex

	mu      sync.Mutex
	account *account      // nil while nobody is signed in; only setAccount sets it
	changed chan struct{} // closed, and replaced, when account changes or an unread sign-in ends
	attempt *attempt      // nil while no sign-in is running
	problem *Problem
	// unread says that the Keychain may hold a sign-in that is still to be taken up.
	unread bool
	// endingUnread counts the calls of End that are deleting an unread sign-in from the Keychain. One that
	// fails makes the sign-in unread again.
	endingUnread int
	// stopping says that Stop has been called.
	stopping bool
}

// account is one sign-in. It is the source of its ID tokens.
type account struct {
	google *Google
	source *oauth.Source

	// Guarded by google.mu.
	refreshToken string
	email        string
	// ending counts the calls of End that are deleting the account from the Keychain.
	ending int
	// unkept says that the last write of the account to the Keychain failed.
	unkept bool
}

// attempt is a sign-in that is running.
type attempt struct {
	cancel context.CancelFunc
	// ended says that the person signed out meanwhile. It is guarded by Google.mu.
	ended bool
}

// NewGoogle returns the sign-in to server, an origin, through the Google client of the type Desktop app
// that clientID and clientSecret name.
func NewGoogle(server, clientID, clientSecret string, logger *logging.Logger) (*Google, error) {
	secrets, err := keychain.New()
	if err != nil {
		return nil, err
	}
	// #nosec G101 -- TokenURL is the address of Google's public token endpoint, not a credential
	return newGoogle(server, oauth.Config{
		AuthorizationURL: "https://accounts.google.com/o/oauth2/v2/auth",
		TokenURL:         "https://oauth2.googleapis.com/token",
		RevocationURL:    "https://oauth2.googleapis.com/revoke",
		ClientID:         clientID,
	}, clientSecret, secrets, openBrowser, logger)
}

func newGoogle(
	server string, provider oauth.Config, clientSecret string, secrets secretStore,
	open func(ctx context.Context, url string) error, logger *logging.Logger,
) (*Google, error) {
	origin, err := ParseOrigin(server)
	if err != nil {
		return nil, err
	}
	client, err := newClient(logger)
	if err != nil {
		return nil, err
	}
	provider.Scopes = []string{"openid", "email", "profile"}
	// Google gives a refresh token for offline access, and a new one only with consent.
	provider.AuthParams = map[string]string{"access_type": "offline", "prompt": "consent"}
	signer, err := oauth.New(provider, oauth.WithClientSecret(clientSecret))
	if err != nil {
		return nil, err
	}
	g := &Google{
		origin: origin, client: client, oauth: signer, secrets: secrets, open: open, timeout: signInTimeout,
		logger: logger, unread: true, changed: make(chan struct{}),
	}
	g.load = sync.OnceFunc(func() { g.restore() })
	return g, nil
}

// openBrowser asks macOS to open address in the person's browser.
func openBrowser(ctx context.Context, address string) error {
	cmd, err := browserCommand(ctx, address)
	if err != nil {
		return err
	}
	return cmd.Run()
}

// browserCommand returns the command that opens address. The address goes on standard input, since every
// account of the machine can read a process's arguments, and an authorization URL holds the state of its
// sign-in. An address that would end the string of the script is refused.
func browserCommand(ctx context.Context, address string) (*exec.Cmd, error) {
	if strings.ContainsAny(address, `"\`) {
		return nil, errors.New("the address to open holds a quote or a backslash")
	}
	// #nosec G204 -- a fixed program run without a shell, whose arguments are constant: the address goes on standard input
	cmd := exec.CommandContext(ctx, "/usr/bin/osascript", "-")
	cmd.Stdin = strings.NewReader(`open location "` + address + `"`)
	return cmd, nil
}

// restore takes up the sign-in that the Keychain holds, and reports whether somebody is signed in. What
// it reads counts for nothing once a sign-in or a sign-out has come first.
func (g *Google) restore() bool {
	ctx, cancel := context.WithTimeout(context.Background(), endTimeout)
	defer cancel()
	token, err := g.secrets.Get(ctx, keychainService, keychainAccount)
	var restored *account
	switch {
	case isNothingStored(err):
		err = nil
	case err == nil:
		restored, err = g.newAccount(token)
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	if !g.unread || g.attempt != nil {
		return g.account != nil
	}
	if err != nil {
		g.logger.ErrorContext(ctx, "the stored sign-in cannot be read", "error", err)
		g.problem = problemUnread
		return false
	}
	g.setAccount(restored)
	g.problem, g.unread = nil, false
	return restored != nil
}

// isNothingStored reports whether err says that the Keychain holds no sign-in. A system without a
// Keychain never holds one.
func isNothingStored(err error) bool {
	return errors.Is(err, keychain.ErrNotFound) || errors.Is(err, keychain.ErrUnsupported)
}

// newAccount returns the account of refreshToken. What its source reports during a renewal reaches the
// Keychain and the session from here, since no request need see the renewal.
func (g *Google) newAccount(refreshToken string) (*account, error) {
	a := &account{google: g, refreshToken: refreshToken}
	source, err := g.oauth.TokenSource(refreshToken,
		oauth.WithIDToken(),
		oauth.WithOnRefreshToken(func(ctx context.Context, renewed string) {
			g.mu.Lock()
			a.refreshToken = renewed
			g.mu.Unlock()
			_ = g.store(ctx)
		}),
		oauth.WithOnRefused(func(ctx context.Context, err *httpclient.TokenRefusedError) {
			g.logger.WarnContext(ctx, "Google refused to renew the sign-in", "error", err)
			if endsGrant(err) {
				// While stopping, Stop waits for the renewal that this is part of.
				if g.begin() {
					defer g.running.Done()
				}
				g.drop(ctx, a, &Problem{Code: codeSignInFailed, Message: "Google has ended the sign-in. Sign in again."})
			}
		}))
	if err != nil {
		return nil, err
	}
	a.source = source
	return a, nil
}

// endsGrant reports whether err says that the refresh token cannot be used again. Any other refusal, such
// as that of a mistyped client secret, leaves it good.
func endsGrant(err *httpclient.TokenRefusedError) bool {
	// Google answers unauthorized_client to a refresh token that another client was given.
	return err.Code == "invalid_grant" || err.Code == "unauthorized_client"
}

// Token returns a new ID token of the account.
func (a *account) Token(ctx context.Context) (httpclient.Token, error) {
	token, err := a.source.Token(ctx)
	if err != nil {
		return token, err
	}
	if email := emailOf(token.AccessToken); email != "" {
		a.google.mu.Lock()
		a.email = email
		a.google.mu.Unlock()
	}
	return token, nil
}

// emailOf returns the address in idToken, or nothing. The token is not verified, so the address is only
// for showing: the server verifies the token.
func emailOf(idToken string) string {
	parts := strings.Split(idToken, ".")
	if len(parts) != 3 {
		return ""
	}
	var claims struct {
		Email string `json:"email"`
	}
	payload, _ := base64.RawURLEncoding.DecodeString(parts[1])
	_ = json.Unmarshal(payload, &claims)
	return claims.Email
}

// store makes the Keychain hold the refresh token of the account signed in now, or none. An account that
// is ending counts as none, so that a renewal meanwhile does not write its token back. Every change of
// that account or its token is followed by a call, so whatever order they run in, the last one leaves the
// Keychain as the memory is, and nothing late brings back a sign-in that has ended. When there was none to
// remove, the error is one of isNothingStored.
func (g *Google) store(ctx context.Context) error {
	g.storing.Lock()
	defer g.storing.Unlock()
	g.mu.Lock()
	a := g.account
	var token string
	if a != nil && a.ending == 0 {
		token = a.refreshToken
	}
	g.mu.Unlock()

	var err error
	if token != "" {
		err = g.secrets.Set(ctx, keychainService, keychainAccount, token)
		g.mu.Lock()
		a.unkept = err != nil
		g.mu.Unlock()
	} else if err = g.secrets.Delete(ctx, keychainService, keychainAccount); isNothingStored(err) {
		return err
	}
	if err != nil {
		g.logger.ErrorContext(ctx, "the sign-in in the Keychain cannot be changed", "error", err)
	}
	return err
}

// drop ends the sign-in of a because of problem, and reports whether a was the one signed in.
func (g *Google) drop(ctx context.Context, a *account, problem *Problem) bool {
	g.mu.Lock()
	current := g.account == a
	if current {
		g.setAccount(nil)
		g.problem = problem
	}
	g.mu.Unlock()
	if current {
		_ = g.remove(ctx)
	}
	return current
}

// remove is store for a sign-in that ends. It leaves the part of ctx beyond keychainTimeout to the revoking.
func (g *Google) remove(ctx context.Context) error {
	ctx, cancel := context.WithTimeout(ctx, keychainTimeout)
	defer cancel()
	return g.store(ctx)
}

// revoke ends the grant of a at Google. It first waits for a running renewal, whose new refresh token is
// then the one to revoke.
func (g *Google) revoke(ctx context.Context, a *account) error {
	_ = a.source.Stop(ctx)
	g.mu.Lock()
	token := a.refreshToken
	g.mu.Unlock()
	err := g.oauth.Revoke(ctx, token)
	if err != nil {
		g.logger.WarnContext(ctx, "the sign-in cannot be revoked at Google", "error", err)
	}
	return err
}

// revokeEnded revokes the grant of a, whose sign-in has ended, or of a token that could not be read when a
// is nil, which cannot be revoked. A grant that may live on becomes the problem, which also says what
// refusal does, the problem that ended the sign-in, if any.
func (g *Google) revokeEnded(ctx context.Context, a *account, refusal *Problem) {
	if a != nil && g.revoke(ctx, a) == nil {
		return
	}
	message := "The app is signed out, but Google did not confirm the end of its access. " +
		"Remove it at myaccount.google.com/permissions."
	if refusal != nil {
		message = refusal.Message + " " + message
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	// What a sign-in begun meanwhile has to say comes first.
	if g.attempt == nil && g.account == nil && (g.problem == nil || g.problem == refusal) {
		g.problem = &Problem{Code: codeNotRevoked, Message: message}
	}
}

// Source returns the account signed in, or nil.
func (g *Google) Source() httpclient.TokenSource {
	g.load()
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.account == nil {
		return nil
	}
	return g.account
}

// Unread reports whether the Keychain may hold a sign-in that is still to be taken up, also while End is
// deleting it.
func (g *Google) Unread() bool {
	g.load()
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.unread || g.endingUnread > 0
}

// Changed returns the channel that is closed at the next change of the account signed in, or at the end of
// an unread sign-in, which leaves the account nil. The Keychain is read first, so a sign-in that this read
// takes up is no change.
func (g *Google) Changed() <-chan struct{} {
	g.load()
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.changed
}

// setAccount makes a the account signed in. The caller holds mu.
func (g *Google) setAccount(a *account) {
	if g.account == a {
		return
	}
	g.account = a
	g.announce()
}

// announce closes changed and replaces it. The caller holds mu.
func (g *Google) announce() {
	close(g.changed)
	g.changed = make(chan struct{})
}

// Forget ends and revokes the sign-in of source, whose account the server does not allow. While stopping it
// does nothing: the server refuses the account again after the next start.
func (g *Google) Forget(ctx context.Context, source httpclient.TokenSource) {
	if !g.begin() {
		return
	}
	defer g.running.Done()
	ctx, cancel := outlasting(ctx)
	defer cancel()
	a, ok := source.(*account)
	refusal := &Problem{Code: codeAccountNotAllowed, Message: messageNotAllowed}
	if ok && g.drop(ctx, a, refusal) {
		g.revokeEnded(ctx, a, refusal)
	}
}

// Session returns the session now.
func (g *Google) Session() Session {
	g.load()
	g.mu.Lock()
	defer g.mu.Unlock()
	switch {
	case g.attempt != nil:
		return Session{State: stateSigningIn}
	case g.account != nil:
		problem := g.problem
		if problem == nil && g.account.unkept {
			problem = problemUnkept
		}
		return Session{State: stateSignedIn, Email: g.account.email, Problem: problem}
	}
	return Session{State: stateSignedOut, Problem: g.problem}
}

// Start starts a sign-in in the browser, in place of one that is running. Whoever is signed in stays so
// until it succeeds. After a failed read of the Keychain it reads again first, and starts none when that
// read takes up a sign-in, or while stopping.
func (g *Google) Start(ctx context.Context) {
	g.load()
	g.mu.Lock()
	again := g.unread && g.attempt == nil
	g.mu.Unlock()
	if again && g.restore() {
		return
	}
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), g.timeout)
	a := &attempt{cancel: cancel}
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.stopping {
		cancel()
		return
	}
	if g.attempt != nil {
		g.attempt.cancel()
	}
	g.attempt, g.problem = a, nil
	g.running.Go(func() { g.signIn(ctx, a) })
}

// signIn runs a to its end. The outcome counts only while a is the attempt running.
func (g *Google) signIn(ctx context.Context, a *attempt) {
	defer a.cancel()
	signedIn, problem := g.askForAccount(ctx)

	ctx, cancel := outlasting(ctx)
	defer cancel()
	g.mu.Lock()
	kept := g.attempt == a && problem == nil
	switch {
	case kept:
		// The attempt stays until the Keychain has answered, so that the session says signed_in only
		// together with what became of the write. A problem here is that of the account before.
		g.setAccount(signedIn)
		g.problem, g.unread = nil, false
	case g.attempt == a:
		g.attempt, g.problem = nil, problem
	}
	ended := a.ended
	g.mu.Unlock()

	switch {
	case kept:
		_ = g.store(ctx)
		g.mu.Lock()
		if g.attempt == a {
			g.attempt = nil
		}
		g.mu.Unlock()
	// Any other account that is not kept is left to Google: revoking it would also end another sign-in
	// of the same person.
	case signedIn != nil && (ended || problem != nil && problem.Code == codeAccountNotAllowed):
		_ = g.revoke(ctx, signedIn) // nobody was signed in
	}
}

// askForAccount signs a person in through the browser and asks the server whether it allows them. An
// account can be returned beside a problem.
func (g *Google) askForAccount(ctx context.Context) (*account, *Problem) {
	tokens, err := g.oauth.SignIn(ctx, g.open)
	var a *account
	if err == nil {
		a, err = g.newAccount(tokens.RefreshToken)
	}
	if err == nil && tokens.IDToken == "" {
		err = errors.New("Google issued no ID token")
	}
	if err != nil {
		g.logger.WarnContext(ctx, "the sign-in with Google failed", "error", err)
		message := "The sign-in with Google was not completed."
		if errors.Is(err, context.DeadlineExceeded) {
			message = "The sign-in was not finished in time."
		}
		return nil, &Problem{Code: codeSignInFailed, Message: message}
	}
	a.email = emailOf(tokens.IDToken)
	return a, g.check(ctx, tokens.IDToken)
}

// issued is the source of one ID token.
type issued string

func (i issued) Token(context.Context) (httpclient.Token, error) {
	return httpclient.Token{AccessToken: string(i)}, nil
}

// check returns why the server does not take idToken, or nil when it does.
func (g *Google) check(ctx context.Context, idToken string) *Problem {
	ctx, cancel := context.WithTimeout(ctx, answerTimeout)
	defer cancel()
	status, body, err := g.version(ctx, idToken)
	switch {
	case err == nil && status == http.StatusOK:
		return nil
	case err == nil && notAllowed(status, body):
		return &Problem{Code: codeAccountNotAllowed, Message: messageNotAllowed}
	}
	g.logger.WarnContext(ctx, "the server did not take the sign-in", "status", status, "error", err)
	if status == http.StatusUnauthorized {
		return &Problem{Code: codeSignInFailed, Message: "The Factory did not accept the sign-in."}
	}
	return &Problem{Code: codeServerUnreachable, Message: "The Factory cannot be reached, so nobody was signed in."}
}

func (g *Google) version(ctx context.Context, idToken string) (int, []byte, error) {
	client, err := clientOf(g.client, g.origin, issued(idToken))
	if err != nil {
		return 0, nil, err
	}
	response, err := client.Get("/api/v1/version").Response(ctx)
	if err != nil {
		return 0, nil, err
	}
	defer func() { _ = response.Body.Close() }()
	body, err := io.ReadAll(response.Body)
	return response.StatusCode, body, err
}

// End signs out: it ends a running sign-in, forgets the account and revokes its grant. It fails when the
// Keychain still holds the sign-in: whoever is signed in then stays so, and it can be called again. A
// revocation that fails, or that an unread token rules out, leaves the app signed out, with a problem that
// says so. While stopping it fails.
func (g *Google) End(ctx context.Context) error {
	if !g.begin() {
		return errors.New("the daemon is stopping")
	}
	defer g.running.Done()
	g.load()
	ctx, cancel := outlasting(ctx)
	defer cancel()
	g.mu.Lock()
	if g.attempt != nil {
		g.attempt.ended = true
		g.attempt.cancel()
	}
	a, unread := g.account, g.unread
	if a != nil {
		a.ending++
	}
	if unread {
		g.endingUnread++
	}
	g.attempt, g.problem, g.unread = nil, nil, false
	g.mu.Unlock()

	err := g.remove(ctx)
	// A token that could not be read is removed without being revoked.
	unrevoked := unread && err == nil
	if isNothingStored(err) {
		err = nil
	}

	g.mu.Lock()
	if a != nil {
		a.ending--
	}
	if unread {
		g.endingUnread--
	}
	// A sign-in begun meanwhile stays, and so does the grant it replaced, as after any other sign-in.
	ended := err == nil && a != nil && g.account == a
	if ended {
		g.setAccount(nil)
	}
	if err == nil && unread && g.account == nil {
		g.announce()
	}
	if err != nil && unread && g.account == nil {
		g.unread = true
		if g.attempt == nil && g.problem == nil {
			g.problem = problemUnread
		}
	}
	g.mu.Unlock()

	if unrevoked || ended {
		g.revokeEnded(ctx, a, nil)
	}
	return err
}

// begin counts work in running, which its caller ends with Done. While stopping it counts nothing and
// returns false.
func (g *Google) begin() bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	if !g.stopping {
		g.running.Add(1)
	}
	return !g.stopping
}

// Stop ends a running sign-in and waits, until ctx ends, for what is being stored, removed or revoked.
func (g *Google) Stop(ctx context.Context) {
	g.mu.Lock()
	g.stopping = true
	if g.attempt != nil {
		g.attempt.cancel()
	}
	a := g.account
	g.mu.Unlock()
	if a != nil {
		_ = a.source.Stop(ctx)
	}
	done := make(chan struct{})
	go func() {
		g.running.Wait()
		close(done)
	}()
	select {
	case <-done:
	case <-ctx.Done():
	}
}

// outlasting returns a context that lasts for endTimeout, whatever becomes of ctx: a page that goes away
// must not leave a sign-in half ended.
func outlasting(ctx context.Context) (context.Context, context.CancelFunc) {
	return context.WithTimeout(context.WithoutCancel(ctx), endTimeout)
}
