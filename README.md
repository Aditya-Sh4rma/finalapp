# 🌸 Waifu Realm — Telegram Mini App

A premium, mobile-first Telegram Mini App for your existing Waifu / Character Grab bot
(`Character_catcher` MongoDB database). **Completely separate codebase** from the bot at
`/root/Kkyuhu` — it only *reads* the same game data and *additively* extends user documents.

## Features

| Area | What's included |
|---|---|
| Home | Greeting, coin balance, spin banner, ending-soon & just-listed auction rails, quick actions |
| Harem | Your collection from `user_collection_lmaoooo`, search / rarity filters / sorting / infinite scroll |
| Character Detail | Artwork, rarity, ID, anime, owned/locked/available counts, sell value, event badge |
| Search | Global character search by exact ID or name (real `anime_characters_lol`) |
| Player Search | Header search by display name, @username, or Telegram ID; opens public profiles |
| Public Profile | Custom avatar/banner, bio, followers/following, reputation, and collection grid |
| Social | Follow/unfollow, followers/following lists, and daily reputation |
| Global Chat | Live public chat; tap any avatar to open that player's profile |
| Spin | Animated reel, server-decided results using the bot's own `RARITY_WEIGHTS` |
| Auctions | Create (with copy locking), bidding with escrow, Buy Now, countdowns, bid history, seller cancel |
| Sell | Sell unlocked copies to the system for fixed rarity-based coin values |
| Trades | Multi-character + multi-coin player trades with locks and escrow, accept/decline/cancel/expire |
| Chat | 1-to-1 conversations, unread counts, share character cards (efficient polling) |
| Notifications | Outbid / won / sold / trade / message events with unread badges |
| Leaderboard | Richest · Most characters · Highest collection value · Most spins |
| Profile | Telegram identity, stats grid, achievements, menu shortcuts |
| Coin History | Full `coin_transactions` ledger with filters |

## Architecture

```
waifu-miniapp/
├── backend/
│   ├── app/
│   │   ├── config.py        # all env-driven settings
│   │   ├── constants.py     # rarity map/colors (mirrors bot)
│   │   ├── db.py            # motor client + new-collection indexes
│   │   ├── auth.py          # official Telegram initData HMAC validation
│   │   ├── utils.py         # serialization + ApiError
│   │   ├── services/        # coins, locks, ownership, users, characters,
│   │   │                    # harem, spin, auctions, trades, chat,
│   │   │                    # leaderboard
│   │   ├── routers/         # thin FastAPI routers (/api/v1/*)
│   │   └── tasks/scheduler  # server-side auction expiry + trade expiry loop
│   └── ...
├── frontend/                # no-build ES-module SPA served by the backend
│   ├── css/                 # design system (dark premium anime theme)
│   └── js/pages/            # one module per screen
├── run.py                   # uvicorn entrypoint
└── requirements.txt
```

**Stack:** FastAPI + Motor (async MongoDB) + vanilla ES-module frontend.
No build step. One process serves both API (`/api/v1/*`) and the static Mini App.

## Database compatibility

* Existing collections are **never renamed/deleted/restructured**.
  Read-only: `anime_characters_lol`, `user_totals_lmaoooo`, etc.
* `user_collection_lmaoooo` is updated **only additively**:
  - new optional fields: `coins`, `spin_count`, `last_spin_at`,
    `miniapp_created_at`, `miniapp_bonus_granted`, `updated_at`
  - harem mutations reuse the exact bot pattern
    (`characters.$.count ± n`, `character_count ± n`, pull entries at `<= 0`)
* New collections: `auctions`, `auction_bids`, `character_locks`, `trades`,
  `conversations`, `messages`, `notifications`, `coin_transactions`
  (+ sequence docs under the existing `sequences` collection).

### Safety model

* **Auth:** every protected route validates Telegram `initData` HMAC-SHA256
  per official spec; the user identity comes only from verified data.
* **Coins:** never trusted from the client; atomic conditional debits with a
  full transaction ledger (`balance_after` recorded).
* **Locking:** auction/trade copies are reserved in `character_locks`;
  availability = owned − actively-locked. Verified server-side everywhere.
* **Bidding:** bidder coins are escrowed atomically before claiming the top slot;
  outbid players are refunded automatically; race-safe via conditional updates.
* **Buy Now:** atomic status transition guarantees exactly one winner even with
  simultaneous requests; loser refunds automatically.
* **Expiry:** backend scheduler finalizes expired auctions/trades
  (transfers, refunds, lock release, notifications) — the frontend timer is visual only.

## Setup

```bash
python3 -m venv venv && source venv/bin/activate
pip install -r requirements.txt

cp .env.example .env
# edit .env → MONGO_URL, BOT_TOKEN (same bot that opens the Mini App)
# REQUIRED for profile media → B2_* credentials (avatar/banner uploads)
```

`B2_*` credentials are required for custom profile media. Without them the
server still boots and Telegram/initials avatars are used, but avatar and banner
uploads return `MEDIA_UNAVAILABLE` (503) and no banner is shown. For a full
production deploy, configure B2 — see **Profile media (Backblaze B2)** below.

`MINIAPP_MONGO_URL` defaults to `MONGO_URL` with database `waifu_miniapp`.

### Profile media (Backblaze B2)

1. Create a **private** bucket (default name `waifu-media`).
2. Create an application key with read/write access to that bucket.
3. Set `B2_KEY_ID`, `B2_APPLICATION_KEY`, `B2_ENDPOINT_URL`, `B2_REGION`,
   and `B2_BUCKET_NAME` in `.env`.

The bucket stays private. The backend uploads images server-side and returns
short-lived presigned GET URLs (`B2_PRESIGN_TTL`); no public bucket or CORS
setup is needed.

Run:

```bash
python run.py           # serves on :8000
```

Then in @BotFather → your bot → *Bot Settings → Menu Button*, set the Mini App URL to
`https://your-domain:8000/` (HTTPS required by Telegram; put nginx/caddy in front for TLS).

## Configuration (all via .env)

See `.env.example`. Highlights: `WELCOME_COINS=5000`, `SPIN_COST=200`,
`SELL_VALUES=150,400,1000,2500,6000,15000`, `BID_INCREMENT_PERCENT=5`,
`AUCTION_FEE_PERCENT=0`, `TRADE_TTL_HOURS=48`.

`DEV_MODE=1` allows testing outside Telegram with
`?dev_id=<telegram_id>&dev_key=<DEV_KEY>`. The query form
(`#/?dev_id=<id>&dev_key=<key>`) works too. `DEV_KEY` is mandatory: if it is
empty, all dev auth is rejected and only real Telegram `initData` works.
`DEV_MODE` may stay `1` in production once a strong `DEV_KEY` is configured.

## Deploying alongside your existing bot

The app is stateless apart from MongoDB; run it as its own systemd service:

```ini
[Service]
WorkingDirectory=/root/waifu-miniapp
ExecStart=/root/waifu-miniapp/venv/bin/python run.py
Restart=always
```

It connects to the same Atlas cluster but shares **no code** with `/root/Kkyuhu`.
