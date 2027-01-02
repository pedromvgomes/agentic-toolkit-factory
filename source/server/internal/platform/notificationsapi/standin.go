package notificationsapi

import (
	"context"
	"maps"
	"net/http"
	"slices"
	"sync"

	contract "github.com/pedromvgomes/agentic-toolkit-factory/contracts/notifications-api"
	"go.vipengele.org/commons/logging"
	"go.vipengele.org/httpserver"
	"go.vipengele.org/httpserver/openapi"
)

// StandIn serves the contract from memory. It delivers to no app, and records what it would deliver.
type StandIn struct {
	http.Handler

	mu      sync.Mutex
	kept    map[string]Notification
	settled map[string]bool
	sent    []string
	signals int
}

// NewStandIn returns a stand-in that holds nothing.
func NewStandIn(ctx context.Context) (*StandIn, error) {
	s := &StandIn{kept: map[string]Notification{}, settled: map[string]bool{}}
	api := openapi.New(contract.Document).Handle(
		openapi.PUT(notificationsPath+"/{id}", s.send),
		openapi.DELETE(notificationsPath+"/{id}", s.settle),
		openapi.POST(notificationsPath, s.signal),
	)
	server, err := httpserver.New(api).Logger(logging.Discard()).Build(ctx)
	if err != nil {
		return nil, err
	}
	s.Handler = server.Handler
	return s, nil
}

// Sent returns the id of each notification delivered, in the order of delivery.
func (s *StandIn) Sent() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return slices.Clone(s.sent)
}

// Unsettled returns the notifications that are not settled, by id.
func (s *StandIn) Unsettled() map[string]Notification {
	s.mu.Lock()
	defer s.mu.Unlock()
	unsettled := maps.Clone(s.kept)
	maps.DeleteFunc(unsettled, func(id string, _ Notification) bool { return s.settled[id] })
	return unsettled
}

// Signals returns how often the apps were told to read again.
func (s *StandIn) Signals() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.signals
}

var noContent = &openapi.Response[openapi.NoBody]{Status: http.StatusNoContent}

func (s *StandIn) send(_ context.Context, req *openapi.Request[Notification]) (*openapi.Response[openapi.NoBody], error) {
	id, _ := req.Path["id"].(string)
	s.mu.Lock()
	defer s.mu.Unlock()
	kept, known := s.kept[id]
	switch {
	case !known:
		s.kept[id] = req.Body
		s.sent = append(s.sent, id)
	case kept != req.Body:
		return nil, &httpserver.Rejection{
			Status: http.StatusConflict, Code: httpserver.Code(ErrIDConflict),
			Message: "The id holds a notification with other content",
		}
	}
	return noContent, nil
}

func (s *StandIn) settle(_ context.Context, req *openapi.Request[openapi.NoBody]) (*openapi.Response[openapi.NoBody], error) {
	id, _ := req.Path["id"].(string)
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, known := s.kept[id]; known {
		s.settled[id] = true
	}
	return noContent, nil
}

func (s *StandIn) signal(context.Context, *openapi.Request[openapi.NoBody]) (*openapi.Response[openapi.NoBody], error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.signals++
	return noContent, nil
}
