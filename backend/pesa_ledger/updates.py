"""Finding and installing newer versions of Pesa Ledger.

Once a day an installed copy asks the public repository for its latest release; if it is newer, the page says
so, and "Update now" downloads the installer for this computer, checks the publisher's signature and the
download's checksum, backs the ledger up, and runs the installer the way a person would, without its questions.
The installer stops this server, replaces the app's files and starts it again; the figures (~/.pesa-ledger) are
never touched.

Nothing about your money is sent anywhere: the check is one plain GET of a public address.

Only a copy put there by an installer updates itself. One run from a source folder (a developer's) reports
what is available and leaves the files alone.
"""

import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import urllib.request
import zipfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

from . import __version__, brand, ledger, signing
from .core.store import home, write_text_private

RELEASES = "inka-labs/pesa-ledger"
# PESA_LEDGER_RELEASES_API points the check elsewhere (the tests, and trying an update before publishing it)
LATEST_URL = f"https://api.github.com/repos/{RELEASES}/releases/latest"
SUMS = "SHA256SUMS.txt"
SIGNATURE = "SHA256SUMS.txt.sig"  # the publisher's signature over SUMS (signing.py)
EVERY = timedelta(hours=24)
# Seconds between the backup and starting the installer, which stops this server within a second or two:
# without it the page, which asks twice a second, can miss how the backup ended.
PAUSE_BEFORE_INSTALL = 1.0
APP_DIR = Path(__file__).resolve().parents[2]  # the app folder: backend/pesa_ledger/updates.py -> app/
SYSTEM = "windows" if os.name == "nt" else "mac" if sys.platform == "darwin" else "linux"
CHUNK = 1024 * 1024

_lock = threading.Lock()
# An update goes through these stages, in order, each with a fixed share of one progress bar, so the bar only
# moves forward. "install" and "restart" happen while this server is stopped (the installer has replaced it),
# so the page works those out by itself from /api/version; the shares are here so both sides agree.
STAGES = ("download", "verify", "backup", "install", "restart")
SHARES = {"download": (0, 45), "verify": (45, 52), "backup": (52, 60), "install": (60, 95), "restart": (95, 100)}

# state: idle | downloading (this server is still doing its part: download, verify, backup) | installing (the
# installer has been started and is about to stop this server) | failed (at `stage`, with `error`)
IDLE = {"state": "idle", "stage": None, "stage_percent": None, "percent": 0, "version": None, "error": None,
        "started_at": None, "backup": None}
_job = dict(IDLE)


class UpdateError(Exception):
    """Something a person can read: why the check or the update didn't happen."""


def latest_url() -> str:
    return os.environ.get("PESA_LEDGER_RELEASES_API") or LATEST_URL


def installed() -> bool:
    """True for a copy an installer made (app/ beside the bin/ holding its pixi), not a source checkout."""
    return APP_DIR.name == "app" and (APP_DIR.parent / "bin").is_dir() and not (APP_DIR / ".git").exists()


def folder() -> Path:
    path = home() / "updates"
    path.mkdir(parents=True, exist_ok=True)
    return path


def number(version: str) -> tuple[int, ...]:
    """"v0.10.1" -> (0, 10, 1), so 0.10 is newer than 0.9. Anything that isn't a version sorts oldest."""
    found = re.fullmatch(r"v?(\d+(?:\.\d+)*)", version.strip())
    return tuple(int(part) for part in found.group(1).split(".")) if found else ()


def _note(**fields) -> None:
    """One line in updates/update.log: what an update did, for whoever has to work out why one failed."""
    line = json.dumps({"at": datetime.now(timezone.utc).isoformat(timespec="seconds"), **fields}, default=str)
    try:
        with open(folder() / "update.log", "a", encoding="utf-8") as log:
            log.write(line + "\n")
    except OSError:
        pass


# Preferences ------------------------------------------------------------------------------------

def prefs() -> dict:
    try:
        saved = json.loads((folder() / "prefs.json").read_text())
    except (OSError, ValueError):
        saved = {}
    return {"check": saved.get("check", True) is not False}


def set_prefs(check: bool) -> dict:
    write_text_private(folder() / "prefs.json", json.dumps({"check": bool(check)}))
    return prefs()


# Asking for the latest release ----------------------------------------------------------------

def _allowed(url: str) -> bool:
    """Downloads come over https from GitHub (where the releases are, and where its own redirects lead); plain
    http only from this computer, when the check was pointed there to try an update before publishing it."""
    if os.environ.get("PESA_LEDGER_RELEASES_API"):
        return url.startswith("https://") or url.startswith(("http://127.0.0.1:", "http://127.0.0.1/"))
    return url.startswith(("https://api.github.com/", "https://github.com/", "https://objects.githubusercontent.com/",
                           "https://release-assets.githubusercontent.com/"))


def _ours(url: str | None) -> str | None:
    """A file of this release, or None: the release's answer names its own download addresses, and an address
    anywhere else is not followed. GitHub writes owner and repository in any case, so they're compared without
    it. (Vina Tsama's lesson: if the repository ever moves, add its new name here BEFORE moving it, or the
    copies already out there refuse the new addresses and must update by hand once.)"""
    if not url:
        return None
    if os.environ.get("PESA_LEDGER_RELEASES_API"):
        return url if _allowed(url) else None
    found = re.match(r"https://github\.com/([^/]+/[^/]+)/releases/download/", url)
    return url if found and found.group(1).lower() == RELEASES.lower() else None


def _get(url: str, timeout: float = 15):
    if not _allowed(url):
        raise UpdateError("The update's address isn't one this app downloads from.")
    request = urllib.request.Request(url, headers={"User-Agent": f"{brand.SLUG}-updater", "Accept": "application/vnd.github+json"})
    return urllib.request.urlopen(request, timeout=timeout)


def _saved() -> dict:
    try:
        return json.loads((folder() / "latest.json").read_text())
    except (OSError, ValueError):
        return {}


def _save(found: dict) -> None:
    write_text_private(folder() / "latest.json", json.dumps(found))


def installer_name(version: str) -> str:
    """What the release build calls this computer's installer for `version` (packaging/build_release.py)."""
    return f"Pesa-Ledger-{version}-{SYSTEM}.zip"


def check() -> dict:
    """Ask for the latest release and remember the answer (also when it failed, so it isn't asked again at once)."""
    now = datetime.now(timezone.utc).isoformat(timespec="seconds")
    try:
        with _get(latest_url()) as resp:
            release = json.load(resp)
        assets = {a["name"]: a["browser_download_url"] for a in release.get("assets", [])}
        version = str(release.get("tag_name", "")).lstrip("v")
        if not number(version):
            raise UpdateError("The latest release has no version number.")
        # The installer for a version has one name, and that name is in the signed list of checksums. So a
        # release can't offer another version's (older, signed) installer under a newer number.
        zip_name = installer_name(version) if installer_name(version) in assets else None
        found = {"checked_at": now, "error": None, "version": version, "notes": release.get("body") or "",
                 "published_at": release.get("published_at"), "page": release.get("html_url"),
                 "zip": _ours(assets.get(zip_name)) if zip_name else None, "zip_name": zip_name,
                 "sums": _ours(assets.get(SUMS)), "signature": _ours(assets.get(SIGNATURE))}
    except UpdateError as e:
        found = {**_saved(), "checked_at": now, "error": str(e)}
    except Exception:  # no internet, GitHub busy, an answer that isn't a release: say so and try again tomorrow
        found = {**_saved(), "checked_at": now, "error": "Couldn't check for updates. Is this computer online?"}
    _save(found)
    return found


def due() -> bool:
    """True when the last check is over a day old (or there was none)."""
    try:
        return datetime.now(timezone.utc) - datetime.fromisoformat(_saved()["checked_at"]) >= EVERY
    except (KeyError, ValueError, TypeError):
        return True


def check_if_due() -> bool:
    """One pass of the background check: an installed copy with checks on asks once a day. True if it asked."""
    if prefs()["check"] and installed() and due():
        check()
        return True
    return False


def daily(stop: threading.Event, every: float = 3600) -> None:
    """Run check_if_due every hour until `stop` is set. Run in a thread by __main__."""
    while not stop.is_set():
        try:
            check_if_due()
        except Exception as e:  # never let the check take the server down
            _note(check_failed=e)
        stop.wait(every)


def _last_attempt() -> dict | None:
    """The last "Update now" here: {version, from, at}, plus `step`, how far its installer said it got (the
    installer writes each step it starts to updates/progress, for the server that comes after it)."""
    try:
        attempt = json.loads((folder() / "attempt.json").read_text())
    except (OSError, ValueError):
        return None
    try:
        attempt["step"] = (folder() / "progress").read_text().strip().splitlines()[-1][:80]
    except (OSError, IndexError):
        attempt["step"] = None
    return attempt


def status() -> dict:
    """What the page shows: this version, the newest one known, and how an update in progress is doing."""
    found = _saved()
    newer = bool(found.get("version")) and number(found["version"]) > number(__version__)
    with _lock:
        job = dict(_job)
    last = _last_attempt()
    return {
        "current": __version__, "installed": installed(), "system": SYSTEM, "check": prefs()["check"],
        "checked_at": found.get("checked_at"), "error": found.get("error"),
        "latest": {"version": found["version"], "notes": found.get("notes", ""), "published_at": found.get("published_at"),
                   "page": found.get("page")} if found.get("version") else None,
        "available": newer,
        # an update is there but not for this kind of computer, or without the checksums that prove it arrived
        # whole and the signature that proves who published it
        "can_install": newer and installed() and bool(found.get("zip")) and bool(found.get("sums"))
                       and bool(found.get("signature")),
        "job": job, "stages": [{"key": key, "from": SHARES[key][0], "to": SHARES[key][1]} for key in STAGES],
        # the last "Update now" on this computer did not end on the version it was for: say so once it restarts
        "failed_attempt": last if last and number(last["version"]) > number(__version__) and job["state"] == "idle" else None,
    }


# Installing ---------------------------------------------------------------------------------------

def _overall(stage: str, stage_percent: int | None) -> int:
    """Where the one bar stands: the stage's share of it, filled as far as the stage has got."""
    start, end = SHARES[stage]
    return start + int((end - start) * min(100, max(0, stage_percent or 0)) / 100)


def _set(**changes) -> None:
    with _lock:
        _job.update(changes)


def _stage(stage: str, stage_percent: int | None = None) -> None:
    """Move to `stage` (or further along it). The overall percent never goes back."""
    with _lock:
        _job.update(stage=stage, stage_percent=stage_percent,
                    percent=max(_job["percent"], _overall(stage, stage_percent)))


def _download(url: str, target: Path) -> None:
    """Save `url` to `target`, reporting how far it is as the "download" stage."""
    with _get(url, timeout=60) as resp, open(target, "wb") as out:
        total = int(resp.headers.get("Content-Length") or 0)
        done = 0
        while chunk := resp.read(CHUNK):
            out.write(chunk)
            done += len(chunk)
            if total:
                _stage("download", int(100 * done / total))


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as f:
        while chunk := f.read(CHUNK):
            digest.update(chunk)
    return digest.hexdigest()


def _unzip(zip_path: Path, into: Path) -> Path:
    """Unpack the installer zip; returns its one top folder. Refuses a zip that writes outside `into`."""
    shutil.rmtree(into, ignore_errors=True)
    into.mkdir(parents=True)
    with zipfile.ZipFile(zip_path) as zf:
        for info in zf.infolist():
            target = (into / info.filename).resolve()
            if into.resolve() not in target.parents and target != into.resolve():
                raise UpdateError(f"The download isn't a {brand.NAME} installer.")
            zf.extract(info, into)
            if not info.is_dir() and (info.external_attr >> 16) & 0o111:
                target.chmod(0o755)  # zipfile drops the "can be run" mark the installer scripts need
    tops = [p for p in into.iterdir() if p.is_dir()]
    if len(tops) != 1 or not (tops[0] / "app" / "pixi.toml").is_file():
        raise UpdateError(f"The download isn't a {brand.NAME} installer.")
    return tops[0]


def version_inside(top: Path) -> str:
    """The version of the app in an unpacked installer, read from its code (not run)."""
    try:
        text = (top / "app" / "backend" / "pesa_ledger" / "__init__.py").read_text()
    except OSError:
        return ""
    found = re.search(r'^__version__\s*=\s*"([^"]+)"', text, re.M)
    return found.group(1) if found else ""


def installer_command(top: Path) -> list[str]:
    """The installer inside an unpacked release, as a person would start it."""
    if SYSTEM == "windows":
        return ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File",
                str(top / "app" / "packaging" / "windows" / "install.ps1"), "-Source", str(top / "app")]
    return ["bash", str(top / f"Install {brand.NAME}.command")]


def _start_installer(command: list[str], **kwargs) -> None:
    """Start the installer and leave it to it. Its own function so a test can stand in for this one step."""
    subprocess.Popen(command, **kwargs)


def _run(found: dict, port: int) -> None:
    version = found["version"]
    _note(update=version, did="started")
    try:
        work = folder()
        zip_path = work / found["zip_name"]
        _stage("download", 0)
        _download(found["zip"], zip_path)
        _stage("verify", 0)
        with _get(found["sums"]) as resp:
            listed = resp.read(1024 * 1024)
        with _get(found["signature"]) as resp:
            signature = resp.read(1024)
        # Who published it comes first: the checksums are only worth believing once the signature over them is
        try:
            signed = signing.verify(listed, signature)
        except signing.SigningError as e:
            raise UpdateError(str(e))
        if not signed:
            raise UpdateError(f"This update isn't signed by {brand.NAME}'s publisher, so it was not installed.")
        lines = [line.split(maxsplit=1) for line in listed.decode().splitlines() if len(line.split()) >= 2]
        sums = {name.strip().lstrip("*"): digest for digest, name in lines}  # "<sha256>  <file name>" a line
        wanted = sums.get(found["zip_name"])
        if not wanted or _sha256(zip_path) != wanted.strip().lower():
            raise UpdateError("The download didn't arrive whole (its checksum is wrong). Try again.")
        _stage("verify", 60)
        top = _unzip(zip_path, work / "unpacked")
        inside = version_inside(top)
        if found["zip_name"] != installer_name(version) or inside != version or number(inside) <= number(__version__):
            raise UpdateError(f"This download is not version {version} (it holds {inside or 'something else'}), "
                              "so it was not installed.")
        zip_path.unlink(missing_ok=True)
        _stage("backup", 0)
        try:
            name = ledger.backup_before_update()
        except Exception as e:
            raise UpdateError(f"Couldn't back the ledger up first, so nothing was changed: {e}")
        _set(backup={"name": name or None})
        _stage("backup", 100)
        time.sleep(PAUSE_BEFORE_INSTALL)
        write_text_private(work / "attempt.json", json.dumps({
            "version": version, "from": __version__, "backup": name or None,
            "at": datetime.now(timezone.utc).isoformat(timespec="seconds")}))
        progress = work / "progress"
        progress.write_text("starting the installer\n")
        # The installer stops this very server, so it must outlive it and must not be its child. So a shell
        # starts the installer in the background and ends at once, which leaves the installer belonging to
        # nobody. PESA_LEDGER_UNATTENDED: no questions, no browser window (the page that asked reloads itself).
        # PESA_LEDGER_UPDATE_PROGRESS: where the installer notes each step it starts, for the server after this one.
        env = {**os.environ, "PESA_LEDGER_UNATTENDED": "1", brand.PORT_ENV: str(port),
               "PESA_LEDGER_UPDATE_PROGRESS": str(progress)}
        log = open(work / "install.log", "wb")
        kwargs: dict = {"stdin": subprocess.DEVNULL, "stdout": log, "stderr": subprocess.STDOUT, "env": env, "cwd": str(work)}
        command = installer_command(top)
        if os.name == "nt":  # Windows doesn't end a child with its parent
            kwargs["creationflags"] = subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP  # type: ignore[attr-defined]
        else:
            kwargs["start_new_session"] = True
            command = ["/bin/sh", "-c", '"$@" &', "sh", *command]
        _start_installer(command, **kwargs)
        _set(state="installing")
        _stage("install", 0)
        _note(update=version, did="installer-started")
        log.close()
    except UpdateError as e:
        _set(state="failed", error=str(e))  # `stage` stays where it failed
        _note(update=version, failed=e)
    except Exception as e:
        _set(state="failed", error=f"The update didn't work: {e}")
        _note(update=version, failed=e)


def start(port: int) -> dict:
    """Begin "Update now" in the background; the answer is the job. A second call while one runs is that same job."""
    current = status()
    if not current["installed"]:
        raise UpdateError(f"This copy of {brand.NAME} runs from its source folder, so it doesn't update itself.")
    if not current["available"]:
        raise UpdateError(f"{brand.NAME} is already up to date.")
    if not current["can_install"]:
        raise UpdateError(f"Version {current['latest']['version']} has no installer for this computer yet. "
                          "Download it from the releases page instead.")
    with _lock:
        if _job["state"] in ("downloading", "installing"):
            return dict(_job)
        _job.update(IDLE, state="downloading", stage="download", stage_percent=0, version=current["latest"]["version"],
                    started_at=datetime.now(timezone.utc).isoformat(timespec="seconds"))
    threading.Thread(target=_run, args=(_saved(), port), name=f"{brand.SLUG}-update", daemon=True).start()
    return status()["job"]
