#!/bin/sh
# Sets up this Mac for Keyward: lets installed Chromium browsers reach the Passwords helper that
# comes with macOS.
#
# A browser starts a native helper only for the extensions that a host manifest names, and looks
# for user manifests in NativeMessagingHosts inside the data folder it reads (usually its own, or
# Google Chrome's for browsers such as Brave and ego lite). Apple's manifest names only Apple's
# extensions, so this writes keyward.passwords.json, which names Keyward and points at the same
# helper, for every supported browser installed on this Mac. It needs no administrator password and
# installs nothing.
#
# Usage:
#   setup.sh [--user-data-dir DIR] [EXTENSION_ID...]  write the manifest
#   setup.sh [--user-data-dir DIR] --uninstall        remove it
#
# Keyward's Chrome Web Store ID is always included; pass extra EXTENSION_IDs only for unpacked
# builds with a different key. --user-data-dir targets the data folder of a browser started with
# that option instead of scanning installed browsers.

set -eu
set +f
unset GLOBIGNORE

# The host name Keyward connects to; src/lib/providers/apple/helper-port.ts names it as well.
HOST=keyward.passwords
# Keyward's Chrome Web Store ID.
STORE_EXTENSION_ID=cogidagilmngdlihdjjccknibagpjimh
SUPPORT="$HOME/Library/Application Support"

# Supported Chromium browsers under ~/Library/Application Support:
#   data_folder|manifest_folder|fallback
# manifest_folder defaults to data_folder when empty. fallback=own writes into data_folder if
# manifest_folder cannot be created or written (Brave overrides DIR_USER_NATIVE_MESSAGING to
# Google/Chrome on macOS and falls back to its own folder when Google/Chrome is locked).
BROWSERS="Google/Chrome||
Google/Chrome Beta||
Google/Chrome Dev||
Google/Chrome Canary||
Chromium||
BraveSoftware/Brave-Browser|Google/Chrome|own
BraveSoftware/Brave-Browser-Beta|Google/Chrome|own
BraveSoftware/Brave-Origin|Google/Chrome|own
Microsoft Edge||
Microsoft Edge Beta||
Microsoft Edge Dev||
Microsoft Edge Canary||
Vivaldi||
Arc/User Data||
Dia/User Data||
net.imput.helium||
Citro Labs/ego lite|Google/Chrome|
Orion|Google/Chrome|"

fail() {
  echo "Keyward: $*" >&2
  exit 1
}

is_extension_id() {
  case "$1" in
    *[!a-p]*) return 1 ;;
  esac
  [ ${#1} -eq 32 ]
}

# Apple's own manifest says where the helper is; the paths after it are for a Mac without one.
helper_path() {
  for candidate in \
    "$(plutil -extract path raw /Library/Google/Chrome/NativeMessagingHosts/com.apple.passwordmanager.json 2>/dev/null || true)" \
    /System/Cryptexes/App/System/Library/CoreServices/PasswordManagerBrowserExtensionHelper.app/Contents/MacOS/PasswordManagerBrowserExtensionHelper \
    /System/Library/CoreServices/PasswordManagerBrowserExtensionHelper.app/Contents/MacOS/PasswordManagerBrowserExtensionHelper; do
    if [ -n "$candidate" ] && [ -x "$candidate" ]; then
      echo "$candidate"
      return 0
    fi
  done
  return 1
}

# A browser is installed when its data folder exists and does not hold only NativeMessagingHosts
# (which another browser's setup may have created, e.g. Google/Chrome for Brave or ego lite).
browser_installed() {
  [ -d "$1" ] || return 1
  if [ -f "$1/Local State" ] || [ -d "$1/Default" ]; then
    return 0
  fi
  for entry in "$1"/* "$1"/.[!.]*; do
    [ -e "$entry" ] || continue
    case "${entry##*/}" in
      NativeMessagingHosts | .DS_Store) ;;
      *) return 0 ;;
    esac
  done
  [ ! -d "$1/NativeMessagingHosts" ]
}

write_manifest() {
  hosts_dir=$1
  mkdir -p "$hosts_dir"
  printf '{"name":"%s","description":"Lets Keyward reach the Passwords helper that comes with macOS","path":"%s","type":"stdio","allowed_origins":[%s]}\n' \
    "$HOST" "$helper" "$origins" >"$hosts_dir/$HOST.json"
}

user_data_dir=""
uninstall=false
ids="$STORE_EXTENSION_ID"
while [ $# -gt 0 ]; do
  case "$1" in
    --user-data-dir)
      [ $# -ge 2 ] || fail "--user-data-dir needs a folder."
      user_data_dir=$2
      shift 2
      ;;
    --uninstall)
      uninstall=true
      shift
      ;;
    -*) fail "Unknown option: $1" ;;
    *)
      is_extension_id "$1" || fail "Not an extension ID: $1"
      case " $ids " in
        *" $1 "*) ;;
        *) ids="$ids $1" ;;
      esac
      shift
      ;;
  esac
done

origins=""
for id in $ids; do
  origins="$origins${origins:+,}\"chrome-extension://$id/\""
done

case "$(uname -s)" in
  Darwin) ;;
  Linux) fail "Apple offers no Passwords helper for Linux, so there is nothing to set up." ;;
  *) fail "This script sets up macOS only." ;;
esac

if [ "$uninstall" = true ]; then
  if [ -n "$user_data_dir" ]; then
    rm -f "$user_data_dir/NativeMessagingHosts/$HOST.json"
    echo OK
    exit 0
  fi
  while IFS='|' read -r data_folder manifest_folder fallback; do
    [ -n "$data_folder" ] || continue
    rm -f "$SUPPORT/${manifest_folder:-$data_folder}/NativeMessagingHosts/$HOST.json"
    if [ "$fallback" = own ]; then
      rm -f "$SUPPORT/$data_folder/NativeMessagingHosts/$HOST.json"
    fi
  done <<EOF
$BROWSERS
EOF
  echo OK
  exit 0
fi

helper=$(helper_path) ||
  fail "The Passwords helper was not found. It comes with macOS 14 and later."

if [ -n "$user_data_dir" ]; then
  [ -d "$user_data_dir" ] || fail "No browser data was found in $user_data_dir. Is the browser installed and opened once?"
  write_manifest "$user_data_dir/NativeMessagingHosts"
  echo OK
  exit 0
fi

written=0
while IFS='|' read -r data_folder manifest_folder fallback; do
  [ -n "$data_folder" ] || continue
  browser_installed "$SUPPORT/$data_folder" || continue
  target="$SUPPORT/${manifest_folder:-$data_folder}/NativeMessagingHosts"
  if [ "$fallback" = own ] && { ! mkdir -p "$target" 2>/dev/null || [ ! -w "$target" ]; }; then
    target="$SUPPORT/$data_folder/NativeMessagingHosts"
  fi
  write_manifest "$target"
  written=1
done <<EOF
$BROWSERS
EOF

if [ "$written" -eq 0 ]; then
  fail "No supported browser was found in $SUPPORT. Open your browser once, or pass --user-data-dir DIR."
fi
echo OK
