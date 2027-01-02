package mock

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"time"

	"go.vipengele.org/httpserver/openapi"
)

// executionRow is what an action needs of an Execution in the list.
type executionRow struct {
	ID        string   `json:"id"`
	Status    string   `json:"status"`
	Harnesses []string `json:"harnesses"`
}

// harnessRow is a harness of the contract's Dispatch.
type harnessRow struct {
	Harness string `json:"harness"`
	Label   string `json:"label"`
	Leases  struct {
		Held  int `json:"held"`
		Total int `json:"total"`
	} `json:"leases"`
	Pause json.RawMessage `json:"pause,omitempty"`
}

// remembered answers a request from its case, as written, and then has remember keep its effect. A
// request that no case fits has none.
func remembered(
	written *openapi.Cases, remember func(ctx context.Context, req *openapi.Request[any]) error,
) openapi.Handler[any, any] {
	return func(ctx context.Context, req *openapi.Request[any]) (*openapi.Response[any], error) {
		response, err := written.Answer(ctx, req)
		if err != nil {
			return nil, err
		}
		if err := remember(ctx, req); err != nil {
			return nil, err
		}
		return response, nil
	}
}

// rememberAnswer removes the item of the Execution whose question is answered. An answer to another
// question than the one the Execution is read with removes nothing, since that one still waits.
func (m *Mock) rememberAnswer(written *openapi.Cases) func(context.Context, *openapi.Request[any]) error {
	return func(ctx context.Context, req *openapi.Request[any]) error {
		response, err := written.Answer(ctx, &openapi.Request[any]{
			Operation: &openapi.Declaration{Method: http.MethodGet, Path: "/api/v1/executions/{id}"},
			Path:      map[string]any{"id": req.Path["id"]},
		})
		if err != nil {
			return err
		}
		var execution struct {
			Question struct {
				ID string `json:"id"`
			} `json:"question"`
		}
		data, _ := response.Body.([]byte)
		if err := json.Unmarshal(data, &execution); err != nil {
			return err
		}
		if req.Path["questionId"] == execution.Question.ID {
			m.act(func(item Item) bool { return item.ExecutionID != "" && item.ExecutionID == req.Path["id"] })
		}
		return nil
	}
}

// rememberPullRequest removes the item of the pull request in the path.
func (m *Mock) rememberPullRequest(_ context.Context, req *openapi.Request[any]) error {
	pullRequest := refIn(req)
	m.act(func(item Item) bool { return item.PullRequest != nil && item.PullRequest.names(pullRequest) })
	return nil
}

// rememberQueue removes the items of the issue in the path and, for a Feature, of each Backlog item the
// body names. An item with an Execution asks a question that queuing its issue does not answer.
func (m *Mock) rememberQueue(_ context.Context, req *openapi.Request[any]) error {
	data, err := json.Marshal(req.Body)
	if err != nil {
		return err
	}
	var body struct {
		Items []Ref `json:"items"`
	}
	if err := json.Unmarshal(data, &body); err != nil {
		return err
	}
	queued := append(body.Items, refIn(req))
	m.act(func(item Item) bool {
		return item.Issue != nil && item.ExecutionID == "" && slices.ContainsFunc(queued, item.Issue.names)
	})
	return nil
}

// rememberCancellation cancels the Execution in the path, unless it has ended or is not listed.
func (m *Mock) rememberCancellation(_ context.Context, req *openapi.Request[any]) error {
	id, _ := req.Path["id"].(string)
	live := []string{"queued", "running", "waiting", "paused"}
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.cancelled[id] || !slices.ContainsFunc(m.seeded.executions, func(execution executionRow) bool {
		return execution.ID == id && slices.Contains(live, execution.Status)
	}) {
		return nil
	}
	m.cancelled[id] = true
	m.signal()
	return nil
}

// pauseDispatch keeps the pause of body, and brings the rest of body up to date.
func (m *Mock) pauseDispatch(req *openapi.Request[any], body map[string]json.RawMessage) error {
	m.setPause(body["pause"])
	return m.updateDispatch(req, body)
}

// resumeDispatch lifts the pause, and brings body up to date.
func (m *Mock) resumeDispatch(req *openapi.Request[any], body map[string]json.RawMessage) error {
	m.setPause(nil)
	return m.updateDispatch(req, body)
}

func (m *Mock) setPause(pause json.RawMessage) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.pause = pause
	m.signal()
}

// updateDispatch puts the global pause in body, and frees the slot and the leases of each Execution that
// was running and is cancelled.
func (m *Mock) updateDispatch(_ *openapi.Request[any], body map[string]json.RawMessage) error {
	var slots struct {
		Total int `json:"total"`
		Free  int `json:"free"`
	}
	if err := json.Unmarshal(body["slots"], &slots); err != nil {
		return err
	}
	var harnesses []harnessRow
	if err := json.Unmarshal(body["harnesses"], &harnesses); err != nil {
		return err
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, execution := range m.seeded.executions {
		if execution.Status != "running" || !m.cancelled[execution.ID] {
			continue
		}
		slots.Free++
		for i := range harnesses {
			if slices.Contains(execution.Harnesses, harnesses[i].Harness) {
				harnesses[i].Leases.Held--
			}
		}
	}
	delete(body, "pause")
	if m.pause != nil {
		body["pause"] = m.pause
	}
	var err error
	if body["slots"], err = json.Marshal(slots); err != nil {
		return err
	}
	body["harnesses"], err = json.Marshal(harnesses)
	return err
}

// updateExecutions ends the executions that were cancelled and, during the global pause, has it hold
// those that are queued: it comes before every other thing that can hold one.
func (m *Mock) updateExecutions(executions []map[string]any) {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, execution := range executions {
		if id, _ := execution["id"].(string); m.cancelled[id] {
			execution["status"], execution["endedAt"] = "cancelled", arrivedAt.Format(time.RFC3339)
			for _, member := range []string{"queue", "waitingFor", "pause", "progress"} {
				delete(execution, member)
			}
		}
		if queue, queued := execution["queue"].(map[string]any); queued && m.pause != nil {
			queue["heldBy"] = map[string]any{"kind": "dispatch_paused"}
		}
	}
}

// refIn returns the issue or the pull request the path of req names, without its URL.
func refIn(req *openapi.Request[any]) Ref {
	number, _ := req.Path["number"].(int64)
	return Ref{Repository: fmt.Sprintf("%v/%v", req.Path["owner"], req.Path["name"]), Number: int(number)}
}
