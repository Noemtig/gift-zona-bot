from __future__ import annotations

import logging
import math
import re
import time
from datetime import datetime, timedelta, timezone
from typing import Any

import httpx

logger = logging.getLogger(__name__)

KHL_EVENTS_URL = "https://khl.api.webcaster.pro/api/khl_mobile/events_v2.json"
KHL_TABLES_URL = "https://khl.api.webcaster.pro/api/khl_mobile/tables_v2.json"

_standings_cache: dict[int, dict[str, Any]] = {}
_standings_loaded_at: float = 0.0
_STANDINGS_TTL_SEC = 6 * 3600


def _clamp(val: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, val))


def _poisson_probs(lam: float, max_k: int = 10) -> list[float]:
    probs: list[float] = []
    exp_neg = math.exp(-lam)
    fact = 1.0
    for k in range(max_k + 1):
        if k > 0:
            fact *= k
        probs.append(exp_neg * (lam ** k) / fact)
    return probs


def _prob_to_odd(prob: float, margin: float = 1.05, lo: float = 1.18, hi: float = 11.0) -> float:
    safe_p = max(0.03, min(0.92, prob))
    return round(_clamp(1.0 / (safe_p * margin), lo, hi), 2)


def compute_khl_odds(
    home_stats: dict[str, Any] | None,
    away_stats: dict[str, Any] | None,
) -> dict[str, Any]:
    """Compute realistic KHL 1X2, Total, and Spread odds via bivariate Poisson model."""
    h_gp = max(1, int(home_stats.get("gp", 0))) if home_stats else 0
    a_gp = max(1, int(away_stats.get("gp", 0))) if away_stats else 0

    h_gf = (home_stats["gf"] / h_gp) if (home_stats and h_gp > 0) else 2.65
    h_ga = (home_stats["ga"] / h_gp) if (home_stats and h_gp > 0) else 2.65
    a_gf = (away_stats["gf"] / a_gp) if (away_stats and a_gp > 0) else 2.65
    a_ga = (away_stats["ga"] / a_gp) if (away_stats and a_gp > 0) else 2.65

    lam_h = _clamp(0.55 * h_gf + 0.45 * a_ga + 0.25, 1.3, 4.4)
    lam_a = _clamp(0.55 * a_gf + 0.45 * h_ga - 0.10, 1.1, 4.2)

    ph = _poisson_probs(lam_h, 10)
    pa = _poisson_probs(lam_a, 10)

    total_line = 5.5 if (lam_h + lam_a) >= 5.35 else 4.5

    p_home = 0.0
    p_draw = 0.0
    p_away = 0.0
    p_over = 0.0
    p_h_minus_15 = 0.0
    p_a_minus_15 = 0.0

    for k1, p1 in enumerate(ph):
        for k2, p2 in enumerate(pa):
            p = p1 * p2
            if k1 > k2:
                p_home += p
            elif k1 == k2:
                p_draw += p
            else:
                p_away += p
            if (k1 + k2) > total_line:
                p_over += p
            if (k1 - k2) >= 2:
                p_h_minus_15 += p
            if (k2 - k1) >= 2:
                p_a_minus_15 += p

    norm = p_home + p_draw + p_away or 1.0
    p_home /= norm
    p_draw /= norm
    p_away /= norm
    p_under = max(0.05, 1.0 - p_over)

    if p_home >= p_away:
        spread_home = -1.5
        spread_away = 1.5
        odds_spread_home = _prob_to_odd(p_h_minus_15, margin=1.06, lo=1.35, hi=5.80)
        odds_spread_away = _prob_to_odd(1.0 - p_h_minus_15, margin=1.06, lo=1.18, hi=3.80)
    else:
        spread_home = 1.5
        spread_away = -1.5
        odds_spread_away = _prob_to_odd(p_a_minus_15, margin=1.06, lo=1.35, hi=5.80)
        odds_spread_home = _prob_to_odd(1.0 - p_a_minus_15, margin=1.06, lo=1.18, hi=3.80)

    return {
        "odds_home": _prob_to_odd(p_home),
        "odds_draw": _prob_to_odd(p_draw, margin=1.05, lo=2.80, hi=6.50),
        "odds_away": _prob_to_odd(p_away),
        "total_line": total_line,
        "odds_over": _prob_to_odd(p_over, margin=1.06, lo=1.45, hi=2.95),
        "odds_under": _prob_to_odd(p_under, margin=1.06, lo=1.45, hi=2.95),
        "spread_home": spread_home,
        "odds_spread_home": odds_spread_home,
        "spread_away": spread_away,
        "odds_spread_away": odds_spread_away,
    }


def _extract_standings(tables_json: Any) -> dict[int, dict[str, Any]]:
    if not isinstance(tables_json, list):
        return {}

    best_stage_id = -1
    best_regular: list[dict[str, Any]] = []

    for season_entry in tables_json:
        if not isinstance(season_entry, dict):
            continue
        for stage in season_entry.get("stages") or []:
            reg = stage.get("regular") or []
            sid = int(stage.get("id") or 0)
            if reg and sid > best_stage_id:
                best_stage_id = sid
                best_regular = reg

    standings: dict[int, dict[str, Any]] = {}
    for row in best_regular:
        try:
            tid = int(row["id"])
            gp = int(row.get("gp") or 0)
            pts = int(row.get("pts") or 0)
            gf = int(row.get("gf") or 0)
            ga = int(row.get("ga") or 0)
            w = int(row.get("w") or 0)
            l = int(row.get("l") or 0)
            standings[tid] = {
                "gp": gp,
                "w": w,
                "l": l,
                "pts": pts,
                "gf": gf,
                "ga": ga,
                "record": f"{pts} очк.",
            }
        except (KeyError, TypeError, ValueError):
            continue

    return standings


def _parse_score_pair(raw_score: Any) -> tuple[int, int]:
    nums = re.findall(r"\d+", str(raw_score or ""))
    if len(nums) >= 2:
        return int(nums[0]), int(nums[1])
    return 0, 0


def parse_khl_events(
    raw_list: list[dict[str, Any]],
    standings_by_id: dict[int, dict[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    """Parse KHL Webcaster events_v2.json list into normalized sports_events dicts."""
    standings = standings_by_id or {}
    events_out: list[dict[str, Any]] = []

    for wrapper in raw_list or []:
        ev = wrapper.get("event") if isinstance(wrapper, dict) else None
        if not isinstance(ev, dict) or not ev.get("id"):
            continue

        team_a = ev.get("team_a") or {}
        team_b = ev.get("team_b") or {}
        if not team_a.get("name") or not team_b.get("name"):
            continue

        state_key = str(ev.get("game_state_key") or "not_yet_started")
        if state_key == "finished":
            norm_status = "finished"
        elif state_key == "not_yet_started":
            norm_status = "upcoming"
        else:
            norm_status = "live"

        start_ms = ev.get("start_at")
        start_iso = ""
        if start_ms:
            try:
                start_iso = datetime.fromtimestamp(float(start_ms) / 1000.0, tz=timezone.utc).isoformat()
            except (TypeError, ValueError):
                start_iso = ""

        score_home, score_away = _parse_score_pair(ev.get("score"))
        period = ev.get("period")
        if norm_status == "finished":
            match_clock = "Завершён"
        elif norm_status == "live":
            match_clock = f"{period}-й пер." if period else "В игре"
        else:
            match_clock = ""

        tid_a = team_a.get("id")
        tid_b = team_b.get("id")
        stats_a = standings.get(int(tid_a)) if tid_a is not None else None
        stats_b = standings.get(int(tid_b)) if tid_b is not None else None

        odds = compute_khl_odds(stats_a, stats_b)

        events_out.append(
            {
                "external_id": f"khl:{ev['id']}",
                "sport": "hockey",
                "league": "КХЛ",
                "team_home": str(team_a["name"]).strip(),
                "team_away": str(team_b["name"]).strip(),
                "home_emoji": "",
                "away_emoji": "",
                "home_logo": team_a.get("image") or "",
                "away_logo": team_b.get("image") or "",
                "home_color": "",
                "away_color": "",
                "home_record": stats_a["record"] if stats_a else "",
                "away_record": stats_b["record"] if stats_b else "",
                "start_time": start_iso,
                "status": norm_status,
                "score_home": score_home,
                "score_away": score_away,
                "match_clock": match_clock,
                "odds_provider": "КХЛ • Линия",
                **odds,
            }
        )

    return events_out


async def _get_standings(client: httpx.AsyncClient) -> dict[int, dict[str, Any]]:
    global _standings_cache, _standings_loaded_at
    now_mono = time.monotonic()
    if _standings_cache and (now_mono - _standings_loaded_at) < _STANDINGS_TTL_SEC:
        return _standings_cache

    try:
        resp = await client.get(KHL_TABLES_URL, params={"locale": "ru"}, timeout=12.0)
        resp.raise_for_status()
        parsed = _extract_standings(resp.json())
        if parsed:
            _standings_cache = parsed
            _standings_loaded_at = now_mono
    except Exception as exc:
        logger.warning("Failed to fetch KHL standings: %s", exc)

    return _standings_cache


async def fetch_khl_events() -> list[dict[str, Any]]:
    """Fetch upcoming, live, and recent finished KHL matches."""
    yesterday_iso = (datetime.now(timezone.utc) - timedelta(days=1)).strftime("%Y-%m-%d")
    async with httpx.AsyncClient(timeout=12.0, follow_redirects=True) as client:
        standings = await _get_standings(client)
        try:
            resp = await client.get(
                KHL_EVENTS_URL,
                params={
                    "locale": "ru",
                    "q[s]": "start_at asc",
                    "q[start_at_gteq]": yesterday_iso,
                },
            )
            resp.raise_for_status()
            return parse_khl_events(resp.json(), standings_by_id=standings)
        except Exception as exc:
            logger.warning("Failed to fetch KHL events: %s", exc)
            return []
