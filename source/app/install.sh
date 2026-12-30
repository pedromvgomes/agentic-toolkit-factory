#!/bin/sh
# Installs or updates Factory.app, the Factory's Mac app, in $HOME/Applications, which it creates, or
# in the folder that FACTORY_APP_FOLDER names, which must exist. It needs no administrator.
#
#   curl -fsSL https://raw.githubusercontent.com/pedromvgomes/agentic-toolkit-factory/main/source/app/install.sh | sh
#   sh install.sh <folder>     installs the build in <folder> instead of downloading a release
#
# A release is installed only when the release key signed its checksums.txt for that version. A build
# in a folder needs no signature: whoever runs the script names the folder, and so vouches for it.
# A release never replaces an app of a higher version, whereas a build in a folder replaces any app.
#
# The script runs from `main`, whatever the age of the release it installs, so the names of the
# release's three files never change. Every command is in a function and the last line calls the first
# one, so a download cut short runs nothing. It is plain sh with what macOS ships.

warn() { echo "install: $*" >&2; }

die() {
  warn "$*"
  exit 1
}

# Prints the ids of this user's processes that run the installed app, and fails when it cannot tell.
# A process runs it when its path is Factory.app's executable in the install folder. That folder
# exists whatever has become of the bundle, and it is compared as a file, so any spelling of it
# matches: through a link, or in another case on a volume that ignores case. A relative path is left
# out, because it would be read from this script's current folder, not from the process's.
app_pids() {
  processes=$(ps -ww -x -U "$(id -u)" -o pid= -o command=) || die "could not list the processes"
  program=/Factory.app/Contents/MacOS/factory-app
  while read -r pid command; do
    case $command in /*) ;; *) continue ;; esac
    parent=${command%%"$program"*}
    case $command in
      "$parent$program" | "$parent$program "*)
        if [ "$parent/" -ef "$folder" ]; then echo "$pid"; fi
        ;;
    esac
  done <<END
$processes
END
}

# Returns 0 once the app has ended, 1 when it still runs after 15 seconds, and 2 when it cannot tell.
wait_for_app_to_end() {
  deadline=$(($(date +%s) + 15))
  while :; do
    pids=$(app_pids) || return 2
    [ -n "$pids" ] || return 0
    [ "$(date +%s)" -lt "$deadline" ] || return 1
    sleep 0.2
  done
}

# Prints the highest version among the releases tagged source/app/vX.Y.Z, or nothing. A quote inside
# a JSON string is escaped, so the text of a release's notes never matches as a tag.
latest_version() {
  page=1
  versions=
  while :; do
    releases=$(curl -fsSL --proto '=https' \
      "https://api.github.com/repos/$repository/releases?per_page=100&page=$page") ||
      die "GitHub did not answer"
    # A page past the last one holds no release.
    tags=$(printf '%s\n' "$releases" | grep -o '"tag_name"[[:space:]]*:[[:space:]]*"[^"]*"') || break
    versions="$versions
$(printf '%s\n' "$tags" | sed -n 's|.*"source/app/v\([0-9][0-9]*\.[0-9][0-9]*\.[0-9][0-9]*\)"$|\1|p')"
    page=$((page + 1))
  done
  printf '%s\n' "$versions" | sed '/^$/d' | sort -t. -k1,1n -k2,2n -k3,3n | tail -n 1
}

# Prints the version in the Info.plist of the app at $1, and fails when it cannot read the file.
app_version() {
  sed -n '/<key>CFBundleShortVersionString<\/key>/{
n
s/.*<string>\(.*\)<\/string>.*/\1/p
}' "$1/Contents/Info.plist" 2>/dev/null
}

# Ends the script when the installed app has a higher X.Y.Z version than the release's, $version:
# deleting a release must not put an older one back. An app with no such version is replaced.
refuse_downgrade() {
  installed=$(app_version "$app") || return 0
  printf '%s\n' "$installed" | grep -qx '[0-9][0-9]*\.[0-9][0-9]*\.[0-9][0-9]*' || return 0
  [ "$installed" != "$version" ] || return 0
  highest=$(printf '%s\n' "$installed" "$version" | sort -t. -k1,1n -k2,2n -k3,3n | tail -n 1)
  [ "$highest" != "$installed" ] ||
    die "Factory $installed is installed, and the highest release, $version, is older: to go back to it on purpose, remove $app and run this again"
}

# Downloads $1 to the file $2 in the work folder.
download() {
  curl -fsSL --proto '=https' -o "$work/$2" "$1" || die "could not download $1"
}

# Ends the script unless the release key signed checksums.txt for this version. The trusted comment is
# signed too and names the release's tag, so an old build and its signature, published again under a
# higher version, are refused.
check_signature() {
  download "$from/checksums.txt.minisig" checksums.txt.minisig
  download "$minisign_url" minisign.zip
  actual=$(shasum -a 256 "$work/minisign.zip")
  [ "${actual%% *}" = "$minisign_sha256" ] || die "the checksum of ${minisign_url##*/} is not the pinned one"
  unzip -q "$work/minisign.zip" minisign -d "$work" || die "could not unpack ${minisign_url##*/}"
  signed_tag=$("$work/minisign" -V -Q -P "$public_key" -m "$work/checksums.txt" \
    -x "$work/checksums.txt.minisig") || die "the signature of checksums.txt does not verify"
  [ "$signed_tag" = "source/app/v$version" ] ||
    die "checksums.txt is signed for $signed_tag, not for source/app/v$version"
}

# Renames $1 to $2, and says why when it cannot.
move() {
  mv "$1" "$2" 2>"$work/mv-error" && return
  cat "$work/mv-error" >&2
  if grep -q 'Operation not permitted' "$work/mv-error"; then
    warn "macOS refused it: allow this terminal in System Settings, Privacy & Security, App Management"
  fi
  return 1
}

# Runs however the script ends. It reads from the disk where the two apps are, so it holds wherever
# an interrupt falls, and it ignores a further signal, so it runs to its end.
clean_up() {
  trap '' INT TERM HUP
  set +e
  if [ -n "$work" ]; then
    if [ ! -e "$app" ] && [ -e "$work/old.app" ] && ! mv "$work/old.app" "$app"; then
      warn "could not put the old app back, it is at $work/old.app"
    else
      rm -rf "$work"
    fi
  fi
  if [ "$reopen" = 1 ] && [ -e "$app" ]; then
    # `open` on an app that is still ending does not start it again.
    wait_for_app_to_end || warn "could not see the app end, open it yourself if it is closed"
    open "$app" || warn "could not open $app"
  fi
  [ -z "$lock" ] || rmdir "$lock"
}

main() {
  set -eu
  # The key line of the release key's public half, which source/app/README.md says how to make.
  # toleo-ship.yml reads it from this line. While it is empty, no release can be signed or installed.
  public_key="RWSH/s0j2rmkDvC+vZjPFOzMk7tPI8Nmf6v3wWMuO+1aOPXnL9qRc1Nf"
  minisign_url=https://github.com/jedisct1/minisign/releases/download/0.12/minisign-0.12-macos.zip
  minisign_sha256=89000b19535765f9cffc65a65d64a820f433ef6db8020667f7570e06bf6aac63
  repository=pedromvgomes/agentic-toolkit-factory
  archive=factory-app_darwin_arm64.tar.gz
  folder=${FACTORY_APP_FOLDER:-$HOME/Applications}
  work=
  lock=
  # 1 from when the script asks a running app to quit until it has opened it again.
  reopen=0

  [ "$(uname -s)" = Darwin ] || die "the app needs macOS"
  [ "$(uname -m)" = arm64 ] || die "the app needs a Mac with Apple silicon"
  [ -n "${FACTORY_APP_FOLDER:-}" ] || mkdir -p "$folder"
  [ -d "$folder" ] && [ -w "$folder" ] || die "$folder is not a folder you can write to"
  app=$folder/Factory.app

  if [ $# = 0 ]; then
    [ -n "$public_key" ] ||
      die "this script holds no public key to check a release with, so it installs only a build in a folder"
    version=$(latest_version)
    [ -n "$version" ] || die "no release of the app was found"
    refuse_downgrade
    from=https://github.com/$repository/releases/download/source%2Fapp%2Fv$version
  else
    from=$1
  fi

  trap clean_up EXIT
  # One run at a time swaps the app: two would move one app inside the other. No signal is taken
  # until the lock is named, so no interrupt leaves it behind.
  trap '' INT TERM HUP
  mkdir "$folder/.factory-install.lock" ||
    die "another install is running: if none is, remove $folder/.factory-install.lock and run this again"
  lock=$folder/.factory-install.lock
  trap 'trap "" INT TERM HUP; exit 129' HUP
  trap 'trap "" INT TERM HUP; exit 130' INT
  trap 'trap "" INT TERM HUP; exit 143' TERM

  # The name is set before the folder exists, so that no interrupt leaves the folder behind.
  [ ! -e "$folder/.factory-install.$$" ] || die "$folder/.factory-install.$$ is in the way"
  work=$folder/.factory-install.$$
  mkdir "$work" "$work/new"

  for file in "$archive" checksums.txt; do
    if [ $# = 0 ]; then
      download "$from/$file" "$file"
    else
      cp "$from/$file" "$work/$file" || die "could not copy $from/$file"
    fi
  done

  if [ $# = 0 ]; then check_signature; fi

  expected=$(awk -v name="$archive" '$2 == name || $2 == "*" name { print $1; exit }' "$work/checksums.txt")
  [ -n "$expected" ] || die "checksums.txt does not list $archive"
  actual=$(shasum -a 256 "$work/$archive")
  [ "${actual%% *}" = "$expected" ] || die "the checksum of $archive does not match checksums.txt"
  tar -xzf "$work/$archive" -C "$work/new" || die "could not unpack $archive"
  [ -d "$work/new/Factory.app" ] || die "$archive holds no Factory.app"
  codesign --verify --deep --strict "$work/new/Factory.app" || die "codesign did not verify Factory.app"

  pids=$(app_pids)
  if [ -n "$pids" ]; then
    reopen=1
    for pid in $pids; do
      kill "$pid" 2>/dev/null || :
    done
    ended=0
    wait_for_app_to_end || ended=$?
    case $ended in
      0) ;;
      1)
        reopen=0
        die "the app did not quit, quit it and run this again"
        ;;
      *) die "could not tell whether the app has quit, so nothing was replaced" ;;
    esac
  fi

  if [ -e "$app" ]; then
    move "$app" "$work/old.app" || die "could not move the old app aside"
  fi
  move "$work/new/Factory.app" "$app" || die "could not move the new app into $folder"

  if [ "$reopen" = 1 ]; then
    open "$app" || warn "could not open $app, open it yourself"
    reopen=0
  fi
  installed=$(app_version "$app") || installed=
  echo "Factory${installed:+ $installed} is installed in $folder"
}

main "$@"
