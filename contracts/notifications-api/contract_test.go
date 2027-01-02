package notificationsapi

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestDocumentIsAnOpenAPI31DocumentWithPaths(t *testing.T) {
	var document struct {
		OpenAPI string                     `json:"openapi"`
		Paths   map[string]json.RawMessage `json:"paths"`
	}
	if err := json.Unmarshal(Document, &document); err != nil {
		t.Fatalf("Document is not JSON: %v", err)
	}
	if !strings.HasPrefix(document.OpenAPI, "3.1.") {
		t.Errorf("openapi = %q, want 3.1.x", document.OpenAPI)
	}
	if len(document.Paths) == 0 {
		t.Error("Document lists no paths")
	}
}
