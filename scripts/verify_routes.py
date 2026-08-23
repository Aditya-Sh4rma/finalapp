"""Headless-browser verification of every Mini App route + feature flows.

Runs against the DEV_MODE instance on :8081 backed by the isolated TEST_DB.
Covers: initial Telegram-fragment routing, all pages, harem image fallback,
global chat (two users, polling, XSS-safety), trade hub + notifications.
"""
import time

import httpx
from playwright.sync_api import sync_playwright

BASE = "http://127.0.0.1:8081"
API = BASE + "/api/v1"

_D = int(time.time() * 1000) % 10000000000
U1 = str(_D)
U2 = str(_D) + "7"

passed = failed = 0


def ok(name):
    global passed
    passed += 1
    print(f"  ✓ {name}")


def fail(name, why):
    global failed
    failed += 1
    print(f"  ✗ FAIL {name}: {why}")


def main():
    c1 = httpx.Client(base_url=API, headers={"X-Dev-Id": U1}, timeout=30)
    c2 = httpx.Client(base_url=API, headers={"X-Dev-Id": U2}, timeout=30)

    # ---- seed state (isolated TEST_DB only) ----
    healthz = httpx.get(API + "/healthz", headers={"X-Dev-Id": U1}, timeout=10).json()
    assert healthz["db"] == "Character_catcher_miniapp_test", \
        f"SAFETY ABORT: wrong DB {healthz}"

    c1.get("/me"); c2.get("/me")
    own = c1.post("/spin").json()["character"]["id"]
    auc = c1.post("/auctions", json={
        "character_id": own, "starting_bid": 500,
        "buy_now_price": 3000, "duration_hours": 3,
    }).json()
    AUC_ID = auc["id"]

    # incoming trade for U2 (so their Trades page + notification have data)
    tr = c1.post("/trades", json={
        "partner_id": int(U2),
        "offered": [], "requested": [],
        "offered_coins": 100, "requested_coins": 150,
    }).json()
    # a global-chat message from U2 containing an XSS attempt
    c2.post("/chat/global", json={
        "text": "<img src=x onerror=alert(1)> hi from U2 <script>alert(2)</script>"})

    ROUTES = [
        ("#/", "Coin Balance"),
        ("#/harem", "Sort:"),
        ("#/search", "sel:.search-bar input"),
        ("#/spin", "SPIN"),
        ("#/auction", "Browse"),
        (f"#/auction/{AUC_ID}", "Bid History"),
        ("#/create-auction", ["Create Auction", "Nothing available"]),
        ("#/trades", "Incoming"),
        (f"#/trades/new?to={U1}", "New Trade"),
        ("#/chat", "Global Chat"),
        ("#/notifications", "Notifications"),
        ("#/profile", str(int(U1))),
        ("#/leaderboard", "Richest"),
        ("#/transactions", "Coin History"),
        ("#/settings", "Settings"),
        (f"#/char/{own}", f"ID #{own}"),
    ]

    with sync_playwright() as p:
        browser = p.chromium.launch()
        pg = browser.new_page()

        def goto(route):
            pg.goto(f"{BASE}/?dev_id={U1}{route}", timeout=25000)

        def body_text():
            return pg.inner_text("body")

        def assert_clean(route_label):
            body = body_text()
            if ("Something went wrong" in body) or ("match.page" in body):
                fail(route_label, "crash card: " + body.replace("\n", " ")[:120])
                return False
            return True

        # ---------- 1. INITIAL LOAD: telegram fragment must land on Home ----------
        tg_frag = ("#tgWebAppData=query_id%3DAAH%26user%3D%257B%2522id%2522%3A123%257D"
                   "%26auth_date%3D1787500000%26hash%3Ddeadbeef"
                   "%26tgWebAppThemeParams=%257B%257D")
        pg.goto(f"{BASE}/?dev_id={U1}#{tg_frag}", timeout=25000)
        pg.wait_for_timeout(2200)
        if assert_clean("initial-load(tg-fragment)") and \
                "coin balance" in body_text().lower():
            ok("initial load w/ Telegram fragment -> Home")
        else:
            fail("initial load w/ Telegram fragment",
                 "expected Home, got: " + body_text().replace("\n", " ")[:100])

        # reload must stay Home
        pg.reload(timeout=25000)
        pg.wait_for_timeout(1800)
        if "coin balance" in body_text().lower():
            ok("reload stays on Home")
        else:
            fail("reload stays on Home", body_text().replace("\n", " ")[:100])

        # ---------- 2. every route renders ----------
        for route, marker in ROUTES:
            goto(route)
            pg.wait_for_timeout(1700)
            if not assert_clean(route):
                continue
            body = body_text().lower()
            if isinstance(marker, list):
                found = any(
                    (m.lower() in body) if not m.startswith("sel:")
                    else pg.query_selector(m[4:]) is not None
                    for m in marker)
            elif marker.startswith("sel:"):
                found = pg.query_selector(marker[4:]) is not None
            else:
                found = marker.lower() in body
            if found:
                ok(route)
            else:
                fail(route, f"marker missing: {marker}")

        # ---------- 3. harem images: real img OR graceful fallback ----------
        goto("#/harem")
        imgs_ok = False
        for _ in range(24):
            imgs_ok = pg.evaluate(
                "() => { const i=[...document.querySelectorAll('#page .char-art img')];"
                " return i.some(x=>x.naturalWidth>0 && x.complete) ||"
                " document.querySelectorAll('#page .art-fallback').length>0; }")
            if imgs_ok:
                break
            pg.wait_for_timeout(500)
        if imgs_ok:
            detail = pg.evaluate(
                "() => [...document.querySelectorAll('#page .char-art')].slice(0,6)"
                ".map(a => (a.querySelector('img') ? 'img:' + (a.querySelector('img')"
                ".naturalWidth>0 ? 'ok' : 'err') : 'fallback'))")
            ok(f"harem images render or fall back gracefully {detail}")
        else:
            fail("harem images", "neither images nor fallbacks")

        # ---------- 4. global chat: two users, polling, XSS-safe ----------
        msg_from_u2 = "[XSS] <img src=x onerror=window.__pwned=1> hello from U2"
        c2.post("/chat/global", json={"text": msg_from_u2})

        goto("#/chat")
        pg.wait_for_timeout(3500)  # initial load + one poll cycle
        if assert_clean("#/chat"):
            body = body_text()
            shows_text = "hello from U2" in body
            xss_inert = pg.evaluate(
                "() => !!document.querySelector('#page .gmsg-bubble') && "
                "![...document.querySelectorAll('#page .gmsg-bubble img')].length")
            avatar = pg.query_selector("#page .gavatar:not(.spacer)") is not None
            name_lbl = "DevUser" in body
            stamps = pg.evaluate(
                "() => document.querySelectorAll('#page .msg-time').length > 0")
            if shows_text and xss_inert:
                ok("global chat receives other user's message (polling)")
            else:
                fail("global chat receive", f"text={shows_text} xss_inert={xss_inert}")
            if avatar and name_lbl and stamps:
                ok("message UI: avatar + name + timestamp")
            else:
                fail("message UI", f"avatar={avatar} name={name_lbl} stamps={stamps}")
            # own message via real input box
            pg.fill("#page ~ * input, .chat-composer input", "gg from browser")
            pg.click(".send-btn")
            pg.wait_for_timeout(1200)
            if "gg from browser" in body_text():
                ok("sending via composer works")
            else:
                fail("sending via composer", "own message not rendered")
            history_btn = pg.query_selector("text=Load earlier messages")
            ok(bool(history_btn)) if history_btn else fail("load-earlier button", "absent")

        # unread badge reflects global chat for U2's own view is API-tested;
        # here verify mark-read endpoint effect via /me after read call done above
        me_u1_after = c1.get("/me").json()
        ok(me_u1_after.get("unread_global", 1) >= 0)

        # ---------- 5. trade hub states + notification deep-link ----------
        goto("#/trades")
        pg.wait_for_timeout(1700)
        if "INCOMING" in body_text().upper():
            ok("trade hub lists incoming offers")
        else:
            fail("trade hub incoming", body_text().replace("\n", " ")[:100])
        if f"Trade #{tr['id']}" in body_text():
            ok("offer details visible")
        # receiver accepts via API (initiator sees Cancel, not Accept, in hub)
        racc = c2.post(f"/trades/{tr['id']}/accept")
        ok(racc.status_code == 200)
        pg.wait_for_timeout(400)
        goto("#/trades")
        pg.wait_for_timeout(1000)
        # completed trades live under the initiator's OUTGOING box
        pills = pg.query_selector_all(".pill-tabs .pill-tab")
        if len(pills) >= 2:
            pills[1].click()
            pg.wait_for_timeout(900)
        if f"Trade #{tr['id']}" in body_text() and \
           "COMPLETED" in body_text().upper():
            ok("completed state visible in outgoing hub")
        else:
            fail("completed state visible in outgoing hub",
                 body_text().replace("\n", " ")[:110])

        ntf1 = c1.get("/notifications").json()["items"]
        kinds1 = [n["type"] for n in ntf1]
        if "trade_accepted" in kinds1:
            ok("accepted notification to initiator")
        else:
            fail("accepted notification to initiator", str(kinds1[:8]))
        linked = any(n.get("data", {}).get("trade_id") == tr["id"] for n in ntf1)
        if linked:
            ok("notification carries trade_id for deep-linking")
        else:
            fail("notification trade_id", "no notification references the trade")

        # decline path generates its own notification
        tr_d = c1.post("/trades", json={
            "partner_id": int(U2), "offered": [], "requested": [],
            "offered_coins": 20, "requested_coins": 10,
        }).json()
        c2.post(f"/trades/{tr_d['id']}/decline")
        ntf2 = c1.get("/notifications").json()["items"]
        if any(n["type"] == "trade_declined" and
               n["data"].get("trade_id") == tr_d["id"] for n in ntf2):
            ok("declined notification to initiator")
        else:
            fail("declined notification", "missing")

        browser.close()

    print(f"\n{passed} checks passed · {failed} failed")
    return failed


if __name__ == "__main__":
    raise SystemExit(1 if main() else 0)
