import hashlib
import hmac
import json
import time
from urllib.parse import urlencode

import pytest
from fastapi import HTTPException

import backend.app.auth as auth

TOKEN = "123456:test-token"


def signed(user, *, auth_date=None, include_auth_date=True, token=TOKEN):
    fields = {
        "query_id": "AAH-test",
        "user": json.dumps(user, separators=(",", ":")),
    }
    if include_auth_date:
        fields["auth_date"] = str(int(time.time()) if auth_date is None else auth_date)
    dcs = "\n".join(f"{k}={v}" for k, v in sorted(fields.items()))
    secret = hmac.new(b"WebAppData", token.encode(), hashlib.sha256).digest()
    fields["hash"] = hmac.new(secret, dcs.encode(), hashlib.sha256).hexdigest()
    return urlencode(fields)


class FakeSeen:
    def __init__(self):
        self.docs = {}

    async def find_one_and_update(self, flt, update, *, upsert=False,
                                  return_document=None):
        key = flt["hash"]
        if key in self.docs:
            return dict(self.docs[key])
        doc = dict(update["$setOnInsert"])
        if upsert:
            self.docs[key] = doc
        return dict(doc)

    async def find_one(self, flt):
        doc = self.docs.get(flt["hash"])
        return dict(doc) if doc else None


@pytest.fixture(autouse=True)
def auth_settings(monkeypatch):
    monkeypatch.setattr(auth.settings, "BOT_TOKEN", TOKEN)
    monkeypatch.setattr(auth.settings, "AUTH_MAX_AGE_SECONDS", 86400)
    fake = FakeSeen()
    monkeypatch.setattr(auth, "initdata_seen", fake)
    return fake


@pytest.mark.asyncio
async def test_valid_initdata_is_verified():
    user = await auth.validate_init_data(signed({"id": 42, "first_name": "A"}))
    assert user.id == 42
    assert user.verified is True


@pytest.mark.asyncio
async def test_missing_or_zero_auth_date_is_rejected():
    for data in (signed({"id": 42}, include_auth_date=False),
                 signed({"id": 42}, auth_date=0)):
        with pytest.raises(HTTPException) as exc:
            await auth.validate_init_data(data)
        assert exc.value.status_code == 401
        assert "auth_date" in exc.value.detail


@pytest.mark.asyncio
async def test_expired_initdata_is_rejected():
    with pytest.raises(HTTPException) as exc:
        await auth.validate_init_data(
            signed({"id": 42}, auth_date=int(time.time()) - 90000))
    assert exc.value.status_code == 401
    assert "expired" in exc.value.detail


@pytest.mark.asyncio
async def test_future_auth_date_is_rejected():
    # A correctly signed payload with a clock far in the future could
    # otherwise stay valid indefinitely (now - auth_date is negative).
    with pytest.raises(HTTPException) as exc:
        await auth.validate_init_data(
            signed({"id": 42}, auth_date=int(time.time()) + 3600))
    assert exc.value.status_code == 401
    assert "future" in exc.value.detail.lower()


@pytest.mark.asyncio
async def test_tampered_initdata_is_rejected():
    data = signed({"id": 42})
    tampered = data.replace("%22id%22%3A42", "%22id%22%3A43")
    with pytest.raises(HTTPException) as exc:
        await auth.validate_init_data(tampered)
    assert exc.value.status_code == 401
    assert "signature" in exc.value.detail


@pytest.mark.asyncio
async def test_empty_bot_token_fails_closed(monkeypatch):
    monkeypatch.setattr(auth.settings, "BOT_TOKEN", "")
    with pytest.raises(HTTPException) as exc:
        await auth.validate_init_data(signed({"id": 42}))
    assert exc.value.status_code == 401
    assert "not configured" in exc.value.detail


@pytest.mark.asyncio
async def test_same_initdata_is_reusable_for_same_user():
    data = signed({"id": 42})
    first = await auth.validate_init_data(data)
    second = await auth.validate_init_data(data)
    assert first.id == second.id == 42


@pytest.mark.asyncio
async def test_hash_replay_for_different_user_is_rejected():
    data = signed({"id": 42})
    await auth._remember_initdata(data, 42, int(time.time()))
    with pytest.raises(HTTPException) as exc:
        await auth._remember_initdata(data, 43, int(time.time()))
    assert exc.value.status_code == 401
