# Lucky Spin wheel backup — 2026-11-26

Working state of the spin wheel that took several iterations to get right.

## Files
- `spin.js` — full spin page: segments, wheel layers, spin animation, result sheet.
- `pages2.css` — full stylesheet snapshot of the working state.
- `wheel-and-economy.css` — only the wheel/cabinet/action CSS extracted for quick reference.
- `telegramStar.js` — official Telegram star sparkle used by the wallet chip.
- `badges.js` — icon helpers used by the wheel UI.

## Key values in this working state
- `const WHEEL = 288;` in `spin.js`
- `.jp-wheel-stage { width: 288px; height: 288px; }` in `pages2.css`
- Cabinet `.spd-cabinet` fills the page; actions live inside it.
- Rewards/probabilities unchanged: 9 segments, 5 outcomes in the visual face plus coin/character rewards.

## Restore
```bash
cp backups/spin-wheel-20261126/spin.js frontend/js/pages/spin.js
cp backups/spin-wheel-20261126/pages2.css frontend/css/pages2.css
cp backups/spin-wheel-20261126/telegramStar.js frontend/js/telegramStar.js
```
Then bump the `?v=` asset version and restart the service.

Git tag for this state: `wheel-stable-20261126`.
