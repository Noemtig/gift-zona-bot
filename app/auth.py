from __future__ import annotations

import hashlib
import hmac
import json
import time
from typing import Any
from urllib.parse import parse_qsl

from fastapi import Header, HTTPException, status

from app.config import settings
from app.services.user_service import get_or_create_user


class InitDataError(ValueError):
    """Raised when Telegram WebApp initData validation fails."""


def verify_telegram_init_data(
    init_data: str,
    bot_token: str,
    max_age_seconds: int = 86400,
    now_ts: int | None = None,
) -> dict[str, Any]:
    """Validate Telegram Mini App initData using official HMAC-SHA256 algorithm."""
    if not init_data or not bot_token:
        raise InitDataError("Missing initData or bot token")

    parsed_pairs = parse_qsl(init_data, keep_blank_values=True)
    data = dict(parsed_pairs)
    received_hash = data.pop("hash", None)
    if not received_hash:
        raise InitDataError("Missing hash in initData")

    auth_date_raw = data.get("auth_date")
    if not auth_date_raw or not auth_date_raw.isdigit():
        raise InitDataError("Invalid auth_date in initData")

    auth_date = int(auth_date_raw)
    current_ts = int(time.time()) if now_ts is None else now_ts
    if current_ts - auth_date > max_age_seconds or auth_date - current_ts > 300:
        raise InitDataError("initData expired")

    data_check_string = "\n".join(f"{k}={v}" for k, v in sorted(data.items(), key=lambda item: item[0]))
    secret_key = hmac.new(b"WebAppData", bot_token.encode("utf-8"), hashlib.sha256).digest()
    expected_hash = hmac.new(secret_key, data_check_string.encode("utf-8"), hashlib.sha256).hexdigest()

    if not hmac.compare_digest(expected_hash, received_hash):
        raise InitDataError("Invalid initData signature")

    user_raw = data.get("user")
    user_obj: dict[str, Any] = {}
    if user_raw:
        try:
            user_obj = json.loads(user_raw)
        except json.JSONDecodeError as exc:
            raise InitDataError("Malformed user JSON in initData") from exc

    if not user_obj.get("id"):
        raise InitDataError("Missing user.id in initData")

    return {
        "user": user_obj,
        "auth_date": auth_date,
        "start_param": data.get("start_param"),
        "raw": data,
    }


def _parse_referrer_tg_id(start_param: str | None) -> int | None:
    if not start_param:
        return None
    if start_param.startswith("ref_"):
        candidate = start_param[4:].strip()
        if candidate.isdigit():
            return int(candidate)
    return None


async def get_current_user(
    x_telegram_init_data: str | None = Header(default=None, alias="X-Telegram-Init-Data"),
) -> dict[str, Any]:
    """Resolve authenticated Telegram user or demo user when DEMO_MODE is enabled."""
    if x_telegram_init_data and settings.bot_token:
        try:
            verified = verify_telegram_init_data(x_telegram_init_data, settings.bot_token)
        except InitDataError as exc:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail=f"Telegram auth failed: {exc}",
            ) from exc

        tg_user = verified["user"]
        ref_tg_id = _parse_referrer_tg_id(verified.get("start_param"))
        return await get_or_create_user(
            tg_id=int(tg_user["id"]),
            username=tg_user.get("username") or "",
            first_name=tg_user.get("first_name") or "Игрок",
            referrer_tg_id=ref_tg_id,
        )

    if settings.demo_mode and not x_telegram_init_data:
        return await get_or_create_user(
            tg_id=100001,
            username="demo_player",
            first_name="Demo Player",
            force_admin=True,
        )

    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Missing or invalid Telegram Mini App initData",
    )
