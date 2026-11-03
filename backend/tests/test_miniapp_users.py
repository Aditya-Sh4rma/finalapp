import pytest

import backend.app.db as db
import backend.app.services.miniapp_users as svc
from backend.app.auth import TgUser


class FakeMiniUsers:
    def __init__(self, docs=None):
        self.docs = {d["telegram_id"]: dict(d) for d in (docs or [])}
        self._next_id = 1000

    async def find_one_and_update(self, flt, update, *, upsert=False,
                                  return_document=None):
        if "telegram_id" in flt:
            key = flt["telegram_id"]
            doc = self.docs.get(key)
            if doc is None:
                doc = dict(update["$setOnInsert"])
                doc["_id"] = self._next_id
                self._next_id += 1
                self.docs[key] = doc
            return dict(doc)

        doc = next((d for d in self.docs.values()
                    if d["_id"] == flt["_id"]), None)
        if doc is None:
            return None
        if flt.get("welcome_granted") == {"$ne": True} \
                and doc.get("welcome_granted") is True:
            return None
        doc.update(update.get("$set") or {})
        for key, value in (update.get("$inc") or {}).items():
            doc[key] = int(doc.get(key) or 0) + value
        return dict(doc)

    async def update_one(self, flt, update):
        doc = next((d for d in self.docs.values()
                    if d["_id"] == flt["_id"]), None)
        if doc is not None:
            doc.update(update.get("$set") or {})


class FakeCoinTx:
    def __init__(self):
        self.rows = []

    async def insert_one(self, doc):
        self.rows.append(dict(doc))


@pytest.fixture
def fake_store(monkeypatch):
    store = FakeMiniUsers()
    tx = FakeCoinTx()
    monkeypatch.setattr(svc, "miniapp_users", store)
    monkeypatch.setattr(db, "coin_transactions", tx)
    monkeypatch.setattr(svc.settings, "WELCOME_COINS", 5000)
    return store, tx


@pytest.mark.asyncio
async def test_dev_identity_never_overwrites_real_user(fake_store):
    store, tx = fake_store
    store.docs[42] = {
        "_id": 1, "telegram_id": 42, "username": "real_name",
        "first_name": "Real Name", "photo_url": None, "coins": 10,
        "welcome_granted": True,
    }
    doc = await svc.ensure_user(TgUser({
        "id": 42, "first_name": "DevUser42", "username": "dev_42",
    }, verified=False))
    assert doc["username"] == "real_name"
    assert doc["first_name"] == "Real Name"
    assert tx.rows == []


@pytest.mark.asyncio
async def test_verified_user_syncs_identity_and_gets_one_welcome(fake_store):
    store, tx = fake_store
    user = TgUser({
        "id": 42, "first_name": "Real Name", "username": "real_name",
    }, verified=True)
    first = await svc.ensure_user(user)
    second = await svc.ensure_user(user)

    assert first["username"] == "real_name"
    assert first["first_name"] == "Real Name"
    assert first["coins"] == 5000
    assert second["coins"] == 5000
    assert len(tx.rows) == 1
    assert tx.rows[0]["user_id"] == 42
    assert tx.rows[0]["transaction_type"] == "welcome"


@pytest.mark.asyncio
async def test_dev_user_gets_no_welcome_coins(fake_store):
    store, tx = fake_store
    doc = await svc.ensure_user(TgUser({
        "id": 43, "first_name": "DevUser43", "username": "dev_43",
    }, verified=False))
    assert doc["coins"] == 0
    assert doc["welcome_granted"] is False
    assert tx.rows == []
