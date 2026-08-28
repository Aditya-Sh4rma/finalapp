from backend.app.mafia import roles
from backend.app.utils import ApiError

PHASES = ("lobby", "night", "day_discuss", "day_vote", "resolution", "finished")

PHASE_DURATIONS = {
    "night": 60,
    "day_discuss": 180,
    "day_vote": 45,
    "resolution": 12,
}

VOTE_SKIP = "skip"


def invalid(code: str, msg: str) -> ApiError:
    return ApiError(400, code, msg)


def alive_players(room: dict) -> list[int]:
    return [pid for pid, p in room["players"].items() if p["alive"]]


def alive_count(room: dict) -> int:
    return len(alive_players(room))


def alive_mafia(room: dict) -> list[int]:
    return [pid for pid, p in room["players"].items() if p["alive"] and roles.is_mafia_side(p["role"])]


def alive_town(room: dict) -> list[int]:
    return [pid for pid, p in room["players"].items() if p["alive"] and not roles.is_mafia_side(p["role"])]


def check_winner(room: dict) -> str | None:
    """Return 'mafia' | 'town' | None. Checked after every death."""
    m = len(alive_mafia(room))
    t = len(alive_town(room))
    if m == 0:
        return "town"
    if m >= t:
        return "mafia"
    return None


def start_game(room: dict) -> None:
    if room["phase"] != "lobby":
        raise invalid("ALREADY_STARTED", "Game already started")
    ids = [pid for pid, p in room["players"].items() if not p.get("is_bot")]
    if len(ids) < room["min_players"]:
        raise invalid("NEED_PLAYERS", f"Need at least {room['min_players']} players")
    if len(ids) > room["max_players"]:
        raise invalid("TOO_MANY", f"Max {room['max_players']} players")

    assignment = roles.assign_roles(ids)
    for pid, role in assignment.items():
        room["players"][pid]["role"] = role
        room["players"][pid]["alive"] = True
        room["players"][pid]["death_reason"] = None
        room["players"][pid]["died_on"] = None

    room["phase"] = "night"
    room["day_number"] = 1
    room["night_actions"] = {}
    room["votes"] = {}
    room["don_power_used"] = False
    room["doctor_last_save"] = None
    room["detective_history"] = []
    room["pending_deaths"] = []
    room["winner"] = None
    room["end_reason"] = None
    room["phase_started_at"] = None  # rooms.py sets this


def validate_vote(room: dict, user_id: int, target_id: int | str) -> None:
    player = room["players"].get(user_id)
    if player is None:
        raise invalid("NOT_IN_ROOM", "You are not in this game")
    if not player["alive"]:
        raise invalid("DEAD_NO_VOTE", "Dead players cannot vote")
    if room["phase"] != "day_vote":
        raise invalid("NOT_VOTE_PHASE", "Voting happens during the vote phase")
    if room.get("votes", {}).get(user_id) == target_id:
        return  # idempotent re-send

    if target_id == VOTE_SKIP:
        pass
    elif isinstance(target_id, int):
        target = room["players"].get(target_id)
        if target is None:
            raise invalid("INVALID_TARGET", "That player is not in this game")
        if not target["alive"]:
            raise invalid("TARGET_DEAD", "That player is already dead")
    else:
        raise invalid("INVALID_TARGET", "Bad vote target")


def cast_vote(room: dict, user_id: int, target_id: int | str) -> None:
    validate_vote(room, user_id, target_id)
    room["votes"][user_id] = target_id


def tally_votes(room: dict) -> dict:
    """Returns {target_id: count} among alive voters. Skip votes excluded from
    elimination but counted for the no-lynch threshold."""
    counts: dict[int, int] = {}
    skip_count = 0
    for voter, target in room.get("votes", {}).items():
        voter_p = room["players"].get(voter)
        if not voter_p or not voter_p["alive"]:
            continue
        if target == VOTE_SKIP:
            skip_count += 1
        else:
            counts[target] = counts.get(target, 0) + 1
    return {"counts": counts, "skip": skip_count}


def resolve_vote(room: dict) -> dict:
    """End-of-vote resolution. Majority eliminates; tie or skip-majority = no lynch."""
    t = tally_votes(room)
    counts = t["counts"]
    eliminated_id = None

    if counts:
        top = max(counts.values())
        finalists = [pid for pid, c in counts.items() if c == top]
        total_votes = sum(counts.values()) + t["skip"]
        if len(finalists) == 1 and top > total_votes / 2:
            eliminated_id = finalists[0]

    if eliminated_id is not None:
        p = room["players"][eliminated_id]
        p["alive"] = False
        p["death_reason"] = "voted_out"
        p["died_on"] = room["day_number"]

    return {
        "eliminated_id": eliminated_id,
        "tally": t,
    }


def night_pending_actors(room: dict) -> list[int]:
    """Alive players whose role must act but haven't yet (skip-allowed)."""
    pending = []
    for pid, p in room["players"].items():
        if not p["alive"] or p.get("is_bot"):
            continue
        if not roles.night_actors(p["role"]):
            continue
        acted = _has_acted(room, pid)
        if not acted:
            pending.append(pid)
    return pending


def _has_acted(room: dict, user_id: int) -> bool:
    acts = room.get("night_actions", {})
    role = room["players"][user_id]["role"]
    if role in roles.MAFIA_TEAM:
        return acts.get("kill", {}).get(user_id) is not None
    if role == roles.DETECTIVE:
        return acts.get("check", {}).get(user_id) is not None
    if role == roles.DOCTOR:
        return acts.get("save", {}).get(user_id) is not None
    return True


def collect_night_targets(room: dict, user_id: int) -> dict:
    """Valid target list for a role's night action (for UI)."""
    player = room["players"].get(user_id)
    if player is None or not player["alive"]:
        return {"targets": [], "action": None}
    role = player["role"]
    out: list[int] = []
    for pid, p in room["players"].items():
        if pid == user_id or not p["alive"]:
            continue
        if role in roles.MAFIA_TEAM and roles.is_mafia_side(p["role"]):
            continue  # cannot kill own team
        out.append(pid)
    return {
        "targets": out,
        "action": "kill" if role in roles.MAFIA_TEAM
                  else "check" if role == roles.DETECTIVE
                  else "save" if role == roles.DOCTOR
                  else None,
    }


def next_phase(room: dict) -> str | None:
    """Advance the phase machine. Returns the new phase or None if finished.
    Death/win side effects happen here so both timer and manual triggers agree."""
    cur = room["phase"]

    if cur == "night":
        res = roles.resolve_night(room)
        room["pending_deaths"] = []
        if res["killed_id"] is not None:
            room["pending_deaths"].append(res["killed_id"])
        room["last_night_result"] = res
        room["phase"] = "day_discuss"

    elif cur == "day_discuss":
        room["phase"] = "day_vote"
        room["votes"] = {}

    elif cur == "day_vote":
        res = resolve_vote(room)
        if res["eliminated_id"] is not None:
            room["pending_deaths"].append(res["eliminated_id"])
        room["last_vote_result"] = res
        room["phase"] = "resolution"

    elif cur == "resolution":
        room["pending_deaths"] = []
        winner = check_winner(room)
        if winner:
            room["winner"] = winner
            room["end_reason"] = "elimination"
            room["phase"] = "finished"
            return "finished"
        room["day_number"] += 1
        room["phase"] = "night"
        room["night_actions"] = {}
        room["votes"] = {}

    return room["phase"]


def finish_reason_room_abandoned(room: dict) -> str:
    return "abandoned"


def player_public_view(player: dict, reveal_roles: bool) -> dict:
    """Serialize one player for all viewers. Roles reveal only at game end
    (or death, handled in rooms.serialize)."""
    out = {
        "id": player["id"],
        "name": player["name"],
        "connected": player.get("connected", False),
        "alive": player["alive"],
        "is_host": player.get("is_host", False),
        "death_reason": player.get("death_reason"),
        "died_on": player.get("died_on"),
    }
    if reveal_roles or not player["alive"]:
        out["role"] = player.get("role")
        out["role_info"] = roles.ROLE_INFO.get(player.get("role"), {})
    return out
