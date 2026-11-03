import pytest
from fastapi import HTTPException
from starlette.requests import Request

import backend.app.auth as auth


def _request(headers=None, query=b"", client=("127.0.0.1", 1234)):
    raw_headers = [
        (k.lower().encode(), v.encode()) for k, v in (headers or {}).items()
    ]
    return Request({
        "type": "http",
        "method": "GET",
        "path": "/api/v1/me",
        "headers": raw_headers,
        "query_string": query,
        "client": client,
    })


@pytest.fixture(autouse=True)
def dev_settings(monkeypatch):
    monkeypatch.setattr(auth.settings, "DEV_KEY", "test-dev-key")
    monkeypatch.setattr(auth.settings, "DEV_MODE", True)


def test_dev_auth_requires_key():
    with pytest.raises(HTTPException) as exc:
        auth.dev_auth_from_values("42", "wrong")
    assert exc.value.status_code == 401
    assert exc.value.detail == auth.DEV_AUTH_ERROR


def test_dev_auth_missing_key_and_id_are_generic():
    details = set()
    for dev_id, dev_key in ((None, None), ("42", None),
                            (None, "test-dev-key"), ("not-a-number", "test-dev-key")):
        with pytest.raises(HTTPException) as exc:
            auth.dev_auth_from_values(dev_id, dev_key)
        assert exc.value.status_code == 401
        details.add(exc.value.detail)
    assert details == {auth.DEV_AUTH_ERROR}


def test_dev_auth_fails_closed_without_server_key(monkeypatch):
    monkeypatch.setattr(auth.settings, "DEV_KEY", "")
    with pytest.raises(HTTPException) as exc:
        auth.dev_auth_from_values("42", "anything")
    assert exc.value.status_code == 401
    assert "DEV_KEY" in exc.value.detail


def test_dev_auth_returns_unverified_user():
    user = auth.dev_auth_from_values("42", "test-dev-key")
    assert user.id == 42
    assert user.verified is False
    assert user.username == "dev_42"


def test_dev_auth_accepts_header_and_query_key():
    by_header = auth._dev_user(_request(headers={
        "X-Dev-Id": "42", "X-Dev-Key": "test-dev-key",
    }))
    by_query = auth._dev_user(_request(
        query=b"dev_id=42&dev_key=test-dev-key"))
    assert by_header.id == by_query.id == 42


@pytest.mark.asyncio
async def test_verified_tma_auth_takes_precedence_over_dev(monkeypatch):
    calls = []

    async def fake_validate(init_data):
        calls.append(init_data)
        return auth.TgUser({"id": 7}, verified=True)

    monkeypatch.setattr(auth, "validate_init_data", fake_validate)
    user = await auth.get_current_user(
        _request(headers={"Authorization": "tma signed-data"}),
        "tma signed-data",
    )
    assert user.id == 7
    assert user.verified is True
    assert calls == ["signed-data"]
