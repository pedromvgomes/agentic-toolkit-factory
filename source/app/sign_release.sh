#!/usr/bin/env bash
# Signs the files of one release of Factory.app and writes the latest.json its updater reads.
#
#   sign_release.sh <folder> source/app/vX.Y.Z
#
# <folder> holds the archive and checksums.txt as the release's build made them. The script adds:
#
#   checksums.txt.minisig                      what install.sh checks; its trusted comment is the tag
#   factory-app_darwin_arm64.tar.gz.minisig    what the updater checks; its comment is version:X.Y.Z
#   latest.json                                the version, the archive's address and that signature
#
# A trusted comment is signed too, and its reader refuses one that names another version. Without it,
# an old build could be published again as a newer one.
#
# Environment: MINISIGN_KEY, the whole of a minisign secret key file made without a password;
# GITHUB_REPOSITORY, the owner/name that publishes the release; MINISIGN, the program, `minisign` on
# PATH when unset.
set -euo pipefail

fail() {
  echo "::error::$*" >&2
  exit 1
}

folder="$1"
tag="$2"
version="${tag#source/app/v}"
minisign="${MINISIGN:-minisign}"
archive=factory-app_darwin_arm64.tar.gz
source="$(cd "$(dirname "$0")" && pwd)"
cd "$folder"

grep -F "  $archive" checksums.txt | shasum -a 256 --check >&2 ||
  fail "the archive of $tag is not the one its checksums.txt lists, so nothing is signed"

# mktemp makes a folder and a file that only this user can read, and the secret key is never an
# argument.
scratch="$(mktemp -d)"
trap 'rm -rf "$scratch"' EXIT
key="$(mktemp "$scratch/key.XXXXXX")"
printf '%s\n' "$MINISIGN_KEY" >"$key"

# Each signature is verified with the public key its reader holds, so a release is never signed by a
# key that install.sh or the app does not trust.
public_key="$(sed -n 's|^  public_key="\([A-Za-z0-9+/=]*\)"$|\1|p' "$source/install.sh")"
[ -n "$public_key" ] ||
  fail "source/app/install.sh holds no public key: source/app/README.md says how to make one"
jq -j '.plugins.updater.pubkey | @base64d' "$source/shell/tauri.conf.json" >"$scratch/updater.pub"

# sign <file> <trusted comment> <the public key, as minisign's options>
sign() {
  local file="$1" comment="$2" signed
  shift 2
  "$minisign" -S -s "$key" -t "$comment" -m "$file" -x "$file.minisig" </dev/null >&2
  signed="$("$minisign" -V -Q "$@" -m "$file" -x "$file.minisig")" ||
    fail "the signature of $file does not verify with the public key its reader holds"
  [ "$signed" = "$comment" ] || fail "the signature of $file names $signed, not $comment"
}
sign checksums.txt "$tag" -P "$public_key"
sign "$archive" "version:$version" -p "$scratch/updater.pub"

jq -n --arg version "$version" --arg tag "$tag" --arg archive "$archive" \
  --arg repository "$GITHUB_REPOSITORY" --rawfile signature "$archive.minisig" '{
    version: $version,
    url: "https://github.com/\($repository)/releases/download/\($tag | @uri)/\($archive)",
    signature: ($signature | @base64)
  }' >latest.json
