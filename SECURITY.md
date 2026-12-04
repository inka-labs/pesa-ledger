# Security

Pesa Ledger holds someone's finances, so it is built to keep them on their own computer and out of reach of
anything else. This page says what it protects against, what it doesn't, and how to report a problem.

## What it does

**Nothing about your money leaves the computer.**
- There are no accounts, no cloud, and no analytics or telemetry.
- It makes two kinds of request to the internet, and neither carries a figure, a name or a note:
  - **Exchange rates.** It sends your main currency's code, such as `KES`, to open.er-api.com (or, if that's
    unavailable, to the fawazahmed0 exchange-api on jsDelivr).
  - **Update check.** An installed copy asks GitHub once a day for the latest release of inka-labs/pesa-ledger
    (`api.github.com/repos/inka-labs/pesa-ledger/releases/latest`). GitHub sees that the request came from your
    internet connection, nothing else. Turn it off in **Settings → General → Updates**; a copy run from the code
    never checks.

**Only this computer can reach it.**
- The server listens on `127.0.0.1`, so other devices on the network, including the same Wi-Fi, can't connect.
- Requests whose `Host` isn't `127.0.0.1`, `localhost` or `[::1]` are refused. This stops a malicious website from
  pointing its own domain name at your computer to reach the ledger (DNS rebinding).

**Only you, signed in, can use it.**
- Every API request needs a session cookie. The cookie is `HttpOnly` and `SameSite=Strict`, and is set from a sign-in
  link the launcher opens.
- The session token is 32 random bytes and is checked in constant time.
- If the token file is missing, empty or cut short, a new token is made. An empty token is never accepted.

**Other websites can't act on it.**
- A change (anything but reading) must come from the ledger's own page: the same host *and port*. Other sites, and
  other servers on the same computer, are refused.
- The page can't be framed by another site (`frame-ancestors 'none'`, `X-Frame-Options: DENY`), which blocks
  clickjacking.

**Injected code can't run.**
- A strict Content-Security-Policy allows only the app's own scripts. Nothing inline, nothing from elsewhere, no
  plugins.
- If a note or category name ever contained a `<script>`, it would not run.
- React escapes everything it displays.

**Updates are verified before they install.**
- Each release publishes `SHA256SUMS.txt`, the checksum of every zip, and `SHA256SUMS.txt.sig`, an Ed25519
  signature over it made with a key only the maintainer holds. The app carries the matching public key.
- **Update now** downloads the zip, checks the signature with the computer's own OpenSSL, checks the zip against the
  signed checksum, and checks the version inside it. If any check fails, nothing is installed.
- Downloads are taken only from the project's own GitHub release addresses, and the whole ledger is backed up
  (`before-update-<time>.json`) before the installer starts.

**Someone else at the computer can be kept out.**
- **PIN lock** (Settings → General): the ledger asks for a 4–8 digit PIN when it opens and locks itself after 5 to 60
  minutes unused. The server enforces it on every request, not just the page, and each browser has to unlock on its
  own. The PIN is stored only as a scrypt hash, and after 5 wrong tries each further try waits longer (up to 15
  minutes).
- **Hide amounts** (the eye in the header): every amount on screen reads as dots, for sharing your screen. Exports
  and saving still use the real figures.

**Your files are guarded.**
- The data folder (`~/.pesa-ledger`) and every file in it are readable only by your user account on Mac and Linux.
  On Windows, files in your profile folder are private to your account by default.
- Writes are atomic: each save goes to a temporary file, is flushed to disk, then replaces the old one. A crash or a
  full disk never leaves half a file.
- A file that can't be read is never overwritten. It's set aside as `<name>.damaged-<time>` and the page says so.
- A backup of the whole ledger is made before the first change of each day, and before every update.
- Restoring a backup first shows what it would change (figures, budgets, categories, goals), and backups that
  can't be read are marked as damaged.
- Spreadsheets it writes (the Excel workbook and the CSVs) keep notes and names as text, so a note that starts with
  `=` can never run as a formula when the file is opened.

**What goes on disk is checked.**
- Every save is validated against a strict schema. Unknown fields, out-of-range amounts, malformed ids and
  settings that point at groups or types that don't exist are refused, so a bug or a hostile request can't write
  nonsense into your files.

**Dependencies are watched.**
- Python packages are locked to exact versions (`pixi.lock`), and the installer installs exactly those with
  `--frozen`.
- CI checks the locked Python packages with `pip-audit` and the page's packages with `npm audit`, on every push and
  every Monday.
- Dependabot opens pull requests for npm and GitHub Actions updates.
- CI actions are pinned to commits, not tags.

**Downloads can be checked by hand too.**
- Compare a zip with its line in the release's `SHA256SUMS.txt`: on a Mac, `shasum -a 256 Pesa-Ledger-<v>-mac.zip`;
  on Windows, `Get-FileHash Pesa-Ledger-<v>-windows.zip`.
- The installer downloads only pixi (from its GitHub releases, over HTTPS) and the locked packages.

## What it doesn't protect against

- **Someone using your computer account.** Anyone signed in as you can read `~/.pesa-ledger`. The PIN keeps them
  out of the ledger in the browser, but the files themselves aren't encrypted, and deleting `lock.json` removes the
  PIN (that's how a forgotten PIN is reset).
  Use a login password, lock your screen, and turn on disk encryption (FileVault on Mac, BitLocker or Device
  Encryption on Windows), so a lost or stolen laptop doesn't expose your figures.
- **Malware already running as you.** It can read your files whatever any app does.
- **Copies you make.** CSV exports and backups you copy elsewhere (email, USB sticks, cloud drives) are only as
  private as wherever you put them.
- **Unsigned installers.** The installers aren't code-signed with an Apple or Microsoft certificate yet, which is why
  macOS and Windows warn the first time you install by hand. Get the zip only from the project's releases, and
  compare its checksum. (Updates from inside the app check the project's own signature instead.)

## Reporting a problem

Please don't open a public issue for a security problem. Email the maintainer (see the repository's owner) with what
you found and how to reproduce it. You'll get a reply within a week.
