package gateway

import (
	"bytes"
	"crypto/rand"
	"crypto/rsa"
	"crypto/x509"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"log/slog"
	"maps"
	"net/http"
	"net/http/httptest"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"go.vipengele.org/commons/logging"
	"go.vipengele.org/github"
)

var privateKey = newPrivateKey()

func newPrivateKey() []byte {
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		panic(err)
	}
	return pem.EncodeToMemory(&pem.Block{Type: "RSA PRIVATE KEY", Bytes: x509.MarshalPKCS1PrivateKey(key)})
}

// mint is one request for a token.
type mint struct {
	Installation int
	Repositories []string
	Permissions  map[string]string
}

type fakeInstallation struct {
	account      string
	suspended    bool
	repositories []string
}

// answered is an answer that the fake gives in place of its own.
type answered struct {
	status  int
	message string
	header  map[string]string
}

// fakeGitHub is GitHub on loopback. It lets in only the App's JWT where GitHub does, and elsewhere only a
// token it gave that reaches the repository.
type fakeGitHub struct {
	t             *testing.T
	log           bytes.Buffer
	mu            sync.Mutex
	installations map[int]*fakeInstallation
	redirects     map[string]string         // where a repository moved to, by its old name
	issues        map[string]map[string]any // by path
	lists         map[string][]any          // the lists of an issue, by path
	override      map[string]answered       // by method and path
	tokens        map[string]mint
	mints         []mint
	writes        []string // each request that is not a GET or for a token, with its body
}

// newFakeGitHub returns a GitHub where the App is installed on owner/a and owner/b, and on stranger/a,
// and the App of it, which acts for owner.
func newFakeGitHub(t *testing.T) (*fakeGitHub, *FactoryApp) {
	t.Helper()
	g := &fakeGitHub{
		t: t,
		installations: map[int]*fakeInstallation{
			1: {account: "Owner", repositories: []string{"Owner/b", "Owner/a"}},
			2: {account: "stranger", repositories: []string{"stranger/a"}},
		},
		redirects: map[string]string{}, issues: map[string]map[string]any{}, lists: map[string][]any{},
		override: map[string]answered{}, tokens: map[string]mint{},
	}
	g.issues["/repos/owner/a/issues/1"] = issueAnswer("Owner/a", 1, "open", "", "kept")
	server := httptest.NewServer(g)
	logger, err := logging.New(logging.Options{Writer: &g.log, Level: slog.LevelDebug})
	if err != nil {
		t.Fatal(err)
	}
	a, err := NewFactoryApp("Iv1.app", privateKey, func(account string) bool { return account == "Owner" },
		logger, github.WithAPIURL(server.URL))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		server.Close()
		g.holdsNoSecret("the log", g.log.String())
	})
	return g, a
}

func issueAnswer(repository string, number int, state, reason string, labels ...string) map[string]any {
	named := []any{}
	for _, label := range labels {
		named = append(named, map[string]any{"name": label})
	}
	return map[string]any{
		"number": number, "title": "title", "body": "body", "state": state, "state_reason": reason,
		"labels": named, "repository_url": "https://api.github.com/repos/" + repository,
	}
}

// holdsNoSecret fails the test when text holds a token, a JWT or a line of the key.
func (g *fakeGitHub) holdsNoSecret(what, text string) {
	g.t.Helper()
	secrets := []string{"ghs_", "eyJ"}
	for line := range strings.Lines(string(privateKey)) {
		secrets = append(secrets, strings.TrimSpace(line))
	}
	for _, secret := range secrets {
		if strings.Contains(text, secret) {
			g.t.Errorf("%s holds a secret: %s", what, text)
		}
	}
}

func (g *fakeGitHub) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	g.mu.Lock()
	defer g.mu.Unlock()
	path := strings.ToLower(r.URL.Path)
	if a, ok := g.override[r.Method+" "+path]; ok {
		for name, value := range a.header {
			w.Header().Set(name, value)
		}
		g.record(r)
		reply(w, a.status, map[string]any{"message": a.message})
		return
	}
	credential := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	parts := strings.Split(strings.Trim(path, "/"), "/")
	if parts[0] == "app" || parts[len(parts)-1] == "installation" {
		if strings.Count(credential, ".") != 2 {
			reply(w, 401, map[string]any{"message": "A JSON web token could not be decoded"})
			return
		}
		g.asApp(w, r, parts)
		return
	}
	token, known := g.tokens[credential]
	if !known {
		reply(w, 401, map[string]any{"message": "Bad credentials"})
		return
	}
	if path == "/installation/repositories" {
		repositories := []any{}
		for _, name := range g.installations[token.Installation].repositories {
			repositories = append(repositories, map[string]any{"full_name": name, "archived": name == "Owner/b"})
		}
		reply(w, 200, map[string]any{"total_count": len(repositories), "repositories": repositories})
		return
	}
	access := token.Permissions["issues"]
	if !slices.Contains(token.Repositories, parts[2]) || access == "" || r.Method != "GET" && access != "write" {
		reply(w, 403, map[string]any{"message": "Resource not accessible by integration"})
		return
	}
	if r.Method != "GET" {
		g.record(r)
		if r.Method == "PATCH" {
			reply(w, 200, g.issues[path])
			return
		}
		reply(w, 200, []any{})
		return
	}
	if list, ok := g.lists[path]; ok {
		reply(w, 200, list)
	} else if issue, ok := g.issues[path]; ok {
		reply(w, 200, issue)
	} else if _, ok := g.issues[strings.Join(append([]string{""}, parts[:5]...), "/")]; ok {
		reply(w, 200, []any{})
	} else {
		reply(w, 404, map[string]any{"message": "Not Found"})
	}
}

// asApp answers the App itself.
func (g *fakeGitHub) asApp(w http.ResponseWriter, r *http.Request, parts []string) {
	if r.Method == "POST" {
		id, _ := strconv.Atoi(parts[2])
		asked := mint{Installation: id}
		if err := json.NewDecoder(r.Body).Decode(&asked); err != nil {
			g.t.Errorf("token request: %v", err)
		}
		g.mints = append(g.mints, asked)
		token := fmt.Sprintf("ghs_%d", len(g.mints))
		g.tokens[token] = asked
		reply(w, 201, map[string]any{"token": token, "expires_at": time.Now().Add(time.Hour).UTC().Format(time.RFC3339)})
		return
	}
	if parts[0] == "app" {
		list := []any{}
		for _, id := range slices.Sorted(maps.Keys(g.installations)) {
			list = append(list, g.installationAnswer(id))
		}
		reply(w, 200, list)
		return
	}
	name := parts[1] + "/" + parts[2]
	if moved, ok := g.redirects[name]; ok {
		http.Redirect(w, r, "/repos/"+moved+"/installation", http.StatusMovedPermanently)
		return
	}
	for id, installation := range g.installations {
		if slices.ContainsFunc(installation.repositories, func(r string) bool { return strings.EqualFold(r, name) }) {
			reply(w, 200, g.installationAnswer(id))
			return
		}
	}
	reply(w, 404, map[string]any{"message": "Not Found"})
}

func (g *fakeGitHub) installationAnswer(id int) map[string]any {
	answer := map[string]any{"id": id, "account": map[string]any{"login": g.installations[id].account}, "suspended_at": nil}
	if g.installations[id].suspended {
		answer["suspended_at"] = "2027-01-01T00:00:00Z"
	}
	return answer
}

func (g *fakeGitHub) record(r *http.Request) {
	if r.Method == "GET" || strings.HasSuffix(r.URL.Path, "/access_tokens") {
		return
	}
	var body bytes.Buffer
	_, _ = body.ReadFrom(r.Body) // a body that is cut short fails the comparison
	g.writes = append(g.writes, strings.TrimSpace(r.Method+" "+r.URL.Path+" "+body.String()))
}

func reply(w http.ResponseWriter, status int, body any) {
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body) // the client reports an answer that is cut short
}

// wrote checks the writes that GitHub got.
func (g *fakeGitHub) wrote(want ...string) {
	g.t.Helper()
	if !slices.Equal(g.writes, want) {
		g.t.Errorf("writes = %q, want %q", g.writes, want)
	}
}

// operations are those for one repository, by name.
func operations(t *testing.T, a *FactoryApp, repository string) map[string]func() error {
	ctx := t.Context()
	return map[string]func() error{
		"ReadIssue":    func() error { _, err := a.ReadIssue(ctx, repository, 1); return err },
		"UpdateIssue":  func() error { return a.UpdateIssue(ctx, repository, 1, IssueUpdate{Body: new("")}) },
		"AddLabels":    func() error { return a.AddLabels(ctx, repository, 1, "x") },
		"RemoveLabels": func() error { return a.RemoveLabels(ctx, repository, 1, "kept") },
		"Queue":        func() error { return a.Queue(ctx, repository, 1) },
		"QueueFeature": func() error { return a.QueueFeature(ctx, repository, 1) },
		"Token":        func() error { _, err := a.Token(ctx, repository, Permissions{Contents: ReadAccess}); return err },
	}
}

func TestEachTokenIsForOneRepositoryAndThePermissionsOfItsUse(t *testing.T) {
	write := map[string]string{"issues": "write"}
	for name, permissions := range map[string]map[string]string{
		"ReadIssue": {"issues": "read"}, "UpdateIssue": write, "AddLabels": write, "RemoveLabels": write,
		"Queue": write, "QueueFeature": write, "Token": {"contents": "read"},
	} {
		t.Run(name, func(t *testing.T) {
			g, a := newFakeGitHub(t)
			operation := operations(t, a, "owner/a")[name]
			for range 2 {
				if err := operation(); err != nil {
					t.Fatal(err)
				}
			}
			want := mint{Installation: 1, Repositories: []string{"a"}, Permissions: permissions}
			if !reflect.DeepEqual(g.mints, []mint{want, want}) {
				t.Errorf("token requests = %+v, want %+v for each operation", g.mints, want)
			}
		})
	}
}

func TestAnInstallationOfAnotherOwnerGetsNoToken(t *testing.T) {
	g, a := newFakeGitHub(t)
	for name, operation := range operations(t, a, "stranger/a") {
		if err := operation(); !errors.Is(err, ErrOwnerNotAllowed) {
			t.Errorf("%s = %v", name, err)
		}
	}
	if len(g.mints) != 0 {
		t.Errorf("token requests = %+v", g.mints)
	}
}

func TestARepositoryThatMovedToAnotherOwnerGetsNoToken(t *testing.T) {
	g, a := newFakeGitHub(t)
	for name, operation := range operations(t, a, "owner/a") {
		if err := operation(); err != nil {
			t.Fatalf("%s before the move = %v", name, err)
		}
	}
	served := len(g.mints)
	g.installations[1].repositories = []string{"Owner/b"}
	g.redirects["owner/a"] = "stranger/a"
	for name, operation := range operations(t, a, "owner/a") {
		if err := operation(); !errors.Is(err, ErrOwnerNotAllowed) {
			t.Errorf("%s = %v", name, err)
		}
	}
	if len(g.mints) != served {
		t.Errorf("token requests after the move = %+v", g.mints[served:])
	}
}

func TestAnOldNameGetsNoTokenForARepositoryOfTheSameName(t *testing.T) {
	g, a := newFakeGitHub(t)
	g.redirects["former/a"] = "owner/b"
	for name, operation := range operations(t, a, "former/a") {
		if err := operation(); !errors.Is(err, ErrNotInstalled) {
			t.Errorf("%s = %v", name, err)
		}
	}
	if len(g.mints) != 0 {
		t.Errorf("token requests = %+v", g.mints)
	}
}

func TestRepositoriesOfAllowedOwnersAreListed(t *testing.T) {
	g, a := newFakeGitHub(t)
	g.installations[3] = &fakeInstallation{account: "Owner", suspended: true, repositories: []string{"Owner/c"}}
	g.installations[4] = &fakeInstallation{account: "Owner", repositories: []string{"Owner/d"}}
	g.override["POST /app/installations/4/access_tokens"] = answered{status: 403, message: "This installation has been suspended"}
	got, err := a.ListRepositories(t.Context())
	want := []Repository{{Name: "Owner/a"}, {Name: "Owner/b", Archived: true}}
	if err != nil || !slices.Equal(got, want) {
		t.Errorf("ListRepositories = %v, %v, want %v", got, err, want)
	}
	if wantMints := []mint{{Installation: 1, Permissions: map[string]string{"metadata": "read"}}}; !reflect.DeepEqual(g.mints, wantMints) {
		t.Errorf("token requests = %+v, want %+v", g.mints, wantMints)
	}
	g.override["POST /app/installations/4/access_tokens"] = answered{status: 404, message: "Not Found"}
	if got, err := a.ListRepositories(t.Context()); !errors.Is(err, ErrNotInstalled) || got != nil {
		t.Errorf("ListRepositories with a failed installation = %v, %v", got, err)
	}
}

func TestAnIssueIsReadWithItsLinks(t *testing.T) {
	g, a := newFakeGitHub(t)
	g.issues["/repos/owner/a/issues/1"] = issueAnswer("Owner/a", 1, "open", "reopened", "kept")
	g.lists["/repos/owner/a/issues/1/sub_issues"] = []any{issueAnswer("Owner/b", 7, "closed", "not_planned")}
	g.lists["/repos/owner/a/issues/1/dependencies/blocked_by"] = []any{issueAnswer("Owner/a", 8, "open", "")}
	got, err := a.ReadIssue(t.Context(), "owner/a", 1)
	want := Issue{
		Number: 1, Title: "title", Body: "body", State: Open, Labels: []string{"kept"},
		SubIssues: []IssueRef{{Repository: "Owner/b", Number: 7, State: Closed, StateReason: NotPlanned}},
		BlockedBy: []IssueRef{{Repository: "Owner/a", Number: 8, State: Open}},
	}
	if err != nil || got.At.IsZero() || !reflect.DeepEqual(got.Value, want) {
		t.Errorf("ReadIssue = %+v, %v, want %+v", got, err, want)
	}
	pull := issueAnswer("Owner/a", 2, "open", "")
	pull["pull_request"] = map[string]any{}
	g.issues["/repos/owner/a/issues/2"] = pull
	g.issues["/repos/owner/a/issues/3"] = issueAnswer("stranger/a", 3, "open", "")
	for number, what := range map[int]string{2: "a pull request", 3: "a transferred issue", 9: "no issue"} {
		if _, err := a.ReadIssue(t.Context(), "owner/a", number); !errors.Is(err, ErrNotFound) {
			t.Errorf("ReadIssue of %s = %v", what, err)
		}
	}
}

func TestAnUpdateSendsOnlyWhatItChanges(t *testing.T) {
	for want, update := range map[string]IssueUpdate{
		`{"title":"new"}`:  {Title: new("new"), StateReason: NotPlanned},
		`{"body":""}`:      {Body: new("")},
		`{"state":"open"}`: {State: new(Open)},
		`{"state":"closed","state_reason":"completed"}`:   {State: new(Closed)},
		`{"state":"closed","state_reason":"not_planned"}`: {State: new(Closed), StateReason: NotPlanned},
	} {
		g, a := newFakeGitHub(t)
		if err := a.UpdateIssue(t.Context(), "owner/a", 1, update); err != nil {
			t.Errorf("UpdateIssue(%s) = %v", want, err)
		}
		g.wrote("PATCH /repos/owner/a/issues/1 " + want)
	}
	g, a := newFakeGitHub(t)
	for _, update := range []IssueUpdate{{Title: new(" ")}, {State: new(State("gone"))}} {
		if err := a.UpdateIssue(t.Context(), "owner/a", 1, update); !errors.Is(err, ErrInvalid) {
			t.Errorf("UpdateIssue(%+v) = %v", update, err)
		}
	}
	g.wrote()
}

func TestAddingALabelThatQueuesAddsNone(t *testing.T) {
	g, a := newFakeGitHub(t)
	for _, label := range []string{
		"agtk:queued", "agtk:feature-queued", "AGTK:Queued", "Agtk:Feature-Queued", " agtk:queued", "agtk:feature-queued\t\n",
		"\u00a0agtk:queued\u2003", "agt\u212a:queued",
	} {
		for _, labels := range [][]string{{label}, {"other", label}, {label, "other"}} {
			if err := a.AddLabels(t.Context(), "owner/a", 1, labels...); !errors.Is(err, ErrQueuingLabel) {
				t.Errorf("AddLabels(%q) = %v", labels, err)
			}
		}
	}
	if g.wrote(); len(g.mints) != 0 {
		t.Errorf("token requests = %+v", g.mints)
	}
	if err := a.AddLabels(t.Context(), "owner/a", 1, "agtk:stub", "other"); err != nil {
		t.Fatal(err)
	}
	if err := a.AddLabels(t.Context(), "owner/a", 1); err != nil {
		t.Errorf("AddLabels of none = %v", err)
	}
	g.wrote(`POST /repos/owner/a/issues/1/labels {"labels":["agtk:stub","other"]}`)
}

func TestQueuingAppliesOnlyItsLabelAnew(t *testing.T) {
	for label, queue := range map[string]func(*FactoryApp) error{
		"agtk:queued":         func(a *FactoryApp) error { return a.Queue(t.Context(), "owner/a", 1) },
		"agtk:feature-queued": func(a *FactoryApp) error { return a.QueueFeature(t.Context(), "owner/a", 1) },
	} {
		g, a := newFakeGitHub(t)
		add := `POST /repos/owner/a/issues/1/labels {"labels":["` + label + `"]}`
		if err := queue(a); err != nil {
			t.Fatal(err)
		}
		g.wrote(add)
		// GitHub names the App as the one who queued only when the label is added to an issue without it.
		g.writes = nil
		carried := strings.ToUpper(label)
		g.issues["/repos/owner/a/issues/1"] = issueAnswer("Owner/a", 1, "open", "", "kept", carried)
		if err := queue(a); err != nil {
			t.Fatal(err)
		}
		g.wrote("DELETE /repos/owner/a/issues/1/labels/"+carried, add)
	}
}

func TestOnlyCarriedLabelsAreRemoved(t *testing.T) {
	g, a := newFakeGitHub(t)
	if err := a.RemoveLabels(t.Context(), "owner/a", 1, "absent", "KEPT"); err != nil {
		t.Fatal(err)
	}
	g.wrote("DELETE /repos/owner/a/issues/1/labels/kept")
	g.override["DELETE /repos/owner/a/issues/1/labels/kept"] = answered{status: 404, message: "Label does not exist"}
	if err := a.RemoveLabels(t.Context(), "owner/a", 1, "kept"); err != nil {
		t.Errorf("RemoveLabels of a label taken off meanwhile = %v", err)
	}
	if err := a.RemoveLabels(t.Context(), "owner/a", 9, "kept"); !errors.Is(err, ErrNotFound) {
		t.Errorf("RemoveLabels of no issue = %v", err)
	}
}

func TestEveryNamedLabelIsRemovedAndAFailureToRemoveOneIsReported(t *testing.T) {
	g, a := newFakeGitHub(t)
	g.issues["/repos/owner/a/issues/1"] = issueAnswer("Owner/a", 1, "open", "", "first", "second")
	if err := a.RemoveLabels(t.Context(), "owner/a", 1, "first", "second"); err != nil {
		t.Fatal(err)
	}
	g.wrote("DELETE /repos/owner/a/issues/1/labels/first", "DELETE /repos/owner/a/issues/1/labels/second")
	g.override["DELETE /repos/owner/a/issues/1/labels/first"] = answered{status: 502, message: "Bad Gateway"}
	if err := a.RemoveLabels(t.Context(), "owner/a", 1, "first"); err == nil {
		t.Error("RemoveLabels succeeded though GitHub failed")
	}
}

func TestATokenIsFreshAndOnlyOfWhatTheAppHas(t *testing.T) {
	g, a := newFakeGitHub(t)
	first, err := a.Token(t.Context(), "owner/a", Permissions{Workflows: WriteAccess})
	if err != nil || time.Until(first.ExpiresAt) < 55*time.Minute {
		t.Errorf("Token = expiry %v, %v", first.ExpiresAt, err)
	}
	second, err := a.Token(t.Context(), "owner/a", Permissions{Workflows: WriteAccess})
	if err != nil || first.Value != "ghs_1" || second.Value != "ghs_2" {
		t.Errorf("Token again = %v, want another token", err)
	}
	for _, permissions := range []Permissions{nil, {}, {Checks: WriteAccess}, {"administration": ReadAccess}} {
		if _, err := a.Token(t.Context(), "owner/a", permissions); !errors.Is(err, ErrInvalid) {
			t.Errorf("Token(%v) = %v", permissions, err)
		}
	}
	if len(g.mints) != 2 {
		t.Errorf("token requests = %+v", g.mints)
	}
}

func TestEachFailureIsItsOwnError(t *testing.T) {
	const (
		lookUp   = "GET /repos/owner/a/installation"
		exchange = "POST /app/installations/1/access_tokens"
		patch    = "PATCH /repos/owner/a/issues/1"
	)
	known := []error{ErrInstallationSuspended, ErrNotInstalled, ErrOwnerNotAllowed, ErrNotFound, ErrInvalid}
	for name, c := range map[string]struct {
		request string
		answer  answered
		want    error // nil for any other failure
	}{
		"suspended at the exchange": {exchange, answered{status: 403, message: "This installation has been suspended"}, ErrInstallationSuspended},
		"suspended at the call": {
			patch, answered{status: 403, message: "This GitHub App installation is currently suspended."}, ErrInstallationSuspended,
		},
		"not installed":           {lookUp, answered{status: 404, message: "Not Found"}, ErrNotInstalled},
		"revoked at the exchange": {exchange, answered{status: 404, message: "Not Found"}, ErrNotInstalled},
		"no issue":                {patch, answered{status: 404, message: "Not Found"}, ErrNotFound},
		"a deleted issue":         {patch, answered{status: 410, message: "This issue was deleted"}, ErrNotFound},
		"invalid":                 {patch, answered{status: 422, message: "Validation Failed"}, ErrInvalid},
		"the App is refused":      {lookUp, answered{status: 401, message: "Bad credentials"}, nil},
		"forbidden":               {patch, answered{status: 403, message: "Resource not accessible by integration"}, nil},
		"a server error":          {patch, answered{status: 502, message: "Bad Gateway"}, nil},
	} {
		t.Run(name, func(t *testing.T) {
			g, a := newFakeGitHub(t)
			g.override[c.request] = c.answer
			err := a.UpdateIssue(t.Context(), "owner/a", 1, IssueUpdate{Title: new("new")})
			if err == nil {
				t.Fatal("UpdateIssue succeeded")
			}
			g.holdsNoSecret("the error", err.Error())
			for _, other := range known {
				if errors.Is(err, other) != (other == c.want) {
					t.Errorf("UpdateIssue = %v, want only %v", err, c.want)
				}
			}
			if len(g.writes) > 1 {
				t.Errorf("the write was sent again: %q", g.writes)
			}
		})
	}
}

func TestASuspendedInstallationGetsNoToken(t *testing.T) {
	g, a := newFakeGitHub(t)
	g.installations[1].suspended = true
	for name, operation := range operations(t, a, "owner/a") {
		if err := operation(); !errors.Is(err, ErrInstallationSuspended) {
			t.Errorf("%s = %v", name, err)
		}
	}
	if len(g.mints) != 0 {
		t.Errorf("token requests = %+v", g.mints)
	}
}

func TestARateLimitIsReportedWithItsResetAndNotWaitedOut(t *testing.T) {
	reset := time.Now().Add(20 * time.Second).Truncate(time.Second)
	for name, answer := range map[string]answered{
		"primary": {status: 403, message: "API rate limit exceeded", header: map[string]string{
			"X-RateLimit-Remaining": "0", "X-RateLimit-Reset": strconv.FormatInt(reset.Unix(), 10),
		}},
		"secondary": {status: 403, message: "You have exceeded a secondary rate limit", header: map[string]string{"Retry-After": "20"}},
	} {
		for _, request := range []string{
			"GET /app/installations", "GET /repos/owner/a/installation", "POST /app/installations/1/access_tokens",
			"PATCH /repos/owner/a/issues/1",
		} {
			g, a := newFakeGitHub(t)
			g.override[request] = answer
			started := time.Now()
			err := a.UpdateIssue(t.Context(), "owner/a", 1, IssueUpdate{Title: new("new")})
			if request == "GET /app/installations" {
				_, err = a.ListRepositories(t.Context())
			}
			var limited *RateLimitError
			if !errors.As(err, &limited) || limited.Reset.Sub(reset).Abs() > 10*time.Second {
				t.Errorf("%s limit of %s = %v, want a reset at %v", name, request, err, reset)
			}
			if time.Since(started) > 10*time.Second || len(g.writes) > 1 {
				t.Errorf("%s limit of %s was waited out: %q", name, request, g.writes)
			}
		}
	}
}

func TestAWriteIsSentAgainOnlyWithANewTokenOfTheSameInstallation(t *testing.T) {
	g, a := newFakeGitHub(t)
	g.override["PATCH /repos/owner/a/issues/1"] = answered{status: 401, message: "Bad credentials"}
	err := a.UpdateIssue(t.Context(), "owner/a", 1, IssueUpdate{Title: new("new")})
	if err == nil || errors.Is(err, ErrNotInstalled) {
		t.Errorf("UpdateIssue = %v", err)
	}
	g.holdsNoSecret("the error", fmt.Sprintf("%+v", err))
	want := mint{Installation: 1, Repositories: []string{"a"}, Permissions: map[string]string{"issues": "write"}}
	if len(g.writes) != 2 || !reflect.DeepEqual(g.mints, []mint{want, want}) {
		t.Errorf("writes = %q, token requests = %+v", g.writes, g.mints)
	}
}
