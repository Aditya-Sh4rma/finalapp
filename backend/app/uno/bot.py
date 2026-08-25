"""UNO bot — plain game logic, no external AI.

Priority order per spec: win now > unload strong action cards > strategic
wilds > pick best color > dump safe card > draw. Deliberately beatable.
"""
import random

from backend.app.uno import engine


def choose_color(hand: list[dict]) -> str:
    counts = {c: 0 for c in engine.COLORS}
    for card in hand:
        if card["c"] in counts:
            counts[card["c"]] += 1
    best = max(counts, key=lambda c: counts[c])
    if counts[best] == 0:
        return random.choice(engine.COLORS)
    return best


def _sort_key(card):
    order = {"W4": 1, "D2": 2, "S": 3, "R": 3, "W": 4}
    return order.get(card["v"], 5)   # numbers last (keep flexibility)


def take_turn(room, seat: int) -> None:
    """Play the bot's entire turn in place (may draw then pass)."""
    players = room["players"]
    hand = players[seat]["hand"]
    top = room["discard"][-1]

    options = engine.playable_indices(hand, top, room["current_color"])

    if not options:
        drawn = engine.draw_cards(room, seat, 1)
        if drawn and engine.playable(drawn[0], top, room["current_color"]):
            idx = len(hand) - 1
            card = hand[idx]
            color = choose_color(hand) if engine.is_wild(card) else None
            engine.apply_play(room, seat, idx, color)
        else:
            _advance(room, seat)
        return

    # 1) winning move
    for i in options:
        if len(hand) == 1 or (len(hand) == 2 and hand[i] == hand[-1]):
            card = hand[i]
            color = choose_color([c for j, c in enumerate(hand) if j != i]) \
                if engine.is_wild(card) else None
            engine.apply_play(room, seat, i, color)
            return

    # 2/3) strongest action first (W4 > D2 > S/R), then wild, then number —
    # but never burn a W4 when a normal card keeps pressure anyway.
    options.sort(key=lambda i: _sort_key(hand[i]))
    pick = options[0]
    card = hand[pick]
    color = None
    if engine.is_wild(card):
        rest = [c for j, c in enumerate(hand) if j != pick]
        color = choose_color(rest)
    engine.apply_play(room, seat, pick, color)


def _advance(room, seat: int) -> None:
    step = 1 if room["direction"] == 1 else -1
    room["turn_idx"] = (room["turn_idx"] + step) % max(1, len(room["players"]))
