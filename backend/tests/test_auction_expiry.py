from datetime import timedelta
from types import SimpleNamespace

import pytest
from bson import ObjectId

from backend.app.services import auctions as svc
from backend.app.utils import ApiError, utcnow


class FakeAuctions:
    def __init__(self, doc):
        self.doc = doc
        self.last_filter = None

    async def find_one(self, flt):
        return self.doc

    async def find_one_and_update(self, flt, update, *, return_document=None):
        self.last_filter = flt
        return None


def auction_doc(*, expired=False):
    return {
        "_id": ObjectId(),
        "seller_id": 10,
        "character_id": 99,
        "status": svc.ACTIVE,
        "buy_now_price": 500,
        "current_bid": None,
        "current_bidder_id": None,
        "ends_at": utcnow() + timedelta(minutes=-5 if expired else 5),
    }


@pytest.mark.asyncio
async def test_expired_buy_now_never_debits(monkeypatch):
    doc = auction_doc(expired=True)
    monkeypatch.setattr(svc, "auctions", FakeAuctions(doc))
    debits = []
    monkeypatch.setattr(svc.coins, "debit",
                        lambda *a, **k: debits.append((a, k)))

    with pytest.raises(ApiError) as exc:
        await svc.buy_now(SimpleNamespace(id=20), str(doc["_id"]))
    assert exc.value.status_code == 409
    assert exc.value.code == "AUCTION_EXPIRED"
    assert debits == []


@pytest.mark.asyncio
async def test_atomic_claim_requires_unexpired_auction(monkeypatch):
    doc = auction_doc(expired=False)
    fake = FakeAuctions(doc)
    monkeypatch.setattr(svc, "auctions", fake)

    async def debit(*a, **k):
        return 1000

    refunds = []

    async def credit(user_id, amount, tx_type, **k):
        refunds.append((user_id, amount, tx_type))
        return 1500

    monkeypatch.setattr(svc.coins, "debit", debit)
    monkeypatch.setattr(svc.coins, "credit", credit)

    with pytest.raises(ApiError) as exc:
        await svc.buy_now(SimpleNamespace(id=20), str(doc["_id"]))
    assert exc.value.code == "AUCTION_CLOSED"
    assert "$gt" in fake.last_filter["ends_at"]
    assert refunds == [(20, 500, "refund")]
