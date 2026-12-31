package factory

import (
	"context"
	"encoding/json"
	"net/http"

	"go.vipengele.org/httpclient"
	"go.vipengele.org/httpserver"
)

const sessionPath = "/daemon/v1/session"

// The states of a Session.
const (
	stateSignedOut = "signed_out"
	stateSigningIn = "signing_in"
	stateSignedIn  = "signed_in"
)

// The codes of a Problem.
const (
	codeNotConfigured     = "not_configured"
	codeSignInFailed      = "sign_in_failed"
	codeAccountNotAllowed = "account_not_allowed"
	codeServerUnreachable = "server_unreachable"
	codeNotRevoked        = "not_revoked"
)

const messageNotAllowed = "This account is not allowed."

// Session is whom the daemon is signed in as, as the page is told of it.
type Session struct {
	State string `json:"state"`
	// Email is absent until Google has named the account, which after a start is at the first renewal.
	Email string `json:"email,omitempty"`
	// Problem says why the last sign-in ended or did not start, or what its end left undone.
	Problem *Problem `json:"problem,omitempty"`
}

// Problem is what keeps somebody from being signed in, or what a sign-out left undone. Message is shown to
// them.
type Problem struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

// SignedOut is the SignIn of nobody, who cannot sign in because of Problem.
type SignedOut struct{ Problem *Problem }

// NotConfigured returns the SignIn of a daemon whose settings are not usable, as message says.
func NotConfigured(message string) SignedOut {
	return SignedOut{Problem: &Problem{Code: codeNotConfigured, Message: message}}
}

// Source returns nil.
func (SignedOut) Source() httpclient.TokenSource { return nil }

// Unread returns false.
func (SignedOut) Unread() bool { return false }

// Changed returns nil.
func (SignedOut) Changed() <-chan struct{} { return nil }

// Forget does nothing.
func (SignedOut) Forget(context.Context, httpclient.TokenSource) {}

// Session returns the session of nobody.
func (s SignedOut) Session() Session { return Session{State: stateSignedOut, Problem: s.Problem} }

// Start does nothing.
func (SignedOut) Start(context.Context) {}

// End does nothing.
func (SignedOut) End(context.Context) error { return nil }

// Stop does nothing.
func (SignedOut) Stop(context.Context) {}

// handleSession serves the routes of the session, which are the daemon's own and not of the contract.
func handleSession(mux *http.ServeMux, signIn SignIn) {
	mux.HandleFunc("GET "+sessionPath, func(w http.ResponseWriter, _ *http.Request) {
		answerSession(w, signIn)
	})
	mux.HandleFunc("POST "+sessionPath, func(w http.ResponseWriter, r *http.Request) {
		signIn.Start(r.Context())
		answerSession(w, signIn)
	})
	mux.Handle("DELETE "+sessionPath, httpserver.Handler(func(w http.ResponseWriter, r *http.Request) error {
		if err := signIn.End(r.Context()); err != nil {
			return &httpserver.Rejection{
				Status: http.StatusInternalServerError, Code: "sign_out_failed",
				Message: "The sign-in could not be removed from the Keychain. Sign out again.",
			}
		}
		answerSession(w, signIn)
		return nil
	}))
}

func answerSession(w http.ResponseWriter, signIn SignIn) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(signIn.Session()) // fails only when the caller is gone
}
