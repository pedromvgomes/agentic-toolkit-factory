package main

import (
	"bytes"
	"encoding/json"
	"strings"
	"testing"
)

func TestBuildArgsFromTheBillOfMaterials(t *testing.T) {
	var out bytes.Buffer
	if err := run([]string{"buildargs"}, bomJSON, &out); err != nil {
		t.Fatal(err)
	}
	b, err := parseBOM(bomJSON)
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]string{}
	for line := range strings.Lines(out.String()) {
		name, value, _ := strings.Cut(strings.TrimSuffix(line, "\n"), "=")
		got[name] = value
	}
	// Two images, three arguments per tool and the package list.
	if want := 2 + 3*len(toolNames) + 1; len(got) != want {
		t.Errorf("got %d arguments, want %d", len(got), want)
	}
	lint := b.Tools["golangci-lint"]
	for name, want := range map[string]string{
		"BASE_IMAGE":           b.Base.Image + "@" + b.Base.Digest,
		"SHIM_IMAGE":           b.Shim.Image + ":" + b.Shim.Version + "@" + b.Shim.Digest,
		"GOLANGCI_LINT_SHA256": lint.SHA256,
		"GOLANGCI_LINT_URL": "https://github.com/golangci/golangci-lint/releases/download/v" + lint.Version +
			"/golangci-lint-" + lint.Version + "-linux-amd64.tar.gz",
	} {
		if got[name] != want {
			t.Errorf("%s = %q, want %q", name, got[name], want)
		}
	}
	if want := "libstdc++=" + b.APK["libstdc++"]; !strings.Contains(got["APK_PACKAGES"], want) {
		t.Errorf("APK_PACKAGES = %q, want it to hold %q", got["APK_PACKAGES"], want)
	}
}

func TestBuildArgsRefusesAMissingOrMalformedEntry(t *testing.T) {
	cases := map[string]struct {
		edit func(*bom)
		want string
	}{
		"no base image":      {func(b *bom) { b.Base.Image = "" }, "base.image"},
		"no base digest":     {func(b *bom) { b.Base.Digest = "" }, "base.digest"},
		"tag as base digest": {func(b *bom) { b.Base.Digest = "latest" }, "base.digest"},
		"no shim image":      {func(b *bom) { b.Shim.Image = "" }, "shim.image"},
		"no shim digest":     {func(b *bom) { b.Shim.Digest = "" }, "shim.digest"},
		"no shim version":    {func(b *bom) { b.Shim.Version = "" }, "shim.version"},
		"no tool":            {func(b *bom) { delete(b.Tools, "gt") }, "tools.gt.version"},
		"short checksum":     {func(b *bom) { b.Tools["go"] = tool{"1.0.0", "https://go.dev/x", "abc"} }, "tools.go.sha256"},
		"plain http":         {func(b *bom) { b.Tools["go"] = tool{"1.0.0", "http://go.dev/x", ""} }, "tools.go.url"},
		"code-mode host apart from codex": {
			func(b *bom) { b.Tools["codex"] = tool{"0.0.1", b.Tools["codex"].URL, b.Tools["codex"].SHA256} },
			"differs from tools.codex.version",
		},
		"unknown tool":     {func(b *bom) { b.Tools["jq"] = tool{} }, "tools.jq"},
		"no package":       {func(b *bom) { delete(b.APK, "git") }, "apk.git"},
		"unpinned package": {func(b *bom) { b.APK["git"] = "2.0.0" }, "apk.git"},
		"unknown package":  {func(b *bom) { b.APK["jq"] = "1.0-r0" }, "apk.jq"},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			b, err := parseBOM(bomJSON)
			if err != nil {
				t.Fatal(err)
			}
			c.edit(&b)
			data, err := json.Marshal(b)
			if err != nil {
				t.Fatal(err)
			}
			var out bytes.Buffer
			err = run([]string{"buildargs"}, data, &out)
			if err == nil || !strings.Contains(err.Error(), c.want) {
				t.Errorf("error = %v, want one naming %s", err, c.want)
			}
			if out.Len() != 0 {
				t.Errorf("printed %q", out.String())
			}
		})
	}
}

func TestRunRefusesUnreadableInput(t *testing.T) {
	for name, c := range map[string]struct {
		args []string
		data string
	}{
		"no command":      {nil, string(bomJSON)},
		"unknown command": {[]string{"build"}, string(bomJSON)},
		"not JSON":        {[]string{"buildargs"}, "{"},
		"unknown field":   {[]string{"buildargs"}, strings.Replace(string(bomJSON), "{", `{"extra": 1,`, 1)},
		"trailing data":   {[]string{"buildargs"}, string(bomJSON) + "{}"},
	} {
		t.Run(name, func(t *testing.T) {
			if err := run(c.args, []byte(c.data), &bytes.Buffer{}); err == nil {
				t.Error("no error")
			}
		})
	}
}
