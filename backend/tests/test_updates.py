"""Finding and installing newer versions: the check, what counts as newer, and what "Update now" refuses."""

import hashlib
import io
import json
import subprocess
import zipfile

import pytest

from pesa_ledger import __version__, signing, updates


@pytest.fixture(scope="session")
def publisher(tmp_path_factory):
    """A signing key made for the tests (the real private key is never in the repository): its file, and the
    public half the app is given in place of the real one."""
    key = tmp_path_factory.mktemp("publisher") / "key.pem"
    subprocess.run([str(signing.openssl()), "genpkey", "-algorithm", "ed25519", "-out", str(key)], check=True, capture_output=True)
    public = subprocess.run([str(signing.openssl()), "pkey", "-in", str(key), "-pubout"], check=True, capture_output=True, text=True).stdout
    return key, public


def signed(content: bytes, key) -> bytes:
    """`content` signed with the given key, as the release build signs SHA256SUMS.txt."""
    folder = key.parent
    (folder / "content").write_bytes(content)
    subprocess.run([str(signing.openssl()), "pkeyutl", "-sign", "-inkey", str(key), "-rawin", "-in", str(folder / "content"),
                    "-out", str(folder / "sig")], check=True, capture_output=True)
    return (folder / "sig").read_bytes()


@pytest.fixture(autouse=True)
def test_publisher(monkeypatch, publisher):
    """Every test here trusts the tests' key, and treats the made-up download addresses as the release's own."""
    monkeypatch.setattr(signing, "PUBLIC_KEY", publisher[1])
    monkeypatch.setattr(updates, "_ours", lambda url: url)


def release(version: str, assets: dict[str, str]) -> bytes:
    if "SHA256SUMS.txt" in assets:  # a real release carries the signature beside the checksums
        assets = {**assets, "SHA256SUMS.txt.sig": assets["SHA256SUMS.txt"] + ".sig"}
    return json.dumps({"tag_name": f"v{version}", "body": "What's new", "published_at": "2026-12-01T08:00:00Z",
                       "html_url": "https://example.test/release",
                       "assets": [{"name": n, "browser_download_url": u} for n, u in assets.items()]}).encode()


class Answer(io.BytesIO):
    headers: dict = {}

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()


@pytest.fixture
def online(monkeypatch, publisher):
    """Stands in for the internet: {url: bytes}; a url that isn't there is "no connection"."""
    pages: dict[str, bytes] = {}

    def get(url, timeout=15):
        if url.endswith(".sig") and url not in pages and url[:-4] in pages:
            pages[url] = signed(pages[url[:-4]], publisher[0])  # signed by the publisher, unless a test says otherwise
        if url not in pages:
            raise OSError("no connection")
        answer = Answer(pages[url])
        answer.headers = {"Content-Length": str(len(pages[url]))}
        return answer

    monkeypatch.setattr(updates, "_get", get)
    monkeypatch.setattr(updates, "_job", dict(updates.IDLE))
    monkeypatch.setattr(updates, "PAUSE_BEFORE_INSTALL", 0)
    return pages


def newer() -> str:
    major, minor, patch = updates.number(__version__)
    return f"{major}.{minor}.{patch + 1}"


def zip_name(version: str) -> str:
    return f"Pesa-Ledger-{version}-{updates.SYSTEM}.zip"


def installer_zip(version: str) -> bytes:
    made = io.BytesIO()
    with zipfile.ZipFile(made, "w") as zf:
        zf.writestr(f"Pesa Ledger {version}/app/pixi.toml", "[workspace]\n")
        zf.writestr(f"Pesa Ledger {version}/app/backend/pesa_ledger/__init__.py", f'__version__ = "{version}"\n')
        zf.writestr(f"Pesa Ledger {version}/Install Pesa Ledger.command", "#!/bin/bash\n")
    return made.getvalue()


def publish(online, version: str, body: bytes | None = None, sums: bytes | None = None) -> bytes:
    """A release of `version` with its installer, checksums and (by default) the publisher's signature."""
    body = body if body is not None else installer_zip(version)
    online[updates.latest_url()] = release(version, {zip_name(version): "https://example.test/z", "SHA256SUMS.txt": "https://example.test/s"})
    online["https://example.test/z"] = body
    online["https://example.test/s"] = sums if sums is not None else f"{hashlib.sha256(body).hexdigest()}  {zip_name(version)}\n".encode()
    return body


@pytest.fixture
def installed(monkeypatch):
    """An installed copy, whose installer is recorded instead of run."""
    started: list = []
    monkeypatch.setattr(updates, "installed", lambda: True)
    monkeypatch.setattr(updates, "_start_installer", lambda command, **kw: started.append((command, kw["env"])))
    return started


def test_versions_compare_as_numbers_not_text():
    assert updates.number("v0.10.0") > updates.number("0.9.9")
    assert updates.number("0.2.0") == updates.number("v0.2.0")
    assert updates.number("not a version") == ()


def test_before_any_check_nothing_is_offered(client):
    status = client.get("/api/updates").json()
    assert status["current"] == __version__ and status["latest"] is None and status["available"] is False
    assert status["installed"] is False  # the tests run from the source folder
    assert status["check"] is True  # checking daily is on unless switched off


def test_a_check_finds_a_newer_release_and_remembers_it(client, online):
    online[updates.latest_url()] = release(newer(), {zip_name(newer()): "https://example.test/z", "SHA256SUMS.txt": "https://example.test/s"})
    status = client.post("/api/updates/check").json()
    assert status["available"] is True and status["latest"]["version"] == newer() and status["error"] is None
    assert status["latest"]["notes"] == "What's new"
    assert status["can_install"] is False  # not an installed copy
    assert client.get("/api/updates").json()["latest"]["version"] == newer()  # kept, without asking again
    assert updates.due() is False


def test_the_same_or_an_older_release_is_not_an_update(client, online):
    online[updates.latest_url()] = release(__version__, {})
    assert client.post("/api/updates/check").json()["available"] is False
    online[updates.latest_url()] = release("0.0.1", {})
    assert client.post("/api/updates/check").json()["available"] is False


def test_a_failed_check_says_so_and_keeps_the_last_answer(client, online):
    online[updates.latest_url()] = release(newer(), {})
    client.post("/api/updates/check")
    online.clear()  # offline now
    status = client.post("/api/updates/check").json()
    assert "Couldn't check" in status["error"] and status["latest"]["version"] == newer()


def test_a_source_copy_never_updates_itself(client, online):
    online[updates.latest_url()] = release(newer(), {})
    client.post("/api/updates/check")
    refused = client.post("/api/updates/install")
    assert refused.status_code == 400 and "source folder" in refused.json()["detail"]


def test_the_daily_check_can_be_switched_off(client, monkeypatch):
    asked = []
    monkeypatch.setattr(updates, "check", lambda: asked.append(1))
    assert updates.check_if_due() is False  # a source copy never asks
    monkeypatch.setattr(updates, "installed", lambda: True)
    assert client.put("/api/updates/prefs", json={"check": False}).json()["check"] is False
    assert updates.check_if_due() is False and asked == []
    client.put("/api/updates/prefs", json={"check": True})
    assert updates.check_if_due() is True and asked == [1]


def test_update_now_checks_the_download_backs_up_and_runs_the_installer(client, app, online, installed, settings):
    client.put("/api/settings", json=settings)  # something to back up
    publish(online, newer())
    client.post("/api/updates/check")
    assert client.get("/api/updates").json()["can_install"] is True

    updates._run(updates._saved(), 8799)  # what "Update now" does in the background
    assert updates._job["error"] is None and updates._job["state"] == "installing"
    command, env = installed[0]
    assert "install" in " ".join(command).lower() and env["PESA_LEDGER_UNATTENDED"] == "1" and env["PESA_LEDGER_PORT"] == "8799"
    backups = client.get("/api/backups").json()["backups"]
    assert any(b["kind"] == "before-update" for b in backups)  # backed up first
    assert json.loads((updates.folder() / "attempt.json").read_text())["version"] == newer()


def test_an_update_goes_through_its_stages_and_the_bar_only_moves_forward(online, installed, monkeypatch):
    seen = []
    real = updates._stage

    def watch(stage, stage_percent=None):
        real(stage, stage_percent)
        seen.append((stage, updates._job["percent"]))

    monkeypatch.setattr(updates, "_stage", watch)
    publish(online, newer())
    updates.check()
    updates._run(updates._saved(), 8799)
    stages = [s for s, _ in seen]
    assert stages.index("download") < stages.index("verify") < stages.index("backup") < stages.index("install")
    percents = [p for _, p in seen]
    assert percents == sorted(percents) and percents[-1] == updates.SHARES["install"][0]


def test_a_download_with_the_wrong_checksum_is_refused_and_nothing_runs(online, installed):
    publish(online, newer(), sums=f"{'0' * 64}  {zip_name(newer())}\n".encode())
    updates.check()
    updates._run(updates._saved(), 8799)
    assert updates._job["state"] == "failed" and updates._job["stage"] == "verify"
    assert "checksum" in updates._job["error"] and installed == []


def test_downloads_come_only_from_the_releases_unless_pointed_at_this_computer(monkeypatch):
    monkeypatch.undo()  # the real address rules, not this file's stand-ins
    monkeypatch.delenv("PESA_LEDGER_RELEASES_API", raising=False)
    ours = f"https://github.com/{updates.RELEASES}/releases/download/v9.9.9/Pesa-Ledger-9.9.9-mac.zip"
    assert updates._allowed(ours) and updates._ours(ours) == ours
    assert updates._ours(ours.replace("inka-labs/pesa-ledger", "Inka-Labs/Pesa-Ledger"))  # GitHub's case varies
    assert not updates._allowed("http://127.0.0.1:8798/x") and not updates._allowed("https://evil.example/x")
    # a release answer naming a file somewhere else (another repository, another site) is not followed
    assert updates._ours("https://github.com/someone-else/pesa-ledger/releases/download/v9/x.zip") is None
    assert updates._ours("https://github.com/inka-labs/pesa-ledger-fake/releases/download/v9/x.zip") is None
    assert updates._ours("https://evil.example/Pesa-Ledger-9.9.9-mac.zip") is None
    monkeypatch.setenv("PESA_LEDGER_RELEASES_API", "http://127.0.0.1:8798/latest.json")
    assert updates._allowed("http://127.0.0.1:8798/x") and not updates._allowed("http://example.test/x")


def test_an_update_nobody_signed_is_not_offered_for_installing(client, online, monkeypatch):
    version = newer()
    unsigned = json.dumps({"tag_name": f"v{version}", "body": "", "html_url": "https://example.test/r", "assets": [
        {"name": zip_name(version), "browser_download_url": "https://example.test/z"},
        {"name": "SHA256SUMS.txt", "browser_download_url": "https://example.test/s"}]}).encode()
    online[updates.latest_url()] = unsigned
    monkeypatch.setattr(updates, "installed", lambda: True)
    status = client.post("/api/updates/check").json()
    assert status["available"] is True and status["can_install"] is False
    assert client.post("/api/updates/install").status_code == 400


def test_an_update_signed_by_someone_else_is_refused_and_nothing_runs(online, installed, tmp_path, publisher):
    """The attack the signature is for: the installer AND its checksums replaced by someone who is not the publisher."""
    body = installer_zip(newer())
    sums = f"{hashlib.sha256(body).hexdigest()}  {zip_name(newer())}\n".encode()  # correct for the swapped installer
    stranger = tmp_path / "stranger.pem"
    subprocess.run([str(signing.openssl()), "genpkey", "-algorithm", "ed25519", "-out", str(stranger)], check=True, capture_output=True)
    publish(online, newer(), body, sums)
    online["https://example.test/s.sig"] = signed(sums, stranger)
    updates.check()
    updates._run(updates._saved(), 8799)
    assert updates._job["state"] == "failed" and "signed" in updates._job["error"] and installed == []

    # and a signature that is right, over checksums someone then edited
    updates._job.update(updates.IDLE)
    online["https://example.test/s"] = sums + b"0" * 64 + b"  extra.zip\n"
    online["https://example.test/s.sig"] = signed(sums, publisher[0])  # the real signature, of the file before the edit
    updates._run(updates._saved(), 8799)
    assert updates._job["state"] == "failed" and installed == []


def test_an_older_signed_release_cannot_be_offered_as_a_newer_one(client, online, installed):
    """Someone holding the download page (not the signing key) re-serves an old, genuinely signed installer
    under a higher version number, to put a version with a known flaw back on every computer."""
    claimed = "99.0.0"
    old = installer_zip(newer())
    old_name = zip_name(newer())
    sums = f"{hashlib.sha256(old).hexdigest()}  {old_name}\n".encode()

    # 1) under its real file name: not the installer for the claimed version, so nothing to install
    online[updates.latest_url()] = release(claimed, {old_name: "https://example.test/z", "SHA256SUMS.txt": "https://example.test/s"})
    online["https://example.test/z"], online["https://example.test/s"] = old, sums
    status = client.post("/api/updates/check").json()
    assert status["available"] is True and status["can_install"] is False

    # 2) renamed to look like the claimed version: the signed list doesn't name that file
    online[updates.latest_url()] = release(claimed, {zip_name(claimed): "https://example.test/z", "SHA256SUMS.txt": "https://example.test/s"})
    client.post("/api/updates/check")
    updates._run(updates._saved(), 8799)
    assert updates._job["state"] == "failed" and installed == []

    # 3) even with a signed list that names it (only the publisher could make one), the app inside must be that version
    updates._job.update(updates.IDLE)
    online["https://example.test/s"] = f"{hashlib.sha256(old).hexdigest()}  {zip_name(claimed)}\n".encode()
    online.pop("https://example.test/s.sig", None)
    client.post("/api/updates/check")
    updates._run(updates._saved(), 8799)
    assert updates._job["state"] == "failed" and "not version" in updates._job["error"] and installed == []


def test_a_zip_that_writes_outside_its_folder_is_refused(online, installed):
    evil = io.BytesIO()
    with zipfile.ZipFile(evil, "w") as zf:
        zf.writestr(f"Pesa Ledger {newer()}/app/pixi.toml", "")
        zf.writestr("../../escaped.txt", "x")
    publish(online, newer(), evil.getvalue())
    updates.check()
    updates._run(updates._saved(), 8799)
    assert updates._job["state"] == "failed" and "isn't a Pesa Ledger installer" in updates._job["error"] and installed == []


def test_an_update_that_did_not_finish_is_reported_after_the_restart(client, online, installed):
    publish(online, newer())
    updates.check()
    updates._run(updates._saved(), 8799)
    (updates.folder() / "progress").write_text("starting the installer\nPackages\n")
    updates._job.update(updates.IDLE)  # a new server, still on the old version
    failed = client.get("/api/updates").json()["failed_attempt"]
    assert failed["version"] == newer() and failed["step"] == "Packages"


def test_the_app_carries_the_public_half_of_the_real_release_key(monkeypatch):
    monkeypatch.undo()
    assert "BEGIN PUBLIC KEY" in signing.PUBLIC_KEY and "PRIVATE" not in signing.PUBLIC_KEY
    assert signing.verify(b"anything", b"\x00" * 64) is False and signing.verify(b"anything", b"short") is False
