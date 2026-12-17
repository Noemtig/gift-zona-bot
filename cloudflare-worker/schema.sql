CREATE TABLE IF NOT EXISTS kv_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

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
    external_id TEXT UNIQUE NOT NULL,
    sport TEXT NOT NULL,
    league TEXT NOT NULL,
    team_home TEXT NOT NULL,
    team_away TEXT NOT NULL,
    home_emoji TEXT NOT NULL DEFAULT '',
    away_emoji TEXT NOT NULL DEFAULT '',
    home_logo TEXT DEFAULT '',
    away_logo TEXT DEFAULT '',
    home_color TEXT DEFAULT '',
    away_color TEXT DEFAULT '',
    home_record TEXT DEFAULT '',
    away_record TEXT DEFAULT '',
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
    spread_home REAL DEFAULT NULL,
    odds_spread_home REAL DEFAULT NULL,
    spread_away REAL DEFAULT NULL,
    odds_spread_away REAL DEFAULT NULL,
    odds_provider TEXT DEFAULT '',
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

CREATE TABLE IF NOT EXISTS express_bets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    total_odds REAL NOT NULL,
    stake INTEGER NOT NULL,
    potential_win INTEGER NOT NULL,
    payout INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL,
    settled_at TEXT DEFAULT NULL
);

CREATE TABLE IF NOT EXISTS express_legs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    express_id INTEGER NOT NULL REFERENCES express_bets(id) ON DELETE CASCADE,
    event_id INTEGER NOT NULL REFERENCES sports_events(id) ON DELETE CASCADE,
    market TEXT NOT NULL,
    selection TEXT NOT NULL,
    selection_label TEXT NOT NULL,
    odds REAL NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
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
CREATE INDEX IF NOT EXISTS idx_express_user ON express_bets(user_id, status);
CREATE INDEX IF NOT EXISTS idx_express_legs_event ON express_legs(event_id, status);
CREATE INDEX IF NOT EXISTS idx_events_sport ON sports_events(sport, status);
CREATE INDEX IF NOT EXISTS idx_live_drops_id ON live_drops(id DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_withdrawals_active_inv ON withdrawals(inventory_id) WHERE status = 'pending';
