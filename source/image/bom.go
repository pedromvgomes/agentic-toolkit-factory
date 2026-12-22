package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"regexp"
	"slices"
	"strings"
)

// toolNames and apkNames are what the image is made of: the bill of materials
// pins exactly these.
var (
	toolNames = []string{"agtk", "claude-code", "codex", "codex-code-mode-host", "gh", "go", "golangci-lint", "gt", "lydite", "node"}
	apkNames  = []string{"bash", "ca-certificates-bundle", "gcc", "git", "glibc-dev", "libstdc++", "ripgrep"}
)

var (
	imagePattern   = regexp.MustCompile(`^[a-z0-9./_-]+$`)
	digestPattern  = regexp.MustCompile(`^sha256:[0-9a-f]{64}$`)
	sha256Pattern  = regexp.MustCompile(`^[0-9a-f]{64}$`)
	versionPattern = regexp.MustCompile(`^[0-9]+(\.[0-9]+)+$`)
	apkPattern     = regexp.MustCompile(`^[0-9][0-9a-z._]*-r[0-9]+$`)
	urlPattern     = regexp.MustCompile(`^https://[A-Za-z0-9./_{}-]+$`)
)

type bom struct {
	Base  image             `json:"base"`
	Shim  shim              `json:"shim"`
	Tools map[string]tool   `json:"tools"`
	APK   map[string]string `json:"apk"`
}

type image struct {
	Image  string `json:"image"`
	Digest string `json:"digest"`
}

type shim struct {
	Image   string `json:"image"`
	Version string `json:"version"`
	Digest  string `json:"digest"`
}

// tool is a downloaded artifact. URL holds {version} wherever the version goes,
// so moving a pin changes only Version and SHA256.
type tool struct {
	Version string `json:"version"`
	URL     string `json:"url"`
	SHA256  string `json:"sha256"`
}

func parseBOM(data []byte) (bom, error) {
	var b bom
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&b); err != nil {
		return bom{}, err
	}
	if _, err := dec.Token(); err != io.EOF {
		return bom{}, errors.New("data after the top-level object")
	}
	return b, b.validate()
}

func (b bom) validate() error {
	var errs []error
	check := func(entry, value string, pattern *regexp.Regexp) {
		if !pattern.MatchString(value) {
			errs = append(errs, fmt.Errorf("%s: missing or malformed: %q", entry, value))
		}
	}
	check("base.image", b.Base.Image, imagePattern)
	check("base.digest", b.Base.Digest, digestPattern)
	check("shim.image", b.Shim.Image, imagePattern)
	check("shim.version", b.Shim.Version, versionPattern)
	check("shim.digest", b.Shim.Digest, digestPattern)
	for _, name := range toolNames {
		t := b.Tools[name]
		check("tools."+name+".version", t.Version, versionPattern)
		check("tools."+name+".url", t.URL, urlPattern)
		check("tools."+name+".sha256", t.SHA256, sha256Pattern)
	}
	// Codex speaks to its code-mode host over a protocol private to one release.
	if host, codex := b.Tools["codex-code-mode-host"].Version, b.Tools["codex"].Version; host != codex {
		errs = append(errs, fmt.Errorf("tools.codex-code-mode-host.version: %q differs from tools.codex.version %q", host, codex))
	}
	for _, name := range apkNames {
		check("apk."+name, b.APK[name], apkPattern)
	}
	// An entry outside the lists reaches no build argument.
	for _, name := range slices.Sorted(maps.Keys(b.Tools)) {
		if !slices.Contains(toolNames, name) {
			errs = append(errs, fmt.Errorf("tools.%s: unknown tool", name))
		}
	}
	for _, name := range slices.Sorted(maps.Keys(b.APK)) {
		if !slices.Contains(apkNames, name) {
			errs = append(errs, fmt.Errorf("apk.%s: unknown package", name))
		}
	}
	return errors.Join(errs...)
}

// buildArgs returns the Docker build arguments as NAME=value, one per element.
func (b bom) buildArgs() []string {
	args := []string{
		"BASE_IMAGE=" + b.Base.Image + "@" + b.Base.Digest,
		"SHIM_IMAGE=" + b.Shim.Image + ":" + b.Shim.Version + "@" + b.Shim.Digest,
	}
	for _, name := range toolNames {
		t := b.Tools[name]
		prefix := strings.ToUpper(strings.ReplaceAll(name, "-", "_"))
		args = append(args,
			prefix+"_VERSION="+t.Version,
			prefix+"_URL="+strings.ReplaceAll(t.URL, "{version}", t.Version),
			prefix+"_SHA256="+t.SHA256,
		)
	}
	pkgs := make([]string, len(apkNames))
	for i, name := range apkNames {
		pkgs[i] = name + "=" + b.APK[name]
	}
	return append(args, "APK_PACKAGES="+strings.Join(pkgs, " "))
}
