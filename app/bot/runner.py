from __future__ import annotations

import asyncio
import logging

from aiogram import Bot, Dispatcher
from aiogram.client.default import DefaultBotProperties
from aiogram.enums import ParseMode
from aiogram.types import BotCommand, MenuButtonDefault, MenuButtonWebApp, WebAppInfo

from app.bot.handlers import router as bot_router
from app.config import settings

logger = logging.getLogger(__name__)


def create_bot_and_dispatcher() -> tuple[Bot, Dispatcher]:
    bot = Bot(
        token=settings.bot_token,
        default=DefaultBotProperties(parse_mode=ParseMode.HTML),
    )
    dp = Dispatcher()
    dp.include_router(bot_router)
    return bot, dp


async def setup_bot_ui(bot: Bot) -> str:
    me = await bot.get_me()
    commands = [
        BotCommand(command="start", description="Запустить Gift Zona"),
        BotCommand(command="cases", description="Открыть кейсы с подарками"),
        BotCommand(command="sports", description="Линия ставок (хоккей, футбол)"),
        BotCommand(command="profile", description="Профиль и баланс"),
        BotCommand(command="bonus", description="Ежедневный бонус"),
        BotCommand(command="promo", description="Активировать промокод"),
    ]
    await bot.set_my_commands(commands)

    if settings.is_https_webapp:
        await bot.set_chat_menu_button(
            menu_button=MenuButtonWebApp(
                text="Gift Zona",
                web_app=WebAppInfo(url=settings.webapp_url),
            )
        )
    else:
        await bot.set_chat_menu_button(menu_button=MenuButtonDefault())

    return me.username or ""


async def run_polling_forever(bot: Bot, dp: Dispatcher) -> None:
    try:
        await bot.delete_webhook(drop_pending_updates=True)
        await dp.start_polling(bot, handle_signals=False)
    except asyncio.CancelledError:
        logger.info("Telegram bot polling cancelled")
        raise
    except Exception as exc:
        logger.exception("Telegram bot polling crashed: %s", exc)
