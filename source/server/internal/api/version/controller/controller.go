// Package controller serves the version of the running release.
package controller

import (
	"context"
	"net/http"
	"net/url"
	"slices"
	"strings"

	"go.vipengele.org/httpserver/openapi"
)

// Version is the release a program was built as.
type Version struct {
	Version string `json:"version"`
	Commit  string `json:"commit"`
}

// Controller serves getVersion.
type Controller struct {
	release Version
	etag    string
}

// New returns the controller of release.
func New(release Version) *Controller {
	// Escaping keeps quotes out of the tag and the separator unambiguous.
	etag := `"` + url.QueryEscape(release.Version) + ":" + url.QueryEscape(release.Commit) + `"`
	return &Controller{release: release, etag: etag}
}

// Operations implements openapi.Controller.
func (c *Controller) Operations() openapi.Operations {
	return openapi.Operations{openapi.GET("/api/v1/version", c.get)}
}

func (c *Controller) get(_ context.Context, req *openapi.Request[openapi.NoBody]) (*openapi.Response[any], error) {
	response := &openapi.Response[any]{Header: http.Header{"ETag": {c.etag}}}
	if ifNoneMatch, ok := req.Header["If-None-Match"].(string); ok && matches(ifNoneMatch, c.etag) {
		response.Status = http.StatusNotModified
		return response, nil
	}
	response.Body = c.release
	return response, nil
}

// matches reports whether If-None-Match, a list or "*", holds etag, compared weakly (RFC 9110, 13.1.2).
func matches(ifNoneMatch, etag string) bool {
	return strings.TrimSpace(ifNoneMatch) == "*" || slices.ContainsFunc(strings.Split(ifNoneMatch, ","), func(tag string) bool {
		return strings.TrimPrefix(strings.TrimSpace(tag), "W/") == etag
	})
}
