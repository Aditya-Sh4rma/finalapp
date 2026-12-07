"""Disk cache and immutable response tests for Global Chat stickers."""
import asyncio
import os
import re

import pytest
from fastapi import HTTPException

import backend.app.routers.chat as chat_router
from backend.app.services import stickers


FILE_ID = (
    "CAACAgIAAxUAAWrx_jm8cG6yUZylagwMa7EIOVK7AALDgAACGl2QSGG0C-"
    "VwZrYyPQQ"
)
PAYLOAD = b"RIFF\x00\x00\x00\x00WEBP" + b"x" * 200


def _fake_download(calls, payload=PAYLOAD, delay=0.0):
    async def download(file_path, destination):
        calls.append(file_path)
        if delay:
            await asyncio.sleep(delay)
        fd = os.open(
            destination, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "wb") as fh:
            fh.write(payload)
        return True
    return download


def _use_temp_cache(monkeypatch, tmp_path, max_files=100):
    monkeypatch.setattr(stickers, "CACHE_DIR", tmp_path / "cache")
    monkeypatch.setattr(stickers, "CACHE_MAX_FILES", max_files)
    monkeypatch.setattr(stickers, "CACHE_MAX_BYTES", 10 * 1024 * 1024)


async def _send(response):
    """Drive a FileResponse through ASGI and return the body bytes."""
    body = []

    async def send(message):
        if message["type"] == "http.response.body":
            body.append(message.get("body", b""))

    async def receive():
        return {"type": "http.disconnect"}

    await response(
        {"type": "http", "method": "GET", "headers": []}, receive, send)
    return b"".join(body)


@pytest.mark.asyncio
async def test_disk_cache_is_hashed_and_avoids_second_download(
        tmp_path, monkeypatch):
    _use_temp_cache(monkeypatch, tmp_path)
    calls = []
    monkeypatch.setattr(
        stickers, "_download_telegram_file", _fake_download(calls))

    first = await stickers.fetch_and_cache_sticker(
        FILE_ID, "stickers/file_1.webp")
    second = await stickers.fetch_and_cache_sticker(
        FILE_ID, "stickers/file_1.webp")

    assert first is not None
    assert second == first
    assert calls == ["stickers/file_1.webp"]
    assert re.fullmatch(r"[0-9a-f]{64}\.webp", first.name)
    assert FILE_ID not in str(first)
    assert first.read_bytes().startswith(b"RIFF")
    assert first.stat().st_mode & 0o777 == 0o600
    assert first.parent.stat().st_mode & 0o777 == 0o700


@pytest.mark.asyncio
async def test_cached_sticker_response_is_immutable(tmp_path, monkeypatch):
    _use_temp_cache(monkeypatch, tmp_path)
    monkeypatch.setattr(
        stickers, "_download_telegram_file", _fake_download([]))
    path = await stickers.fetch_and_cache_sticker(
        FILE_ID, "stickers/file_1.webp")
    assert path is not None

    response = await chat_router.serve_sticker_file(FILE_ID)

    assert response.status_code == 200
    assert response.media_type == "image/webp"
    assert response.headers["cache-control"] == \
        "public, max-age=31536000, immutable"
    assert await _send(response) == PAYLOAD
    assert stickers._cache_key(FILE_ID) not in stickers._CACHE_PINS


@pytest.mark.asyncio
async def test_route_cache_miss_downloads_once(tmp_path, monkeypatch):
    _use_temp_cache(monkeypatch, tmp_path)
    calls = []
    monkeypatch.setattr(
        stickers, "_download_telegram_file", _fake_download(calls))

    async def allowed(_file_id):
        return True

    async def resolve(_file_id):
        return "stickers/file_2.webp"

    monkeypatch.setattr(stickers, "is_allowed_media", allowed)
    monkeypatch.setattr(stickers, "resolve_file_path", resolve)

    first = await chat_router.serve_sticker_file(FILE_ID)
    assert first.headers["cache-control"] == \
        "public, max-age=31536000, immutable"
    assert await _send(first) == PAYLOAD
    assert calls == ["stickers/file_2.webp"]

    second = await chat_router.serve_sticker_file(FILE_ID)
    assert second.media_type == "image/webp"
    assert await _send(second) == PAYLOAD
    assert calls == ["stickers/file_2.webp"]


@pytest.mark.asyncio
async def test_legacy_media_path_is_supported_and_cached(tmp_path, monkeypatch):
    _use_temp_cache(monkeypatch, tmp_path)
    calls = []
    monkeypatch.setattr(
        stickers, "_download_telegram_file", _fake_download(calls))
    resource = "thumbnails/file_25138.webp"
    monkeypatch.setattr(stickers, "_MESSAGE_MEDIA", {resource})

    first = await chat_router.serve_sticker_file(resource)
    assert first.status_code == 200
    assert await _send(first) == PAYLOAD
    assert calls == [resource]

    second = await chat_router.serve_sticker_file(resource)
    assert second.status_code == 200
    assert await _send(second) == PAYLOAD
    assert calls == [resource]


@pytest.mark.asyncio
async def test_unreferenced_legacy_path_is_rejected(tmp_path, monkeypatch):
    _use_temp_cache(monkeypatch, tmp_path)
    monkeypatch.setattr(stickers, "_MEDIA_IDS", set())
    monkeypatch.setattr(stickers, "_MESSAGE_MEDIA", set())
    monkeypatch.setattr(stickers, "_MESSAGE_MEDIA_AT", 1e18)
    monkeypatch.setattr(stickers, "_WARMED_AT", 1.0)

    async def fail(*_args):
        raise AssertionError("unreferenced media must not be downloaded")

    monkeypatch.setattr(stickers, "_download_telegram_file", fail)

    with pytest.raises(HTTPException) as exc:
        await chat_router.serve_sticker_file("stickers/random_but_valid.webp")
    assert exc.value.status_code == 404
    assert exc.value.headers["Cache-Control"] == "no-store"


@pytest.mark.asyncio
async def test_concurrent_cache_misses_download_once(tmp_path, monkeypatch):
    _use_temp_cache(monkeypatch, tmp_path)
    calls = []
    monkeypatch.setattr(
        stickers, "_download_telegram_file",
        _fake_download(calls, delay=0.05))

    results = await asyncio.gather(*(
        stickers.fetch_and_cache_sticker(FILE_ID, "stickers/file_3.webp")
        for _ in range(8)
    ))

    assert len(set(results)) == 1
    assert results[0] is not None
    assert calls == ["stickers/file_3.webp"]


@pytest.mark.asyncio
async def test_unknown_file_id_is_rejected_before_telegram(
        tmp_path, monkeypatch):
    _use_temp_cache(monkeypatch, tmp_path)

    async def deny(_file_id):
        return False

    async def fail(_file_id):
        raise AssertionError("resolve_file_path must not run")

    monkeypatch.setattr(stickers, "is_allowed_media", deny)
    monkeypatch.setattr(stickers, "resolve_file_path", fail)

    with pytest.raises(HTTPException) as exc:
        await chat_router.serve_sticker_file(FILE_ID)
    assert exc.value.status_code == 404
    assert exc.value.headers["Cache-Control"] == "no-store"


@pytest.mark.asyncio
async def test_allowlist_only_accepts_configured_pack_media(monkeypatch):
    monkeypatch.setattr(stickers, "_SET_CACHE", {
        "set:test": {
            "stickers": [{
                "url": f"/api/v1/chat/stickers/file/{FILE_ID}",
                "preview_url": f"/api/v1/chat/stickers/file/{FILE_ID}",
            }],
            "expires": float("inf"),
        },
    })
    monkeypatch.setattr(stickers, "_MEDIA_IDS", set())
    monkeypatch.setattr(stickers, "_MESSAGE_MEDIA", set())
    monkeypatch.setattr(stickers, "_WARMED_AT", 1.0)

    assert await stickers.is_allowed_media(FILE_ID)
    assert not await stickers.is_allowed_media("CAACAgIAAxUAAWrx_other")


@pytest.mark.asyncio
async def test_existing_message_stickers_stay_allowed(monkeypatch):
    class FakeMessages:
        async def distinct(self, field, _query):
            if field == "sticker_url":
                return [
                    f"/api/v1/chat/stickers/file/{FILE_ID}",
                    "/api/v1/chat/stickers/file/thumbnails/file_1.webp",
                    "https://example.com/not-a-sticker",
                ]
            return ["CAACAgIAAxUAAWrx_legacy"]

    monkeypatch.setattr("backend.app.db.global_messages", FakeMessages())
    monkeypatch.setattr(stickers, "_MESSAGE_MEDIA", set())
    monkeypatch.setattr(stickers, "_MESSAGE_MEDIA_AT", 0.0)
    monkeypatch.setattr(stickers, "_MEDIA_IDS", set())
    monkeypatch.setattr(stickers, "_WARMED_AT", 1.0)

    await stickers._refresh_message_media()

    assert FILE_ID in stickers._MESSAGE_MEDIA
    assert "thumbnails/file_1.webp" in stickers._MESSAGE_MEDIA
    assert "CAACAgIAAxUAAWrx_legacy" in stickers._MESSAGE_MEDIA
    assert "not-a-sticker" not in stickers._MESSAGE_MEDIA
    assert await stickers.is_allowed_media(FILE_ID)
    assert await stickers.is_allowed_media("thumbnails/file_1.webp")
    assert not await stickers.is_allowed_media("stickers/unknown.webp")


@pytest.mark.asyncio
async def test_failed_download_is_not_cached_or_marked_immutable(
        tmp_path, monkeypatch):
    _use_temp_cache(monkeypatch, tmp_path)
    calls = []

    async def broken(file_path, destination):
        calls.append(file_path)
        return False

    monkeypatch.setattr(stickers, "_download_telegram_file", broken)
    resource = "stickers/never_succeeds.webp"
    monkeypatch.setattr(stickers, "_MESSAGE_MEDIA", {resource})

    for _ in range(2):
        with pytest.raises(HTTPException) as exc:
            await chat_router.serve_sticker_file(resource)
        assert exc.value.status_code == 404
        assert exc.value.headers["Cache-Control"] == "no-store"

    assert calls == [resource]
    assert stickers.get_cached_sticker(resource) is None


@pytest.mark.asyncio
async def test_traversal_and_oversized_resources_are_rejected(tmp_path,
                                                              monkeypatch):
    _use_temp_cache(monkeypatch, tmp_path)

    async def deny(_file_id):
        raise AssertionError("no media lookup for invalid resources")

    monkeypatch.setattr(stickers, "is_allowed_media", deny)

    for bad in (
        "../../botTOKEN/getMe",
        "stickers/../../botTOKEN/getMe",
        "stickers\\file_1.webp",
        "stickers/file_1.webp\x00",
        "x" * 1025,
    ):
        with pytest.raises(HTTPException) as exc:
            await chat_router.serve_sticker_file(bad)
        assert exc.value.status_code == 404, bad


def test_file_ids_reject_path_characters():
    assert stickers.valid_file_id(FILE_ID)
    assert stickers.valid_file_id("abc_DEF-123=")
    for bad in ("", "../x", "a/b", "a\\b", "a b", "a\x00b", "x" * 513):
        assert not stickers.valid_file_id(bad), bad


@pytest.mark.asyncio
async def test_cache_sweep_enforces_file_cap(tmp_path, monkeypatch):
    _use_temp_cache(monkeypatch, tmp_path, max_files=2)
    calls = []
    monkeypatch.setattr(
        stickers, "_download_telegram_file", _fake_download(calls))

    for i in range(3):
        result = await stickers.fetch_and_cache_sticker(
            f"file-{i}", f"stickers/file_{i}.webp")
        assert result is not None

    stats = await stickers.prune_cache(force=True)
    assert stats["files"] <= 2
    assert stickers.cache_stats()["files"] <= 2


@pytest.mark.asyncio
async def test_cache_sweep_enforces_byte_cap(tmp_path, monkeypatch):
    _use_temp_cache(monkeypatch, tmp_path)
    monkeypatch.setattr(stickers, "CACHE_MAX_BYTES", 500)
    monkeypatch.setattr(
        stickers, "_download_telegram_file",
        _fake_download([], payload=b"x" * 200))

    for i in range(4):
        assert await stickers.fetch_and_cache_sticker(
            f"bytes-{i}", f"stickers/bytes_{i}.webp") is not None

    stats = await stickers.prune_cache(force=True)
    assert stats["bytes"] <= 400
    assert stickers.cache_stats()["bytes"] <= 400


@pytest.mark.asyncio
async def test_prune_never_deletes_a_pinned_sticker(tmp_path, monkeypatch):
    _use_temp_cache(monkeypatch, tmp_path, max_files=1)
    monkeypatch.setattr(
        stickers, "_download_telegram_file", _fake_download([]))

    paths = []
    for i in range(3):
        path = await stickers.fetch_and_cache_sticker(
            f"pinned-{i}", f"stickers/pinned_{i}.webp")
        assert path is not None
        paths.append(path)

    pin_key = stickers.pin_cached("pinned-0")
    try:
        await stickers.prune_cache(force=True)
        assert paths[0].exists()
        assert stickers._cache_key("pinned-0") in stickers._CACHE_PINS
    finally:
        stickers.unpin_cached(pin_key)

    assert stickers._cache_key("pinned-0") not in stickers._CACHE_PINS
    await stickers.fetch_and_cache_sticker(
        "pinned-3", "stickers/pinned_3.webp")
    await stickers.prune_cache(force=True)
    assert not paths[0].exists()
