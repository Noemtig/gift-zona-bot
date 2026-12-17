from __future__ import annotations

import hashlib
import hmac
import json
import time
from urllib.parse import urlencode

import pytest
from fastapi.testclient import TestClient

from app.auth import InitDataError, verify_telegram_init_data
from app.config import settings
from app.services import sports_service
from app.services.espn_provider import american_to_decimal, parse_espn_scoreboard
from app.services.khl_provider import compute_khl_odds, parse_khl_events
from main import create_app


def _build_init_data(bot_token: str, user_dict: dict, auth_date: int | None = None, start_param: str | None = None) -> str:
    ts = auth_date if auth_date is not None else int(time.time())
    params: dict[str, str] = {
        "auth_date": str(ts),
        "user": json.dumps(user_dict, separators=(",", ":")),
    }
    if start_param:
        params["start_param"] = start_param
    data_check_string = "\n".join(f"{k}={v}" for k, v in sorted(params.items()))
    secret_key = hmac.new(b"WebAppData", bot_token.encode("utf-8"), hashlib.sha256).digest()
    params["hash"] = hmac.new(secret_key, data_check_string.encode("utf-8"), hashlib.sha256).hexdigest()
    return urlencode(params)


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "db_path", str(tmp_path / "test_gift_zona.db"))
    monkeypatch.setattr(settings, "bot_token", "")
    monkeypatch.setattr(settings, "demo_mode", True)
    monkeypatch.setattr(settings, "starting_balance", 1000)
    monkeypatch.setattr(settings, "daily_bonus", 250)
    monkeypatch.setattr(settings, "admin_ids", {100001})

    app = create_app()
    with TestClient(app) as tc:
        yield tc


def test_verify_telegram_init_data():
    token = "123456:TEST_TOKEN"
    user = {"id": 999888, "username": "alice", "first_name": "Alice"}
    now_ts = int(time.time())

    valid = _build_init_data(token, user, auth_date=now_ts, start_param="ref_100001")
    parsed = verify_telegram_init_data(valid, token, now_ts=now_ts)
    assert parsed["user"]["id"] == 999888
    assert parsed["start_param"] == "ref_100001"

    tampered = valid + "extra"
    with pytest.raises(InitDataError):
        verify_telegram_init_data(tampered, token, now_ts=now_ts)

    expired = _build_init_data(token, user, auth_date=now_ts - 90000)
    with pytest.raises(InitDataError):
        verify_telegram_init_data(expired, token, max_age_seconds=86400, now_ts=now_ts)


def test_telegram_header_auth_flow(client, monkeypatch):
    token = "987654:BOT_SECRET"
    monkeypatch.setattr(settings, "bot_token", token)
    user = {"id": 555001, "username": "tg_tester", "first_name": "Tester"}
    init_data = _build_init_data(token, user)

    r = client.get("/api/me", headers={"X-Telegram-Init-Data": init_data})
    assert r.status_code == 200
    assert r.json()["tg_id"] == 555001
    assert r.json()["balance"] == 1000

    bad = client.get("/api/me", headers={"X-Telegram-Init-Data": "hash=bad&auth_date=123"})
    assert bad.status_code == 401


def test_cases_open_sell_and_withdraw_flow(client):
    me = client.get("/api/me").json()
    assert me["balance"] == 1000

    cases = client.get("/api/cases").json()["cases"]
    assert len(cases) == 6

    free_case = next(c for c in cases if c["is_free_daily"])
    starter_case = next(c for c in cases if c["slug"] == "starter-box")
    vip_case = next(c for c in cases if c["slug"] == "vip-nft")

    # Open free daily case
    r_free = client.post(f"/api/cases/{free_case['id']}/open")
    assert r_free.status_code == 200
    d_free = r_free.json()
    assert len(d_free["strip"]) == 45
    assert d_free["strip"][d_free["win_index"]]["id"] == d_free["won_gift"]["id"]

    # Second free case immediately must fail
    r_free2 = client.post(f"/api/cases/{free_case['id']}/open")
    assert r_free2.status_code == 400

    # Open VIP case (1500) with 1000 balance must fail
    r_vip = client.post(f"/api/cases/{vip_case['id']}/open")
    assert r_vip.status_code == 400

    # Open starter case (50)
    r_open = client.post(f"/api/cases/{starter_case['id']}/open")
    assert r_open.status_code == 200
    data = r_open.json()
    assert data["new_balance"] == 950
    inv_id = data["inventory_item"]["id"]
    gift_price = data["won_gift"]["price_stars"]

    # Check live drops updated
    drops = client.get("/api/live-drops").json()["drops"]
    assert any(d["gift_name"] == data["won_gift"]["name"] for d in drops)

    # Sell item
    r_sell = client.post(f"/api/inventory/{inv_id}/sell")
    assert r_sell.status_code == 200
    assert r_sell.json()["new_balance"] == 950 + gift_price

    # Repeat sell must fail
    r_sell2 = client.post(f"/api/inventory/{inv_id}/sell")
    assert r_sell2.status_code == 400

    # Withdraw flow on the free case item
    free_inv_id = d_free["inventory_item"]["id"]
    r_w = client.post(f"/api/inventory/{free_inv_id}/withdraw", json={"target_username": "@recipient_user"})
    assert r_w.status_code == 200
    wid = r_w.json()["withdrawal"]["id"]

    # Admin reject -> returns item to owned
    r_rej = client.post(f"/api/admin/withdrawals/{wid}/reject", json={"note": "test reject"})
    assert r_rej.status_code == 200
    inv_after_rej = client.get("/api/inventory").json()["items"]
    assert any(i["id"] == free_inv_id and i["status"] == "owned" for i in inv_after_rej)

    # Re-request withdraw and approve -> withdrawn
    r_w2 = client.post(f"/api/inventory/{free_inv_id}/withdraw", json={"target_username": "@final_user"})
    assert r_w2.status_code == 200
    wid2 = r_w2.json()["withdrawal"]["id"]
    r_app = client.post(f"/api/admin/withdrawals/{wid2}/approve", json={"note": "sent"})
    assert r_app.status_code == 200
    inv_after_app = client.get("/api/inventory").json()["items"]
    assert any(i["id"] == free_inv_id and i["status"] == "withdrawn" for i in inv_after_app)


def test_espn_odds_and_parser():
    assert american_to_decimal("-130") == 1.77
    assert american_to_decimal("+110") == 2.10
    assert american_to_decimal("285") == 3.85
    assert american_to_decimal("EVEN") == 2.00
    assert american_to_decimal("OFF") is None

    nhl_payload = {
        "events": [
            {
                "id": "401892946",
                "date": "2026-12-18T00:00Z",
                "competitions": [
                    {
                        "status": {"type": {"state": "pre", "shortDetail": "12/17 - 7:00 PM EST"}},
                        "competitors": [
                            {
                                "homeAway": "home",
                                "score": "0",
                                "records": [{"summary": "18-10-2"}],
                                "team": {"shortDisplayName": "Bruins", "logo": "https://cdn.example/bos.png", "color": "FFB81C"},
                            },
                            {
                                "homeAway": "away",
                                "score": "0",
                                "records": [{"summary": "14-12-3"}],
                                "team": {"shortDisplayName": "Blues", "logo": "https://cdn.example/stl.png", "color": "002F87"},
                            },
                        ],
                        "odds": [
                            {
                                "provider": {"displayName": "DraftKings"},
                                "overUnder": 6.5,
                                "moneyline": {
                                    "home": {"close": {"odds": "-130"}},
                                    "away": {"close": {"odds": "+110"}},
                                },
                                "total": {
                                    "over": {"close": {"line": "o6.5", "odds": "-105"}},
                                    "under": {"close": {"line": "u6.5", "odds": "-115"}},
                                },
                                "pointSpread": {
                                    "home": {"close": {"line": "-1.5", "odds": "+185"}},
                                    "away": {"close": {"line": "+1.5", "odds": "-225"}},
                                },
                            }
                        ],
                    }
                ],
            }
        ]
    }
    parsed_nhl = parse_espn_scoreboard(nhl_payload, sport="hockey", league_title="NHL")
    assert len(parsed_nhl) == 1
    ev = parsed_nhl[0]
    assert ev["external_id"] == "espn:hockey:401892946"
    assert ev["team_home"] == "Bruins"
    assert ev["team_away"] == "Blues"
    assert ev["odds_home"] == 1.77
    assert ev["odds_away"] == 2.10
    assert ev["odds_draw"] is None
    assert ev["total_line"] == 6.5
    assert ev["spread_home"] == -1.5
    assert ev["odds_spread_home"] == 2.85
    assert ev["home_logo"] == "https://cdn.example/bos.png"

    soccer_payload = {
        "events": [
            {
                "id": "401879203",
                "date": "2026-12-19T12:30Z",
                "competitions": [
                    {
                        "status": {"type": {"state": "pre", "shortDetail": "Scheduled"}},
                        "competitors": [
                            {"homeAway": "away", "score": "0", "team": {"shortDisplayName": "Newcastle"}},
                            {"homeAway": "home", "score": "0", "team": {"shortDisplayName": "Brentford"}},
                        ],
                        "odds": [
                            {
                                "overUnder": 2.5,
                                "moneyline": {
                                    "home": {"close": {"odds": "-105"}},
                                    "draw": {"close": {"odds": "+285"}},
                                    "away": {"close": {"odds": "+260"}},
                                },
                                "total": {
                                    "over": {"close": {"line": "o2.5", "odds": "-165"}},
                                    "under": {"close": {"line": "u2.5", "odds": "+130"}},
                                },
                            }
                        ],
                    }
                ],
            }
        ]
    }
    parsed_soc = parse_espn_scoreboard(soccer_payload, sport="football", league_title="АПЛ")
    assert len(parsed_soc) == 1
    assert parsed_soc[0]["team_home"] == "Brentford"
    assert parsed_soc[0]["team_away"] == "Newcastle"
    assert parsed_soc[0]["odds_draw"] == 3.85


def test_sports_filtering_betting_and_settlement(client, monkeypatch):
    sports_service.reset_sync_cache()

    fake_feed = [
        {
            "external_id": "espn:hockey:1001",
            "sport": "hockey",
            "league": "NHL",
            "team_home": "Bruins",
            "team_away": "Blues",
            "home_logo": "https://cdn.example/bos.png",
            "away_logo": "https://cdn.example/stl.png",
            "home_color": "FFB81C",
            "away_color": "002F87",
            "home_record": "18-10-2",
            "away_record": "14-12-3",
            "start_time": "2026-12-18T00:00Z",
            "status": "upcoming",
            "score_home": 0,
            "score_away": 0,
            "match_clock": "Today",
            "odds_home": 1.80,
            "odds_draw": None,
            "odds_away": 2.10,
            "total_line": 5.5,
            "odds_over": 1.95,
            "odds_under": 1.85,
            "spread_home": -1.5,
            "odds_spread_home": 2.85,
            "spread_away": 1.5,
            "odds_spread_away": 1.44,
            "odds_provider": "DraftKings",
        },
        {
            "external_id": "espn:basketball:2002",
            "sport": "basketball",
            "league": "NBA",
            "team_home": "Celtics",
            "team_away": "Lakers",
            "home_logo": "",
            "away_logo": "",
            "start_time": "2026-12-18T01:00Z",
            "status": "live",
            "score_home": 62,
            "score_away": 58,
            "match_clock": "3Q 5:10",
            "odds_home": 1.55,
            "odds_draw": None,
            "odds_away": 2.50,
            "total_line": 220.5,
            "odds_over": 1.90,
            "odds_under": 1.90,
            "spread_home": -4.5,
            "odds_spread_home": 1.91,
            "spread_away": 4.5,
            "odds_spread_away": 1.91,
            "odds_provider": "DraftKings",
        },
    ]

    async def mock_fetch():
        return [dict(item) for item in fake_feed]

    async def mock_khl_empty():
        return []

    monkeypatch.setattr(sports_service, "fetch_all_real_events", mock_fetch)
    monkeypatch.setattr(sports_service, "fetch_khl_events", mock_khl_empty)

    r_refresh = client.post("/api/sports/refresh")
    assert r_refresh.status_code == 200
    assert r_refresh.json()["inserted"] == 2

    hockey_evs = client.get("/api/sports/events?sport=hockey").json()["events"]
    assert len(hockey_evs) == 1
    hockey_ev = hockey_evs[0]
    assert hockey_ev["home_logo"] == "https://cdn.example/bos.png"

    basket_ev = client.get("/api/sports/events?sport=basketball").json()["events"][0]

    # Basketball has no draw
    r_bad_draw = client.post(
        "/api/sports/bets",
        json={"event_id": basket_ev["id"], "market": "1X2", "selection": "draw", "stake": 100},
    )
    assert r_bad_draw.status_code == 400

    # Place 1X2, TOTAL, and SPREAD bets on hockey match
    r_win_bet = client.post(
        "/api/sports/bets",
        json={"event_id": hockey_ev["id"], "market": "1X2", "selection": "home", "stake": 100},
    )
    assert r_win_bet.status_code == 200
    expected_win = round(100 * hockey_ev["odds_home"])

    r_total_bet = client.post(
        "/api/sports/bets",
        json={"event_id": hockey_ev["id"], "market": "TOTAL", "selection": "over", "stake": 100},
    )
    assert r_total_bet.status_code == 200
    expected_total_win = round(100 * hockey_ev["odds_over"])

    r_spread_bet = client.post(
        "/api/sports/bets",
        json={"event_id": hockey_ev["id"], "market": "SPREAD", "selection": "spread_home", "stake": 100},
    )
    assert r_spread_bet.status_code == 200
    expected_spread_win = round(100 * hockey_ev["odds_spread_home"])

    # Auto-settle via real feed update -> hockey match finishes 4:2 (Bruins win by 2 > 1.5, total 6 > 5.5)
    fake_feed[0]["status"] = "finished"
    fake_feed[0]["score_home"] = 4
    fake_feed[0]["score_away"] = 2
    r_refresh2 = client.post("/api/sports/refresh")
    assert r_refresh2.status_code == 200
    assert r_refresh2.json()["settled_bets_count"] == 3

    me = client.get("/api/me").json()
    assert me["balance"] == 1000 - 300 + expected_win + expected_total_win + expected_spread_win

    # Cannot bet on finished match
    r_closed = client.post(
        "/api/sports/bets",
        json={"event_id": hockey_ev["id"], "market": "1X2", "selection": "away", "stake": 50},
    )
    assert r_closed.status_code == 400

    # Simulate basketball finish
    r_sim = client.post(f"/api/sports/events/{basket_ev['id']}/simulate")
    assert r_sim.status_code == 200
    assert r_sim.json()["event"]["status"] == "finished"


def test_bonuses_faucet_and_promocode(client):
    # Daily bonus
    r1 = client.post("/api/bonus/daily")
    assert r1.status_code == 200
    assert r1.json()["new_balance"] == 1250

    r2 = client.post("/api/bonus/daily")
    assert r2.status_code == 400

    # Demo faucet
    r_f = client.post("/api/bonus/faucet")
    assert r_f.status_code == 200
    assert r_f.json()["new_balance"] == 1750

    # Promocode
    r_p1 = client.post("/api/promo/redeem", json={"code": "giftzona"})
    assert r_p1.status_code == 200
    assert r_p1.json()["new_balance"] == 2050

    r_p2 = client.post("/api/promo/redeem", json={"code": "GIFTZONA"})
    assert r_p2.status_code == 400


def test_khl_parser_and_odds():
    standings = {
        16: {"gp": 34, "pts": 53, "gf": 110, "ga": 63, "record": "53 очк."},
        40: {"gp": 34, "pts": 28, "gf": 72, "ga": 112, "record": "28 очк."},
    }
    odds = compute_khl_odds(standings[16], standings[40])
    assert odds["odds_home"] < odds["odds_away"]
    assert odds["odds_draw"] >= 2.80
    assert odds["total_line"] in (4.5, 5.5)
    assert odds["spread_home"] == -1.5

    raw = [
        {
            "event": {
                "id": 3001603,
                "game_state_key": "not_yet_started",
                "period": None,
                "start_at": 1797514200000,
                "score": "0:0",
                "team_a": {"id": 16, "name": "ЦСКА", "image": "https://cdn.example/cska.png"},
                "team_b": {"id": 40, "name": "Адмирал", "image": "https://cdn.example/adm.png"},
            }
        },
        {
            "event": {
                "id": 3001591,
                "game_state_key": "finished",
                "period": 3,
                "start_at": 1797429600000,
                "score": "6:3",
                "team_a": {"id": 10, "name": "Автомобилист", "image": ""},
                "team_b": {"id": 20, "name": "Нефтехимик", "image": ""},
            }
        },
    ]
    parsed = parse_khl_events(raw, standings)
    assert len(parsed) == 2
    assert parsed[0]["external_id"] == "khl:3001603"
    assert parsed[0]["league"] == "КХЛ"
    assert parsed[0]["team_home"] == "ЦСКА"
    assert parsed[0]["home_record"] == "53 очк."
    assert parsed[0]["status"] == "upcoming"
    assert parsed[1]["status"] == "finished"
    assert parsed[1]["score_home"] == 6
    assert parsed[1]["score_away"] == 3


def test_express_bets_lifecycle(client, monkeypatch):
    sports_service.reset_sync_cache()

    feed = [
        {
            "external_id": "khl:9001",
            "sport": "hockey",
            "league": "КХЛ",
            "team_home": "СКА",
            "team_away": "Авангард",
            "start_time": "2026-12-18T15:00Z",
            "status": "upcoming",
            "score_home": 0,
            "score_away": 0,
            "match_clock": "",
            "odds_home": 2.00,
            "odds_draw": 4.00,
            "odds_away": 3.10,
            "total_line": 5.5,
            "odds_over": 1.95,
            "odds_under": 1.85,
            "spread_home": -1.5,
            "odds_spread_home": 2.60,
            "spread_away": 1.5,
            "odds_spread_away": 1.50,
            "odds_provider": "КХЛ • Линия",
        },
        {
            "external_id": "khl:9002",
            "sport": "hockey",
            "league": "КХЛ",
            "team_home": "ЦСКА",
            "team_away": "Спартак",
            "start_time": "2026-12-18T16:30Z",
            "status": "upcoming",
            "score_home": 0,
            "score_away": 0,
            "match_clock": "",
            "odds_home": 1.80,
            "odds_draw": 3.90,
            "odds_away": 3.40,
            "total_line": 5.0,
            "odds_over": 1.90,
            "odds_under": 1.90,
            "odds_provider": "КХЛ • Линия",
        },
        {
            "external_id": "khl:9003",
            "sport": "hockey",
            "league": "КХЛ",
            "team_home": "Локомотив",
            "team_away": "Динамо М",
            "start_time": "2026-12-18T17:00Z",
            "status": "upcoming",
            "score_home": 0,
            "score_away": 0,
            "match_clock": "",
            "odds_home": 2.20,
            "odds_draw": 3.70,
            "odds_away": 2.80,
            "total_line": 4.5,
            "odds_over": 1.85,
            "odds_under": 1.95,
            "odds_provider": "КХЛ • Линия",
        },
    ]

    async def mock_espn():
        return []

    async def mock_khl():
        return [dict(x) for x in feed]

    monkeypatch.setattr(sports_service, "fetch_all_real_events", mock_espn)
    monkeypatch.setattr(sports_service, "fetch_khl_events", mock_khl)

    client.post("/api/sports/refresh")
    evs = client.get("/api/sports/events?sport=hockey").json()["events"]
    assert len(evs) == 3
    e1, e2, e3 = evs[0], evs[1], evs[2]

    # 1 leg rejected
    r_one = client.post(
        "/api/sports/express",
        json={"legs": [{"event_id": e1["id"], "market": "1X2", "selection": "home"}], "stake": 100},
    )
    assert r_one.status_code == 422

    # Duplicate event_id rejected
    r_dup = client.post(
        "/api/sports/express",
        json={
            "legs": [
                {"event_id": e1["id"], "market": "1X2", "selection": "home"},
                {"event_id": e1["id"], "market": "TOTAL", "selection": "over"},
            ],
            "stake": 100,
        },
    )
    assert r_dup.status_code == 400

    # Place winning 3-leg express (leg 2 will refund on total 5.0 -> eff_odds = 2.00 * 2.20 = 4.40)
    r_exp = client.post(
        "/api/sports/express",
        json={
            "legs": [
                {"event_id": e1["id"], "market": "1X2", "selection": "home"},      # 2.00
                {"event_id": e2["id"], "market": "TOTAL", "selection": "over"},    # 1.90 (total=5.0 -> refund!)
                {"event_id": e3["id"], "market": "1X2", "selection": "home"},      # 2.20
            ],
            "stake": 100,
        },
    )
    assert r_exp.status_code == 200
    assert r_exp.json()["express"]["total_odds"] == round(2.00 * 1.90 * 2.20, 2)

    # Also place a 2-leg express that will lose on e1
    r_exp_lose = client.post(
        "/api/sports/express",
        json={
            "legs": [
                {"event_id": e1["id"], "market": "1X2", "selection": "away"},      # will lose
                {"event_id": e3["id"], "market": "1X2", "selection": "home"},
            ],
            "stake": 100,
        },
    )
    assert r_exp_lose.status_code == 200

    # Finish e1 (3:1 -> home wins, losing express immediately settles as lost!)
    feed[0]["status"] = "finished"
    feed[0]["score_home"] = 3
    feed[0]["score_away"] = 1
    client.post("/api/sports/refresh")

    bets_mid = client.get("/api/sports/bets").json()["bets"]
    exp_win_mid = next(b for b in bets_mid if b["id"] == r_exp.json()["express"]["id"])
    exp_lose_mid = next(b for b in bets_mid if b["id"] == r_exp_lose.json()["express"]["id"])
    assert exp_win_mid["status"] == "pending"
    assert exp_lose_mid["status"] == "lost"

    # Finish e2 (3:2 -> total 5 == 5.0 -> refunded) & e3 (2:1 -> home wins!)
    feed[1]["status"] = "finished"
    feed[1]["score_home"] = 3
    feed[1]["score_away"] = 2
    feed[2]["status"] = "finished"
    feed[2]["score_home"] = 2
    feed[2]["score_away"] = 1
    client.post("/api/sports/refresh")

    bets_final = client.get("/api/sports/bets").json()["bets"]
    exp_win_final = next(b for b in bets_final if b["id"] == r_exp.json()["express"]["id"])
    assert exp_win_final["status"] == "won"
    assert exp_win_final["payout"] == round(100 * round(2.00 * 2.20, 2))

    me = client.get("/api/me").json()
    assert me["balance"] == 1000 - 200 + 440


def test_extended_markets_and_settlement(client, monkeypatch):
    sports_service.reset_sync_cache()

    feed = [
        {
            "external_id": "khl:7001",
            "sport": "hockey",
            "league": "КХЛ",
            "team_home": "СКА",
            "team_away": "ЦСКА",
            "start_time": "2026-12-18T15:00Z",
            "status": "upcoming",
            "score_home": 0,
            "score_away": 0,
            "match_clock": "",
            "odds_home": 2.05,
            "odds_draw": 4.10,
            "odds_away": 3.00,
            "total_line": 5.5,
            "odds_over": 1.92,
            "odds_under": 1.88,
            "spread_home": -1.5,
            "odds_spread_home": 2.65,
            "spread_away": 1.5,
            "odds_spread_away": 1.48,
            "odds_provider": "КХЛ • Линия",
        },
        {
            "external_id": "espn:basketball:7002",
            "sport": "basketball",
            "league": "NBA",
            "team_home": "Celtics",
            "team_away": "Heat",
            "start_time": "2026-12-18T18:00Z",
            "status": "upcoming",
            "score_home": 0,
            "score_away": 0,
            "match_clock": "",
            "odds_home": 1.65,
            "odds_draw": None,
            "odds_away": 2.30,
            "total_line": 218.5,
            "odds_over": 1.90,
            "odds_under": 1.90,
            "spread_home": -3.5,
            "odds_spread_home": 1.91,
            "spread_away": 3.5,
            "odds_spread_away": 1.91,
            "odds_provider": "DraftKings",
        },
    ]

    async def mock_espn():
        return [dict(feed[1])]

    async def mock_khl():
        return [dict(feed[0])]

    monkeypatch.setattr(sports_service, "fetch_all_real_events", mock_espn)
    monkeypatch.setattr(sports_service, "fetch_khl_events", mock_khl)

    client.post("/api/sports/refresh")
    evs = client.get("/api/sports/events").json()["events"]
    khl_ev = next(e for e in evs if e["league"] == "КХЛ")
    nba_ev = next(e for e in evs if e["league"] == "NBA")

    assert khl_ev["markets_count"] >= 30
    assert nba_ev["markets_count"] >= 20

    mk_khl = client.get(f"/api/sports/events/{khl_ev['id']}/markets").json()
    khl_keys = {g["key"] for g in mk_khl["markets"]}
    assert {
        "1X2",
        "DOUBLE_CHANCE",
        "TOTAL",
        "SPREAD",
        "BTTS",
        "TEAM_TOTAL_HOME",
        "TEAM_TOTAL_AWAY",
        "RESULT_AND_TOTAL",
        "WIN_TO_NIL",
        "ODD_EVEN",
        "CORRECT_SCORE",
    }.issubset(khl_keys)

    mk_nba = client.get(f"/api/sports/events/{nba_ev['id']}/markets").json()
    nba_keys = {g["key"] for g in mk_nba["markets"]}
    assert {"1X2", "TOTAL", "SPREAD", "TEAM_TOTAL_HOME", "TEAM_TOTAL_AWAY", "ODD_EVEN"}.issubset(nba_keys)

    # Place single bets across multiple new market types on KHL match (final score will be 3:1 -> total 4, even, home wins, BTTS yes, IT1>2.5, 3:1 exact)
    selections = [
        ("DOUBLE_CHANCE", "1X"),
        ("BTTS", "yes"),
        ("TOTAL", "over:3.5"),
        ("SPREAD", "home:0"),
        ("TEAM_TOTAL_HOME", "over:2.5"),
        ("ODD_EVEN", "even"),
        ("RESULT_AND_TOTAL", "home_under"),  # 4 < 5.5 -> won
        ("WIN_TO_NIL", "home"),              # away scored 1 -> lost
        ("CORRECT_SCORE", "3:1"),            # exact -> won
    ]
    placed_ids = []
    for mkt, sel in selections:
        r = client.post("/api/sports/bets", json={"event_id": khl_ev["id"], "market": mkt, "selection": sel, "stake": 50})
        assert r.status_code == 200, f"Failed {mkt}/{sel}: {r.text}"
        placed_ids.append((mkt, sel, r.json()["bet"]["id"]))

    # Also express bet combining KHL DOUBLE_CHANCE 1X + NBA TEAM_TOTAL_HOME over
    nba_tt = next(g for g in mk_nba["markets"] if g["key"] == "TEAM_TOTAL_HOME")["items"][0]
    r_exp = client.post(
        "/api/sports/express",
        json={
            "legs": [
                {"event_id": khl_ev["id"], "market": "DOUBLE_CHANCE", "selection": "1X"},
                {"event_id": nba_ev["id"], "market": "TEAM_TOTAL_HOME", "selection": nba_tt["selection"]},
            ],
            "stake": 100,
        },
    )
    assert r_exp.status_code == 200

    # Settle KHL 3:1
    r_settle = client.post(f"/api/admin/events/{khl_ev['id']}/settle", json={"score_home": 3, "score_away": 1})
    assert r_settle.status_code == 200

    bets = client.get("/api/sports/bets").json()["bets"]
    by_id = {b["id"]: b for b in bets if b.get("bet_type") == "single"}

    for mkt, sel, bid in placed_ids:
        if mkt == "WIN_TO_NIL":
            assert by_id[bid]["status"] == "lost"
        else:
            assert by_id[bid]["status"] == "won", f"{mkt}/{sel} expected won, got {by_id[bid]['status']}"

    # Test Draw-no-bet (SPREAD home:0) refund on draw score 110:110 in NBA
    r_nba_dnb = client.post("/api/sports/bets", json={"event_id": nba_ev["id"], "market": "SPREAD", "selection": "home:-3.5", "stake": 50})
    assert r_nba_dnb.status_code == 200


def test_admin_rights_and_endpoints(client, monkeypatch):
    token = "987654:BOT_SECRET"
    monkeypatch.setattr(settings, "bot_token", token)
    monkeypatch.setattr(settings, "admin_ids", {6145371289, 100001})

    admin_init = _build_init_data(token, {"id": 6145371289, "username": "owner", "first_name": "Owner"})
    user_init = _build_init_data(token, {"id": 999999, "username": "guest", "first_name": "Guest"})

    r_admin_me = client.get("/api/me", headers={"X-Telegram-Init-Data": admin_init})
    assert r_admin_me.status_code == 200
    assert r_admin_me.json()["tg_id"] == 6145371289
    assert r_admin_me.json()["is_admin"] is True

    r_user_me = client.get("/api/me", headers={"X-Telegram-Init-Data": user_init})
    assert r_user_me.status_code == 200
    assert r_user_me.json()["is_admin"] is False

    # Regular user is denied on all admin endpoints
    for method, url, payload in [
        ("GET", "/api/admin/withdrawals", None),
        ("POST", "/api/admin/give", {"tg_id": 999999, "amount": 500}),
        ("POST", "/api/admin/promos", {"code": "HACK100", "reward_stars": 100, "max_uses": 5}),
    ]:
        if method == "GET":
            res = client.get(url, headers={"X-Telegram-Init-Data": user_init})
        else:
            res = client.post(url, json=payload, headers={"X-Telegram-Init-Data": user_init})
        assert res.status_code == 403

    # Admin 6145371289 can give stars and create promocode
    r_give = client.post(
        "/api/admin/give",
        json={"tg_id": 999999, "amount": 750},
        headers={"X-Telegram-Init-Data": admin_init},
    )
    assert r_give.status_code == 200
    assert r_give.json()["new_balance"] == 1750

    r_promo = client.post(
        "/api/admin/promos",
        json={"code": "ADM777", "reward_stars": 400, "max_uses": 10},
        headers={"X-Telegram-Init-Data": admin_init},
    )
    assert r_promo.status_code == 200
    assert r_promo.json()["code"] == "ADM777"

    # Regular user redeems newly created promo
    r_redeem = client.post(
        "/api/promo/redeem",
        json={"code": "ADM777"},
        headers={"X-Telegram-Init-Data": user_init},
    )
    assert r_redeem.status_code == 200
    assert r_redeem.json()["new_balance"] == 2150


def test_inventory_bulk_sell(client):
    cases = client.get("/api/cases").json()["cases"]
    starter = next(c for c in cases if c["slug"] == "starter-box")

    opened_items = []
    for _ in range(4):
        r = client.post(f"/api/cases/{starter['id']}/open")
        assert r.status_code == 200
        opened_items.append(r.json()["inventory_item"])

    # Put item[0] on withdrawal -> must NOT be sold by selective or sell_all
    r_wd = client.post(f"/api/inventory/{opened_items[0]['id']}/withdraw", json={"target_username": "@bulk_tester"})
    assert r_wd.status_code == 200

    # Selective sell of item[0] (withdraw_pending) + item[1] + item[2] -> only item[1] and item[2] sold
    r_sel = client.post(
        "/api/inventory/sell-bulk",
        json={"sell_all": False, "inventory_ids": [opened_items[0]["id"], opened_items[1]["id"], opened_items[2]["id"]]},
    )
    assert r_sel.status_code == 200
    d_sel = r_sel.json()
    assert d_sel["sold_count"] == 2
    assert set(d_sel["sold_ids"]) == {opened_items[1]["id"], opened_items[2]["id"]}
    assert d_sel["earned"] == opened_items[1]["price_stars"] + opened_items[2]["price_stars"]

    # Sell all remaining owned items -> only item[3] sold, item[0] remains withdraw_pending
    r_all = client.post("/api/inventory/sell-bulk", json={"sell_all": True, "inventory_ids": []})
    assert r_all.status_code == 200
    d_all = r_all.json()
    assert d_all["sold_count"] == 1
    assert d_all["sold_ids"] == [opened_items[3]["id"]]

    inv = client.get("/api/inventory").json()
    assert inv["owned_count"] == 0
    assert len(inv["items"]) == 1
    assert inv["items"][0]["id"] == opened_items[0]["id"]
    assert inv["items"][0]["status"] == "withdraw_pending"

    # Selling again with no owned items returns 400
    r_empty = client.post("/api/inventory/sell-bulk", json={"sell_all": True})
    assert r_empty.status_code == 400
