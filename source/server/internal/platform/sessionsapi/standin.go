package sessionsapi

import (
	"cmp"
	"context"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"reflect"
	"slices"
	"sync"
	"time"

	contract "github.com/pedromvgomes/agentic-toolkit-factory/contracts/sessions-api"
	"go.vipengele.org/commons/logging"
	"go.vipengele.org/httpserver"
	"go.vipengele.org/httpserver/openapi"
)

// defaultPageSize is how many sessions a page of the stand-in holds unless PageSize says otherwise.
const defaultPageSize = 50

// StandIn serves the contract from memory. It starts no session by itself: every added one stays
// queued until Change moves it.
type StandIn struct {
	http.Handler
	// PageSize is how many sessions a page holds. It is set before the first request.
	PageSize int

	mu   sync.Mutex
	held map[string]*heldSession
}

type heldSession struct {
	added   NewSession
	session SessionDetail
}

// NewStandIn returns a stand-in that holds no session.
func NewStandIn(ctx context.Context) (*StandIn, error) {
	s := &StandIn{PageSize: defaultPageSize, held: map[string]*heldSession{}}
	api := openapi.New(contract.Document).Handle(
		openapi.GET(sessionsPath, s.list),
		openapi.GET(sessionsPath+"/{id}", s.get),
		openapi.PUT(sessionsPath+"/{id}", s.add),
		openapi.DELETE(sessionsPath+"/{id}", s.remove),
	)
	server, err := httpserver.New(api).Logger(logging.Discard()).Build(ctx)
	if err != nil {
		return nil, err
	}
	s.Handler = server.Handler
	return s, nil
}

// Change has change alter the session of id, as the sessions service does while it runs one, and
// reports whether there is such a session. The place in the queue is worked out at each read, so of
// Queue only HeldBy counts. A change the contract cannot express makes the reads of the session a 500.
func (s *StandIn) Change(id string, change func(*SessionDetail)) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	held, known := s.held[id]
	if known {
		change(&held.session)
		held.session.ID = id
	}
	return known
}

// newestFirst orders sessions as a list shows them. The id settles a tie, so that a cursor names one place.
func newestFirst(a, b Session) int {
	return cmp.Or(b.QueuedAt.Compare(a.QueuedAt), cmp.Compare(b.ID, a.ID))
}

// answer returns a copy of held with its place in the queue. The caller holds the lock.
func (s *StandIn) answer(held *heldSession) (SessionDetail, error) {
	var answer SessionDetail
	data, err := json.Marshal(held.session)
	if err != nil {
		return answer, err
	}
	if err := json.Unmarshal(data, &answer); err != nil {
		return answer, err
	}
	if answer.Status != Queued {
		answer.Queue = nil
		return answer, nil
	}
	if answer.Queue == nil {
		answer.Queue = &Queue{}
	}
	answer.Queue.Position = 1
	for _, other := range s.held {
		if other.session.Status == Queued && newestFirst(other.session.Session, held.session.Session) > 0 {
			answer.Queue.Position++
		}
	}
	return answer, nil
}

func (s *StandIn) ok(held *heldSession) (*openapi.Response[SessionDetail], error) {
	answer, err := s.answer(held)
	if err != nil {
		return nil, err
	}
	return &openapi.Response[SessionDetail]{Body: answer}, nil
}

func (s *StandIn) add(_ context.Context, req *openapi.Request[NewSession]) (*openapi.Response[SessionDetail], error) {
	id, _ := req.Path["id"].(string)
	added := req.Body
	s.mu.Lock()
	defer s.mu.Unlock()
	held, known := s.held[id]
	if !known {
		held = &heldSession{added: added, session: SessionDetail{
			Session: Session{
				ID: id, Type: added.Type, Name: added.Name, References: added.References,
				Item: added.Item, Feature: added.Feature, Status: Queued, QueuedAt: time.Now().UTC(),
				Queue: &Queue{HeldBy: &HeldBy{Kind: "no_slot"}},
			},
			Questions: []Question{},
		}}
		s.held[id] = held
	} else if !reflect.DeepEqual(held.added, added) {
		return nil, &httpserver.Rejection{
			Status: http.StatusConflict, Code: httpserver.Code(ErrIDConflict),
			Message: "The id holds a session with other content",
		}
	}
	return s.ok(held)
}

func (s *StandIn) remove(_ context.Context, req *openapi.Request[openapi.NoBody]) (*openapi.Response[openapi.NoBody], error) {
	id, _ := req.Path["id"].(string)
	s.mu.Lock()
	defer s.mu.Unlock()
	if held, known := s.held[id]; known {
		// A session cancelled while queued has not started.
		status := held.session.Status
		if held.session.StartedAt != nil || status != Queued && status != Cancelled {
			return nil, &httpserver.Rejection{
				Status: http.StatusConflict, Code: httpserver.Code(ErrStarted), Message: "The session has started",
			}
		}
		delete(s.held, id)
	}
	return &openapi.Response[openapi.NoBody]{Status: http.StatusNoContent}, nil
}

func (s *StandIn) get(_ context.Context, req *openapi.Request[openapi.NoBody]) (*openapi.Response[SessionDetail], error) {
	id, _ := req.Path["id"].(string)
	s.mu.Lock()
	defer s.mu.Unlock()
	held, known := s.held[id]
	if !known {
		return nil, &httpserver.Rejection{
			Status: http.StatusNotFound, Code: httpserver.Code(ErrNotFound), Message: "No such session",
		}
	}
	return s.ok(held)
}

// position is what a cursor holds: the last session of its page.
type position struct {
	QueuedAt time.Time `json:"q"`
	ID       string    `json:"i"`
}

func readCursor(cursor string) (after position, err error) {
	data, err := base64.RawURLEncoding.DecodeString(cursor)
	if err == nil {
		err = json.Unmarshal(data, &after)
	}
	if err != nil {
		return after, &httpserver.Rejection{
			Status: http.StatusBadRequest, Code: httpserver.CodeBadRequest, Message: "request is invalid",
			Errors: []httpserver.FieldError{{In: "query", Path: "cursor", Message: "is not a cursor of a page"}},
		}
	}
	return after, nil
}

func (s *StandIn) list(_ context.Context, req *openapi.Request[openapi.NoBody]) (*openapi.Response[Page], error) {
	var after *Session
	if cursor, present := req.Query["cursor"].(string); present {
		last, err := readCursor(cursor)
		if err != nil {
			return nil, err
		}
		after = &Session{ID: last.ID, QueuedAt: last.QueuedAt}
	}
	statuses, _ := req.Query["status"].([]any)

	s.mu.Lock()
	defer s.mu.Unlock()
	page := Page{Sessions: []Session{}}
	for _, held := range s.held {
		listed := len(statuses) == 0 || slices.Contains(statuses, any(string(held.session.Status)))
		if !listed || after != nil && newestFirst(held.session.Session, *after) <= 0 {
			continue
		}
		answer, err := s.answer(held)
		if err != nil {
			return nil, err
		}
		page.Sessions = append(page.Sessions, answer.Session)
	}
	slices.SortFunc(page.Sessions, newestFirst)
	if len(page.Sessions) > s.PageSize {
		page.Sessions = page.Sessions[:s.PageSize]
		last := page.Sessions[s.PageSize-1]
		data, err := json.Marshal(position{last.QueuedAt, last.ID})
		if err != nil {
			return nil, err
		}
		page.NextCursor = base64.RawURLEncoding.EncodeToString(data)
	}
	return &openapi.Response[Page]{Body: page}, nil
}
