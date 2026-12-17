from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timedelta, timezone
from typing import Any

import httpx

logger = logging.getLogger(__name__)

ESPN_BASE = "https://site.api.espn.com/apis/site/v2/sports"


def american_to_decimal(raw_odds: Any) -> float | None:
    """Convert American odds ('-130', '+110', 285, 'EVEN') to decimal odds (>= 1.01)."""
    if raw_odds is None:
        return None
    s = str(raw_odds).strip().upper()
    if not s or s in {"OFF", "N/A", "NL", "--"}:
        return None
    if s in {"EVEN", "EV", "PK"}:
        return 2.00

    try:
        val = float(s.replace("+", ""))
    except ValueError:
        return None

    if val == 0:
        return None
    if val > 0:
        return round(1.0 + (val / 100.0), 2)
    return round(1.0 + (100.0 / abs(val)), 2)


def _safe_float(val: Any) -> float | None:
    if val is None:
        return None
    s = str(val).strip().lstrip("oOuU+")
    if not s:
        return None
    try:
        return float(s)
    except ValueError:
        return None


def _safe_int_score(val: Any) -> int:
    if val is None:
        return 0
    if isinstance(val, dict):
        val = val.get("value", 0)
    try:
        return int(float(str(val).strip() or "0"))
    except ValueError:
        return 0


def _pick_odds(node: dict[str, Any] | None, *keys: str) -> Any:
    if not isinstance(node, dict):
        return None
    for branch in ("close", "open", "current"):
        sub = node.get(branch)
        if isinstance(sub, dict):
            for k in keys:
                if k in sub and sub[k] is not None:
                    return sub[k]
    for k in keys:
        if k in node and node[k] is not None:
            return node[k]
    return None


def parse_espn_scoreboard(payload: dict[str, Any], sport: str, league_title: str) -> list[dict[str, Any]]:
    """Parse ESPN scoreboard JSON into normalized sports_events dicts."""
    events_out: list[dict[str, Any]] = []
    raw_events = payload.get("events") or []

    for ev in raw_events:
        competitions = ev.get("competitions") or []
        if not competitions:
            continue
        comp = competitions[0]
        competitors = comp.get("competitors") or []

        home_comp = next((c for c in competitors if c.get("homeAway") == "home"), None)
        away_comp = next((c for c in competitors if c.get("homeAway") == "away"), None)
        if not home_comp or not away_comp:
            continue

        home_team = home_comp.get("team") or {}
        away_team = away_comp.get("team") or {}

        team_home = (home_team.get("shortDisplayName") or home_team.get("displayName") or "Home").strip()
        team_away = (away_team.get("shortDisplayName") or away_team.get("displayName") or "Away").strip()

        status_obj = comp.get("status") or ev.get("status") or {}
        status_type = status_obj.get("type") or {}
        state = status_type.get("state", "pre")

        if state == "in":
            norm_status = "live"
        elif state == "post":
            norm_status = "finished"
        else:
            norm_status = "upcoming"

        if norm_status == "finished":
            match_clock = "Завершён"
        else:
            match_clock = (status_type.get("shortDetail") or status_type.get("detail") or "").strip()

        score_home = _safe_int_score(home_comp.get("score"))
        score_away = _safe_int_score(away_comp.get("score"))

        home_records = home_comp.get("records") or []
        away_records = away_comp.get("records") or []
        home_record = home_records[0].get("summary", "") if home_records else ""
        away_record = away_records[0].get("summary", "") if away_records else ""

        odds_list = comp.get("odds") or []
        odds_obj = odds_list[0] if odds_list else {}

        odds_provider = ""
        odds_home: float | None = None
        odds_away: float | None = None
        odds_draw: float | None = None
        total_line: float | None = None
        odds_over: float | None = None
        odds_under: float | None = None
        spread_home: float | None = None
        odds_spread_home: float | None = None
        spread_away: float | None = None
        odds_spread_away: float | None = None

        if isinstance(odds_obj, dict) and odds_obj:
            prov = odds_obj.get("provider") or {}
            odds_provider = prov.get("displayName") or prov.get("name") or "DraftKings"

            ml = odds_obj.get("moneyline") or {}
            raw_ml_home = _pick_odds(ml.get("home"), "odds") or (odds_obj.get("homeTeamOdds") or {}).get("moneyLine")
            raw_ml_away = _pick_odds(ml.get("away"), "odds") or (odds_obj.get("awayTeamOdds") or {}).get("moneyLine")
            raw_ml_draw = _pick_odds(ml.get("draw"), "odds") or (odds_obj.get("drawOdds") or {}).get("moneyLine")

            odds_home = american_to_decimal(raw_ml_home)
            odds_away = american_to_decimal(raw_ml_away)
            odds_draw = american_to_decimal(raw_ml_draw)

            tot = odds_obj.get("total") or {}
            total_line = _safe_float(odds_obj.get("overUnder"))
            if total_line is None:
                total_line = _safe_float(_pick_odds(tot.get("over"), "line"))
            odds_over = american_to_decimal(_pick_odds(tot.get("over"), "odds"))
            odds_under = american_to_decimal(_pick_odds(tot.get("under"), "odds"))
            if total_line is not None:
                if odds_over is None:
                    odds_over = 1.90
                if odds_under is None:
                    odds_under = 1.90

            ps = odds_obj.get("pointSpread") or {}
            spread_home = _safe_float(_pick_odds(ps.get("home"), "line"))
            spread_away = _safe_float(_pick_odds(ps.get("away"), "line"))
            if spread_home is None and odds_obj.get("spread") is not None:
                spread_home = _safe_float(odds_obj.get("spread"))
            if spread_away is None and spread_home is not None:
                spread_away = round(-spread_home, 2)

            odds_spread_home = american_to_decimal(_pick_odds(ps.get("home"), "odds"))
            odds_spread_away = american_to_decimal(_pick_odds(ps.get("away"), "odds"))
            if spread_home is not None and (odds_spread_home is None or odds_spread_away is None):
                spread_home = None
                spread_away = None
                odds_spread_home = None
                odds_spread_away = None

        # Upcoming matches must have real moneyline odds
        if norm_status == "upcoming" and (odds_home is None or odds_away is None):
            continue

        events_out.append(
            {
                "external_id": f"espn:{sport}:{ev['id']}",
                "sport": sport,
                "league": league_title,
                "team_home": team_home,
                "team_away": team_away,
                "home_emoji": "",
                "away_emoji": "",
                "home_logo": home_team.get("logo") or "",
                "away_logo": away_team.get("logo") or "",
                "home_color": (home_team.get("color") or "").lstrip("#"),
                "away_color": (away_team.get("color") or "").lstrip("#"),
                "home_record": home_record,
                "away_record": away_record,
                "start_time": ev.get("date") or "",
                "status": norm_status,
                "score_home": score_home,
                "score_away": score_away,
                "match_clock": match_clock,
                "odds_home": odds_home or 1.90,
                "odds_draw": odds_draw,
                "odds_away": odds_away or 1.90,
                "odds_over": odds_over,
                "odds_under": odds_under,
                "total_line": total_line,
                "spread_home": spread_home,
                "odds_spread_home": odds_spread_home,
                "spread_away": spread_away,
                "odds_spread_away": odds_spread_away,
                "odds_provider": odds_provider or "DraftKings",
            }
        )

    return events_out


def build_feed_specs() -> list[tuple[str, str, str]]:
    """Build ESPN scoreboard URLs for NHL, Football, NBA, and NFL."""
    est_now = datetime.now(timezone.utc) - timedelta(hours=5)
    d_today = est_now.strftime("%Y%m%d")
    d_tom = (est_now + timedelta(days=1)).strftime("%Y%m%d")

    return [
        # Hockey (NHL: current/yesterday + today + tomorrow)
        ("hockey", "NHL", f"{ESPN_BASE}/hockey/nhl/scoreboard"),
        ("hockey", "NHL", f"{ESPN_BASE}/hockey/nhl/scoreboard?dates={d_today}"),
        ("hockey", "NHL", f"{ESPN_BASE}/hockey/nhl/scoreboard?dates={d_tom}"),
        # Football
        ("football", "АПЛ", f"{ESPN_BASE}/soccer/eng.1/scoreboard"),
        ("football", "Ла Лига", f"{ESPN_BASE}/soccer/esp.1/scoreboard"),
        ("football", "Серия А", f"{ESPN_BASE}/soccer/ita.1/scoreboard"),
        ("football", "Бундеслига", f"{ESPN_BASE}/soccer/ger.1/scoreboard"),
        ("football", "Лига Чемпионов", f"{ESPN_BASE}/soccer/uefa.champions/scoreboard"),
        ("football", "Лига Европы", f"{ESPN_BASE}/soccer/uefa.europa/scoreboard"),
        ("football", "Лига Конференций", f"{ESPN_BASE}/soccer/uefa.europa.conf/scoreboard"),
        ("football", "РПЛ", f"{ESPN_BASE}/soccer/rus.1/scoreboard"),
        # Basketball (NBA)
        ("basketball", "NBA", f"{ESPN_BASE}/basketball/nba/scoreboard"),
        ("basketball", "NBA", f"{ESPN_BASE}/basketball/nba/scoreboard?dates={d_today}"),
        ("basketball", "NBA", f"{ESPN_BASE}/basketball/nba/scoreboard?dates={d_tom}"),
        # NFL
        ("nfl", "NFL", f"{ESPN_BASE}/football/nfl/scoreboard"),
    ]


async def fetch_all_real_events() -> list[dict[str, Any]]:
    """Fetch all real events concurrently from ESPN and deduplicate by external_id."""
    specs = build_feed_specs()
    by_ext_id: dict[str, dict[str, Any]] = {}

    async with httpx.AsyncClient(timeout=10.0, follow_redirects=True) as client:
        async def _fetch_one(sport: str, league: str, url: str) -> list[dict[str, Any]]:
            try:
                resp = await client.get(url)
                resp.raise_for_status()
                return parse_espn_scoreboard(resp.json(), sport=sport, league_title=league)
            except Exception as exc:
                logger.warning("ESPN fetch failed (%s): %s", url, exc)
                return []

        results = await asyncio.gather(*(_fetch_one(s, l, u) for s, l, u in specs))

    for batch in results:
        for ev in batch:
            ext_id = ev["external_id"]
            existing = by_ext_id.get(ext_id)
            if not existing:
                by_ext_id[ext_id] = ev
            else:
                # Prefer payload with non-default odds or fresher status
                if ev.get("odds_provider") and ev["odds_home"] != 1.90:
                    by_ext_id[ext_id] = ev

    return list(by_ext_id.values())
