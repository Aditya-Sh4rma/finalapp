"""UNO game engine — pure rules, no I/O.

The server is authoritative: every action passes through here for
validation before room state mutates. Cards are compact dicts:
{"c": "r"|"y"|"g"|"b"|"w", "v": "0".."9"|"S"|"R"|"D2"|"W"|"W4"}
"""
import random

from backend.app.utils import ApiError

COLORS = ("r", "y", "g", "b")
COLOR_NAMES = {"r": "Red", "y": "Yellow", "g": "Green", "b": "Blue"}
WILD_VALUES = ("W", "W4")


def build_deck() -> list[dict]:
    deck: list[dict] = []
    for c in COLORS:
        deck.append({"c": c, "v": "0"})
        for n in range(1, 10):
            deck.extend([{"c": c, "v": str(n)}] * 2)
        for v in ("S", "R", "D2"):
            deck.extend([{"c": c, "v": v}] * 2)
    deck.extend([{"c": "w", "v": "W"}] * 4)
    deck.extend([{"c": "w", "v": "W4"}] * 4)
    random.shuffle(deck)
    return deck


def is_wild(card: dict) -> bool:
    return card["c"] == "w"


def playable(card: dict, top: dict, current_color: str) -> bool:
    if card["c"] == "w":
        return True
    return card["c"] == current_color or card["v"] == top["v"]


def playable_indices(hand: list[dict], top: dict, current_color: str) -> list[int]:
    return [i for i, c in enumerate(hand) if playable(c, top, current_color)]


def deal(deck: list[dict], count: int) -> list[dict]:
    """Pop up to `count` cards, reshuffling the discard pile when needed."""
    out = []
    while len(out) < count:
        if not deck:
            raise _EmptyDeck()
        out.append(deck.pop())
    return out


class _EmptyDeck(Exception):
    pass


def reshuffle_from_discard(room: dict) -> None:
    """Move every discard card except the top back into the deck."""
    if len(room["discard"]) <= 1:
        return
    top = room["discard"][-1]
    rest = room["discard"][:-1]
    random.shuffle(rest)
    room["deck"].extend(rest)
    room["discard"] = [top]


def draw_cards(room: dict, seat: int, count: int) -> list[dict]:
    got: list[dict] = []
    for _ in range(count):
        if not room["deck"]:
            reshuffle_from_discard(room)
            if not room["deck"]:
                break  # nothing left to draw (extremely rare)
        got.append(room["deck"].pop())
    room["players"][seat]["hand"].extend(got)
    return got


def first_discard(deck: list[dict]) -> dict:
    """Flip an opening card that is not a wild."""
    for i, card in enumerate(deck):
        if not is_wild(card):
            return deck.pop(i)
    # theoretical only (76 non-wilds); force-replace a wild
    deck.append({"c": "r", "v": "5"})
    return {"c": "r", "v": "5"}


# ---------------------------------------------------------------- actions --

def invalid(code: str, msg: str) -> ApiError:
    return ApiError(400, code, msg)


def validate_play(room, seat: int, card_index: int, chosen_color: str | None):
    players = room["players"]
    hand = players[seat]["hand"]
    if not 0 <= card_index < len(hand):
        raise invalid("INVALID_CARD", "You don't have that card")
    card = hand[card_index]
    if room.get("pending_seat") == seat and card_index != room.get("pending_card_idx"):
        raise invalid("MUST_PLAY_DRAWN", "Play the drawn card or pass")
    if not playable(card, room["discard"][-1], room["current_color"]):
        raise invalid("INVALID_CARD", "That card doesn't match")
    if is_wild(card) and chosen_color not in COLORS:
        raise invalid("CHOOSE_COLOR", "Pick a color for the wild card")
    return card


def apply_play(room, seat: int, card_index: int, chosen_color: str | None) -> dict:
    """Mutate room for a validated play. Returns the played card."""
    card = validate_play(room, seat, card_index, chosen_color)
    players = room["players"]
    del players[seat]["hand"][card_index]
    room["discard"].append(card)
    room["top"] = card
    room["pending_seat"] = None
    room["pending_card_idx"] = None
    room["current_color"] = chosen_color if is_wild(card) else card["c"]

    value = card["v"]
    n = len(players)
    step = 1 if room["direction"] == 1 else -1

    if value == "S":
        room["turn_idx"] = (room["turn_idx"] + 2 * step) % n
    elif value == "R":
        room["direction"] *= -1
        if n == 2:                      # reverse acts as skip in 1v1
            room["turn_idx"] = (room["turn_idx"] + step) % n
        else:
            room["turn_idx"] = (room["turn_idx"] - step) % n
    elif value in ("D2", "W4"):
        draw_n = 2 if value == "D2" else 4
        victim = (room["turn_idx"] + step) % n
        draw_cards(room, victim, draw_n)
        room["fx_seq"] = room.get("fx_seq", 0) + 1
        room["last_effect"] = {
            "seq": room["fx_seq"],
            "type": value, "seat": victim, "amount": draw_n,
            "by": players[seat]["id"],
        }
        room["turn_idx"] = (victim + step) % n
    else:
        room["turn_idx"] = (room["turn_idx"] + step) % n

    room["turn_idx"] %= max(1, len(players))
    return card


def seat_of(room: dict, user_id: int) -> int | None:
    for i, p in enumerate(room["players"]):
        if p["id"] == user_id:
            return i
    return None


def finish(room: dict, winner_id: int | None, reason: str = "win") -> None:
    from backend.app.utils import utcnow
    room["status"] = "finished"
    room["winner_id"] = winner_id
    room["end_reason"] = reason
    room["finished_at"] = utcnow()
