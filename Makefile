# Every operation on this repository: install, build, test, check. It is the one place a command is
# spelled, so a developer and CI run the same thing. The CI stages install the toolchains and call a
# target; they do not repeat a command, but for the browser suite of source/app/ui, which ci-test.yml
# starts inside Playwright's image. `toleo check` has no target.
#
#   gmake help                 list the targets
#   gmake install              install the packages' dependencies
#   gmake ci                   what a pull request is held to: ci-build, then ci-test
#   gmake build-app-ui         one check of one project
#
# Make does not track files, so every target is phony and the tools' own caches decide what is redone.
#
# GNU make 4.3 or newer: on macOS, `brew install make` provides `gmake`. The tools are Go,
# golangci-lint, Node.js, npm, pnpm and minisign, at the versions ci-build.yml and ci-test.yml set up,
# jq, and for source/app/shell Rust and, on Linux, the packages Tauri builds on. build-app,
# build-app-update-try-out, smoke-app and smoke-app-install run on an Apple silicon Mac only.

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
install: install-brand install-app-ui install-server install-rest-api install-session-tools ## Install every package's dependencies

ci: ci-build ci-test ## What a pull request is held to, but the browser suite and what needs a Mac

ci-build: build-app-daemon build-brand build-app-ui build-app-shell build-contracts build-store build-github build-api build-github-sync build-sessions build-server build-server-go ## The build stage of CI

ci-test: test-app-daemon test-brand test-app-ui test-app-shell test-app-install test-app-sign-release test-rest-api test-session-tools test-contracts test-store test-github test-api test-github-sync test-sessions test-server-go ## The test stage of CI

# ---- Go modules ---------------------------------------------------------------------------------

.PHONY: build-app-daemon test-app-daemon build-server-go test-server-go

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

build-app-daemon: ## Check and build source/app/daemon
	$(call go_build,source/app/daemon)

test-app-daemon: ## Test source/app/daemon
	$(call go_test,source/app/daemon)

build-server-go: ## Check and build source/server's Go module
	$(call go_build,source/server)

# The test of the import rules runs golangci-lint, and is skipped where there is none.
test-server-go: ## Test source/server's Go module
	command -v golangci-lint >/dev/null || { echo "::error::golangci-lint is missing" >&2; exit 1; }
	$(call go_test,source/server)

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

.PHONY: build-app-daemon-binary build-app-shell test-app-shell require-apple-silicon build-app build-app-update-try-out smoke-app smoke-app-install

APP_BUNDLE := source/app/shell/target/release/bundle/macos/Factory.app
APP_ARCHIVE := source/app/shell/target/factory-app_darwin_arm64.tar.gz
APP_TRY_OUT := source/app/shell/target/update-try-out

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
	cargo clippy --locked --all-targets --features update-try-out -- -D warnings
	cargo build --locked

test-app-shell: build-app-daemon-binary build-app-ui ## Test source/app/shell
	cd source/app/shell
	cargo test --locked

require-apple-silicon:
	if [ "$$(uname -s) $$(uname -m)" != "Darwin arm64" ]; then
	  echo "::error::the Mac app is built and tried on an Apple silicon Mac only, this is $$(uname -s) $$(uname -m)" >&2
	  exit 1
	fi

# What the recipes that build Factory.app share: it builds the app and packs it as `archive`. A recipe
# sets `archive`, `config`, the JSON laid over tauri.conf.json, and `features`, an array of options for
# Tauri, before it calls this.
define build_bundle
triple="$$(rustc --print host-tuple)"
if [ "$$triple" != aarch64-apple-darwin ]; then
  echo "::error::rustc builds for $$triple; the Mac app needs an aarch64-apple-darwin toolchain" >&2
  exit 1
fi
cd source/app/shell
# The bash of macOS calls an empty array unbound, hence the `+` expansion.
../ui/node_modules/.bin/tauri build --config "$$config" \
  $${features[@]+"$${features[@]}"} -- --locked
cd "$(CURDIR)"
codesign --verify --deep --strict "$(APP_BUNDLE)"
# COPYFILE_DISABLE keeps the tar of macOS from adding a `._` file beside a file with attributes.
COPYFILE_DISABLE=1 tar -czf "$$archive" -C "$(dir $(APP_BUNDLE))" Factory.app
# install.sh looks the archive up in this file by its bare name.
cd "$$(dirname "$$archive")"
shasum -a 256 "$$(basename "$$archive")" >checksums.txt
cd "$(CURDIR)"
endef

# require-apple-silicon comes first, so that nothing is built on another machine. GOARCH holds for the
# daemon too: a Go toolchain for Intel builds one for Intel under the Apple silicon name.
build-app: export GOARCH := arm64
build-app: require-apple-silicon build-app-daemon-binary build-app-ui ## Build Factory.app and its archive, on a Mac (APP_VERSION= APP_INSPECTOR=1)
	archive="$(APP_ARCHIVE)"
	config='{"version":"$(APP_VERSION)"}'
	features=()
	if [ "$(APP_INSPECTOR)" = 1 ]; then features=(--features inspector); fi
	$(build_bundle)

# Shows whether macOS lets the app replace itself. The recipe makes the key and names the endpoint, and
# build-app takes neither, so no release is built with them. The versions are low, so that install.sh
# puts a release back over them.
build-app-update-try-out: export GOARCH := arm64
build-app-update-try-out: require-apple-silicon build-app-ui ## Build two versions of the app, one updating itself to the other, on a Mac
	command -v minisign >/dev/null || { echo "::error::minisign is missing: brew install minisign" >&2; exit 1; }
	folder="$(CURDIR)/$(APP_TRY_OUT)"
	mkdir -p "$$folder/served"
	minisign -G -W -f -p "$$folder/key.pub" -s "$$folder/key" >/dev/null
	public_key="$$(openssl base64 -A -in "$$folder/key.pub")"
	address=http://127.0.0.1:4175
	features=(--features update-try-out)
	for version in 0.0.1 0.0.2; do
	  $(MAKE) build-app-daemon-binary APP_VERSION="$$version"
	  mkdir -p "$$folder/served/$$version"
	  archive="$$folder/served/$$version/$(notdir $(APP_ARCHIVE))"
	  config='{"version":"'"$$version"'","plugins":{"updater":{"pubkey":"'"$$public_key"'","endpoints":["'"$$address"'/latest.json"],"dangerousInsecureTransportProtocol":true}}}'
	  $(build_bundle)
	done
	minisign -S -s "$$folder/key" -m "$$archive" -x "$$folder/signature" -t "version:$$version"
	signature="$$(openssl base64 -A -in "$$folder/signature")"
	echo '{"version":"'"$$version"'","url":"'"$$address/$$version/$(notdir $(APP_ARCHIVE))"'","signature":"'"$$signature"'"}' >"$$folder/served/latest.json"
	# Quoted line by line: make takes the indent off a recipe's lines.
	printf '%s\n' \
	  "" \
	  "Versions 0.0.1 and 0.0.2 are built. 0.0.1 updates itself as soon as it opens, and starts 0.0.2." \
	  "" \
	  "1. Quit Factory, and serve the update in a terminal of its own:" \
	  "     python3 -m http.server 4175 --bind 127.0.0.1 --directory \"$$folder/served\"" \
	  "2. Install 0.0.1 over the app in ~/Applications and open it. Note what macOS asks:" \
	  "     sh source/app/install.sh \"$$folder/served/0.0.1\"" \
	  "     open --stderr \"$$folder/log\" ~/Applications/Factory.app" \
	  "3. It should quit and open again by itself with no warning, and Settings should show version 0.0.2." \
	  "   One app and at most one daemon should run:" \
	  "     pgrep -lf Factory.app/Contents/MacOS" \
	  "4. Read what 0.0.1 did. When the install failed, it still runs, and this says why:" \
	  "     cat \"$$folder/log\"" \
	  "5. Put the released app back:" \
	  "     curl -fsSL https://raw.githubusercontent.com/pedromvgomes/agentic-toolkit-factory/main/source/app/install.sh | sh"

# What the recipes that start a built app share. The app runs with a home of its own, so it reads and
# writes no settings of the developer's, and an app of theirs that is open does not take its place.
# A recipe sets `scratch`, the folder deleted when it ends, and `home` before it calls `start_app`.
define app_runner
identifier="$$(node -p 'require("./source/app/shell/tauri.conf.json").identifier')"
settings='{"mockData":true,"appearance":"system"}'
app_pid=
daemon_pid=
fail() { echo "::error::$$1" >&2; exit 1; }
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
  rm -rf "$$scratch"
}
trap clean_up EXIT
# Starts the app whose executable is $$1 and waits until its daemon listens on `port`.
start_app() {
  config="$$home/Library/Application Support/$$identifier"
  mkdir -p "$$config"
  echo "$$settings" >"$$config/settings.json"
  # The app's settings follow HOME; CFFIXED_USER_HOME is the home the libraries of macOS follow.
  HOME="$$home" CFFIXED_USER_HOME="$$home" "$$1" >"$$home/app.log" 2>&1 &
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
}
# Fails with $$1 when the daemon still runs after 15 seconds.
wait_for_daemon_to_end() {
  deadline=$$((SECONDS + 15))
  while daemon_runs; do
    [ "$$SECONDS" -lt "$$deadline" ] || fail "$$1"
    sleep 0.2
  done
}
endef

smoke-app: require-apple-silicon ## Start the built Factory.app and check its daemon, on a Mac
	app="$(CURDIR)/$(APP_BUNDLE)/Contents/MacOS/factory-app"
	if [ ! -x "$$app" ]; then
	  echo "::error::there is no built app; run \`gmake build-app\` first" >&2
	  exit 1
	fi
	scratch="$$(mktemp -d)"
	home="$$scratch"
	$(app_runner)
	start_app "$$app"

	status="$$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "http://127.0.0.1:$$port/api/v1/version")"
	[ "$$status" = 401 ] || fail "without a credential the daemon answered $$status, not 401"

	kill -KILL "$$app_pid"
	wait "$$app_pid" 2>/dev/null || true
	app_pid=
	wait_for_daemon_to_end "the daemon still runs 15 seconds after the app was killed"
	echo "the app started its daemon, which refused a caller with no credential and ended with the app"

# The folder is a temporary one, so the installed app is left alone: install.sh ends only an
# app that runs from the folder it installs into.
smoke-app-install: require-apple-silicon ## Install the built app over itself while it runs, on a Mac (APP_VERSION=)
	scratch="$$(mktemp -d)"
	# This target compares the app's path as text with what `ps` and `open` are given, so it holds no link.
	scratch="$$(cd "$$scratch" && pwd -P)"
	home="$$scratch/home"
	folder="$$scratch/apps"
	$(app_runner)
	mkdir "$$home" "$$folder" "$$scratch/bin"
	install_built_app() { HOME="$$home" FACTORY_APP_FOLDER="$$folder" sh source/app/install.sh "$(dir $(APP_ARCHIVE))"; }

	install_built_app
	app="$$folder/Factory.app/Contents/MacOS/factory-app"
	start_app "$$app"

	# An `open` that only notes what it is asked for, so the second app is not started.
	printf '#!/bin/sh\necho "$$1" >>"%s"\n' "$$scratch/opened" >"$$scratch/bin/open"
	chmod +x "$$scratch/bin/open"
	PATH="$$scratch/bin:$$PATH" install_built_app

	# An ended app that is not reaped yet is listed without its path.
	if ps -ww -p "$$app_pid" -o command= | grep -qF "$$app"; then fail "the app still runs after the install"; fi
	wait "$$app_pid" 2>/dev/null || true
	app_pid=
	wait_for_daemon_to_end "the daemon still runs 15 seconds after the install"
	[ "$$(cat "$$scratch/opened" 2>/dev/null)" = "$$folder/Factory.app" ] ||
	  fail "the install did not ask to open $$folder/Factory.app"
	[ "$$(cat "$$config/settings.json")" = "$$settings" ] || fail "the install changed settings.json"
	version="$$(plutil -extract CFBundleShortVersionString raw -o - "$$folder/Factory.app/Contents/Info.plist")"
	[ "$$version" = "$(APP_VERSION)" ] || fail "the installed app has version $$version, not $(APP_VERSION)"
	echo "the install ended the running app and its daemon, kept the settings and asked to open version $$version"

# ---- source/app/install.sh ----------------------------------------------------------------------

.PHONY: test-app-install

test-app-install: ## Test source/app/install.sh
	sh source/app/install_test.sh

# ---- source/app/sign_release.sh -----------------------------------------------------------------

.PHONY: test-app-sign-release

test-app-sign-release: ## Test source/app/sign_release.sh, with minisign
	command -v "$${MINISIGN:-minisign}" >/dev/null || { echo "::error::minisign is missing: install it, or name it in MINISIGN" >&2; exit 1; }
	bash source/app/sign_release_test.sh

# ---- source/server ------------------------------------------------------------------------------

.PHONY: install-server check-server-imports generate-contracts build-contracts test-contracts
.PHONY: build-store test-store build-github test-github build-api test-api build-server dev-server
.PHONY: build-github-sync test-github-sync build-sessions test-sessions deploy-server

# The Workers that build-server bundles and dev-server runs.
SERVER_WORKERS := api github-sync sessions

# Cloudflare's limit on a Worker's size, the Free plan's as the Paid one's: 64 MiB uncompressed, with no
# limit on the compressed size. https://developers.cloudflare.com/workers/platform/limits/#worker-size
WORKER_MAX_KIB := 65536

# The server's types of the REST API and of the session tools. With --check it writes nothing and
# fails when a file differs.
define server_contracts
cd source/server
pnpm --filter @agtk-factory/contracts-api-types exec openapi-typescript \
  "$(CURDIR)/contracts/rest-api/openapi.bundle.json" \
  --output "$(CURDIR)/source/server/packages/contracts/src/rest-api.ts" $(1)
cd packages/contracts
node scripts/generate-session-tools.ts $(1)
endef

install-server: ## Install the dependencies of source/server's workspace
	cd source/server
	pnpm install --frozen-lockfile

check-server-imports: ## Check that no import in source/server crosses a layer, a domain or a Worker
	cd source/server
	node_modules/.bin/depcruise --config .dependency-cruiser.json .

generate-contracts: ## Write the server's types of the REST API and the session tools
	$(call server_contracts)

build-contracts: check-server-imports ## Type check source/server/packages/contracts, and its generated types
	$(call server_contracts,--check)
	pnpm exec tsc --noEmit

test-contracts: ## Test source/server/packages/contracts
	cd source/server/packages/contracts
	pnpm test

build-store: check-server-imports ## Type check source/server/packages/store
	cd source/server/packages/store
	pnpm exec tsc --noEmit

test-store: ## Test source/server/packages/store, its database rules among them
	cd source/server/packages/store
	pnpm test

build-github: check-server-imports ## Type check source/server/packages/github
	cd source/server/packages/github
	pnpm exec tsc --noEmit

test-github: ## Test source/server/packages/github
	cd source/server/packages/github
	pnpm test

build-api: check-server-imports ## Type check source/server/workers/api
	cd source/server/workers/api
	pnpm exec tsc --noEmit

test-api: ## Test source/server/workers/api, in workerd, and its scripts, on Node
	cd source/server/workers/api
	pnpm test

build-github-sync: check-server-imports ## Type check source/server/workers/github-sync
	cd source/server/workers/github-sync
	pnpm exec tsc --noEmit

test-github-sync: ## Test source/server/workers/github-sync, in workerd
	cd source/server/workers/github-sync
	pnpm test

build-sessions: check-server-imports ## Type check source/server/workers/sessions
	cd source/server/workers/sessions
	pnpm exec tsc --noEmit

test-sessions: ## Test source/server/workers/sessions, in workerd
	cd source/server/workers/sessions
	pnpm test

# One `wrangler dev` per Worker, on ports from 8787 in the order of SERVER_WORKERS, over one local state.
# Wrangler's dev registry connects the service bindings. They end together: when one ends, or make is
# stopped, the trap ends the others. Each takes a free inspector port: started together, they race for
# the default one, and a loser does not start.
dev-server: export WRANGLER_SEND_METRICS := false
dev-server: ## Run the Workers of source/server on localhost
	cd source/server
	pids=
	trap 'kill $$pids 2>/dev/null || true' EXIT
	port=8787
	for worker in $(SERVER_WORKERS); do
	  (cd "workers/$$worker" && exec node_modules/.bin/wrangler dev --port "$$port" --inspector-port 0 \
	    --persist-to ../../.wrangler/state --show-interactive-dev-session=false) &
	  pids="$$pids $$!"
	  port=$$((port + 1))
	done
	# `wait -n` is not in the bash of macOS.
	while true; do
	  for pid in $$pids; do kill -0 "$$pid" 2>/dev/null || exit 1; done
	  sleep 1
	done

# A dry run bundles what a deployment uploads, prints its size and reaches no account.
build-server: export WRANGLER_SEND_METRICS := false
build-server: ## Bundle each Worker of source/server, and hold it to Cloudflare's size limit
	cd source/server
	for worker in $(SERVER_WORKERS); do
	  output="$$(pnpm --filter "@agtk-factory/$$worker" exec wrangler deploy --dry-run)"
	  echo "$$output"
	  size="$$(sed -n 's|^Total Upload: \([0-9.]*\) KiB.*|\1|p' <<<"$$output")"
	  # No size read is a failure, so a change in what wrangler prints cannot pass a Worker unmeasured.
	  if [ -z "$$size" ] || ! awk -v size="$$size" 'BEGIN { exit !(size <= $(WORKER_MAX_KIB)) }'; then
	    echo "::error::the $$worker Worker is over $(WORKER_MAX_KIB) KiB, or its size was not printed" >&2
	    exit 1
	  fi
	done

# Deploys to the Cloudflare account of CLOUDFLARE_ACCOUNT_ID with the token of CLOUDFLARE_API_TOKEN, both
# databases' migrations first. A Worker is deployed after the one its service binding names, which must
# exist. Each committed configuration holds local database ids: wrangler gets a copy with the ids of the
# account's databases of those names.
deploy-server: export WRANGLER_SEND_METRICS := false
deploy-server: ## Migrate the databases and deploy the Workers; deploy_workers.yml runs it
	: "$${RELEASE_VERSION:?}" "$${RELEASE_COMMIT:?}" "$${API_HOST:?}"
	cd source/server
	databases="$$(cd workers/api && node_modules/.bin/wrangler d1 list --json)"
	github_id="$$(jq -er '.[] | select(.name == "agtk-factory-github") | .uuid' <<<"$$databases")"
	factory_id="$$(jq -er '.[] | select(.name == "agtk-factory") | .uuid' <<<"$$databases")"
	for worker in $(SERVER_WORKERS); do
	  sed -e "s/00000000-0000-0000-0000-000000000001/$$github_id/" \
	    -e "s/00000000-0000-0000-0000-000000000002/$$factory_id/" \
	    "workers/$$worker/wrangler.jsonc" >"workers/$$worker/wrangler.deploy.jsonc"
	done
	for database in agtk-factory-github agtk-factory; do
	  (cd workers/api && node_modules/.bin/wrangler d1 migrations apply "$$database" --remote --config wrangler.deploy.jsonc)
	done
	for worker in github-sync api sessions; do
	  vars=()
	  if [ "$$worker" = api ]; then
	    vars=(--var "APP_VERSION:$$RELEASE_VERSION" --var "APP_COMMIT:$$RELEASE_COMMIT" --var "APP_ALLOWED_HOST:$$API_HOST")
	  fi
	  (cd "workers/$$worker" && node_modules/.bin/wrangler deploy --config wrangler.deploy.jsonc --tag "$$RELEASE_VERSION" $${vars[@]+"$${vars[@]}"})
	done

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
