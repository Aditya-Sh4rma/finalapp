# Security Audit — Waifu Mini App Owner/Admin/Moderator Panel

**Audit window:** 2026-11-21 to 2026-11-23  
**Baseline:** `355d897` (admin panel)  
**Hardening commits:** `cb115be`, `98019bc`  
**Deployed revision at time of writing:** `98019bc`  
**Environment:** Python 3.10.12, FastAPI, MongoDB/Atlas, one Uvicorn worker, `DEV_MODE=0`, effective initData max age 3,600 s

This report is an evidence-based audit, not a certification. It does **not** claim the application is “secure.” Checks that were not performed, or that could not be verified against production, are listed explicitly in [Unverified items](#unverified-items).

---

## 1. Scope and constraints

In scope:

- Owner/Admin/Moderator panel: `/api/v1/admin/*`, RBAC, audit records, request-id idempotency, all panel actions.
- Authentication boundary: Telegram `initData`, ban enforcement, replay handling, dev-mode path.
- Code paths the panel touches: Global Chat and reports, Premium/Stars, bans, harem deletion, music rooms and WebSockets, sticker media proxy, profile/announcement image uploads, security headers.
- Frontend authorization assumptions in the admin page and music clients.

Constraints:

- No destructive tests against production.
- No production schema change, backfill, or data write was performed.
- Tests use in-memory/fake collections. Production Atlas index and transaction behavior is therefore not proven.
- The only production-side changes were the code deployment and tightening log/config file permissions from `644` to `600`.
- Log contents were read for evidence but are not reproduced in this report.

---

## 2. Executive summary

| Severity | Count | Status |
|---|---:|---|
| Critical | 1 | Manual action required |
| High | 4 | 3 fixed, 1 unfixed |
| Medium | 8 | 4 fixed, 4 unfixed/accepted |
| Low | 3 | 1 fixed, 2 unfixed |
| Info | 5 | Reported, not vulnerabilities by themselves |

The most urgent issue is independent of application logic: **a live-format Telegram bot token is present in on-disk logs**. Permissions were tightened, but the token must be rotated by the owner. Historical logs also contain full `initData` strings, including a full Owner payload; the transport that caused this was fixed and new log lines are redacted, but old logs still need purging.

The main privilege-boundary defects found in the panel were fixed and regression-tested:

- Admin could grant/revoke Premium on the Owner, another Admin/Moderator, or itself.
- Moderator could delete a reported Admin/Owner/self message.
- Music WebSocket credentials were accepted from the query string and logged.
- Future-dated `initData` never expired.
- Report creation had a check-then-insert race.
- Sticker media proxy accepted `..` path segments.
- Security headers and log redaction were missing.

The largest **unfixed** application risk is the image-processing stack. `Pillow 12.3.0` is reported by `pip-audit` with 42 known advisories and the upstream fix (`13.0.0`) requires Python ≥ 3.11. The runtime is Python 3.10.12. At least one advisory is a small-file, process-wide memory exhaustion reachable through uploaded JPEG/PNG/WebP EXIF/TIFF data. With one Uvicorn worker, one authenticated upload can take the whole service down. A runtime upgrade is required; this was not attempted during the audit.

---

## 3. Findings

### Critical

#### C-1 — Live bot token stored in plaintext logs

**Status:** Unfixed; manual rotation required  
**Evidence:**

- `server.log`: 3,118 matches of the pattern `bot[0-9]{6,}:[A-Za-z0-9_-]{30,}`.
- `server8080.log`: 2,297 matches of the same pattern.
- Both files were mode `644` and are now mode `600`.
- No match was found in 200 git revisions; the files are ignored by git.
- `BOT_TOKEN` and `GAME_BOT_TOKEN` in `.env` are currently the same token.

**Impact:** A Telegram bot token grants control of the bot: sending messages, reading updates when no webhook is set, changing webhook configuration, and other Bot API actions. Local users, backup jobs, or anyone who copied the logs before the permission change could use it. The token should be treated as compromised.

**Remediation (owner):**

1. Revoke/rotate the token in BotFather immediately.
2. Update both `BOT_TOKEN` and `GAME_BOT_TOKEN` in `.env` (same value if the design requires it).
3. Restart `waifu-miniapp.service`.
4. Purge or rotate `server.log`, `server8080.log`, journald copies, backups, and shell history. Re-scan all disks for the old token.
5. Verify the old token is rejected with a `getMe` call; never paste the token into chat or a ticket.

This cannot be fixed safely by application code alone.

---

### High

#### H-1 — Full `initData` in WebSocket URLs and historical logs

**Status:** Transport fixed; historical logs still require purging  
**Evidence:**

- Before the fix, `backend/app/music/router.py` read `?token=<initData>` in `ws_auth`.
- `server8080.log` contains 2 lines with `/music/ws?` plus `token=`.
- `/tmp/opencode/live8080.log` contains 9 WebSocket token lines and 1 leave-beacon token line, including a full Owner payload with `hash` and `signature`.
- The frontend previously built `ws://.../music/ws?room=...&token=...` in `frontend/music/miniPlayer.js` and `frontend/music/room.js`, and used `navigator.sendBeacon` with `token=` for the leave beacon.
- Fix: WebSocket auth now uses `Sec-WebSocket-Protocol`: public `tma` plus `auth.<base64url(initData)>`. The server selects only `tma`, so the credential is not echoed. Query-string `token` is no longer accepted.
- Fix: leave-beacon now uses normal `Authorization: tma <initData>` through `fetch(..., {keepalive:true})`.
- Fix: `_AccessLogRedactor` is installed on both `uvicorn.access` and `uvicorn.error`. Live verification after deployment showed `WebSocket /api/v1/music/ws?<redacted>` and no marker token in the log.
- Tests: `test_ws_rejects_initdata_in_query_string`, `test_ws_reads_initdata_from_subprotocol`, `test_ws_handshake_selects_only_public_subprotocol`, `test_leave_beacon_requires_authorization`, `test_access_log_redacts_music_auth_queries`.

**Impact:** A replayable Telegram credential could be read from logs, proxy logs, browser history, or screenshots. It is valid for up to the effective 3,600 s window and identifies the user. Historical Owner data is especially sensitive.

**Remaining action:** Purge old logs, configure reverse-proxy log redaction, and ensure the proxy does not log the `Sec-WebSocket-Protocol` header. Old clients still holding a query-token socket will be rejected on reconnect; they receive an error frame and must reload.

#### H-2 — Admin could grant/revoke Premium on staff, Owner, or self

**Status:** Fixed  
**Evidence:**

- Before the fix, `backend/app/services/admin.py` `grant_premium` and `revoke_premium` did not call `_ensure_target_not_self` or `_ensure_staff_target`.
- Current guards: `backend/app/services/admin.py:607-614` and `:676-681`.
- Tests: `test_admin_cannot_touch_staff_or_self_with_premium`, `test_owner_may_touch_non_owner_staff_premium`, `test_owner_cannot_grant_or_revoke_own_premium`.

**Impact:** An Admin could extend or revoke paid entitlement for the Owner or another staff member, including itself, bypassing the intended “only the Owner may act on staff” boundary. It also produced misleading audit records.

**Fix:** Self-target and staff-target guards now run before the audit/action operation. An Admin cannot target any staff member; the Owner can target non-Owner staff; nobody can target themselves. Regression tests assert both the HTTP 403 and that no premium fields/audit rows changed.

#### H-3 — Moderator could delete a reported Admin/Owner/self message

**Status:** Fixed  
**Evidence:**

- Before the fix, `delete_reported_message` claimed the report and deleted the message without checking the sender’s role or self-target.
- Current guards: `backend/app/services/admin.py:892-906`.
- Tests: `test_moderator_cannot_delete_reported_staff_message`, `test_moderator_cannot_delete_own_reported_message`.

**Impact:** A Moderator could destroy an Admin/Owner message or its own reported message, and resolve the report, defeating moderation accountability.

**Fix:** The sender is resolved from `message_user_id` or the preserved snapshot; self-target and staff-target checks run before the report is claimed. The tests assert the message stays `deleted: false` and the report stays `pending`.

#### H-4 — Vulnerable Pillow image parser can be OOM-killed from one upload

**Status:** Unfixed; blocked by Python 3.10  
**Evidence:**

- `requirements.txt:12` allows `Pillow>=10.0`; installed version is `12.3.0`.
- `pip-audit -r requirements.txt` reports 42 advisories for Pillow and 2 for dnspython.
- One advisory is `CVE-2026-128066` / `ANT-2026-D7STJUWL` (CWE-770): a crafted TIFF or EXIF-bearing JPEG/PNG/WebP can make `Image.open()` / `getexif()` / `ImageOps.exif_transpose()` allocate thousands of times the file size. A 96 KB PNG example retains ~754 MiB; a ~786 KB TIFF example requests ~48 GiB.
- These calls are reachable at `backend/app/services/media.py:96` (`Image.open`), `:111-112` (`Image.open`, `img.load`), and `:115` (`ImageOps.exif_transpose`).
- The existing limits are `MAX_UPLOAD_BYTES = 8 MiB`, `MAX_PIXELS = 20_000_000`, and a JPEG/PNG/WebP-only allowlist (`backend/app/services/media.py:19-20, 27`). `MAX_PIXELS` checks declared width × height, which the advisory says is bypassed by a 1×1 image carrying aliased TIFF/EXIF tags.
- `_process_image` runs synchronously on the event loop (`backend/app/services/media.py:162-163`), so a slow parse also blocks unrelated requests.
- The patched Pillow `13.0.0` requires Python ≥ 3.11; this host is Python 3.10.12. `dnspython 2.9.2` is also unavailable for this interpreter.
- Tests were not written to execute an exploit; the finding is based on the published advisory and the reachable call sites.

**Impact:** Any authenticated user who can upload an avatar, banner, announcement image, or wallpaper can attempt to exhaust memory and kill the single Uvicorn worker, taking the entire Mini App and its WebSockets down. Other advisories in the 42 may have different impact; they were not individually weaponized.

**Remediation:** Upgrade the runtime to Python ≥ 3.11, install `Pillow==13.0.0` and `dnspython>=2.9.2`, rebuild the venv, rerun the full test suite and `pip-audit`. Until then, move image processing into a memory-limited subprocess with a hard timeout, or temporarily disable user image uploads. This is a deployment-level change and was not applied.

---

### Medium

#### M-1 — Future-dated `initData` never expired

**Status:** Fixed  
**Evidence:** `backend/app/auth.py:116` now rejects `auth_date > now_ts + 60`; test `test_future_auth_date_is_rejected`.

**Impact:** `now_ts - auth_date` is negative for a future date, so the old expiry check never triggered. A signed future-dated payload (only Telegram or a key compromise can produce one) could remain valid indefinitely. This is defense-in-depth, not a directly forgeable bypass.

**Residual:** The 60 s allowance is intentional clock skew; a payload more than 60 s ahead is rejected.

#### M-2 — Music WebSocket did not re-check bans

**Status:** Fixed  
**Evidence:** `backend/app/music/router.py:40-66` authenticates and calls `_reject_banned` at handshake; `:319` re-checks on every inbound message; `:333` re-checks every 30 s in the watchdog. Tests: `test_ws_rejects_banned_user_at_handshake`, `test_ws_handshake_selects_only_public_subprotocol`.

**Impact:** Before the fix, a user banned after opening the socket could keep listening indefinitely. The socket carries room state/audio metadata, not chat or commands.

**Residual:** A transient database error during a re-check is logged and retried on the next cycle; the 30 s window remains. There is no test that injects a DB failure mid-socket.

#### M-3 — Report creation check-then-insert race

**Status:** Fixed for the current single-worker deployment  
**Evidence:** `backend/app/services/global_chat.py:20-25` adds 64 lock stripes keyed by `(message_id, reporter_id)`; `:329` wraps the find/insert. Test `test_concurrent_reports_are_deduplicated` uses a slow fake collection and five concurrent reports; exactly one row is created.

**Impact:** Parallel taps/retries could create multiple pending reports for the same message/reporter, inflating the moderation queue.

**Residual:** The lock is in-process and only correct with one Uvicorn worker (`run.py` sets `workers=1`). Multiple workers or instances can still race. Recommended long-term fix: a partial unique index on active reports, e.g. an `active: true` field with a partial unique index on `(message_id, reporter_id)`, plus backfill. This was not applied because it requires a production schema/backfill and multi-worker semantics.

#### M-4 — Sticker proxy path traversal / Bot API confused deputy

**Status:** Fixed  
**Evidence:**

- Route: `backend/app/routers/chat.py:244-256`.
- Before the fix, any `resource` containing `/` was treated as a legacy Telegram file path and concatenated into `https://api.telegram.org/file/bot<token>/<resource>`.
- `httpx` normalizes `../../` segments. Locally, `https://api.telegram.org/file/botX/../../botX/getMe` becomes `https://api.telegram.org/botX/getMe`.
- Fix: `_valid_media_path` allows only `photos|stickers|videos|animations|documents/<safe-name>.<webp|png|jpe?g|gif|webm|mp4|tgs>`; the route rejects `..`, backslashes, NULs, query/fragment characters, and unexpected extensions before any network call. Tests: `test_sticker_proxy_accepts_only_telegram_media_paths`, `test_sticker_proxy_rejects_traversal_before_network`.

**Impact:** An anonymous caller could use the bot token as a confused deputy to invoke arbitrary Bot API **GET** methods through the server (for example `getMe`, `getWebhookInfo`, or `getUpdates` when no webhook is configured) and could proxy arbitrary Telegram `file_id`s. Impact was information/abuse and quota/bandwidth consumption, not token disclosure.

**Residual:** The route still resolves arbitrary `file_id` values supplied by the caller and is intentionally public for `<img>`/`<video>` tags. A caller who knows a Telegram `file_id` can make the server fetch it. Consider a signed media URL or an allowlist if abuse is observed.

#### M-5 — Stars payment grant is not atomic with webhook acknowledgement

**Status:** Unfixed  
**Evidence:**

- `backend/app/services/premium_payments.py:226` inserts the charge, `:238` updates the order to paid, and `:248` grants Premium — three separate writes.
- On `DuplicateKeyError` (`:234-236`) the handler returns `False` without checking whether the earlier attempt actually granted Premium.
- `backend/app/routers/telegram.py:41-47` catches every exception and still returns `{"ok": True}` so Telegram will not retry.

**Impact:** If the process crashes or the DB fails after the charge insert / order update but before `grant_premium`, the user has paid but receives no Premium. A retry sees the duplicate charge and exits without healing the order. Conversely, a retry after a partial grant could be mishandled. This is an entitlement/financial-integrity bug.

**Remediation:** Put the charge insert, order state transition, and Premium grant in a MongoDB transaction (all three collections are in the same Mini-App DB, but Atlas transaction support must be confirmed), or implement an outbox/reconciliation job with an idempotent “granted for order” marker. Return a 5xx for genuinely retryable failures with bounded retries. This needs payment-specific tests with injected failures and was not applied during the audit.

#### M-6 — Admin audit rows are not transactional or append-only

**Status:** Unfixed  
**Evidence:** `backend/app/services/admin.py:112-193` inserts a `result: "pending"` row before the action, then updates it to `success`/`failed`. A crash between those writes leaves a pending row; `_duplicate_response` then returns HTTP 409 `OPERATION_IN_PROGRESS` forever for that request id. There is no DB-level append-only policy; the application can update/delete the collection.

**Impact:** Audit completeness is not guaranteed, and a compromised app/DB account could alter history. The action itself may have succeeded while the audit row says pending.

**Remediation:** Use a transaction where the action and audit row are in the same DB, use an outbox for cross-DB actions, add a reconciliation/stale-pending sweep, and restrict the runtime DB user to insert-only on the audit collection (or ship audit rows to append-only storage).

#### M-7 — Public YouTube stream endpoint is an unauthenticated download proxy

**Status:** Unfixed  
**Evidence:** `backend/app/music/router.py:391-412` exposes `GET /api/v1/music/stream/{video_id}` without authentication and calls `downloader.get_audio`, which can download from configured external APIs (`backend/app/music/downloader.py:355-410`). The only global limit is the in-process IP limiter (120 requests/60 s, `backend/app/main.py:69`). The cache is bounded by file count, not total bytes or concurrent downloads.

**Impact:** Anyone can use the server as a YouTube-to-audio proxy, consuming bandwidth, disk, and external API quota; many distinct IDs can run in parallel. It also creates copyright/abuse exposure.

**Remediation:** Require room membership or a short-lived signed media token, add a global download concurrency/byte cap, and enforce per-IP egress quotas at the proxy. This needs a frontend media-URL design change and was not applied.

#### M-8 — Rate limits are in-process and single-worker only

**Status:** Accepted for the current deployment / unfixed  
**Evidence:** `backend/app/rate_limit.py` keeps buckets in a module dict; `backend/app/main.py:69` uses 120 requests/60 s per IP; `run.py` hard-codes `workers=1`.

**Impact:** A restart clears all buckets; adding a second worker creates independent buckets; a multi-instance deployment bypasses limits. There is no dedicated strict auth-failure limiter beyond the general IP bucket. `X-Forwarded-For` is trusted only when the peer is localhost, which is reasonable behind the local reverse proxy but should be confirmed.

**Remediation:** Move counters to Redis or the reverse proxy, add a strict auth/IP bucket, and document the single-worker assumption in deployment docs. Not changed to avoid adding a new infrastructure dependency during the audit.

---

### Low

#### L-1 — Premium sticker gating read only the legacy expiry field

**Status:** Fixed  
**Evidence:** `backend/app/routers/chat.py:188` now projects `premium_active`, `premium_expires_at`, and `premium_until`; test `test_sticker_pack_premium_uses_new_expiry_field`.

**Impact:** A user whose only Premium field was `premium_expires_at` would see premium sticker packs locked. Current grant paths write both fields, so impact was latent rather than confirmed in production. Fix aligns the gate with `status.is_premium`.

#### L-2 — HTML sinks interpolate catalog character names

**Status:** Unfixed / low  
**Evidence:** `frontend/js/ui.js:532-536` (`confirmDialog` uses `html: body`), with interpolated names at `frontend/js/pages/tradeNew.js:169`, `character.js:294`, `auctionDetail.js:254`, and `createAuction.js:677`.

**Impact:** If a character name becomes attacker-controlled (catalog import, admin input, or a compromised upstream), it is a stored-XSS sink in the Mini App. Current names are catalog data, and no user-facing character-creation path was found, so this is rated Low. The admin panel itself renders report text with `textContent`/`text`, not HTML.

**Remediation:** Escape names or build the DOM with text nodes; keep `confirmDialog` HTML input restricted to trusted static strings.

#### L-3 — dnspython 2.8.0 advisories

**Status:** Unfixed / low  
**Evidence:** `pip-audit` reports `CVE-2026-114605` and `CVE-2026-128089`; fixed in 2.9.0/2.9.2, unavailable for Python 3.10. The package is used only for resolving the configured MongoDB hostname.

**Impact:** Exploitation would require an attacker to control DNS responses for the database host or otherwise influence the Mongo URI. The database URI is server-side configuration, not user input. Low relevance; upgrade alongside the Python 3.11 migration.

---

### Informational

- **I-1 — CSP is narrow.** `Content-Security-Policy: frame-ancestors ...` prevents framing outside Telegram but does not set `script-src`/`default-src`. It is not an XSS mitigation. A full CSP was not added because it could break Telegram Web/WebView and inline handlers; test it in report-only mode before enforcing.
- **I-2 — `.env.example` is misleading.** It sets `AUTH_MAX_AGE_SECONDS=86400`, but `INITDATA_HARD_MAX_AGE_SECONDS = 3600` caps it. Effective max is 3,600 s. Documentation should match.
- **I-3 — Admin static assets are public.** `/js/pages/admin.js` and `/css/admin.css` return 200 without auth. They contain code only, no data or secrets; the server enforces authorization on every API route.
- **I-4 — Mafia routes are unmounted.** The Mafia router exists but is not included in `backend/app/main.py`; `/api/v1/mafia/*` is not reachable at this revision.
- **I-5 — Short external API key.** `DEVIL_API_KEY` is 5 characters. It is used only for outbound requests to a configured provider; it does not authenticate this server. Review the provider’s requirements and rotate it if it is a production credential.

---

## 4. Verified controls

These were checked by code reading and/or automated tests. “Verified” here means the stated property has evidence; it is not a claim that the whole system is safe.

| Control | Evidence |
|---|---|
| Telegram initData HMAC per spec | `backend/app/auth.py:87-107`; `test_valid_initdata_is_verified`, `test_tampered_initdata_is_rejected` |
| Constant-time hash comparison | `hmac.compare_digest` in `backend/app/auth.py:106` |
| Expiry and missing/future date handling | `backend/app/auth.py:109-121`; `test_missing_or_zero_auth_date_is_rejected`, `test_expired_initdata_is_rejected`, `test_future_auth_date_is_rejected` |
| initData hash cannot be replayed as another user | `backend/app/auth.py:38-67`; `test_hash_replay_for_different_user_is_rejected`, `test_same_initdata_is_reusable_for_same_user` |
| Ban re-read on every authenticated request | `backend/app/auth.py:184-205`; `test_banned_user_cannot_reach_any_admin_endpoint` |
| Central RBAC matrix | `backend/app/rbac.py:22-92`; role matrix tests |
| Owner is deployment-level and immutable via API | `ADMIN_IDS` resolution in `rbac.py:46-61`; `test_owner_cannot_remove_self_or_another_owner` |
| Admin route auth/role matrix | `test_admin_endpoint_role_matrix[moderator/admin/owner]`, `test_admin_endpoint_matrix_normal_and_unauthenticated` |
| Strict admin request bodies | `ConfigDict(extra="forbid", strict=True)`, `backend/app/routers/admin.py:19-21`; `test_ban_body_rejects_extra_and_unknown_fields` |
| Request-id idempotency | `uniq_admin_request_id` index in `backend/app/db.py:143-148`; `test_admin_ban_and_unban_are_audited_and_idempotent`, `test_request_id_cannot_be_reused_for_a_different_target` |
| CORS restricted to app origin, no credentials | `backend/app/main.py:185-196` |
| API body cap | 9 MiB, `MAX_API_BODY_BYTES` at `backend/app/main.py:177`; both declared and streamed bodies are checked |
| Telegram webhook secret fail-closed and constant-time | `backend/app/routers/telegram.py:24-30` |
| Stars charge uniqueness | `uniq_telegram_payment_charge` in `backend/app/db.py:169-172` |
| Pending Premium order uniqueness | `uniq_pending_premium_order` partial index in `backend/app/db.py:161-167` |
| Admin UI does not trust client role | Server resolves role on every route; admin frontend only hides controls |
| Admin report rendering is text, not HTML | `frontend/js/pages/admin.js` uses `text`/`textContent` for report text/reasons |
| InitData not present in git | Scanned 200 revisions for token/private-key/Mongo-URI patterns; no match |
| File permissions | `.env`, `server.log`, `server8080.log`, `/tmp/opencode/live8080.log` now mode `600` |
| Security headers | `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, CSP `frame-ancestors`; live response verified |
| Log redaction | Marker token absent from new log lines; live line shows `WebSocket /api/v1/music/ws?<redacted>` |
| Music WS query token rejected | Unit/integration tests plus live probe returned `{"t":"error","detail":"Missing WebSocket credentials","code":"UNAUTHORIZED"}` |
| Music WS subprotocol negotiation | Integration test asserts server selects `tma`, never `auth.<credential>` |

---

## 5. Role × endpoint matrix

Legend: ✅ allowed (subject to target validation), ❌ 403, 401 unauthenticated. “Owner” is `ADMIN_IDS`; Admin/Moderator are DB roles. Tests assert every cell.

| Endpoint | Anon | User | Moderator | Admin | Owner |
|---|---:|---:|---:|---:|---:|
| `GET /admin/access` | 401 | ❌ | ✅ | ✅ | ✅ |
| `GET /admin/dashboard` | 401 | ❌ | ✅ | ✅ | ✅ |
| `GET /admin/users/search` | 401 | ❌ | ❌ | ✅ | ✅ |
| `GET /admin/users/{id}` | 401 | ❌ | ❌ | ✅ | ✅ |
| `GET /admin/users/{id}/harem` | 401 | ❌ | ❌ | ✅ | ✅ |
| `POST /admin/users/{id}/ban` | 401 | ❌ | ❌ | ✅ | ✅ |
| `POST /admin/users/{id}/unban` | 401 | ❌ | ❌ | ✅ | ✅ |
| `POST /admin/users/{id}/harem/delete` | 401 | ❌ | ❌ | ✅ | ✅ |
| `GET /admin/premium` | 401 | ❌ | ❌ | ✅ | ✅ |
| `POST /admin/premium/grant` | 401 | ❌ | ❌ | ✅ | ✅ |
| `POST /admin/premium/revoke` | 401 | ❌ | ❌ | ✅ | ✅ |
| `GET /admin/reports` | 401 | ❌ | ✅ | ✅ | ✅ |
| `GET /admin/reports/{id}` | 401 | ❌ | ✅ | ✅ | ✅ |
| `POST /admin/reports/{id}/delete-message` | 401 | ❌ | ✅ | ✅ | ✅ |
| `POST /admin/reports/{id}/ban-sender` | 401 | ❌ | ✅ | ✅ | ✅ |
| `POST /admin/reports/{id}/dismiss` | 401 | ❌ | ✅ | ✅ | ✅ |
| `GET /admin/admins` | 401 | ❌ | ❌ | ✅ | ✅ |
| `POST /admin/admins/promote` | 401 | ❌ | ❌ | ❌ | ✅ |
| `POST /admin/admins/{id}/remove` | 401 | ❌ | ❌ | ❌ | ✅ |
| `GET /admin/logs` | 401 | ❌ | ❌ | ✅ | ✅ |

Additional invariants enforced in service tests:

- No actor can target itself for ban, Premium grant/revoke, harem delete, promotion/removal, or reported-message deletion.
- Admin cannot act on any staff member; Owner can act on non-Owner staff.
- Owner cannot be banned or deleted by anyone.
- Moderator can act only on reports, and cannot delete a reported staff/self message.
- A banned staff/user fails before the permission check (HTTP 403).

---

## 6. Test evidence

Primary command:

```bash
venv/bin/pytest -q
```

Result at `98019bc`:

```text
133 passed, 2 warnings in 1.33s
```

Additional checks:

```bash
deno check frontend/js/main.js frontend/js/pages/admin.js \
  frontend/music/miniPlayer.js frontend/music/room.js
# no output (success)

git diff --check
# no output (clean)
```

Security-focused tests (67 total across these files):

- `backend/tests/test_admin.py`: 34 tests, including the full role matrix, banned-user admin access, Premium staff/self guards, report deletion guards, request-id idempotency, harem deletion failure behavior.
- `backend/tests/test_global_chat.py`: includes `test_concurrent_reports_are_deduplicated`, `test_sticker_pack_premium_uses_new_expiry_field`, premium/style/report/rate-limit tests.
- `backend/tests/test_initdata.py`: valid/tampered/expired/future/replay/empty-token tests.
- `backend/tests/test_music_ws.py`: query token rejected, subprotocol accepted, banned handshake, handshake selects only `tma`, leave-beacon requires Authorization.
- `backend/tests/test_hardening.py`: security headers, sticker path validation/traversal rejection, access/error log redaction.

Live deployment smoke (read-only):

| Probe | Result |
|---|---|
| `GET /` | 200 |
| `GET /css/admin.css` | 200 |
| `GET /js/pages/admin.js` | 200 |
| `GET /api/v1/healthz` | 200 |
| `GET /api/v1/admin/access` without auth | 401 |
| Security headers on `/api/v1/healthz` | `nosniff`, `no-referrer`, CSP `frame-ancestors` present |
| Old `music/ws?...&token=bogus` | Error frame `UNAUTHORIZED`; no access granted |
| Log marker after WS probe | Not present; line redacted to `?<redacted>` |
| `systemctl is-active waifu-miniapp.service` | `active` |

No authenticated panel workflow was exercised against production. That is intentional; see unverified items.

---

## 7. Manual owner actions

Priority order:

1. **Rotate the bot token now.** Revoke the current token in BotFather, update `BOT_TOKEN` and `GAME_BOT_TOKEN` in `.env`, restart the service, and verify the old token fails `getMe`. Treat the old token as compromised.
2. **Purge/securitize logs.** Remove the old token from `server.log`, `server8080.log`, journald, backups, and any copied artifacts. Keep mode `600`. Configure `logrotate`/proxy redaction so query strings and headers are not persisted.
3. **Purge historical `initData`.** Old WS/leave-beacon lines contain full Owner credentials. They should be removed after preserving any required incident evidence in an access-controlled location.
4. **Upgrade the runtime.** Move to Python ≥ 3.11, install `Pillow==13.0.0` and `dnspython>=2.9.2`, rebuild the venv, run `venv/bin/pytest -q`, and rerun `pip-audit`. Until then, isolate or disable image processing.
5. **Verify Telegram configuration.** Confirm `DEV_MODE=0`, a strong `WEBHOOK_SECRET`, the secret registered with `setWebhook`, and the webhook URL. Do not print the secret.
6. **Verify MongoDB controls.** Confirm Atlas IP allowlist, least-privilege DB user, backups, and whether the deployment supports transactions. Add a unique active-report index before scaling past one worker.
7. **Add payment reconciliation.** Implement the transaction/outbox described in M-5 and test injected failures between charge insert, order update, and Premium grant.
8. **Restrict the public stream proxy.** Require room membership/signed media tokens and add global concurrency/byte quotas.
9. **Review audit storage.** Make `admin_actions` append-only at the DB role level and add a stale-pending reconciliation job.
10. **Recheck the reverse proxy.** Ensure `Sec-WebSocket-Protocol` and `Authorization` are not logged; enable HSTS/TLS at the proxy; consider a report-only CSP before enforcing one.

---

## 8. Unverified items

These are not claimed as passed:

- **Real Telegram client end-to-end after the WS change.** The subprotocol path was tested with a fake validated initData and a Starlette TestClient. A real Telegram WebView/mobile client joining a room, reconnecting, and leaving via `pagehide` was not exercised after deployment.
- **Production MongoDB index/transaction behavior.** Tests use fakes. The unique indexes exist in code (`db.py`), but their presence on the live Atlas cluster was not queried. Transaction support for M-5/M-6 is unconfirmed.
- **Multi-worker/multi-instance behavior.** The report dedupe lock and rate limits are single-process. No multi-worker test was run.
- **Payment failure injection.** The M-5 scenario is derived from code, not reproduced against a test bot with a forced DB failure.
- **Pillow exploit reproduction.** No crafted image was uploaded to production. H-4 is based on the advisory and reachable call sites.
- **Reverse proxy and Telegram webhook configuration.** The proxy config, header logging, webhook registration, and secret match were not inspected. `WEBHOOK_SECRET` is set, but its value was not printed or compared to Telegram.
- **Backups, Atlas IAM, and host access.** Not reviewed. Log copies/backups may still contain the old token or initData.
- **Full route IDOR review outside the panel paths.** The audit focused on the panel and touched code. Market, auction, harem, game, and social routes were only reviewed where they intersect the tested paths; no exhaustive per-object authorization test was run for all 123 routes.
- **DAST/fuzzing/penetration test.** No automated dynamic scanner, fuzzer, or independent penetration test was run.
- **XSS sink exploitability.** L-2 is a code-level sink review; whether catalog names can become attacker-controlled was not proven.
- **Mobile `keepalive` behavior.** The leave-beacon `fetch(..., {keepalive:true})` was not tested on real iOS/Android Telegram clients.
- **Dependency exploitability.** `pip-audit` findings are advisory matches, not weaponized exploits. Only the OOM class was traced to reachable code.

---

## 9. Top 10 human checks

1. Rotate the bot token and confirm the old one is invalid.
2. Search the entire host and backups for the old token and full `initData`; purge every copy.
3. Join a music room from a real Telegram client, listen, reconnect, leave, and confirm the new subprotocol works.
4. Ban a listener mid-session and confirm the socket closes within 30 s.
5. With real staff accounts, verify Moderator cannot ban/delete an Admin or Owner, and Admin cannot change staff Premium.
6. Buy Premium with Stars on a test bot; inject a failure between charge and grant; confirm reconciliation/retry behavior.
7. Confirm live Mongo indexes and transaction support; add the active-report unique index before adding workers.
8. Verify `DEV_MODE=0`, webhook secret registration, and that `Authorization`/subprotocol headers are not logged by the proxy.
9. Upgrade Python/Pillow, rerun `pip-audit`, and re-test image upload with malformed TIFF/EXIF samples in a disposable environment.
10. Inspect `admin_actions` for pending/failed rows after real panel operations and verify the audit trail matches the actions performed.

---

## Appendix A — Endpoint inventory

Generated by FastAPI route introspection at `98019bc`: **123 routes** (122 HTTP, 1 WebSocket; 8 public; 20 admin).

<details>
<summary>Full route table</summary>

| Method | Path | Handler | Auth |
|---|---|---|---|
| POST | `/api/v1/me/theme` | `set_theme` | get_current_user |
| GET | `/api/v1/public-config` | `public_config` | PUBLIC |
| GET | `/api/v1/meta` | `meta` | get_current_user |
| GET | `/api/v1/me` | `me` | get_current_user |
| PUT | `/api/v1/me/badge` | `set_badge` | get_current_user |
| PUT | `/api/v1/me/pinned` | `set_pinned_characters` | get_current_user |
| POST | `/api/v1/me/profile` | `update_profile` | get_current_user |
| GET | `/api/v1/me/collection-value` | `collection_value` | get_current_user |
| POST | `/api/v1/me/avatar` | `upload_avatar` | get_current_user |
| DELETE | `/api/v1/me/avatar` | `delete_avatar` | get_current_user |
| POST | `/api/v1/me/banner` | `upload_banner` | get_current_user |
| DELETE | `/api/v1/me/banner` | `delete_banner` | get_current_user |
| GET | `/api/v1/me/transactions` | `my_transactions` | get_current_user |
| POST | `/api/v1/harem/{character_id}/favorite` | `toggle_favorite` | get_current_user |
| GET | `/api/v1/users/search` | `user_search` | get_current_user |
| GET | `/api/v1/users/{user_id}/avatar` | `user_avatar` | PUBLIC |
| GET | `/api/v1/characters` | `search` | get_current_user |
| GET | `/api/v1/characters/latest` | `latest` | get_current_user |
| GET | `/api/v1/characters/spin-odds` | `spin_odds` | get_current_user |
| GET | `/api/v1/characters/{character_id}` | `detail` | get_current_user |
| GET | `/api/v1/characters/{character_id}/image` | `image` | PUBLIC |
| GET | `/api/v1/harem` | `list_harem` | get_current_user |
| GET | `/api/v1/harem/{character_id}` | `detail` | get_current_user |
| POST | `/api/v1/harem/{character_id}/sell` | `sell` | get_current_user |
| GET | `/api/v1/spin/info` | `info` | get_current_user |
| POST | `/api/v1/spin` | `do_spin` | get_current_user |
| GET | `/api/v1/auctions` | `list_auctions` | get_current_user |
| POST | `/api/v1/auctions` | `create` | get_current_user |
| GET | `/api/v1/auctions/{auction_id}` | `detail` | get_current_user |
| POST | `/api/v1/auctions/{auction_id}/bid` | `bid` | get_current_user |
| POST | `/api/v1/auctions/{auction_id}/buy-now` | `buy_now` | get_current_user |
| DELETE | `/api/v1/auctions/{auction_id}` | `cancel` | get_current_user |
| GET | `/api/v1/trades` | `list_trades` | get_current_user |
| POST | `/api/v1/trades` | `create` | get_current_user |
| POST | `/api/v1/trades/{trade_id}/accept` | `accept` | get_current_user |
| POST | `/api/v1/trades/{trade_id}/decline` | `decline` | get_current_user |
| POST | `/api/v1/trades/{trade_id}/cancel` | `cancel` | get_current_user |
| GET | `/api/v1/chat/conversations` | `conversations` | get_current_user |
| POST | `/api/v1/chat/conversations` | `open_conversation` | get_current_user |
| GET | `/api/v1/chat/conversations/{conv_id}/messages` | `get_messages` | get_current_user |
| POST | `/api/v1/chat/conversations/{conv_id}/messages` | `send_message` | get_current_user |
| POST | `/api/v1/chat/conversations/{conv_id}/read` | `mark_read` | get_current_user |
| GET | `/api/v1/chat/global` | `global_messages` | get_current_user |
| POST | `/api/v1/chat/global` | `send_global` | get_current_user |
| DELETE | `/api/v1/chat/global/{message_id}` | `delete_global` | get_current_user |
| POST | `/api/v1/chat/global/{message_id}/report` | `report_global` | get_current_user |
| GET | `/api/v1/chat/premium` | `premium_info` | get_current_user |
| POST | `/api/v1/chat/premium/style` | `premium_style` | get_current_user |
| GET | `/api/v1/chat/global/unread` | `global_unread` | get_current_user |
| POST | `/api/v1/chat/global/read` | `global_read` | get_current_user |
| GET | `/api/v1/chat/global/presence` | `chat_presence` | get_current_user |
| GET | `/api/v1/chat/stickers` | `list_sticker_packs` | get_current_user |
| GET | `/api/v1/chat/stickers/file/{resource:path}` | `serve_sticker_file` | PUBLIC |
| GET | `/api/v1/announcements` | `list_announcements` | get_current_user |
| GET | `/api/v1/announcements/unread` | `unread` | get_current_user |
| POST | `/api/v1/announcements/read` | `mark_read` | get_current_user |
| POST | `/api/v1/announcements/image` | `upload_image` | get_current_user |
| DELETE | `/api/v1/announcements/image` | `delete_image` | get_current_user |
| PUT | `/api/v1/announcements/theme` | `set_theme` | get_current_user |
| POST | `/api/v1/announcements/wallpaper` | `upload_wallpaper` | get_current_user |
| DELETE | `/api/v1/announcements/wallpaper` | `delete_wallpaper` | get_current_user |
| POST | `/api/v1/announcements` | `publish` | get_current_user |
| GET | `/api/v1/notifications` | `list_notifs` | get_current_user |
| POST | `/api/v1/notifications/{notification_id}/read` | `read_one` | get_current_user |
| POST | `/api/v1/notifications/read-all` | `read_all` | get_current_user |
| GET | `/api/v1/leaderboard` | `get_leaderboard` | get_current_user |
| GET | `/api/v1/users/{user_id}` | `user_profile` | get_current_user |
| GET | `/api/v1/users/{user_id}/collection` | `user_collection` | get_current_user |
| GET | `/api/v1/users/{user_id}/followers` | `followers` | get_current_user |
| GET | `/api/v1/users/{user_id}/following` | `following` | get_current_user |
| POST | `/api/v1/users/{user_id}/follow` | `follow_user` | get_current_user |
| DELETE | `/api/v1/users/{user_id}/follow` | `unfollow_user` | get_current_user |
| POST | `/api/v1/users/{user_id}/rep` | `give_rep` | get_current_user |
| DELETE | `/api/v1/users/{user_id}/rep` | `remove_rep` | get_current_user |
| GET | `/api/v1/brickstacker/config` | `config` | get_current_user |
| POST | `/api/v1/brickstacker/start` | `start_game` | get_current_user |
| POST | `/api/v1/brickstacker/result` | `submit_result` | get_current_user |
| GET | `/api/v1/brickstacker/highscore` | `highscore` | get_current_user |
| GET | `/api/v1/mines/config` | `config` | get_current_user |
| POST | `/api/v1/mines/start` | `start_game` | get_current_user |
| POST | `/api/v1/mines/reveal` | `reveal_tile` | get_current_user |
| POST | `/api/v1/mines/cashout` | `cashout` | get_current_user |
| GET | `/api/v1/streak/status` | `streak_status` | get_current_user |
| POST | `/api/v1/streak/claim` | `streak_claim` | get_current_user |
| GET | `/api/v1/music/rooms/stats` | `rooms_stats` | PUBLIC |
| POST | `/api/v1/music/rooms` | `create_room` | get_current_user |
| GET | `/api/v1/music/rooms` | `list_rooms` | get_current_user |
| POST | `/api/v1/music/rooms/{rid}/join` | `join_room_by_id` | get_current_user |
| POST | `/api/v1/music/rooms/{rid}/invite` | `invite_players` | get_current_user |
| POST | `/api/v1/music/rooms/{rid}/invite/decline` | `decline_room_invite` | get_current_user |
| POST | `/api/v1/music/rooms/{rid}/advance` | `advance_room` | get_current_user |
| POST | `/api/v1/music/rooms/join` | `join_room` | get_current_user |
| GET | `/api/v1/music/rooms/mine` | `my_room` | get_current_user |
| GET | `/api/v1/music/rooms/{rid}` | `room_state` | get_current_user |
| POST | `/api/v1/music/rooms/{rid}/leave` | `leave_room` | get_current_user |
| POST | `/api/v1/music/rooms/{rid}/leave-beacon` | `leave_beacon` | get_current_user |
| POST | `/api/v1/music/rooms/{rid}/chat` | `send_chat` | get_current_user |
| POST | `/api/v1/music/rooms/{rid}/command` | `send_command` | get_current_user |
| WS | `/api/v1/music/ws` | `music_ws` | initData subprotocol |
| GET | `/api/v1/music/stream/{video_id}` | `stream_media` | PUBLIC |
| GET | `/api/v1/admin/access` | `access` | dashboard:view |
| GET | `/api/v1/admin/dashboard` | `dashboard` | dashboard:view |
| GET | `/api/v1/admin/users/search` | `search_user` | users:view |
| GET | `/api/v1/admin/users/{telegram_id}` | `user_detail` | users:view |
| GET | `/api/v1/admin/users/{telegram_id}/harem` | `user_harem` | users:view |
| POST | `/api/v1/admin/users/{telegram_id}/ban` | `ban_user` | users:ban |
| POST | `/api/v1/admin/users/{telegram_id}/unban` | `unban_user` | users:ban |
| POST | `/api/v1/admin/users/{telegram_id}/harem/delete` | `delete_harem` | users:harem_delete |
| GET | `/api/v1/admin/premium` | `premium_list` | premium:view |
| POST | `/api/v1/admin/premium/grant` | `premium_grant` | premium:grant |
| POST | `/api/v1/admin/premium/revoke` | `premium_revoke` | premium:revoke |
| GET | `/api/v1/admin/reports` | `reports_list` | reports:view |
| GET | `/api/v1/admin/reports/{report_id}` | `report_detail` | reports:view |
| POST | `/api/v1/admin/reports/{report_id}/delete-message` | `report_delete_message` | reports:moderate |
| POST | `/api/v1/admin/reports/{report_id}/ban-sender` | `report_ban_sender` | reports:moderate |
| POST | `/api/v1/admin/reports/{report_id}/dismiss` | `report_dismiss` | reports:moderate |
| GET | `/api/v1/admin/admins` | `admins_list` | admins:view |
| POST | `/api/v1/admin/admins/promote` | `admins_promote` | admins:manage |
| POST | `/api/v1/admin/admins/{telegram_id}/remove` | `admins_remove` | admins:manage |
| GET | `/api/v1/admin/logs` | `logs_list` | logs:view |
| POST | `/api/v1/premium/invoice` | `create_premium_invoice` | get_current_user |
| POST | `/api/v1/telegram/webhook` | `telegram_webhook` | webhook secret |
| GET | `/api/v1/healthz` | `healthz` | PUBLIC |

</details>

---

## Appendix B — Security-relevant configuration observed

| Setting | Observed | Notes |
|---|---|---|
| `DEV_MODE` | `0` | Dev auth path is not active. |
| `ADMIN_IDS` | 1 configured owner | Owner is deployment-level and immutable via API. |
| `AUTH_MAX_AGE_SECONDS` | `86400` in `.env` | Effective cap is `INITDATA_HARD_MAX_AGE_SECONDS = 3600`. |
| `WEBHOOK_SECRET` | set | Value not printed; Telegram-side match not verified. |
| `BOT_TOKEN` / `GAME_BOT_TOKEN` | set, identical | Must be rotated; both are the same credential. |
| Uvicorn workers | 1 | Required for current in-process locks/rate limits. |
| Log modes | `600` after audit | Was `644`; rotation/purge still required. |

---

*End of report.*
