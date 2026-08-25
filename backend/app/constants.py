RARITY_MAP = {
    1: {"name": "Common", "emoji": "\U0001F535"},
    2: {"name": "Rare", "emoji": "\U0001F7E0"},
    3: {"name": "Legendary", "emoji": "\U0001F7E1"},
    4: {"name": "Mythic", "emoji": "\U0001F4A0"},
    5: {"name": "Astral", "emoji": "\U0001F30C"},
    6: {"name": "Seraphic", "emoji": "\U0001FA87"},
}

RARITY_WEIGHTS = {1: 100, 2: 50, 3: 25, 4: 12, 5: 5, 6: 2}

# Spin reward stage: nine outcomes, one per wheel segment. Each character
# rarity is its own outcome; probabilities are strongly weighted toward
# low-value rewards and Seraphic is the rarest of all.
SPIN_OUTCOME_WEIGHTS = {
    "common": 38,      # ~38%
    "rare": 18,        # ~18%
    "legendary": 8,    # ~8%
    "mythic": 4,       # ~4%
    "astral": 2,       # ~2%
    "seraphic": 1,     # ~1%  — extremely rare
    "coins_50": 15,    # ~15%
    "coins_100": 9,    # ~9%
    "coins_200": 5,    # ~5%
}
SPIN_COIN_REWARDS = {"coins_50": 50, "coins_100": 100, "coins_200": 200}

RARITY_COLORS = {
    1: "#5B8DEF",
    2: "#FF9E45",
    3: "#FFD166",
    4: "#5EE7F7",
    5: "#B18CFF",
    6: "#FF9ECF",
}


def rarity_name(rarity: int) -> str:
    entry = RARITY_MAP.get(rarity)
    return entry["name"] if entry else "Unknown"


def rarity_emoji(rarity: int) -> str:
    entry = RARITY_MAP.get(rarity)
    return entry["emoji"] if entry else ""


def sell_value_for(rarity: int, base_values: dict, event_multiplier: float, has_event: bool) -> int:
    base = base_values.get(rarity, base_values.get(1, 100))
    value = float(base)
    if has_event:
        value *= event_multiplier
    return max(1, int(round(value)))


NOTIFICATION_TYPES = {
    "auction_outbid",
    "auction_won",
    "auction_sold",
    "auction_ended",
    "buy_now",
    "trade_request",
    "trade_accepted",
    "trade_declined",
    "trade_cancelled",
    "new_message",
}
