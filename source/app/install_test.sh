#!/bin/sh
# Tests install.sh, on Linux and on a Mac: `gmake test-app-install`.
#
# Stand-ins on PATH take the place of uname, curl, codesign, open, mv, ps and awk, and the apps are
# built in a temporary folder. The script under test is a copy that pins a made-up public key and the
# checksum of a stand-in minisign. A stand-in app is a link to bash at the path the script looks for. It
# waits in a builtin `read` on a pipe that nothing writes to, so it has no child to leave behind.
# A signal is sent by a stand-in to the script that called it, so it falls at a known step. The
# script runs in the foreground: a shell cannot trap a signal that it starts with ignored.
set -eu

source=$(cd "$(dirname "$0")" && pwd)/install.sh
root=$(mktemp -d)
started=

remove_all() {
  for pid in $started; do
    kill -KILL "$pid" 2>/dev/null || :
    wait "$pid" 2>/dev/null || :
  done
  chmod -R u+w "$root"
  rm -rf "$root"
}
trap remove_all EXIT
trap 'exit 1' HUP INT TERM

# ---- stand-ins ----------------------------------------------------------------------------------

mkfifo "$root/never"
mkdir "$root/bin"
stand_in() {
  { echo '#!/bin/sh' && cat; } >"$root/bin/$1"
  chmod +x "$root/bin/$1"
}

stand_in uname <<'END'
case $1 in
  -s) echo "${FAKE_OS:-Darwin}" ;;
  -m) echo "${FAKE_ARCH:-arm64}" ;;
esac
END

# Serves the pages of the release list, the files of the releases and minisign from $CASE.
stand_in curl <<'END'
out=
url=
while [ $# -gt 0 ]; do
  case $1 in
    -o) out=$2; shift ;;
    https://*) url=$1 ;;
  esac
  shift
done
echo "$url" >>"$CASE/requests"
case $url in
  https://api.github.com/*)
    [ -z "${FAKE_API_DOWN:-}" ] || exit 22
    cat "$CASE/pages/${url##*&page=}" 2>/dev/null || echo '[]'
    ;;
  */releases/download/source%2Fapp%2Fv*)
    if [ -n "${FAKE_DOWNLOAD_SIGNAL:-}" ]; then
      kill -s "$FAKE_DOWNLOAD_SIGNAL" "$PPID"
      exit 1
    fi
    file=${url##*%2Fv}
    cp "$CASE/releases/$file" "$out" 2>/dev/null || exit 22
    ;;
  https://github.com/jedisct1/minisign/releases/download/0.12/minisign-0.12-macos.zip)
    cp "$CASE/minisign.zip" "$out"
    ;;
  *) exit 22 ;;
esac
END

stand_in codesign <<'END'
[ -z "${FAKE_CODESIGN_FAILS:-}" ]
END

# Records the version of the app it is asked to open.
stand_in open <<'END'
sed -n 's/.*<string>\(.*\)<\/string>.*/\1/p' "$1/Contents/Info.plist" >>"$CASE/opened"
[ -z "${FAKE_OPEN_FAILS:-}" ]
END

# FAKE_MV_<n> says what the n-th call does instead of only moving: `fail`, `refuse` as macOS does,
# `before:<signal>`, which signals without moving, or `after:<signal>`, which moves and signals.
stand_in mv <<'END'
echo x >>"$CASE/moves"
eval "plan=\${FAKE_MV_$(($(wc -l <"$CASE/moves"))):-}"
case $plan in
  fail) echo "mv: $1: Input/output error" >&2; exit 1 ;;
  refuse) echo "mv: rename $1 to $2: Operation not permitted" >&2; exit 1 ;;
  before:*) kill -s "${plan#before:}" "$PPID"; exit 1 ;;
  after:*) /bin/mv "$1" "$2"; kill -s "${plan#after:}" "$PPID" ;;
  *) exec /bin/mv "$1" "$2" ;;
esac
END

# Fails from call number FAKE_PS_FAILS_FROM on.
stand_in ps <<'END'
echo x >>"$CASE/listings"
if [ "$(wc -l <"$CASE/listings")" -ge "${FAKE_PS_FAILS_FROM:-1000}" ]; then exit 1; fi
exec /bin/ps "$@"
END

# Works on checksums.txt only, so a search for the running app that needs awk fails every update.
stand_in awk <<'END'
for last; do :; done
case $last in
  */checksums.txt) exec /usr/bin/awk "$@" ;;
esac
echo "awk: failed" >&2
exit 2
END

# ---- the script under test ----------------------------------------------------------------------

# Verifies as the script calls it: -V -Q -P <key> -m <file> -x <signature>. A signature is three lines:
# the key, the checksum of the file and the trusted comment, which it prints.
mkdir "$root/minisign"
cat >"$root/minisign/minisign" <<'END'
#!/bin/sh
[ "$1 $2 $3 $5 $7" = "-V -Q -P -m -x" ] || exit 2
{ read -r key && read -r sum && read -r comment; } <"$8" || exit 1
[ "$key" = "$4" ] && [ "$sum" = "$(shasum -a 256 <"$6")" ] || exit 1
echo "$comment"
END
chmod +x "$root/minisign/minisign"
(cd "$root/minisign" && zip -q "$root/minisign.zip" minisign)
minisign_sum=$(shasum -a 256 "$root/minisign.zip")

# Writes to $2 the script with the public key $1 and the checksum of the stand-in minisign.
pin() {
  for line in '  public_key="[A-Za-z0-9+/=]*"' '  minisign_sha256=[0-9a-f]*'; do
    [ "$(grep -cx -- "$line" "$source")" = 1 ] || {
      echo "FAIL: install.sh does not hold the line '$line' once" >&2
      exit 1
    }
  done
  sed -e "s|^  public_key=\".*\"\$|  public_key=\"$1\"|" \
    -e "s|^  minisign_sha256=.*|  minisign_sha256=${minisign_sum%% *}|" "$source" >"$2"
}
script=$root/install.sh
without_key=$root/install-without-key.sh
pin TESTKEY "$script"
pin "" "$without_key"

# ---- cases --------------------------------------------------------------------------------------

name=
fail() {
  echo "FAIL: $name: $1" >&2
  echo "exit status ${status:-none}, and the script printed:" >&2
  cat "$case_dir/out" >&2 2>/dev/null || :
  exit 1
}

# Starts a case named $1, with an empty folder to install into.
new_case() {
  name=$1
  echo "test: $name"
  unset FAKE_OS FAKE_ARCH FAKE_API_DOWN FAKE_DOWNLOAD_SIGNAL FAKE_CODESIGN_FAILS FAKE_OPEN_FAILS \
    FAKE_MV_1 FAKE_MV_2 FAKE_MV_3 FAKE_PS_FAILS_FROM FOLDER_AS SCRIPT_AS
  case_dir=$(mktemp -d "$root/case.XXXXXX")
  # A home of the case's own, so no run reaches the real one.
  export HOME="$case_dir/home"
  # Characters that mean something to a pattern or to a shell are in the path on purpose.
  folder="$case_dir/My Apps (test) [1]+"
  app="$folder/Factory.app"
  executable="$app/Contents/MacOS/factory-app"
  mkdir "$HOME" "$folder" "$case_dir/pages" "$case_dir/releases"
  cp "$root/minisign.zip" "$case_dir/minisign.zip"
  : >"$case_dir/requests"
  : >"$case_dir/opened"
  app_pid=
  status=
}

# Writes an app of version $2 at $1.
write_app() {
  mkdir -p "$1/Contents/MacOS"
  printf '<plist><dict>\n\t<key>CFBundleShortVersionString</key>\n\t<string>%s</string>\n</dict></plist>\n' \
    "$2" >"$1/Contents/Info.plist"
  : >"$1/Contents/MacOS/factory-app"
  chmod +x "$1/Contents/MacOS/factory-app"
}

# Writes to the folder $1 the two files of a build of version $2.
write_files() {
  mkdir -p "$1/build"
  write_app "$1/build/Factory.app" "$2"
  tar -czf "$1/factory-app_darwin_arm64.tar.gz" -C "$1/build" Factory.app
  write_checksums "$1"
}

write_checksums() {
  (cd "$1" && shasum -a 256 factory-app_darwin_arm64.tar.gz >checksums.txt)
}

# Signs checksums.txt of the release $1 for version $2, with the key $3 when given.
sign() {
  (
    cd "$case_dir/releases/$1"
    printf '%s\n' "${3:-TESTKEY}" "$(shasum -a 256 <checksums.txt)" "source/app/v$2" >checksums.txt.minisig
  )
}

# Writes the files of the release of version $1.
write_release() {
  write_files "$case_dir/releases/$1" "$1"
  sign "$1" "$1"
}

# Publishes version $1, and lists it on page $2 of the releases.
publish() {
  write_release "$1"
  list_tags "$2" "source/app/v$1"
}

# Writes page $1 of the release list with the tags that follow.
list_tags() {
  page=$case_dir/pages/$1
  shift
  releases=
  for tag in "$@"; do
    releases="$releases${releases:+,}{\"tag_name\":\"$tag\",\"body\":\"notes\"}"
  done
  echo "[$releases]" >"$page"
}

# Whether the process $1 still runs the stand-in app at $2. A process that has ended does not show
# the path, reaped or not.
runs() {
  case $(ps -ww -p "$1" -o command= 2>/dev/null || :) in
    "$2 -c "*) return 0 ;;
    *) return 1 ;;
  esac
}

# Starts a stand-in app at $1, which ignores SIGTERM when $2 is `stubborn`.
start_app() {
  # Not sh: on a Mac it runs another shell, and `sleep` can be a binary that refuses another name.
  ln -sf /bin/bash "$1"
  (
    [ "${2:-}" != stubborn ] || trap '' TERM
    exec "$1" -c 'read -r _ <>"$0"' "$root/never"
  ) &
  started="$started $!"
  last_pid=$!
  tries=0
  until runs "$last_pid" "$1"; do
    tries=$((tries + 1))
    [ "$tries" -lt 100 ] || fail "the stand-in app did not start"
    sleep 0.1
  done
}

# A case with version 0.0.1 installed and running, and version 0.2.0 published.
update_case() {
  new_case "$1"
  write_app "$app" 0.0.1
  publish 0.2.0 1
  start_app "$executable" "${2:-}"
  app_pid=$last_pid
}

# Runs the script with the arguments given, and sets status. FOLDER_AS is another spelling of
# $folder for FACTORY_APP_FOLDER, and SCRIPT_AS another script.
run() {
  status=0
  CASE="$case_dir" FACTORY_APP_FOLDER="${FOLDER_AS:-$folder}" PATH="$root/bin:$PATH" sh "${SCRIPT_AS:-$script}" "$@" \
    >"$case_dir/out" 2>&1 || status=$?
}

version_of() {
  sed -n 's/.*<string>\(.*\)<\/string>.*/\1/p' "$1/Contents/Info.plist"
}

says() {
  grep -qF -- "$1" "$case_dir/out" || fail "it did not say '$1'"
}

expect_installed() {
  [ "$status" = 0 ] || fail "it failed"
  [ "$(version_of "$app")" = "$1" ] || fail "the installed version is not $1"
  says "Factory $1 is installed in ${FOLDER_AS:-$folder}"
  [ "$(ls -A "$folder")" = Factory.app ] || fail "the folder holds more than the app: $(ls -A "$folder")"
}

# The old app is in place and nothing else is, and an app that was running still is, or was opened.
expect_old_app() {
  [ "$status" = "${1:-1}" ] || fail "the exit status is not ${1:-1}"
  [ "$(version_of "$app")" = 0.0.1 ] || fail "the old app is not in place"
  [ "$(ls -A "$folder")" = Factory.app ] || fail "the folder holds more than the app: $(ls -A "$folder")"
  if [ -z "$app_pid" ] || runs "$app_pid" "$executable"; then
    [ ! -s "$case_dir/opened" ] || fail "it opened an app that it did not end"
  else
    [ "$(cat "$case_dir/opened")" = 0.0.1 ] || fail "the old app was not opened again, once"
  fi
}

expect_still_running() {
  runs "$app_pid" "$executable" || fail "it ended the app"
}

# ---- installing ---------------------------------------------------------------------------------

new_case "a first install, with the script on standard input"
publish 0.2.0 1
status=0
CASE="$case_dir" FACTORY_APP_FOLDER="$folder" PATH="$root/bin:$PATH" sh <"$script" \
  >"$case_dir/out" 2>&1 || status=$?
expect_installed 0.2.0
[ ! -s "$case_dir/opened" ] || fail "it opened an app that was not running"

new_case "without FACTORY_APP_FOLDER it makes Applications in the home folder and installs there"
publish 0.2.0 1
folder="$HOME/Applications"
app="$folder/Factory.app"
status=0
(unset FACTORY_APP_FOLDER && CASE="$case_dir" PATH="$root/bin:$PATH" exec sh "$script") \
  >"$case_dir/out" 2>&1 || status=$?
expect_installed 0.2.0

new_case "the version that is installed replaces a damaged app"
write_app "$app" 0.2.0
: >"$app/damaged"
publish 0.2.0 1
run
expect_installed 0.2.0
[ ! -e "$app/damaged" ] || fail "the old app is still in place"

update_case "an update ends the running app and opens the new one, and no other program"
other="$case_dir/other/Factory.app"
write_app "$other" 0.0.1
start_app "$other/Contents/MacOS/factory-app"
other_pid=$last_pid
run
expect_installed 0.2.0
! runs "$app_pid" "$executable" || fail "the old app still runs"
runs "$other_pid" "$other/Contents/MacOS/factory-app" || fail "it ended an app of another folder"
[ "$(cat "$case_dir/opened")" = 0.2.0 ] || fail "it did not open the new app, once"

for spelling in "a trailing slash" "a link"; do
  update_case "an update through $spelling ends the running app and opens the new one"
  if [ "$spelling" = "a link" ]; then
    FOLDER_AS="$case_dir/link"
    ln -s "$folder" "$FOLDER_AS"
  else
    FOLDER_AS="$folder/"
  fi
  run
  expect_installed 0.2.0
  ! runs "$app_pid" "$executable" || fail "the old app still runs"
  [ "$(cat "$case_dir/opened")" = 0.2.0 ] || fail "it did not open the new app, once"
done

new_case "an update ends an app that was started through a link to the folder"
write_app "$app" 0.0.1
publish 0.2.0 1
ln -s "$folder" "$case_dir/link"
linked="$case_dir/link/Factory.app/Contents/MacOS/factory-app"
start_app "$linked"
app_pid=$last_pid
run
expect_installed 0.2.0
! runs "$app_pid" "$linked" || fail "the old app still runs"
[ "$(cat "$case_dir/opened")" = 0.2.0 ] || fail "it did not open the new app, once"

# Only a volume that ignores case, as a Mac's does by default, has the folder under this name.
update_case "an update through another letter case ends the running app and opens the new one"
FOLDER_AS="$case_dir/MY APPS (test) [1]+"
if [ -d "$FOLDER_AS" ]; then
  run
  expect_installed 0.2.0
  ! runs "$app_pid" "$executable" || fail "the old app still runs"
  [ "$(cat "$case_dir/opened")" = 0.2.0 ] || fail "it did not open the new app, once"
else
  echo "skipped: this volume tells letter case apart"
fi

update_case "an app that runs after its bundle was removed is ended, and the new one opened"
rm -rf "$app"
run
expect_installed 0.2.0
! runs "$app_pid" "$executable" || fail "the old app still runs"
[ "$(cat "$case_dir/opened")" = 0.2.0 ] || fail "it did not open the new app, once"

new_case "a second copy that was started by a relative path is left alone"
write_app "$app" 0.0.1
publish 0.2.0 1
relative=./Factory.app/Contents/MacOS/factory-app
write_app "$case_dir/other/Factory.app" 0.0.1
cd "$case_dir/other"
start_app "$relative"
cd "$folder"
run
cd "$root"
expect_installed 0.2.0
runs "$last_pid" "$relative" || fail "it ended an app of another folder"
[ ! -s "$case_dir/opened" ] || fail "it opened an app that was not running"

new_case "a program whose arguments name the app is left alone"
write_app "$app" 0.0.1
publish 0.2.0 1
"$(command -v tail)" -f "$executable" &
started="$started $!"
last_pid=$!
run
expect_installed 0.2.0
ps -ww -p "$last_pid" -o command= | grep -qF -- "$executable" || fail "it ended a program that is not the app"
[ ! -s "$case_dir/opened" ] || fail "it opened an app that was not running"

new_case "an app that is not running stays closed"
write_app "$app" 0.0.1
publish 0.2.0 1
run
expect_installed 0.2.0
[ ! -s "$case_dir/opened" ] || fail "it opened an app that was not running"

new_case "the folder argument installs the build in that folder, with no signature, key or network"
SCRIPT_AS="$without_key"
write_app "$app" 0.0.1
write_files "$case_dir/a build" 0.3.0
run "$case_dir/a build"
expect_installed 0.3.0
[ ! -s "$case_dir/requests" ] || fail "it used the network"
[ -f "$case_dir/a build/factory-app_darwin_arm64.tar.gz" ] || fail "it took the build's archive"

new_case "an older build in a folder replaces a newer app"
write_app "$app" 0.10.0
write_files "$case_dir/a build" 0.9.0
run "$case_dir/a build"
expect_installed 0.9.0

update_case "open failing warns, and the app is installed"
export FAKE_OPEN_FAILS=1
run
expect_installed 0.2.0
says "could not open"
[ "$(cat "$case_dir/opened")" = 0.2.0 ] || fail "it did not try to open the new app, once"

# ---- choosing -----------------------------------------------------------------------------------

new_case "0.10.0 is above 0.9.0"
publish 0.10.0 1
write_release 0.9.0
list_tags 1 source/app/v0.10.0 source/app/v0.9.0
run
expect_installed 0.10.0

new_case "a release older than the installed app is refused"
write_app "$app" 0.10.0
publish 0.9.0 1
start_app "$executable"
app_pid=$last_pid
run
[ "$status" = 1 ] || fail "the exit status is not 1"
says "Factory 0.10.0 is installed, and the highest release, 0.9.0, is older"
says "remove $app and run this again"
[ "$(version_of "$app")" = 0.10.0 ] || fail "the installed app is not in place"
[ "$(ls -A "$folder")" = Factory.app ] || fail "the folder holds more than the app: $(ls -A "$folder")"
expect_still_running
[ ! -s "$case_dir/opened" ] || fail "it opened an app that it did not end"
! grep -q /releases/download/ "$case_dir/requests" || fail "it downloaded from the release"

# A version that is not X.Y.Z, however high its numbers, holds no release back.
for unreadable in "no Info.plist" 9.0.0-dev; do
  new_case "an app with $unreadable is replaced"
  write_app "$app" "$unreadable"
  [ "$unreadable" != "no Info.plist" ] || rm "$app/Contents/Info.plist"
  publish 0.2.0 1
  run
  expect_installed 0.2.0
done

new_case "the highest version is found on a later page"
publish 0.9.0 1
publish 0.10.0 2
run
expect_installed 0.10.0

new_case "other tags, and a tag that the text of a release's notes holds, are ignored"
write_release 0.9.0
cat >"$case_dir/pages/1" <<'END'
[
  {
    "tag_name": "v9.0.0",
    "body": "agtk-factory"
  },
  {
    "tag_name": "source/factory/v9.0.0"
  },
  {
    "tag_name": "source/app/v1.0.0-rc.1"
  },
  {
    "tag_name": "source/app/v0.9.0",
    "body": "\"tag_name\": \"source/app/v99.0.0\",\r\n{\"tag_name\":\"source/app/v98.0.0\"}"
  }
]
END
run
expect_installed 0.9.0

new_case "no release of the app"
write_app "$app" 0.0.1
list_tags 1 v1.0.0 source/app/v1.0.0-rc.1
run
expect_old_app
says "no release of the app was found"

new_case "no release at all"
write_app "$app" 0.0.1
run
expect_old_app
says "no release of the app was found"

update_case "GitHub not answering"
export FAKE_API_DOWN=1
run
expect_old_app
says "GitHub did not answer"
expect_still_running

# ---- refusing -----------------------------------------------------------------------------------

update_case "another system"
export FAKE_OS=Linux
run
expect_old_app
says "needs macOS"
[ ! -s "$case_dir/requests" ] || fail "it used the network"

update_case "another processor"
export FAKE_ARCH=x86_64
run
expect_old_app
says "needs a Mac with Apple silicon"
[ ! -s "$case_dir/requests" ] || fail "it used the network"

new_case "a folder that is not there"
publish 0.2.0 1
rmdir "$folder"
run
[ "$status" = 1 ] || fail "the exit status is not 1"
says "is not a folder you can write to"
[ ! -e "$folder" ] || fail "it made the folder"

# Root writes to any folder.
if [ "$(id -u)" != 0 ]; then
  update_case "a folder it cannot write to"
  chmod a-w "$folder"
  run
  expect_old_app
  says "is not a folder you can write to"
  expect_still_running
  chmod u+w "$folder"
fi

update_case "a download that fails"
rm "$case_dir/releases/0.2.0/checksums.txt"
run
expect_old_app
says "could not download"
expect_still_running

update_case "another install holds the lock"
mkdir "$folder/.factory-install.lock"
run
[ "$status" = 1 ] || fail "the exit status is not 1"
[ "$(version_of "$app")" = 0.0.1 ] || fail "the old app is not in place"
[ -d "$folder/.factory-install.lock" ] || fail "it removed the other install's lock"
says "another install is running"
expect_still_running

update_case "a script without a public key"
SCRIPT_AS="$without_key"
run
expect_old_app
says "holds no public key"
expect_still_running
[ ! -s "$case_dir/requests" ] || fail "it used the network"

update_case "a release without a signature"
rm "$case_dir/releases/0.2.0/checksums.txt.minisig"
run
expect_old_app
says "could not download"
says "checksums.txt.minisig"
expect_still_running

update_case "an archive and checksums.txt that were replaced after the signing"
write_files "$case_dir/releases/0.2.0" 0.2.1
run
expect_old_app
says "the signature of checksums.txt does not verify"
expect_still_running

update_case "a signature of another key"
sign 0.2.0 0.2.0 OTHERKEY
run
expect_old_app
says "the signature of checksums.txt does not verify"
expect_still_running

update_case "an old build and its signature published under a higher version"
sign 0.2.0 0.1.0
run
expect_old_app
says "signed for source/app/v0.1.0, not for source/app/v0.2.0"
expect_still_running

# The archive still unpacks, so only its checksum can refuse it.
update_case "a minisign archive with another checksum"
echo tampered >>"$case_dir/minisign.zip"
run
expect_old_app
says "the checksum of minisign-0.12-macos.zip is not the pinned one"
expect_still_running

update_case "a wrong checksum"
echo tampered >>"$case_dir/releases/0.2.0/factory-app_darwin_arm64.tar.gz"
run
expect_old_app
says "does not match checksums.txt"
expect_still_running

update_case "an archive that checksums.txt does not list"
checksums="$case_dir/releases/0.2.0/checksums.txt"
sed 's/$/.sig/' "$checksums" >"$checksums.new"
/bin/mv "$checksums.new" "$checksums"
sign 0.2.0 0.2.0
run
expect_old_app
says "checksums.txt does not list"
expect_still_running

update_case "an archive without Factory.app"
release="$case_dir/releases/0.2.0"
tar -czf "$release/factory-app_darwin_arm64.tar.gz" -C "$release/build/Factory.app" Contents
write_checksums "$release"
sign 0.2.0 0.2.0
run
expect_old_app
says "holds no Factory.app"
expect_still_running

update_case "codesign failing"
export FAKE_CODESIGN_FAILS=1
run
expect_old_app
says "codesign did not verify"
expect_still_running

update_case "an app that ignores SIGTERM" stubborn
begun=$(date +%s)
run
expect_old_app
says "the app did not quit"
expect_still_running
waited=$(($(date +%s) - begun))
[ "$waited" -ge 14 ] || fail "it waited $waited seconds for the app, not 15"

update_case "the processes cannot be listed"
export FAKE_PS_FAILS_FROM=1
run
expect_old_app
says "could not list the processes"
expect_still_running

update_case "the processes cannot be listed once the app was asked to quit"
export FAKE_PS_FAILS_FROM=2
run
expect_old_app
says "could not tell whether the app has quit"

# ---- the swap -----------------------------------------------------------------------------------

update_case "the first move failing"
export FAKE_MV_1=fail
run
expect_old_app
says "could not move the old app aside"
says "Input/output error"
! grep -q "App Management" "$case_dir/out" || fail "it blamed macOS"

update_case "a move that macOS refuses names the setting"
export FAKE_MV_1=refuse
run
expect_old_app
says "Privacy & Security, App Management"

update_case "the second move failing"
export FAKE_MV_2=fail
run
expect_old_app
says "could not move the new app"

update_case "the second move and the way back failing keep the old app and say where it is"
export FAKE_MV_2=fail FAKE_MV_3=fail
run
[ "$status" = 1 ] || fail "the exit status is not 1"
[ ! -e "$app" ] || fail "an app is in place"
kept=$(ls -A "$folder")
[ "$(version_of "$folder/$kept/old.app")" = 0.0.1 ] || fail "the old app was not kept"
says "it is at $folder/$kept/old.app"
[ ! -s "$case_dir/opened" ] || fail "it opened an app that is not in place"

update_case "a second signal during the clean-up"
export FAKE_MV_1=after:INT FAKE_MV_2=after:TERM
run
expect_old_app 130

update_case "a signal during the clean-up after an error"
export FAKE_MV_2=fail FAKE_MV_3=after:TERM
run
expect_old_app

for signal in INT:130 TERM:143 HUP:129; do
  expected=${signal#*:}
  signal=${signal%:*}

  update_case "SIG$signal during the download"
  export FAKE_DOWNLOAD_SIGNAL="$signal"
  run
  expect_old_app "$expected"
  expect_still_running

  update_case "SIG$signal after the app has quit"
  export FAKE_MV_1="before:$signal"
  run
  expect_old_app "$expected"

  update_case "SIG$signal between the two moves"
  export FAKE_MV_1="after:$signal"
  run
  expect_old_app "$expected"
done

echo "install.sh: every test passed"
