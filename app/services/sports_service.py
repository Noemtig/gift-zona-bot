from __future__ import annotations

import logging
import random
import time
from datetime import timedelta
from typing import Any, Optional

import aiosqlite
from fastapi import HTTPException, status

from app.database import db_lock, get_db, utcnow, utcnow_iso
from app.services.espn_provider import fetch_all_real_events

logger = logging.getLogger(__name__)

SPORT_LABELS = {
    "hockey": "🏒 Хоккей",
    "football": "⚽ Футбол",
    "basketball": "🏀 Баскетбол",
    "nfl": "🏈 NFL",
    "esports": "🎮 Киберспорт",
}

_last_sync_monotonic: float = 0.0
_sync_ttl_seconds: float = 60.0


def reset_sync_cache() -> None:
    global _last_sync_monotonic
    _last_sync_monotonic = 0.0


async def _settle_event_in_db(
    db: aiosqlite.Connection,
    ev: Any,
    score_home: int,
    score_away: int,
    now_iso: str,
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    summary = f"{score_home}:{score_away}"
    await db.execute(
        """
        UPDATE sports_events
        SET status = 'finished', score_home = ?, score_away = ?,
            match_clock = 'Завершён', result_summary = ?
        WHERE id = ?
        """,
        (score_home, score_away, summary, ev["id"]),
    )

    bets_cur = await db.execute(
        """
        SELECT b.*, u.tg_id
        FROM bets b
        JOIN users u ON u.id = b.user_id
        WHERE b.event_id = ? AND b.status = 'pending'
        """,
        (ev["id"],),
    )
    pending_bets = [dict(r) for r in await bets_cur.fetchall()]

    total_score = score_home + score_away
    total_line = ev["total_line"]
    settled_list: list[dict[str, Any]] = []

    for bet in pending_bets:
        outcome = "lost"
        payout = 0

        if bet["market"] == "1X2":
            if bet["selection"] == "home" and score_home > score_away:
                outcome = "won"
            elif bet["selection"] == "draw" and score_home == score_away:
                outcome = "won"
            elif bet["selection"] == "away" and score_home < score_away:
                outcome = "won"
        elif bet["market"] == "TOTAL" and total_line is not None:
            if total_score == total_line:
                outcome = "refunded"
            elif bet["selection"] == "over" and total_score > total_line:
                outcome = "won"
            elif bet["selection"] == "under" and total_score < total_line:
                outcome = "won"
        elif bet["market"] == "SPREAD":
            if bet["selection"] == "spread_home" and ev["spread_home"] is not None:
                diff = (score_home + float(ev["spread_home"])) - score_away
                outcome = "won" if diff > 0 else ("refunded" if diff == 0 else "lost")
            elif bet["selection"] == "spread_away" and ev["spread_away"] is not None:
                diff = (score_away + float(ev["spread_away"])) - score_home
                outcome = "won" if diff > 0 else ("refunded" if diff == 0 else "lost")

        if outcome == "won":
            payout = bet["potential_win"]
            await db.execute(
                "UPDATE users SET balance = balance + ?, total_won = total_won + ? WHERE id = ?",
                (payout, payout, bet["user_id"]),
            )
            await db.execute(
                "INSERT INTO transactions (user_id, type, amount, description, created_at) VALUES (?, ?, ?, ?, ?)",
                (
                    bet["user_id"],
                    "bet_win",
                    payout,
                    f"Выигрыш ставки: {ev['team_home']} {summary} {ev['team_away']} ({bet['selection_label']})",
                    now_iso,
                ),
            )
        elif outcome == "refunded":
            payout = bet["stake"]
            await db.execute(
                "UPDATE users SET balance = balance + ? WHERE id = ?",
                (payout, bet["user_id"]),
            )
            await db.execute(
                "INSERT INTO transactions (user_id, type, amount, description, created_at) VALUES (?, ?, ?, ?, ?)",
                (
                    bet["user_id"],
                    "bet_refund",
                    payout,
                    f"Возврат ставки: {ev['team_home']} {summary} {ev['team_away']} ({bet['selection_label']})",
                    now_iso,
                ),
            )

        await db.execute(
            "UPDATE bets SET status = ?, payout = ?, settled_at = ? WHERE id = ?",
            (outcome, payout, now_iso, bet["id"]),
        )
        settled_list.append(
            {
                "bet_id": bet["id"],
                "user_id": bet["user_id"],
                "tg_id": bet["tg_id"],
                "status": outcome,
                "payout": payout,
                "stake": bet["stake"],
                "selection_label": bet["selection_label"],
                "match": f"{ev['team_home']} — {ev['team_away']}",
                "score": summary,
            }
        )

    updated_cur = await db.execute("SELECT * FROM sports_events WHERE id = ?", (ev["id"],))
    updated_event = dict(await updated_cur.fetchone())
    updated_event["sport_label"] = SPORT_LABELS.get(updated_event["sport"], updated_event["sport"])
    return updated_event, settled_list


async def upsert_events_and_settle(events_data: list[dict[str, Any]]) -> dict[str, Any]:
    """Insert or update real sports events and auto-settle newly finished matches."""
    now_iso = utcnow_iso()
    inserted = 0
    updated = 0
    all_settled_bets: list[dict[str, Any]] = []

    async with db_lock:
        async with get_db() as db:
            for item in events_data:
                ext_id = item.get("external_id")
                if not ext_id:
                    continue

                cur = await db.execute("SELECT * FROM sports_events WHERE external_id = ?", (ext_id,))
                existing = await cur.fetchone()

                if not existing:
                    await db.execute(
                        """
                        INSERT INTO sports_events (
                            external_id, sport, league, team_home, team_away,
                            home_emoji, away_emoji, home_logo, away_logo,
                            home_color, away_color, home_record, away_record,
                            start_time, status, score_home, score_away, match_clock,
                            odds_home, odds_draw, odds_away, odds_over, odds_under, total_line,
                            spread_home, odds_spread_home, spread_away, odds_spread_away,
                            odds_provider, result_summary, created_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (
                            ext_id,
                            item["sport"],
                            item["league"],
                            item["team_home"],
                            item["team_away"],
                            item.get("home_emoji", ""),
                            item.get("away_emoji", ""),
                            item.get("home_logo", ""),
                            item.get("away_logo", ""),
                            item.get("home_color", ""),
                            item.get("away_color", ""),
                            item.get("home_record", ""),
                            item.get("away_record", ""),
                            item["start_time"],
                            item["status"],
                            item["score_home"],
                            item["score_away"],
                            item.get("match_clock", ""),
                            item["odds_home"],
                            item.get("odds_draw"),
                            item["odds_away"],
                            item.get("odds_over"),
                            item.get("odds_under"),
                            item.get("total_line"),
                            item.get("spread_home"),
                            item.get("odds_spread_home"),
                            item.get("spread_away"),
                            item.get("odds_spread_away"),
                            item.get("odds_provider", "DraftKings"),
                            f"{item['score_home']}:{item['score_away']}" if item["status"] == "finished" else "",
                            now_iso,
                        ),
                    )
                    inserted += 1
                    continue

                # Preserve valid pre-match odds if live feed temporarily omits them
                new_odds_home = item["odds_home"] if item["odds_home"] != 1.90 or existing["odds_home"] is None else existing["odds_home"]
                new_odds_away = item["odds_away"] if item["odds_away"] != 1.90 or existing["odds_away"] is None else existing["odds_away"]
                new_odds_draw = item["odds_draw"] if item.get("odds_draw") is not None else existing["odds_draw"]
                new_total = item["total_line"] if item.get("total_line") is not None else existing["total_line"]
                new_over = item["odds_over"] if item.get("odds_over") is not None else existing["odds_over"]
                new_under = item["odds_under"] if item.get("odds_under") is not None else existing["odds_under"]
                new_sp_h = item["spread_home"] if item.get("spread_home") is not None else existing["spread_home"]
                new_osp_h = item["odds_spread_home"] if item.get("odds_spread_home") is not None else existing["odds_spread_home"]
                new_sp_a = item["spread_away"] if item.get("spread_away") is not None else existing["spread_away"]
                new_osp_a = item["odds_spread_away"] if item.get("odds_spread_away") is not None else existing["odds_spread_away"]

                await db.execute(
                    """
                    UPDATE sports_events
                    SET league = ?, team_home = ?, team_away = ?,
                        home_logo = ?, away_logo = ?, home_color = ?, away_color = ?,
                        home_record = ?, away_record = ?, start_time = ?,
                        score_home = ?, score_away = ?, match_clock = ?,
                        odds_home = ?, odds_draw = ?, odds_away = ?,
                        odds_over = ?, odds_under = ?, total_line = ?,
                        spread_home = ?, odds_spread_home = ?, spread_away = ?, odds_spread_away = ?,
                        odds_provider = ?
                    WHERE id = ?
                    """,
                    (
                        item["league"],
                        item["team_home"],
                        item["team_away"],
                        item.get("home_logo") or existing["home_logo"],
                        item.get("away_logo") or existing["away_logo"],
                        item.get("home_color") or existing["home_color"],
                        item.get("away_color") or existing["away_color"],
                        item.get("home_record") or existing["home_record"],
                        item.get("away_record") or existing["away_record"],
                        item["start_time"],
                        item["score_home"],
                        item["score_away"],
                        item.get("match_clock", ""),
                        new_odds_home,
                        new_odds_draw,
                        new_odds_away,
                        new_over,
                        new_under,
                        new_total,
                        new_sp_h,
                        new_osp_h,
                        new_sp_a,
                        new_osp_a,
                        item.get("odds_provider") or existing["odds_provider"],
                        existing["id"],
                    ),
                )

                if existing["status"] != "finished" and item["status"] == "finished":
                    _, settled = await _settle_event_in_db(
                        db,
                        existing,
                        item["score_home"],
                        item["score_away"],
                        now_iso,
                    )
                    all_settled_bets.extend(settled)
                elif existing["status"] != item["status"] and item["status"] != "finished":
                    await db.execute(
                        "UPDATE sports_events SET status = ? WHERE id = ?",
                        (item["status"], existing["id"]),
                    )

                updated += 1

            await db.commit()

    return {
        "inserted": inserted,
        "updated": updated,
        "total": len(events_data),
        "settled_bets": all_settled_bets,
        "settled_bets_count": len(all_settled_bets),
    }


async def sync_real_events(force: bool = False) -> dict[str, Any]:
    global _last_sync_monotonic
    now_mono = time.monotonic()
    if not force and _last_sync_monotonic and (now_mono - _last_sync_monotonic) < _sync_ttl_seconds:
        return {"skipped": True, "settled_bets": [], "settled_bets_count": 0}

    events_data = await fetch_all_real_events()
    if not events_data:
        return {"skipped": False, "inserted": 0, "updated": 0, "total": 0, "settled_bets": [], "settled_bets_count": 0}

    res = await upsert_events_and_settle(events_data)
    _last_sync_monotonic = time.monotonic()
    return res


async def ensure_fresh_events() -> None:
    try:
        await sync_real_events(force=False)
    except Exception as exc:
        logger.warning("Failed to refresh real sports events: %s", exc)


async def list_events(sport: Optional[str] = None, status_filter: Optional[str] = None) -> list[dict[str, Any]]:
    async with get_db() as db:
        query = "SELECT * FROM sports_events WHERE 1=1"
        params: list[Any] = []
        if sport and sport != "all":
            query += " AND sport = ?"
            params.append(sport)
        if status_filter and status_filter != "all":
            query += " AND status = ?"
            params.append(status_filter)

        query += """
            ORDER BY
                CASE status WHEN 'live' THEN 0 WHEN 'upcoming' THEN 1 ELSE 2 END,
                CASE WHEN status = 'finished' THEN start_time END DESC,
                start_time ASC,
                id DESC
        """
        cur = await db.execute(query, params)
        rows = [dict(r) for r in await cur.fetchall()]
        for r in rows:
            r["sport_label"] = SPORT_LABELS.get(r["sport"], r["sport"])
        return rows


async def place_bet(
    user_id: int,
    event_id: int,
    market: str,
    selection: str,
    stake: int,
) -> dict[str, Any]:
    if stake < 10:
        raise HTTPException(status_code=400, detail="Минимальная ставка — 10 ⭐")

    now_iso = utcnow_iso()

    async with db_lock:
        async with get_db() as db:
            ev_cur = await db.execute("SELECT * FROM sports_events WHERE id = ?", (event_id,))
            ev = await ev_cur.fetchone()
            if not ev:
                raise HTTPException(status_code=404, detail="Спортивное событие не найдено")
            if ev["status"] not in ("upcoming", "live"):
                raise HTTPException(status_code=400, detail="Приём ставок на этот матч уже закрыт")

            odds: float | None = None
            selection_label = ""
            if market == "1X2":
                if selection == "home":
                    odds = ev["odds_home"]
                    selection_label = f"П1 ({ev['team_home']})"
                elif selection == "draw":
                    odds = ev["odds_draw"]
                    selection_label = "Ничья (Х)"
                elif selection == "away":
                    odds = ev["odds_away"]
                    selection_label = f"П2 ({ev['team_away']})"
                else:
                    raise HTTPException(status_code=400, detail="Некорректный исход для рынка 1X2")
            elif market == "TOTAL":
                if ev["total_line"] is None:
                    raise HTTPException(status_code=400, detail="Рынок тотала недоступен для этого матча")
                if selection == "over":
                    odds = ev["odds_over"]
                    selection_label = f"ТБ {ev['total_line']}"
                elif selection == "under":
                    odds = ev["odds_under"]
                    selection_label = f"ТМ {ev['total_line']}"
                else:
                    raise HTTPException(status_code=400, detail="Некорректный исход для рынка Тотал")
            elif market == "SPREAD":
                if selection == "spread_home" and ev["spread_home"] is not None:
                    odds = ev["odds_spread_home"]
                    selection_label = f"Ф1 ({float(ev['spread_home']):+g})"
                elif selection == "spread_away" and ev["spread_away"] is not None:
                    odds = ev["odds_spread_away"]
                    selection_label = f"Ф2 ({float(ev['spread_away']):+g})"
                else:
                    raise HTTPException(status_code=400, detail="Рынок форы недоступен для этого матча")
            else:
                raise HTTPException(status_code=400, detail="Неизвестный рынок ставок")

            if odds is None or odds <= 1.0:
                raise HTTPException(status_code=400, detail="Выбранный исход недоступен для данного матча")

            user_cur = await db.execute("SELECT balance FROM users WHERE id = ?", (user_id,))
            user = await user_cur.fetchone()
            if not user:
                raise HTTPException(status_code=404, detail="Пользователь не найден")

            upd = await db.execute(
                """
                UPDATE users
                SET balance = balance - ?, total_wagered = total_wagered + ?
                WHERE id = ? AND balance >= ?
                """,
                (stake, stake, user_id, stake),
            )
            if upd.rowcount == 0:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Недостаточно звёзд для ставки. Баланс: {user['balance']} ⭐",
                )

            potential_win = round(stake * odds)
            bet_cur = await db.execute(
                """
                INSERT INTO bets (
                    user_id, event_id, market, selection, selection_label,
                    odds, stake, potential_win, payout, status, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 'pending', ?)
                """,
                (user_id, event_id, market, selection, selection_label, odds, stake, potential_win, now_iso),
            )
            bet_id = bet_cur.lastrowid

            await db.execute(
                "INSERT INTO transactions (user_id, type, amount, description, created_at) VALUES (?, ?, ?, ?, ?)",
                (
                    user_id,
                    "bet_place",
                    -stake,
                    f"Ставка: {ev['team_home']} — {ev['team_away']} ({selection_label} @ {odds:.2f})",
                    now_iso,
                ),
            )
            await db.commit()

            bal_cur = await db.execute("SELECT balance FROM users WHERE id = ?", (user_id,))
            new_balance = (await bal_cur.fetchone())["balance"]

            return {
                "bet": {
                    "id": bet_id,
                    "event_id": event_id,
                    "match": f"{ev['team_home']} — {ev['team_away']}",
                    "market": market,
                    "selection": selection,
                    "selection_label": selection_label,
                    "odds": odds,
                    "stake": stake,
                    "potential_win": potential_win,
                    "status": "pending",
                    "created_at": now_iso,
                },
                "new_balance": new_balance,
                "message": f"Ставка {stake} ⭐ на «{selection_label}» принята! Возможный выигрыш: {potential_win} ⭐",
            }


async def get_user_bets(user_id: int, limit: int = 40) -> list[dict[str, Any]]:
    async with get_db() as db:
        cur = await db.execute(
            """
            SELECT b.*, e.sport, e.league, e.team_home, e.team_away,
                   e.home_emoji, e.away_emoji, e.home_logo, e.away_logo,
                   e.home_color, e.away_color, e.score_home, e.score_away,
                   e.status AS event_status, e.match_clock
            FROM bets b
            JOIN sports_events e ON e.id = b.event_id
            WHERE b.user_id = ?
            ORDER BY CASE b.status WHEN 'pending' THEN 0 ELSE 1 END, b.id DESC
            LIMIT ?
            """,
            (user_id, limit),
        )
        rows = [dict(r) for r in await cur.fetchall()]
        for r in rows:
            r["sport_label"] = SPORT_LABELS.get(r["sport"], r["sport"])
        return rows


async def settle_event(event_id: int, score_home: int, score_away: int) -> dict[str, Any]:
    now_iso = utcnow_iso()

    async with db_lock:
        async with get_db() as db:
            ev_cur = await db.execute("SELECT * FROM sports_events WHERE id = ?", (event_id,))
            ev = await ev_cur.fetchone()
            if not ev:
                raise HTTPException(status_code=404, detail="Событие не найдено")
            if ev["status"] == "finished":
                raise HTTPException(status_code=400, detail="Матч уже рассчитан")

            updated_event, settled_list = await _settle_event_in_db(db, ev, score_home, score_away, now_iso)
            await db.commit()

            return {
                "event": updated_event,
                "settled_bets_count": len(settled_list),
                "settled_bets": settled_list,
                "message": f"Матч {ev['team_home']} — {ev['team_away']} завершён со счётом {score_home}:{score_away}",
            }


def _generate_realistic_score(ev: dict[str, Any]) -> tuple[int, int]:
    sport = ev["sport"]
    cur_h = ev["score_home"] or 0
    cur_a = ev["score_away"] or 0

    w_home = 1.0 / max(1.05, ev["odds_home"])
    w_away = 1.0 / max(1.05, ev["odds_away"])
    w_draw = (1.0 / ev["odds_draw"]) if ev["odds_draw"] else 0.0

    choices = ["home", "away"]
    weights = [w_home, w_away]
    if w_draw > 0:
        choices.append("draw")
        weights.append(w_draw)
    winner = random.choices(choices, weights=weights, k=1)[0]

    if sport == "basketball":
        base_h = max(cur_h + 20, random.randint(85, 118))
        base_a = max(cur_a + 20, random.randint(85, 118))
        if winner == "home" and base_h <= base_a:
            base_h = base_a + random.randint(2, 12)
        elif winner == "away" and base_a <= base_h:
            base_a = base_h + random.randint(2, 12)
        elif base_h == base_a:
            base_h += 3
        return base_h, base_a

    if sport == "nfl":
        base_h = max(cur_h + 7, random.randint(14, 34))
        base_a = max(cur_a + 7, random.randint(14, 34))
        if winner == "home" and base_h <= base_a:
            base_h = base_a + 3
        elif winner == "away" and base_a <= base_h:
            base_a = base_h + 3
        return base_h, base_a

    if sport == "hockey":
        sh = cur_h + random.randint(0, 3)
        sa = cur_a + random.randint(0, 3)
        if winner == "home" and sh <= sa:
            sh = sa + 1
        elif winner == "away" and sa <= sh:
            sa = sh + 1
        elif winner == "draw":
            top = max(sh, sa, 1)
            sh = sa = top
        return sh, sa

    sh = cur_h + random.randint(0, 2)
    sa = cur_a + random.randint(0, 2)
    if winner == "home" and sh <= sa:
        sh = sa + 1
    elif winner == "away" and sa <= sh:
        sa = sh + 1
    elif winner == "draw":
        top = max(sh, sa)
        sh = sa = top
    return sh, sa


async def simulate_event_finish(event_id: int) -> dict[str, Any]:
    async with get_db() as db:
        cur = await db.execute("SELECT * FROM sports_events WHERE id = ?", (event_id,))
        ev = await cur.fetchone()
        if not ev:
            raise HTTPException(status_code=404, detail="Событие не найдено")
        if ev["status"] == "finished":
            raise HTTPException(status_code=400, detail="Матч уже завершён")
        ev_dict = dict(ev)

    sh, sa = _generate_realistic_score(ev_dict)
    return await settle_event(event_id, sh, sa)


async def seed_new_round() -> dict[str, Any]:
    """Kept for backward compatibility: triggers real feed sync."""
    res = await sync_real_events(force=True)
    return {
        "added": res.get("inserted", 0),
        "updated": res.get("updated", 0),
        "message": f"Линия обновлена: загружено {res.get('total', 0)} реальных матчей",
    }
