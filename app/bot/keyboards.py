from __future__ import annotations

from aiogram.types import InlineKeyboardButton, InlineKeyboardMarkup, WebAppInfo

from app.config import settings


def main_menu_keyboard(is_admin: bool = False) -> InlineKeyboardMarkup:
    rows: list[list[InlineKeyboardButton]] = []

    if settings.is_https_webapp:
        rows.append(
            [
                InlineKeyboardButton(
                    text="🚀 Открыть Gift Zona Mini App",
                    web_app=WebAppInfo(url=settings.webapp_url),
                )
            ]
        )

    rows.append(
        [
            InlineKeyboardButton(text="🎁 Кейсы", callback_data="menu:cases"),
            InlineKeyboardButton(text="🏒 Ставки", callback_data="menu:sports"),
        ]
    )
    rows.append(
        [
            InlineKeyboardButton(text="👤 Профиль", callback_data="menu:profile"),
            InlineKeyboardButton(text="🎁 Бонус", callback_data="menu:bonus"),
        ]
    )
    if is_admin:
        rows.append([InlineKeyboardButton(text="🛡 Админ-панель", callback_data="menu:admin")])

    return InlineKeyboardMarkup(inline_keyboard=rows)


def cases_keyboard(cases: list[dict]) -> InlineKeyboardMarkup:
    rows: list[list[InlineKeyboardButton]] = []
    for c in cases:
        price_txt = "FREE" if c["is_free_daily"] else f"{c['price_stars']} ⭐"
        rows.append(
            [
                InlineKeyboardButton(
                    text=f"{c['emoji']} {c['name']} • {price_txt}",
                    callback_data=f"open_case:{c['id']}",
                )
            ]
        )
    rows.append([InlineKeyboardButton(text="⬅️ Назад", callback_data="menu:home")])
    return InlineKeyboardMarkup(inline_keyboard=rows)


def admin_keyboard() -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(
        inline_keyboard=[
            [InlineKeyboardButton(text="📦 Заявки на вывод", callback_data="admin:withdrawals")],
            [InlineKeyboardButton(text="⚡ Рассчитать LIVE-матч", callback_data="admin:events")],
            [InlineKeyboardButton(text="🔄 Добавить матчи", callback_data="admin:seed_sports")],
            [InlineKeyboardButton(text="⬅️ В меню", callback_data="menu:home")],
        ]
    )
