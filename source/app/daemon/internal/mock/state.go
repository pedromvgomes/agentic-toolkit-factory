package mock

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"sync"

	"go.vipengele.org/httpserver"
	"go.vipengele.org/httpserver/openapi"
)

// Mock holds the inbox, the stations, the notification settings, what the maintainer did to the
// Executions and to dispatch, and whether GitHub answers, as the mock server answers them: seeded from
// the cases and changed only in memory. It is safe for concurrent use.
type Mock struct {
	// cases answer every operation, those of the state from the state.
	cases *openapi.Cases
	// github is when the inbox says GitHub was read, and covered the repositories of listRepositories.
	github  json.RawMessage
	covered []string
	// seeded is what the cases say of what can change.
	seeded seeded

	mu sync.Mutex
	// stations are those of the work of every repository.
	stations []Station
	// unreachable is whether GitHub is not answering.
	unreachable bool
	// items are what is left of those of the cases, and added those that arrived, newest last. The inbox
	// is the first and then the second.
	items, added []Item
	// arrived counts the items added since the last reset, and picks the next one and its id.
	arrived  int
	settings Settings
	// cancelled holds the ids of the Executions that were cancelled.
	cancelled map[string]bool
	// pause is the global pause of dispatch, as the contract has it, and nil while there is none.
	pause       json.RawMessage
	subscribers map[chan struct{}]struct{}
}

// seeded is the state as the cases have it.
type seeded struct {
	items      []Item
	stations   []Station
	settings   Settings
	executions []executionRow
}

// restore puts the state back to the cases.
func (m *Mock) restore() {
	m.items = slices.Clone(m.seeded.items)
	m.stations = cloneStations(m.seeded.stations)
	m.settings = m.seeded.settings
	m.settings.Kinds = slices.Clone(m.settings.Kinds)
	m.added, m.arrived, m.unreachable = nil, 0, false
	m.cancelled, m.pause = map[string]bool{}, nil
}

// Inbox returns what needs the maintainer in every repository, most blocking first. The caller must
// not change what the items point to.
func (m *Mock) Inbox() []Item {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.waiting()
}

// waiting returns the inbox, never nil. The caller holds mu.
func (m *Mock) waiting() []Item {
	return append(slices.Clone(m.items), m.added...)
}

// Settings returns the notification settings.
func (m *Mock) Settings() Settings {
	m.mu.Lock()
	defer m.mu.Unlock()
	settings := m.settings
	settings.Kinds = slices.Clone(settings.Kinds)
	return settings
}

// Subscribe returns a channel that receives after the state changes, until stop is called. Changes nobody has received yet are one signal, so a receiver reads the state again and
// counts nothing. The channel is never closed.
func (m *Mock) Subscribe() (changes <-chan struct{}, stop func()) {
	subscriber := make(chan struct{}, 1)
	m.mu.Lock()
	defer m.mu.Unlock()
	m.subscribers[subscriber] = struct{}{}
	return subscriber, func() {
		m.mu.Lock()
		defer m.mu.Unlock()
		delete(m.subscribers, subscriber)
	}
}

// signal tells every subscriber of a change. The caller holds mu.
func (m *Mock) signal() {
	for subscriber := range m.subscribers {
		select {
		case subscriber <- struct{}{}:
		default:
		}
	}
}

// arrive adds the next of arrivals to the inbox, and its crate to the stations, starting over after the
// last. Each has an id of its own, since the same arrival can wait in the inbox more than once.
func (m *Mock) arrive() {
	m.mu.Lock()
	defer m.mu.Unlock()
	item := arrivals[m.arrived%len(arrivals)]
	m.arrived++
	item.ID = fmt.Sprintf("inbox-arrival-%d", m.arrived)
	m.added = append(m.added, item)
	m.addCrate(item)
	m.signal()
}

// settle removes the newest added item, or else the first. An empty inbox stays as it is.
func (m *Mock) settle() {
	m.mu.Lock()
	defer m.mu.Unlock()
	var settled string
	switch {
	case len(m.added) > 0:
		settled = m.added[len(m.added)-1].ID
	case len(m.items) > 0:
		settled = m.items[0].ID
	}
	m.remove(func(item Item) bool { return item.ID == settled })
}

// act removes every item that done reports, since the same work can wait in the inbox more than once.
func (m *Mock) act(done func(Item) bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.remove(done)
}

// remove takes the items gone reports out of the inbox, and the crate of each off the stations unless
// another item in the inbox is the same work. When there are none, nothing is signalled. The caller
// holds mu.
func (m *Mock) remove(gone func(Item) bool) {
	removed := slices.DeleteFunc(m.waiting(), func(item Item) bool { return !gone(item) })
	if len(removed) == 0 {
		return
	}
	m.items, m.added = slices.DeleteFunc(m.items, gone), slices.DeleteFunc(m.added, gone)
	left := m.waiting()
	m.removeCrates(func(crate Crate) bool {
		isWork := func(item Item) bool { return sameWork(item, crate) }
		return slices.ContainsFunc(removed, isWork) && !slices.ContainsFunc(left, isWork)
	})
	m.signal()
}

// clearance empties the inbox and takes every crate that is not running off the stations.
func (m *Mock) clearance() {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.items, m.added = []Item{}, nil
	m.removeCrates(func(crate Crate) bool { return crate.State != "running" })
	m.signal()
}

// outage has GitHub stop answering.
func (m *Mock) outage() { m.setUnreachable(true) }

// recovery has GitHub answer again.
func (m *Mock) recovery() { m.setUnreachable(false) }

func (m *Mock) setUnreachable(unreachable bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.unreachable = unreachable
	m.signal()
}

// reset puts the state back to the cases.
func (m *Mock) reset() {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.restore()
	m.signal()
}

// setKind turns a kind of notification on or off, and reports whether there is such a kind.
func (m *Mock) setKind(kind string, enabled bool) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	i := slices.IndexFunc(m.settings.Kinds, func(k NotificationKind) bool { return k.Kind == kind })
	if i < 0 {
		return false
	}
	m.settings.Kinds[i].Enabled = enabled
	m.signal()
	return true
}

// setQuietHours sets the quiet hours. Nil is none.
func (m *Mock) setQuietHours(hours *QuietHours) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.settings.QuietHours = hours
	m.signal()
}

// inbox is the answer of getInbox.
type inbox struct {
	GitHub    json.RawMessage `json:"github"`
	Items     []Item          `json:"items"`
	Elsewhere *elsewhere      `json:"elsewhere,omitempty"`
}

// elsewhere is what needs the maintainer in the repositories a request leaves out.
type elsewhere struct {
	NeedsYou     int             `json:"needsYou"`
	MostBlocking Item            `json:"mostBlocking"`
	Repositories []repositoryRow `json:"repositories"`
}

type repositoryRow struct {
	Repository string `json:"repository"`
	NeedsYou   int    `json:"needsYou"`
}

// narrow returns the items of the chosen repositories and what waits in the rest, nil when nothing
// does. No choice is every repository.
func (m *Mock) narrow(chosen []any) ([]Item, *elsewhere) {
	items := m.Inbox()
	if len(chosen) == 0 {
		return items, nil
	}
	kept, rest := []Item{}, []Item{}
	for _, item := range items {
		if slices.Contains(chosen, any(item.Repository)) {
			kept = append(kept, item)
		} else {
			rest = append(rest, item)
		}
	}
	if len(rest) == 0 {
		return kept, nil
	}
	left := &elsewhere{NeedsYou: len(rest), MostBlocking: rest[0], Repositories: []repositoryRow{}}
	for _, repository := range m.covered {
		if !slices.Contains(chosen, any(repository)) {
			left.Repositories = append(left.Repositories, repositoryRow{repository, count(rest, repository)})
		}
	}
	return kept, left
}

// count returns how many of items are of repository.
func count(items []Item, repository string) int {
	n := 0
	for _, item := range items {
		if item.Repository == repository {
			n++
		}
	}
	return n
}

// seed reads the state from the general cases of written, and has m.cases answer from it. The
// operations of a state that written has no case for stay with the cases.
func (m *Mock) seed(ctx context.Context, written *openapi.Cases) error {
	handlers := map[string]openapi.Handler[any, any]{}

	var settings Settings
	found, err := general(ctx, written, "/api/v1/notifications/settings", &settings)
	if err != nil {
		return err
	}
	if found {
		m.seeded.settings = settings
		handlers["getNotificationSettings"] = m.answerSettings
		handlers["setNotificationKind"] = m.answerSetKind
		handlers["setQuietHours"] = m.answerSetQuietHours
		handlers["clearQuietHours"] = m.answerClearQuietHours
	}

	var first inbox
	if found, err = general(ctx, written, "/api/v1/inbox", &first); err != nil {
		return err
	}
	if found {
		m.github, m.seeded.items = first.GitHub, first.Items
		var covered struct {
			Repositories []repositoryRow `json:"repositories"`
		}
		if _, err := general(ctx, written, "/api/v1/repositories", &covered); err != nil {
			return err
		}
		for _, row := range covered.Repositories {
			m.covered = append(m.covered, row.Repository)
		}
		var summary struct {
			Stations []Station `json:"stations"`
		}
		if _, err := general(ctx, written, "/api/v1/summary", &summary); err != nil {
			return err
		}
		m.seeded.stations = summary.Stations
		var listed struct {
			Executions []executionRow `json:"executions"`
		}
		if _, err := general(ctx, written, "/api/v1/executions", &listed); err != nil {
			return err
		}
		m.seeded.executions = listed.Executions
		handlers["getInbox"] = m.answerInbox
		handlers["getSummary"] = changed(written, m.reaching(m.narrowStations))
		handlers["listExecutions"] = changed(written, m.filterExecutions)
		handlers["listEvents"] = changed(written, m.filterEvents)
		handlers["listRepositories"] = m.uncoveredWhileReachable(changed(written, m.reaching(m.countRepositories)))
		for _, operation := range []string{"getBacklog", "listDeferredFindings", "listPullRequests"} {
			handlers[operation] = changed(written, m.replaceElsewhere)
		}
		handlers["answerQuestion"] = remembered(written, m.rememberAnswer(written))
		handlers["mergePullRequest"] = remembered(written, m.rememberPullRequest)
		handlers["sendPullRequestForFixes"] = remembered(written, m.rememberPullRequest)
		handlers["queueBacklogIssue"] = remembered(written, m.rememberQueue)
		handlers["cancelExecution"] = remembered(written, m.rememberCancellation)
		handlers["getDispatch"] = changed(written, m.updateDispatch)
		handlers["pauseDispatch"] = changed(written, m.pauseDispatch)
		handlers["resumeDispatch"] = changed(written, m.resumeDispatch)
	}

	m.restore()

	for operation, handler := range handlers {
		if err := m.cases.Func(operation, handler); err != nil {
			return err
		}
	}
	return nil
}

// general decodes the body of the general case of GET on path into body, and reports whether there
// is such a case.
func general(ctx context.Context, cases *openapi.Cases, path string, body any) (bool, error) {
	response, err := cases.Answer(ctx, &openapi.Request[any]{
		Operation: &openapi.Declaration{Method: http.MethodGet, Path: path},
	})
	if missing := (*httpserver.Rejection)(nil); errors.As(err, &missing) && missing.Status == http.StatusNotImplemented {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	data, _ := response.Body.([]byte)
	if err := json.Unmarshal(data, body); err != nil {
		return false, fmt.Errorf("mock case of GET %s: %w", path, err)
	}
	return true, nil
}

func (m *Mock) answerInbox(_ context.Context, req *openapi.Request[any]) (*openapi.Response[any], error) {
	items, left := m.narrow(chosenIn(req))
	if req.Query["order"] == "oldest" {
		slices.SortStableFunc(items, func(a, b Item) int { return a.Since.Compare(b.Since) })
	}
	github, err := m.reading(m.github)
	if err != nil {
		return nil, err
	}
	return &openapi.Response[any]{Body: inbox{GitHub: github, Items: items, Elsewhere: left}}, nil
}

func (m *Mock) answerSettings(context.Context, *openapi.Request[any]) (*openapi.Response[any], error) {
	return &openapi.Response[any]{Body: m.Settings()}, nil
}

func (m *Mock) answerSetKind(ctx context.Context, req *openapi.Request[any]) (*openapi.Response[any], error) {
	kind, _ := req.Path["kind"].(string)
	body, _ := req.Body.(map[string]any)
	enabled, _ := body["enabled"].(bool)
	if !m.setKind(kind, enabled) {
		return nil, &httpserver.Rejection{
			Status: http.StatusNotFound, Code: "unknown_notification_kind",
			Message: "There is no such kind of notification",
		}
	}
	return m.answerSettings(ctx, req)
}

func (m *Mock) answerSetQuietHours(ctx context.Context, req *openapi.Request[any]) (*openapi.Response[any], error) {
	body, _ := req.Body.(map[string]any)
	var hours QuietHours
	hours.From, _ = body["from"].(string)
	hours.To, _ = body["to"].(string)
	hours.TimeZone, _ = body["timeZone"].(string)
	m.setQuietHours(&hours)
	return m.answerSettings(ctx, req)
}

func (m *Mock) answerClearQuietHours(context.Context, *openapi.Request[any]) (*openapi.Response[any], error) {
	m.setQuietHours(nil)
	return &openapi.Response[any]{Status: http.StatusNoContent}, nil
}

// chosenIn returns the repositories a request is narrowed to, each a string.
func chosenIn(req *openapi.Request[any]) []any {
	chosen, _ := req.Query["repository"].([]any)
	return chosen
}

// changed answers a request from its case, whose body change alters.
func changed(
	written *openapi.Cases, change func(req *openapi.Request[any], body map[string]json.RawMessage) error,
) openapi.Handler[any, any] {
	return func(ctx context.Context, req *openapi.Request[any]) (*openapi.Response[any], error) {
		// The tag of a case is not that of the changed body, so the case is asked without If-None-Match
		// and its own tag is left out. The function's answer gets a tag of its own.
		whole := *req
		whole.Header = nil
		response, err := written.Answer(ctx, &whole)
		if err != nil {
			return nil, err
		}
		response.Header.Del("ETag")
		data, _ := response.Body.([]byte)
		var body map[string]json.RawMessage
		if err := json.Unmarshal(data, &body); err != nil {
			return nil, err
		}
		if err := change(req, body); err != nil {
			return nil, err
		}
		if response.Body, err = json.Marshal(body); err != nil {
			return nil, err
		}
		return response, nil
	}
}

// reading returns github, the answer's account of reading GitHub, saying that it does not answer
// during an outage.
func (m *Mock) reading(github json.RawMessage) (json.RawMessage, error) {
	m.mu.Lock()
	unreachable := m.unreachable
	m.mu.Unlock()
	if !unreachable {
		return github, nil
	}
	var read map[string]any
	if err := json.Unmarshal(github, &read); err != nil {
		return nil, err
	}
	read["reachable"] = false
	return json.Marshal(read)
}

// reaching alters a body as change does, and its github as reading does.
func (m *Mock) reaching(
	change func(req *openapi.Request[any], body map[string]json.RawMessage) error,
) func(req *openapi.Request[any], body map[string]json.RawMessage) error {
	return func(req *openapi.Request[any], body map[string]json.RawMessage) error {
		if err := change(req, body); err != nil {
			return err
		}
		var err error
		body["github"], err = m.reading(body["github"])
		return err
	}
}

// uncoveredWhileReachable answers as list does, except that the repositories the Factory does not cover
// are read from GitHub at each request, so during an outage there is no answer for them.
func (m *Mock) uncoveredWhileReachable(list openapi.Handler[any, any]) openapi.Handler[any, any] {
	return func(ctx context.Context, req *openapi.Request[any]) (*openapi.Response[any], error) {
		m.mu.Lock()
		unreachable := m.unreachable
		m.mu.Unlock()
		if unreachable && req.Query["covered"] == false {
			return nil, &httpserver.Rejection{
				Status: http.StatusServiceUnavailable, Code: "github_unreachable",
				Message: "GitHub is not answering",
			}
		}
		return list(ctx, req)
	}
}

// countRepositories sets needsYou in each covered repository of body to its number of inbox items.
func (m *Mock) countRepositories(_ *openapi.Request[any], body map[string]json.RawMessage) error {
	var rows []map[string]any
	if err := json.Unmarshal(body["repositories"], &rows); err != nil {
		return err
	}
	items := m.Inbox()
	for _, row := range rows {
		if _, counted := row["needsYou"]; counted {
			repository, _ := row["repository"].(string)
			row["needsYou"] = count(items, repository)
		}
	}
	var err error
	body["repositories"], err = json.Marshal(rows)
	return err
}

// narrowStations sets the stations of body to those of the chosen repositories. Each counts its
// crates, and build those that are running.
func (m *Mock) narrowStations(req *openapi.Request[any], body map[string]json.RawMessage) error {
	chosen := chosenIn(req)
	m.mu.Lock()
	defer m.mu.Unlock()
	stations := make([]Station, 0, len(m.stations))
	for _, station := range m.stations {
		kept := Station{Station: station.Station, Crates: []Crate{}}
		for _, crate := range station.Crates {
			if len(chosen) > 0 && !slices.Contains(chosen, any(crate.Repository)) {
				continue
			}
			kept.Crates = append(kept.Crates, crate)
			if station.Station != "build" || crate.State == "running" {
				kept.Count++
			}
		}
		stations = append(stations, kept)
	}
	var err error
	body["stations"], err = json.Marshal(stations)
	return err
}

// filterExecutions brings the executions of body up to date and keeps those that have one of the
// statuses and one of the repositories asked for. A filter that is absent keeps every one.
func (m *Mock) filterExecutions(req *openapi.Request[any], body map[string]json.RawMessage) error {
	var executions []map[string]any
	if err := json.Unmarshal(body["executions"], &executions); err != nil {
		return err
	}
	m.updateExecutions(executions)
	statuses, _ := req.Query["status"].([]any)
	chosen := chosenIn(req)
	kept := []map[string]any{}
	for _, execution := range executions {
		if (len(statuses) == 0 || slices.Contains(statuses, execution["status"])) &&
			(len(chosen) == 0 || slices.Contains(chosen, execution["repository"])) {
			kept = append(kept, execution)
		}
	}
	var err error
	body["executions"], err = json.Marshal(kept)
	return err
}

// heldEntries are the ids of the cases' inbox items that the held event counts: those that arrived in
// the quiet period, of a kind that notifies, and that still wait in the cases.
var heldEntries = []string{"inbox-389", "inbox-467"}

// filterEvents keeps the events of body that are of the repositories asked for, and has a held event
// count the entries of those alone, dropping one that counts none. No repository asked for keeps
// every event as the case has it. The events do not follow what changes in memory.
func (m *Mock) filterEvents(req *openapi.Request[any], body map[string]json.RawMessage) error {
	chosen := chosenIn(req)
	if len(chosen) == 0 {
		return nil
	}
	var events []map[string]any
	if err := json.Unmarshal(body["events"], &events); err != nil {
		return err
	}
	held := 0
	for _, item := range m.seeded.items {
		if slices.Contains(heldEntries, item.ID) && slices.Contains(chosen, any(item.Repository)) {
			held++
		}
	}
	kept := []map[string]any{}
	for _, event := range events {
		if event["kind"] == "held" {
			if held > 0 {
				event["count"] = held
				kept = append(kept, event)
			}
			continue
		}
		repository := event["repository"]
		if pullRequest, ok := event["pullRequest"].(map[string]any); ok {
			repository = pullRequest["repository"]
		}
		if slices.Contains(chosen, repository) {
			kept = append(kept, event)
		}
	}
	var err error
	body["events"], err = json.Marshal(kept)
	return err
}

// replaceElsewhere brings elsewhere in body up to date. A case without it stays without.
func (m *Mock) replaceElsewhere(req *openapi.Request[any], body map[string]json.RawMessage) error {
	if _, present := body["elsewhere"]; !present {
		return nil
	}
	_, left := m.narrow(chosenIn(req))
	if left == nil {
		delete(body, "elsewhere")
		return nil
	}
	var err error
	body["elsewhere"], err = json.Marshal(left)
	return err
}
