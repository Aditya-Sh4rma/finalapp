"""Music WebSocket transport and ban-enforcement regression tests."""
import asyncio
import base64

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

import backend.app.main as main
import backend.app.music.router as music_router
from backend.app.auth import TgUser
from backend.app.utils import ApiError


class FakeWebSocket:
    def __init__(self, query=None, protocols=""):
        self.query_params = dict(query or {})
        self.headers = {"sec-websocket-protocol": protocols}


def _auth_protocol(init_data: str) -> str:
    encoded = base64.urlsafe_b64encode(init_data.encode()).decode().rstrip("=")
    return f"tma, auth.{encoded}"


@pytest.mark.asyncio
async def test_ws_rejects_initdata_in_query_string(monkeypatch):
    monkeypatch.setattr(music_router.settings, "DEV_MODE", False)

    async def forbidden(_token):
        raise AssertionError("query-string initData must not be accepted")

    monkeypatch.setattr(music_router, "validate_init_data", forbidden)
    ws = FakeWebSocket(query={"token": "stolen-initdata", "room": "mr1"})
    with pytest.raises(ApiError):
        await music_router.ws_auth(ws)


@pytest.mark.asyncio
async def test_ws_reads_initdata_from_subprotocol(monkeypatch):
    monkeypatch.setattr(music_router.settings, "DEV_MODE", False)

    async def fake_validate(token):
        assert token == "signed-initdata"
        return TgUser({"id": 42, "first_name": "Tester"}, verified=True)

    async def allow(_uid):
        return None

    monkeypatch.setattr(music_router, "validate_init_data", fake_validate)
    monkeypatch.setattr(music_router, "_reject_banned", allow)
    ws = FakeWebSocket(protocols=_auth_protocol("signed-initdata"))
    user = await music_router.ws_auth(ws)
    assert user.id == 42


@pytest.mark.asyncio
async def test_ws_rejects_banned_user_at_handshake(monkeypatch):
    monkeypatch.setattr(music_router.settings, "DEV_MODE", False)

    async def fake_validate(_token):
        return TgUser({"id": 42, "first_name": "Tester"}, verified=True)

    async def reject(_uid):
        raise HTTPException(status_code=403, detail="This account is suspended")

    monkeypatch.setattr(music_router, "validate_init_data", fake_validate)
    monkeypatch.setattr(music_router, "_reject_banned", reject)
    ws = FakeWebSocket(protocols=_auth_protocol("signed-initdata"))
    with pytest.raises(HTTPException) as exc:
        await music_router.ws_auth(ws)
    assert exc.value.status_code == 403


def test_ws_handshake_selects_only_public_subprotocol(monkeypatch):
    monkeypatch.setattr(music_router.settings, "DEV_MODE", False)

    async def fake_validate(token):
        assert token == "signed-initdata"
        return TgUser({"id": 42, "first_name": "Tester"}, verified=True)

    async def allow(_uid):
        return None

    async def fake_register(_rid, uid):
        assert uid == 42
        return {"id": "mr1"}, asyncio.Queue()

    monkeypatch.setattr(music_router, "validate_init_data", fake_validate)
    monkeypatch.setattr(music_router, "_reject_banned", allow)
    monkeypatch.setattr(music_router.rooms, "register_ws", fake_register)
    monkeypatch.setattr(music_router.rooms, "unregister_ws",
                        lambda *a, **k: None)
    monkeypatch.setattr(music_router.rooms, "serialize",
                        lambda *a, **k: {"room_id": "mr1"})

    app = FastAPI()
    app.include_router(music_router.router, prefix="/api/v1")
    with TestClient(app).websocket_connect(
            "/api/v1/music/ws?room=mr1",
            subprotocols=_auth_protocol("signed-initdata").split(", ")) as ws:
        assert ws.accepted_subprotocol == "tma"
        assert ws.receive_json() == {"t": "state", "room_id": "mr1"}


def test_leave_beacon_requires_authorization(monkeypatch):
    monkeypatch.setattr(music_router.settings, "DEV_MODE", False)
    client = TestClient(main.app)
    # The old endpoint accepted initData in the URL. It must now require the
    # normal Authorization: tma <initData> header and ignore query tokens.
    resp = client.post(
        "/api/v1/music/rooms/mr1/leave-beacon?token=stolen-initdata")
    assert resp.status_code == 401
