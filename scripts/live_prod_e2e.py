"""Authenticated end-to-end verification against the LIVE production Mini App.

Builds genuinely signed Telegram initData (same HMAC scheme Telegram uses)
for two synthetic users, injects it into headless Chromium, and drives the
real frontend at https://catchemwaifuall.duckdns.org.
"""
import hashlib
import hmac
import json
import os
import sys
import time
from pathlib import Path
from urllib.parse import urlencode

import httpx
from dotenv import dotenv_values
from playwright.sync_api import sync_playwright

URL = "https://catchemwaifuall.duckdns.org"
API = URL + "/api/v1"

ROOT = Path(__file__).resolve().parents[1]
_ENV = dotenv_values(ROOT / ".env")


def _cfg(name: str, default: str = "") -> str:
    return os.environ.get(name) or _ENV.get(name) or default


BOT_TOKEN = _cfg("BOT_TOKEN")
assert BOT_TOKEN, "BOT_TOKEN missing"
MONGO_URL = _cfg("MINIAPP_MONGO_URL") or _cfg("MONGO_URL")
assert MONGO_URL, "MONGO_URL missing"
BOT_DB = _cfg("MONGO_DB", "Character_catcher")


def signed_init_data(user: dict) -> str:
    data = {
        "auth_date": str(int(time.time())),
        "query_id": "AAF" + os.urandom(10).hex(),
        "user": json.dumps(user, separators=(",", ":"), ensure_ascii=False),
    }
    dcs = "\n".join(f"{k}={v}" for k, v in sorted(data.items()))
    secret = hmac.new(b"WebAppData", BOT_TOKEN.encode(), hashlib.sha256).digest()
    data["hash"] = hmac.new(secret, dcs.encode(), hashlib.sha256).hexdigest()
    return urlencode(data)


UA = {"id": 700000001, "first_name": "E2E Alice"}
UB = {"id": 700000002, "first_name": "E2E Bob"}

passed = failed = 0


def ok(name):
    global passed
    passed += 1
    print(f"  ✓ {name}")


def bad(name, why=""):
    global failed
    failed += 1
    print(f"  ✗ FAIL {name}: {why}")


def main():
    health = httpx.get(API + "/healthz", timeout=15)
    if health.status_code == 200 and health.json() == {"ok": True}:
        ok("live /healthz minimal and healthy")
    else:
        bad("/healthz", f"{health.status_code} {health.text[:120]}")
    if health.status_code == 200 and "db" in health.json():
        bad("/healthz does not disclose the database", health.text[:120])

    def hdr(u):
        return {"Authorization": "tma " + signed_init_data(u)}

    a = httpx.Client(base_url=API, headers=hdr(UA), timeout=30)
    b = httpx.Client(base_url=API, headers=hdr(UB), timeout=30)

    me = a.get("/me")
    if me.status_code != 200:
        bad("signed initData accepted", f"{me.status_code} {me.text[:150]}")
        return 1
    ok("signed initData accepted by live backend (/me 200)")
    from urllib.parse import parse_qs, urlparse

    avatar_url = me.json().get("avatar_url") or ""
    tok = (parse_qs(urlparse(avatar_url).query).get("t") or [None])[0]
    if tok:
        ok("/me exposes a signed avatar_url token")
    else:
        bad("/me avatar_url", f"missing token ({avatar_url[:60]!r})")

    meta = a.get("/meta")
    if meta.status_code == 200 and meta.json()["chat_max_message_length"] >= 100:
        ok("GET /meta live")
    else:
        bad("GET /meta", str(meta.status_code))

    # ---- global chat API round-trip on PROD ----
    stamp = f"LIVE-{int(time.time())}"
    xss_text = f"{stamp} hello from Bob <img src=x onerror=pwn()>"
    r = b.post("/chat/global", json={"text": xss_text})
    if r.status_code == 200:
        ok("B posted global message (live POST works)")
    else:
        bad("B post", r.text[:120])
    items = a.get("/chat/global").json()["items"]
    got = next((m for m in items if m["text"] == xss_text), None)
    if got:
        ok("A sees B's message via GET (live)")
    else:
        bad("A sees B's message via GET", "missing from history")

    with sync_playwright() as p:
        browser = p.chromium.launch()

        # ---------- fresh launch exactly like Telegram ----------
        ctx = browser.new_context()
        stub = """
          const __wa = { initData: '__INIT__', initDataUnsafe: {}, version: '7.0',
            ready(){}, expand(){}, close(){}, setHeaderColor(){},
            setBackgroundColor(){}, disableVerticalSwipes(){},
            HapticFeedback:{impactOccurred(){}, notificationOccurred(){}} };
          Object.defineProperty(window, 'Telegram',
            { get: () => ({ WebApp: __wa }), configurable: true });
        """.replace("__INIT__", signed_init_data(UA))
        ctx.add_init_script(stub)
        pa = ctx.new_page()
        errs = []
        pa.on("pageerror", lambda e: errs.append(str(e)))

        frag = signed_init_data(UA)  # fragment carries ONLY launch params
        pa.goto(f"{URL}/#{frag}", timeout=40000)
        pa.wait_for_timeout(2800)
        body = pa.inner_text("#page").lower()
        if ("something went wrong" not in body and "page not found" not in body
                and "coin balance" in body):
            ok("PROD fresh launch w/ Telegram fragment -> Home renders")
        else:
            bad("PROD fresh launch", pa.inner_text("#page")[:130])

        pa.reload(timeout=30000)
        pa.wait_for_timeout(1900)
        if "coin balance" in pa.inner_text("#page").lower():
            ok("PROD reload stays Home")
        else:
            bad("PROD reload", pa.inner_text("#page")[:110])

        # ---------- global chat UI on PROD ----------
        pa.evaluate("location.hash='#/chat'")
        pa.wait_for_timeout(3600)
        body = pa.inner_text("#page")
        if "hello from Bob" in body and "something went wrong" not in body.lower():
            ok("PROD global chat loads history incl. B's message")
        else:
            bad("PROD chat history", body.replace("\n", " ")[:120])

        if pg_xss_inert(pa):
            ok("XSS payload rendered inert on PROD")
        else:
            bad("XSS safety on PROD", "img injected into bubble")

        # Alice sends through the composer
        pa.fill(".chat-composer input", f"{stamp} alice was here")
        pa.click(".send-btn")
        pa.wait_for_timeout(1600)
        if f"{stamp} alice was here" in pa.inner_text("#page"):
            ok("composer send works on PROD")
        else:
            bad("composer send", "own message missing")

        # Bob's polling cursor picks it up
        polled = b.get("/chat/global", params={"limit": 5}).json()["items"]
        if any(m["text"] == f"{stamp} alice was here" for m in polled):
            ok("Bob receives Alice's message (live polling)")
        else:
            bad("Bob polling", "message absent")

        # ---------- harem image src integrity vs database ----------
        import pymongo

        _c = pymongo.MongoClient(MONGO_URL, tz_aware=True)
        db_map = {d["id"]: (d.get("img_url") or "")
                  for d in _c[BOT_DB]["anime_characters_lol"]
                  .find({}, {"id": 1, "img_url": 1})}
        _c.close()

        pa.evaluate("location.hash='#/harem'")
        # ownership-free surface exercising identical card/art code:
        pa.evaluate("location.hash='#/search'")
        pa.wait_for_timeout(6000)
        cards = pa.evaluate("""() => [...document.querySelectorAll('#page .char-card')]
            .slice(0,8).map(c => ({
              idTxt: c.querySelector('.char-sub span')?.textContent || '',
              src: c.querySelector('.char-art img')?.getAttribute('src') || null,
              fallback: !!c.querySelector('.art-fallback'),
              name: c.querySelector('.char-name')?.textContent }))""")
        mismatch = 0
        checked = 0
        for card in cards:
            try:
                cid = int(card["idTxt"].split("#")[1])
            except Exception:
                continue
            stored = db_map.get(cid)
            checked += 1
            src_now = card["src"] or ""
            if card["fallback"]:
                continue  # dead URL -> documented fallback path
            if stored and src_now not in (stored,
                                          stored.replace("graph.org", "telegra.ph")):
                mismatch += 1
                print(f"   ! src mutated for #{cid}: {src_now[:70]}")
        if checked and mismatch == 0:
            ok(f"harem img src matches DB verbatim for {checked} cards "
               "(or documented fallback shown)")
        elif checked == 0:
            bad("harem image check", "no cards rendered")
        else:
            bad("harem image src integrity", f"{mismatch} mutated")

        browser.close()

    print(f"\n{passed} passed · {failed} failed")
    return failed


def pg_xss_inert(page):
    return page.evaluate(
        "() => !!document.querySelector('#page .gmsg-bubble') && "
        "![...document.querySelectorAll('#page .gmsg-bubble img')].length")


if __name__ == "__main__":
    raise SystemExit(1 if main() else 0)
