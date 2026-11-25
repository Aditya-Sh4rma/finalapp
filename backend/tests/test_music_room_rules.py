"""Server-side Music Room rules that the UI relies on."""
import pytest

from backend.app.music import commands, rooms
from backend.app.utils import utcnow


def _room():
    return {
        "id": "room-test",
        "host_id": 1,
        "members": {
            1: {"id": 1, "name": "Host", "connected": True},
            2: {"id": 2, "name": "Guest", "connected": True},
        },
        "current": None,
        "queue": [],
        "chat": [],
        "last_activity": utcnow(),
    }


@pytest.mark.asyncio
async def test_non_host_cannot_skip():
    room = _room()
    await commands.cmd_skip(room, {"id": 2})
    assert room["chat"][-1]["text"] == "Only the host can use /skip."


@pytest.mark.asyncio
async def test_non_host_cannot_pause():
    room = _room()
    await commands.cmd_pause(room, {"id": 2})
    assert room["chat"][-1]["text"] == "Only the host can use /pause."


@pytest.mark.asyncio
async def test_music_chat_rate_limits_fast_repeats():
    room = _room()
    await rooms.chat_message(room, {"id": 2}, "hello")
    with pytest.raises(rooms.RoomError) as err:
        await rooms.chat_message(room, {"id": 2}, "again")
    assert err.value.status_code == 429
    assert err.value.detail == "Slow down a little."
