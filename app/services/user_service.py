from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import HTTPException, status

from app.config import settings
from app.database import db_lock, get_db, utcnow, utcnow_iso


def _parse_iso(ts: str | None) -> datetime | None:
    if not ts:
        return None
    dt = datetime.fromisoformat(ts)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt


def _cooldown_remaining(last_ts: str | None, hours: int = 24) -> int:
    dt = _parse_iso(last_ts)
    if not dt:
        return 0
    unlock_at = dt + timedelta(hours=hours)
    remaining = int((unlock_at - utcnow()).total_seconds())
    return max(0, remaining)


def _format_user_row(row: Any, referrals_count: int = 0) -> dict[str, Any]:
    daily_cd = _cooldown_remaining(row["last_daily_bonus"], 24)
    free_cd = _cooldown_remaining(row["last_free_case"], 24)
    return {
        "id": row["id"],
        "tg_id": row["tg_id"],
        "username": row["username"] or "",
        "first_name": row["first_name"] or "Игрок",
        "balance": row["balance"],
        "total_wagered": row["total_wagered"],
        "total_won": row["total_won"],
        "referrer_id": row["referrer_id"],
        "is_admin": bool(row["is_admin"]),
        "created_at": row["created_at"],
        "can_claim_daily": daily_cd == 0,
        "daily_cooldown_seconds": daily_cd,
        "can_open_free_case": free_cd == 0,
        "free_case_cooldown_seconds": free_cd,
        "referrals_count": referrals_count,
    }


async def get_or_create_user(
    tg_id: int,
    username: str = "",
    first_name: str = "Игрок",
    referrer_tg_id: int | None = None,
    force_admin: bool = False,
) -> dict[str, Any]:
    now_iso = utcnow_iso()
    clean_username = username.lstrip("@").strip()
    clean_name = (first_name or "Игрок").strip()[:64]
    should_be_admin = 1 if (force_admin or tg_id in settings.admin_ids) else 0

    async with db_lock:
        async with get_db() as db:
            cur = await db.execute("SELECT * FROM users WHERE tg_id = ?", (tg_id,))
            existing = await cur.fetchone()

            if existing:
                new_admin = 1 if (existing["is_admin"] or should_be_admin) else 0
                if (
                    existing["username"] != clean_username
                    or existing["first_name"] != clean_name
                    or existing["is_admin"] != new_admin
                ):
                    await db.execute(
                        "UPDATE users SET username = ?, first_name = ?, is_admin = ? WHERE id = ?",
                        (clean_username, clean_name, new_admin, existing["id"]),
                    )
                    await db.commit()
                    cur = await db.execute("SELECT * FROM users WHERE id = ?", (existing["id"],))
                    existing = await cur.fetchone()

                ref_cur = await db.execute(
                    "SELECT COUNT(*) AS cnt FROM users WHERE referrer_id = ?",
                    (existing["id"],),
                )
                ref_row = await ref_cur.fetchone()
                return _format_user_row(existing, ref_row["cnt"])

            referrer_db_id: int | None = None
            if referrer_tg_id and referrer_tg_id != tg_id:
                ref_cur = await db.execute("SELECT id FROM users WHERE tg_id = ?", (referrer_tg_id,))
                ref_user = await ref_cur.fetchone()
                if ref_user:
                    referrer_db_id = ref_user["id"]

            start_bal = settings.starting_balance
            cur = await db.execute(
                """
                INSERT INTO users (
                    tg_id, username, first_name, balance, referrer_id, is_admin, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (tg_id, clean_username, clean_name, start_bal, referrer_db_id, should_be_admin, now_iso),
            )
            user_id = cur.lastrowid

            await db.execute(
                "INSERT INTO transactions (user_id, type, amount, description, created_at) VALUES (?, ?, ?, ?, ?)",
                (user_id, "welcome", start_bal, "Стартовый баланс Gift Zona", now_iso),
            )

            if referrer_db_id:
                ref_bonus = settings.referral_bonus
                await db.execute(
                    "UPDATE users SET balance = balance + ? WHERE id = ?",
                    (ref_bonus, referrer_db_id),
                )
                await db.execute(
                    "INSERT INTO transactions (user_id, type, amount, description, created_at) VALUES (?, ?, ?, ?, ?)",
                    (referrer_db_id, "referral", ref_bonus, f"Реферальный бонус за @{clean_username or tg_id}", now_iso),
                )

            await db.commit()
            cur = await db.execute("SELECT * FROM users WHERE id = ?", (user_id,))
            created = await cur.fetchone()
            return _format_user_row(created, 0)


async def get_user_by_id(user_id: int) -> dict[str, Any]:
    async with get_db() as db:
        cur = await db.execute("SELECT * FROM users WHERE id = ?", (user_id,))
        row = await cur.fetchone()
        if not row:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Пользователь не найден")
        ref_cur = await db.execute("SELECT COUNT(*) AS cnt FROM users WHERE referrer_id = ?", (user_id,))
        ref_row = await ref_cur.fetchone()
        return _format_user_row(row, ref_row["cnt"])


async def claim_daily_bonus(user_id: int) -> dict[str, Any]:
    now_iso = utcnow_iso()
    amount = settings.daily_bonus

    async with db_lock:
        async with get_db() as db:
            cur = await db.execute("SELECT * FROM users WHERE id = ?", (user_id,))
            user = await cur.fetchone()
            if not user:
                raise HTTPException(status_code=404, detail="Пользователь не найден")

            cd = _cooldown_remaining(user["last_daily_bonus"], 24)
            if cd > 0:
                hours = cd // 3600
                mins = (cd % 3600) // 60
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Ежедневный бонус уже получен. Следующий через {hours}ч {mins}м",
                )

            await db.execute(
                "UPDATE users SET balance = balance + ?, last_daily_bonus = ? WHERE id = ?",
                (amount, now_iso, user_id),
            )
            await db.execute(
                "INSERT INTO transactions (user_id, type, amount, description, created_at) VALUES (?, ?, ?, ?, ?)",
                (user_id, "daily_bonus", amount, "Ежедневный бонус", now_iso),
            )
            await db.commit()

            cur = await db.execute("SELECT balance FROM users WHERE id = ?", (user_id,))
            updated = await cur.fetchone()
            return {
                "reward": amount,
                "new_balance": updated["balance"],
                "message": f"Начислено +{amount} ⭐ ежедневного бонуса!",
            }


async def claim_demo_faucet(user_id: int, amount: int = 500) -> dict[str, Any]:
    if not settings.demo_mode:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Демо-пополнение доступно только в DEMO_MODE",
        )
    now_iso = utcnow_iso()
    safe_amount = max(50, min(amount, 2000))

    async with db_lock:
        async with get_db() as db:
            await db.execute("UPDATE users SET balance = balance + ? WHERE id = ?", (safe_amount, user_id))
            await db.execute(
                "INSERT INTO transactions (user_id, type, amount, description, created_at) VALUES (?, ?, ?, ?, ?)",
                (user_id, "faucet", safe_amount, "Виртуальное пополнение баланса", now_iso),
            )
            await db.commit()
            cur = await db.execute("SELECT balance FROM users WHERE id = ?", (user_id,))
            row = await cur.fetchone()
            return {
                "added": safe_amount,
                "new_balance": row["balance"],
                "message": f"Баланс пополнен на +{safe_amount} ⭐ (виртуальная валюта)",
            }


async def redeem_promocode(user_id: int, raw_code: str) -> dict[str, Any]:
    code = raw_code.strip().upper()
    if not code:
        raise HTTPException(status_code=400, detail="Введите промокод")
    now_iso = utcnow_iso()

    async with db_lock:
        async with get_db() as db:
            cur = await db.execute("SELECT * FROM promocodes WHERE code = ?", (code,))
            promo = await cur.fetchone()
            if not promo or not promo["is_active"]:
                raise HTTPException(status_code=404, detail="Промокод не найден или неактивен")

            if promo["uses_count"] >= promo["max_uses"]:
                raise HTTPException(status_code=400, detail="Лимит использований промокода исчерпан")

            used_cur = await db.execute(
                "SELECT id FROM promo_redemptions WHERE user_id = ? AND promo_id = ?",
                (user_id, promo["id"]),
            )
            if await used_cur.fetchone():
                raise HTTPException(status_code=400, detail="Вы уже активировали этот промокод")

            reward = promo["reward_stars"]
            await db.execute(
                "INSERT INTO promo_redemptions (user_id, promo_id, redeemed_at) VALUES (?, ?, ?)",
                (user_id, promo["id"], now_iso),
            )
            await db.execute(
                "UPDATE promocodes SET uses_count = uses_count + 1 WHERE id = ?",
                (promo["id"],),
            )
            await db.execute(
                "UPDATE users SET balance = balance + ? WHERE id = ?",
                (reward, user_id),
            )
            await db.execute(
                "INSERT INTO transactions (user_id, type, amount, description, created_at) VALUES (?, ?, ?, ?, ?)",
                (user_id, "promo", reward, f"Промокод {code}", now_iso),
            )
            await db.commit()

            cur = await db.execute("SELECT balance FROM users WHERE id = ?", (user_id,))
            row = await cur.fetchone()
            return {
                "code": code,
                "reward": reward,
                "new_balance": row["balance"],
                "message": f"Промокод {code} активирован! +{reward} ⭐",
            }


async def get_transactions(user_id: int, limit: int = 30) -> list[dict[str, Any]]:
    async with get_db() as db:
        cur = await db.execute(
            "SELECT id, type, amount, description, created_at FROM transactions WHERE user_id = ? ORDER BY id DESC LIMIT ?",
            (user_id, limit),
        )
        rows = await cur.fetchall()
        return [dict(r) for r in rows]


async def admin_give_stars(tg_id: int, amount: int) -> dict[str, Any]:
    now_iso = utcnow_iso()
    async with db_lock:
        async with get_db() as db:
            cur = await db.execute("SELECT id, balance, username, first_name FROM users WHERE tg_id = ?", (tg_id,))
            user = await cur.fetchone()
            if not user:
                raise HTTPException(status_code=404, detail=f"Пользователь tg_id={tg_id} не найден")
            new_balance = max(0, user["balance"] + amount)
            await db.execute("UPDATE users SET balance = ? WHERE id = ?", (new_balance, user["id"]))
            await db.execute(
                "INSERT INTO transactions (user_id, type, amount, description, created_at) VALUES (?, ?, ?, ?, ?)",
                (user["id"], "admin_adjust", amount, "Начисление администратором", now_iso),
            )
            await db.commit()
            return {"tg_id": tg_id, "new_balance": new_balance, "delta": amount}


async def admin_create_promocode(code: str, reward_stars: int, max_uses: int) -> dict[str, Any]:
    clean_code = code.strip().upper()
    async with db_lock:
        async with get_db() as db:
            await db.execute(
                """
                INSERT INTO promocodes (code, reward_stars, max_uses, uses_count, is_active)
                VALUES (?, ?, ?, 0, 1)
                ON CONFLICT(code) DO UPDATE SET reward_stars=excluded.reward_stars, max_uses=excluded.max_uses, is_active=1
                """,
                (clean_code, reward_stars, max_uses),
            )
            await db.commit()
            return {"code": clean_code, "reward_stars": reward_stars, "max_uses": max_uses}
