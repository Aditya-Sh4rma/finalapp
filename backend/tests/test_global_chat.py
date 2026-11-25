import asyncio
from datetime import timedelta

import pytest
from bson import ObjectId
from pydantic import ValidationError

import backend.app.premium as premium
import backend.app.services.global_chat as gc
from backend.app.auth import TgUser
from backend.app.utils import ApiError, iso, utcnow
from backend.app.routers.chat import GlobalSendBody


class FakeCursor:
    def __init__(self, rows):
        self.rows = list(rows)

    def sort(self, key, direction):
        self.rows.sort(key=lambda d: d.get(key), reverse=direction < 0)
        return self

    def limit(self, count):
        self.rows = self.rows[:count]
        return self

    def __aiter__(self):
        self._it = iter(self.rows)
        return self

    async def __anext__(self):
        try:
            return next(self._it)
        except StopIteration:
            raise StopAsyncIteration


def _match(doc, flt):
    for key, want in flt.items():
        value = doc.get(key)
        if isinstance(want, dict):
            if "$gt" in want and not (value is not None and value > want["$gt"]):
                return False
            if "$lt" in want and not (value is not None and value < want["$lt"]):
                return False
            if "$ne" in want and value == want["$ne"]:
                return False
            if "$in" in want and value not in want["$in"]:
                return False
        elif value != want:
            return False
    return True


def _set_path(doc, path, value):
    parts = path.split(".")
    target = doc
    for part in parts[:-1]:
        target = target.setdefault(part, {})
    target[parts[-1]] = value


class FakeCollection:
    def __init__(self, rows=None):
        self.rows = [dict(r) for r in (rows or [])]

    async def find_one(self, flt, projection=None):
        for doc in self.rows:
            if _match(doc, flt):
                return dict(doc)
        return None

    def find(self, flt, projection=None):
        return FakeCursor([dict(r) for r in self.rows if _match(r, flt)])

    async def insert_one(self, doc):
        row = dict(doc)
        row.setdefault("_id", ObjectId())

        class Result:
            inserted_id = row["_id"]

        self.rows.append(row)
        return Result()

    async def update_one(self, flt, update, upsert=False):
        for doc in self.rows:
            if _match(doc, flt):
                for key, value in (update.get("$set") or {}).items():
                    _set_path(doc, key, value)
                for key, value in (update.get("$max") or {}).items():
                    if doc.get(key) is None or value > doc[key]:
                        doc[key] = value
                return
        if upsert:
            row = dict(flt)
            for key, value in (update.get("$set") or {}).items():
                _set_path(row, key, value)
            for key, value in (update.get("$max") or {}).items():
                row[key] = value
            row.setdefault("_id", ObjectId())
            self.rows.append(row)

    async def update_many(self, flt, update):
        for doc in self.rows:
            if _match(doc, flt):
                for key, value in (update.get("$set") or {}).items():
                    _set_path(doc, key, value)

    async def count_documents(self, flt):
        return sum(1 for doc in self.rows if _match(doc, flt))


@pytest.fixture
def store(monkeypatch):
    messages = FakeCollection()
    users = FakeCollection()
    reports = FakeCollection()
    monkeypatch.setattr(gc, "global_messages", messages)
    monkeypatch.setattr(gc, "miniapp_users", users)
    monkeypatch.setattr(gc, "chat_reports", reports)
    monkeypatch.setattr(gc, "_spawn", lambda coro: coro.close())

    async def fake_card(doc):
        uid = int(doc.get("telegram_id") or doc.get("id"))
        return {
            "id": uid,
            "name": doc.get("display_name") or f"Player {uid}",
            "username": doc.get("username"),
            "photo_url": None,
            "premium_style": premium.effective_style(doc),
        }

    async def fake_card_map(ids, fallback_docs=None):
        out = {}
        for uid in ids:
            doc = next(
                (x for x in users.rows if x.get("telegram_id") == uid),
                {"telegram_id": uid, "display_name": f"Player {uid}"},
            )
            out[uid] = await fake_card(doc)
        return out

    from backend.app.services import profile_view

    monkeypatch.setattr(profile_view, "profile_card", fake_card)
    monkeypatch.setattr(profile_view, "profile_card_map", fake_card_map)
    gc.reset_rate_limits()
    return {"messages": messages, "users": users, "reports": reports}


def tg(uid=42, name="Alice"):
    return TgUser({"id": uid, "first_name": name, "username": f"u{uid}"})


def test_effective_style_free_premium_and_expiry():
    free = premium.effective_style({})
    assert free["premium"] is False
    assert free["name_color"] == premium.FREE_NAME_COLOR

    doc = {
        "premium_until": utcnow() + timedelta(days=1),
        "name_color_id": "mint",
        "bubble_style_id": "violet",
        "badge_id": "star",
    }
    styled = premium.effective_style(doc)
    assert styled["premium"] is True
    assert styled["name_color"] == "#5BE0A8"
    assert styled["bubble_border"] == "#C19BFF"
    assert styled["badge_id"] == "star"

    expired = dict(doc, premium_until=utcnow() - timedelta(seconds=1))
    assert premium.effective_style(expired)["premium"] is False
    assert premium.effective_style(expired)["name_color"] == premium.FREE_NAME_COLOR


def test_invalid_palette_ids_fall_back_to_defaults():
    doc = {
        "premium_until": utcnow() + timedelta(days=1),
        "name_color_id": "not-real",
        "bubble_style_id": "nope",
        "badge_id": "nada",
    }
    style = premium.effective_style(doc)
    assert style["name_color_id"] == premium.DEFAULT_NAME_COLOR_ID
    assert style["bubble_style_id"] == premium.DEFAULT_BUBBLE_STYLE_ID


def test_text_limits_follow_plan():
    assert premium.text_limit({}) == 200
    assert premium.text_limit(
        {"premium_until": utcnow() + timedelta(days=1)}) == 500


def test_global_send_body_rejects_media_fields():
    with pytest.raises(ValidationError):
        GlobalSendBody(type="text", text="hi", image_url="https://x/y.png")
    with pytest.raises(ValidationError):
        GlobalSendBody(type="text", text="hi", message_type="image")
    assert GlobalSendBody(type="text", text="hi").text == "hi"


@pytest.mark.asyncio
async def test_text_send_and_plan_limit(store):
    await gc.send_global(tg(), "text", "hello")
    assert store["messages"].rows[0]["text"] == "hello"

    gc.reset_rate_limits()
    with pytest.raises(ApiError) as err:
        await gc.send_global(tg(), "text", "x" * 201)
    assert err.value.code == "MESSAGE_TOO_LONG"

    store["users"].rows[0].update({
        "display_name": "Alice",
        "premium_until": utcnow() + timedelta(days=1),
        "name_color_id": "gold",
        "bubble_style_id": "gold",
        "badge_id": "star",
    })
    gc.reset_rate_limits()
    sent = await gc.send_global(tg(), "text", "x" * 400)
    assert sent["style"]["premium"] is True
    assert len(sent["text"]) == 400


@pytest.mark.asyncio
async def test_send_rejects_media_only_types(store):
    with pytest.raises(ApiError) as err:
        await gc.send_global(tg(), "image", "hi")
    assert err.value.code == "INVALID_MESSAGE_TYPE"
    with pytest.raises(ApiError):
        await gc.send_global(tg(), "text", "   ")
    with pytest.raises(ApiError):
        await gc.send_global(tg(), "text", "hi", sticker_id="s1")


@pytest.mark.asyncio
async def test_rate_limits(store, monkeypatch):
    ticks = iter([0.0, 0.1])
    monkeypatch.setattr(gc, "_monotonic", lambda: next(ticks))
    monkeypatch.setattr(gc.settings, "CHAT_RATE_PER_SECOND", 1)
    monkeypatch.setattr(gc.settings, "CHAT_RATE_PER_10_SECONDS", 5)
    await gc.send_global(tg(), "text", "one")
    with pytest.raises(ApiError) as err:
        await gc.send_global(tg(), "text", "two")
    assert err.value.status_code == 429
    assert err.value.detail == "Slow down a little."


@pytest.mark.asyncio
async def test_rate_limit_ten_second_window(monkeypatch):
    times = iter([0.0, 1.1, 2.2, 3.3, 4.4, 5.5])
    monkeypatch.setattr(gc, "_monotonic", lambda: next(times))
    monkeypatch.setattr(gc.settings, "CHAT_RATE_PER_SECOND", 1)
    monkeypatch.setattr(gc.settings, "CHAT_RATE_PER_10_SECONDS", 5)
    gc.reset_rate_limits()
    for _ in range(5):
        gc._check_rate(7)
    with pytest.raises(ApiError) as err:
        gc._check_rate(7)
    assert err.value.code == "RATE_LIMITED"


@pytest.mark.asyncio
async def test_premium_sticker_gate(store, monkeypatch):
    from backend.app.services import stickers

    async def fake_find(sticker_id):
        return {
            "pack": {"set_name": "premium_pack", "premium": True},
            "sticker": {"id": sticker_id, "url": "https://x/s.webp",
                        "is_video": False},
        }

    monkeypatch.setattr(stickers, "find_sticker", fake_find)
    with pytest.raises(ApiError) as err:
        await gc.send_global(tg(), "sticker", sticker_id="s1")
    assert err.value.status_code == 403

    store["users"].rows.append({
        "telegram_id": 42,
        "premium_until": utcnow() + timedelta(days=1),
    })
    gc.reset_rate_limits()
    sent = await gc.send_global(tg(), "sticker", sticker_id="s1")
    assert sent["message_type"] == "sticker"
    assert sent["sticker_pack_id"] == "premium_pack"
    assert sent["sticker_url"] == "https://x/s.webp"


@pytest.mark.asyncio
async def test_reply_preview_and_missing_reply(store):
    gc.reset_rate_limits()
    with pytest.raises(ApiError) as err:
        await gc.send_global(
            tg(), "text", "hi",
            reply_to_message_id=str(ObjectId()))
    assert err.value.code == "REPLY_NOT_FOUND"

    oid = ObjectId()
    store["messages"].rows.append({
        "_id": oid,
        "user_id": 99,
        "name": "Bob",
        "text": "original",
        "message_type": "text",
        "created_at": utcnow(),
    })
    gc.reset_rate_limits()
    sent = await gc.send_global(
        tg(), "text", "reply", reply_to_message_id=str(oid))
    assert sent["reply_preview"]["id"] == str(oid)
    assert sent["reply_preview"]["name"] == "Bob"
    assert sent["reply_preview"]["text"] == "original"


@pytest.mark.asyncio
async def test_delete_only_own_and_updates_quotes(store):
    own = ObjectId()
    parent = ObjectId()
    store["messages"].rows.extend([
        {"_id": own, "user_id": 42, "name": "Alice", "text": "hi",
         "message_type": "text", "created_at": utcnow()},
        {"_id": parent, "user_id": 99, "name": "Bob", "text": "yo",
         "message_type": "text", "created_at": utcnow(),
         "reply_to_message_id": str(own),
         "reply_preview": {"id": str(own), "name": "Alice", "text": "hi"}},
    ])

    with pytest.raises(ApiError) as err:
        await gc.delete_message(tg(42), str(parent))
    assert err.value.status_code == 403

    await gc.delete_message(tg(42), str(own))
    deleted = next(r for r in store["messages"].rows if r["_id"] == own)
    assert deleted["deleted"] is True
    assert deleted["text"] is None
    quote = next(r for r in store["messages"].rows if r["_id"] == parent)
    assert quote["reply_preview"]["deleted"] is True
    assert quote["reply_preview"]["text"] == ""


@pytest.mark.asyncio
async def test_report_stores_row(store):
    oid = ObjectId()
    store["messages"].rows.append({
        "_id": oid, "user_id": 99, "name": "Bob", "text": "bad",
        "message_type": "text", "created_at": utcnow(),
    })
    await gc.report_message(tg(42), str(oid), "spam")
    assert len(store["reports"].rows) == 1
    assert store["reports"].rows[0]["message_id"] == str(oid)
    assert store["reports"].rows[0]["message_user_id"] == 99
    assert store["reports"].rows[0]["reporter_id"] == 42
    assert store["reports"].rows[0]["reason"] == "spam"


class SlowFakeCollection(FakeCollection):
    """Force every concurrent reporter to pass the check before inserting."""

    async def find_one(self, flt, projection=None):
        await asyncio.sleep(0.01)
        return await super().find_one(flt, projection)

    async def insert_one(self, doc):
        await asyncio.sleep(0.01)
        return await super().insert_one(doc)


@pytest.mark.asyncio
async def test_concurrent_reports_are_deduplicated(store, monkeypatch):
    oid = ObjectId()
    store["messages"].rows.append({
        "_id": oid, "user_id": 99, "name": "Bob", "text": "bad",
        "message_type": "text", "created_at": utcnow(),
    })
    reports = SlowFakeCollection()
    monkeypatch.setattr(gc, "chat_reports", reports)

    await asyncio.gather(*[
        gc.report_message(tg(42), str(oid), "spam") for _ in range(5)
    ])

    assert len(reports.rows) == 1


@pytest.mark.asyncio
async def test_sticker_pack_premium_uses_new_expiry_field(monkeypatch):
    import backend.app.db as db
    import backend.app.routers.chat as chat_router
    import backend.app.services.stickers as stickers

    class ProjectedUsers:
        async def find_one(self, flt, projection=None):
            doc = {
                "telegram_id": 42,
                "premium_expires_at": utcnow() + timedelta(days=5),
            }
            if projection:
                return {k: doc[k] for k in projection if k in doc}
            return doc

    async def fake_set(_name):
        return {"count": 1, "stickers": []}

    monkeypatch.setattr(db, "miniapp_users", ProjectedUsers())
    monkeypatch.setattr(stickers, "STICKER_PACKS",
                        [{"set_name": "premium-pack", "premium": True}])
    monkeypatch.setattr(stickers, "fetch_sticker_set", fake_set)

    out = await chat_router.list_sticker_packs(tg(42))
    assert out["packs"][0]["locked"] is False


@pytest.mark.asyncio
async def test_premium_info_and_style_updates(monkeypatch):
    users = FakeCollection([{
        "telegram_id": 42,
        "premium_until": utcnow() + timedelta(days=2),
        "name_color_id": "gold",
        "bubble_style_id": "gold",
        "badge_id": "star",
    }])
    monkeypatch.setattr(premium, "miniapp_users", users)

    info = await premium.info_for_user(42)
    assert info["active"] is True
    assert info["text_limit"] == 500
    assert info["limits"] == {
        "free": {"chat": 200, "bio": 150, "pins": 3},
        "premium": {"chat": 500, "bio": 300, "pins": 9},
    }

    updated = await premium.set_style(
        42, name_color_id="mint", bubble_style_id="violet")
    assert updated["stored"]["name_color_id"] == "mint"
    assert updated["style"]["name_color"] == "#5BE0A8"
    assert updated["style"]["bubble_border"] == "#C19BFF"

    with pytest.raises(ApiError) as err:
        await premium.set_style(42, name_color_id="#ffffff")
    assert err.value.code == "INVALID_PREMIUM_STYLE"

    users.rows[0]["premium_until"] = utcnow() - timedelta(seconds=1)
    expired = await premium.info_for_user(42)
    assert expired["active"] is False
    assert expired["stored"]["name_color_id"] == "mint"
    assert expired["style"]["premium"] is False
    assert expired["text_limit"] == 200
    with pytest.raises(ApiError) as err:
        await premium.set_style(42, name_color_id="rose")
    assert err.value.status_code == 403


@pytest.mark.asyncio
async def test_pagination_order_and_cursors(store):
    base = utcnow() - timedelta(minutes=30)
    for i in range(25):
        store["messages"].rows.append({
            "_id": ObjectId(),
            "user_id": 100 + (i % 3),
            "name": f"P{i}",
            "text": f"m{i}",
            "message_type": "text",
            "deleted": False,
            "created_at": base + timedelta(minutes=i),
        })

    latest = await gc.list_global(limit=20)
    assert [m["text"] for m in latest] == [f"m{i}" for i in range(5, 25)]

    older = await gc.list_global(before_iso=latest[0]["created_at"], limit=20)
    assert [m["text"] for m in older] == [f"m{i}" for i in range(0, 5)]

    fresher = await gc.list_global(after_iso=iso(base + timedelta(minutes=20)),
                                   limit=20)
    assert [m["text"] for m in fresher] == [f"m{i}" for i in range(21, 25)]
