"""Security and payment tests for Premium, badges and Stars purchases.

These tests never touch a real MongoDB. Collections are replaced with small
in-memory fakes that implement only the calls the code under test makes.
"""
import hashlib
import hmac
import json
import time
from datetime import datetime, timedelta, timezone
from urllib.parse import urlencode

import pytest
from fastapi.testclient import TestClient
from pymongo.errors import DuplicateKeyError

import backend.app.auth as auth
import backend.app.db as db
import backend.app.main as main
import backend.app.routers.me as me_router
import backend.app.services.harem as harem
import backend.app.services.premium_payments as payments
import backend.app.services.profile_view as profile_view
import backend.app.status as status
from backend.app.auth import TgUser
from backend.app.utils import ApiError, utcnow

TOKEN = "123456:premium-test-token"
ADMIN_ID = 999


# ---------------------------------------------------------------------------
# In-memory collections
# ---------------------------------------------------------------------------
def _match(doc, flt):
    for key, want in flt.items():
        value = doc.get(key)
        if isinstance(want, dict):
            if "$in" in want and value not in want["$in"]:
                return False
            if "$gt" in want and not (value is not None and value > want["$gt"]):
                return False
            if "$lt" in want and not (value is not None and value < want["$lt"]):
                return False
            if "$ne" in want and value == want["$ne"]:
                return False
        elif value != want:
            return False
    return True


class FakeCursor:
    def __init__(self, rows):
        self.rows = list(rows)

    def __aiter__(self):
        self._it = iter(self.rows)
        return self

    async def __anext__(self):
        try:
            return next(self._it)
        except StopIteration:
            raise StopAsyncIteration


class FakeMiniUsers:
    """Only the operations used by /me/badge, payments and profile cards."""

    def __init__(self, docs=None):
        self.docs = {}
        for doc in docs or []:
            self.docs[doc["telegram_id"]] = dict(doc)
        self.updates = 0
        self.pipeline_updates = 0

    async def find_one(self, flt, projection=None):
        for doc in self.docs.values():
            if _match(doc, flt):
                return dict(doc)
        return None

    def find(self, flt, projection=None):
        return FakeCursor([dict(d) for d in self.docs.values()
                           if _match(d, flt)])

    async def update_one(self, flt, update, upsert=False):
        doc = next((d for d in self.docs.values() if _match(d, flt)), None)
        if doc is None:
            return None
        self.updates += 1
        if isinstance(update, list):
            self.pipeline_updates += 1
            for stage in update:
                for key, value in (stage.get("$set") or {}).items():
                    if key == "badge_selected" and isinstance(value, dict):
                        if doc.get(key) in (None, ""):
                            doc[key] = "star"
                    else:
                        doc[key] = value
        else:
            doc.update(update.get("$set") or {})
        return None

    async def update_many(self, flt, update):
        for doc in self.docs.values():
            if _match(doc, flt):
                doc.update(update.get("$set") or {})

    async def insert_one(self, doc):
        self.docs[doc["telegram_id"]] = dict(doc)


class FakeOrders:
    def __init__(self, docs=None):
        self.docs = {d["_id"]: dict(d) for d in (docs or [])}
        self.next_id = 0

    async def find_one(self, flt, projection=None):
        for doc in self.docs.values():
            if _match(doc, flt):
                return dict(doc)
        return None

    async def find_one_and_update(self, flt, update, return_document=None):
        for doc in self.docs.values():
            if _match(doc, flt):
                doc.update(update.get("$set") or {})
                return dict(doc)
        return None

    async def update_one(self, flt, update, upsert=False):
        for doc in self.docs.values():
            if _match(doc, flt):
                doc.update(update.get("$set") or {})
                return None
        return None

    async def update_many(self, flt, update):
        for doc in self.docs.values():
            if _match(doc, flt):
                doc.update(update.get("$set") or {})

    async def insert_one(self, doc):
        self.docs[doc["_id"]] = dict(doc)


class FakePayments:
    def __init__(self):
        self.rows = []
        self.charges = set()

    async def find_one(self, flt, projection=None):
        for row in self.rows:
            if _match(row, flt):
                return dict(row)
        return None

    async def insert_one(self, doc):
        charge = doc["telegram_payment_charge_id"]
        if charge in self.charges:
            raise DuplicateKeyError("duplicate charge")
        self.charges.add(charge)
        self.rows.append(dict(doc))
        return None

    async def update_one(self, flt, update, upsert=False):
        for row in self.rows:
            if _match(row, flt):
                row.update(update.get("$set") or {})
                return None
        return None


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


class FakeBotUsers:
    """Bot-owned collection documents, keyed by Telegram id."""

    def __init__(self, docs=None):
        self.docs = {doc["id"]: dict(doc) for doc in (docs or [])}

    async def find_one(self, flt, projection=None):
        for doc in self.docs.values():
            if _match(doc, flt):
                return dict(doc)
        return None

    def find(self, flt, projection=None):
        return FakeCursor([dict(doc) for doc in self.docs.values()
                           if _match(doc, flt)])


class FakeCharacters:
    def __init__(self, docs=None):
        self.docs = {doc["id"]: dict(doc) for doc in (docs or [])}

    async def find_one(self, flt, projection=None):
        for doc in self.docs.values():
            if _match(doc, flt):
                return dict(doc)
        return None

    def find(self, flt, projection=None):
        return FakeCursor([dict(doc) for doc in self.docs.values()
                           if _match(doc, flt)])


class FakeLocks:
    def __init__(self, docs=None):
        self.docs = [dict(doc) for doc in (docs or [])]

    def aggregate(self, pipeline):
        match = pipeline[0].get("$match", {})
        rows = [row for row in self.docs if _match(row, match)]
        totals = {}
        for row in rows:
            cid = row["character_id"]
            totals[cid] = totals.get(cid, 0) + int(row.get("quantity", 0))
        return FakeCursor([
            {"_id": cid, "total": total} for cid, total in totals.items()
        ])


# ---------------------------------------------------------------------------
# Fixtures and helpers
# ---------------------------------------------------------------------------
@pytest.fixture(autouse=True)
def premium_settings(monkeypatch):
    monkeypatch.setattr(auth.settings, "BOT_TOKEN", TOKEN)
    monkeypatch.setattr(auth.settings, "DEV_MODE", False)
    monkeypatch.setattr(auth.settings, "AUTH_MAX_AGE_SECONDS", 86400)
    monkeypatch.setattr(status.settings, "ADMIN_IDS", [ADMIN_ID])
    monkeypatch.setattr(payments.settings, "PREMIUM_DURATION_DAYS", None)
    monkeypatch.setattr(auth, "initdata_seen", FakeSeen())
    from backend.app.rate_limit import reset as reset_rates
    reset_rates()
    main.app.dependency_overrides.clear()
    yield
    main.app.dependency_overrides.clear()


def signed(user, *, auth_date=None, token=TOKEN):
    fields = {
        "query_id": "AAH-premium",
        "user": json.dumps(user, separators=(",", ":")),
        "auth_date": str(int(time.time()) if auth_date is None else auth_date),
    }
    check = "\n".join(f"{k}={v}" for k, v in sorted(fields.items()))
    secret = hmac.new(b"WebAppData", token.encode(), hashlib.sha256).digest()
    fields["hash"] = hmac.new(
        secret, check.encode(), hashlib.sha256).hexdigest()
    return urlencode(fields)


def as_user(user_id: int):
    async def _override():
        return TgUser({"id": user_id, "first_name": "Tester"}, verified=True)

    main.app.dependency_overrides[auth.get_current_user] = _override


def client():
    return TestClient(main.app)


def premium_doc(uid=100, *, active=True, selected=None, expires_days=30):
    now = utcnow()
    return {
        "telegram_id": uid,
        "premium_active": active,
        "premium_expires_at": (
            now + timedelta(days=expires_days) if active else None),
        "premium_since": now if active else None,
        "badge_selected": selected,
        "badge_id": selected,
        "premium_until": now + timedelta(days=expires_days) if active else None,
    }


def _patch_db(monkeypatch, mini):
    monkeypatch.setattr(db, "miniapp_users", mini)


# ---------------------------------------------------------------------------
# 1-3: authentication
# ---------------------------------------------------------------------------
def test_request_without_authorization_is_401():
    resp = client().get("/api/v1/me")
    assert resp.status_code == 401


def test_tampered_initdata_is_401():
    data = signed({"id": 42, "first_name": "A"}, token="wrong-token")
    resp = client().get("/api/v1/me", headers={"Authorization": f"tma {data}"})
    assert resp.status_code == 401


def test_expired_initdata_is_401_even_if_env_allows_longer():
    data = signed({"id": 42}, auth_date=int(time.time()) - 7200)
    resp = client().get("/api/v1/me", headers={"Authorization": f"tma {data}"})
    assert resp.status_code == 401


# ---------------------------------------------------------------------------
# 4-7: badge endpoint
# ---------------------------------------------------------------------------
def test_non_premium_user_cannot_change_badge(monkeypatch):
    mini = FakeMiniUsers([{"telegram_id": 100, "premium_active": False,
                           "premium_expires_at": None}])
    monkeypatch.setattr(db, "miniapp_users", mini)
    as_user(100)

    resp = client().put("/api/v1/me/badge", json={"badge": "star"})
    assert resp.status_code == 403
    assert mini.updates == 0


def test_premium_user_cannot_take_admin_shield(monkeypatch):
    mini = FakeMiniUsers([premium_doc(100)])
    monkeypatch.setattr(db, "miniapp_users", mini)
    as_user(100)

    resp = client().put("/api/v1/me/badge", json={"badge": "shield"})
    assert resp.status_code == 403
    assert mini.updates == 0
    assert status.effective_badge(100, mini.docs[100]) == "star"


@pytest.mark.parametrize("body", [
    {"badge": "legendary"},
    {"badge": {"id": "star"}},
    {"badge": ["star"]},
    {"badge": 7},
])
def test_unknown_or_non_string_badge_is_422_and_writes_nothing(monkeypatch, body):
    mini = FakeMiniUsers([premium_doc(100)])
    monkeypatch.setattr(db, "miniapp_users", mini)
    as_user(100)

    resp = client().put("/api/v1/me/badge", json=body)
    assert resp.status_code == 422
    assert mini.updates == 0


def test_client_supplied_premium_fields_change_nothing(monkeypatch):
    mini = FakeMiniUsers([{"telegram_id": 100, "premium_active": False,
                           "premium_expires_at": None}])
    monkeypatch.setattr(db, "miniapp_users", mini)
    as_user(100)

    # Extra body fields are rejected outright.
    resp = client().put("/api/v1/me/badge", json={
        "badge": "star", "is_premium": True, "is_admin": True,
    })
    assert resp.status_code == 422

    # Query/header claims do not change the server decision.
    resp = client().put(
        "/api/v1/me/badge?is_premium=true&is_admin=true",
        json={"badge": "star"},
        headers={"X-Is-Premium": "true", "X-Is-Admin": "true"},
    )
    assert resp.status_code == 403
    assert mini.updates == 0


# ---------------------------------------------------------------------------
# 8-10: Telegram Stars payments
# ---------------------------------------------------------------------------
def _payment_store(monkeypatch, *, order_user=100, amount=50,
                   currency="XTR", status_value="pending"):
    orders = FakeOrders([{
        "_id": "order-1",
        "user_id": order_user,
        "amount": 50,
        "currency": "XTR",
        "status": status_value,
    }])
    payments_store = FakePayments()
    mini = FakeMiniUsers([{"telegram_id": order_user, "premium_active": False,
                           "premium_expires_at": None,
                           "badge_selected": None}])
    monkeypatch.setattr(payments, "premium_orders", orders)
    monkeypatch.setattr(payments, "star_payments", payments_store)
    monkeypatch.setattr(payments, "miniapp_users", mini)
    return orders, payments_store, mini


def _successful_payment(**overrides):
    data = {
        "currency": "XTR",
        "total_amount": 50,
        "invoice_payload": "order-1",
        "telegram_payment_charge_id": "charge-1",
    }
    data.update(overrides)
    return data


@pytest.mark.asyncio
@pytest.mark.parametrize("payload,amount,currency,from_user", [
    ("order-1", 49, "XTR", 100),
    ("order-1", 50, "USD", 100),
    ("unknown-order", 50, "XTR", 100),
    ("order-1", 50, "XTR", 200),
])
async def test_invalid_successful_payment_grants_nothing(
        monkeypatch, payload, amount, currency, from_user):
    orders, payments_store, mini = _payment_store(monkeypatch)
    ok = await payments.handle_successful_payment(
        _successful_payment(invoice_payload=payload, total_amount=amount,
                            currency=currency),
        from_user,
    )
    assert ok is False
    assert payments_store.rows == []
    assert mini.updates == 0
    assert orders.docs["order-1"]["status"] == "pending"


@pytest.mark.asyncio
async def test_invoice_is_50_xtr_and_payload_matches_new_order(monkeypatch):
    orders, payments_store, mini = _payment_store(monkeypatch)
    calls = []

    async def fake_bot_api(method, payload):
        calls.append((method, payload))
        return {"invoice_link": "https://t.me/$premium"}

    monkeypatch.setattr(payments, "_bot_api", fake_bot_api)

    link = await payments.create_invoice(100)

    assert link == "https://t.me/$premium"
    assert len(calls) == 1
    method, payload = calls[0]
    assert method == "createInvoiceLink"
    assert payload["currency"] == "XTR"
    assert payload["prices"] == [{"label": "Premium", "amount": 50}]

    pending = [d for d in orders.docs.values() if d["status"] == "pending"]
    assert len(pending) == 1
    order = pending[0]
    assert order["amount"] == 50
    assert order["currency"] == "XTR"
    assert order["user_id"] == 100
    assert payload["payload"] == order["_id"]
    # The older pending order was expired instead of being payable twice.
    assert orders.docs["order-1"]["status"] == "expired"


@pytest.mark.asyncio
async def test_invoice_rejected_when_premium_already_active(monkeypatch):
    orders, payments_store, mini = _payment_store(monkeypatch)
    mini.docs[100]["premium_active"] = True
    mini.docs[100]["premium_expires_at"] = utcnow() + timedelta(days=5)
    calls = []
    monkeypatch.setattr(
        payments, "_bot_api",
        lambda *a, **k: calls.append(a) or {})

    with pytest.raises(ApiError) as exc:
        await payments.create_invoice(100)

    assert exc.value.status_code == 409
    assert calls == []
    assert [d["status"] for d in orders.docs.values()] == ["pending"]


@pytest.mark.asyncio
async def test_duplicate_successful_payment_grants_once(monkeypatch):
    orders, payments_store, mini = _payment_store(monkeypatch)

    first = await payments.handle_successful_payment(
        _successful_payment(), 100)
    second = await payments.handle_successful_payment(
        _successful_payment(), 100)

    assert first is True
    assert second is False
    assert len(payments_store.rows) == 1
    assert mini.pipeline_updates == 1
    assert mini.docs[100]["premium_active"] is True
    assert mini.docs[100]["badge_selected"] == "star"
    assert orders.docs["order-1"]["status"] == "paid"


@pytest.mark.asyncio
async def test_payment_for_an_order_expired_by_a_newer_invoice_is_honoured(
        monkeypatch):
    # Small race: the pre-checkout was answered while the order was pending,
    # then a newer invoice expired it before Telegram delivered the charge.
    orders, payments_store, mini = _payment_store(
        monkeypatch, status_value="expired")

    ok = await payments.handle_successful_payment(
        _successful_payment(), 100)

    assert ok is True
    assert mini.docs[100]["premium_active"] is True
    assert orders.docs["order-1"]["status"] == "paid"


@pytest.mark.asyncio
async def test_already_paid_order_is_not_granted_twice(monkeypatch):
    orders, payments_store, mini = _payment_store(
        monkeypatch, status_value="paid")

    ok = await payments.handle_successful_payment(
        _successful_payment(), 100)

    assert ok is False
    assert payments_store.rows == []
    assert mini.updates == 0


@pytest.mark.asyncio
async def test_duplicate_charge_id_is_stopped_before_a_second_grant(monkeypatch):
    orders, payments_store, mini = _payment_store(monkeypatch)
    payments_store.charges.add("charge-1")

    ok = await payments.handle_successful_payment(
        _successful_payment(), 100)
    assert ok is False
    assert mini.pipeline_updates == 0
    assert orders.docs["order-1"]["status"] == "pending"


@pytest.mark.asyncio
async def test_precheckout_wrong_amount_or_user_is_answered_false(monkeypatch):
    answers = []

    async def fake_answer(query_id, ok, error=None):
        answers.append((query_id, ok, error))

    monkeypatch.setattr(payments, "_answer_precheckout", fake_answer)
    _payment_store(monkeypatch)

    await payments.handle_update({"pre_checkout_query": {
        "id": "q1", "invoice_payload": "order-1",
        "from": {"id": 100}, "total_amount": 49, "currency": "XTR",
    }})
    await payments.handle_update({"pre_checkout_query": {
        "id": "q2", "invoice_payload": "order-1",
        "from": {"id": 200}, "total_amount": 50, "currency": "XTR",
    }})

    assert [(q, ok) for q, ok, _ in answers] == [("q1", False), ("q2", False)]


@pytest.mark.asyncio
async def test_admin_refund_is_idempotent(monkeypatch):
    orders, payments_store, mini = _payment_store(
        monkeypatch, status_value="paid")
    payments_store.rows.append({
        "telegram_payment_charge_id": "charge-1",
        "order_id": "order-1",
        "user_id": 100,
        "amount": 50,
        "currency": "XTR",
        "refunded_at": utcnow(),
    })
    payments_store.charges.add("charge-1")
    mini.docs[100]["premium_active"] = False

    called = []

    async def fake_bot_api(method, payload):
        called.append(method)
        return {}

    monkeypatch.setattr(payments, "_bot_api", fake_bot_api)

    result = await payments.refund_payment("charge-1", ADMIN_ID)

    assert result["ok"] is True
    assert result["already_refunded"] is True
    assert called == []
    assert mini.docs[100]["premium_active"] is False


@pytest.mark.asyncio
async def test_refund_revokes_premium(monkeypatch):
    orders, payments_store, mini = _payment_store(
        monkeypatch, status_value="paid")
    payments_store.rows.append({
        "telegram_payment_charge_id": "charge-1",
        "order_id": "order-1",
        "user_id": 100,
        "amount": 50,
        "currency": "XTR",
    })
    payments_store.charges.add("charge-1")
    mini.docs[100]["premium_active"] = True

    ok = await payments.handle_refunded_payment(
        {"telegram_payment_charge_id": "charge-1"}, 100)
    assert ok is True
    assert mini.docs[100]["premium_active"] is False
    assert orders.docs["order-1"]["status"] == "refunded"


def test_webhook_requires_the_configured_secret(monkeypatch):
    monkeypatch.setattr(main.settings, "WEBHOOK_SECRET", "webhook-test-secret")

    unauth = client().post("/api/v1/telegram/webhook", json={})
    wrong = client().post(
        "/api/v1/telegram/webhook",
        json={},
        headers={"X-Telegram-Bot-Api-Secret-Token": "wrong"},
    )
    good = client().post(
        "/api/v1/telegram/webhook",
        json={},
        headers={"X-Telegram-Bot-Api-Secret-Token": "webhook-test-secret"},
    )

    assert unauth.status_code == 403
    assert wrong.status_code == 403
    assert good.status_code == 200
    assert good.json() == {"ok": True}


def test_webhook_rejects_everything_when_secret_is_not_configured(monkeypatch):
    monkeypatch.setattr(main.settings, "WEBHOOK_SECRET", "")
    resp = client().post(
        "/api/v1/telegram/webhook",
        json={},
        headers={"X-Telegram-Bot-Api-Secret-Token": ""},
    )
    assert resp.status_code == 403


# ---------------------------------------------------------------------------
# 11-13: expiry, admin and server-computed list badges
# ---------------------------------------------------------------------------
def test_expired_premium_loses_badge_everywhere():
    expired = premium_doc(100, expires_days=-1)
    assert status.is_premium(expired) is False
    assert status.effective_badge(100, expired) is None
    assert status.available_badges(100, expired) == []


@pytest.mark.asyncio
async def test_expired_premium_badge_disappears_from_profile_cards(monkeypatch):
    mini = FakeMiniUsers([premium_doc(100, expires_days=-1)])
    monkeypatch.setattr(profile_view, "miniapp_users", mini)
    monkeypatch.setattr(profile_view.settings, "BOT_TOKEN", "")

    card = await profile_view.profile_card(mini.docs[100])
    assert card["badge"] is None


def test_admin_always_gets_shield_and_cannot_change_it(monkeypatch):
    assert status.effective_badge(ADMIN_ID, None) == "shield"

    mini = FakeMiniUsers([{
        "telegram_id": ADMIN_ID, "premium_active": False,
        "premium_expires_at": None,
    }])
    monkeypatch.setattr(db, "miniapp_users", mini)
    as_user(ADMIN_ID)

    resp = client().put("/api/v1/me/badge", json={"badge": "star"})
    assert resp.status_code == 403
    assert mini.updates == 0
    assert status.effective_badge(ADMIN_ID, mini.docs[ADMIN_ID]) == "shield"


@pytest.mark.asyncio
async def test_profile_card_map_computes_badges_from_server_state(monkeypatch):
    now = utcnow()
    mini = FakeMiniUsers([
        {
            "telegram_id": 1, "first_name": "Premium",
            "premium_active": True,
            "premium_expires_at": now + timedelta(days=10),
            "badge_selected": "star",
        },
        {
            "telegram_id": 2, "first_name": "Expired",
            "premium_active": True,
            "premium_expires_at": now - timedelta(days=1),
            "badge_selected": "star",
        },
        {
            "telegram_id": 3, "first_name": "Fake",
            "premium_active": False,
            "premium_expires_at": None,
            # A stale/client-like field must not be trusted.
            "badge": "shield",
        },
        {
            "telegram_id": ADMIN_ID, "first_name": "Admin",
            "premium_active": False,
            "premium_expires_at": None,
        },
    ])
    monkeypatch.setattr(profile_view, "miniapp_users", mini)
    monkeypatch.setattr(profile_view.settings, "BOT_TOKEN", "")

    cards = await profile_view.profile_card_map([1, 2, 3, ADMIN_ID])
    assert cards[1]["badge"] == "star"
    assert cards[2]["badge"] is None
    assert cards[3]["badge"] is None
    assert cards[ADMIN_ID]["badge"] == "shield"


# ---------------------------------------------------------------------------
# 14+: pinned profile characters
# ---------------------------------------------------------------------------
PIN_CHARS = [
    {"id": 10, "name": "Ten", "anime": "A", "rarity": 1, "img_url": "",
     "event": None},
    {"id": 20, "name": "Twenty", "anime": "B", "rarity": 2, "img_url": "",
     "event": None},
    {"id": 30, "name": "Thirty", "anime": "C", "rarity": 3, "img_url": "",
     "event": None},
    {"id": 40, "name": "Forty", "anime": "D", "rarity": 4, "img_url": "",
     "event": None},
    {"id": 50, "name": "Fifty", "anime": "E", "rarity": 5, "img_url": "",
     "event": None},
]


def _pin_store(monkeypatch, uid=100, *, premium=True, expires_days=30,
               pinned=None):
    doc = (premium_doc(uid, expires_days=expires_days) if premium else {
        "telegram_id": uid,
        "premium_active": False,
        "premium_expires_at": None,
    })
    doc["pinned_character_ids"] = list(pinned or [])
    mini = FakeMiniUsers([doc])
    monkeypatch.setattr(db, "miniapp_users", mini)
    monkeypatch.setattr(profile_view, "miniapp_users", mini)
    monkeypatch.setattr(profile_view.settings, "BOT_TOKEN", "")

    bot_users = FakeBotUsers([{
        "id": uid,
        "characters": [
            {"id": 10, "count": 2},
            {"id": 20, "count": 1},
            {"id": 30, "count": 1},
            {"id": 40, "count": 1},
            {"id": 50, "count": 1},
        ],
    }])
    monkeypatch.setattr(harem, "users", bot_users)
    monkeypatch.setattr(profile_view, "users", bot_users)
    monkeypatch.setattr(harem, "characters", FakeCharacters(PIN_CHARS))
    monkeypatch.setattr(harem, "character_locks", FakeLocks())
    return mini


def test_non_premium_user_cannot_pin(monkeypatch):
    mini = _pin_store(monkeypatch, premium=False)
    as_user(100)

    resp = client().put("/api/v1/me/pinned", json={"character_ids": [10]})

    assert resp.status_code == 403
    assert resp.json()["code"] == "PREMIUM_REQUIRED"
    assert mini.updates == 0


def test_premium_user_can_pin_owned_characters_in_order(monkeypatch):
    mini = _pin_store(monkeypatch)
    as_user(100)

    resp = client().put(
        "/api/v1/me/pinned", json={"character_ids": [20, 10]})

    assert resp.status_code == 200
    body = resp.json()
    assert body["pinned_character_ids"] == [20, 10]
    assert [c["id"] for c in body["pinned_characters"]] == [20, 10]
    assert body["max_pinned_characters"] == 4
    assert mini.docs[100]["pinned_character_ids"] == [20, 10]


def test_admin_can_pin_without_premium(monkeypatch):
    mini = _pin_store(monkeypatch, uid=ADMIN_ID, premium=False)
    as_user(ADMIN_ID)

    resp = client().put("/api/v1/me/pinned", json={"character_ids": [10]})

    assert resp.status_code == 200
    assert resp.json()["pinned_character_ids"] == [10]
    assert mini.docs[ADMIN_ID]["pinned_character_ids"] == [10]


def test_cannot_pin_a_character_the_user_does_not_own(monkeypatch):
    mini = _pin_store(monkeypatch)
    as_user(100)

    resp = client().put("/api/v1/me/pinned", json={"character_ids": [999]})

    assert resp.status_code == 403
    assert resp.json()["code"] == "NOT_OWNED"
    assert mini.updates == 0


@pytest.mark.parametrize("body", [
    {"character_ids": [10, 10]},
    {"character_ids": [10, 20, 30, 40, 50]},
    {"character_ids": "10"},
    {"character_ids": [10.5]},
    {"character_ids": [10], "is_premium": True},
])
def test_invalid_pin_payloads_are_rejected_before_writing(monkeypatch, body):
    mini = _pin_store(monkeypatch)
    as_user(100)

    resp = client().put("/api/v1/me/pinned", json=body)

    assert resp.status_code == 422
    assert mini.updates == 0


def test_non_positive_character_id_is_rejected(monkeypatch):
    mini = _pin_store(monkeypatch)
    as_user(100)

    resp = client().put("/api/v1/me/pinned", json={"character_ids": [0]})

    assert resp.status_code == 400
    assert resp.json()["code"] == "INVALID_CHARACTER"
    assert mini.updates == 0


@pytest.mark.asyncio
async def test_expired_premium_hides_saved_pins(monkeypatch):
    mini = _pin_store(monkeypatch, expires_days=-1, pinned=[10, 20])
    bot_user = mini.docs[100]

    cards = await profile_view.pinned_cards(100, bot_user)

    assert cards == []


@pytest.mark.asyncio
async def test_pins_keep_order_and_drop_unowned_or_duplicate_ids(monkeypatch):
    mini = _pin_store(monkeypatch, pinned=[30, 999, 10, 30])
    bot_user = mini.docs[100]

    cards = await profile_view.pinned_cards(100, bot_user)

    assert [card["id"] for card in cards] == [30, 10]
    assert [card["owned"] for card in cards] == [1, 2]


@pytest.mark.asyncio
async def test_own_profile_payload_exposes_pins_and_capability(monkeypatch):
    mini = _pin_store(monkeypatch, pinned=[20, 10])

    async def fake_counts(_uid):
        return {"followers_count": 2, "following_count": 1}

    async def fake_rep(_uid):
        return 50.0

    monkeypatch.setattr(profile_view.social, "social_counts", fake_counts)
    monkeypatch.setattr(
        profile_view.social, "reputation_percent", fake_rep)

    out = await profile_view.decorate_own_profile(
        {"id": 100}, mini.docs[100])

    assert out["pinned_character_ids"] == [20, 10]
    assert [c["id"] for c in out["pinned_characters"]] == [20, 10]
    assert out["can_pin_characters"] is True
    assert out["max_pinned_characters"] == 4


@pytest.mark.asyncio
async def test_public_profile_hides_pins_after_premium_expires(monkeypatch):
    mini = _pin_store(monkeypatch, expires_days=-1, pinned=[10])

    async def fake_counts(_uid):
        return {"followers_count": 0, "following_count": 0}

    async def fake_rep(_uid, _viewer):
        return {"reputation_percent": 0.0, "rep_given": False,
                "can_give_rep": False}

    async def fake_following(_viewer, _target):
        return False

    monkeypatch.setattr(profile_view.social, "social_counts", fake_counts)
    monkeypatch.setattr(profile_view.social, "rep_status", fake_rep)
    monkeypatch.setattr(profile_view.social, "is_following", fake_following)

    profile = await profile_view.public_profile(100, 200)

    assert profile["pinned_characters"] == []
    assert profile["pinned_character_ids"] == []


@pytest.mark.asyncio
async def test_public_profile_shows_live_pins_for_premium_member(monkeypatch):
    _pin_store(monkeypatch, pinned=[20, 10])

    async def fake_counts(_uid):
        return {"followers_count": 0, "following_count": 0}

    async def fake_rep(_uid, _viewer):
        return {"reputation_percent": 0.0, "rep_given": False,
                "can_give_rep": False}

    async def fake_following(_viewer, _target):
        return False

    monkeypatch.setattr(profile_view.social, "social_counts", fake_counts)
    monkeypatch.setattr(profile_view.social, "rep_status", fake_rep)
    monkeypatch.setattr(profile_view.social, "is_following", fake_following)

    profile = await profile_view.public_profile(100, 200)

    assert profile["pinned_character_ids"] == [20, 10]
    assert [c["id"] for c in profile["pinned_characters"]] == [20, 10]
