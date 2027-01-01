package api

import (
	"context"
	"errors"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/coreos/go-oidc/v3/oidc"
	"go.vipengele.org/commons/logging"
	"go.vipengele.org/commons/securityctx"
	"go.vipengele.org/httpserver/openapi"
)

const (
	googleIssuer = "https://accounts.google.com"
	googleKeys   = "https://www.googleapis.com/oauth2/v3/certs"
	// keysTimeout bounds one fetch of Google's keys, which requests wait for.
	keysTimeout = 10 * time.Second
)

var (
	errNoToken      = errors.New("the request carries no bearer token")
	errRefusedToken = errors.New("the Google token is refused")
)

// googleSignIn lets in the one allowed Google account: another account is a 403, and anything else a
// 401. It is the server's authenticator and its authorizer.
type googleSignIn struct {
	// verifier is nil while a setting is missing, which refuses every token.
	verifier     *oidc.IDTokenVerifier
	clientIDs    []string
	allowedEmail string
	logger       *logging.Logger
}

// allowedAccount is the principal of a token that passed every check. Only its type lets a caller in:
// the ID and the other fields of a principal do not.
type allowedAccount struct{ securityctx.Principal }

// newGoogleSignIn returns the sign-in of settings. ctx lives as long as the program, since Google's
// keys are fetched on it. transport carries those fetches.
func newGoogleSignIn(
	ctx context.Context, settings settings, logger *logging.Logger, transport http.RoundTripper,
) *googleSignIn {
	g := &googleSignIn{clientIDs: settings.GoogleClientIds, allowedEmail: settings.AllowedEmail, logger: logger}
	if len(g.clientIDs) == 0 || slices.Contains(g.clientIDs, "") || g.allowedEmail == "" {
		return g
	}
	ctx = oidc.ClientContext(ctx, &http.Client{Timeout: keysTimeout, Transport: transport})
	g.verifier = oidc.NewVerifier(googleIssuer, googleKeySet{oidc.NewRemoteKeySet(ctx, googleKeys)}, &oidc.Config{
		SupportedSigningAlgs: []string{oidc.RS256},
		// The library takes a token for several audiences, and knows one client ID. check is stricter.
		SkipClientIDCheck: true,
	})
	return g
}

// keysUnfetched is the context key of the *bool that googleKeySet sets when Google's keys cannot be
// fetched.
type keysUnfetched struct{}

// googleKeySet tells a failed fetch of Google's keys from a refused signature, which the verifier's
// error does not: it keeps the key set's error as text only.
type googleKeySet struct{ oidc.KeySet }

func (k googleKeySet) VerifySignature(ctx context.Context, jwt string) ([]byte, error) {
	payload, err := k.KeySet.VerifySignature(ctx, jwt)
	// The remote key set wraps the error of a fetch, and no other. It also does so when the request ends
	// while it waits, which says nothing of Google.
	if errors.Unwrap(err) != nil && ctx.Err() == nil {
		if unfetched, ok := ctx.Value(keysUnfetched{}).(*bool); ok {
			*unfetched = true
		}
	}
	return payload, err
}

// Authenticate implements httpserver.Authenticator. Its error says nothing of the token, and the log
// only which check refused it.
func (g *googleSignIn) Authenticate(r *http.Request) (securityctx.Principal, error) {
	scheme, token, _ := strings.Cut(r.Header.Get("Authorization"), " ")
	if token == "" || !strings.EqualFold(scheme, "Bearer") {
		return nil, errNoToken
	}
	if g.verifier == nil {
		return nil, errRefusedToken
	}
	reason := g.check(r.Context(), token)
	if reason == "" {
		return allowedAccount{securityctx.User("allowed-account")}, nil
	}
	g.logger.InfoContext(r.Context(), "refused a Google token", "reason", reason)
	// The email is the last check, so this token is a valid one of another account.
	if reason == emailNotAllowed {
		return securityctx.User("another-account"), nil
	}
	return nil, errRefusedToken
}

// Challenge implements httpserver.Authenticator.
func (*googleSignIn) Challenge() string { return "Bearer" }

// Authorize implements openapi.Authorizer.
func (*googleSignIn) Authorize(_ context.Context, caller securityctx.Principal, _ *openapi.Declaration) (bool, error) {
	_, allowed := caller.(allowedAccount)
	return allowed, nil
}

const emailNotAllowed = "email-not-allowed"

// check returns why token is refused, or "" for a token of the allowed account. The reason never
// holds the library's error, which can quote the token's claims.
func (g *googleSignIn) check(ctx context.Context, token string) string {
	var unfetched bool
	verified, err := g.verifier.Verify(context.WithValue(ctx, keysUnfetched{}, &unfetched), token)
	if unfetched {
		return "keys-unavailable"
	}
	if err != nil {
		return "token"
	}
	// A map, because a struct would also take a claim whose name differs in case.
	var claims map[string]any
	if err := verified.Claims(&claims); err != nil {
		return "token"
	}
	if len(verified.Audience) != 1 || !slices.Contains(g.clientIDs, verified.Audience[0]) {
		return "audience"
	}
	email, _ := claims["email"].(string)
	if isVerified, _ := claims["email_verified"].(bool); !isVerified || email == "" {
		return "email-unverified"
	}
	if !equalFoldASCII(email, g.allowedEmail) {
		return emailNotAllowed
	}
	return ""
}

// equalFoldASCII reports whether a and b are equal, ignoring the case of ASCII letters only.
// strings.EqualFold also takes U+017F for "s" and U+212A for "k", which makes another address equal.
func equalFoldASCII(a, b string) bool {
	return lowerASCII(a) == lowerASCII(b)
}

func lowerASCII(s string) string {
	b := []byte(s)
	for i, c := range b {
		if 'A' <= c && c <= 'Z' {
			b[i] = c + ('a' - 'A')
		}
	}
	return string(b)
}
