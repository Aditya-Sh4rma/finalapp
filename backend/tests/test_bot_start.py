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
