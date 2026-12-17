from __future__ import annotations

import asyncio
import logging
from contextlib import asynccontextmanager
from pathlib import Path

import uvicorn
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from app.api.routes import router as api_router
from app.bot.runner import create_bot_and_dispatcher, run_polling_forever, setup_bot_ui
from app.config import settings
from app.database import init_db, seed_data

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("gift_zona")

WEB_DIR = Path(__file__).resolve().parent / "web"
WEB_DIR.mkdir(parents=True, exist_ok=True)


@asynccontextmanager
async def lifespan(app: FastAPI):
    await init_db()
    await seed_data()

    app.state.bot = None
    app.state.bot_username = ""
    polling_task: asyncio.Task | None = None

    if settings.bot_token:
        try:
            bot, dp = create_bot_and_dispatcher()
            bot_username = await setup_bot_ui(bot)
            app.state.bot = bot
            app.state.bot_username = bot_username
            polling_task = asyncio.create_task(run_polling_forever(bot, dp))
            logger.info("Telegram-бот @%s запущен! Mini App URL: %s", bot_username, settings.webapp_url)
        except Exception as exc:
            logger.error("Не удалось запустить Telegram-бота (проверьте BOT_TOKEN): %s", exc)
    else:
        logger.info(
            "BOT_TOKEN не задан — запущен локальный WebApp (демо-режим) на http://%s:%s. "
            "Чтобы подключить Telegram-бота, добавьте BOT_TOKEN в файл .env.",
            settings.host,
            settings.port,
        )

    try:
        yield
    finally:
        if polling_task:
            polling_task.cancel()
            try:
                await polling_task
            except asyncio.CancelledError:
                pass
        if app.state.bot:
            await app.state.bot.session.close()


def create_app() -> FastAPI:
    app = FastAPI(title="Gift Zona Bot & Mini App", version="1.0.0", lifespan=lifespan)

    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    app.include_router(api_router)
    app.mount("/", StaticFiles(directory=str(WEB_DIR), html=True), name="web")
    return app


app = create_app()


if __name__ == "__main__":
    uvicorn.run("main:app", host=settings.host, port=settings.port, reload=False)
