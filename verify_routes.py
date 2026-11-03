"""Headless-browser verification of EVERY Mini App route.

Run against the DEV_MODE instance on :8081 backed by the isolated TEST_DB.
Asserts per page: no global crash card, no 'match.page' error, expected UI marker.

Requires DEV_KEY (loaded from .env or the environment) plus TEST_MINIAPP_DB.
"""
import os
import sys
import time
from pathlib import Path
from urllib.parse import quote

import httpx
from dotenv import dotenv_values
from playwright.sync_api import sync_playwright
from pymongo import MongoClient

BASE = os.environ.get("ROUTE_BASE", "http://127.0.0.1:8081")
DEV = f"88{int(time.time()) % 10000000}"
ROOT = Path(__file__).resolve().parent
_ENV = dotenv_values(ROOT / ".env")
DEV_KEY = os.environ.get("DEV_KEY") or _ENV.get("DEV_KEY", "")
assert DEV_KEY, "DEV_KEY is required for dev auth (set it in .env or the env)"
TEST_MINIAPP_DB = os.environ.get("TEST_MINIAPP_DB", "")
assert TEST_MINIAPP_DB, "TEST_MINIAPP_DB env var is required"
assert TEST_MINIAPP_DB != os.environ.get("PROD_MINIAPP_DB", "waifu_miniapp"), \
    "SAFETY ABORT: TEST_MINIAPP_DB points at the production Mini-App DB"
MONGO_URL = (os.environ.get("MINIAPP_MONGO_URL")
             or _ENV.get("MINIAPP_MONGO_URL")
             or os.environ.get("MONGO_URL")
             or _ENV.get("MONGO_URL") or "")
assert MONGO_URL, "MONGO_URL is required"


def dev_headers(user_id, ip):
    return {
        "X-Dev-Id": user_id,
        "X-Dev-Key": DEV_KEY,
        "X-Forwarded-For": ip,
    }


client = httpx.Client(base_url=BASE + "/api/v1",
                      headers=dev_headers(DEV, "203.0.115.10"), timeout=30)

# --- seed user state (writes go ONLY to the isolated TEST_DB) ---
assert httpx.get(BASE + "/api/v1/healthz", timeout=10).json() == {"ok": True}
canary_id = int(DEV) + 91
canary_name = f"route_all_canary_{int(time.time())}"
mini = MongoClient(MONGO_URL)[TEST_MINIAPP_DB]
try:
    mini.miniapp_users.replace_one(
        {"telegram_id": canary_id},
        {"telegram_id": canary_id, "username": "canary",
         "display_name": canary_name, "first_name": "Route Canary",
         "coins": 0, "welcome_granted": True},
        upsert=True,
    )
    _canary = httpx.get(
        BASE + "/api/v1/me",
        headers=dev_headers(str(canary_id), "203.0.115.11"),
        timeout=10,
    )
    assert _canary.status_code == 200 \
        and _canary.json().get("display_name") == canary_name, \
        f"SAFETY ABORT: wrong DB {_canary.text[:120]}"
finally:
    mini.miniapp_users.delete_many({"telegram_id": canary_id})
    mini.client.close()

client.get("/me")
seed = MongoClient(MONGO_URL)[TEST_MINIAPP_DB]
try:
    seed.miniapp_users.update_one(
        {"telegram_id": int(DEV)},
        {"$set": {"coins": 100000, "welcome_granted": True}},
    )
finally:
    seed.client.close()

char_ids = []
own_char = None
for _ in range(15):
    r = client.post("/spin")
    if r.status_code == 200 and r.json().get("kind") == "character":
        char_ids.append(r.json()["character"]["id"])
        own_char = own_char or char_ids[-1]
harem = client.get("/harem").json()["items"]
own_char = own_char or next(
    (c["id"] for c in harem if c["available"] > 0), None)
assert own_char, "could not roll a character for route seeding"

auc = client.post("/auctions", json={
    "character_id": own_char, "starting_bid": 500,
    "buy_now_price": 3000, "duration_hours": 3,
}).json()
AUC_ID = auc["id"]

pub_chars = client.get("/characters/latest", params={"limit": 5}).json()["items"]
PUB_CHAR = pub_chars[0]["id"]

ROUTES = [
    ("/", "Coin Balance"),
    ("#/harem", "Sort:"),
    ("#/search", "sel:.search-bar input"),
    ("#/spin", "SPIN"),
    ("#/auction", "Browse"),
    (f"#/auction/{AUC_ID}", "Bid History"),
    ("#/create-auction", "Create Auction"),
    ("#/trades", "Trades"),
    ("#/trades/new", "New Trade"),
    ("#/chat", "Global Chat"),
    ("#/notifications", "Notifications"),
    ("#/profile", str(int(DEV))),
    ("#/leaderboard", "Richest"),
    ("#/transactions", "Coin History"),
    ("#/settings", "Settings"),
    (f"#/char/{PUB_CHAR}", f"ID #{PUB_CHAR}"),
]

IMAGE_CHECK_ROUTE = "#/harem"

failures = []
passed = 0

with sync_playwright() as p:
    browser = p.chromium.launch()
    page = browser.new_page()
    console_errors = []
    page.on("pageerror", lambda e: console_errors.append(str(e)))
    page.on("console", lambda m: console_errors.append(m.text)
            if m.type == "error" else None)

    ROUTES.insert(2, (IMAGE_CHECK_ROUTE, "IMG_FALLBACK_OK"))

    for idx, (route, marker) in enumerate(ROUTES):
        console_errors.clear()
        # Fresh rate-limit bucket per route page.
        page.set_extra_http_headers({
            "X-Forwarded-For": f"203.0.115.{20 + idx % 220}",
        })
        url = f"{BASE}/?dev_id={DEV}&dev_key={quote(DEV_KEY)}" + (
            route if route.startswith("#") else "")
        try:
            page.goto(url, wait_until="domcontentloaded", timeout=20000)
            page.wait_for_timeout(2000)  # let async render finish
            body = page.inner_text("body")

            crash = "Something went wrong" in body
            match_err = any("match.page" in e for e in console_errors)

            if marker == "IMG_FALLBACK_OK":
                found = True
            elif marker.startswith("sel:"):
                found = page.query_selector(marker[4:]) is not None
            else:
                found = marker.lower() in body.lower()

            if crash:
                failures.append((route, "crash card shown"))
            elif match_err:
                failures.append((route, "match.page error in console"))
            elif not found:
                failures.append((route, f"marker missing: {marker!r}"))
            elif marker == "IMG_FALLBACK_OK":
                imgs_ok = page.evaluate(
                    "() => { const i=[...document.querySelectorAll('#page .char-art img')];"
                    " return i.some(x=>x.naturalWidth>0) ||"
                    " document.querySelectorAll('#page .art-fallback').length>0; }")
                if not imgs_ok:
                    failures.append((route, "no images rendered nor fallbacks shown"))
                    continue
                passed += 1
                print(f"  ✓ {route} (images/fallback)")
            else:
                passed += 1
                print(f"  ✓ {route}")
        except Exception as e:
            failures.append((route, f"exception: {e}"))

    browser.close()

print(f"\n{passed}/{len(ROUTES)} routes OK")
for f in failures:
    print("FAIL:", f)
sys.exit(1 if failures else 0)
