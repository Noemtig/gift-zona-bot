from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import AsyncIterator

import aiosqlite

from app.config import settings

db_lock = asyncio.Lock()

SCHEMA_SQL = """
PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;

CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tg_id INTEGER UNIQUE NOT NULL,
    username TEXT DEFAULT '',
    first_name TEXT DEFAULT 'Игрок',
    balance INTEGER NOT NULL DEFAULT 0,
    total_wagered INTEGER NOT NULL DEFAULT 0,
    total_won INTEGER NOT NULL DEFAULT 0,
    referrer_id INTEGER DEFAULT NULL,
    last_daily_bonus TEXT DEFAULT NULL,
    last_free_case TEXT DEFAULT NULL,
    is_admin INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS gifts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    slug TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    emoji TEXT NOT NULL,
    rarity TEXT NOT NULL,
    price_stars INTEGER NOT NULL,
    description TEXT DEFAULT '',
    accent_color TEXT NOT NULL DEFAULT '#64748b'
);

CREATE TABLE IF NOT EXISTS cases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    slug TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    subtitle TEXT DEFAULT '',
    emoji TEXT NOT NULL,
    price_stars INTEGER NOT NULL,
    badge TEXT DEFAULT '',
    gradient TEXT NOT NULL,
    is_free_daily INTEGER NOT NULL DEFAULT 0,
    sort_order INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS case_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    case_id INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
    gift_id INTEGER NOT NULL REFERENCES gifts(id) ON DELETE CASCADE,
    weight REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS inventory (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    gift_id INTEGER NOT NULL REFERENCES gifts(id) ON DELETE CASCADE,
    case_id INTEGER REFERENCES cases(id) ON DELETE SET NULL,
    status TEXT NOT NULL DEFAULT 'owned',
    acquired_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS withdrawals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    inventory_id INTEGER NOT NULL REFERENCES inventory(id) ON DELETE CASCADE,
    gift_id INTEGER NOT NULL REFERENCES gifts(id) ON DELETE CASCADE,
    target_username TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    admin_note TEXT DEFAULT '',
    created_at TEXT NOT NULL,
    processed_at TEXT DEFAULT NULL
);

CREATE TABLE IF NOT EXISTS live_drops (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    username_display TEXT NOT NULL,
    case_name TEXT NOT NULL,
    gift_id INTEGER REFERENCES gifts(id) ON DELETE SET NULL,
    gift_name TEXT NOT NULL,
    gift_emoji TEXT NOT NULL,
    gift_rarity TEXT NOT NULL,
    gift_price INTEGER NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sports_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sport TEXT NOT NULL,
    league TEXT NOT NULL,
    team_home TEXT NOT NULL,
    team_away TEXT NOT NULL,
    home_emoji TEXT NOT NULL DEFAULT '🏟️',
    away_emoji TEXT NOT NULL DEFAULT '⚡',
    start_time TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'upcoming',
    score_home INTEGER NOT NULL DEFAULT 0,
    score_away INTEGER NOT NULL DEFAULT 0,
    match_clock TEXT DEFAULT '',
    odds_home REAL NOT NULL,
    odds_draw REAL DEFAULT NULL,
    odds_away REAL NOT NULL,
    odds_over REAL DEFAULT NULL,
    odds_under REAL DEFAULT NULL,
    total_line REAL DEFAULT NULL,
    result_summary TEXT DEFAULT '',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS bets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    event_id INTEGER NOT NULL REFERENCES sports_events(id) ON DELETE CASCADE,
    market TEXT NOT NULL,
    selection TEXT NOT NULL,
    selection_label TEXT NOT NULL,
    odds REAL NOT NULL,
    stake INTEGER NOT NULL,
    potential_win INTEGER NOT NULL,
    payout INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL,
    settled_at TEXT DEFAULT NULL
);

CREATE TABLE IF NOT EXISTS promocodes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT UNIQUE NOT NULL,
    reward_stars INTEGER NOT NULL,
    max_uses INTEGER NOT NULL DEFAULT 100,
    uses_count INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS promo_redemptions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    promo_id INTEGER NOT NULL REFERENCES promocodes(id) ON DELETE CASCADE,
    redeemed_at TEXT NOT NULL,
    UNIQUE(user_id, promo_id)
);

CREATE TABLE IF NOT EXISTS transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    type TEXT NOT NULL,
    amount INTEGER NOT NULL,
    description TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_inventory_user ON inventory(user_id, status);
CREATE INDEX IF NOT EXISTS idx_bets_user ON bets(user_id, status);
CREATE INDEX IF NOT EXISTS idx_bets_event ON bets(event_id, status);
CREATE INDEX IF NOT EXISTS idx_events_sport ON sports_events(sport, status);
CREATE INDEX IF NOT EXISTS idx_live_drops_id ON live_drops(id DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_withdrawals_active_inv ON withdrawals(inventory_id) WHERE status = 'pending';
"""


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def utcnow_iso() -> str:
    return utcnow().isoformat()


def get_db_path() -> Path:
    path = settings.resolved_db_path
    path.parent.mkdir(parents=True, exist_ok=True)
    return path


@asynccontextmanager
async def get_db() -> AsyncIterator[aiosqlite.Connection]:
    conn = await aiosqlite.connect(get_db_path(), timeout=30.0)
    conn.row_factory = aiosqlite.Row
    await conn.execute("PRAGMA foreign_keys = ON;")
    try:
        yield conn
    finally:
        await conn.close()


async def init_db() -> None:
    async with get_db() as db:
        await db.executescript(SCHEMA_SQL)
        await db.commit()


async def seed_data() -> None:
    now = utcnow()
    now_iso = now.isoformat()

    async with db_lock:
        async with get_db() as db:
            # 1. Gifts (20 items across 5 rarities)
            cur = await db.execute("SELECT COUNT(*) AS cnt FROM gifts")
            row = await cur.fetchone()
            if row["cnt"] == 0:
                gifts_data = [
                    ("teddy-bear", "Плюшевый мишка", "🧸", "common", 25, "Классический мягкий подарок Telegram.", "#64748b"),
                    ("heart-box", "Сердечко", "💝", "common", 30, "Милый подарок с бантиком.", "#64748b"),
                    ("red-rose", "Красная роза", "🌹", "common", 40, "Элегантный знак внимания.", "#64748b"),
                    ("lollipop", "Леденец", "🍭", "common", 50, "Сладкий бонус из стартового бокса.", "#64748b"),
                    ("champagne", "Шампанское", "🍾", "rare", 90, "Праздничная бутылка для победителей.", "#38bdf8"),
                    ("bouquet", "Букет цветов", "💐", "rare", 120, "Яркий букет для коллекции.", "#38bdf8"),
                    ("party-cake", "Праздничный торт", "🎂", "rare", 150, "Подарок со свечами и удачей.", "#38bdf8"),
                    ("hockey-stick", "Золотая клюшка", "🏒", "rare", 180, "Спортивный трофей хоккейной лиги.", "#38bdf8"),
                    ("champion-cup", "Кубок чемпиона", "🏆", "epic", 280, "Награда лучшего прогнозиста.", "#a855f7"),
                    ("crystal-ball", "Магический шар", "🔮", "epic", 350, "Предсказывает точные исходы матчей.", "#a855f7"),
                    ("neon-ring", "Неоновое кольцо", "💍", "epic", 450, "Редкий коллекционный аксессуар.", "#a855f7"),
                    ("cyber-crown", "Кибер-корона", "👑", "epic", 600, "Атрибут короля арены.", "#a855f7"),
                    ("diamond-gem", "Голубой бриллиант", "💎", "legendary", 850, "Чистый карат из закрытой серии.", "#f59e0b"),
                    ("golden-star", "Звезда VIP", "🌟", "legendary", 1100, "Сияющий символ клуба Gift Zona.", "#f59e0b"),
                    ("plush-pepe", "Plush Pepe", "🐸", "legendary", 1500, "Легендарная коллекционная лягушка.", "#f59e0b"),
                    ("swiss-watch", "Swiss Watch", "⌚", "legendary", 2000, "Элитные швейцарские часы NFT.", "#f59e0b"),
                    ("astral-shard", "Astral Shard", "💠", "mythic", 3200, "Мифический осколок редкой коллекции.", "#f43f5e"),
                    ("neon-unicorn", "Neon Unicorn NFT", "🦄", "mythic", 5000, "Ультра-редкий неоновый единорог.", "#f43f5e"),
                    ("golden-dragon", "Золотой дракон NFT", "🐉", "mythic", 8500, "Древний хранитель главного джекпота.", "#f43f5e"),
                    ("durovs-cap", "Durov's Cap NFT", "💫", "mythic", 15000, "Культовый мифический артефакт Telegram.", "#f43f5e"),
                ]
                await db.executemany(
                    """
                    INSERT INTO gifts (slug, name, emoji, rarity, price_stars, description, accent_color)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    gifts_data,
                )

            # Map gift slugs to IDs
            cur = await db.execute("SELECT id, slug, name, emoji, rarity, price_stars FROM gifts")
            gift_rows = await cur.fetchall()
            gift_by_slug = {r["slug"]: r for r in gift_rows}

            # 2. Cases (6 cases)
            cur = await db.execute("SELECT COUNT(*) AS cnt FROM cases")
            row = await cur.fetchone()
            if row["cnt"] == 0:
                cases_data = [
                    ("free-daily", "Бесплатный день", "Раз в 24 часа • без затрат", "🎁", 0, "FREE", "linear-gradient(135deg, #065f46 0%, #10b981 100%)", 1, 1),
                    ("starter-box", "Стартовый", "Лёгкий вход • быстрые плюсы", "📦", 50, "HIT", "linear-gradient(135deg, #1e3a8a 0%, #3b82f6 100%)", 0, 2),
                    ("gift-box", "Подарочный бокс", "Популярные Telegram-подарки", "🎀", 150, "TOP", "linear-gradient(135deg, #581c87 0%, #a855f7 100%)", 0, 3),
                    ("sport-pack", "Спорт-Пак", "Трофеи для фанатов ставок", "🏆", 250, "SPORT", "linear-gradient(135deg, #0f766e 0%, #06b6d4 100%)", 0, 4),
                    ("neon-zone", "Неоновая Зона", "Высокий шанс на Legendary", "⚡", 500, "NEW", "linear-gradient(135deg, #831843 0%, #ec4899 100%)", 0, 5),
                    ("vip-nft", "VIP NFT", "Только элитные и мифические призы", "👑", 1500, "VIP", "linear-gradient(135deg, #78350f 0%, #f59e0b 100%)", 0, 6),
                ]
                await db.executemany(
                    """
                    INSERT INTO cases (slug, name, subtitle, emoji, price_stars, badge, gradient, is_free_daily, sort_order)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    cases_data,
                )

            cur = await db.execute("SELECT id, slug FROM cases")
            case_by_slug = {r["slug"]: r["id"] for r in await cur.fetchall()}

            # 3. Case items weights
            cur = await db.execute("SELECT COUNT(*) AS cnt FROM case_items")
            row = await cur.fetchone()
            if row["cnt"] == 0:
                case_items_map: dict[str, list[tuple[str, float]]] = {
                    "free-daily": [
                        ("teddy-bear", 42),
                        ("heart-box", 28),
                        ("red-rose", 16),
                        ("lollipop", 9),
                        ("champagne", 3.5),
                        ("bouquet", 1.3),
                        ("champion-cup", 0.2),
                    ],
                    "starter-box": [
                        ("teddy-bear", 30),
                        ("red-rose", 26),
                        ("lollipop", 20),
                        ("champagne", 13),
                        ("bouquet", 7),
                        ("party-cake", 3),
                        ("champion-cup", 0.8),
                        ("diamond-gem", 0.2),
                    ],
                    "gift-box": [
                        ("lollipop", 18),
                        ("champagne", 24),
                        ("bouquet", 22),
                        ("party-cake", 16),
                        ("champion-cup", 11),
                        ("neon-ring", 5.5),
                        ("diamond-gem", 2.5),
                        ("plush-pepe", 1.0),
                    ],
                    "sport-pack": [
                        ("champagne", 16),
                        ("hockey-stick", 28),
                        ("party-cake", 14),
                        ("champion-cup", 22),
                        ("crystal-ball", 10),
                        ("cyber-crown", 6),
                        ("golden-star", 3),
                        ("swiss-watch", 1),
                    ],
                    "neon-zone": [
                        ("bouquet", 12),
                        ("champion-cup", 22),
                        ("crystal-ball", 20),
                        ("neon-ring", 18),
                        ("cyber-crown", 14),
                        ("diamond-gem", 8),
                        ("plush-pepe", 4),
                        ("astral-shard", 1.6),
                        ("neon-unicorn", 0.4),
                    ],
                    "vip-nft": [
                        ("cyber-crown", 26),
                        ("diamond-gem", 24),
                        ("golden-star", 20),
                        ("plush-pepe", 14),
                        ("swiss-watch", 9),
                        ("astral-shard", 4),
                        ("neon-unicorn", 2),
                        ("golden-dragon", 0.8),
                        ("durovs-cap", 0.2),
                    ],
                }
                rows_to_insert = []
                for c_slug, items in case_items_map.items():
                    cid = case_by_slug[c_slug]
                    for g_slug, weight in items:
                        gid = gift_by_slug[g_slug]["id"]
                        rows_to_insert.append((cid, gid, weight))
                await db.executemany(
                    "INSERT INTO case_items (case_id, gift_id, weight) VALUES (?, ?, ?)",
                    rows_to_insert,
                )

            # 4. Sports events (12 events: hockey, football, esports, basketball)
            cur = await db.execute("SELECT COUNT(*) AS cnt FROM sports_events")
            row = await cur.fetchone()
            if row["cnt"] == 0:
                events_data = [
                    # Hockey (4)
                    ("hockey", "КХЛ • Плей-офф", "СКА", "ЦСКА", "🔵", "🔴", (now - timedelta(minutes=34)).isoformat(), "live", 2, 1, "2-й период • 34'", 1.85, 4.10, 3.25, 1.92, 1.88, 4.5),
                    ("hockey", "КХЛ • Восток", "Металлург Мг", "Авангард", "🦊", "🦅", (now - timedelta(minutes=18)).isoformat(), "live", 1, 1, "1-й период • 18'", 2.15, 3.90, 2.75, 1.95, 1.85, 4.5),
                    ("hockey", "NHL", "Эдмонтон Ойлерз", "Флорида Пантерз", "🛢️", "🐆", (now + timedelta(hours=2)).isoformat(), "upcoming", 0, 0, "Сегодня", 2.05, 4.00, 2.95, 1.85, 1.95, 5.5),
                    ("hockey", "NHL", "Вашингтон Кэпиталз", "Тампа-Бэй Лайтнинг", "🦅", "⚡", (now + timedelta(hours=5)).isoformat(), "upcoming", 0, 0, "Сегодня", 2.35, 3.95, 2.45, 1.90, 1.90, 5.5),
                    # Football (4)
                    ("football", "РПЛ • Дерби", "Зенит", "Спартак Москва", "🩵", "🟥", (now - timedelta(minutes=58)).isoformat(), "live", 2, 1, "58'", 1.72, 3.65, 4.50, 1.80, 2.00, 2.5),
                    ("football", "Ла Лига • Эль-Класико", "Реал Мадрид", "Барселона", "👑", "🔵", (now - timedelta(minutes=27)).isoformat(), "live", 1, 1, "27'", 2.10, 3.55, 3.15, 1.72, 2.10, 2.5),
                    ("football", "АПЛ", "Арсенал", "Ливерпуль", "🔴", "🦅", (now + timedelta(hours=3)).isoformat(), "upcoming", 0, 0, "Сегодня", 2.25, 3.40, 2.95, 1.78, 2.02, 2.5),
                    ("football", "Лига Чемпионов", "Бавария", "ПСЖ", "🛡️", "🗼", (now + timedelta(hours=6)).isoformat(), "upcoming", 0, 0, "Вечер", 1.95, 3.70, 3.50, 1.68, 2.18, 2.5),
                    # Esports (2)
                    ("esports", "CS2 • Major", "Team Spirit", "NAVI", "🐉", "💛", (now - timedelta(minutes=40)).isoformat(), "live", 1, 0, "Карта 2 • BO3", 1.62, None, 2.25, 2.05, 1.75, 2.5),
                    ("esports", "Dota 2 • DreamLeague", "BetBoom Team", "Team Liquid", "💣", "🐴", (now + timedelta(hours=4)).isoformat(), "upcoming", 0, 0, "BO3", 1.95, None, 1.82, 1.95, 1.85, 2.5),
                    # Basketball (2)
                    ("basketball", "Единая Лига ВТБ", "ЦСКА", "УНИКС", "🏀", "💚", (now - timedelta(minutes=25)).isoformat(), "live", 48, 44, "3-я четв.", 1.68, None, 2.15, 1.88, 1.92, 162.5),
                    ("basketball", "NBA", "Лос-Анджелес Лейкерс", "Бостон Селтикс", "💜", "☘️", (now + timedelta(hours=7)).isoformat(), "upcoming", 0, 0, "Ночь", 2.30, None, 1.62, 1.90, 1.90, 224.5),
                ]
                await db.executemany(
                    """
                    INSERT INTO sports_events (
                        sport, league, team_home, team_away, home_emoji, away_emoji,
                        start_time, status, score_home, score_away, match_clock,
                        odds_home, odds_draw, odds_away, odds_over, odds_under, total_line, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    [(*ev, now_iso) for ev in events_data],
                )

            # 5. Promocodes
            cur = await db.execute("SELECT COUNT(*) AS cnt FROM promocodes")
            row = await cur.fetchone()
            if row["cnt"] == 0:
                await db.executemany(
                    "INSERT INTO promocodes (code, reward_stars, max_uses, uses_count, is_active) VALUES (?, ?, ?, 0, 1)",
                    [
                        ("GIFTZONA", 300, 1000),
                        ("HOCKEY", 250, 1000),
                        ("START500", 500, 1000),
                    ],
                )

            # 6. Initial live_drops
            cur = await db.execute("SELECT COUNT(*) AS cnt FROM live_drops")
            row = await cur.fetchone()
            if row["cnt"] == 0:
                starter_drops = [
                    ("Alex_KHL", "Спорт-Пак", "champion-cup"),
                    ("Masha_VIP", "Неоновая Зона", "plush-pepe"),
                    ("Dima777", "Подарочный бокс", "neon-ring"),
                    ("VovaStar", "VIP NFT", "swiss-watch"),
                    ("Katya_G", "Стартовый", "bouquet"),
                    ("NeonWolf", "Неоновая Зона", "diamond-gem"),
                    ("HockeyFan", "Спорт-Пак", "hockey-stick"),
                    ("MaxPro", "VIP NFT", "astral-shard"),
                ]
                for idx, (uname, cname, gslug) in enumerate(starter_drops):
                    g = gift_by_slug[gslug]
                    ts = (now - timedelta(minutes=(len(starter_drops) - idx) * 2)).isoformat()
                    await db.execute(
                        """
                        INSERT INTO live_drops (
                            user_id, username_display, case_name, gift_id,
                            gift_name, gift_emoji, gift_rarity, gift_price, created_at
                        ) VALUES (NULL, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (uname, cname, g["id"], g["name"], g["emoji"], g["rarity"], g["price_stars"], ts),
                    )

            await db.commit()
