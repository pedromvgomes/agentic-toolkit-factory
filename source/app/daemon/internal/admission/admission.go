// Package admission provides the checks a request to the daemon passes in every mode.
package admission

import (
	"encoding/json"
	"fmt"
	"maps"
	"net/http"
	"slices"
	"strings"

	restapi "github.com/pedromvgomes/agentic-toolkit-factory/contracts/rest-api"
	"go.vipengele.org/commons/logging"
	"go.vipengele.org/httpserver"
)

// New returns the builder of a server of handler on addr, a loopback address. The server refuses a
// foreign Host, and serves a request that carries an Origin header only when origins lists it. The
// caller sets the authenticator: without one, any program on the machine is admitted.
func New(handler http.Handler, addr string, origins []string, logger *logging.Logger) (*httpserver.Builder, error) {
	builder := httpserver.New(handler).Addr(addr).Logger(logger).AllowedOrigins(origins...)
	// Without CORS the server still refuses every Origin, and Build refuses CORS with no origin.
	if len(origins) > 0 {
		methods, err := contractMethods()
		if err != nil {
			return nil, err
		}
		builder.CORS(httpserver.CORSOptions{
			Methods:       methods,
			Headers:       []string{"Authorization", "Content-Type", "If-None-Match"},
			ExposeHeaders: []string{"ETag"},
		})
	}
	return builder, nil
}

// contractMethods returns every HTTP method an operation of the contract has.
func contractMethods() ([]string, error) {
	var document struct {
		Paths map[string]map[string]json.RawMessage `json:"paths"`
	}
	if err := json.Unmarshal(restapi.Document, &document); err != nil {
		return nil, fmt.Errorf("contract: %w", err)
	}
	methods := map[string]bool{}
	for _, item := range document.Paths {
		for key := range item {
			// The other keys of a path item, such as "parameters", are not methods.
			switch method := strings.ToUpper(key); method {
			case http.MethodGet, http.MethodHead, http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete:
				methods[method] = true
			}
		}
	}
	return slices.Sorted(maps.Keys(methods)), nil
}
