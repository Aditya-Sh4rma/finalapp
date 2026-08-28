import random

from backend.app.utils import ApiError

MAFIA = "mafia"
DON = "don"
DETECTIVE = "detective"
DOCTOR = "doctor"
CIVILIAN = "civilian"

MAFIA_TEAM = {MAFIA, DON}
TOWN_TEAM = {DETECTIVE, DOCTOR, CIVILIAN}

ROLES = (MAFIA, DON, DETECTIVE, DOCTOR, CIVILIAN)

ROLE_INFO = {
    MAFIA: {
        "name": "Mafia",
        "emoji": "🔪",
        "team": "mafia",
        "description": "Hunt civilians at night. Blend in during the day.",
    },
    DON: {
        "name": "Don",
        "emoji": "👑",
        "team": "mafia",
        "description": "The mafia boss. Once per game, personally dictate the night's victim.",
    },
    DETECTIVE: {
        "name": "Detective",
        "emoji": "🕵️",
        "team": "town",
        "description": "Investigate one player each night. Learn if they are mafia.",
    },
    DOCTOR: {
        "name": "Doctor",
        "emoji": "🧑‍⚕️",
        "team": "town",
        "description": "Protect one player each night from the mafia kill.",
    },
    CIVILIAN: {
        "name": "Civilian",
        "emoji": "👥",
        "team": "town",
        "description": "No powers. Find the mafia through discussion and voting.",
    },
}


def invalid(code: str, msg: str) -> ApiError:
    return ApiError(400, code, msg)


def mafia_count(player_count: int) -> int:
    """Mafia seats scale with room size (1 for 6, ~4 for 20)."""
    if player_count <= 7:
        return 1
    if player_count <= 12:
        return 2
    if player_count <= 16:
        return 3
    return 4


def assign_roles(player_ids: list[int]) -> dict[int, str]:
    """Shuffle roles across the seat list. Returns user_id -> role."""
    n = len(player_ids)
    pool: list[str] = []
    m = mafia_count(n)
    if m >= 2:
        pool.extend([MAFIA] * (m - 1))
        pool.append(DON)
    else:
        pool.extend([MAFIA] * m)
    if n >= 6:
        pool.append(DETECTIVE)
    if n >= 8:
        pool.append(DOCTOR)
    while len(pool) < n:
        pool.append(CIVILIAN)

    random.shuffle(pool)
    return {pid: role for pid, role in zip(player_ids, pool)}


def is_mafia_side(role: str) -> bool:
    return role in MAFIA_TEAM


def same_team(a: str, b: str) -> bool:
    return is_mafia_side(a) and is_mafia_side(b) \
        or (a in TOWN_TEAM and b in TOWN_TEAM)


def night_actors(role: str) -> bool:
    """Does this role act during the night phase?"""
    return role in (MAFIA, DON, DETECTIVE, DOCTOR)


def validate_night_action(room: dict, user_id: int, target_id: int) -> None:
    player = room["players"].get(user_id)
    if player is None:
        raise invalid("NOT_IN_ROOM", "You are not in this game")
    if not player["alive"]:
        raise invalid("DEAD_NO_ACT", "Dead players cannot act")
    if room["phase"] != "night":
        raise invalid("NOT_NIGHT", "Night actions happen at night")
    if user_id == target_id:
        raise invalid("NO_SELF_TARGET", "You cannot target yourself")
    target = room["players"].get(target_id)
    if target is None:
        raise invalid("INVALID_TARGET", "That player is not in this game")
    if not target["alive"]:
        raise invalid("TARGET_DEAD", "That player is already dead")
    role = player["role"]

    if role in MAFIA_TEAM:
        _validate_mafia_action(room, user_id, target_id)
    elif role == DETECTIVE:
        if room["night_actions"].get("check", {}).get(user_id) is not None:
            raise invalid("ALREADY_ACTED", "You already investigated tonight")
    elif role == DOCTOR:
        if room["night_actions"].get("save", {}).get(user_id) is not None:
            raise invalid("ALREADY_ACTED", "You already saved tonight")
        last = room.get("doctor_last_save")
        if last == target_id:
            raise invalid("NO_REPEAT_SAVE", "Cannot save the same player twice in a row")


def _validate_mafia_action(room: dict, user_id: int, target_id: int) -> None:
    kills = room["night_actions"].get("kill", {})
    if kills.get(user_id) is not None:
        raise invalid("ALREADY_ACTED", "You already chose tonight")
    if not is_mafia_side(room["players"][target_id]["role"]):
        return
    if len(room["players"]) - sum(1 for p in room["players"].values() if p["alive"]) > 0:
        pass
    alive_mafia = [pid for pid, p in room["players"].items() if p["alive"] and is_mafia_side(p["role"])]
    if len(alive_mafia) <= 1:
        raise invalid("NO_ALLY_TARGET", "You cannot target your partner")


def resolve_night(room: dict) -> dict:
    acts = room["night_actions"]
    players = room["players"]

    don_redirect = None
    redirect = acts.get("redirect", {})
    if redirect and not room.get("don_power_used", False):
        don_id = next(iter(redirect))
        don_redirect = redirect[don_id]
        room["don_power_used"] = True

    saved_id = None
    saves = acts.get("save", {})
    if saves:
        doctor_id = next(iter(saves))
        saved_id = saves[doctor_id]

    killed_id = None
    kills = acts.get("kill", {})
    target = None
    if don_redirect is not None:
        target = don_redirect
    elif kills:
        alive_mafia_ids = [
            pid for pid, p in players.items() if p["alive"] and is_mafia_side(p["role"])
        ]
        votes = [kills[pid] for pid in alive_mafia_ids if kills.get(pid) is not None]
        if votes:
            tally: dict[int, int] = {}
            for v in votes:
                tally[v] = tally.get(v, 0) + 1
            top = max(tally.values())
            finalists = [v for v, c in tally.items() if c == top]
            target = random.choice(finalists)

    if target is not None and target != saved_id:
        players[target]["alive"] = False
        players[target]["death_reason"] = "killed"
        players[target]["died_on"] = room["day_number"]
        killed_id = target

    checks = acts.get("check", {})
    if checks:
        det_id = next(iter(checks))
        t = checks[det_id]
        check_result = {
            "you": det_id,
            "target": t,
            "is_mafia": is_mafia_side(players[t]["role"]),
            "night": room["day_number"],
        }
        room.setdefault("detective_history", []).append(check_result)

    return {
        "killed_id": killed_id,
        "saved_id": saved_id,
    }
