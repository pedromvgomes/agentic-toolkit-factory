#!/usr/bin/env bash
# Tests sign_release.sh with minisign and throwaway keys: `gmake test-app-sign-release`.
#
# The script under test is a copy beside copies of install.sh and tauri.conf.json that hold the
# throwaway public key, so it reads the key out of the files as the repository lays them out.
set -euo pipefail

source="$(cd "$(dirname "$0")" && pwd)"
minisign="${MINISIGN:-minisign}"
root="$(mktemp -d)"
trap 'rm -rf "$root"' EXIT

archive=factory-app_darwin_arm64.tar.gz
tag=source/app/v1.20.3
export GITHUB_REPOSITORY=owner/repository

fail() {
  echo "sign_release.sh: $name: $*" >&2
  cat "$case/output" >&2
  exit 1
}

for key in release other; do
  "$minisign" -G -W -p "$root/$key.pub" -s "$root/$key" >/dev/null
done
MINISIGN_KEY="$(cat "$root/release")"
export MINISIGN_KEY

# install_key <name> and updater_key <name> put a public key where install.sh and the updater hold it.
install_key() {
  sed "s|^  public_key=\".*\"\$|  public_key=\"$(tail -n 1 "$root/$1.pub")\"|" \
    "$source/install.sh" >"$case/app/install.sh"
}
updater_key() {
  jq --rawfile key "$root/$1.pub" '.plugins.updater.pubkey = ($key | @base64)' \
    "$source/shell/tauri.conf.json" >"$case/app/shell/tauri.conf.json"
}

build() {
  echo "$1" >"$built/$archive"
  (cd "$built" && shasum -a 256 "$archive" >checksums.txt)
}

# Starts a case in a folder of its own, with a release as the build leaves it.
start() {
  name="$1"
  case="$(mktemp -d "$root/case.XXXXXX")"
  built="$case/built"
  mkdir -p "$case/app/shell" "$built" "$case/tmp"
  cp "$source/sign_release.sh" "$case/app/"
  install_key release
  updater_key release
  build "the app"
}

run() { TMPDIR="$case/tmp" bash "$case/app/sign_release.sh" "$built" "$tag" >"$case/output" 2>&1; }

expect_no_key_left() { [ -z "$(ls -A "$case/tmp")" ] || fail "it left a file in the temporary folder"; }

expect_signed() {
  run || fail "it failed"
  expect_no_key_left
  comment="$("$minisign" -V -Q -p "$root/release.pub" -m "$built/checksums.txt")" ||
    fail "the signature of checksums.txt does not verify"
  [ "$comment" = "$tag" ] || fail "checksums.txt is signed for $comment"
  # The updater takes the signature from latest.json, not from the file beside the archive.
  jq -j '.signature | @base64d' "$built/latest.json" >"$case/signature"
  cmp "$case/signature" "$built/$archive.minisig" || fail "latest.json holds another signature"
  comment="$("$minisign" -V -Q -p "$root/release.pub" -m "$built/$archive" -x "$case/signature")" ||
    fail "the signature in latest.json does not verify"
  [ "$comment" = version:1.20.3 ] || fail "the archive is signed for $comment"
  jq -e --arg archive "$archive" 'del(.signature) == {
    version: "1.20.3",
    url: "https://github.com/owner/repository/releases/download/source%2Fapp%2Fv1.20.3/\($archive)"
  }' "$built/latest.json" >/dev/null || fail "latest.json is $(cat "$built/latest.json")"
}

# expect_refused <text of the error>
expect_refused() {
  if run; then fail "it succeeded"; fi
  grep -qF "$1" "$case/output" || fail "it did not say: $1"
  expect_no_key_left
  [ ! -e "$built/latest.json" ] || fail "it wrote latest.json"
}
expect_unsigned() {
  [ -z "$(find "$built" -name '*.minisig')" ] || fail "it signed a file"
}

start "a built release"
expect_signed

name="a second run over a new build"
build "the app, built again"
expect_signed

start "an archive that checksums.txt does not match"
echo "another app" >"$built/$archive"
expect_refused "nothing is signed"
expect_unsigned

start "an archive that checksums.txt does not list"
(cd "$built" && cp "$archive" other.tar.gz && shasum -a 256 other.tar.gz >checksums.txt)
expect_refused "nothing is signed"
expect_unsigned

start "an install.sh that holds another key"
install_key other
expect_refused "the signature of checksums.txt does not verify"

start "an app that holds another key"
updater_key other
expect_refused "the signature of $archive does not verify"

echo "sign_release.sh: every test passed"
