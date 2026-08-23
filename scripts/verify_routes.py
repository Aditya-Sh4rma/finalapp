"""Headless-browser verification of EVERY Mini App route.

Run against the DEV_MODE instance on :8081 backed by the isolated TEST_DB.
Asserts per page: no global crash card, no 'match.page' error, expected UI marker.
"""
import json
import sys
import time

import httpx
from playwright.sync_api import sync_playwright

BASE = "http://127.0.0.1:8081"
DEV = f"88{int(time.time()) % 10000000}"

client = httpx.Client(base_url=BASE + "/api/v1",
                      headers={"X-Dev-Id": DEV}, timeout=30)

# --- seed user state (writes go ONLY to the isolated TEST_DB) ---
assert client.get("/healthz").json()["db"] == "Character_catcher_miniapp_test"
client.get("/me")
char_ids = []
for _ in range(2):
    r = client.post("/spin")
    if r.status_code == 200:
        char_ids.append(r.json()["character"]["id"])
harem = client.get("/harem").json()["items"]
own_char = next((c["id"] for c in harem if c["available"] > 0), None)
if own_char is None:
    own_char = client.post("/spin").json()["character"]["id"]

auc = client.post("/auctions", json={
    "character_id": own_char, "starting_bid": 500,
    "buy_now_price": 3000, "duration_hours": 3,
}).json()
AUC_ID = auc["id"]

peer = httpx.Client(base_url=BASE + "/api/v1",
                    headers={"X-Dev-Id": DEV + "9"}, timeout=30)
peer.get("/me")
conv = peer.post("/chat/conversations", json={"peer_id": int(DEV)}).json()
CONV_ID = conv["id"]
peer.post(f"/chat/conversations/{CONV_ID}/messages", json={"text": "hello test"})

pub_chars = client.get("/characters/latest", params={"limit": 5}).json()["items"]
PUB_CHAR = pub_chars[0]["id"]

ROUTES = [
    ("/", "Waifu Realm"),
    ("#/harem", "Sort:"),
    ("#/search", "sel:.search-bar input"),
    ("#/spin", "SPIN"),
    ("#/auction", "Browse"),
    (f"#/auction/{AUC_ID}", "Bid History"),
    ("#/create-auction", "Create Auction"),
    ("#/trades", "Trades"),
    ("#/trade/new", "New Trade"),
    ("#/chat", "Chats"),
    (f"#/chat/{CONV_ID}", "hello test"),
    ("#/notifications", "Notifications"),
    ("#/profile", str(int(DEV))),
    ("#/leaderboard", "Richest"),
    ("#/transactions", "Coin History"),
    ("#/settings", "Settings"),
    (f"#/char/{PUB_CHAR}", f"ID #{PUB_CHAR}"),
]

# coins-only trade posted as a chat card (no lock interplay with auctions)
tr2 = client.post("/trades", json={
    "partner_id": int(DEV + "9"),
    "offered": [], "requested": [],
    "offered_coins": 50, "requested_coins": 75,
})
assert tr2.status_code == 200, f"tr2 failed: {tr2.status_code} {tr2.text[:200]}"
tr2 = tr2.json()
client.post(f"/chat/conversations/{CONV_ID}/messages", json={"trade_id": tr2["id"]})

failures = []
passed = 0

with sync_playwright() as p:
    browser = p.chromium.launch()
    page = browser.new_page()
    console_errors = []
    page.on("pageerror", lambda e: console_errors.append(str(e)))
    page.on("console", lambda m: console_errors.append(m.text)
            if m.type == "error" else None)

    for route, marker in ROUTES:
        console_errors.clear()
        url = f"{BASE}/?dev_id={DEV}{route}"
        try:
            page.goto(url, wait_until="domcontentloaded", timeout=20000)
            page.wait_for_timeout(1600)  # let async render finish
            body = page.inner_text("body")

            crash = "Something went wrong" in body
            match_err = any("match.page" in e for e in console_errors)

            if marker.startswith("sel:"):
                found = page.query_selector(marker[4:]) is not None
            else:
                found = marker.lower() in body.lower()

            if crash:
                failures.append((route, "crash card shown: "
                                 + body.replace("\n", " ")[:140]))
            elif match_err:
                failures.append((route, "match.page error in console"))
            elif not found:
                failures.append((route, f"marker missing: {marker!r}"))
            else:
                passed += 1
                print(f"  ✓ {route}")
        except Exception as e:
            failures.append((route, f"exception: {e}"))

    # dedicated image/fallback check on a fresh page (deterministic)
    img_page = browser.new_page()
    try:
        img_page.goto(f"{BASE}/?dev_id={DEV}#/harem", timeout=20000)
        ok = False
        for _ in range(24):  # poll up to ~12s
            ok = img_page.evaluate(
                "() => { const i=[...document.querySelectorAll('#page .char-art img')];"
                " return i.some(x=>x.naturalWidth>0 && x.complete) ||"
                " document.querySelectorAll('#page .art-fallback').length>0; }")
            if ok:
                break
            img_page.wait_for_timeout(500)
        if ok:
            passed += 1
            print("  ✓ images (loaded or graceful rarity fallback)")
        else:
            failures.append(("#/harem images", "neither images nor fallbacks rendered"))
    finally:
        img_page.close()

    browser.close()

print(f"\n{passed}/{len(ROUTES)} routes OK")
for f in failures:
    print("FAIL:", f)
sys.exit(1 if failures else 0)
