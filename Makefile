# Every operation on this repository: install, build, test, check. It is the one place a command is
# spelled, so a developer and CI run the same thing. The CI stages install the toolchains and call a
# target; they do not repeat a command, but for the browser suite of source/app/ui, which ci-test.yml
# starts inside Playwright's image.
#
#   gmake help                 list the targets
#   gmake install              install the packages' dependencies
#   gmake ci                   what a pull request is held to: ci-build, then ci-test
#   gmake build-app-ui         one check of one project
#
# Make does not track files, so every target is phony and the tools' own caches decide what is redone.
#
# GNU make 4.3 or newer: on macOS, `brew install make` provides `gmake`. The tools are Go,
# golangci-lint, Node.js, npm and pnpm, at the versions ci-build.yml and ci-test.yml set up, and for
# source/app/shell Rust and, on Linux, the packages Tauri builds on.

MIN_MAKE := 4.3
ifneq ($(MIN_MAKE),$(firstword $(sort $(MIN_MAKE) $(MAKE_VERSION))))
$(error GNU make $(MIN_MAKE) or newer is required, this is $(MAKE_VERSION); on macOS, `brew install make` and run `gmake`)
endif

# A recipe is one bash script that stops at its first failing command and at a failing stage of a
# pipe, so a recipe reads as the script it is.
SHELL := bash
.SHELLFLAGS := -euo pipefail -c
.ONESHELL:
.DEFAULT_GOAL := help

# Inputs a caller sets on the command line or in the environment.
#   PLAYWRIGHT_FLAGS  extra flags for the browser suite, e.g. --project=chromium
#   APP_VERSION       the version of the Mac app and its daemon
PLAYWRIGHT_FLAGS ?=
APP_VERSION ?= 0.0.0-dev

.PHONY: help
help: ## List the targets
	@awk 'BEGIN { FS = ":.*## " } /^[a-z-]+:.*## / { printf "  %-24s %s\n", $$1, $$2 }' $(MAKEFILE_LIST)

# ---- aggregates ---------------------------------------------------------------------------------

.PHONY: install ci ci-build ci-test
install: install-brand install-app-ui install-rest-api install-session-tools ## Install every package's dependencies

ci: ci-build ci-test ## Everything a pull request is held to, but the browser suite

ci-build: build-factory build-app-daemon build-brand build-app-ui build-app-shell ## The build stage of CI

ci-test: test-factory test-app-daemon test-brand test-app-ui test-app-shell test-rest-api test-session-tools ## The test stage of CI

# ---- Go modules ---------------------------------------------------------------------------------

.PHONY: build-factory build-app-daemon test-factory test-app-daemon

# `go mod tidy -diff` fails on a go.mod or go.sum that is not tidy, and writes neither.
define go_build
cd $(1)
go mod tidy -diff
unformatted="$$(gofmt -l .)"
if [ -n "$$unformatted" ]; then
  echo "::error::gofmt would change these files:"
  echo "$$unformatted"
  exit 1
fi
golangci-lint run
go vet ./...
go build ./...
endef

define go_test
cd $(1)
go test -race -shuffle=on ./...
endef

build-factory: ## Check and build source/factory
	$(call go_build,source/factory)

build-app-daemon: ## Check and build source/app/daemon
	$(call go_build,source/app/daemon)

test-factory: ## Test source/factory
	$(call go_test,source/factory)

test-app-daemon: ## Test source/app/daemon
	$(call go_test,source/app/daemon)

# ---- source/brand -------------------------------------------------------------------------------

.PHONY: install-brand build-brand test-brand render-brand

install-brand:
	cd source/brand
	npm ci

# `--no-install`: without it, npx downloads the registry's package named `tsc` when the
# dependencies are not installed.
build-brand: ## Type check source/brand
	cd source/brand
	npx --no-install tsc --noEmit

test-brand: ## Test source/brand
	cd source/brand
	npm test

render-brand: ## Draw the PNGs named in source/brand/renders.json
	cd source/brand
	npm run render

# ---- source/app/ui ------------------------------------------------------------------------------

.PHONY: install-app-ui dev-app-ui build-app-ui test-app-ui test-app-ui-browser

install-app-ui:
	cd source/app/ui
	pnpm install --frozen-lockfile

dev-app-ui: ## Serve the Mac app's page on localhost
	cd source/app/ui
	pnpm run dev

build-app-ui: ## Type check and build source/app/ui
	cd source/app/ui
	pnpm exec tsc --noEmit
	pnpm run build

test-app-ui: ## Test source/app/ui
	cd source/app/ui
	pnpm test

# On the browsers of this machine. CI starts the same suite inside Playwright's image, isolated.
test-app-ui-browser: ## Run the browser suite of source/app/ui (PLAYWRIGHT_FLAGS=)
	cd source/app/ui
	pnpm run test:browser $(PLAYWRIGHT_FLAGS)

# ---- source/app/shell ---------------------------------------------------------------------------

.PHONY: build-app-daemon-binary build-app-shell test-app-shell

# The shell compiles only with the daemon's binary and the page's dist/ in place. Tauri finds the
# binary by the target triple in its name.
build-app-daemon-binary: export CGO_ENABLED := 0
build-app-daemon-binary: ## Build the daemon that goes into the Mac app (APP_VERSION=)
	triple="$$(rustc --print host-tuple)"
	cd source/app/daemon
	go build -trimpath \
	  -ldflags "-s -w -X go.vipengele.org/cli/core/buildinfo.version=$(APP_VERSION)" \
	  -o "../shell/binaries/agtk-factory-app-daemon-$$triple" .

build-app-shell: build-app-daemon-binary build-app-ui ## Check and build source/app/shell
	cd source/app/shell
	cargo fmt --check
	cargo clippy --locked --all-targets -- -D warnings
	cargo build --locked

test-app-shell: build-app-daemon-binary build-app-ui ## Test source/app/shell
	cd source/app/shell
	cargo test --locked

# ---- contracts ----------------------------------------------------------------------------------

.PHONY: install-rest-api test-rest-api install-session-tools test-session-tools

install-rest-api:
	cd contracts/rest-api
	npm ci

# `npm test` writes the bundle. `git diff` ignores an untracked file, so a bundle missing from the
# index is refused first. The Go commands name `.` or its files alone: node_modules lies beside the
# code.
test-rest-api: export REDOCLY_TELEMETRY := off
test-rest-api: export REDOCLY_SUPPRESS_UPDATE_NOTICE := true
test-rest-api: ## Check the REST API contract and its Go package
	cd contracts/rest-api
	npm test
	git ls-files --error-unmatch openapi.bundle.json
	git diff --exit-code -- openapi.bundle.json
	go mod tidy -diff
	unformatted="$$(gofmt -l *.go)"
	if [ -n "$$unformatted" ]; then
	  echo "::error::gofmt would change these files:"
	  echo "$$unformatted"
	  exit 1
	fi
	golangci-lint run .
	go vet .
	go test -race -shuffle=on .

install-session-tools:
	cd contracts/session-tools
	npm ci

test-session-tools: ## Check the session tools' schemas
	cd contracts/session-tools
	npm test
