"""An optional PIN on the ledger, for a computer other people use too.

With a PIN set (Settings → General → PIN lock), opening the ledger asks for it, and the ledger locks again after
`idle_minutes` without being used (the page also locks itself as soon as it sees that long without a key press
or a click). It's checked by the server for every request, so hiding the page is never the protection: a locked
browser gets 423 {"locked": true} for everything except what the lock screen itself needs.

Unlocking is per browser: a random unlock cookie, remembered in memory only, so restarting the app locks every
browser again. Wrong PINs are slowed down: after MAX_TRIES, each further try waits longer (up to WAIT_MAX seconds).

The PIN itself is never kept: a scrypt hash of it is, in <home>/lock.json (readable by this account only, and not
part of a backup, so restoring one neither sets nor removes it). It keeps other people at this computer out of the
ledger in the browser; it doesn't encrypt the files, which anyone signed in to this account can open. So a
forgotten PIN is removed on the computer itself: `python -m pesa_ledger.lock reset` (or delete lock.json).
"""

import base64
import hashlib
import hmac
import json
import os
import secrets
import sys
import threading
import time

from .core.store import home, write_text_private

COOKIE = "pesa_ledger_unlock"
MIN_DIGITS, MAX_DIGITS = 4, 8
IDLE_CHOICES = (5, 15, 30, 60)
IDLE_DEFAULT = 15
MAX_TRIES = 5
WAIT_FIRST, WAIT_MAX = 30, 15 * 60
SCRYPT = {"n": 2 ** 14, "r": 8, "p": 1}
# Open while locked: the lock screen, the launcher's "is it running?" and "quit" (an update stops the ledger
# that way, PIN or not), and the update note's status.
OPEN = {("GET", "/api/version"), ("POST", "/api/quit"), ("GET", "/api/updates")}
OPEN_PREFIX = "/api/lock"


class LockError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


def valid(pin: object) -> bool:
    return isinstance(pin, str) and pin.isdigit() and MIN_DIGITS <= len(pin) <= MAX_DIGITS


def _hash(pin: str, salt: bytes, params: dict) -> bytes:
    return hashlib.scrypt(pin.encode(), salt=salt, n=params["n"], r=params["r"], p=params["p"],
                          maxmem=64 * 1024 * 1024, dklen=32)


class Lock:
    def __init__(self, clock=time.monotonic):
        self.clock = clock
        self.mutex = threading.Lock()
        self.unlocked: dict[str, float] = {}  # unlock cookie -> until (clock)
        self.failures = 0
        self.wait_until = 0.0

    @property
    def file(self):
        return home() / "lock.json"

    def _kept(self) -> dict | None:
        try:
            kept = json.loads(self.file.read_text())
            return kept if isinstance(kept, dict) and kept.get("hash") else None
        except (OSError, ValueError):
            return None

    def is_set(self) -> bool:
        return self._kept() is not None

    def idle_minutes(self) -> int:
        kept = self._kept() or {}
        minutes = kept.get("idle_minutes", IDLE_DEFAULT)
        return minutes if minutes in IDLE_CHOICES else IDLE_DEFAULT

    def _matches(self, pin: str) -> bool:
        kept = self._kept()
        if not kept:
            return False
        try:
            found = _hash(pin, base64.b64decode(kept["salt"]), kept["scrypt"])
            return hmac.compare_digest(found, base64.b64decode(kept["hash"]))
        except (KeyError, ValueError, TypeError):
            return False

    def _check(self, pin: object) -> None:
        """Raise unless `pin` is the PIN; wrong ones are counted and slowed down."""
        with self.mutex:
            now = self.clock()
            if now < self.wait_until:
                raise LockError(429, f"Too many wrong PINs. Try again in {int(self.wait_until - now) + 1} seconds.")
        if isinstance(pin, str) and self._matches(pin):
            with self.mutex:
                self.failures = 0
            return
        with self.mutex:
            self.failures += 1
            if self.failures >= MAX_TRIES:
                self.wait_until = self.clock() + min(WAIT_MAX, WAIT_FIRST * 2 ** (self.failures - MAX_TRIES))
        raise LockError(400, "That PIN isn't right.")

    def _write(self, pin: str | None, idle_minutes: int) -> None:
        kept = self._kept() or {}
        if pin is not None:
            salt = os.urandom(16)
            kept = {"salt": base64.b64encode(salt).decode(), "scrypt": SCRYPT,
                    "hash": base64.b64encode(_hash(pin, salt, SCRYPT)).decode()}
        kept["idle_minutes"] = idle_minutes
        write_text_private(self.file, json.dumps(kept))

    def _grant(self) -> str:
        cookie = secrets.token_urlsafe(24)
        self.unlocked[cookie] = self.clock() + self.idle_minutes() * 60
        return cookie

    def set(self, new: object, current: object = None, idle_minutes: int | None = None) -> str:
        """Set or change the PIN (changing it needs the current one). Every other browser locks; this one stays
        open, with the unlock cookie returned."""
        if not valid(new):
            raise LockError(400, f"Use {MIN_DIGITS} to {MAX_DIGITS} digits.")
        if self.is_set():
            self._check(current)
        self._write(str(new), idle_minutes if idle_minutes in IDLE_CHOICES else self.idle_minutes())
        with self.mutex:
            self.unlocked.clear()
            return self._grant()

    def set_idle(self, minutes: object) -> None:
        if minutes not in IDLE_CHOICES:
            raise LockError(400, f"Choose one of {', '.join(map(str, IDLE_CHOICES))} minutes.")
        if not self.is_set():
            raise LockError(400, "Set a PIN first.")
        self._write(None, int(minutes))  # type: ignore[arg-type]

    def remove(self, current: object) -> None:
        self._check(current)
        self.file.unlink(missing_ok=True)
        with self.mutex:
            self.unlocked.clear()

    def is_unlocked(self, cookie: str | None) -> bool:
        if not self.is_set():
            return True
        with self.mutex:
            return bool(cookie) and self.unlocked.get(cookie, 0) > self.clock()

    def unlock(self, pin: object) -> str:
        self._check(pin)
        with self.mutex:
            return self._grant()

    def lock_now(self, cookie: str | None) -> None:
        with self.mutex:
            self.unlocked.pop(cookie or "", None)

    def touch(self, cookie: str | None) -> None:
        """Used just now: the idle time starts again."""
        with self.mutex:
            if cookie and cookie in self.unlocked:
                self.unlocked[cookie] = self.clock() + self.idle_minutes() * 60

    def status(self, cookie: str | None) -> dict:
        return {"set": self.is_set(), "unlocked": self.is_unlocked(cookie), "idle_minutes": self.idle_minutes(),
                "idle_choices": list(IDLE_CHOICES), "digits": [MIN_DIGITS, MAX_DIGITS]}


def locks(method: str, path: str) -> bool:
    """Does the PIN close this request?"""
    return path.startswith("/api/") and (method, path) not in OPEN and not path.startswith(OPEN_PREFIX)


def main() -> None:
    """`python -m pesa_ledger.lock reset`: remove a forgotten PIN (on the computer itself)."""
    if sys.argv[1:] != ["reset"]:
        sys.exit("Usage: python -m pesa_ledger.lock reset   (removes the ledger's PIN; set a new one in Settings)")
    (home() / "lock.json").unlink(missing_ok=True)
    print("The PIN is removed. Set a new one in Settings → General → PIN lock.")


if __name__ == "__main__":
    main()
