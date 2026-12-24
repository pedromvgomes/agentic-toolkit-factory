// A spike: an MCP server whose "ask" tool puts a question on a web page and answers the call with an
// MCP task, so that the session gets the answer whenever the person gives it. State is in memory.
package main

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"html/template"
	"io"
	"log"
	"net/http"
	"os"
	"slices"
	"sync"
	"time"
)

const (
	tasksExtension = "io.modelcontextprotocol/tasks"
	modern         = "2026-07-28"
	keepFor        = 7 * 24 * time.Hour
)

var versions = []string{modern, "2025-11-25", "2025-06-18", "2025-03-26"}

type option struct {
	Label       string `json:"label"`
	Description string `json:"description"`
}

type question struct {
	ID       string    `json:"-"`
	Run      string    `json:"run"`
	Kind     string    `json:"kind"`
	Text     string    `json:"text"`
	Header   string    `json:"header"`
	Options  []option  `json:"options"`
	Settled  []settled `json:"settled"`
	Left     string    `json:"left_estimate"`
	Asked    time.Time `json:"-"`
	Answered time.Time `json:"-"`
	Polled   time.Time `json:"-"`
	Polls    int       `json:"-"`
	Gaps     []gap     `json:"-"`
	Fetched  time.Time `json:"-"` // when the session's side first read the answer
	Answer   string    `json:"-"`
	Status   string    `json:"-"`
}

type settled struct {
	Question string `json:"question"`
	Answer   string `json:"answer"`
}

// gap counts the status checks made while one interval was asked for, and the time between them.
type gap struct {
	Wanted, Shortest, Longest time.Duration
	Checks                    int
}

// interval is how long the client is asked to wait between two checks: the longer a question stays
// open, the less often. A question in a detailing session starts faster, since the maintainer is there.
func interval(kind string, open time.Duration) time.Duration {
	switch {
	case open >= time.Hour:
		return 5 * time.Minute
	case kind != "detailing" || open >= 10*time.Minute:
		return time.Minute
	case open >= 2*time.Minute:
		return 30 * time.Second
	}
	return 10 * time.Second
}

// checked records one status check.
func (q *question) checked(now time.Time) {
	previous := q.Polled
	q.Polls, q.Polled = q.Polls+1, now
	if previous.IsZero() {
		return
	}
	wanted, took := interval(q.Kind, previous.Sub(q.Asked)), now.Sub(previous).Round(time.Second)
	if n := len(q.Gaps); n == 0 || q.Gaps[n-1].Wanted != wanted {
		q.Gaps = append(q.Gaps, gap{Wanted: wanted, Shortest: took})
	}
	g := &q.Gaps[len(q.Gaps)-1]
	g.Checks++
	g.Shortest, g.Longest = min(g.Shortest, took), max(g.Longest, took)
}

// report is what a session says when its work is done.
type report struct {
	Run     string    `json:"run"`
	Summary string    `json:"summary"`
	At      time.Time `json:"-"`
}

// event is one step of a session, sent by its hooks for the timeline.
type event struct {
	Session string    `json:"session"`
	Event   string    `json:"event"`
	Tool    string    `json:"tool"`
	Agent   string    `json:"agent"`
	Note    string    `json:"note"`
	MS      int       `json:"ms"`
	At      time.Time `json:"at"`
	Took    int64     `json:"-"` // milliseconds from the hook to here
}

type server struct {
	mu        sync.Mutex
	questions []*question
	reports   []report
	events    []event
	refused   int
	hookKey   string
}

type request struct {
	ID     json.RawMessage `json:"id"`
	Method string          `json:"method"`
	Params json.RawMessage `json:"params"`
}

type object = map[string]any

var askSchema = json.RawMessage(`{"type":"object","additionalProperties":false,
"required":["run","kind","text","header","options","settled","left_estimate"],"properties":{
"run":{"type":"string","description":"The run id you were given"},
"kind":{"type":"string","enum":["detailing","implementation"],"description":"The kind of session"},
"text":{"type":"string","description":"The question"},
"header":{"type":"string","description":"The question in a few words"},
"options":{"type":"array","minItems":2,"maxItems":4,"items":{"type":"object","additionalProperties":false,
 "required":["label","description"],"properties":{
 "label":{"type":"string","description":"End the one you recommend with (Recommended)"},
 "description":{"type":"string"}}}},
"settled":{"type":"array","description":"Every decision settled so far","items":{"type":"object",
 "additionalProperties":false,"required":["question","answer"],
 "properties":{"question":{"type":"string"},"answer":{"type":"string"}}}},
"left_estimate":{"type":"string","description":"How many questions are left, as an estimate"}}}`)

var finishSchema = json.RawMessage(`{"type":"object","additionalProperties":false,
"required":["run","summary"],"properties":{
"run":{"type":"string","description":"The run id you were given"},
"summary":{"type":"string","description":"What was done, in Markdown"}}}`)

func (q *question) problem() string {
	if q.Run == "" || q.Text == "" || q.Header == "" || q.Left == "" {
		return "run, text, header and left_estimate must not be empty"
	}
	if q.Kind != "detailing" && q.Kind != "implementation" {
		return "kind must be detailing or implementation"
	}
	if len(q.Options) < 2 || len(q.Options) > 4 {
		return "give two to four options"
	}
	for _, o := range q.Options {
		if o.Label == "" || o.Description == "" {
			return "every option needs a label and a description"
		}
	}
	return ""
}

func toolText(text string, isError bool) object {
	return object{"resultType": "complete", "isError": isError,
		"content": []object{{"type": "text", "text": text}}}
}

func (q *question) task(resultType string) object {
	updated := q.Asked
	if !q.Answered.IsZero() {
		updated = q.Answered
	}
	t := object{"resultType": resultType, "taskId": q.ID, "status": q.Status,
		"createdAt": q.Asked.Format(time.RFC3339), "lastUpdatedAt": updated.Format(time.RFC3339),
		"ttlMs": keepFor.Milliseconds(), "pollIntervalMs": interval(q.Kind, time.Since(q.Asked)).Milliseconds()}
	switch q.Status {
	case "working":
		t["statusMessage"] = "Waiting for the maintainer's answer"
	case "completed":
		if resultType == "complete" {
			t["result"] = toolText("The maintainer answered: "+q.Answer, false)
		}
	}
	return t
}

func (s *server) find(id string) *question {
	i := slices.IndexFunc(s.questions, func(q *question) bool { return q.ID == id })
	if i < 0 {
		return nil
	}
	return s.questions[i]
}

// call answers one JSON-RPC request with a result, or with an error code and message.
func (s *server) call(r request) (object, int, string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	capabilities := object{"tools": object{}, "extensions": object{tasksExtension: object{}}}
	info := object{"name": "factory-ask", "version": "0.0.1"}
	switch r.Method {
	case "server/discover":
		return object{"resultType": "complete", "supportedVersions": versions, "capabilities": capabilities,
			"ttlMs": 0, "cacheScope": "private",
			"_meta": object{"io.modelcontextprotocol/serverInfo": info}}, 0, ""
	case "initialize": // the handshake of the older protocol versions
		var p struct {
			ProtocolVersion string `json:"protocolVersion"`
		}
		_ = json.Unmarshal(r.Params, &p)
		if p.ProtocolVersion == modern || !slices.Contains(versions, p.ProtocolVersion) {
			p.ProtocolVersion = versions[1]
		}
		return object{"protocolVersion": p.ProtocolVersion, "capabilities": object{"tools": object{}},
			"serverInfo": info}, 0, ""
	case "ping":
		return object{}, 0, ""
	case "tools/list":
		return object{"resultType": "complete", "ttlMs": 0, "cacheScope": "private", "tools": []object{{
			"name": "ask", "title": "Ask the maintainer", "inputSchema": askSchema,
			"description": "Asks the maintainer one question and returns the answer. It can take hours. " +
				"Do not carry on past the question before the answer is there.",
			"annotations": object{"readOnlyHint": true, "openWorldHint": false},
		}, {
			"name": "finish", "title": "Report that the work is done", "inputSchema": finishSchema,
			"description": "Reports the result to the maintainer. Call it once, when nothing is left to do or ask.",
			"annotations": object{"readOnlyHint": true, "openWorldHint": false},
		}}}, 0, ""
	case "tools/call":
		return s.callTool(r.Params)
	case "tasks/get", "tasks/cancel", "tasks/update":
		var p struct {
			TaskID string `json:"taskId"`
		}
		_ = json.Unmarshal(r.Params, &p)
		q := s.find(p.TaskID)
		if q == nil {
			return nil, -32602, "unknown task"
		}
		if r.Method == "tasks/cancel" && q.Status == "working" {
			q.Status = "cancelled"
			log.Printf("question %s cancelled by the client", q.ID)
		}
		if r.Method != "tasks/get" {
			return object{"resultType": "complete"}, 0, ""
		}
		q.checked(time.Now().UTC())
		if q.Status == "completed" && q.Fetched.IsZero() {
			q.Fetched = q.Polled
			log.Printf("answer to %s read, %s after it was given", q.ID, q.Fetched.Sub(q.Answered).Round(time.Second))
		}
		return q.task("complete"), 0, ""
	}
	return nil, -32601, "method not found: " + r.Method
}

func (s *server) callTool(params json.RawMessage) (object, int, string) {
	var p struct {
		Name      string          `json:"name"`
		Arguments json.RawMessage `json:"arguments"`
		Meta      struct {
			Client struct {
				Extensions map[string]json.RawMessage `json:"extensions"`
			} `json:"io.modelcontextprotocol/clientCapabilities"`
		} `json:"_meta"`
	}
	if err := json.Unmarshal(params, &p); err != nil || (p.Name != "ask" && p.Name != "finish") {
		return nil, -32602, "unknown tool"
	}
	if p.Name == "finish" {
		done := report{At: time.Now().UTC()}
		if err := json.Unmarshal(p.Arguments, &done); err != nil || done.Run == "" || done.Summary == "" {
			return toolText("Not accepted: run and summary must not be empty", true), 0, ""
		}
		s.reports = append(s.reports, done)
		return toolText("Reported. End your turn.", false), 0, ""
	}
	q := &question{}
	if err := json.Unmarshal(p.Arguments, q); err != nil {
		return toolText("Not accepted: "+err.Error(), true), 0, ""
	}
	if bad := q.problem(); bad != "" {
		return toolText("Not accepted: "+bad, true), 0, ""
	}
	_, canWait := p.Meta.Client.Extensions[tasksExtension]
	log.Printf("ask from run %q, client supports tasks: %t", q.Run, canWait)
	if !canWait {
		return toolText("This client did not offer MCP tasks, so the question was not asked. "+
			"Say so and end your turn.", true), 0, ""
	}
	id := make([]byte, 16)
	_, _ = rand.Read(id)
	q.ID, q.Asked, q.Status = hex.EncodeToString(id), time.Now().UTC(), "working"
	s.questions = append(s.questions, q)
	return q.task("task"), 0, ""
}

func (s *server) mcp(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 1<<20))
	if err != nil {
		http.Error(w, "body too large", http.StatusRequestEntityTooLarge)
		return
	}
	var req request
	reply := object{"jsonrpc": "2.0", "id": nil}
	status := http.StatusOK
	if err := json.Unmarshal(body, &req); err != nil {
		reply["error"] = object{"code": -32700, "message": "parse error"}
		status = http.StatusBadRequest
	} else if len(req.ID) == 0 {
		w.WriteHeader(http.StatusAccepted) // a notification
		return
	} else {
		reply["id"] = req.ID
		result, code, message := s.call(req)
		if code != 0 {
			reply["error"] = object{"code": code, "message": message}
			if code == -32601 {
				status = http.StatusNotFound
			}
		} else {
			reply["result"] = result
		}
		if req.Method != "tasks/get" {
			log.Printf("%s protocol=%q client=%q status=%d %s", req.Method, r.Header.Get("Mcp-Protocol-Version"),
				r.UserAgent(), status, message)
		}
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(reply)
}

// hooks takes the steps that a session's hooks send. The key comes from the environment's network
// secret, which is added to the request after it leaves the session.
func (s *server) hooks(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	defer s.mu.Unlock()
	given := []byte(r.Header.Get("Authorization"))
	if subtle.ConstantTimeCompare(given, []byte("Bearer "+s.hookKey)) != 1 {
		s.refused++
		log.Printf("hook refused, has an Authorization header: %t", len(given) > 0)
		http.Error(w, "no valid key", http.StatusUnauthorized)
		return
	}
	var e event
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<16)).Decode(&e); err != nil {
		http.Error(w, "not an event", http.StatusBadRequest)
		return
	}
	e.Took = time.Since(e.At).Milliseconds()
	s.events = append(s.events, e)
	if len(s.events) > 2000 {
		s.events = s.events[1:]
	}
	w.WriteHeader(http.StatusNoContent)
}

var page = template.Must(template.New("page").Funcs(template.FuncMap{
	"clock": func(t time.Time) string {
		if t.IsZero() {
			return "not yet"
		}
		return t.Format("15:04:05") + " UTC"
	}}).Parse(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Factory questions</title><style>body{font:16px/1.5 system-ui;max-width:42rem;margin:2rem auto;padding:0 1rem}
section{border:1px solid #ccc;border-radius:8px;padding:1rem;margin:1rem 0}button,input{font:inherit;padding:.4rem .8rem}
.o{margin:.6rem 0}small{color:#555}</style><h1>Factory questions</h1>
{{range .Reports}}<section><small>{{.Run}} · done {{clock .At}}</small><pre style="white-space:pre-wrap">{{.Summary}}</pre></section>{{end}}
{{range .Questions}}<section><small>{{.Run}} · {{.Header}} · {{.Status}}</small><h2>{{.Text}}</h2>
{{if eq .Status "working"}}<form method="post">
<input type="hidden" name="id" value="{{.ID}}">{{range .Options}}<div class="o">
<button name="answer" value="{{.Label}}">{{.Label}}</button><br><small>{{.Description}}</small></div>{{end}}</form>
<form method="post"><input type="hidden" name="id" value="{{.ID}}">
<input name="answer" placeholder="Or write your own answer" required> <button>Send</button></form>
{{else}}<p>Answer: {{.Answer}}</p>{{end}}
<small>Left: {{.Left}}<br>Asked {{clock .Asked}} · checked {{.Polls}} times, last {{clock .Polled}} ·
answered {{clock .Answered}} · read by the session's side {{clock .Fetched}}
{{range .Gaps}}<br>asked for a check every {{.Wanted}}: {{.Checks}} checks, {{.Shortest}} to {{.Longest}} apart{{end}}</small></section>
{{else}}<p>No questions yet.</p>{{end}}
<h2>Timeline</h2><p>{{len .Events}} steps received, {{.Refused}} refused for a wrong key.</p>
<table>{{range .Events}}<tr><td>{{clock .At}}<td>{{.Event}}<td>{{.Tool}}<td>{{.Agent}}<td>{{if .MS}}{{.MS}} ms{{end}}<td>{{.Note}}<td><small>arrived after {{.Took}} ms</small>{{end}}</table>`))

func (s *server) web(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if r.Method == http.MethodPost {
		q, answer := s.find(r.FormValue("id")), r.FormValue("answer")
		if q != nil && q.Status == "working" && answer != "" {
			q.Answer, q.Answered, q.Status = answer, time.Now().UTC(), "completed"
			log.Printf("question %s answered after %s", q.ID, q.Answered.Sub(q.Asked).Round(time.Second))
		}
		http.Redirect(w, r, r.URL.Path, http.StatusSeeOther)
		return
	}
	w.Header().Set("Referrer-Policy", "no-referrer")
	newest, steps := slices.Clone(s.questions), slices.Clone(s.events)
	slices.Reverse(newest)
	slices.Reverse(steps)
	if err := page.Execute(w, map[string]any{"Questions": newest, "Reports": s.reports,
		"Events": steps, "Refused": s.refused}); err != nil {
		log.Print(err)
	}
}

func run() error {
	key := os.Getenv("SPIKE_KEY")
	if len(key) < 24 {
		return errors.New("SPIKE_KEY must have 24 characters or more: it is what keeps the addresses private")
	}
	hookKey := os.Getenv("HOOK_KEY")
	if len(hookKey) < 24 {
		return errors.New("HOOK_KEY must have 24 characters or more")
	}
	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}
	s := &server{hookKey: hookKey}
	mux := http.NewServeMux()
	mux.HandleFunc("/"+key+"/mcp", s.mcp)
	mux.HandleFunc("/"+key+"/questions", s.web)
	mux.HandleFunc("POST /hooks", s.hooks)
	fmt.Println("listening on", port)
	srv := &http.Server{Addr: ":" + port, Handler: mux, ReadHeaderTimeout: 10 * time.Second}
	return srv.ListenAndServe()
}

func main() {
	if err := run(); err != nil {
		log.Fatal(err)
	}
}
