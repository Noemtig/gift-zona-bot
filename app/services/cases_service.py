from __future__ import annotations

import random
import re
from typing import Any

from fastapi import HTTPException, status

from app.database import db_lock, get_db, utcnow_iso
from app.services.user_service import _cooldown_remaining

WIN_INDEX = 36
STRIP_LENGTH = 45
USERNAME_RE = re.compile(r"^[a-zA-Z0-9_]{3,32}$")


async def list_cases() -> list[dict[str, Any]]:
    async with get_db() as db:
        cur = await db.execute(
            "SELECT * FROM cases WHERE is_active = 1 ORDER BY sort_order ASC, id ASC"
        )
        cases = [dict(r) for r in await cur.fetchall()]

        items_cur = await db.execute(
            """
            SELECT ci.case_id, ci.weight, g.*
            FROM case_items ci
            JOIN gifts g ON g.id = ci.gift_id
            ORDER BY g.price_stars DESC
            """
        )
        items_by_case: dict[int, list[dict[str, Any]]] = {}
        for r in await items_cur.fetchall():
            d = dict(r)
            cid = d.pop("case_id")
            items_by_case.setdefault(cid, []).append(d)

        for c in cases:
            raw_items = items_by_case.get(c["id"], [])
            total_w = sum(i["weight"] for i in raw_items) or 1.0
            for item in raw_items:
                item["chance_pct"] = round((item["weight"] / total_w) * 100, 2)
            c["items"] = raw_items
            c["is_free_daily"] = bool(c["is_free_daily"])

        return cases


async def get_live_drops(limit: int = 20) -> list[dict[str, Any]]:
    async with get_db() as db:
        cur = await db.execute(
            """
            SELECT id, username_display, case_name, gift_id, gift_name,
                   gift_emoji, gift_rarity, gift_price, created_at
            FROM live_drops
            ORDER BY id DESC
            LIMIT ?
            """,
            (limit,),
        )
        return [dict(r) for r in await cur.fetchall()]


async def open_case(user_id: int, case_id: int) -> dict[str, Any]:
    now_iso = utcnow_iso()

    async with db_lock:
        async with get_db() as db:
            cur = await db.execute(
                "SELECT * FROM cases WHERE id = ? AND is_active = 1",
                (case_id,),
            )
            case_row = await cur.fetchone()
            if not case_row:
                raise HTTPException(status_code=404, detail="Кейс не найден или отключён")

            items_cur = await db.execute(
                """
                SELECT ci.weight, g.*
                FROM case_items ci
                JOIN gifts g ON g.id = ci.gift_id
                WHERE ci.case_id = ?
                """,
                (case_id,),
            )
            items = [dict(r) for r in await items_cur.fetchall()]
            if not items:
                raise HTTPException(status_code=400, detail="В кейсе пока нет подарков")

            user_cur = await db.execute("SELECT * FROM users WHERE id = ?", (user_id,))
            user = await user_cur.fetchone()
            if not user:
                raise HTTPException(status_code=404, detail="Пользователь не найден")

            price = case_row["price_stars"]
            if case_row["is_free_daily"]:
                cd = _cooldown_remaining(user["last_free_case"], 24)
                if cd > 0:
                    hours = cd // 3600
                    mins = (cd % 3600) // 60
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail=f"Бесплатный кейс уже открыт. Доступен через {hours}ч {mins}м",
                    )
                await db.execute(
                    "UPDATE users SET last_free_case = ? WHERE id = ?",
                    (now_iso, user_id),
                )
            else:
                upd = await db.execute(
                    """
                    UPDATE users
                    SET balance = balance - ?, total_wagered = total_wagered + ?
                    WHERE id = ? AND balance >= ?
                    """,
                    (price, price, user_id, price),
                )
                if upd.rowcount == 0:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail=f"Недостаточно звёзд. Нужно {price} ⭐, у вас {user['balance']} ⭐",
                    )
                await db.execute(
                    "INSERT INTO transactions (user_id, type, amount, description, created_at) VALUES (?, ?, ?, ?, ?)",
                    (user_id, "case_open", -price, f"Открытие кейса «{case_row['name']}»", now_iso),
                )

            weights = [i["weight"] for i in items]
            won_gift = dict(random.choices(items, weights=weights, k=1)[0])
            won_gift.pop("weight", None)

            inv_cur = await db.execute(
                """
                INSERT INTO inventory (user_id, gift_id, case_id, status, acquired_at)
                VALUES (?, ?, ?, 'owned', ?)
                """,
                (user_id, won_gift["id"], case_id, now_iso),
            )
            inventory_id = inv_cur.lastrowid

            await db.execute(
                "UPDATE users SET total_won = total_won + ? WHERE id = ?",
                (won_gift["price_stars"], user_id),
            )

            display_name = f"@{user['username']}" if user["username"] else (user["first_name"] or f"User{user['tg_id']}")
            await db.execute(
                """
                INSERT INTO live_drops (
                    user_id, username_display, case_name, gift_id,
                    gift_name, gift_emoji, gift_rarity, gift_price, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    user_id,
                    display_name,
                    case_row["name"],
                    won_gift["id"],
                    won_gift["name"],
                    won_gift["emoji"],
                    won_gift["rarity"],
                    won_gift["price_stars"],
                    now_iso,
                ),
            )

            await db.commit()

            bal_cur = await db.execute("SELECT balance FROM users WHERE id = ?", (user_id,))
            new_balance = (await bal_cur.fetchone())["balance"]

    # Build roulette strip of 45 items with won_gift pinned at WIN_INDEX
    strip: list[dict[str, Any]] = []
    for idx in range(STRIP_LENGTH):
        if idx == WIN_INDEX:
            strip.append(won_gift)
        else:
            pick = dict(random.choices(items, weights=weights, k=1)[0])
            pick.pop("weight", None)
            strip.append(pick)

    return {
        "case": {
            "id": case_row["id"],
            "name": case_row["name"],
            "price_stars": price,
            "is_free_daily": bool(case_row["is_free_daily"]),
        },
        "won_gift": won_gift,
        "inventory_item": {
            "id": inventory_id,
            "gift_id": won_gift["id"],
            "name": won_gift["name"],
            "emoji": won_gift["emoji"],
            "rarity": won_gift["rarity"],
            "price_stars": won_gift["price_stars"],
            "accent_color": won_gift["accent_color"],
            "status": "owned",
            "acquired_at": now_iso,
        },
        "new_balance": new_balance,
        "strip": strip,
        "win_index": WIN_INDEX,
    }


async def get_inventory(user_id: int) -> dict[str, Any]:
    async with get_db() as db:
        cur = await db.execute(
            """
            SELECT i.id, i.gift_id, i.case_id, i.status, i.acquired_at,
                   g.name, g.emoji, g.rarity, g.price_stars, g.description, g.accent_color,
                   c.name AS case_name
            FROM inventory i
            JOIN gifts g ON g.id = i.gift_id
            LEFT JOIN cases c ON c.id = i.case_id
            WHERE i.user_id = ? AND i.status IN ('owned', 'withdraw_pending', 'withdrawn')
            ORDER BY CASE i.status WHEN 'owned' THEN 0 WHEN 'withdraw_pending' THEN 1 ELSE 2 END, i.id DESC
            """,
            (user_id,),
        )
        items = [dict(r) for r in await cur.fetchall()]

        w_cur = await db.execute(
            """
            SELECT w.*, g.name AS gift_name, g.emoji AS gift_emoji, g.rarity AS gift_rarity, g.price_stars AS gift_price
            FROM withdrawals w
            JOIN gifts g ON g.id = w.gift_id
            WHERE w.user_id = ?
            ORDER BY w.id DESC
            """,
            (user_id,),
        )
        withdrawals = [dict(r) for r in await w_cur.fetchall()]

        total_owned_value = sum(i["price_stars"] for i in items if i["status"] == "owned")
        owned_count = sum(1 for i in items if i["status"] == "owned")

        return {
            "items": items,
            "withdrawals": withdrawals,
            "owned_count": owned_count,
            "total_owned_value": total_owned_value,
        }


async def sell_inventory_item(user_id: int, inventory_id: int) -> dict[str, Any]:
    now_iso = utcnow_iso()

    async with db_lock:
        async with get_db() as db:
            cur = await db.execute(
                """
                SELECT i.id, i.user_id, i.status, g.name, g.emoji, g.price_stars
                FROM inventory i
                JOIN gifts g ON g.id = i.gift_id
                WHERE i.id = ? AND i.user_id = ?
                """,
                (inventory_id, user_id),
            )
            item = await cur.fetchone()
            if not item:
                raise HTTPException(status_code=404, detail="Подарок в инвентаре не найден")

            upd = await db.execute(
                "UPDATE inventory SET status = 'sold' WHERE id = ? AND user_id = ? AND status = 'owned'",
                (inventory_id, user_id),
            )
            if upd.rowcount == 0:
                raise HTTPException(
                    status_code=400,
                    detail="Нельзя продать этот подарок (возможно, он уже продан или поставлен на вывод)",
                )

            price = item["price_stars"]
            await db.execute("UPDATE users SET balance = balance + ? WHERE id = ?", (price, user_id))
            await db.execute(
                "INSERT INTO transactions (user_id, type, amount, description, created_at) VALUES (?, ?, ?, ?, ?)",
                (user_id, "gift_sell", price, f"Продажа подарка {item['emoji']} {item['name']}", now_iso),
            )
            await db.commit()

            bal_cur = await db.execute("SELECT balance FROM users WHERE id = ?", (user_id,))
            new_balance = (await bal_cur.fetchone())["balance"]

            return {
                "sold_id": inventory_id,
                "earned": price,
                "new_balance": new_balance,
                "message": f"Подарок {item['emoji']} {item['name']} продан за +{price} ⭐",
            }


async def sell_inventory_bulk(
    user_id: int,
    inventory_ids: list[int] | None = None,
    sell_all: bool = False,
) -> dict[str, Any]:
    now_iso = utcnow_iso()
    clean_ids = list(dict.fromkeys(int(x) for x in (inventory_ids or [])))
    if not sell_all and not clean_ids:
        raise HTTPException(status_code=400, detail="Выберите хотя бы один подарок для продажи")

    async with db_lock:
        async with get_db() as db:
            if sell_all:
                cur = await db.execute(
                    """
                    SELECT i.id, g.name, g.emoji, g.price_stars
                    FROM inventory i
                    JOIN gifts g ON g.id = i.gift_id
                    WHERE i.user_id = ? AND i.status = 'owned'
                    """,
                    (user_id,),
                )
            else:
                placeholders = ",".join("?" for _ in clean_ids)
                cur = await db.execute(
                    f"""
                    SELECT i.id, g.name, g.emoji, g.price_stars
                    FROM inventory i
                    JOIN gifts g ON g.id = i.gift_id
                    WHERE i.user_id = ? AND i.status = 'owned' AND i.id IN ({placeholders})
                    """,
                    (user_id, *clean_ids),
                )

            rows = await cur.fetchall()
            if not rows:
                raise HTTPException(status_code=400, detail="Нет доступных подарков для продажи")

            sold_ids = [r["id"] for r in rows]
            sold_count = len(rows)
            earned = sum(int(r["price_stars"]) for r in rows)

            id_placeholders = ",".join("?" for _ in sold_ids)
            await db.execute(
                f"UPDATE inventory SET status = 'sold' WHERE user_id = ? AND status = 'owned' AND id IN ({id_placeholders})",
                (user_id, *sold_ids),
            )
            await db.execute("UPDATE users SET balance = balance + ? WHERE id = ?", (earned, user_id))
            desc = (
                f"Продажа подарка {rows[0]['emoji']} {rows[0]['name']}"
                if sold_count == 1
                else f"Массовая продажа подарков ({sold_count} шт.)"
            )
            await db.execute(
                "INSERT INTO transactions (user_id, type, amount, description, created_at) VALUES (?, ?, ?, ?, ?)",
                (user_id, "gift_sell", earned, desc, now_iso),
            )
            await db.commit()

            bal_cur = await db.execute("SELECT balance FROM users WHERE id = ?", (user_id,))
            new_balance = (await bal_cur.fetchone())["balance"]

            return {
                "sold_ids": sold_ids,
                "sold_count": sold_count,
                "earned": earned,
                "new_balance": new_balance,
                "message": f"Продано подарков: {sold_count} шт. на сумму +{earned} ⭐",
            }


async def request_withdrawal(user_id: int, inventory_id: int, raw_username: str) -> dict[str, Any]:
    clean_target = raw_username.strip().lstrip("@")
    if not USERNAME_RE.match(clean_target):
        raise HTTPException(
            status_code=400,
            detail="Укажите корректный Telegram @username (от 3 до 32 латинских символов/цифр/_)",
        )

    now_iso = utcnow_iso()

    async with db_lock:
        async with get_db() as db:
            cur = await db.execute(
                """
                SELECT i.id, i.gift_id, i.status, g.name, g.emoji, g.price_stars
                FROM inventory i
                JOIN gifts g ON g.id = i.gift_id
                WHERE i.id = ? AND i.user_id = ?
                """,
                (inventory_id, user_id),
            )
            item = await cur.fetchone()
            if not item:
                raise HTTPException(status_code=404, detail="Подарок не найден")

            upd = await db.execute(
                "UPDATE inventory SET status = 'withdraw_pending' WHERE id = ? AND user_id = ? AND status = 'owned'",
                (inventory_id, user_id),
            )
            if upd.rowcount == 0:
                raise HTTPException(
                    status_code=400,
                    detail="Этот подарок уже выведен, продан или ожидает обработки",
                )

            w_cur = await db.execute(
                """
                INSERT INTO withdrawals (user_id, inventory_id, gift_id, target_username, status, created_at)
                VALUES (?, ?, ?, ?, 'pending', ?)
                """,
                (user_id, inventory_id, item["gift_id"], f"@{clean_target}", now_iso),
            )
            withdrawal_id = w_cur.lastrowid
            await db.commit()

            return {
                "withdrawal": {
                    "id": withdrawal_id,
                    "inventory_id": inventory_id,
                    "gift_name": item["name"],
                    "gift_emoji": item["emoji"],
                    "gift_price": item["price_stars"],
                    "target_username": f"@{clean_target}",
                    "status": "pending",
                    "created_at": now_iso,
                },
                "message": f"Заявка #{withdrawal_id} на вывод {item['emoji']} {item['name']} для @{clean_target} создана!",
            }


async def list_withdrawals(status_filter: str | None = None) -> list[dict[str, Any]]:
    async with get_db() as db:
        query = """
            SELECT w.*, u.tg_id AS user_tg_id, u.username AS user_username, u.first_name AS user_first_name,
                   g.name AS gift_name, g.emoji AS gift_emoji, g.rarity AS gift_rarity, g.price_stars AS gift_price
            FROM withdrawals w
            JOIN users u ON u.id = w.user_id
            JOIN gifts g ON g.id = w.gift_id
        """
        params: list[Any] = []
        if status_filter:
            query += " WHERE w.status = ?"
            params.append(status_filter)
        query += " ORDER BY CASE w.status WHEN 'pending' THEN 0 ELSE 1 END, w.id DESC LIMIT 50"
        cur = await db.execute(query, params)
        return [dict(r) for r in await cur.fetchall()]


async def process_withdrawal(withdrawal_id: int, approve: bool, admin_note: str = "") -> dict[str, Any]:
    now_iso = utcnow_iso()
    new_w_status = "approved" if approve else "rejected"
    new_inv_status = "withdrawn" if approve else "owned"

    async with db_lock:
        async with get_db() as db:
            cur = await db.execute(
                """
                SELECT w.*, u.tg_id AS user_tg_id, g.name AS gift_name, g.emoji AS gift_emoji
                FROM withdrawals w
                JOIN users u ON u.id = w.user_id
                JOIN gifts g ON g.id = w.gift_id
                WHERE w.id = ?
                """,
                (withdrawal_id,),
            )
            w = await cur.fetchone()
            if not w:
                raise HTTPException(status_code=404, detail="Заявка на вывод не найдена")
            if w["status"] != "pending":
                raise HTTPException(status_code=400, detail="Заявка уже обработана")

            await db.execute(
                "UPDATE withdrawals SET status = ?, admin_note = ?, processed_at = ? WHERE id = ?",
                (new_w_status, admin_note.strip(), now_iso, withdrawal_id),
            )
            await db.execute(
                "UPDATE inventory SET status = ? WHERE id = ?",
                (new_inv_status, w["inventory_id"]),
            )
            await db.commit()

            return {
                "id": withdrawal_id,
                "status": new_w_status,
                "user_tg_id": w["user_tg_id"],
                "gift_name": w["gift_name"],
                "gift_emoji": w["gift_emoji"],
                "target_username": w["target_username"],
                "message": (
                    f"Заявка #{withdrawal_id} одобрена"
                    if approve
                    else f"Заявка #{withdrawal_id} отклонена, подарок возвращён в инвентарь"
                ),
            }
