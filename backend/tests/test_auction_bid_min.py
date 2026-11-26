from bson import ObjectId

from backend.app.services.auctions import min_bid_for, serialize_auction


def _doc(**kw):
    base = {
        "_id": ObjectId(),
        "seller_id": 1,
        "character_id": 2,
        "starting_bid": 1000,
        "status": "active",
    }
    base.update(kw)
    return base


def test_auction_payload_exposes_server_min_next_bid():
    a = serialize_auction(_doc())
    assert a["min_next_bid"] == min_bid_for(None, 1000) == 1050

    a = serialize_auction(_doc(current_bid=1500))
    assert a["min_next_bid"] == min_bid_for(1500, 1000) == 1575


def test_auction_payload_min_next_bid_is_hidden_when_closed():
    a = serialize_auction(_doc(status="completed", current_bid=1500))
    assert a["min_next_bid"] is None
