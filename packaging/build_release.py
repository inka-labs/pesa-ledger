"""Build the downloads for people who don't use a terminal:

    pixi run release      # builds the page, then packaging/dist/Pesa-Ledger-<version>-mac.zip and -windows.zip

Each zip holds an installer to double-click, "Read me first.txt", the third-party notices, and app/: the
ledger's code (no tests), its page already built, and pixi.toml / pixi.lock (the installer installs exactly
the locked packages). The installer downloads pixi itself (the version this was built with), so the zips
stay small. SHA256SUMS.txt lists every zip's checksum and SHA256SUMS.txt.sig is the publisher's signature
over it: an installed copy only installs an update whose signature checks out (backend/pesa_ledger/updates.py).

    python packaging/build_release.py --unsigned   # a trial build without the signing key (no copy will
                                                   # install it as an update)
"""

import hashlib
import os
import re
import subprocess
import sys
import time
import zipfile
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
OUT = REPO / "packaging" / "dist"
NAME = "Pesa Ledger"
SLUG = "Pesa-Ledger"
SKIP_DIRS = {"__pycache__", ".pytest_cache", "tests", "node_modules", ".pixi"}


def app_version() -> str:
    text = (REPO / "backend" / "pyproject.toml").read_text()
    return re.search(r'^version\s*=\s*"([^"]+)"', text, re.M).group(1)


# The pixi every installer downloads. Fixed here, not taken from whoever builds the release (Vina Tsama once
# shipped installers for a pixi nobody had run them with on Windows). Change it together with a run of the
# installers on Mac and Windows (CI's installer job). PIXI_VERSION overrides it, for trying a newer one.
PIXI_VERSION = "0.84.1"


def pixi_version() -> str:
    return os.environ.get("PIXI_VERSION") or PIXI_VERSION


def app_files() -> list[Path]:
    """What goes in app/: the backend (without tests), the built page, the pixi files, packaging/."""
    files = [REPO / p for p in ("pixi.toml", "pixi.lock", "README.md", "THIRD_PARTY_NOTICES.md", "LICENSE") if (REPO / p).exists()]
    files += sorted((REPO / "docs").rglob("*.md")) if (REPO / "docs").is_dir() else []
    for top in ("backend", "frontend/dist", "packaging"):
        for path in sorted((REPO / top).rglob("*")):
            rel = path.relative_to(REPO)
            if path.is_file() and not SKIP_DIRS & set(rel.parts) and OUT not in path.parents \
                    and not any(part.endswith(".egg-info") for part in rel.parts) \
                    and path.suffix != ".pyc" and path.name != ".DS_Store":
                files.append(path)
    return files


def fill(text: str, versions: dict[str, str]) -> str:
    for key, value in versions.items():
        text = text.replace(f"__{key}__", value)
    return text


# Every file in a zip is dated with the time of the build. A fixed date made installing by hand over an older
# copy skip changed files of the same size (rsync and robocopy compare size and date), which left Vina Tsama's
# 2.3.0 running 2.2.0's code. One date for the whole build keeps the zips' contents comparable.
BUILT_AT = time.localtime()[:6]


def add(zf: zipfile.ZipFile, name: str, data: bytes, executable: bool = False) -> None:
    info = zipfile.ZipInfo(name, date_time=BUILT_AT)
    info.create_system = 3  # unix: keep the executable bit (macOS Archive Utility honours it)
    info.external_attr = (0o100755 if executable else 0o100644) << 16
    info.compress_type = zipfile.ZIP_DEFLATED
    zf.writestr(info, data)


def read_me(system: str, version: str) -> str:
    common_update = f"""UPDATE
From 0.2 on, {NAME} tells you when there's a newer version (Settings > General > Updates) and
installs it with one click, after a backup. Or download the newer {NAME} and run its installer the
same way. Your figures, budgets, goals and settings are kept: they live in your home folder, not in the app.
"""
    common_know = f"""GOOD TO KNOW
- {NAME} runs only on this computer. Your figures stay in a folder in your home folder
  (.pesa-ledger) and are never sent anywhere. The only thing it fetches from the internet is
  exchange rates (it sends your main currency's code, never a figure).
- The installer needs the internet once, to download Python and the packages the ledger uses
  (about 150 MB). After that it works offline.
- A backup of the whole ledger is made before the first change of each day (Settings > General).
"""
    if system == "mac":
        text = f"""{NAME} {version} for Mac
{'=' * (len(NAME) + len(version) + 9)}

INSTALL
1. Double-click "Install {NAME}".
   The first time, macOS may say it "can't be opened" or "could not be verified". Then:
     - right-click (or Control-click) "Install {NAME}" and choose Open, then Open again; or
     - open System Settings > Privacy & Security, scroll down and click "Open Anyway".
   This only happens because the installer isn't registered with Apple; it doesn't need your password.
2. A window shows the progress. The first install takes a few minutes.
3. The ledger opens in your browser. From now on, open "{NAME}" from Applications
   (or press Cmd+Space and type Pesa).

{common_update}
{common_know}- Works on Apple silicon and Intel Macs.

UNINSTALL
In the ledger: Settings > General > Quit Pesa Ledger. Then double-click "Uninstall {NAME}"
(in this folder, or in ~/Library/Application Support/Pesa Ledger). It asks before deleting your figures.
"""
    else:
        text = f"""{NAME} {version} for Windows
{'=' * (len(NAME) + len(version) + 13)}

INSTALL
1. Double-click "Install {NAME}".
   Windows may show "Windows protected your PC": click "More info", then "Run anyway".
   If it asks "Do you want to run this file?", click Run. No administrator rights are needed.
2. A window shows the progress. The first install takes a few minutes.
3. The ledger opens in your browser. From now on, open "{NAME}" from the Start menu or the Desktop.

{common_update}
{common_know}- Needs 64-bit Windows 10 or 11.

UNINSTALL
Windows Settings > Apps > Installed apps > {NAME} > Uninstall. It asks before deleting your figures.
"""
    return text.replace("\n", "\r\n") if system == "windows" else text


# The private half of the key in backend/pesa_ledger/signing.py: outside the repository. PESA_LEDGER_SIGNING_KEY
# points somewhere else (a USB stick, a file the release job writes from its secret).
SIGNING_KEY = Path(os.environ.get("PESA_LEDGER_SIGNING_KEY") or Path.home() / ".config" / "pesa-ledger-release" / "signing-key.pem")


def sign(sums: Path) -> Path:
    """Sign SHA256SUMS.txt, and check the result with the public key the app ships. A release without the
    signature is one no installed copy will accept, so the build stops rather than make one."""
    sys.path.insert(0, str(REPO / "backend"))
    from pesa_ledger import signing
    if not SIGNING_KEY.is_file():
        sys.exit(f"No signing key at {SIGNING_KEY}. Installed copies only accept signed updates: put the key there, "
                 "set PESA_LEDGER_SIGNING_KEY (see packaging/README.md), or build with --unsigned for a trial.")
    signature = sums.with_name(sums.name + ".sig")
    subprocess.run([str(signing.openssl()), "pkeyutl", "-sign", "-inkey", str(SIGNING_KEY), "-rawin",
                    "-in", str(sums), "-out", str(signature)], check=True)
    if not signing.verify(sums.read_bytes(), signature.read_bytes()):
        signature.unlink()
        sys.exit("The signing key doesn't match the public key in backend/pesa_ledger/signing.py: not signed.")
    return signature


def build(unsigned: bool = False) -> list[Path]:
    if not (REPO / "frontend" / "dist" / "index.html").is_file():
        sys.exit("Build the page first: pixi run build-ui (pixi run release does this).")
    subprocess.run([sys.executable, str(REPO / "packaging" / "notices.py")], check=True)
    version = app_version()
    versions = {"APP_VERSION": version, "PIXI_VERSION": pixi_version()}
    files = app_files()
    OUT.mkdir(parents=True, exist_ok=True)
    top = f"{NAME} {version}"
    built = []
    for system in ("mac", "windows"):
        target = OUT / f"{SLUG}-{version}-{system}.zip"
        with zipfile.ZipFile(target, "w") as zf:
            for path in files:
                rel = path.relative_to(REPO).as_posix()
                data = path.read_bytes()
                if rel.startswith(("packaging/mac/", "packaging/windows/")) and path.suffix in (".command", ".ps1", ".cmd"):
                    data = fill(data.decode(), versions).encode()
                add(zf, f"{top}/app/{rel}", data, executable=path.suffix == ".command")
            add(zf, f"{top}/Read me first.txt", read_me(system, version).encode())
            add(zf, f"{top}/Third-party notices.md", (REPO / "THIRD_PARTY_NOTICES.md").read_bytes())
            if system == "mac":
                for script, label in (("install", "Install"), ("uninstall", "Uninstall")):
                    text = fill((REPO / "packaging" / "mac" / f"{script}.command").read_text(), versions)
                    add(zf, f"{top}/{label} {NAME}.command", text.encode(), executable=True)
            else:
                add(zf, f"{top}/Install {NAME}.cmd", (REPO / "packaging" / "windows" / "install.cmd").read_bytes())
        built.append(target)
    # What an installed copy checks a downloaded update against: "<sha256>  <file name>" a line
    sums = OUT / "SHA256SUMS.txt"
    sums.write_text("".join(f"{hashlib.sha256(path.read_bytes()).hexdigest()}  {path.name}\n" for path in built))
    built.append(sums)
    if not unsigned:
        built.append(sign(sums))
    return built


if __name__ == "__main__":
    for path in build(unsigned="--unsigned" in sys.argv[1:]):
        print(f"{path.relative_to(REPO)}  ({path.stat().st_size / 1e6:.1f} MB)")
