# Packaging: installers for Mac and Windows

For people who don't use a terminal: they unzip, double-click **Install Pesa Ledger**, then open it from
Applications or the Start menu. They don't need pixi, git, Node or a build step. The user-facing guide is
[docs/GETTING_STARTED.md](../docs/GETTING_STARTED.md).

## Make a release

1. Bump the version in `backend/pyproject.toml` and `backend/pesa_ledger/__init__.py`. The installers and the
   Windows *Apps* list show it.
2. Make sure `main` is green in CI. The **Installer** job has already built these zips and installed from them on a
   fresh Mac and Windows machine.
3. Run:

       pixi run release

   It builds the page, then writes, in `packaging/dist/`:
   - `Pesa-Ledger-<version>-mac.zip` and `-windows.zip` (about 1.5 MB each);
   - `SHA256SUMS.txt`, every zip's checksum, and `SHA256SUMS.txt.sig`, the publisher's signature over it.

   Signing needs the release key (below). `python packaging/build_release.py --unsigned` makes a trial build
   without it, which no installed copy will accept as an update.

   It also refreshes `THIRD_PARTY_NOTICES.md`. Commit that if it changed.
4. Optionally, write the release notes in `docs/releases/v<version>.md`. Without them, GitHub writes notes from
   the commits.
5. Tag it and push the tag:

       git tag v<version> && git push origin v<version>

   The **Release** workflow (`.github/workflows/release.yml`) checks the tag matches the version, runs the tests,
   builds and signs the zips (with the `RELEASE_SIGNING_KEY` secret) and publishes them as a GitHub release,
   with `SHA256SUMS.txt` and its signature. Steps 2–3 are then only for checking locally.
6. Installed copies find the release within a day (Settings → General → Updates → Check now finds it at once).

Each zip contains:

| | |
|---|---|
| `Install Pesa Ledger.command` / `.cmd` | the installer to double-click |
| `Uninstall Pesa Ledger.command` | Mac only (on Windows: Settings → Apps) |
| `Read me first.txt` | install steps, including getting past the "unidentified developer" and SmartScreen warnings |
| `Third-party notices.md` | every bundled package and its licence |
| `app/` | the ledger: `backend/` (no tests), `frontend/dist/` (the built page), `pixi.toml`, `pixi.lock`, `docs/`, `packaging/` |

## What the installer does

It needs no administrator rights and only touches the user's own folders:

1. It downloads pixi, at the version the release was built with, into the ledger's folder. It doesn't use or change
   any pixi the user already has.
2. If the ledger is already installed (an update), it stops it. Every change is already saved, so nothing is lost.
3. It copies `app/`, keeping the existing `.pixi` environment so updates are quick (about 15 seconds).
4. It runs `pixi install --frozen`, so the user gets exactly the locked packages.
5. It adds the launcher, opens the ledger, and leaves the uninstaller behind.

| | Mac | Windows |
|---|---|---|
| The ledger's folder | `~/Library/Application Support/Pesa Ledger/` | `%LOCALAPPDATA%\Pesa Ledger\` |
| Launcher | `~/Applications/Pesa Ledger.app` | Start menu + Desktop shortcut |
| Uninstall | `Uninstall Pesa Ledger.command` | Settings → Apps → Pesa Ledger |
| Figures (never touched by installing or updating) | `~/.pesa-ledger/` | `%USERPROFILE%\.pesa-ledger\` |

The launcher runs `python -m pesa_ledger.launch` from the ledger's environment. If the ledger isn't running, that
starts it in the background, logging to `ledger.log`. Then it opens the browser at the sign-in link.

`PESA_LEDGER_UNATTENDED=1` runs the installer with no prompts and restarts the ledger in the background instead of
opening it. CI and the in-app *Update now* use it. `PESA_LEDGER_UPDATE_PROGRESS` names a file the installer writes
each step to, so the ledger that comes back can say where a failed update stopped. Each install's output is kept in
the ledger's folder under `logs/` (the last ten).

An update only reinstalls Python and the packages when `pixi.lock` or the pixi version changed; otherwise it takes
seconds. On a Mac the ledger is started again *before* the launcher in Applications is touched, and the launcher is
rewritten only when it changed, with 30 seconds to do it. (Vina Tsama's 2.1.4 update stayed down because macOS's
malware check held that write for ever.)

## Updating: how people get a new version

From 0.2 on, the app does it (`backend/pesa_ledger/updates.py`, the same design as Vina Tsama's):

1. Once a day an installed copy asks GitHub's releases API for the latest release of `inka-labs/pesa-ledger`
   (one plain GET; nothing about the user is sent). Settings → General → Updates can switch that off.
2. A newer version shows a note at the top of every page. **Update now** saves anything unsaved, then the server
   downloads this computer's zip, checks `SHA256SUMS.txt.sig` against the public key in `signing.py`, checks the
   zip against `SHA256SUMS.txt`, checks the app inside really is that version, backs the ledger up
   (`backups/before-update-*.json`), and starts the installer unattended. The page shows the stages and reloads
   when the new version answers.
3. Only a copy an installer made updates itself; one run from a source folder only reports what's available.

0.1.0 has no updater, so people on it install 0.2 by hand once, the same way as before. Their figures live in
`.pesa-ledger`, outside the app, so nothing is lost.

**If the repository ever moves**, add its new name to `updates._ours` in a release *before* moving it, or the copies
already out there refuse the new download addresses (Vina Tsama's 2.2 copies had to update by hand for this).

### The release signing key

An Ed25519 key. The public half is in `backend/pesa_ledger/signing.py`; the private half is kept

- on the publisher's computer at `~/.config/pesa-ledger-release/signing-key.pem` (or wherever
  `PESA_LEDGER_SIGNING_KEY` points), for local builds, and
- as the repository secret `RELEASE_SIGNING_KEY` (the PEM file's text), for the **Release** workflow.

Back it up somewhere safe (a password manager). If it's lost, make a new pair
(`openssl genpkey -algorithm ed25519 -out key.pem`, then `openssl pkey -in key.pem -pubout` into `signing.py`);
copies already installed then refuse updates until one is installed by hand. If it's stolen, do the same at once.

### Trying an update before publishing it

Serve a signed build and a `latest.json` (GitHub's release answer: `tag_name`, `assets` with `name` and
`browser_download_url`) from `http://127.0.0.1:<port>/`, and start an installed test copy with
`PESA_LEDGER_RELEASES_API=http://127.0.0.1:<port>/latest.json`. Only addresses on this computer are allowed then.

## Testing a build without touching your own ledger

    pixi run release
    ditto -x -k packaging/dist/Pesa-Ledger-<v>-mac.zip /tmp/try
    env HOME=/tmp/try/home PESA_LEDGER_PORT=8799 PESA_LEDGER_UNATTENDED=1 "/tmp/try/Pesa Ledger <v>/Install Pesa Ledger.command"

`HOME` keeps it in `/tmp/try/home`, and `PESA_LEDGER_PORT` runs it beside your own ledger on 8768. The token is in
`/tmp/try/home/.pesa-ledger/session_token`, and you sign in at `http://127.0.0.1:8799/auth?token=<it>`. On Windows,
CI's **Installer** job is the test.

## Not signed (yet)

The installers aren't code-signed. The first time, macOS asks people to right-click → Open (or Privacy & Security →
Open Anyway), and Windows shows SmartScreen's "More info → Run anyway". `Read me first.txt` explains both. Signing
needs an Apple Developer account ($99 a year, plus notarisation) and a Windows code-signing certificate.

## Files here

- `build_release.py`: builds the zips. It fills `__APP_VERSION__` and `__PIXI_VERSION__` into the scripts.
- `notices.py`: writes `THIRD_PARTY_NOTICES.md`.
- `mac/install.command`, `mac/uninstall.command`, `mac/icon.icns`.
- `windows/install.cmd` runs `windows/install.ps1`. Also `windows/uninstall.ps1` and `windows/icon.ico`. Keep the
  `.ps1` files ASCII-only, because Windows PowerShell 5.1 misreads UTF-8 without a BOM.
- `icon.svg`: the source of both icons, the same as the page's favicon.
