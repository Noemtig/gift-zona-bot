from __future__ import annotations

import random
from datetime import timedelta
from typing import Any, Optional

from fastapi import HTTPException, status

from app.database import db_lock, get_db, utcnow, utcnow_iso

SPORT_LABELS = {
    "hockey": "🏒 Хоккей",
    "football": "⚽ Футбол",
    "esports": "🎮 Киберспорт",
    "basketball": "🏀 Баскетбол",
}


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
                   e.home_emoji, e.away_emoji, e.score_home, e.score_away,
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

            summary = f"{score_home}:{score_away}"
            await db.execute(
                """
                UPDATE sports_events
                SET status = 'finished', score_home = ?, score_away = ?,
                    match_clock = 'Завершён', result_summary = ?
                WHERE id = ?
                """,
                (score_home, score_away, summary, event_id),
            )

            bets_cur = await db.execute(
                """
                SELECT b.*, u.tg_id
                FROM bets b
                JOIN users u ON u.id = b.user_id
                WHERE b.event_id = ? AND b.status = 'pending'
                """,
                (event_id,),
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

            await db.commit()

            updated_cur = await db.execute("SELECT * FROM sports_events WHERE id = ?", (event_id,))
            updated_event = dict(await updated_cur.fetchone())
            updated_event["sport_label"] = SPORT_LABELS.get(updated_event["sport"], updated_event["sport"])

            return {
                "event": updated_event,
                "settled_bets_count": len(settled_list),
                "settled_bets": settled_list,
                "message": f"Матч {ev['team_home']} — {ev['team_away']} завершён со счётом {summary}",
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

    if sport == "esports":
        # BO3: 2:0, 2:1, 0:2, 1:2 respecting current maps
        if winner == "home":
            sh = 2
            sa = max(cur_a, random.choice([0, 1]))
            if sa >= 2:
                sa = 1
        else:
            sa = 2
            sh = max(cur_h, random.choice([0, 1]))
            if sh >= 2:
                sh = 1
        return sh, sa

    if sport == "basketball":
        base_h = max(cur_h + 20, random.randint(78, 108))
        base_a = max(cur_a + 20, random.randint(78, 108))
        if winner == "home" and base_h <= base_a:
            base_h = base_a + random.randint(2, 12)
        elif winner == "away" and base_a <= base_h:
            base_a = base_h + random.randint(2, 12)
        elif base_h == base_a:
            base_h += 3
        return base_h, base_a

    if sport == "hockey":
        sh = cur_h + random.randint(0, 3)
        sa = cur_a + random.randint(0, 3)
        if winner == "home" and sh <= sa:
            sh = sa + random.randint(1, 2)
        elif winner == "away" and sa <= sh:
            sa = sh + random.randint(1, 2)
        elif winner == "draw":
            top = max(sh, sa, 1)
            sh = sa = top
        return sh, sa

    # Football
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
    now = utcnow()
    now_iso = now.isoformat()

    pool = [
        ("hockey", "КХЛ", "Ак Барс", "Салават Юлаев", "🐆", "💚", (now - timedelta(minutes=15)).isoformat(), "live", 1, 0, "1-й период • 15'", 2.05, 3.85, 2.95, 1.90, 1.90, 4.5),
        ("hockey", "NHL", "Торонто Мейпл Лифс", "Бостон Брюинз", "🍁", "🐻", (now + timedelta(hours=3)).isoformat(), "upcoming", 0, 0, "Скоро", 2.15, 4.05, 2.75, 1.85, 1.95, 5.5),
        ("football", "РПЛ", "Динамо Москва", "Локомотив", "🔵", "🚂", (now - timedelta(minutes=42)).isoformat(), "live", 1, 1, "42'", 2.20, 3.35, 3.10, 1.85, 1.95, 2.5),
        ("football", "Серия А", "Интер", "Милан", "🐍", "🔴", (now + timedelta(hours=4)).isoformat(), "upcoming", 0, 0, "Сегодня", 1.90, 3.55, 3.80, 1.80, 2.00, 2.5),
        ("esports", "CS2 • IEM", "FaZe Clan", "G2 Esports", "🔴", "🥷", (now - timedelta(minutes=22)).isoformat(), "live", 1, 1, "Карта 3 • BO3", 1.88, None, 1.88, 1.75, 2.05, 2.5),
        ("basketball", "NBA", "Денвер Наггетс", "Голден Стэйт", "⛏️", "🌉", (now + timedelta(hours=5)).isoformat(), "upcoming", 0, 0, "Ночь", 1.74, None, 2.10, 1.92, 1.88, 228.5),
    ]
    sample = random.sample(pool, k=4)

    async with db_lock:
        async with get_db() as db:
            await db.executemany(
                """
                INSERT INTO sports_events (
                    sport, league, team_home, team_away, home_emoji, away_emoji,
                    start_time, status, score_home, score_away, match_clock,
                    odds_home, odds_draw, odds_away, odds_over, odds_under, total_line, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                [(*ev, now_iso) for ev in sample],
            )
            await db.commit()

    return {"added": len(sample), "message": f"Добавлено {len(sample)} новых матчей в линию!"}
