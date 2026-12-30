"""
Bookmaker odds: consensus prices, implied chances and blending with our models.

For each event we take the median decimal price across bookmakers (robust to one stale book),
turn prices into chances (1 / odds) and remove the bookmaker margin proportionally so they add
up to 100%. The market is a strong forecaster, so tips combine it with the model:

    combined = weight * market + (1 - weight) * model

The weight is set in the admin console; the console's odds report measures which weight would
have scored best on settled tips, so it can be tuned from real results.
"""
from statistics import median

from . import api_sports

TTL_ODDS = 2 * 60 * 60
ODDS_PATH = {"football": ("/odds", "fixture"), "mma": ("/odds", "fight")}

# Bet names per sport, most preferred first. Two-way markets include overtime.
WINNER_BETS = {
    "football": ["Match Winner"],
    "basketball": ["Home/Away"],
    "american-football": ["Home/Away"],
    "volleyball": ["Home/Away", "Match Winner"],
    "mma": ["Home/Away", "Match Winner", "Winner"],
}
OUTCOME_NAMES = {"home": ("Home", "1"), "draw": ("Draw", "X"), "away": ("Away", "2")}

# Full-game totals market per sport. Football: every goal line we publish. Basketball and American
# football: the bookmakers' main points line for the game (each book's line priced closest to even).
TOTAL_BETS = {"football": "Goals Over/Under", "basketball": "Over/Under", "american-football": "Over/Under"}
FOOTBALL_LINES = (1.5, 2.5, 3.5)


def _over_under(value):
    """("over", 2.5) from "Over 2.5". Half lines only, so a total can never push."""
    parts = str(value).split()
    if len(parts) != 2 or parts[0] not in ("Over", "Under"):
        return None
    try:
        line = float(parts[1])
    except ValueError:
        return None
    return (parts[0].lower(), line) if line % 1 == 0.5 else None


def _main_line(book_lines: list[dict]) -> float | None:
    """The line most books treat as their main one; ties go to the one nearest the books' median."""
    mains = []
    for lines in book_lines:
        both = {ln: sides for ln, sides in lines.items() if {"over", "under"} <= sides.keys()}
        if both:
            mains.append(min(both, key=lambda ln: (abs(both[ln]["over"] - both[ln]["under"]), ln)))
    if not mains:
        return None
    mid = median(mains)
    return max(set(mains), key=lambda ln: (mains.count(ln), -abs(ln - mid)))


def _price(v):
    try:
        p = float(v)
    except (TypeError, ValueError):
        return None
    return p if p > 1.0 else None


def parse(sport: str, response: list) -> dict | None:
    """Consensus odds from an API-Sports odds response for one event."""
    if not response:
        return None
    books = response[0].get("bookmakers") or []
    winner, btts = {}, {}
    totals = {}  # line -> side -> [prices across books]
    book_lines = []  # per book: line -> side -> price
    for book in books:
        bets = {b.get("name"): b.get("values") or [] for b in book.get("bets") or []}
        for name in WINNER_BETS[sport]:
            if name in bets:
                for v in bets[name]:
                    for key, aliases in OUTCOME_NAMES.items():
                        if str(v.get("value")) in aliases and (p := _price(v.get("odd"))):
                            winner.setdefault(key, []).append(p)
                break
        lines = {}
        for v in bets.get(TOTAL_BETS.get(sport), []):
            if (ou := _over_under(v.get("value"))) and (p := _price(v.get("odd"))):
                side, line = ou
                lines.setdefault(line, {})[side] = p
                totals.setdefault(line, {}).setdefault(side, []).append(p)
        book_lines.append(lines)
        if sport == "football":
            for v in bets.get("Both Teams Score", []):
                if v.get("value") in ("Yes", "No") and (p := _price(v.get("odd"))):
                    btts.setdefault(v["value"].lower(), []).append(p)

    needed = ("home", "draw", "away") if sport == "football" else ("home", "away")
    if not all(k in winner for k in needed):
        return None
    out = {
        "bookmakers": len(books),
        "winner": {k: round(median(winner[k]), 3) for k in needed},
    }
    wanted = FOOTBALL_LINES if sport == "football" else [ln for ln in [_main_line(book_lines)] if ln is not None]
    priced = [ln for ln in wanted if {"over", "under"} <= totals.get(ln, {}).keys()]
    if priced:
        out["totals"] = [{"line": ln, "over": round(median(totals[ln]["over"]), 3), "under": round(median(totals[ln]["under"]), 3)} for ln in priced]
    if {"yes", "no"} <= btts.keys():
        out["btts"] = {k: round(median(v), 3) for k, v in btts.items()}
    return out


def fetch(sport: str, event_id: int, fresh: bool = False) -> dict | None:
    """`fresh` skips the cached copy: used close to the start, when prices move most."""
    path, param = ODDS_PATH.get(sport, ("/odds", "game"))
    return parse(sport, api_sports.get(sport, path, {param: event_id}, TTL_ODDS, fresh=fresh))


def implied(prices: dict) -> tuple[dict, float]:
    """Margin-free chances from decimal prices, plus the bookmaker margin (overround)."""
    raw = {k: 1 / v for k, v in prices.items()}
    total = sum(raw.values())
    return {k: v / total for k, v in raw.items()}, total - 1


def blend(model: dict, market: dict, weight: float) -> dict:
    keys = market.keys()
    mixed = {k: weight * market[k] + (1 - weight) * model.get(k, 0.0) for k in keys}
    total = sum(mixed.values())
    return {k: v / total for k, v in mixed.items()}


def market_block(odds: dict) -> dict:
    probs, margin = implied(odds["winner"])
    block = {
        "probabilities": {k: round(v, 4) for k, v in probs.items()},
        "odds": odds["winner"],
        "bookmakers": odds["bookmakers"],
        "margin": round(margin, 4),
    }
    if odds.get("totals"):
        block["totals"] = []
        for t in odds["totals"]:
            prices = {"over": t["over"], "under": t["under"]}
            p, _ = implied(prices)
            block["totals"].append({"line": t["line"], "odds": prices, "probabilities": {k: round(v, 4) for k, v in p.items()}})
    if "btts" in odds:
        p, _ = implied(odds["btts"])
        block["btts"] = {"odds": odds["btts"], "probabilities": {k: round(v, 4) for k, v in p.items()}}
    return block
