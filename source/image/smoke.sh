#!/usr/bin/env bash
# Builds the image from the bill of materials and checks what a container of it holds. Needs Go and
# Docker. SMOKE_IMAGE names the tag the build gets.
set -euo pipefail

here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
image=${SMOKE_IMAGE:-agtk-factory-image:smoke}
max_bytes=$((3 * 1000 * 1000 * 1000))
container_path=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

fail() {
	echo "smoke: $*" >&2
	exit 1
}

# Captured before the loop, so a failure to print the arguments stops the script.
args=$(cd "$here" && go run . buildargs)
build_args=()
while IFS= read -r line; do
	build_args+=(--build-arg "$line")
done <<<"$args"

arg() {
	sed -n "s/^$1=//p" <<<"$args"
}

docker build --platform linux/amd64 "${build_args[@]}" -t "$image" -f "$here/Dockerfile" "$here/.."

container=$(docker run -d --platform linux/amd64 --network none "$image")
trap 'docker rm -f "$container" >/dev/null' EXIT

# A process exec'd in a sandbox gets only the environment it is passed.
run() {
	docker exec "$container" env -i HOME=/home/agent PATH="$container_path" "$@"
}

[[ $(docker inspect --format '{{.State.Running}}' "$container") == true ]] || fail "the image's command exited"
[[ $(run id -un) == agent && $(run id -u) != 0 ]] || fail "the image does not run as the non-root user agent"
run test -w /workspace || fail "/workspace is not writable"

# The size of the container's filesystem as a tar stream, taken before anything writes to it.
size=$(docker export "$container" | wc -c | tr -d ' ')
echo "smoke: uncompressed image size: $size bytes ($((size / 1000000)) MB)"
((size < max_bytes)) || fail "the image is not under $max_bytes bytes"

# reports NAME VERSION COMMAND... checks that the command prints exactly that version.
reports() {
	local name=$1 version=$2 out
	shift 2
	[[ -n $version ]] || fail "$name: no pinned version"
	out=$(run "$@" 2>&1) || fail "$name: $* failed: $out"
	grep -Eq "(^|[^0-9.])${version//./\\.}($|[^0-9.])" <<<"$out" || fail "$name: want $version, got: $out"
	echo "smoke: $name $version"
}

reports agtk "$(arg AGTK_VERSION)" agtk version
reports claude-code "$(arg CLAUDE_CODE_VERSION)" claude --version
reports codex "$(arg CODEX_VERSION)" codex --version
reports gh "$(arg GH_VERSION)" gh --version
reports go "$(arg GO_VERSION)" go version
reports golangci-lint "$(arg GOLANGCI_LINT_VERSION)" golangci-lint version
reports gt "$(arg GT_VERSION)" gt version
reports lydite "$(arg LYDITE_VERSION)" lydite version
reports node "$(arg NODE_VERSION)" node --version

# Codex looks for its code-mode host beside its own executable. The host reports no version.
run sh -c 'test -x "$(dirname "$(command -v codex)")/codex-code-mode-host"' ||
	fail "codex-code-mode-host is not beside codex"
run codex-code-mode-host --help >/dev/null || fail "codex-code-mode-host does not run"
echo "smoke: codex-code-mode-host"

installed=$(run apk info -v 2>/dev/null)
read -r -a packages <<<"$(arg APK_PACKAGES)"
((${#packages[@]} > 0)) || fail "no pinned apk packages"
for package in "${packages[@]}"; do
	grep -Fxq "${package%%=*}-${package#*=}" <<<"$installed" || fail "apk package $package is not installed"
	echo "smoke: apk $package"
done

run agtk-factory version >/dev/null || fail "agtk-factory does not run"
run test -x /usr/local/bin/sandbox-shim || fail "the sandbox shim is missing"
run cat /etc/agtk-factory/bom.json | cmp - "$here/bom.json" || fail "the image's bom.json differs"

run agtk backlog verify --help >/dev/null || fail "agtk backlog verify is missing"
run agtk workflow show --help >/dev/null || fail "agtk workflow show is missing"

for tool in agtk gt; do
	config=$(run "$tool" config show)
	grep -Eq '^auto_update\.enabled +false ' <<<"$config" || fail "$tool: auto-update is on: $config"
done
[[ $(run go env GOTOOLCHAIN) == local ]] || fail "GOTOOLCHAIN is not local"

env_names=$(docker image inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "$image" | cut -d= -f1)
if grep -Ei 'TOKEN|KEY|SECRET' <<<"$env_names"; then
	fail "the image declares a credential-shaped ENV"
fi

found=$(docker exec -u root "$container" find / -xdev \
	\( -name auth.json -o -name .netrc -o -name .git-credentials -o -name hosts.yml \))
[[ -z $found ]] || fail "the image holds credential files: $found"

# The race detector does not run under emulation.
if [[ $(uname -m) == x86_64 ]]; then
	docker cp "$here/testdata/race" "$container:/tmp/race"
	run sh -c 'cd /tmp/race && go test -race ./...' || fail "go test -race failed"
else
	echo "smoke: SKIPPED go test -race: the host is $(uname -m), not x86_64"
fi

echo "smoke: passed"
