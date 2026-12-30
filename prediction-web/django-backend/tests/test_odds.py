from django.test import SimpleTestCase

from sports.services import odds as odds_svc
from sports.services.tips import combine


def book(name, home, draw, away, over=None, under=None):
    bets = [{"name": "Match Winner", "values": [{"value": "Home", "odd": str(home)}, {"value": "Draw", "odd": str(draw)}, {"value": "Away", "odd": str(away)}]}]
    if over:
        bets.append({"name": "Goals Over/Under", "values": [{"value": "Over 2.5", "odd": str(over)}, {"value": "Under 2.5", "odd": str(under)}, {"value": "Over 3.5", "odd": "3.1"}]})
    return {"name": name, "bets": bets}


RESPONSE = [{"bookmakers": [book("A", 2.0, 3.4, 4.0, 1.8, 2.0), book("B", 2.1, 3.3, 3.8, 1.9, 1.95), book("C", 9.9, 3.5, 4.2)]}]
MODEL = {
    "probabilities": {"home": 0.40, "draw": 0.25, "away": 0.35},
    "pick": {"market": "1x2", "outcome": "home", "probability": 0.40},
    "predictedScore": {"home": 1, "away": 0},
    "markets": [{"key": "total", "line": 2.5, "unit": "goals", "outcome": "under", "probability": 0.55}],
    "confidence": "low", "details": {}, "inputs": {"home": {"games": 20}, "away": {"games": 20}},
}


class OddsTests(SimpleTestCase):
    def test_parse_uses_median_and_ignores_other_lines(self):
        o = odds_svc.parse("football", RESPONSE)
        self.assertEqual(o["bookmakers"], 3)
        self.assertEqual(o["winner"], {"home": 2.1, "draw": 3.4, "away": 4.0})  # median ignores book C's stale 9.9
        # 3.5 has only an "over" price, so only 2.5 is published
        self.assertEqual(o["totals"], [{"line": 2.5, "over": 1.85, "under": 1.975}])
        self.assertNotIn("btts", o)

    def test_two_way_sports_and_missing_markets(self):
        resp = [{"bookmakers": [{"bets": [{"name": "Home/Away", "values": [{"value": "Home", "odd": "1.5"}, {"value": "Away", "odd": "2.6"}]}]}]}]
        self.assertEqual(odds_svc.parse("basketball", resp)["winner"], {"home": 1.5, "away": 2.6})
        self.assertIsNone(odds_svc.parse("football", resp))
        self.assertIsNone(odds_svc.parse("football", []))

    def test_implied_removes_margin(self):
        probs, margin = odds_svc.implied({"home": 1.9, "away": 1.9})
        self.assertAlmostEqual(probs["home"], 0.5)
        self.assertAlmostEqual(margin, 2 / 1.9 - 1)

    def test_market_only_tip(self):
        p = combine("football", None, odds_svc.parse("football", RESPONSE))
        self.assertEqual(p["source"], "market")
        self.assertEqual(p["pick"]["outcome"], "home")
        self.assertEqual(p["pick"]["odds"], 2.1)
        self.assertAlmostEqual(sum(p["probabilities"].values()), 1, places=3)
        self.assertIsNone(p["predictedScore"])
        self.assertEqual(p["markets"][0]["key"], "total")

    def test_blend_and_value(self):
        o = odds_svc.parse("football", RESPONSE)
        market = odds_svc.market_block(o)["probabilities"]
        p = combine("football", MODEL, o, weight=0.5, value_edge=0.03)
        self.assertEqual(p["source"], "blend")
        for k in ("home", "draw", "away"):
            self.assertAlmostEqual(p["probabilities"][k], (MODEL["probabilities"][k] + market[k]) / 2, places=3)
        self.assertEqual(p["model"]["probabilities"], MODEL["probabilities"])
        # model 35% away vs market ~25%: flagged as value at the away price
        self.assertEqual(p["value"]["outcome"], "away")
        self.assertEqual(p["value"]["odds"], 4.0)
        self.assertIsNone(combine("football", MODEL, o, weight=0.5, value_edge=0.2)["value"])

    def test_model_only_is_unchanged(self):
        p = combine("football", MODEL, None)
        self.assertEqual(p["source"], "model")
        self.assertEqual(p["probabilities"], MODEL["probabilities"])
        self.assertEqual(p["predictedScore"], {"home": 1, "away": 0})
        self.assertNotIn("odds", p["pick"])


def ou(line, over, under):
    return [{"value": f"Over {line}", "odd": str(over)}, {"value": f"Under {line}", "odd": str(under)}]


def points_book(*lines):
    values = [v for ln in lines for v in ou(*ln)]
    return {"bets": [{"name": "Home/Away", "values": [{"value": "Home", "odd": "1.6"}, {"value": "Away", "odd": "2.4"}]},
                     {"name": "Over/Under", "values": values}]}


POINTS_MODEL = {
    "probabilities": {"home": 0.62, "away": 0.38},
    "pick": {"market": "winner", "outcome": "home", "probability": 0.62},
    "predictedScore": {"home": 115, "away": 110},
    "markets": [{"key": "total", "line": 221.5, "unit": "points", "main": True, "outcome": "over", "probability": 0.6}],
    "confidence": "low", "details": {"expectedTotal": 225.0, "totalSd": 18.0}, "inputs": {"home": {"games": 30}, "away": {"games": 30}},
}


class TotalsTests(SimpleTestCase):
    def test_football_publishes_every_priced_goal_line(self):
        bets = {"name": "Goals Over/Under", "values": ou(1.5, 1.3, 3.4) + ou(2.5, 1.9, 1.9) + ou(3.5, 3.0, 1.38) + ou(2, 1.5, 2.5)}
        resp = [{"bookmakers": [{"bets": [RESPONSE[0]["bookmakers"][0]["bets"][0], bets]}]}]
        o = odds_svc.parse("football", resp)
        self.assertEqual([t["line"] for t in o["totals"]], [1.5, 2.5, 3.5])  # whole line 2 ignored: it can push

        model = {**MODEL, "markets": [
            {"key": "total", "line": 1.5, "unit": "goals", "outcome": "over", "probability": 0.8},
            {"key": "total", "line": 2.5, "unit": "goals", "outcome": "under", "probability": 0.55},
            {"key": "total", "line": 3.5, "unit": "goals", "outcome": "under", "probability": 0.75},
            {"key": "btts", "outcome": "no", "probability": 0.52},
        ]}
        p = combine("football", model, o, weight=0.5)
        totals = [m for m in p["markets"] if m["key"] == "total"]
        self.assertEqual([(m["line"], m["outcome"], m["main"]) for m in totals], [(1.5, "over", False), (2.5, "under", True), (3.5, "under", False)])
        self.assertEqual(totals[0]["odds"], 1.3)
        # blended: half the model's 80% and half the bookmakers' ~72%
        market_over = (1 / 1.3) / (1 / 1.3 + 1 / 3.4)
        self.assertAlmostEqual(totals[0]["probability"], (0.8 + market_over) / 2, places=3)

    def test_points_main_line_is_the_one_most_books_price_near_even(self):
        books = [
            points_book((224.5, 1.91, 1.91), (230.5, 2.6, 1.5)),
            points_book((224.5, 1.87, 1.95), (219.5, 1.5, 2.6)),
            points_book((225.5, 1.95, 1.87)),
        ]
        o = odds_svc.parse("basketball", [{"bookmakers": books}])
        self.assertEqual(o["totals"], [{"line": 224.5, "over": 1.89, "under": 1.93}])

    def test_points_total_priced_by_model_at_the_bookmaker_line(self):
        o = odds_svc.parse("basketball", [{"bookmakers": [points_book((231.5, 1.9, 1.9))]}])
        p = combine("basketball", POINTS_MODEL, o, weight=0.0)  # model only, but at the bookmaker line
        (m,) = p["markets"]
        self.assertEqual((m["line"], m["unit"], m["main"], m["odds"]), (231.5, "points", True, 1.9))
        # expected 225 with sd 18: 231.5 is 0.36 sd above, so under ≈ 64%
        self.assertEqual(m["outcome"], "under")
        self.assertAlmostEqual(m["probability"], 0.6406, places=3)

    def test_points_without_odds_keeps_the_league_line(self):
        p = combine("basketball", POINTS_MODEL, None)
        self.assertEqual(p["markets"], POINTS_MODEL["markets"])
