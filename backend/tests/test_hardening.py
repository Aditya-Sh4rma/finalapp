"""HTTP hardening headers, log redaction and media-proxy checks."""
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

import backend.app.main as main
import backend.app.routers.chat as chat_router


def test_security_headers_are_present():
    resp = TestClient(main.app).get("/api/v1/healthz")
    assert resp.status_code == 200
    assert resp.headers.get("x-content-type-options") == "nosniff"
    assert resp.headers.get("referrer-policy") == "no-referrer"
    csp = resp.headers.get("content-security-policy", "")
    assert "frame-ancestors" in csp
    assert "web.telegram.org" in csp


def test_sticker_proxy_accepts_only_telegram_media_paths():
    assert chat_router._valid_media_path("stickers/file_0.webp")
    assert chat_router._valid_media_path("photos/file_12.jpg")
    assert chat_router._valid_media_path("videos/file_3.mp4")
    for bad in (
        "../../botTOKEN/getMe",
        "stickers/../../botTOKEN/getMe",
        "/stickers/file_0.webp",
        "stickers/file_0.svg",
        "stickers/file_0.webp?x=1",
        "stickers/file_0.webp#x",
        "stickers\\file_0.webp",
        "stickers/file_0.webp\x00",
    ):
        assert not chat_router._valid_media_path(bad), bad


@pytest.mark.asyncio
async def test_sticker_proxy_rejects_traversal_before_network():
    for bad in ("../../botTOKEN/getMe", "stickers/../../botTOKEN/getMe"):
        with pytest.raises(HTTPException) as exc:
            await chat_router.serve_sticker_file(bad)
        assert exc.value.status_code == 404


def test_access_log_redacts_music_auth_queries():
    import logging

    http_record = logging.LogRecord(
        "uvicorn.access", logging.INFO, __file__, 1,
        '%s - "%s %s HTTP/%s" %d',
        ("127.0.0.1", "GET",
         "/api/v1/music/ws?room=mr1&token=secret-initdata",
         "1.1", 101),
        None,
    )
    for flt in logging.getLogger("uvicorn.access").filters:
        flt.filter(http_record)
    assert "secret-initdata" not in str(http_record.args)
    assert "<redacted>" in str(http_record.args)

    # Uvicorn reports WebSocket handshakes through uvicorn.error.
    ws_record = logging.LogRecord(
        "uvicorn.error", logging.INFO, __file__, 1,
        '%s - "WebSocket %s" [accepted]',
        ("127.0.0.1:1234",
         "/api/v1/music/ws?room=mr1&token=secret-initdata"),
        None,
    )
    for flt in logging.getLogger("uvicorn.error").filters:
        flt.filter(ws_record)
    assert "secret-initdata" not in str(ws_record.args)
    assert "<redacted>" in str(ws_record.args)
