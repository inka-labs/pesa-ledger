"""Is this update really from Pesa Ledger's publisher?

A release's files are listed, with their checksums, in SHA256SUMS.txt. That file comes from the same place as
the download, so by itself it only proves the download arrived whole: whoever could swap the installer could
swap the checksums too. So the publisher SIGNS SHA256SUMS.txt with a private key kept off the repository, and
every copy of the app carries the matching public key below. An update is installed only if the signature
checks out, which nobody without the private key can arrange, wherever the files are stored.

The check is done by the OpenSSL program that ships inside the app's own environment (the one Python itself
uses), so no extra package is needed and no cryptography is written here.

If the private key is ever lost or stolen, a new pair is made and the public key below is replaced; copies of
the app already out there then need one update installed by hand. packaging/README.md says where the key lives.
"""

import subprocess
import sys
import tempfile
from pathlib import Path

# Ed25519 public key of the release signing key (PEM). Safe to publish: it can only check signatures.
PUBLIC_KEY = """-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEASWenHUaJ0JyapODCHHUbqWrUd1wrFvwGSshoFHexThE=
-----END PUBLIC KEY-----
"""
SIGNATURE_BYTES = 64  # an Ed25519 signature is always this long


class SigningError(Exception):
    """The check itself couldn't be run (not "the signature is wrong": that is a plain False)."""


def openssl() -> Path:
    """The OpenSSL program in the app's own environment (conda puts it beside Python)."""
    prefix = Path(sys.prefix)
    for candidate in (prefix / "bin" / "openssl", prefix / "Library" / "bin" / "openssl.exe", prefix / "Scripts" / "openssl.exe"):
        if candidate.is_file():
            return candidate
    raise SigningError("This copy of Pesa Ledger is missing the program that checks updates (openssl).")


def verify(content: bytes, signature: bytes, public_key: str | None = None) -> bool:
    """True only if `signature` was made over exactly `content` by the holder of the private key."""
    if len(signature) != SIGNATURE_BYTES:
        return False
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp)
        (folder / "content").write_bytes(content)
        (folder / "signature").write_bytes(signature)
        (folder / "key.pem").write_text(public_key or PUBLIC_KEY)
        try:
            done = subprocess.run(
                [str(openssl()), "pkeyutl", "-verify", "-pubin", "-inkey", str(folder / "key.pem"), "-rawin",
                 "-in", str(folder / "content"), "-sigfile", str(folder / "signature")],
                capture_output=True, timeout=30, stdin=subprocess.DEVNULL)
        except (OSError, subprocess.TimeoutExpired) as e:
            raise SigningError(f"The update couldn't be checked: {e}")
    return done.returncode == 0
