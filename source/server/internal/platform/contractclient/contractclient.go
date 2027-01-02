// Package contractclient sends the requests of the clients of the services' internal contracts. Those
// take bodies as JSON and refuse with problem details.
package contractclient

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"

	"go.vipengele.org/httpserver"
)

// Code is a refusal's code. errors.Is matches it against the error of a request refused with it.
type Code string

func (c Code) Error() string { return string(c) }

// Refusal is an answer other than the one a request succeeds with. Code, Detail and Errors are empty
// when the answer holds no problem details.
type Refusal struct {
	Status int                     `json:"-"`
	Code   Code                    `json:"code"`
	Detail string                  `json:"detail"`
	Errors []httpserver.FieldError `json:"errors"`
}

func (r *Refusal) Error() string {
	return fmt.Sprintf("refused with %d %s: %s", r.Status, r.Code, r.Detail)
}

// Is reports whether target is the code of the refusal.
func (r *Refusal) Is(target error) bool {
	code, ok := target.(Code)
	return ok && code == r.Code
}

// Client sends requests to one service.
type Client struct {
	base string
	http *http.Client
}

// New returns the client of the service at base, such as "http://sessions:8080", which sends through
// client.
func New(base string, client *http.Client) Client {
	return Client{base: strings.TrimSuffix(base, "/"), http: client}
}

// Do sends method to target, which is a path and its query, with in as the JSON body unless it is nil.
// An answer of the status want is decoded into out unless that is nil, and any other is a *Refusal.
func (c Client) Do(ctx context.Context, method, target string, in any, want int, out any) error {
	var body io.Reader
	if in != nil {
		data, err := json.Marshal(in)
		if err != nil {
			return err
		}
		body = bytes.NewReader(data)
	}
	request, err := http.NewRequestWithContext(ctx, method, c.base+target, body)
	if err != nil {
		return err
	}
	if in != nil {
		request.Header.Set("Content-Type", "application/json")
	}
	response, err := c.http.Do(request)
	if err != nil {
		return err
	}
	defer func() { _ = response.Body.Close() }() // what was read of it is decoded by then
	if response.StatusCode != want {
		refusal := &Refusal{}
		if json.NewDecoder(response.Body).Decode(refusal) != nil {
			refusal = &Refusal{} // the status alone tells of an answer that is not problem details
		}
		refusal.Status = response.StatusCode
		return fmt.Errorf("%s %s: %w", method, target, refusal)
	}
	if out == nil {
		return nil
	}
	if err := json.NewDecoder(response.Body).Decode(out); err != nil {
		return fmt.Errorf("%s %s: read the answer: %w", method, target, err)
	}
	return nil
}
