#!/bin/bash
# Installs, or updates, Pesa Ledger for this Mac user. Double-click it (first time: right-click > Open).
#
#   ~/Library/Application Support/Pesa Ledger/   app/ (the ledger and its environment), bin/pixi, logs/
#   ~/Applications/Pesa Ledger.app               opens the ledger (starts it if needed, signs you in)
#   ~/.pesa-ledger/                              your figures, settings and backups (never touched here)
#
# No administrator password; nothing outside your home folder is touched. Built by packaging/build_release.py.
# PESA_LEDGER_UNATTENDED=1: no prompts, and the ledger is started again in the background, not opened (what an
# update the app started runs). PESA_LEDGER_UPDATE_PROGRESS: a file to note each step in, for the app that
# comes after this one (the app that asked is stopped meanwhile).
set -euo pipefail

PIXI_VERSION="__PIXI_VERSION__"
APP_VERSION="__APP_VERSION__"
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$HOME/Library/Application Support/Pesa Ledger"
APP="$HOME/Applications/Pesa Ledger.app"
PY="$ROOT/app/.pixi/envs/default/bin/python"
UNATTENDED="${PESA_LEDGER_UNATTENDED:-}"
PROGRESS="${PESA_LEDGER_UPDATE_PROGRESS:-}"

finish() {
  [ -n "$UNATTENDED" ] && return 0
  echo
  read -n1 -rsp "Press any key to close this window." || true
  echo
}
start_again() {  # the ledger back as it was, if it can be (a failed update must not leave it stopped)
  [ -x "$PY" ] && (cd "$ROOT/app" && "$PY" -m pesa_ledger.launch --no-browser >/dev/null 2>&1) || true
}
fail() {
  echo
  [ -z "${STEP_NAME:-}" ] || echo "  (stopped during: $STEP_NAME, after $((SECONDS - STEP_AT))s)"
  echo "✗ $1"
  echo
  echo "  Your figures weren't touched: they're in ~/.pesa-ledger."
  [ -n "$UNATTENDED" ] && start_again
  [ -z "$PROGRESS" ] || echo "failed: $1" >> "$PROGRESS" 2>/dev/null || true
  finish
  exit 1
}
trap 'fail "The installation stopped (see the messages above). Check your internet connection and try again."' ERR

[ -n "$UNATTENDED" ] || clear 2>/dev/null || true
mkdir -p "$ROOT/bin"

# Everything this window says is also kept in logs/ (the last ten installs), so how an install or an update
# went can be looked at afterwards.
LOGS="$ROOT/logs"
mkdir -p "$LOGS"
LOG="$LOGS/install-$(date +%Y%m%d-%H%M%S).log"
: > "$LOG"
exec > >(tee -a "$LOG") 2>&1
{ ls -t "$LOGS"/install-*.log 2>/dev/null || true; } | tail -n +11 | while read -r old; do rm -f "$old"; done
# step "Name": a new step starts. The log gets the time, an update's progress file gets the name, and how long
# each step took is listed at the end.
STEP_NAME=""; STEP_AT=$SECONDS; STEP_TIMES=""
step() {
  [ -z "$STEP_NAME" ] || STEP_TIMES="$STEP_TIMES$STEP_NAME: $((SECONDS - STEP_AT))s, "
  STEP_NAME="$1"; STEP_AT=$SECONDS
  [ -z "$1" ] && return 0
  echo "[$(date +%H:%M:%S)] $1" >> "$LOG" 2>/dev/null || true
  [ -z "$PROGRESS" ] || echo "$1" >> "$PROGRESS" 2>/dev/null || true
}

echo "Pesa Ledger $APP_VERSION ($(date))"
echo "──────────────────────────────"
[ -f "$HERE/app/pixi.toml" ] || fail "Open this from the unzipped Pesa Ledger folder (its app folder is missing)."

# 1. pixi: installs Python and the packages the ledger uses, inside its own folder.
step "Getting ready"
if [ "$("$ROOT/bin/pixi" --version 2>/dev/null || true)" != "pixi $PIXI_VERSION" ]; then
  case "$(uname -m)" in
    arm64) TARGET=aarch64-apple-darwin ;;
    *) TARGET=x86_64-apple-darwin ;;
  esac
  echo "→ Downloading pixi $PIXI_VERSION (it installs Python and the packages the ledger uses)…"
  curl -fsSL --proto '=https' --tlsv1.2 "https://github.com/prefix-dev/pixi/releases/download/v$PIXI_VERSION/pixi-$TARGET.tar.gz" | tar -xz -C "$ROOT/bin" pixi
  chmod +x "$ROOT/bin/pixi"
fi

# 2. An update: stop the ledger that's running (it saves as it goes, so nothing is lost). It quits cleanly,
#    so the copy that starts at login (launchd, KeepAlive only after a crash) isn't brought back meanwhile.
step "Stopping the ledger"
if [ -x "$PY" ]; then
  (cd "$ROOT/app" && "$PY" -m pesa_ledger.launch --stop) || true
fi

# 3. The ledger's files (its environment, .pixi, is kept so an update is quick).
step "Copying"
echo "→ Copying Pesa Ledger…"
mkdir -p "$ROOT/app"
if ! rsync -a --delete --exclude "/.pixi/" "$HERE/app/" "$ROOT/app/"; then
  start_again
  fail "Pesa Ledger's files could not be copied into place. Try again (macOS may need to let this window read the folder it's in)."
fi

# 4. Its own Python and packages, exactly as locked. Skipped when nothing about them changed (the same
#    pixi.lock and pixi as the last install that finished, and the Python is there): the slowest step.
step "Packages"
if [ -x "$PY" ] && cmp -s "$ROOT/app/pixi.lock" "$ROOT/installed.lock" && [ "$(cat "$ROOT/installed.pixi" 2>/dev/null)" = "$PIXI_VERSION" ]; then
  echo "→ Python and the packages are already the right ones."
else
  echo "→ Installing Python and the packages (a few minutes the first time)…"
  rm -f "$ROOT/installed.lock"
  "$ROOT/bin/pixi" install --manifest-path "$ROOT/app/pixi.toml" --frozen
  cp "$ROOT/app/pixi.lock" "$ROOT/installed.lock"
  echo "$PIXI_VERSION" > "$ROOT/installed.pixi"
fi

# 5. Start it. Before the icon below, on purpose: nothing after this line may leave an update with the ledger
#    stopped. (Vina Tsama's 2.1.4 update did: macOS held the write of the icon's program file for a malware
#    check that never ended, the installer waited for ever, and the app stayed down.)
step "Starting"
echo "→ Starting Pesa Ledger…"
(cd "$ROOT/app" && "$PY" -m pesa_ledger.launch --no-browser) >/dev/null || true

# 6. The app you open it with. Built beside the ledger's files and put in place only when it differs from the
#    one already there (it has no version in it, so an update normally leaves it alone). The whole step gets
#    30 seconds; if macOS is still holding it then, the install carries on without it.
make_launcher() {
  BUILD="$ROOT/launcher.build/Pesa Ledger.app"
  rm -rf "$ROOT/launcher.build"
  mkdir -p "$BUILD/Contents/MacOS" "$BUILD/Contents/Resources"
  cp "$ROOT/app/packaging/mac/icon.icns" "$BUILD/Contents/Resources/icon.icns"
  cat > "$BUILD/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>Pesa Ledger</string>
  <key>CFBundleDisplayName</key><string>Pesa Ledger</string>
  <key>CFBundleIdentifier</key><string>app.pesaledger.desktop.launcher</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleExecutable</key><string>PesaLedger</string>
  <key>CFBundleIconFile</key><string>icon</string>
  <key>LSUIElement</key><true/>
</dict>
</plist>
PLIST
  cat > "$BUILD/Contents/MacOS/PesaLedger" <<LAUNCH
#!/bin/bash
# Opens Pesa Ledger: starts it in the background if needed, then opens it in your browser. If its Python went
# missing (an interrupted update, a clean-up tool), it's reinstalled first, so opening the ledger always works.
if [ ! -x "$PY" ]; then
  osascript -e 'display notification "Finishing the installation (a few minutes)…" with title "Pesa Ledger"' || true
  "$ROOT/bin/pixi" install --manifest-path "$ROOT/app/pixi.toml" --frozen >> "\$HOME/Library/Logs/pesa-ledger-install.log" 2>&1
fi
cd "$ROOT/app" && exec "$PY" -m pesa_ledger.launch
LAUNCH
  chmod +x "$BUILD/Contents/MacOS/PesaLedger"
  if [ -x "$APP/Contents/MacOS/PesaLedger" ] && diff -rq "$BUILD" "$APP" >/dev/null 2>&1; then
    rm -rf "$ROOT/launcher.build"   # the same launcher is already there
    return 0
  fi
  mkdir -p "$(dirname "$APP")"
  rm -rf "$APP"
  mv "$BUILD" "$APP"
  rm -rf "$ROOT/launcher.build"
  touch "$APP"
}
stop_tree() {  # a process and everything it started
  local child
  for child in $(pgrep -P "$1" 2>/dev/null); do stop_tree "$child"; done
  kill "$1" 2>/dev/null || true
}
step "Launcher"
echo "→ Adding Pesa Ledger to your Applications…"
( set +e; trap - ERR; make_launcher ) &
MAKER=$!
for _ in $(seq 1 60); do kill -0 "$MAKER" 2>/dev/null || break; sleep 0.5; done
if kill -0 "$MAKER" 2>/dev/null; then
  stop_tree "$MAKER"   # whatever it was waiting on goes too, so nothing is left hanging behind
  echo "  macOS is still checking the Pesa Ledger launcher, so it was left as it was."
fi
wait "$MAKER" 2>/dev/null || true
if [ ! -s "$APP/Contents/MacOS/PesaLedger" ]; then
  echo "  The launcher in Applications could not be added. Pesa Ledger itself is installed and running;"
  echo "  run this installer again later for the launcher."
fi

# 7. The uninstaller, next to the ledger.
cp "$ROOT/app/packaging/mac/uninstall.command" "$ROOT/Uninstall Pesa Ledger.command"
chmod +x "$ROOT/Uninstall Pesa Ledger.command"

trap - ERR
step "Finishing"
echo
if [ -n "$UNATTENDED" ]; then
  echo "✓ Pesa Ledger $APP_VERSION is installed and running."
else
  echo "✓ Pesa Ledger $APP_VERSION is installed. Opening it in your browser…"
  echo "  Next time, open Pesa Ledger from Applications (or Spotlight: ⌘ Space, type Pesa)."
  open "$APP" || (cd "$ROOT/app" && "$PY" -m pesa_ledger.launch) || true
fi
step ""
echo "  How long each step took: ${STEP_TIMES%, }"
[ -z "$PROGRESS" ] || echo "done" >> "$PROGRESS" 2>/dev/null || true
sleep 1
finish
