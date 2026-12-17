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


def test_sports_filtering_betting_and_settlement(client):
    for sport in ("hockey", "football", "esports", "basketball"):
        evs = client.get(f"/api/sports/events?sport={sport}").json()["events"]
        assert len(evs) >= 2
        assert all(e["sport"] == sport for e in evs)

    hockey_ev = client.get("/api/sports/events?sport=hockey").json()["events"][0]
    basket_ev = client.get("/api/sports/events?sport=basketball").json()["events"][0]

    # Basketball has no draw
    r_bad_draw = client.post(
        "/api/sports/bets",
        json={"event_id": basket_ev["id"], "market": "1X2", "selection": "draw", "stake": 100},
    )
    assert r_bad_draw.status_code == 400

    # Place winning and losing bets on hockey match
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

    # Settle match 4:2 (home wins, total 6 > 4.5/5.5)
    r_settle = client.post(
        f"/api/admin/events/{hockey_ev['id']}/settle",
        json={"score_home": 4, "score_away": 2},
    )
    assert r_settle.status_code == 200
    assert r_settle.json()["settled_bets_count"] == 2

    me = client.get("/api/me").json()
    assert me["balance"] == 1000 - 200 + expected_win + expected_total_win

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
