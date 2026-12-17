from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")


def _parse_bool(val: str | None, default: bool = False) -> bool:
    if val is None:
        return default
    return val.strip().lower() in {"1", "true", "yes", "on"}


def _parse_admin_ids(raw: str | None) -> set[int]:
    if not raw:
        return set()
    result: set[int] = set()
    for part in raw.split(","):
        part = part.strip()
        if part.lstrip("-").isdigit():
            result.add(int(part))
    return result


@dataclass
class Settings:
    bot_token: str = field(default_factory=lambda: os.getenv("BOT_TOKEN", "").strip())
    webapp_url: str = field(default_factory=lambda: os.getenv("WEBAPP_URL", "http://127.0.0.1:8000").strip().rstrip("/"))
    admin_ids: set[int] = field(default_factory=lambda: _parse_admin_ids(os.getenv("ADMIN_IDS", "6145371289,100001")))
    host: str = field(default_factory=lambda: os.getenv("HOST", "127.0.0.1").strip())
    port: int = field(default_factory=lambda: int(os.getenv("PORT", "8000")))
    db_path: str = field(default_factory=lambda: os.getenv("DB_PATH", "data/gift_zona.db").strip())
    demo_mode: bool = field(default_factory=lambda: _parse_bool(os.getenv("DEMO_MODE"), True))
    starting_balance: int = field(default_factory=lambda: int(os.getenv("STARTING_BALANCE", "1000")))
    daily_bonus: int = field(default_factory=lambda: int(os.getenv("DAILY_BONUS", "250")))
    referral_bonus: int = field(default_factory=lambda: int(os.getenv("REFERRAL_BONUS", "150")))

    @property
    def is_https_webapp(self) -> bool:
        return self.webapp_url.lower().startswith("https://")

    @property
    def resolved_db_path(self) -> Path:
        p = Path(self.db_path)
        if p.is_absolute():
            return p
        return BASE_DIR / p


settings = Settings()
