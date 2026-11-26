# Trades feature backup — 2026-11-26

Snapshot taken before moving the Trades entry out of the Home quick dock.
Home no longer links to Trades; Profile now has a temporary Trades shortcut.

## Files
- `trades.js` — trades list page
- `tradeNew.js` — create-trade flow
- `trades.py` — API router
- `trades_service.py` — escrow/settlement service
- `pages3.css` — stylesheet snapshot containing the trade styles

## Restore
```bash
cp backups/trades-20261126/trades.js frontend/js/pages/trades.js
cp backups/trades-20261126/tradeNew.js frontend/js/pages/tradeNew.js
cp backups/trades-20261126/trades.py backend/app/routers/trades.py
cp backups/trades-20261126/trades_service.py backend/app/services/trades.py
```
Routes `/trades` and `/trades/new` stay registered in `main.js`.

## Next step (planned)
Add a Trades entry inside Market once its layout has room; remove the Profile shortcut then.
