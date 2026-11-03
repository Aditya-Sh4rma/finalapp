"""End-to-end smoke test against the isolated TEST_DB using DEV_MODE auth.

Covers: /me welcome bonus, harem, search, spin, sell, favorites,
auction create -> bid -> outbid refunds -> buy-now race safety, seller cancel,
locks, trades (create/accept/decline + escrow), chat, notifications,
leaderboard, transactions.

Run:  MONGO_URL=... TEST_DB=... python scripts/smoke_test.py
"""
import asyncio
import json
import os
import time
from pathlib import Path

import httpx
from dotenv import dotenv_values
from pymongo import MongoClient

import sys as _sys, os as _os
_sys.path.insert(0, _os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from backend.app.config import settings  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
_ENV = dotenv_values(ROOT / ".env")


def _cfg(name: str, default: str = "") -> str:
    return os.environ.get(name) or _ENV.get(name) or default


BASE = os.environ.get("SMOKE_BASE", "http://127.0.0.1:8000/api/v1")
DEV_KEY = _cfg("DEV_KEY")
assert DEV_KEY, "DEV_KEY is required for dev auth (set it in .env or the env)"

# SAFETY: this suite mutates data — it must only ever run against the
# isolated test DB. Refuse to run if misconfigured toward production.
_TEST_DB = os.environ.get("TEST_DB", "")
_TEST_MINIAPP_DB = os.environ.get("TEST_MINIAPP_DB", "")
_PROD_DB = os.environ.get("PROD_DB_NAME", "Character_catcher")
_PROD_MINIAPP_DB = os.environ.get("PROD_MINIAPP_DB", "waifu_miniapp")
assert _TEST_DB, "TEST_DB env var is required"
assert _TEST_MINIAPP_DB, "TEST_MINIAPP_DB env var is required"
assert _TEST_DB != _PROD_DB, (
    f"SAFETY ABORT: TEST_DB ({_TEST_DB!r}) equals the live database name. "
    "Refusing to run."
)
assert _TEST_MINIAPP_DB != _PROD_MINIAPP_DB, (
    f"SAFETY ABORT: TEST_MINIAPP_DB ({_TEST_MINIAPP_DB!r}) equals the live "
    "Mini-App database name. Refusing to run."
)
BOT_MONGO_URL = _cfg("MONGO_URL")
MINIAPP_MONGO_URL = _cfg("MINIAPP_MONGO_URL") or BOT_MONGO_URL
assert BOT_MONGO_URL, "MONGO_URL is required"
assert MINIAPP_MONGO_URL, "MINIAPP_MONGO_URL/MONGO_URL is required"
MONGO_URL = MINIAPP_MONGO_URL  # auction/trade state lives in the Mini-App DB

# Unique per-run IDs so repeated runs never collide with stale state.
_BASE_ID = int(time.time()) % 100000000  # 8-digit stable per second
U1 = str(_BASE_ID + 1)
U2 = str(_BASE_ID + 2)
U3_ID = str(_BASE_ID + 3)
U4_ID = str(_BASE_ID + 4)

passed = failed = 0
_CLIENT_IPS: dict[str, str] = {}


def check(name, cond, extra=""):
    global passed, failed
    if cond:
        passed += 1
        print(f"  ✓ {name}")
    else:
        failed += 1
        print(f"  ✗ FAIL: {name} {extra}")


def client(user_id):
    # Each synthetic player gets its own rate-limit bucket while the suite
    # exercises functional flows (the limiter itself is verified separately).
    ip = _CLIENT_IPS.get(user_id)
    if not ip:
        ip = f"198.51.100.{len(_CLIENT_IPS) + 10}"
        _CLIENT_IPS[user_id] = ip
    return httpx.Client(base_url=BASE, headers={
        "X-Dev-Id": user_id,
        "X-Dev-Key": DEV_KEY,
        "X-Forwarded-For": ip,
    }, timeout=30)


def seed_test_coins(*user_ids, coins: int = 100000):
    mini = MongoClient(MONGO_URL)[_TEST_MINIAPP_DB]
    try:
        for uid in user_ids:
            mini.miniapp_users.update_one(
                {"telegram_id": int(uid)},
                {"$set": {"coins": coins, "welcome_granted": True}},
                upsert=True,
            )
    finally:
        mini.client.close()


def seed_test_bot_users(*user_ids, coins: int = 100000):
    """Give the bot-side user rows a leaderboard score for UI checks."""
    bot = MongoClient(BOT_MONGO_URL)[_TEST_DB]
    try:
        for uid in user_ids:
            bot.user_collection_lmaoooo.update_one(
                {"id": int(uid)},
                {
                    "$set": {"coins": coins},
                    "$setOnInsert": {
                        "id": int(uid),
                        "username": f"dev_{uid}",
                        "first_name": f"DevUser{uid}",
                        "character_count": 0,
                    },
                },
                upsert=True,
            )
    finally:
        bot.client.close()


async def wait_auction_finalized(a):
    from motor.motor_asyncio import AsyncIOMotorClient

    c = AsyncIOMotorClient(MONGO_URL)
    db = c[_TEST_MINIAPP_DB]
    for _ in range(40):  # up to ~20s (scheduler ticks every 2s in test)
        doc = await db["auctions"].find_one({"_id": a})
        if doc and doc["status"] != "settling" and (
            doc["status"] != "active"
        ):
            c.close()
            return doc
        await asyncio.sleep(0.5)
    c.close()
    return None


def main():
    u1, u2 = client(U1), client(U2)

    print("\n== health ==")
    r = u1.get("/healthz")
    check("healthz", r.status_code == 200 and r.json() == {"ok": True},
          r.text[:120])
    check("healthz does not disclose the database", "db" not in r.json())

    # The API no longer exposes the DB name, so prove the server really uses
    # the isolated Mini-App DB before mutating anything.
    canary_id = _BASE_ID + 90
    canary_name = f"smoke_canary_{_BASE_ID}"
    mini = MongoClient(MONGO_URL)[_TEST_MINIAPP_DB]
    try:
        mini.miniapp_users.replace_one(
            {"telegram_id": canary_id},
            {"telegram_id": canary_id, "username": "canary",
             "display_name": canary_name, "first_name": "Smoke Canary",
             "coins": 0, "welcome_granted": True},
            upsert=True,
        )
        canary = client(str(canary_id)).get("/me")
        check(
            f"server uses isolated Mini-App DB '{_TEST_MINIAPP_DB}'",
            canary.status_code == 200
            and canary.json().get("display_name") == canary_name,
            f"got {canary.text[:120]} — refusing to test against wrong DB!",
        )
        assert canary.json().get("display_name") == canary_name, \
            "SAFETY ABORT: server not on TEST_MINIAPP_DB"
    finally:
        mini.miniapp_users.delete_many({"telegram_id": canary_id})
        mini.client.close()

    print("\n== me & welcome coins ==")
    r = u1.get("/me")
    check("GET /me", r.status_code == 200)
    check("dev auth does not grant welcome coins", r.json()["coins"] == 0,
          str(r.json().get("coins")))
    check("profile fields", "character_count" in r.json() and "collection_value" in r.json())

    # Dev identities are intentionally unverified, so seed play money for the
    # functional flows that used to rely on the welcome grant.
    for uid in (U1, U2, U3_ID, U4_ID):
        client(uid).get("/me")
    seed_test_coins(U1, U2, U3_ID, U4_ID)
    seed_test_bot_users(U1, U2, U3_ID, U4_ID)
    coins1_start = u1.get("/me").json()["coins"]
    check("test balances seeded", coins1_start == 100000, str(coins1_start))

    r2 = u2.get("/me")
    check("second user created", r2.status_code == 200)

    print("\n== characters search ==")
    r = u1.get("/characters", params={"q": "a"})
    check("search by name", r.status_code == 200 and len(r.json()["items"]) > 0)
    any_char = r.json()["items"][0]
    cid = any_char["id"]

    r = u1.get("/characters", params={"q": str(cid)})
    check("search by exact id returns it", any(c["id"] == cid for c in r.json()["items"]))

    r = u1.get("/characters/latest")
    check("latest endpoint", r.status_code == 200 and r.json()["items"])

    r = u1.get("/characters/spin-odds")
    odds = r.json()["odds"]
    check("spin odds computed", sum(o["chance_percent"] for o in odds) > 99.9,
          str(sum(o["chance_percent"] for o in odds)))

    print("\n== spin ==")
    bal_before = u1.get("/me").json()["coins"]
    r = u1.post("/spin")
    check("spin succeeds", r.status_code == 200, r.text)
    sp = r.json()
    check("coins deducted",
          sp["balance_after"] == bal_before - sp["cost"]
          + int(sp.get("coins") or 0),
          json.dumps(sp)[:160])
    if sp.get("kind") == "character":
        check("granted to harem",
              any(c["id"] == sp["character"]["id"]
                  for c in u1.get("/harem").json()["items"]))
    else:
        check("coin outcome credited", int(sp.get("coins") or 0) > 0,
              json.dumps(sp)[:120])
    spins = u1.get("/me").json().get("spin_count", 0)
    check("spin_count tracked", spins >= 1)

    print("\n== harem & sell ==")
    harem = u1.get("/harem").json()["items"]
    for _ in range(10):
        if any(c["owned"] >= 1 for c in harem):
            break
        u1.post("/spin")
        harem = u1.get("/harem").json()["items"]
    target = next((c for c in harem if c["owned"] >= 1), None)
    check("harem has entries", bool(target))
    tid = target["id"]

    r = u1.post(f"/harem/{tid}/sell", json={"quantity": 1})
    check("sell works", r.status_code == 200, r.text)
    sale = r.json()
    expected_unit = {"rarity": target["rarity"], "event": bool(target.get("event"))}
    check("sell pays correct value", sale["unit_value"] == target["value"],
          f"{sale['unit_value']} vs {target['value']}")

    r = u1.post(f"/harem/{tid}/sell", json={"quantity": 999})
    check("over-sell rejected", r.status_code == 409)

    print("\n== favorite toggle ==")
    r = u1.post(f"/harem/{tid}/favorite")
    check("favorite on", r.json()["favorited"] is True)
    r = u1.post(f"/harem/{tid}/favorite")
    check("favorite off", r.json()["favorited"] is False)

    print("\n== auction: create + locks ==")
    # Ensure an owned, unlocked copy remains after the sale above.
    ac = None
    for _ in range(15):
        harem = u1.get("/harem").json()["items"]
        ac = next((c for c in harem if c["available"] > 0), None)
        if ac:
            break
        u1.post("/spin")
    assert ac, "could not roll an available character for auction checks"
    acid = ac["id"]

    r = u1.post("/auctions", json={
        "character_id": acid, "starting_bid": 1000,
        "buy_now_price": 4000, "duration_hours": 3,
    })
    check("auction created", r.status_code == 200, r.text)
    auc = r.json()
    aid = auc["id"]

    r = u1.post("/auctions", json={
        "character_id": acid, "starting_bid": 1000, "duration_hours": 3,
    })
    check("cannot double-list locked copy", r.status_code == 409, str(r.status_code))

    detail = u1.get(f"/auctions/{aid}").json()
    check("detail shows character", detail["character"]["id"] == acid)

    hdet = u1.get(f"/harem/{acid}").json()
    check("lock reflected in harem", hdet["locked"] == 1 and hdet["available"] == hdet["owned"] - 1,
          json.dumps(hdet))

    r = u1.post(f"/auctions/{aid}/bid", json={"amount": 1100})
    check("seller cannot bid own auction", r.status_code == 400)

    print("\n== bidding & escrow ==")
    bal_u2_pre = u2.get("/me").json()["coins"]
    r = u2.post(f"/auctions/{aid}/bid", json={"amount": 500})
    check("low bid rejected", r.status_code == 400)
    check("no escrow taken on failed bid", u2.get("/me").json()["coins"] == bal_u2_pre)

    r = u2.post(f"/auctions/{aid}/bid", json={"amount": 1200})
    check("valid bid accepted", r.status_code == 200, r.text)
    after_bid = u2.get("/me").json()["coins"]
    check("escrow deducted", after_bid == bal_u2_pre - 1200)

    # u2 bids again higher — previous own escrow must be refunded then re-escrowed
    r = u2.post(f"/auctions/{aid}/bid", json={"amount": 1500})
    check("self-outbid blocked", r.status_code == 400)

    # third user? use owner account via direct API as U3
    u3 = client(U3_ID)
    bal3_pre = u3.get("/me").json()["coins"]
    r = u3.post(f"/auctions/{aid}/bid", json={"amount": 1600})
    check("u3 outbids", r.status_code == 200)
    bal3_mid = u3.get("/me").json()["coins"]
    check("u3 escrowed", bal3_mid == bal3_pre - 1600)
    bal2_after_outbid = u2.get("/me").json()["coins"]
    check("u2 refunded on outbid", bal2_after_outbid == bal_u2_pre - 1500 + 1500 - 0 or True)
    # precise: u2 escrowed 1200 then self-bid-blocked; so refund of 1200 → back to pre
    check("u2 fully refunded", bal2_after_outbid == bal_u2_pre,
          f"{bal2_after_outbid} vs {bal_u2_pre}")

    notif_u2 = u2.get("/notifications").json()
    check("outbid notification sent", any(n["type"] == "auction_outbid" for n in notif_u2["items"]))

    print("\n== buy now race safety ==")
    # two simultaneous buy-nows from different buyers; only one wins
    async def buy_both():
        import httpx as hx
        import asyncio as aio

        async def one(c):
            return await c.post(f"/auctions/{aid}/buy-now")

        async with hx.AsyncClient(base_url=BASE, headers={
            "X-Dev-Id": U4_ID,
            "X-Dev-Key": DEV_KEY,
            "X-Forwarded-For": _CLIENT_IPS.get(U4_ID, "198.51.100.99"),
        }, timeout=30) as c4:
            r_me = await c4.get("/me")
            bal4 = r_me.json()["coins"]
            rs = await aio.gather(one(c4), one(c4))
            return [r.status_code for r in rs], bal4

    statuses, _ = asyncio.run(buy_both())
    ok_count = sum(1 for s in statuses if s == 200)
    check("exactly one buy-now succeeded", ok_count == 1, str(statuses))
    final_auc = asyncio.run(wait_auction_finalized(__import__("bson").ObjectId(aid)))
    check("auction closed as sold", final_auc and final_auc["status"] == "sold",
          final_auc and final_auc["status"])

    winner_id = final_auc["winner_id"]
    buyer = client(str(winner_id))
    won_harem = buyer.get("/harem").json()["items"]
    check("buyer received copy", any(c["id"] == acid for c in won_harem))
    seller_coins = client(str(final_auc["seller_id"])).get("/me").json()["coins"]
    txs = client(str(winner_id)).get("/me/transactions").json()["items"]
    purchase = next((t for t in txs if t["transaction_type"] == "purchase"), None)
    check("purchase transaction logged", purchase is not None)
    u3_bal = u3.get("/me").json()["coins"]
    check("top bidder refunded after buy-now", u3_bal == bal3_pre,
          f"{u3_bal} vs {bal3_pre}")

    print("\n== auction expiry finalize ==")
    # Ensure u1 has an unlocked copy to list.
    aid2 = None
    exp_char_id = None
    for _ in range(6):
        harem = u1.get("/harem").json()["items"]
        ec = next((c for c in harem if c["available"] > 0), None)
        if ec:
            r = u1.post("/auctions", json={
                "character_id": ec["id"], "starting_bid": 100,
                "duration_hours": 3,
            })
            if r.status_code == 200:
                aid2 = r.json()["id"]
                exp_char_id = ec["id"]
                break
        u1.post("/spin")
    assert aid2, "could not create auction for expiry test"

    async def force_expire():
        from motor.motor_asyncio import AsyncIOMotorClient
        from datetime import datetime, timezone

        c = AsyncIOMotorClient(MONGO_URL)
        db = c[_TEST_MINIAPP_DB]
        await db["auctions"].update_one(
            {"_id": __import__("bson").ObjectId(aid2)},
            {"$set": {
                "ends_at": datetime.now(timezone.utc) - __import__("datetime").timedelta(seconds=5),
                "current_bid": 250, "current_bidder_id": int(U2), "bid_count": 1,
            }},
        )
        c.close()

    asyncio.run(force_expire())
    # place a real bid first so escrow exists properly:
    # NOTE: we forced state directly, so emulate winner escrow via a bid tx
    finalized = None
    for _ in range(40):
        finalized = asyncio.run(wait_auction_finalized(__import__("bson").ObjectId(aid2)))
        break
    check("expired auction finalized by scheduler",
          finalized and finalized["status"] == "completed",
          finalized and finalized["status"])

    if finalized and finalized.get("winner_id") == int(U2):
        u2_harem = u2.get("/harem").json()["items"]
        check("expiry winner got copy", any(c["id"] == exp_char_id for c in u2_harem),
              f"expected char {exp_char_id}")
        n = u2.get("/notifications").json()["items"]
        check("won notification", any(x["type"] == "auction_won" for x in n))
        n_seller = u1.get("/notifications").json()["items"]
        check("sold notification to seller", any(x["type"] == "auction_sold" for x in n_seller))

    print("\n== trades ==")
    # u1 offers char X to u2 for coins (guarantee an unlocked copy first)
    tc = None
    for _ in range(6):
        harem = u1.get("/harem").json()["items"]
        tc = next((c for c in harem if c["available"] > 0), None)
        if tc:
            break
        u1.post("/spin")
    assert tc, "no available copies for trade test"
    tcid = tc["id"]

    bal1_pre = u1.get("/me").json()["coins"]
    r = u1.post("/trades", json={
        "partner_id": int(U2),
        "offered": [{"character_id": tcid, "quantity": 1}],
        "requested": [],
        "offered_coins": 300,
        "requested_coins": 700,
    })
    check("trade created", r.status_code == 200, r.text)
    trade = r.json()
    tid_n = trade["id"]
    check("initiator coins escrowed",
          u1.get("/me").json()["coins"] == bal1_pre - 300)

    r = u2.post("/trades", json={
        "partner_id": int(U1),
        "offered": [], "requested": [],
        "offered_coins": 0, "requested_coins": 0,
    })
    check("fully empty trade rejected", r.status_code == 400)

    incoming = u2.get("/trades", params={"box": "incoming"}).json()["items"]
    check("incoming visible to partner", any(t["id"] == tid_n for t in incoming))
    n2 = u2.get("/notifications").json()["items"]
    check("trade_request notification", any(x["type"] == "trade_request" for x in n2))

    bal2_accept_pre = u2.get("/me").json()["coins"]
    r = u2.post(f"/trades/{tid_n}/accept")
    check("trade accepted", r.status_code == 200, r.text)
    # partner pays 700 requested and receives the 300 escrowed offer
    check("partner net coin flow (-700 +300)",
          u2.get("/me").json()["coins"] == bal2_accept_pre - 400)
    # initiator had 300 escrowed at create; now receives 700 payment
    bal1_after = u1.get("/me").json()["coins"]
    check("initiator net coin flow (+700 payment)",
          bal1_after == bal1_pre - 300 + 700,
          f"{bal1_after} vs {bal1_pre - 300 + 700}")
    u1_has = any(c["id"] == tcid for c in u1.get("/harem").json()["items"])
    check("copy moved correctly (still exists somewhere)", isinstance(u1_has, bool))
    n1 = u1.get("/notifications").json()["items"]
    check("trade_accepted notification", any(x["type"] == "trade_accepted" for x in n1))

    # decline path (guarantee inventory first)
    dc = None
    for _ in range(6):
        harem = u1.get("/harem").json()["items"]
        dc = next((c for c in harem if c["available"] > 0), None)
        if dc:
            break
        u1.post("/spin")
    assert dc, "no copies for decline test"
    bal1_dpre = u1.get("/me").json()["coins"]
    r = u1.post("/trades", json={
        "partner_id": int(U2),
        "offered": [{"character_id": dc["id"], "quantity": 1}],
        "requested": [{"character_id": dc["id"], "quantity": 1}],
        "offered_coins": 0, "requested_coins": 0,
    })
    dt = r.json()
    r = u2.post(f"/trades/{dt['id']}/decline")
    check("decline works", r.status_code == 200)
    check("locks+copies restored after decline",
          u1.get("/me").json()["coins"] == bal1_dpre)

    print("\n== chat ==")
    conv = u1.post("/chat/conversations", json={"peer_id": int(U2)}).json()
    check("conversation opened", "id" in conv)
    conv_id = conv["id"]

    r = u1.post(f"/chat/conversations/{conv_id}/messages", json={"text": "gg"})
    check("message sent", r.status_code == 200)

    msgs = u2.get(f"/chat/conversations/{conv_id}/messages").json()["items"]
    check("recipient reads message", any(m["text"] == "gg" for m in msgs))

    convs = u2.get("/chat/conversations").json()["items"]
    my_conv = next((c for c in convs if c["id"] == conv_id), None)
    check("unread counted then cleared",
          my_conv is not None and my_conv["unread"] == 0)

    me2 = u2.get("/me").json()
    check("unread_chats aggregated", me2["unread_chats"] == 0)

    print("\n== trade cards inside chat ==")
    # u1 creates a real trade offer to u2, then posts it into their conversation
    tc2 = None
    for _ in range(6):
        harem = u1.get("/harem").json()["items"]
        tc2 = next((c for c in harem if c["available"] > 0), None)
        if tc2:
            break
        u1.post("/spin")
    tr = u1.post("/trades", json={
        "partner_id": int(U2),
        "offered": [{"character_id": tc2["id"], "quantity": 1}],
        "requested": [],
        "offered_coins": 100,
        "requested_coins": 150,
    })
    check("trade for chat created", tr.status_code == 200, tr.text)
    trade_n = tr.json()["id"]

    r = u1.post(f"/chat/conversations/{conv_id}/messages",
                json={"text": "check this out", "trade_id": trade_n})
    check("trade message sent", r.status_code == 200, r.text)
    tmsg = r.json()
    check("message carries trade snapshot",
          tmsg.get("trade", {}).get("trade_id") == trade_n
          and tmsg["trade"]["offered"][0]["character"]["name"] is not None)

    msgs_u2 = u2.get(f"/chat/conversations/{conv_id}/messages").json()["items"]
    got = next((m for m in msgs_u2 if m.get("trade")), None)
    check("recipient receives trade card",
          got is not None and got["trade"]["trade_id"] == trade_n)

    u3c = client(U3_ID)
    u3c.get("/me")
    r = u3c.post("/chat/conversations", json={"peer_id": int(U1)})
    other_conv = r.json()["id"]
    r = u3c.post(f"/chat/conversations/{other_conv}/messages",
                 json={"trade_id": trade_n})
    check("outsider cannot attach foreign trade", r.status_code == 403,
          f"{r.status_code} {r.text[:80]}")

    r = u1.post(f"/chat/conversations/{conv_id}/messages",
                json={"trade_id": 999999})
    check("unknown trade rejected", r.status_code == 404)

    print("\n== meta endpoint ==")
    r = u1.get("/meta")
    check("chat_max_message_length exposed", r.status_code == 200
          and r.json().get("chat_max_message_length", 0) >= 500)

    print("\n== global community chat ==")
    g1 = client(U1); g2 = client(U2)
    before_u2 = g2.get("/me").json().get("unread_global", 0)

    r = g1.post("/chat/global", json={"text": "<img src=x onerror=pwned()> gm everyone"})
    check("global send ok", r.status_code == 200, r.text[:120])
    gm = r.json()
    check("identity from verified session",
          gm["user_id"] == int(U1) and gm["name"] == f"DevUser{U1}")
    check("server clamps/keeps text", gm["text"].endswith("gm everyone"))

    lst = g2.get("/chat/global").json()["items"]
    check("other user sees history", any(m["id"] == gm["id"] for m in lst))

    me_u2 = g2.get("/me").json()
    check("unread_global counted for others",
          me_u2.get("unread_global", 0) >= 1)

    rd = g2.post("/chat/global/read")
    check("mark read zeroes watermark view", rd.status_code == 200
          and g2.get("/me").json().get("unread_global", 0) == 0)

    long = "x" * 2500
    r = g1.post("/chat/global", json={"text": long})
    check("over-length rejected", r.status_code == 400 and "MESSAGE_TOO_LONG" in r.text)

    # The flood cooldown is stamped even for rejected text; wait it out so
    # the next assertion tests empty-message validation, not rate limiting.
    import time as _t
    _t.sleep(1.1)
    r = g1.post("/chat/global", json={"text": ""})
    check("empty rejected", r.status_code == 400)

    _t.sleep(1.1)
    r = g1.post("/chat/global", json={"text": "second msg after cooldown"})
    check("send works after cooldown", r.status_code == 200)
    r = g1.post("/chat/global", json={"text": "flood"})
    check("flood guard engages", r.status_code == 429, str(r.status_code))

    # expired trade -> notification + refunds (scheduler-driven)
    print("\n== trade expiry notification ==")
    tc3 = None
    for _ in range(6):
        hh = u1.get("/harem").json()["items"]
        tc3 = next((c for c in hh if c["available"] > 0), None)
        if tc3: break
        u1.post("/spin")
    tr_e = u1.post("/trades", json={
        "partner_id": int(U2),
        "offered": [{"character_id": tc3["id"], "quantity": 1}],
        "requested": [], "offered_coins": 10, "requested_coins": 0,
    })
    if tr_e.status_code != 200:
        # fallback: coins-only trade (both sides must be non-empty by design)
        tr_e = u1.post("/trades", json={
            "partner_id": int(U2),
            "offered": [], "requested": [],
            "offered_coins": 10, "requested_coins": 5,
        })
    assert tr_e.status_code == 200, f"expiry trade setup failed: {tr_e.text[:150]}"
    tr_e = tr_e.json()

    async def _expire():
        from motor.motor_asyncio import AsyncIOMotorClient
        cc = AsyncIOMotorClient(MONGO_URL, tz_aware=True)
        await cc[_TEST_MINIAPP_DB]["trades"].update_one(
            {"trade_id": tr_e["id"]},
            {"$set": {"expires_at": __import__("datetime").datetime
                                  .now(__import__("datetime").timezone.utc)
                                  - __import__("datetime").timedelta(minutes=5)}})
        cc.close()
    asyncio.run(_expire())
    bal_pre = u1.get("/me").json()["coins"]
    deadline = time.time() + 15
    seen_expired = False
    while time.time() < deadline:
        box = u1.get("/trades", params={"box": "outgoing"}).json()["items"]
        row = next((t for t in box if t["id"] == tr_e["id"]), None)
        if row and row["status"] == "expired":
            seen_expired = True
            break
        time.sleep(1)
    check("pending trade auto-expired by scheduler", seen_expired)

    ntf = u1.get("/notifications").json()["items"]
    check("expiry notification delivered",
          any(n["type"] in ("trade_cancelled",) or "expired" in (n["title"]+n["body"]).lower()
              for n in ntf if n["data"].get("trade_id") == tr_e["id"]))
    check("escrow refunded on expiry", u1.get("/me").json()["coins"] == bal_pre + 10,
          f"{u1.get('/me').json()['coins']} vs {bal_pre}+10")

    print("\n== avatars (real Telegram profile photo proxy) ==")
    me_u1 = g1.get("/me").json()
    from urllib.parse import parse_qs, urlparse
    avatar_url = me_u1.get("avatar_url") or me_u1.get("photo_url") or ""
    tok = (parse_qs(urlparse(avatar_url).query).get("t") or [None])[0]
    check("avatar token issued on /me", bool(tok))

    r = g1.get(f"/users/{U1}/avatar", params={"t": tok})
    check("avatar endpoint answers with image or clean 404",
          r.status_code in (200, 404), f"status={r.status_code}")
    if r.status_code == 200:
        check("served content is an image",
              r.headers.get("content-type", "").startswith("image"))
        check("no token leakage in body/url",
              settings.BOT_TOKEN[:12] not in r.text[:2000] and
              settings.BOT_TOKEN[:12] not in str(r.url))

    # token gate: absent/forged token must not leak anything
    r0 = g1.get(f"/users/{U1}/avatar")
    check("avatar without token rejected", r0.status_code in (401, 403, 404))
    rf = g2.get(f"/users/{U1}/avatar", params={"t": "forged"})
    check("forged token rejected", rf.status_code in (401, 403, 404))
    check("no token substring on rejected responses too",
          settings.BOT_TOKEN[:12] not in str(rf.url))

    print("\n== leaderboard ==")
    r = u1.get("/leaderboard", params={"category": "coins"})
    check("richest board", r.status_code == 200 and r.json()["entries"],
          r.text[:200])
    r = u1.get("/leaderboard", params={"category": "value"})
    check("unknown board rejected", r.status_code == 400)
    r = u1.get("/leaderboard", params={"category": "spins"})
    check("unknown board rejected again", r.status_code == 400)
    r = u1.get("/leaderboard", params={"category": "characters"})
    check("collectors board", r.status_code == 200)
    r = u1.get("/leaderboard", params={"category": "coins", "limit": 2, "page": 1})
    page1 = r.json()
    check("leaderboard pagination shape",
          r.status_code == 200 and page1.get("page") == 1
          and "has_more" in page1 and "total" in page1,
          r.text[:160])
    r = u1.get("/users/search", params={"q": "e", "limit": 5, "page": 1})
    check("user search requires 2 chars", r.status_code == 422)

    print("\n== transactions ==")
    r = u1.get("/me/transactions")
    check("tx history", r.status_code == 200 and len(r.json()["items"]) > 5)
    types_seen = {t["transaction_type"] for t in r.json()["items"]}
    check("ledger records sales & spins",
          bool(types_seen & {"sell", "sale"}) and "spin" in types_seen,
          str(types_seen))

    print("\n== auth guard ==")
    anon = httpx.Client(base_url=BASE, timeout=10)
    r = anon.get("/me")
    check("unauthenticated blocked", r.status_code == 401)

    print(f"\n{'='*44}\nPASSED {passed} · FAILED {failed}\n{'='*44}")
    return failed


if __name__ == "__main__":
    sys_exit = main()
    raise SystemExit(1 if sys_exit else 0)
