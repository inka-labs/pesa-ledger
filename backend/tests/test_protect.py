"""Protecting the ledger: the PIN lock, and backups that are checked and can be looked at before a restore."""

import json
import os

import pytest

from pesa_ledger import lock


def set_pin(client, pin="2468", **extra):
    r = client.put("/api/lock/pin", json={"new": pin, **extra})
    assert r.status_code == 200, r.text
    return r


def test_without_a_pin_nothing_is_locked(client):
    assert client.get("/api/lock").json() == {"set": False, "unlocked": True, "idle_minutes": 15,
                                              "idle_choices": [5, 15, 30, 60], "digits": [4, 8]}
    assert client.get("/api/ledger").status_code == 200


def test_a_pin_locks_every_other_browser_but_not_the_one_that_set_it(client, app):
    from fastapi.testclient import TestClient
    set_pin(client)
    assert client.get("/api/ledger").status_code == 200  # the browser that set it stays open
    other = TestClient(app, base_url="http://127.0.0.1:8768")
    other.get(f"/auth?token={app.state.token}", follow_redirects=False)
    locked = other.get("/api/ledger")
    assert locked.status_code == 423 and locked.json()["locked"] is True
    assert other.put("/api/years/2026", json={}).status_code == 423  # changes too, not just reading
    # what the lock screen and the launcher need stays open
    assert other.get("/api/version").status_code == 200 and other.get("/api/lock").json()["unlocked"] is False
    assert other.post("/api/lock/unlock", json={"pin": "2468"}).status_code == 200
    assert other.get("/api/ledger").status_code == 200


def test_the_pin_is_kept_only_as_a_hash_readable_by_this_account(client, ledger_home):
    set_pin(client, "13579")
    kept = (ledger_home / "lock.json").read_text()
    assert "13579" not in kept and json.loads(kept)["hash"]
    if os.name != "nt":  # Windows has no owner-only mode bits; the profile folder's permissions guard it
        assert (ledger_home / "lock.json").stat().st_mode & 0o077 == 0


def test_pins_are_4_to_8_digits(client):
    for bad in ("123", "123456789", "12a4", "", None, 1234):
        assert client.put("/api/lock/pin", json={"new": bad}).status_code == 400


def test_wrong_pins_are_slowed_down(client, app):
    set_pin(client)
    client.post("/api/lock/now")
    for _ in range(lock.MAX_TRIES - 1):
        assert client.post("/api/lock/unlock", json={"pin": "0000"}).status_code == 400
    assert client.post("/api/lock/unlock", json={"pin": "0000"}).status_code == 400  # the 5th: now waiting
    waiting = client.post("/api/lock/unlock", json={"pin": "2468"})  # even the right one, while waiting
    assert waiting.status_code == 429 and "Try again in" in waiting.json()["detail"]


def test_it_locks_after_the_idle_time_and_using_it_keeps_it_open(client, app):
    now = [1000.0]
    app.state.lock.clock = lambda: now[0]
    set_pin(client, idle_minutes=5)
    now[0] += 4 * 60
    assert client.get("/api/ledger").status_code == 200  # used: the five minutes start again
    now[0] += 4 * 60
    assert client.post("/api/lock/touch").json()["unlocked"] is True
    now[0] += 5 * 60 + 1
    assert client.get("/api/ledger").status_code == 423


def test_lock_now_and_restarting_lock_it(client, app):
    set_pin(client)
    client.post("/api/lock/now")
    assert client.get("/api/ledger").status_code == 423
    client.post("/api/lock/unlock", json={"pin": "2468"})
    app.state.lock.unlocked.clear()  # what a restart does: unlocking lives in memory only
    assert client.get("/api/ledger").status_code == 423


def test_changing_or_removing_the_pin_needs_the_current_one(client):
    set_pin(client)
    assert client.put("/api/lock/pin", json={"new": "1111"}).status_code == 400
    assert client.put("/api/lock/pin", json={"new": "1111", "current": "2468"}).status_code == 200
    assert client.post("/api/lock/remove", json={"current": "2468"}).status_code == 400
    assert client.post("/api/lock/remove", json={"current": "1111"}).status_code == 200
    assert client.get("/api/lock").json()["set"] is False


def test_a_locked_browser_cannot_change_the_lock(client):
    set_pin(client)
    client.post("/api/lock/now")
    assert client.put("/api/lock/idle", json={"minutes": 60}).status_code == 423
    assert client.put("/api/lock/pin", json={"new": "1111", "current": "2468"}).status_code == 423
    assert client.post("/api/lock/remove", json={"current": "2468"}).status_code == 423


def test_quitting_works_while_locked_so_an_update_can_stop_the_ledger(client):
    set_pin(client)
    client.post("/api/lock/now")
    assert client.post("/api/quit").status_code == 200


def test_a_forgotten_pin_is_removed_on_the_computer(client, ledger_home, monkeypatch):
    set_pin(client)
    monkeypatch.setattr("sys.argv", ["lock", "reset"])
    lock.main()
    assert not (ledger_home / "lock.json").exists() and client.get("/api/lock").json()["set"] is False


def test_restoring_a_backup_never_sets_or_removes_the_pin(client, settings, ledger_home):
    client.put("/api/settings", json=settings)
    name = client.post("/api/backups").json()["name"]
    set_pin(client)
    client.post(f"/api/backups/{name}/restore")
    assert (ledger_home / "lock.json").exists()


# Backups ---------------------------------------------------------------------------------------

def test_every_backup_in_the_list_is_checked(client, settings, ledger_home):
    client.put("/api/settings", json=settings)
    good = client.post("/api/backups").json()["name"]
    (ledger_home / "backups" / "manual-2020-01-01-000000.json").write_text("{not json")
    (ledger_home / "backups" / "manual-2020-01-02-000000.json").write_text(json.dumps({"settings": {"currency": 5}}))
    listed = {b["name"]: b["check"] for b in client.get("/api/backups").json()["backups"]}
    assert listed[good] == {"ok": True}
    assert listed["manual-2020-01-01-000000.json"]["ok"] is False
    assert listed["manual-2020-01-02-000000.json"]["ok"] is False
    # and one that wouldn't restore is refused before anything changes
    before = client.get("/api/ledger").json()
    assert client.post("/api/backups/manual-2020-01-02-000000.json/restore").status_code == 400
    assert client.get("/api/ledger").json() == before


def test_a_backup_can_be_read_to_show_what_restoring_it_would_change(client, settings):
    client.put("/api/settings", json=settings)
    client.put("/api/years/2026", json={"actual": {"01": {"ess_0": 18000}}, "budget": {}, "plan": {}, "notes": {}})
    name = client.post("/api/backups").json()["name"]
    client.put("/api/years/2026", json={"actual": {"01": {"ess_0": 25000}}, "budget": {}, "plan": {}, "notes": {}})
    shown = client.get(f"/api/backups/{name}").json()
    assert shown["years"]["2026"]["actual"]["01"]["ess_0"] == 18000 and shown["settings"]["currency"] == "KES"
    assert client.get("/api/ledger").json()["years"]["2026"]["actual"]["01"]["ess_0"] == 25000  # nothing changed
    assert client.get("/api/backups/..%2Fsettings.json").status_code in (400, 404)


@pytest.mark.parametrize("name", ["../settings.json", "auto-2026.json.bak", "other-2026-01-01.json"])
def test_only_backups_can_be_read(client, name):
    assert client.get(f"/api/backups/{name}").status_code in (400, 404)
