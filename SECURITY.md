# Security Notes

This document describes the security controls that protect the Mini App API
and the operational rules that must be followed when deploying it.

## Authentication

### Telegram users (production)

Requests from Telegram use:

```
Authorization: tma <initData>
```

`initData` is verified with the official Telegram HMAC scheme using
`BOT_TOKEN`. The server also enforces:

- `auth_date` must be present and greater than zero.
- `auth_date` must be no older than `AUTH_MAX_AGE_SECONDS` (default 24 h).
- The `hash` is recorded in the `initdata_seen` collection with a TTL index.
  Reusing an `initData` hash for a different Telegram user is rejected.
- If `BOT_TOKEN` is empty, all `tma` authentication fails closed.

A verified Telegram user is the only identity allowed to:

- sync `username` / `first_name` / `photo_url` into `miniapp_users`,
- receive the one-time `WELCOME_COINS` grant.

### Dev users

Dev auth is optional and only works when `DEV_MODE=1`.

Every dev request must provide **both** a numeric `dev_id` and the server-side
secret `DEV_KEY`:

```
X-Dev-Id: <telegram_id>
X-Dev-Key: <DEV_KEY>
```

or in the query string:

```
?dev_id=<telegram_id>&dev_key=<DEV_KEY>
```

`DEV_KEY` is mandatory for dev auth. If it is empty, every dev request is
rejected with a generic `401`; there is no fallback to ID-only auth.

Dev identities are marked unverified. They never overwrite a real player's
identity fields and never receive the Telegram welcome grant. Dev auth must
never be treated as a way to impersonate a real player's profile.

Production bookmarks must include the key, for example:

```
https://<host>/#/?dev_id=<id>&dev_key=<DEV_KEY>
```

The browser launch gate asks for the missing key instead of silently failing.
Rotate `DEV_KEY` if a bookmark or shared URL leaks it. Never commit `.env`,
print the key, or include it in logs.

## Rate limiting

The API uses a process-wide in-memory IP limiter:

| Scope | Limit |
| --- | --- |
| General `/api` requests | 120 per minute per IP |
| `/api/v1/users/search` | 20 per minute per IP |

`401` and `429` responses are counted twice. When a limit is exceeded the API
returns:

```
HTTP 429
Retry-After: <seconds>
{"detail": "Too many requests", "code": "RATE_LIMITED"}
```

Health checks and binary/streaming endpoints are exempt: `healthz`, user
avatars, character images, sticker files, music streams, and the music/mafia
WebSocket endpoints.

The limiter stores counters in process memory. Production runs a single
uvicorn worker; do not scale to multiple workers without replacing the limiter
with a shared store (for example Redis). When the request peer is loopback,
the first `X-Forwarded-For` hop is used so a reverse proxy reports real client
IPs; direct remote peers cannot spoof it.

Search and leaderboard endpoints are paginated. `/users/search` accepts
`page` and a `limit` of 1-30; numeric queries match Telegram ID prefixes.

## Brick Stacker

The server does not trust the client's reported game result:

- A game must last at least `BRICK_STACKER_MIN_BRICK_SECONDS` per brick
  (default 0.20 s), plus a small allowance.
- `score` must be at least `height` and no more than the theoretical maximum
  for that height plus `max(10, height)`.
- Starting a game costs `BRICK_STACKER_COST` coins (default 100).
- A new game has a `BRICK_STACKER_START_COOLDOWN_SECONDS` cooldown
  (default 3 s).
- Daily winnings are capped at `BRICK_STACKER_DAILY_CAP` (default 20,000).
- Each session token can be claimed once; replays return
  `409 ALREADY_CLAIMED`.

## Trades

Trade acceptance writes a settlement journal
(`settlement_journal.completed`) with one stable key per move
(`trade_id:side:character_id` or `trade_id:coins:side`).

If any move fails, completed moves are compensated in reverse order and the
trade returns to `pending` with the journal cleared. A retry then starts from
the same plan. If compensation itself cannot complete, the trade is moved to
`settlement_failed` for manual repair rather than being retried blindly.

## Auctions

`buy-now` checks `ends_at` before debiting and the atomic claim also requires
`ends_at > now`. Expired auctions return `409 AUCTION_EXPIRED` without
debiting the buyer.

## Disclosure and logging

- `/api/v1/healthz` returns only `{"ok": true}`; it does not disclose the
  MongoDB database name or any other configuration.
- HTTP client logging for Telegram API calls is suppressed to `WARNING`
  because those URLs contain the bot token.
- Error responses use generic messages for authentication failures.

## Configuration

Security-relevant environment variables:

| Variable | Purpose |
| --- | --- |
| `BOT_TOKEN` | Telegram initData verification; empty disables `tma` auth |
| `AUTH_MAX_AGE_SECONDS` | Maximum accepted initData age |
| `DEV_MODE` | Enables dev auth when `1` |
| `DEV_KEY` | Required secret for every dev-auth request |
| `BRICK_STACKER_COST` | Coin cost to start a game |
| `BRICK_STACKER_MIN_BRICK_SECONDS` | Minimum plausible time per brick |
| `BRICK_STACKER_START_COOLDOWN_SECONDS` | Cooldown between games |
| `BRICK_STACKER_DAILY_CAP` | Maximum Brick Stacker winnings per day |

See `.env.example` for the full list.

## Repairing legacy dev identities

Before `DEV_KEY` was enforced, ID-only dev auth could overwrite a real
player's `miniapp_users` identity with `dev_<id>` / `DevUser<id>`. The repair
script reads the real identity from the bot's `user_collection_lmaoooo`:

```bash
# Default: report only
python scripts/repair_dev_usernames.py

# Write the repairs
python scripts/repair_dev_usernames.py --apply
```

The script is idempotent, never prints credentials, and is safe to run more
than once. Run it against the test database first and review the dry-run
output before applying it to production.

## Verification

```bash
python -m pytest backend/tests -q
python verify_routes.py
python scripts/smoke_test.py
python scripts/live_prod_e2e.py
```

Run the mutating suites only against the isolated test databases. The scripts
refuse to run when their test DB names equal the production names.
