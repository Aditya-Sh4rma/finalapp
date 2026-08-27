from backend.app.config import settings


def allowed_grid_sizes() -> list:
    return list(settings.MINES_GRID_SIZES)


def max_mines_for(grid_size: int) -> int:
    return grid_size * grid_size - 2


def safe_tiles_for(grid_size: int, mines: int) -> int:
    return grid_size * grid_size - mines


def validate_setup(grid_size: int, mines: int, bet: int) -> tuple:
    if grid_size not in settings.MINES_GRID_SIZES:
        return False, "Unsupported grid size"
    n = grid_size * grid_size
    if mines < 1 or mines > n - 2:
        return False, "Invalid mine count"
    if bet < settings.MINES_MIN_BET or bet > settings.MINES_MAX_BET:
        return False, "Bet must be {}-{} coins".format(
            settings.MINES_MIN_BET, settings.MINES_MAX_BET)
    return True, ""


def multiplier_at(grid_size: int, mines: int, reveals: int) -> float:
    n = grid_size * grid_size
    if reveals < 0 or reveals > n - mines:
        return 0.0
    if reveals == 0:
        return 1.0
    m = 1.0
    for i in range(reveals):
        m *= (n - i) / (n - mines - i)
    m *= (1.0 - settings.MINES_HOUSE_EDGE)
    return min(m, settings.MINES_MAX_MULTIPLIER)


def payout_at(bet: int, multiplier: float) -> int:
    return int(bet * multiplier)


def next_multiplier(grid_size: int, mines: int, reveals: int) -> float:
    return multiplier_at(grid_size, mines, reveals + 1)
