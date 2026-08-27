import secrets
import uuid
from datetime import timedelta

from fastapi import APIRouter, Depends
from pydantic import BaseModel

from backend.app.auth import TgUser, get_current_user
from backend.app.config import settings
from backend.app.db import mines_sessions
from backend.app.mines import engine
from backend.app.services import coins
from backend.app.utils import ApiError, utcnow

router = APIRouter(prefix="/mines", tags=["mines"])

BET_TX = "mines"
WIN_TX = "mines_win"


class StartRequest(BaseModel):
    grid_size: int
    mines: int
    bet: int


class RevealRequest(BaseModel):
    token: str
    tile: int


class CashoutRequest(BaseModel):
    token: str


def _ladder(grid_size: int, mines: int) -> list:
    safe = engine.safe_tiles_for(grid_size, mines)
    return [round(engine.multiplier_at(grid_size, mines, k), 4) for k in range(safe + 1)]


def _public_state(doc: dict) -> dict:
    grid, m = doc["grid_size"], doc["mines"]
    reveals = len(doc.get("revealed", []))
    safe_total = engine.safe_tiles_for(grid, m)
    mult = engine.multiplier_at(grid, m, reveals)
    nxt = engine.next_multiplier(grid, m, reveals) if reveals < safe_total else None
    return {
        "token": doc["token"],
        "bet": doc["bet"],
        "grid_size": grid,
        "mines": m,
        "revealed": doc.get("revealed", []),
        "revealed_count": reveals,
        "multiplier": round(mult, 4),
        "next_multiplier": round(nxt, 4) if nxt is not None else None,
        "payout": engine.payout_at(doc["bet"], mult),
        "ladder": _ladder(grid, m),
    }


def _terminal_state(doc: dict) -> dict:
    if doc.get("status") == "busted":
        return {
            "status": "busted",
            "tile": doc.get("busted_tile"),
            "mine_positions": doc.get("mine_positions", []),
            "lost": doc["bet"],
        }
    r = doc.get("result") or {}
    return {
        "status": "won",
        "multiplier": r.get("multiplier"),
        "payout": r.get("payout", 0),
        "balance_after": r.get("balance_after"),
        "mine_positions": doc.get("mine_positions", []),
        "revealed": doc.get("revealed", []),
    }


async def _settle_stale(doc: dict):
    grabbed = await mines_sessions.find_one_and_update(
        {"_id": doc["_id"], "status": "active"},
        {"$set": {"status": "cashed", "last_action_at": utcnow()}},
    )
    if not grabbed:
        return
    reveals = len(grabbed.get("revealed", []))
    mult = engine.multiplier_at(grabbed["grid_size"], grabbed["mines"], reveals)
    payout = engine.payout_at(grabbed["bet"], mult)
    balance = await coins.credit(
        grabbed["user_id"], payout, WIN_TX,
        source=f"mines_idle_cashout_r{reveals}",
    )
    await mines_sessions.update_one(
        {"_id": grabbed["_id"]},
        {"$set": {"result": {
            "payout": payout,
            "multiplier": round(mult, 4),
            "balance_after": balance,
        }}},
    )


async def _active_session(user_id: int):
    doc = await mines_sessions.find_one(
        {"user_id": user_id, "status": "active"},
        sort=[("created_at", -1)],
    )
    if not doc:
        return None
    idle = utcnow() - doc.get("last_action_at", doc["created_at"])
    if idle > timedelta(seconds=settings.MINES_IDLE_TTL_SECONDS):
        await _settle_stale(doc)
        return None
    return doc


@router.get("/config")
async def config(tg: TgUser = Depends(get_current_user)):
    active = await _active_session(tg.id)
    balance = await coins.get_balance(tg.id)
    resp = {
        "min_bet": settings.MINES_MIN_BET,
        "max_bet": settings.MINES_MAX_BET,
        "grid_sizes": engine.allowed_grid_sizes(),
        "max_multiplier": settings.MINES_MAX_MULTIPLIER,
        "balance": balance,
    }
    if active:
        resp["active_game"] = _public_state(active)
    return resp


@router.post("/start")
async def start_game(req: StartRequest, tg: TgUser = Depends(get_current_user)):
    ok, err = engine.validate_setup(req.grid_size, req.mines, req.bet)
    if not ok:
        raise ApiError(400, "INVALID_SETUP", err)

    active = await _active_session(tg.id)
    if active:
        raise ApiError(409, "GAME_IN_PROGRESS",
                       "Finish or cash out your current game first")

    try:
        balance = await coins.debit(
            tg.id, req.bet, BET_TX,
            source=f"mines_bet_g{req.grid_size}_m{req.mines}",
        )
    except ApiError:
        raise ApiError(402, "INSUFFICIENT_COINS",
                       f"Not enough coins (need {req.bet})")

    n = req.grid_size * req.grid_size
    positions = secrets.SystemRandom().sample(range(n), req.mines)
    token = uuid.uuid4().hex
    now = utcnow()
    await mines_sessions.insert_one({
        "token": token,
        "user_id": tg.id,
        "bet": req.bet,
        "grid_size": req.grid_size,
        "mines": req.mines,
        "mine_positions": positions,
        "revealed": [],
        "status": "active",
        "created_at": now,
        "last_action_at": now,
    })

    return {
        "token": token,
        "balance": balance,
        "bet": req.bet,
        "grid_size": req.grid_size,
        "mines": req.mines,
        "ladder": _ladder(req.grid_size, req.mines),
    }


@router.post("/reveal")
async def reveal_tile(req: RevealRequest, tg: TgUser = Depends(get_current_user)):
    doc = await mines_sessions.find_one({"token": req.token, "user_id": tg.id})
    if not doc:
        raise ApiError(400, "INVALID_TOKEN", "Invalid game session")
    if doc["status"] != "active":
        return _terminal_state(doc)

    n = doc["grid_size"] * doc["grid_size"]
    if req.tile < 0 or req.tile >= n:
        raise ApiError(400, "INVALID_TILE", "Tile out of range")

    if req.tile in doc.get("revealed", []):
        st = _public_state(doc)
        return _safe_response(req.tile, st)

    updated = await mines_sessions.find_one_and_update(
        {"_id": doc["_id"], "status": "active", "revealed": {"$ne": req.tile}},
        {"$push": {"revealed": req.tile}, "$set": {"last_action_at": utcnow()}},
    )
    if not updated:
        fresh = await mines_sessions.find_one({"_id": doc["_id"]})
        if not fresh:
            raise ApiError(400, "INVALID_TOKEN", "Invalid game session")
        if fresh["status"] != "active":
            return _terminal_state(fresh)
        return _safe_response(req.tile, _public_state(fresh))

    if req.tile in updated["mine_positions"]:
        grabbed = await mines_sessions.find_one_and_update(
            {"_id": doc["_id"], "status": "active"},
            {"$set": {"status": "busted", "busted_tile": req.tile,
                      "last_action_at": utcnow()}},
        )
        if not grabbed:
            fresh = await mines_sessions.find_one({"_id": doc["_id"]})
            if fresh:
                return _terminal_state(fresh)
            raise ApiError(400, "INVALID_TOKEN", "Invalid game session")
        return {
            "status": "busted",
            "tile": req.tile,
            "mine_positions": updated["mine_positions"],
            "lost": updated["bet"],
        }

    reveals = len(updated["revealed"])
    safe_total = engine.safe_tiles_for(updated["grid_size"], updated["mines"])
    if reveals >= safe_total:
        return await _do_cashout(updated, auto=True)

    mult = engine.multiplier_at(updated["grid_size"], updated["mines"], reveals)
    nxt = engine.next_multiplier(updated["grid_size"], updated["mines"], reveals)
    return {
        "status": "safe",
        "tile": req.tile,
        "revealed_count": reveals,
        "multiplier": round(mult, 4),
        "next_multiplier": round(nxt, 4),
        "payout": engine.payout_at(updated["bet"], mult),
    }


def _safe_response(tile: int, st: dict) -> dict:
    return {
        "status": "safe",
        "tile": tile,
        "revealed_count": st["revealed_count"],
        "multiplier": st["multiplier"],
        "next_multiplier": st["next_multiplier"],
        "payout": st["payout"],
    }


async def _do_cashout(doc: dict, auto: bool = False):
    grabbed = await mines_sessions.find_one_and_update(
        {"_id": doc["_id"], "status": "active"},
        {"$set": {"status": "cashed", "last_action_at": utcnow()}},
    )
    if not grabbed:
        fresh = await mines_sessions.find_one({"_id": doc["_id"]})
        if fresh:
            return _terminal_state(fresh)
        raise ApiError(400, "INVALID_TOKEN", "Invalid game session")

    revealed = grabbed.get("revealed", [])
    bad = [t for t in revealed if t in grabbed["mine_positions"]]
    if bad:
        await mines_sessions.update_one(
            {"_id": grabbed["_id"]},
            {"$set": {"status": "busted", "busted_tile": bad[0]}},
        )
        return {
            "status": "busted",
            "tile": bad[0],
            "mine_positions": grabbed["mine_positions"],
            "lost": grabbed["bet"],
        }

    reveals = len(revealed)
    mult = engine.multiplier_at(grabbed["grid_size"], grabbed["mines"], reveals)
    payout = engine.payout_at(grabbed["bet"], mult)
    balance = await coins.credit(
        grabbed["user_id"], payout, WIN_TX,
        source=f"mines_win_r{reveals}",
    )
    await mines_sessions.update_one(
        {"_id": grabbed["_id"]},
        {"$set": {"result": {
            "payout": payout,
            "multiplier": round(mult, 4),
            "balance_after": balance,
        }}},
    )
    return {
        "status": "won",
        "tile": revealed[-1] if auto and revealed else None,
        "multiplier": round(mult, 4),
        "payout": payout,
        "balance_after": balance,
        "mine_positions": grabbed["mine_positions"],
        "revealed": revealed,
    }


@router.post("/cashout")
async def cashout(req: CashoutRequest, tg: TgUser = Depends(get_current_user)):
    doc = await mines_sessions.find_one({"token": req.token, "user_id": tg.id})
    if not doc:
        raise ApiError(400, "INVALID_TOKEN", "Invalid game session")
    if doc["status"] != "active":
        return _terminal_state(doc)

    idle = utcnow() - doc.get("last_action_at", doc["created_at"])
    if idle > timedelta(seconds=settings.MINES_IDLE_TTL_SECONDS):
        await _settle_stale(doc)
        fresh = await mines_sessions.find_one({"_id": doc["_id"]})
        if fresh:
            return _terminal_state(fresh)
        raise ApiError(400, "INVALID_TOKEN", "Invalid game session")

    return await _do_cashout(doc)
