"""Admin Panel role, data-safety and idempotency tests.

A small in-memory Mongo fake is used so every endpoint can be exercised
without a live database. The fake implements only the operators the admin
service uses, including ``$or``, ``$in``, ``$nin``, ``$gt``, ``$setOnInsert``
and unique ``request_id`` values.
"""
import asyncio
from datetime import datetime, timedelta, timezone

import pytest
from bson import ObjectId
from fastapi.testclient import TestClient
from pymongo.errors import DuplicateKeyError

import backend.app.auth as auth
import backend.app.db as db
import backend.app.main as main
import backend.app.rbac as rbac
import backend.app.services.admin as admin
import backend.app.services.profile_view as profile_view
from backend.app.auth import TgUser
from backend.app.utils import utcnow

OWNER = 900
ADMIN = 901
MODERATOR = 902
USER = 100
OTHER = 101
SECOND_OWNER = 903


MISSING = object()


def _value(doc, key):
    cur = doc
    for part in key.split("."):
        if not isinstance(cur, dict) or part not in cur:
            return MISSING
        cur = cur[part]
    return cur


def _match(doc, flt):
    for key, want in flt.items():
        if key == "$or":
            if not any(_match(doc, sub) for sub in want):
                return False
            continue
        if key == "$and":
            if not all(_match(doc, sub) for sub in want):
                return False
            continue
        value = _value(doc, key)
        if isinstance(want, dict) and any(
                op.startswith("$") for op in want):
            for op, arg in want.items():
                if op == "$in":
                    if value is MISSING or value not in arg:
                        return False
                elif op == "$nin":
                    if value is not MISSING and value in arg:
                        return False
                elif op == "$gt":
                    if value is MISSING or value is None or not (value > arg):
                        return False
                elif op == "$lt":
                    if value is MISSING or value is None or not (value < arg):
                        return False
                elif op == "$gte":
                    if value is MISSING or value is None or not (value >= arg):
                        return False
                elif op == "$ne":
                    if value is not MISSING and value == arg:
                        return False
                elif op == "$exists":
                    if bool(value is not MISSING) is not bool(arg):
                        return False
                else:
                    raise AssertionError(f"unsupported operator {op}")
            continue
        if value is MISSING:
            value = None
        if value != want:
            return False
    return True


class Cursor:
    def __init__(self, rows):
        self.rows = list(rows)

    def sort(self, key, direction=1):
        self.rows.sort(
            key=lambda d: (_value(d, key) is MISSING,
                           _value(d, key) if _value(d, key) is not MISSING else None),
            reverse=direction < 0,
        )
        return self

    def skip(self, n):
        self.rows = self.rows[max(0, n):]
        return self

    def limit(self, n):
        self.rows = self.rows[:max(0, n)]
        return self

    def __aiter__(self):
        self._it = iter(self.rows)
        return self

    async def __anext__(self):
        try:
            return next(self._it)
        except StopIteration:
            raise StopAsyncIteration


class Result:
    def __init__(self, matched=0, modified=0, upserted=None):
        self.matched_count = matched
        self.modified_count = modified
        self.upserted_id = upserted


class FakeCollection:
    def __init__(self, docs=None, unique_request_id=False):
        self.docs = {}
        for doc in docs or []:
            self.docs[doc.get("_id", ObjectId())] = dict(doc)
        self.unique_request_id = unique_request_id

    async def find_one(self, flt, projection=None):
        for doc in self.docs.values():
            if _match(doc, flt):
                return dict(doc)
        return None

    def find(self, flt=None, projection=None):
        return Cursor([dict(d) for d in self.docs.values()
                       if _match(d, flt or {})])

    async def count_documents(self, flt):
        return sum(1 for d in self.docs.values() if _match(d, flt))

    async def insert_one(self, doc):
        doc = dict(doc)
        if (self.unique_request_id and doc.get("request_id")
                and any(d.get("request_id") == doc["request_id"]
                        for d in self.docs.values())):
            raise DuplicateKeyError("duplicate request id")
        doc.setdefault("_id", ObjectId())
        self.docs[doc["_id"]] = doc

        class R:
            inserted_id = doc["_id"]
        return R()

    async def update_one(self, flt, update, upsert=False, session=None):
        for doc in list(self.docs.values()):
            if _match(doc, flt):
                self._apply(doc, update)
                return Result(1, 1)
        if not upsert:
            return Result()
        doc = {k: v for k, v in flt.items()
               if not k.startswith("$") and not isinstance(v, dict)}
        for key, value in (update.get("$setOnInsert") or {}).items():
            if key not in doc:
                doc[key] = value
        self._apply(doc, update, skip_on_insert=True)
        doc.setdefault("_id", ObjectId())
        self.docs[doc["_id"]] = doc
        return Result(0, 1, doc["_id"])

    async def update_many(self, flt, update):
        n = 0
        for doc in self.docs.values():
            if _match(doc, flt):
                self._apply(doc, update)
                n += 1
        return Result(n, n)

    async def find_one_and_update(self, flt, update, return_document=None):
        for doc in self.docs.values():
            if _match(doc, flt):
                before = dict(doc)
                self._apply(doc, update)
                return dict(doc) if return_document else before
        return None

    def _apply(self, doc, update, skip_on_insert=False):
        if isinstance(update, list):
            for stage in update:
                doc.update(stage.get("$set") or {})
            return
        if not skip_on_insert:
            for key, value in (update.get("$setOnInsert") or {}).items():
                doc.setdefault(key, value)
        for key, value in (update.get("$set") or {}).items():
            doc[key] = value
        for key in (update.get("$unset") or {}):
            doc.pop(key, None)
        for key, value in (update.get("$push") or {}).items():
            doc.setdefault(key, []).append(value)
        for key, value in (update.get("$inc") or {}).items():
            doc[key] = (doc.get(key) or 0) + value


def _mini(uid, **extra):
    doc = {
        "telegram_id": uid,
        "first_name": f"User{uid}",
        "username": f"user{uid}",
        "premium_active": False,
        "premium_expires_at": None,
        "coins": 0,
        "created_at": utcnow(),
    }
    doc.update(extra)
    return doc


@pytest.fixture()
def store(monkeypatch):
    monkeypatch.setattr(rbac.settings, "ADMIN_IDS", [OWNER, SECOND_OWNER])
    monkeypatch.setattr(rbac.settings, "DEV_MODE", False)

    mini = FakeCollection([
        _mini(OWNER),
        _mini(ADMIN, role="admin", is_admin=True),
        _mini(MODERATOR, role="moderator"),
        _mini(USER),
        _mini(OTHER),
        _mini(SECOND_OWNER),
    ])
    bot_users = FakeCollection([
        {"_id": ObjectId(), "id": USER, "username": "user100",
         "first_name": "User100", "characters": [
             {"id": 1, "count": 2}, {"id": 2, "count": 1}],
         "character_count": 3, "favorites": [1]},
        {"_id": ObjectId(), "id": OTHER, "username": "user101",
         "first_name": "User101", "characters": [{"id": 3, "count": 5}],
         "character_count": 5, "favorites": []},
    ])
    actions = FakeCollection(unique_request_id=True)
    reports = FakeCollection()
    messages = FakeCollection()
    stars = FakeCollection()
    locks = FakeCollection()
    auctions = FakeCollection()
    trades = FakeCollection()

    for name, coll in {
        "miniapp_users": mini,
        "users": bot_users,
        "admin_actions": actions,
        "chat_reports": reports,
        "global_messages": messages,
        "star_payments": stars,
        "character_locks": locks,
        "auctions": auctions,
        "trades": trades,
    }.items():
        monkeypatch.setattr(admin, name, coll)
    monkeypatch.setattr(db, "miniapp_users", mini)
    monkeypatch.setattr(profile_view, "miniapp_users", mini)
    monkeypatch.setattr(db, "bot_client", None)

    async def fake_revoke(user_id, *, now=None, revoked_by=None, reason=None):
        doc = await mini.find_one({"telegram_id": int(user_id)})
        now = now or utcnow()
        await mini.update_one(
            {"telegram_id": int(user_id)},
            {"$set": {
                "premium_active": False,
                "premium_expires_at": None,
                "premium_until": None,
                "premium_revoked_at": now,
                "premium_revoked_by": revoked_by,
                "premium_revoke_reason": reason,
            }},
        )
        assert doc is not None

    monkeypatch.setattr(admin.premium_payments, "revoke_premium", fake_revoke)

    main.app.dependency_overrides.clear()
    main._RATE_BUCKETS.clear()
    yield {
        "mini": mini, "users": bot_users, "actions": actions,
        "reports": reports, "messages": messages, "stars": stars,
        "locks": locks, "auctions": auctions, "trades": trades,
    }
    main.app.dependency_overrides.clear()
    main._RATE_BUCKETS.clear()
    from backend.app.rate_limit import reset
    reset()


def as_user(uid):
    async def _override():
        return TgUser({"id": uid, "first_name": "Tester"}, verified=True)

    main.app.dependency_overrides[auth.get_current_user] = _override


def client():
    return TestClient(main.app)


def _report(store, *, message_id, sender=USER, reporter=OTHER, status="pending"):
    oid = ObjectId(message_id)
    rid = ObjectId()
    store["reports"].docs[rid] = {
        "_id": rid,
        "message_id": str(oid),
        "message_user_id": sender,
        "reporter_id": reporter,
        "reason": "spam",
        "status": status,
        "created_at": utcnow(),
    }
    return rid


def _message(store, *, oid, sender=USER, text="bad words"):
    store["messages"].docs[oid] = {
        "_id": oid,
        "user_id": sender,
        "text": text,
        "message_type": "text",
        "deleted": False,
        "created_at": utcnow(),
    }


# ---------------------------------------------------------------------------
# Role boundaries
# ---------------------------------------------------------------------------
def test_normal_user_cannot_access_admin_api(store):
    as_user(USER)
    for path in ("/api/v1/admin/access", "/api/v1/admin/dashboard",
                 "/api/v1/admin/reports", "/api/v1/admin/premium",
                 "/api/v1/admin/admins", "/api/v1/admin/logs"):
        resp = client().get(path)
        assert resp.status_code == 403, path
    resp = client().post("/api/v1/admin/premium/grant", json={
        "telegram_id": USER, "days": 30})
    assert resp.status_code == 403
    assert len(store["actions"].docs) == 0


def test_moderator_scope_is_reports_only(store):
    as_user(MODERATOR)
    assert client().get("/api/v1/admin/access").status_code == 200
    assert client().get("/api/v1/admin/dashboard").status_code == 200
    assert client().get("/api/v1/admin/reports").status_code == 200
    assert client().get(
        f"/api/v1/admin/users/search?telegram_id={USER}").status_code == 403
    assert client().get("/api/v1/admin/premium").status_code == 403
    assert client().post("/api/v1/admin/premium/grant", json={
        "telegram_id": USER, "days": 30}).status_code == 403
    assert client().get("/api/v1/admin/logs").status_code == 403


def test_admin_cannot_manage_admins(store):
    as_user(ADMIN)
    assert client().get("/api/v1/admin/admins").status_code == 200
    resp = client().post("/api/v1/admin/admins/promote", json={
        "telegram_id": OTHER, "role": "moderator"})
    assert resp.status_code == 403
    resp = client().post(
        f"/api/v1/admin/admins/{MODERATOR}/remove", json={})
    assert resp.status_code == 403
    assert not any(d.get("action") == "admin_promote"
                   for d in store["actions"].docs.values())


def test_owner_promotes_and_removes_admin(store):
    as_user(OWNER)
    resp = client().post("/api/v1/admin/admins/promote", json={
        "telegram_id": OTHER, "role": "moderator",
        "request_id": "promote-request-1"})
    assert resp.status_code == 200, resp.text
    doc = store["mini"].docs[next(
        k for k, v in store["mini"].docs.items()
        if v.get("telegram_id") == OTHER)]
    assert doc["role"] == "moderator"
    assert doc["is_admin"] is False

    resp = client().post(
        f"/api/v1/admin/admins/{OTHER}/remove",
        json={"reason": "test", "request_id": "remove-request-1"})
    assert resp.status_code == 200
    assert doc["role"] is None
    assert doc["is_admin"] is False
    assert doc["role_history"][0]["role"] == "moderator"

    actions = [d["action"] for d in store["actions"].docs.values()]
    assert "admin_promote" in actions and "admin_remove" in actions


def test_owner_cannot_remove_self_or_another_owner(store):
    as_user(OWNER)
    assert client().post(
        f"/api/v1/admin/admins/{OWNER}/remove", json={}).status_code == 403
    assert client().post(
        f"/api/v1/admin/admins/{SECOND_OWNER}/remove", json={}).status_code == 403
    assert client().post("/api/v1/admin/admins/promote", json={
        "telegram_id": OWNER, "role": "admin"}).status_code == 403
    assert client().post("/api/v1/admin/admins/promote", json={
        "telegram_id": SECOND_OWNER, "role": "admin"}).status_code == 403


# ---------------------------------------------------------------------------
# Users / bans
# ---------------------------------------------------------------------------
def test_admin_ban_and_unban_are_audited_and_idempotent(store):
    as_user(ADMIN)
    resp = client().post(f"/api/v1/admin/users/{USER}/ban", json={
        "reason": "abuse", "request_id": "ban-request-0001"})
    assert resp.status_code == 200, resp.text
    doc = store["mini"].docs[next(
        k for k, v in store["mini"].docs.items()
        if v.get("telegram_id") == USER)]
    assert doc["banned"] is True
    assert doc["ban_reason"] == "abuse"
    assert doc["banned_by"] == ADMIN

    # Same operation id must not create a second audit row.
    resp = client().post(f"/api/v1/admin/users/{USER}/ban", json={
        "reason": "abuse", "request_id": "ban-request-0001"})
    assert resp.status_code == 200
    assert resp.json()["duplicate"] is True
    assert sum(1 for d in store["actions"].docs.values()
               if d.get("action") == "ban") == 1

    resp = client().post(f"/api/v1/admin/users/{USER}/unban", json={
        "reason": "appeal", "request_id": "unban-request-01"})
    assert resp.status_code == 200
    assert doc["banned"] is False


def test_admin_cannot_ban_staff(store):
    as_user(ADMIN)
    resp = client().post(f"/api/v1/admin/users/{MODERATOR}/ban", json={
        "reason": "test"})
    assert resp.status_code == 403
    assert store["mini"].docs[next(
        k for k, v in store["mini"].docs.items()
        if v.get("telegram_id") == MODERATOR)].get("banned") is not True


def test_ban_body_rejects_extra_and_unknown_fields(store):
    as_user(ADMIN)
    resp = client().post(f"/api/v1/admin/users/{USER}/ban", json={
        "reason": "x", "role": "owner", "banned": True})
    assert resp.status_code == 422
    resp = client().post(f"/api/v1/admin/users/{USER}/ban", json={
        "reason": "x", "request_id": "short"})
    assert resp.status_code == 422


# ---------------------------------------------------------------------------
# Harem isolation
# ---------------------------------------------------------------------------
def test_harem_delete_only_touches_target_and_requires_count(store):
    as_user(ADMIN)
    preview = client().get(f"/api/v1/admin/users/{USER}/harem").json()
    assert preview["characters"] == 2
    assert preview["copies"] == 3
    assert preview["blocked"] is False

    resp = client().post(f"/api/v1/admin/users/{USER}/harem/delete", json={
        "confirm": True, "expected_characters": 99,
        "reason": "cleanup"})
    assert resp.status_code == 409
    assert store["users"].docs[next(
        k for k, v in store["users"].docs.items()
        if v.get("id") == USER)]["characters"]

    resp = client().post(f"/api/v1/admin/users/{USER}/harem/delete", json={
        "confirm": True, "expected_characters": 2,
        "reason": "cleanup", "request_id": "harem-delete-0001"})
    assert resp.status_code == 200, resp.text
    target = store["users"].docs[next(
        k for k, v in store["users"].docs.items() if v.get("id") == USER)]
    other = store["users"].docs[next(
        k for k, v in store["users"].docs.items() if v.get("id") == OTHER)]
    assert target["characters"] == []
    assert target["character_count"] == 0
    assert target["favorites"] == []
    assert other["characters"] == [{"id": 3, "count": 5}]

    assert any(d.get("action") == "harem_delete" and
               d.get("result") == "success"
               for d in store["actions"].docs.values())


def test_harem_delete_blocks_active_locks(store):
    as_user(ADMIN)
    store["locks"].docs[ObjectId()] = {
        "_id": ObjectId(), "user_id": USER, "character_id": 1,
        "status": "active", "quantity": 1,
    }
    resp = client().post(f"/api/v1/admin/users/{USER}/harem/delete", json={
        "confirm": True, "expected_characters": 2, "reason": "x"})
    assert resp.status_code == 409
    assert resp.json()["code"] == "HAREM_LOCKED"


def test_harem_delete_requires_explicit_confirmation(store):
    as_user(ADMIN)
    resp = client().post(f"/api/v1/admin/users/{USER}/harem/delete", json={
        "confirm": False, "expected_characters": 2})
    assert resp.status_code == 400
    assert resp.json()["code"] == "CONFIRMATION_REQUIRED"


def test_harem_delete_failure_is_audited_without_partial_clear(
        store, monkeypatch):
    as_user(ADMIN)

    async def broken_clear(*_args, **_kwargs):
        raise RuntimeError("database write failed")

    monkeypatch.setattr(admin, "_clear_bot_harem", broken_clear)
    resp = client().post(f"/api/v1/admin/users/{USER}/harem/delete", json={
        "confirm": True, "expected_characters": 2,
        "reason": "cleanup", "request_id": "harem-fail-000001"})
    assert resp.status_code == 500
    target = store["users"].docs[next(
        k for k, v in store["users"].docs.items() if v.get("id") == USER)]
    assert target["characters"] == [{"id": 1, "count": 2},
                                    {"id": 2, "count": 1}]
    assert target["character_count"] == 3
    failed = [d for d in store["actions"].docs.values()
              if d.get("action") == "harem_delete"]
    assert len(failed) == 1
    assert failed[0]["result"] == "failed"
    assert failed[0]["error"]


# ---------------------------------------------------------------------------
# Premium
# ---------------------------------------------------------------------------
def test_manual_premium_grant_is_idempotent_and_attributed(store):
    as_user(OWNER)
    resp = client().post("/api/v1/admin/premium/grant", json={
        "telegram_id": USER, "days": 30, "reason": "support",
        "request_id": "premium-grant-001"})
    assert resp.status_code == 200, resp.text
    doc = store["mini"].docs[next(
        k for k, v in store["mini"].docs.items()
        if v.get("telegram_id") == USER)]
    assert doc["premium_active"] is True
    assert doc["premium_source"] == "manual"
    assert doc["premium_granted_by"] == OWNER
    assert doc["premium_grant_reason"] == "support"
    expiry = doc["premium_expires_at"]
    assert expiry > utcnow() + timedelta(days=29)

    again = client().post("/api/v1/admin/premium/grant", json={
        "telegram_id": USER, "days": 30, "reason": "support",
        "request_id": "premium-grant-001"})
    assert again.status_code == 200
    assert again.json()["duplicate"] is True
    assert doc["premium_expires_at"] == expiry
    assert sum(1 for d in store["actions"].docs.values()
               if d.get("action") == "premium_grant") == 1


def test_premium_grant_validates_days_and_body(store):
    as_user(OWNER)
    assert client().post("/api/v1/admin/premium/grant", json={
        "telegram_id": USER, "days": 45}).status_code == 422
    assert client().post("/api/v1/admin/premium/grant", json={
        "telegram_id": USER, "days": 30, "is_admin": True}).status_code == 422
    assert client().post("/api/v1/admin/premium/grant", json={
        "telegram_id": 10**15, "days": 30}).status_code == 422


def test_premium_grant_extends_active_subscription(store):
    doc = store["mini"].docs[next(
        k for k, v in store["mini"].docs.items()
        if v.get("telegram_id") == USER)]
    previous = utcnow() + timedelta(days=10)
    doc.update({
        "premium_active": True,
        "premium_source": "telegram_stars",
        "premium_expires_at": previous,
        "premium_until": previous,
    })
    as_user(OWNER)
    resp = client().post("/api/v1/admin/premium/grant", json={
        "telegram_id": USER, "days": 30, "reason": "extension",
        "request_id": "premium-extend-01"})
    assert resp.status_code == 200, resp.text
    assert doc["premium_expires_at"] > previous + timedelta(days=29)
    assert doc["premium_source"] == "manual"


def test_lifetime_premium_cannot_be_shortened(store):
    doc = store["mini"].docs[next(
        k for k, v in store["mini"].docs.items()
        if v.get("telegram_id") == USER)]
    doc.update({
        "premium_active": True,
        "premium_source": "manual",
        "premium_expires_at": None,
        "premium_until": None,
    })
    as_user(OWNER)
    resp = client().post("/api/v1/admin/premium/grant", json={
        "telegram_id": USER, "days": 30, "request_id": "premium-life-0001"})
    assert resp.status_code == 409
    assert resp.json()["code"] == "LIFETIME_PREMIUM"
    assert doc["premium_expires_at"] is None
    assert doc["premium_active"] is True


def test_admin_cannot_touch_staff_or_self_with_premium(store):
    moderator_doc = store["mini"].docs[next(
        k for k, v in store["mini"].docs.items()
        if v.get("telegram_id") == MODERATOR)]
    moderator_doc.update({
        "premium_active": True,
        "premium_source": "manual",
        "premium_expires_at": utcnow() + timedelta(days=10),
        "premium_until": utcnow() + timedelta(days=10),
    })
    as_user(ADMIN)

    # An Admin may not grant Premium to the Owner, another Admin or a
    # Moderator, and may not grant it to itself.
    for target in (OWNER, MODERATOR, ADMIN):
        resp = client().post("/api/v1/admin/premium/grant", json={
            "telegram_id": target, "days": 30,
            "request_id": f"staff-grant-{target}"})
        assert resp.status_code == 403, (target, resp.text)

    # The same rule applies to revoking an active subscription.
    for target in (MODERATOR, ADMIN):
        resp = client().post("/api/v1/admin/premium/revoke", json={
            "telegram_id": target, "reason": "test",
            "request_id": f"staff-revoke-{target}"})
        assert resp.status_code == 403, (target, resp.text)

    assert moderator_doc["premium_active"] is True
    assert not any(d.get("action", "").startswith("premium_")
                   for d in store["actions"].docs.values())


def test_owner_may_touch_non_owner_staff_premium(store):
    as_user(OWNER)
    resp = client().post("/api/v1/admin/premium/grant", json={
        "telegram_id": MODERATOR, "days": 30,
        "request_id": "owner-grant-staff-1"})
    assert resp.status_code == 200, resp.text
    moderator_doc = store["mini"].docs[next(
        k for k, v in store["mini"].docs.items()
        if v.get("telegram_id") == MODERATOR)]
    assert moderator_doc["premium_active"] is True

    resp = client().post("/api/v1/admin/premium/revoke", json={
        "telegram_id": MODERATOR, "reason": "test",
        "request_id": "owner-revoke-staff-1"})
    assert resp.status_code == 200, resp.text
    assert moderator_doc["premium_active"] is False


def test_owner_cannot_grant_or_revoke_own_premium(store):
    as_user(OWNER)
    resp = client().post("/api/v1/admin/premium/grant", json={
        "telegram_id": OWNER, "days": 30,
        "request_id": "self-premium-grant-1"})
    assert resp.status_code == 403
    assert resp.json()["code"] == "SELF_TARGET"


def test_premium_revoke_preserves_payment_history(store):
    doc = store["mini"].docs[next(
        k for k, v in store["mini"].docs.items()
        if v.get("telegram_id") == USER)]
    doc.update({
        "premium_active": True,
        "premium_source": "telegram_stars",
        "premium_expires_at": utcnow() + timedelta(days=10),
        "premium_until": utcnow() + timedelta(days=10),
    })
    store["stars"].docs[ObjectId()] = {
        "_id": ObjectId(), "user_id": USER,
        "telegram_payment_charge_id": "charge-1", "amount": 50,
    }
    as_user(OWNER)
    resp = client().post("/api/v1/admin/premium/revoke", json={
        "telegram_id": USER, "reason": "policy",
        "request_id": "premium-revoke-01"})
    assert resp.status_code == 200, resp.text
    assert doc["premium_active"] is False
    assert doc["premium_expires_at"] is None
    assert len(store["stars"].docs) == 1
    assert doc["premium_revoked_by"] == OWNER
    assert doc["premium_revoke_reason"] == "policy"


# ---------------------------------------------------------------------------
# Reports
# ---------------------------------------------------------------------------
def test_report_dismiss_is_single_use(store):
    mid = ObjectId()
    _message(store, oid=mid)
    rid = _report(store, message_id=mid)
    as_user(MODERATOR)
    resp = client().post(f"/api/v1/admin/reports/{rid}/dismiss", json={
        "reason": "not spam", "request_id": "dismiss-request-1"})
    assert resp.status_code == 200, resp.text
    assert store["reports"].docs[rid]["status"] == "dismissed"

    resp = client().post(f"/api/v1/admin/reports/{rid}/dismiss", json={
        "reason": "again", "request_id": "dismiss-request-2"})
    assert resp.status_code == 409


def test_delete_reported_message_resolves_all_reports_for_it(store):
    mid = ObjectId()
    _message(store, oid=mid)
    rid = _report(store, message_id=mid)
    _report(store, message_id=mid, reporter=MODERATOR)
    other_mid = ObjectId()
    _message(store, oid=other_mid, text="other")
    other_rid = _report(store, message_id=other_mid)
    as_user(MODERATOR)

    resp = client().post(
        f"/api/v1/admin/reports/{rid}/delete-message", json={
            "reason": "spam", "request_id": "delete-msg-00001"})
    assert resp.status_code == 200, resp.text
    assert store["messages"].docs[mid]["deleted"] is True
    assert store["messages"].docs[mid]["text"] is None
    assert store["reports"].docs[rid]["status"] == "resolved"
    assert store["reports"].docs[other_rid]["status"] == "pending"


def test_ban_reported_sender(store):
    mid = ObjectId()
    _message(store, oid=mid)
    rid = _report(store, message_id=mid)
    as_user(MODERATOR)
    resp = client().post(
        f"/api/v1/admin/reports/{rid}/ban-sender", json={
            "reason": "abuse", "request_id": "ban-sender-0001"})
    assert resp.status_code == 200, resp.text
    doc = store["mini"].docs[next(
        k for k, v in store["mini"].docs.items()
        if v.get("telegram_id") == USER)]
    assert doc["banned"] is True
    assert store["reports"].docs[rid]["status"] == "resolved"


def test_moderator_cannot_ban_reported_owner(store):
    mid = ObjectId()
    _message(store, oid=mid, sender=SECOND_OWNER)
    rid = _report(store, message_id=mid, sender=SECOND_OWNER)
    as_user(MODERATOR)
    resp = client().post(
        f"/api/v1/admin/reports/{rid}/ban-sender", json={
            "reason": "test", "request_id": "ban-owner-000001"})
    assert resp.status_code == 403
    owner_doc = store["mini"].docs[next(
        k for k, v in store["mini"].docs.items()
        if v.get("telegram_id") == SECOND_OWNER)]
    assert owner_doc.get("banned") is not True
    assert store["reports"].docs[rid]["status"] == "pending"


def test_moderator_cannot_delete_reported_staff_message(store):
    for sender in (ADMIN, MODERATOR, SECOND_OWNER):
        mid = ObjectId()
        _message(store, oid=mid, sender=sender)
        rid = _report(store, message_id=mid, sender=sender)
        as_user(MODERATOR)
        resp = client().post(
            f"/api/v1/admin/reports/{rid}/delete-message", json={
                "reason": "test",
                "request_id": f"delete-staff-{sender}"})
        assert resp.status_code == 403, (sender, resp.text)
        assert store["messages"].docs[mid]["deleted"] is False
        assert store["reports"].docs[rid]["status"] == "pending"


def test_moderator_cannot_delete_own_reported_message(store):
    mid = ObjectId()
    _message(store, oid=mid, sender=MODERATOR)
    rid = _report(store, message_id=mid, sender=MODERATOR)
    as_user(MODERATOR)
    resp = client().post(
        f"/api/v1/admin/reports/{rid}/delete-message", json={
            "reason": "test", "request_id": "delete-self-000001"})
    assert resp.status_code == 403
    assert resp.json()["code"] == "SELF_TARGET"
    assert store["messages"].docs[mid]["deleted"] is False


def test_report_list_exposes_snapshot_after_message_deletion(store):
    mid = ObjectId()
    _message(store, oid=mid, text="original text")
    rid = _report(store, message_id=mid)
    store["reports"].docs[rid]["message_snapshot"] = {
        "text": "original text", "message_type": "text",
        "user_id": USER, "created_at": utcnow(),
    }
    store["messages"].docs[mid]["deleted"] = True
    store["messages"].docs[mid]["text"] = None
    as_user(MODERATOR)
    resp = client().get("/api/v1/admin/reports")
    assert resp.status_code == 200
    item = resp.json()["items"][0]
    assert item["message"]["text"] == "original text"
    assert item["sender"]["telegram_id"] == USER


def test_request_id_cannot_be_reused_for_a_different_target(store):
    as_user(ADMIN)
    first = client().post(f"/api/v1/admin/users/{USER}/ban", json={
        "reason": "first", "request_id": "shared-request-001"})
    assert first.status_code == 200

    second = client().post(f"/api/v1/admin/users/{OTHER}/ban", json={
        "reason": "second", "request_id": "shared-request-001"})
    assert second.status_code == 409
    assert second.json()["code"] == "REQUEST_ID_REUSED"
    other = store["mini"].docs[next(
        k for k, v in store["mini"].docs.items()
        if v.get("telegram_id") == OTHER)]
    assert other.get("banned") is not True
    assert sum(1 for d in store["actions"].docs.values()
               if d.get("request_id") == "shared-request-001") == 1


# ---------------------------------------------------------------------------
# Full role x endpoint matrix
# ---------------------------------------------------------------------------
ADMIN_ENDPOINTS = [
    ("GET", "/api/v1/admin/access", None, {rbac.MODERATOR, rbac.ADMIN, rbac.OWNER}),
    ("GET", "/api/v1/admin/dashboard", None, {rbac.MODERATOR, rbac.ADMIN, rbac.OWNER}),
    ("GET", "/api/v1/admin/users/search?telegram_id=999999", None, {rbac.ADMIN, rbac.OWNER}),
    ("GET", "/api/v1/admin/users/999999", None, {rbac.ADMIN, rbac.OWNER}),
    ("GET", "/api/v1/admin/users/999999/harem", None, {rbac.ADMIN, rbac.OWNER}),
    ("POST", "/api/v1/admin/users/999999/ban", {}, {rbac.ADMIN, rbac.OWNER}),
    ("POST", "/api/v1/admin/users/999999/unban", {}, {rbac.ADMIN, rbac.OWNER}),
    ("POST", "/api/v1/admin/users/999999/harem/delete",
     {"confirm": True, "expected_characters": 0}, {rbac.ADMIN, rbac.OWNER}),
    ("GET", "/api/v1/admin/premium", None, {rbac.ADMIN, rbac.OWNER}),
    ("POST", "/api/v1/admin/premium/grant",
     {"telegram_id": 999999, "days": 30}, {rbac.ADMIN, rbac.OWNER}),
    ("POST", "/api/v1/admin/premium/revoke",
     {"telegram_id": 999999}, {rbac.ADMIN, rbac.OWNER}),
    ("GET", "/api/v1/admin/reports", None, {rbac.MODERATOR, rbac.ADMIN, rbac.OWNER}),
    ("GET", f"/api/v1/admin/reports/{ObjectId()}", None,
     {rbac.MODERATOR, rbac.ADMIN, rbac.OWNER}),
    ("POST", f"/api/v1/admin/reports/{ObjectId()}/delete-message", {},
     {rbac.MODERATOR, rbac.ADMIN, rbac.OWNER}),
    ("POST", f"/api/v1/admin/reports/{ObjectId()}/ban-sender", {},
     {rbac.MODERATOR, rbac.ADMIN, rbac.OWNER}),
    ("POST", f"/api/v1/admin/reports/{ObjectId()}/dismiss", {},
     {rbac.MODERATOR, rbac.ADMIN, rbac.OWNER}),
    ("GET", "/api/v1/admin/admins", None, {rbac.ADMIN, rbac.OWNER}),
    ("POST", "/api/v1/admin/admins/promote",
     {"telegram_id": OTHER, "role": "moderator"}, {rbac.OWNER}),
    ("POST", f"/api/v1/admin/admins/{MODERATOR}/remove", {}, {rbac.OWNER}),
    ("GET", "/api/v1/admin/logs", None, {rbac.ADMIN, rbac.OWNER}),
]


def _request(method, path, body):
    kwargs = {}
    if body is not None:
        kwargs["json"] = body
    return client().request(method, path, **kwargs)


@pytest.mark.parametrize("role,uid", [
    (rbac.MODERATOR, MODERATOR),
    (rbac.ADMIN, ADMIN),
    (rbac.OWNER, OWNER),
])
def test_admin_endpoint_role_matrix(store, role, uid):
    as_user(uid)
    for method, path, body, allowed in ADMIN_ENDPOINTS:
        resp = _request(method, path, body)
        if role in allowed:
            assert resp.status_code not in (401, 403), (
                role, method, path, resp.status_code, resp.text)
        else:
            assert resp.status_code == 403, (
                role, method, path, resp.status_code, resp.text)


def test_admin_endpoint_matrix_normal_and_unauthenticated(store):
    for method, path, body, _allowed in ADMIN_ENDPOINTS:
        main.app.dependency_overrides.clear()
        resp = _request(method, path, body)
        assert resp.status_code == 401, (method, path, resp.status_code)
        as_user(USER)
        resp = _request(method, path, body)
        assert resp.status_code == 403, (method, path, resp.status_code)


def test_banned_user_cannot_reach_any_admin_endpoint(store, monkeypatch):
    from fastapi import HTTPException

    async def fake_validate(_init_data):
        return TgUser({"id": USER, "first_name": "Banned"}, verified=True)

    async def reject(_uid):
        raise HTTPException(status_code=403, detail="This account is suspended")

    monkeypatch.setattr(auth, "validate_init_data", fake_validate)
    monkeypatch.setattr(auth, "_reject_banned", reject)
    main.app.dependency_overrides.clear()
    for method, path, body, _allowed in ADMIN_ENDPOINTS:
        resp = client().request(
            method, path, json=body,
            headers={"Authorization": "tma fake-but-validated"})
        assert resp.status_code == 403, (method, path, resp.status_code)


# ---------------------------------------------------------------------------
# Dashboard
# ---------------------------------------------------------------------------
def test_dashboard_counts_come_from_collections(store):
    now = utcnow()
    store["mini"].docs[next(
        k for k, v in store["mini"].docs.items()
        if v.get("telegram_id") == USER)].update({
            "premium_active": True,
            "premium_expires_at": now + timedelta(days=5),
        })
    rid = ObjectId()
    store["reports"].docs[rid] = {
        "_id": rid, "status": "pending", "created_at": now,
        "message_id": str(ObjectId()),
    }
    as_user(MODERATOR)
    body = client().get("/api/v1/admin/dashboard").json()
    assert body["total_users"] == 6
    assert body["premium_users"] == 1
    assert body["pending_reports"] == 1
