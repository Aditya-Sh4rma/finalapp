import asyncio

from backend.app.services import bot_notify


def test_start_command_sends_miniapp_button(monkeypatch):
    calls = []

    async def fake_api(method, payload):
        calls.append((method, payload))
        return {"message_id": 1}

    monkeypatch.setattr(bot_notify, "_api", fake_api)

    handled = asyncio.run(bot_notify.handle_message_update({
        "text": "/start",
        "from": {"id": 42, "is_bot": False},
        "chat": {"id": 42, "type": "private"},
    }))

    assert handled is True
    assert len(calls) == 1
    method, payload = calls[0]
    assert method == "sendMessage"
    assert payload["text"].startswith("Welcome to Waifu Realm.")
    assert "\U0001F600" not in payload["text"]
    button = payload["reply_markup"]["inline_keyboard"][0][0]
    assert button["text"] == "Start Mini App"
    assert button["web_app"]["url"].startswith("https://")


def test_non_private_or_other_commands_are_ignored(monkeypatch):
    calls = []

    async def fake_api(method, payload):
        calls.append((method, payload))
        return {"message_id": 1}

    monkeypatch.setattr(bot_notify, "_api", fake_api)

    assert asyncio.run(bot_notify.handle_message_update({
        "text": "/start",
        "from": {"id": 42, "is_bot": False},
        "chat": {"id": -100, "type": "group"},
    })) is False
    assert asyncio.run(bot_notify.handle_message_update({
        "text": "/help",
        "from": {"id": 42, "is_bot": False},
        "chat": {"id": 42, "type": "private"},
    })) is False
    assert calls == []


def test_group_play_creates_public_room_with_join_button(monkeypatch):
    from backend.app.music import rooms

    monkeypatch.setattr(rooms, "ROOMS", {})
    monkeypatch.setattr(bot_notify, "_group_locks", {})
    calls = []

    async def fake_api(method, payload):
        calls.append((method, payload))
        return {"message_id": 77}

    monkeypatch.setattr(bot_notify, "_api", fake_api)

    pending = []

    def fake_spawn(coro):
        pending.append(coro)
        coro.close()

    monkeypatch.setattr(bot_notify, "_spawn_group", fake_spawn)

    message = {
        "text": "/play Kesariya",
        "from": {"id": 42, "is_bot": False, "first_name": "Aarav"},
        "chat": {"id": -100123, "type": "supergroup", "title": "Music"},
    }
    assert asyncio.run(bot_notify.handle_message_update(message)) is True

    assert len(rooms.ROOMS) == 1
    room = next(iter(rooms.ROOMS.values()))
    assert room["host_id"] == 42
    assert room["group_chat_id"] == -100123
    assert room["visibility"] == "public"
    assert room["members"][42]["name"] == "Aarav"
    assert len(pending) == 1
    assert len(calls) == 1
    method, payload = calls[0]
    assert method == "sendMessage"
    assert "Aarav created a listening room!" in payload["text"]
    assert "Now Playing: Kesariya" in payload["text"]
    assert 'Room Code: "' in payload["text"]
    assert "Join the room and listen together!" in payload["text"]
    button = payload["reply_markup"]["inline_keyboard"][0][0]
    assert button["text"] == "🎵 Join Room"
    assert "startapp=join_" in button["url"]

    calls.clear()
    assert asyncio.run(bot_notify.handle_message_update({
        **message, "text": "/play Another Song",
    })) is True
    assert len(rooms.ROOMS) == 1
    method, payload = calls[0]
    assert method == "sendMessage"
    assert "already live" in payload["text"]
    assert "won't" in payload["text"]
