import pytest

from backend.app.services import trades as svc


@pytest.mark.asyncio
async def test_compensation_runs_in_reverse_order(monkeypatch):
    events = []

    async def remove(user_id, cid, qty):
        events.append(("remove", user_id, cid, qty))
        return True

    async def grant(user_id, cid, qty=1):
        events.append(("grant", user_id, cid))

    async def debit(user_id, amount, tx_type, **k):
        events.append(("debit", user_id, amount, tx_type))
        return 0

    async def credit(user_id, amount, tx_type, **k):
        events.append(("credit", user_id, amount, tx_type))
        return 0

    monkeypatch.setattr(svc, "remove_copies", remove)
    monkeypatch.setattr(svc, "grant_copy", grant)
    monkeypatch.setattr(svc.coins, "debit", debit)
    monkeypatch.setattr(svc.coins, "credit", credit)

    moves = [
        {"kind": "character", "from": 1, "to": 2,
         "character_id": 100, "quantity": 1, "key": "trade:1:offered:100"},
        {"kind": "coins", "from": None, "to": 2, "amount": 300,
         "escrow": True, "key": "trade:1:coins:offered"},
        {"kind": "coins", "from": 1, "to": 2, "amount": 700,
         "escrow": False, "key": "trade:1:coins:requested"},
    ]
    assert await svc._compensate_moves(moves, 1) is True

    # Last settlement move is compensated first.
    assert events[0] == ("debit", 2, 700, "trade_payment_out")
    assert events[1] == ("credit", 1, 700, "trade_payment_in")
    assert events[2] == ("debit", 2, 300, "trade_refund")
    assert events[3] == ("remove", 2, 100, 1)
    assert events[4] == ("grant", 1, 100)


@pytest.mark.asyncio
async def test_partial_compensation_is_reported_as_failed(monkeypatch):
    async def remove(user_id, cid, qty):
        return False

    async def grant(user_id, cid, qty=1):
        raise AssertionError("must not grant after a failed removal")

    monkeypatch.setattr(svc, "remove_copies", remove)
    monkeypatch.setattr(svc, "grant_copy", grant)

    moves = [{"kind": "character", "from": 1, "to": 2,
              "character_id": 100, "quantity": 1, "key": "trade:1:offered:100"}]
    assert await svc._compensate_moves(moves, 1) is False


def test_settlement_plan_uses_stable_journal_keys():
    claimed = {
        "trade_id": 55,
        "initiator_id": 1,
        "partner_id": 2,
        "offered": [{"character_id": 100, "quantity": 2}],
        "requested": [{"character_id": 200, "quantity": 1}],
        "offered_coins": 300,
        "requested_coins": 700,
    }
    plan = svc._settlement_plan(claimed)
    keys = {move["key"] for move in plan}
    assert keys == {
        "55:offered:100",
        "55:requested:200",
        "55:coins:offered",
        "55:coins:requested",
    }
    by_key = {move["key"]: move for move in plan}
    assert by_key["55:offered:100"]["from"] == 1
    assert by_key["55:offered:100"]["to"] == 2
    assert by_key["55:requested:200"]["from"] == 2
    assert by_key["55:requested:200"]["to"] == 1
