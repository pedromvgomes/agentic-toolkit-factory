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
# source/app/shell Rust and, on Linux, the packages Tauri builds on. build-app and smoke-app run on an
# Apple silicon Mac only.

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
#   APP_INSPECTOR     1 builds the Mac app with the web inspector
PLAYWRIGHT_FLAGS ?=
APP_VERSION ?= 0.0.0-dev
APP_INSPECTOR ?=

.PHONY: help
help: ## List the targets
	@awk 'BEGIN { FS = ":.*## " } /^[a-z-]+:.*## / { printf "  %-24s %s\n", $$1, $$2 }' $(MAKEFILE_LIST)

# ---- aggregates ---------------------------------------------------------------------------------

.PHONY: install ci ci-build ci-test
install: install-brand install-app-ui install-rest-api install-session-tools ## Install every package's dependencies

ci: ci-build ci-test ## What a pull request is held to, but the browser suite, build-app and smoke-app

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

.PHONY: install-app-ui generate-app-ui-types build-app-ui-daemon dev-app-ui build-app-ui test-app-ui test-app-ui-browser

# The page's types of the REST API, from the contract's bundle. With --check it writes nothing and
# fails when the file differs.
define app_ui_types
cd source/app/ui
pnpm --filter app-ui-api-types exec openapi-typescript "$(CURDIR)/contracts/rest-api/openapi.bundle.json" \
  --output "$(CURDIR)/source/app/ui/src/api/contract.ts" $(1)
endef

install-app-ui:
	cd source/app/ui
	pnpm install --frozen-lockfile

# The mock daemon the page calls in a browser. Without cgo, so the binary built on CI's runner also
# runs in Playwright's image.
build-app-ui-daemon: export CGO_ENABLED := 0
build-app-ui-daemon: ## Build the mock daemon that runs beside the page
	cd source/app/daemon
	go build -o ../ui/.daemon/agtk-factory-app-daemon .

# The two programs end together: when either ends, or make is stopped, the trap ends the other.
dev-app-ui: build-app-ui-daemon ## Serve the Mac app's page on localhost, beside a mock daemon
	cd source/app/ui
	.daemon/agtk-factory-app-daemon serve --mock --allow-origin http://localhost:5173 &
	daemon=$$!
	node_modules/.bin/vite &
	page=$$!
	trap 'kill "$$daemon" "$$page" 2>/dev/null || true' EXIT
	# `wait -n` is not in the bash of macOS.
	while kill -0 "$$daemon" 2>/dev/null && kill -0 "$$page" 2>/dev/null; do sleep 1; done
	exit 1

generate-app-ui-types: ## Write the page's types of the REST API from the contract
	$(call app_ui_types)

build-app-ui: ## Type check and build source/app/ui
	$(call app_ui_types,--check)
	pnpm exec tsc --noEmit
	pnpm run build

test-app-ui: ## Test source/app/ui
	cd source/app/ui
	pnpm test

# On the browsers of this machine. CI starts the same suite inside Playwright's image, isolated.
test-app-ui-browser: build-app-ui-daemon ## Run the browser suite of source/app/ui (PLAYWRIGHT_FLAGS=)
	cd source/app/ui
	pnpm run test:browser $(PLAYWRIGHT_FLAGS)

# ---- source/app/shell ---------------------------------------------------------------------------

.PHONY: build-app-daemon-binary build-app-shell test-app-shell require-apple-silicon build-app smoke-app

APP_BUNDLE := source/app/shell/target/release/bundle/macos/Factory.app
APP_ARCHIVE := source/app/shell/target/factory-app_darwin_arm64.tar.gz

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

require-apple-silicon:
	if [ "$$(uname -s) $$(uname -m)" != "Darwin arm64" ]; then
	  echo "::error::the Mac app is built and tried on an Apple silicon Mac only, this is $$(uname -s) $$(uname -m)" >&2
	  exit 1
	fi

# require-apple-silicon comes first, so that nothing is built on another machine. GOARCH holds for the
# daemon too: a Go toolchain for Intel builds one for Intel under the Apple silicon name.
build-app: export GOARCH := arm64
build-app: require-apple-silicon build-app-daemon-binary build-app-ui ## Build Factory.app and its archive, on a Mac (APP_VERSION= APP_INSPECTOR=1)
	triple="$$(rustc --print host-tuple)"
	if [ "$$triple" != aarch64-apple-darwin ]; then
	  echo "::error::rustc builds for $$triple; the Mac app needs an aarch64-apple-darwin toolchain" >&2
	  exit 1
	fi
	features=()
	if [ "$(APP_INSPECTOR)" = 1 ]; then features=(--features inspector); fi
	cd source/app/shell
	# The bash of macOS calls an empty array unbound, hence the `+` expansion.
	../ui/node_modules/.bin/tauri build --config '{"version":"$(APP_VERSION)"}' \
	  $${features[@]+"$${features[@]}"} -- --locked
	cd "$(CURDIR)"
	codesign --verify --deep --strict "$(APP_BUNDLE)"
	# COPYFILE_DISABLE keeps the tar of macOS from adding a `._` file beside a file with attributes.
	COPYFILE_DISABLE=1 tar -czf "$(APP_ARCHIVE)" -C "$(dir $(APP_BUNDLE))" Factory.app

# The app runs with a home of its own, so it reads and writes no settings of the developer's, and an
# app of theirs that is open does not take its place.
smoke-app: require-apple-silicon ## Start the built Factory.app and check its daemon, on a Mac
	app="$(CURDIR)/$(APP_BUNDLE)/Contents/MacOS/factory-app"
	if [ ! -x "$$app" ]; then
	  echo "::error::there is no built app; run \`gmake build-app\` first" >&2
	  exit 1
	fi
	identifier="$$(node -p 'require("./source/app/shell/tauri.conf.json").identifier')"
	home="$$(mktemp -d)"
	app_pid=
	daemon_pid=
	find_daemon() { pgrep -P "$$app_pid" -f 'agtk-factory-app-daemon serve' || true; }
	daemon_runs() { [ -n "$$daemon_pid" ] && ps -p "$$daemon_pid" -o command= | grep -q agtk-factory-app-daemon; }
	# Ends only the app started here and its daemon.
	clean_up() {
	  status=$$?
	  if [ -n "$$app_pid" ]; then
	    daemon_pid="$${daemon_pid:-$$(find_daemon)}"
	    kill -KILL "$$app_pid" 2>/dev/null || true
	  fi
	  if daemon_runs; then kill -KILL "$$daemon_pid" 2>/dev/null || true; fi
	  if [ "$$status" != 0 ] && [ -s "$$home/app.log" ]; then
	    echo "what the app printed:" >&2
	    cat "$$home/app.log" >&2
	  fi
	  rm -rf "$$home"
	}
	trap clean_up EXIT
	fail() { echo "::error::$$1" >&2; exit 1; }

	config="$$home/Library/Application Support/$$identifier"
	mkdir -p "$$config"
	echo '{"mockData":true,"appearance":"system"}' >"$$config/settings.json"
	# The app's settings follow HOME; CFFIXED_USER_HOME is the home the libraries of macOS follow.
	HOME="$$home" CFFIXED_USER_HOME="$$home" "$$app" >"$$home/app.log" 2>&1 &
	app_pid=$$!

	port=
	deadline=$$((SECONDS + 60))
	while [ -z "$$port" ]; do
	  kill -0 "$$app_pid" 2>/dev/null || fail "the app ended before its daemon listened"
	  [ "$$SECONDS" -lt "$$deadline" ] || fail "the app's daemon did not listen within 60 seconds"
	  sleep 0.2
	  daemon_pid="$$(find_daemon)"
	  if [ -n "$$daemon_pid" ]; then
	    port="$$(lsof -nP -a -p "$$daemon_pid" -iTCP -sTCP:LISTEN -Fn | sed -n 's/^n127\.0\.0\.1://p' || true)"
	  fi
	done

	status="$$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "http://127.0.0.1:$$port/api/v1/version")"
	[ "$$status" = 401 ] || fail "without a credential the daemon answered $$status, not 401"

	kill -KILL "$$app_pid"
	wait "$$app_pid" 2>/dev/null || true
	app_pid=
	deadline=$$((SECONDS + 15))
	while daemon_runs; do
	  [ "$$SECONDS" -lt "$$deadline" ] || fail "the daemon still runs 15 seconds after the app was killed"
	  sleep 0.2
	done
	echo "the app started its daemon, which refused a caller with no credential and ended with the app"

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
