"""Tests for the Earn Coins / Tasks service.

These use small in-memory collections; no MongoDB or Telegram network access.
"""
from datetime import datetime, timedelta, timezone

import pytest

import backend.app.services.tasks as tasks
from backend.app.auth import TgUser
from backend.app.config import settings
from backend.app.utils import ApiError


def _match(doc, flt):
    if not flt:
        return True
    for key, want in flt.items():
        if key == "$or":
            if not any(_match(doc, part) for part in want):
                return False
            continue
        value = doc.get(key)
        if isinstance(want, dict):
            if "$in" in want and value not in want["$in"]:
                return False
            if "$ne" in want and value == want["$ne"]:
                return False
            if "$exists" in want and (key in doc) != bool(want["$exists"]):
                return False
            if "$gte" in want and not (value is not None and value >= want["$gte"]):
                return False
            if "$gt" in want and not (value is not None and value > want["$gt"]):
                return False
            if "$lt" in want and not (value is not None and value < want["$lt"]):
                return False
            if "$lte" in want and not (value is not None and value <= want["$lte"]):
                return False
        elif value != want:
            return False
    return True


class Cursor:
    def __init__(self, rows):
        self.rows = list(rows)

    def sort(self, *_args):
        return self

    async def to_list(self, _limit=None):
        return [dict(row) for row in self.rows]

    def __aiter__(self):
        self._it = iter(self.rows)
        return self

    async def __anext__(self):
        try:
            return dict(next(self._it))
        except StopIteration:
            raise StopAsyncIteration


class FakeCollection:
    def __init__(self, docs=None, unique=None):
        self.docs = [dict(d) for d in (docs or [])]
        self.unique = unique or []
        self._id = 1

    async def find_one(self, flt=None, projection=None):
        for doc in self.docs:
            if _match(doc, flt or {}):
                return dict(doc)
        return None

    def find(self, flt=None, projection=None):
        return Cursor([d for d in self.docs if _match(d, flt or {})])

    async def insert_one(self, doc):
        for fields in self.unique:
            for existing in self.docs:
                if all(doc.get(f) == existing.get(f) for f in fields):
                    from pymongo.errors import DuplicateKeyError
                    raise DuplicateKeyError("duplicate")
        row = dict(doc)
        row.setdefault("_id", self._id)
        self._id += 1
        self.docs.append(row)
        return row

    async def find_one_and_update(self, flt, update, upsert=False,
                                  return_document=True):
        for doc in self.docs:
            if _match(doc, flt):
                self._apply(doc, update)
                return dict(doc)
        if upsert:
            row = {}
            for key, value in (update.get("$setOnInsert") or {}).items():
                row[key] = value
            self._apply(row, update)
            row.setdefault("_id", self._id)
            self._id += 1
            self.docs.append(row)
            return dict(row)
        return None

    async def update_one(self, flt, update, upsert=False):
        for doc in self.docs:
            if _match(doc, flt):
                self._apply(doc, update)
                return doc
        return None

    async def update_many(self, flt, update):
        for doc in self.docs:
            if _match(doc, flt):
                self._apply(doc, update)

    async def count_documents(self, flt):
        return sum(1 for doc in self.docs if _match(doc, flt))

    def _apply(self, doc, update):
        for key, value in (update.get("$set") or {}).items():
            doc[key] = value
        for key, value in (update.get("$inc") or {}).items():
            doc[key] = int(doc.get(key) or 0) + int(value)


@pytest.fixture
def fakes(monkeypatch):
    definitions = FakeCollection()
    claims = FakeCollection()
    reactions = FakeCollection()
    referrals = FakeCollection(unique=[("referrer_id", "invited_id")])
    users = FakeCollection(unique=[("referral_code",)])
    actions = FakeCollection()
    credits = []

    async def credit_once(user_id, amount, tx_type, source="", *, grant_key, **kw):
        if any(c["grant_key"] == grant_key for c in credits):
            return 0
        credits.append({"user_id": user_id, "amount": amount,
                        "tx_type": tx_type, "source": source,
                        "grant_key": grant_key})
        return amount

    for name, fake in (
        ("task_definitions", definitions),
        ("task_claims", claims),
        ("task_reactions", reactions),
        ("referral_rewards", referrals),
        ("miniapp_users", users),
        ("admin_actions", actions),
    ):
        monkeypatch.setattr(tasks, name, fake)
    monkeypatch.setattr(tasks.coins, "credit_once", credit_once)
    return {
        "definitions": definitions,
        "claims": claims,
        "reactions": reactions,
        "referrals": referrals,
        "users": users,
        "credits": credits,
    }


async def _async(value):
    return value


def _task(**overrides):
    now = datetime.now(timezone.utc)
    doc = {
        "task_id": "task_abc123",
        "title": "Open the news",
        "description": "Read the latest news",
        "type": "open_link",
        "category": "daily",
        "reward": 100,
        "target": "https://example.com/news",
        "target_count": 1,
        "verify": {},
        "enabled": True,
        "deleted": False,
        "sort_order": 0,
        "created_at": now - timedelta(days=30),
        "ends_at": None,
    }
    doc.update(overrides)
    return doc


@pytest.mark.asyncio
async def test_open_link_start_then_claim_is_idempotent(fakes, monkeypatch):
    monkeypatch.setattr(settings, "TASKS_OPEN_LINK_WAIT", 0)
    fakes["definitions"].docs.append(_task())

    started = await tasks.start_task(42, "task_abc123")
    assert started["status"] in ("started", "claimable")

    result = await tasks.claim_task(42, "task_abc123")
    assert result["reward"] == 100
    assert result["task"]["status"] == "claimed"
    assert len(fakes["credits"]) == 1
    assert fakes["credits"][0]["source"] == "task:task_abc123"

    with pytest.raises(ApiError) as exc:
        await tasks.claim_task(42, "task_abc123")
    assert exc.value.code == "ALREADY_CLAIMED"
    assert len(fakes["credits"]) == 1


@pytest.mark.asyncio
async def test_join_task_verifies_before_claim(fakes, monkeypatch):
    fakes["definitions"].docs.append(_task(type="join_channel"))
    monkeypatch.setattr(tasks, "verify_task",
                        lambda task, uid: _async((True, "")))

    started = await tasks.start_task(7, "task_abc123")
    assert started["status"] == "claimable"
    result = await tasks.claim_task(7, "task_abc123")
    assert result["task"]["status"] == "claimed"


@pytest.mark.asyncio
async def test_daily_spin_task_verifies_today_spin(fakes):
    fakes["definitions"].docs.append(_task(
        type="daily_spin", category="daily", target="#/spin", verify={}))
    fakes["users"].docs.append({
        "telegram_id": 11,
        "spin_day": tasks.spin_daily.day_key(),
        "spin_free_used": True,
    })

    started = await tasks.start_task(11, "task_abc123")
    assert started["status"] == "claimable"
    result = await tasks.claim_task(11, "task_abc123")
    assert result["reward"] == 100
    assert result["task"]["status"] == "claimed"


@pytest.mark.asyncio
async def test_daily_spin_requires_a_completed_spin(fakes):
    fakes["definitions"].docs.append(_task(
        type="daily_spin", category="daily", target="#/spin", verify={}))
    fakes["users"].docs.append({
        "telegram_id": 12,
        "spin_day": tasks.spin_daily.day_key(),
        "spin_free_used": False,
        "spin_ad_used": False,
        "spin_paid_step": 0,
    })

    started = await tasks.start_task(12, "task_abc123")
    assert started["status"] == "started"
    with pytest.raises(ApiError) as exc:
        await tasks.claim_task(12, "task_abc123")
    assert exc.value.code == "NOT_VERIFIED"


@pytest.mark.asyncio
async def test_invite_task_requires_target_referrals(fakes):
    fakes["definitions"].docs.append(_task(
        type="invite_friend", category="one_time", target_count=3,
        target="", verify={}))
    now = datetime.now(timezone.utc)
    for invited in (101, 102):
        fakes["referrals"].docs.append({
            "referrer_id": 42, "invited_id": invited,
            "status": "credited", "reward": 250, "created_at": now,
        })

    started = await tasks.start_task(42, "task_abc123")
    assert started["status"] == "started"
    with pytest.raises(ApiError) as exc:
        await tasks.claim_task(42, "task_abc123")
    assert exc.value.code == "NOT_VERIFIED"

    fakes["referrals"].docs.append({
        "referrer_id": 42, "invited_id": 103,
        "status": "credited", "reward": 250, "created_at": now,
    })
    result = await tasks.claim_task(42, "task_abc123")
    assert result["task"]["status"] == "claimed"


@pytest.mark.asyncio
async def test_claim_before_start_is_rejected(fakes):
    fakes["definitions"].docs.append(_task())
    with pytest.raises(ApiError) as exc:
        await tasks.claim_task(42, "task_abc123")
    assert exc.value.code == "TASK_NOT_STARTED"


@pytest.mark.asyncio
async def test_daily_cap_blocks_claim_and_keeps_it_unpaid(fakes, monkeypatch):
    monkeypatch.setattr(settings, "TASKS_OPEN_LINK_WAIT", 0)
    fakes["definitions"].docs.append(_task())

    async def no_room(*_a, **_k):
        return False

    monkeypatch.setattr(tasks, "_reserve_daily", no_room)
    await tasks.start_task(42, "task_abc123")
    with pytest.raises(ApiError) as exc:
        await tasks.claim_task(42, "task_abc123")
    assert exc.value.code == "DAILY_CAP"
    assert fakes["credits"] == []
    assert fakes["claims"].docs[0]["status"] in ("started", "claimable")


@pytest.mark.asyncio
async def test_referral_attributed_only_once(fakes):
    fakes["users"].docs.append({
        "telegram_id": 1, "referral_code": "ABC12345",
        "username": "referrer", "created_at": datetime.now(timezone.utc),
    })
    fakes["users"].docs.append({
        "telegram_id": 2, "referrer_id": None,
        "created_at": datetime.now(timezone.utc),
    })
    user = TgUser({"id": 2, "first_name": "New"}, verified=True,
                  start_param="ref_abc12345")

    await tasks.attribute_referral(user)
    await tasks.attribute_referral(user)

    assert len(fakes["credits"]) == 1
    assert fakes["credits"][0]["source"] == "referral:2"
    assert fakes["users"].docs[1]["referrer_id"] == 1
    assert len(fakes["referrals"].docs) == 1


@pytest.mark.asyncio
async def test_self_referral_is_ignored(fakes):
    fakes["users"].docs.append({
        "telegram_id": 3, "referral_code": "SELF1234",
        "created_at": datetime.now(timezone.utc),
    })
    user = TgUser({"id": 3, "first_name": "Self"}, verified=True,
                  start_param="ref_SELF1234")
    await tasks.attribute_referral(user)
    assert fakes["credits"] == []
    assert fakes["referrals"].docs == []


@pytest.mark.asyncio
async def test_suspicious_referral_is_flagged_without_payment(fakes, monkeypatch):
    monkeypatch.setattr(settings, "TASKS_REFERRAL_FLAG_COUNT", 1)
    monkeypatch.setattr(settings, "TASKS_REFERRAL_FLAG_WINDOW_SECONDS", 60)
    now = datetime.now(timezone.utc)
    fakes["users"].docs.append({
        "telegram_id": 1, "referral_code": "FAST1234",
        "created_at": now,
    })
    fakes["users"].docs.append({"telegram_id": 2, "created_at": now})
    fakes["referrals"].docs.append({
        "referrer_id": 1, "invited_id": 99, "status": "credited",
        "reward": 250, "created_at": now,
    })
    user = TgUser({"id": 2, "first_name": "New"}, verified=True,
                  start_param="ref_FAST1234")

    await tasks.attribute_referral(user)
    row = next(d for d in fakes["referrals"].docs if d["invited_id"] == 2)
    assert row["status"] == "flagged"
    assert fakes["credits"] == []
    assert fakes["users"].docs[0].get("referral_flagged") is True


@pytest.mark.asyncio
async def test_referral_daily_cap_marks_capped_without_payment(fakes, monkeypatch):
    monkeypatch.setattr(settings, "TASKS_REFERRAL_DAILY_CAP", 0)
    now = datetime.now(timezone.utc)
    fakes["users"].docs.append({
        "telegram_id": 1, "referral_code": "CAP12345", "created_at": now,
    })
    fakes["users"].docs.append({"telegram_id": 2, "created_at": now})
    user = TgUser({"id": 2, "first_name": "Capped"}, verified=True,
                  start_param="ref_CAP12345")

    await tasks.attribute_referral(user)
    row = next(d for d in fakes["referrals"].docs if d["invited_id"] == 2)
    assert row["status"] == "capped"
    assert fakes["credits"] == []


@pytest.mark.asyncio
async def test_reaction_update_marks_started_claim_ready(fakes):
    fakes["definitions"].docs.append(_task(
        type="react_group_post", category="daily",
        verify={"chat_id": "-100123", "message_id": 55},
    ))
    fakes["claims"].docs.append({
        "user_id": 8, "task_id": "task_abc123",
        "period_key": tasks._period_key(fakes["definitions"].docs[0]),
        "status": "started",
    })

    await tasks.handle_reaction_update({
        "chat": {"id": -100123},
        "message_id": 55,
        "user": {"id": 8},
        "new_reaction": [{"type": "emoji", "emoji": "👍"}],
    })

    assert len(fakes["reactions"].docs) == 1
    assert fakes["claims"].docs[0]["status"] == "claimable"


def test_referral_link_and_code_parsing():
    code = tasks._parse_ref_code("ref_ABC12345")
    assert code == "ABC12345"
    assert tasks._parse_ref_code("join_room") == ""
    link = tasks.referral_link("ABC12345")
    assert link.endswith("?startapp=ref_ABC12345")
    assert "t.me/" in link


def test_moderator_has_no_task_permissions():
    from backend.app import rbac

    assert rbac.has_permission(rbac.OWNER, "tasks:manage")
    assert rbac.has_permission(rbac.ADMIN, "tasks:manage")
    assert not rbac.has_permission(rbac.MODERATOR, "tasks:view")
    assert not rbac.has_permission(rbac.MODERATOR, "tasks:manage")


@pytest.mark.asyncio
async def test_daily_reservation_caps_and_resets_next_day(fakes, monkeypatch):
    monkeypatch.setattr(settings, "TASKS_DAILY_COIN_CAP", 300)
    fakes["users"].docs.append({"telegram_id": 5})
    now = datetime(2026, 1, 1, 23, 0, tzinfo=timezone.utc)

    assert await tasks._reserve_daily(5, 200, now) is True
    assert await tasks._reserve_daily(5, 200, now) is False
    assert fakes["users"].docs[0]["task_earn_total"] == 200

    tomorrow = now + timedelta(days=1)
    assert await tasks._reserve_daily(5, 300, tomorrow) is True
    assert fakes["users"].docs[0]["task_earn_day"] == "2026-01-02"
    assert fakes["users"].docs[0]["task_earn_total"] == 300


@pytest.mark.asyncio
async def test_admin_crud_soft_deletes(fakes):
    class Actor:
        id = 7979923094
        role = "owner"

    actor = Actor()
    created = await tasks.admin_create(actor, {
        "title": "Open the news",
        "reward": 100,
        "type": "open_link",
        "category": "daily",
        "target": "https://example.com/news",
    })
    task_id = created["id"]
    assert task_id.startswith("task_")

    updated = await tasks.admin_update(actor, task_id, {"reward": 150})
    assert updated["reward"] == 150

    disabled = await tasks.admin_set_enabled(actor, task_id, False)
    assert disabled["enabled"] is False

    result = await tasks.admin_delete(actor, task_id, "cleanup")
    assert result["ok"] is True
    assert fakes["definitions"].docs[0]["deleted"] is True


@pytest.mark.asyncio
async def test_expired_task_cannot_start(fakes):
    fakes["definitions"].docs.append(_task(
        ends_at=datetime.now(timezone.utc) - timedelta(minutes=1)))
    with pytest.raises(ApiError) as exc:
        await tasks.start_task(42, "task_abc123")
    assert exc.value.code == "TASK_EXPIRED"


@pytest.mark.asyncio
async def test_feature_flag_hides_task_list(monkeypatch):
    monkeypatch.setattr(settings, "TASKS_ENABLED", False)
    with pytest.raises(ApiError) as exc:
        await tasks.list_for_user(42)
    assert exc.value.code == "TASKS_DISABLED"
