from __future__ import annotations

from typing import Any

from aiogram import F, Router
from aiogram.filters import Command, CommandObject, CommandStart
from aiogram.types import CallbackQuery, InlineKeyboardButton, InlineKeyboardMarkup, Message
from fastapi import HTTPException

from app.bot.keyboards import admin_keyboard, cases_keyboard, main_menu_keyboard
from app.config import settings
from app.database import get_db
from app.services import cases_service, sports_service, user_service

router = Router()


async def _ensure_tg_user(tg_user: Any, ref_tg_id: int | None = None) -> dict[str, Any]:
    return await user_service.get_or_create_user(
        tg_id=tg_user.id,
        username=tg_user.username or "",
        first_name=tg_user.first_name or "Игрок",
        referrer_tg_id=ref_tg_id,
    )


def _welcome_text(user: dict[str, Any]) -> str:
    webapp_note = (
        "Нажмите кнопку ниже, чтобы запустить визуальный <b>Mini App</b> с рулеткой кейсов и линией ставок!"
        if settings.is_https_webapp
        else (
            f"<i>Локальный режим:</i> WebApp доступен в браузере по адресу <code>{settings.webapp_url}</code>.\n"
            "Для запуска Mini App внутри Telegram укажите HTTPS-ссылку (например, через <code>cloudflared</code> или <code>ngrok</code>) в <code>WEBAPP_URL</code>."
        )
    )
    return (
        f"⚡ <b>Добро пожаловать в GIFT ZONA, {user['first_name']}!</b>\n\n"
        f"💰 Ваш баланс: <b>{user['balance']} ⭐</b> (виртуальная валюта)\n"
        f"🎁 Открывайте кейсы с Telegram-подарками\n"
        f"🏒 Ставьте на хоккей, футбол, киберспорт и баскетбол\n\n"
        f"{webapp_note}"
    )


@router.message(CommandStart())
async def cmd_start(message: Message, command: CommandObject) -> None:
    if not message.from_user:
        return
    ref_tg_id: int | None = None
    if command.args and command.args.startswith("ref_"):
        candidate = command.args[4:].strip()
        if candidate.isdigit():
            ref_tg_id = int(candidate)

    user = await _ensure_tg_user(message.from_user, ref_tg_id=ref_tg_id)
    await message.answer(
        _welcome_text(user),
        parse_mode="HTML",
        reply_markup=main_menu_keyboard(is_admin=user["is_admin"]),
    )


@router.message(Command("profile"))
async def cmd_profile(message: Message) -> None:
    if not message.from_user:
        return
    user = await _ensure_tg_user(message.from_user)
    inv = await cases_service.get_inventory(user["id"])
    text = (
        f"👤 <b>Профиль игрока</b>\n\n"
        f"Имя: <b>{user['first_name']}</b> (@{user['username'] or 'без_ника'})\n"
        f"Telegram ID: <code>{user['tg_id']}</code>\n"
        f"💰 Баланс: <b>{user['balance']} ⭐</b>\n"
        f"🎒 Подарков в инвентаре: <b>{inv['owned_count']}</b> (на {inv['total_owned_value']} ⭐)\n"
        f"📊 Оборот / Выигрыши: {user['total_wagered']} ⭐ / {user['total_won']} ⭐\n"
        f"👥 Рефералов: {user['referrals_count']}\n\n"
        f"💡 Промокоды для теста: <code>GIFTZONA</code>, <code>HOCKEY</code>, <code>START500</code>\n"
        f"Активировать: <code>/promo GIFTZONA</code>"
    )
    await message.answer(text, parse_mode="HTML", reply_markup=main_menu_keyboard(user["is_admin"]))


@router.message(Command("cases"))
async def cmd_cases(message: Message) -> None:
    if not message.from_user:
        return
    user = await _ensure_tg_user(message.from_user)
    cases = await cases_service.list_cases()
    await message.answer(
        f"🎁 <b>Кейсы Gift Zona</b>\nВаш баланс: <b>{user['balance']} ⭐</b>\nВыберите кейс для мгновенного открытия:",
        parse_mode="HTML",
        reply_markup=cases_keyboard(cases),
    )


@router.message(Command("sports"))
async def cmd_sports(message: Message) -> None:
    if not message.from_user:
        return
    await _ensure_tg_user(message.from_user)
    await sports_service.ensure_fresh_events()
    events = await sports_service.list_events()
    active = [e for e in events if e["status"] in ("live", "upcoming")][:8]
    if not active:
        await message.answer("Сейчас нет активных матчей. Откройте Mini App или обновите линию.", parse_mode="HTML")
        return

    lines = ["🏆 <b>Реальная линия ставок</b>\n"]
    for ev in active:
        tag = "🔴 LIVE" if ev["status"] == "live" else "🕒 Скоро"
        score = f" <b>{ev['score_home']}:{ev['score_away']}</b>" if ev["status"] == "live" else ""
        draw_txt = f" | Х: {ev['odds_draw']:.2f}" if ev["odds_draw"] else ""
        lines.append(
            f"{ev['sport_label']} ({ev['league']}) • {tag} {ev['match_clock']}\n"
            f"<b>{ev['team_home']} — {ev['team_away']}</b>{score}\n"
            f"П1: {ev['odds_home']:.2f}{draw_txt} | П2: {ev['odds_away']:.2f}\n"
        )
    lines.append("Ставки оформляются в Mini App.")
    await message.answer("\n".join(lines), parse_mode="HTML", reply_markup=main_menu_keyboard())


@router.message(Command("bonus"))
async def cmd_bonus(message: Message) -> None:
    if not message.from_user:
        return
    user = await _ensure_tg_user(message.from_user)
    try:
        res = await user_service.claim_daily_bonus(user["id"])
        await message.answer(
            f"🎁 {res['message']}\nНовый баланс: <b>{res['new_balance']} ⭐</b>",
            parse_mode="HTML",
        )
    except HTTPException as exc:
        await message.answer(f"⏳ {exc.detail}")


@router.message(Command("promo"))
async def cmd_promo(message: Message, command: CommandObject) -> None:
    if not message.from_user:
        return
    user = await _ensure_tg_user(message.from_user)
    if not command.args:
        await message.answer("Использование: <code>/promo GIFTZONA</code>", parse_mode="HTML")
        return
    try:
        res = await user_service.redeem_promocode(user["id"], command.args)
        await message.answer(
            f"✅ {res['message']}\nНовый баланс: <b>{res['new_balance']} ⭐</b>",
            parse_mode="HTML",
        )
    except HTTPException as exc:
        await message.answer(f"⚠️ {exc.detail}")


@router.message(Command("admin"))
async def cmd_admin(message: Message) -> None:
    if not message.from_user:
        return
    user = await _ensure_tg_user(message.from_user)
    if not user["is_admin"]:
        await message.answer("⛔ У вас нет прав администратора.")
        return

    async with get_db() as db:
        u_cnt = (await (await db.execute("SELECT COUNT(*) AS c FROM users")).fetchone())["c"]
        w_cnt = (
            await (await db.execute("SELECT COUNT(*) AS c FROM withdrawals WHERE status = 'pending'")).fetchone()
        )["c"]
        b_cnt = (await (await db.execute("SELECT COUNT(*) AS c FROM bets WHERE status = 'pending'")).fetchone())["c"]

    await message.answer(
        (
            "🛡 <b>Админ-панель Gift Zona</b>\n\n"
            f"👥 Пользователей: <b>{u_cnt}</b>\n"
            f"📦 Ожидающих выводов: <b>{w_cnt}</b>\n"
            f"🎟 Активных ставок: <b>{b_cnt}</b>\n\n"
            "Команды:\n"
            "<code>/give &lt;tg_id&gt; &lt;amount&gt;</code> — выдать/списать звёзды\n"
            "<code>/newpromo &lt;CODE&gt; &lt;AMOUNT&gt; &lt;USES&gt;</code> — создать промокод"
        ),
        parse_mode="HTML",
        reply_markup=admin_keyboard(),
    )


@router.message(Command("give"))
async def cmd_give(message: Message, command: CommandObject) -> None:
    if not message.from_user:
        return
    user = await _ensure_tg_user(message.from_user)
    if not user["is_admin"]:
        return
    parts = (command.args or "").split()
    if len(parts) != 2 or not parts[0].lstrip("-").isdigit() or not parts[1].lstrip("-").isdigit():
        await message.answer("Формат: <code>/give 123456789 500</code>", parse_mode="HTML")
        return
    try:
        res = await user_service.admin_give_stars(int(parts[0]), int(parts[1]))
        await message.answer(
            f"✅ Пользователю <code>{res['tg_id']}</code> изменено: {res['delta']:+d} ⭐.\nБаланс: <b>{res['new_balance']} ⭐</b>",
            parse_mode="HTML",
        )
    except HTTPException as exc:
        await message.answer(f"⚠️ {exc.detail}")


@router.message(Command("newpromo"))
async def cmd_newpromo(message: Message, command: CommandObject) -> None:
    if not message.from_user:
        return
    user = await _ensure_tg_user(message.from_user)
    if not user["is_admin"]:
        return
    parts = (command.args or "").split()
    if len(parts) != 3 or not parts[1].isdigit() or not parts[2].isdigit():
        await message.answer("Формат: <code>/newpromo BONUS2026 500 50</code>", parse_mode="HTML")
        return
    res = await user_service.admin_create_promocode(parts[0], int(parts[1]), int(parts[2]))
    await message.answer(
        f"✅ Промокод <code>{res['code']}</code> создан: +{res['reward_stars']} ⭐ (лимит: {res['max_uses']})",
        parse_mode="HTML",
    )


# --- Callback handlers ---


@router.callback_query(F.data == "menu:home")
async def cb_home(call: CallbackQuery) -> None:
    user = await _ensure_tg_user(call.from_user)
    await call.message.edit_text(
        _welcome_text(user),
        parse_mode="HTML",
        reply_markup=main_menu_keyboard(is_admin=user["is_admin"]),
    )
    await call.answer()


@router.callback_query(F.data == "menu:cases")
async def cb_cases(call: CallbackQuery) -> None:
    user = await _ensure_tg_user(call.from_user)
    cases = await cases_service.list_cases()
    await call.message.edit_text(
        f"🎁 <b>Кейсы Gift Zona</b>\nВаш баланс: <b>{user['balance']} ⭐</b>\nВыберите кейс для мгновенного открытия:",
        parse_mode="HTML",
        reply_markup=cases_keyboard(cases),
    )
    await call.answer()


@router.callback_query(F.data.startswith("open_case:"))
async def cb_open_case(call: CallbackQuery) -> None:
    user = await _ensure_tg_user(call.from_user)
    case_id = int(call.data.split(":", 1)[1])
    try:
        res = await cases_service.open_case(user["id"], case_id)
    except HTTPException as exc:
        await call.answer(exc.detail, show_alert=True)
        return

    g = res["won_gift"]
    inv_id = res["inventory_item"]["id"]
    kb = InlineKeyboardMarkup(
        inline_keyboard=[
            [
                InlineKeyboardButton(text=f"💰 Продать за {g['price_stars']} ⭐", callback_data=f"sell_gift:{inv_id}"),
                InlineKeyboardButton(text="🎁 Ещё кейс", callback_data="menu:cases"),
            ],
            [InlineKeyboardButton(text="⬅️ Главное меню", callback_data="menu:home")],
        ]
    )
    await call.message.edit_text(
        (
            f"🎉 <b>Вы открыли кейс «{res['case']['name']}»!</b>\n\n"
            f"Выпал подарок: {g['emoji']} <b>{g['name']}</b>\n"
            f"Редкость: <b>{g['rarity'].upper()}</b>\n"
            f"Ценность: <b>{g['price_stars']} ⭐</b>\n\n"
            f"💰 Ваш баланс: <b>{res['new_balance']} ⭐</b>"
        ),
        parse_mode="HTML",
        reply_markup=kb,
    )
    await call.answer("Поздравляем!")


@router.callback_query(F.data.startswith("sell_gift:"))
async def cb_sell_gift(call: CallbackQuery) -> None:
    user = await _ensure_tg_user(call.from_user)
    inv_id = int(call.data.split(":", 1)[1])
    try:
        res = await cases_service.sell_inventory_item(user["id"], inv_id)
    except HTTPException as exc:
        await call.answer(exc.detail, show_alert=True)
        return
    await call.message.edit_text(
        f"💰 {res['message']}\nТекущий баланс: <b>{res['new_balance']} ⭐</b>",
        parse_mode="HTML",
        reply_markup=main_menu_keyboard(user["is_admin"]),
    )
    await call.answer("Продано!")


@router.callback_query(F.data == "menu:sports")
async def cb_sports(call: CallbackQuery) -> None:
    await _ensure_tg_user(call.from_user)
    await sports_service.ensure_fresh_events()
    events = await sports_service.list_events()
    active = [e for e in events if e["status"] in ("live", "upcoming")][:6]
    lines = ["🏆 <b>Реальная линия ставок (топ-6 событий)</b>\n"]
    for ev in active:
        tag = "🔴 LIVE" if ev["status"] == "live" else "🕒"
        score = f" <b>{ev['score_home']}:{ev['score_away']}</b>" if ev["status"] == "live" else ""
        draw_txt = f" | Х: {ev['odds_draw']:.2f}" if ev["odds_draw"] else ""
        lines.append(
            f"{ev['sport_label']} ({ev['league']}) {tag} • <b>{ev['team_home']} — {ev['team_away']}</b>{score}\n"
            f"П1: {ev['odds_home']:.2f}{draw_txt} | П2: {ev['odds_away']:.2f}\n"
        )
    await call.message.edit_text(
        "\n".join(lines),
        parse_mode="HTML",
        reply_markup=main_menu_keyboard(),
    )
    await call.answer()


@router.callback_query(F.data == "menu:profile")
async def cb_profile(call: CallbackQuery) -> None:
    user = await _ensure_tg_user(call.from_user)
    inv = await cases_service.get_inventory(user["id"])
    await call.message.edit_text(
        (
            f"👤 <b>{user['first_name']}</b> (@{user['username'] or 'без_ника'})\n"
            f"💰 Баланс: <b>{user['balance']} ⭐</b>\n"
            f"🎒 Подарков: <b>{inv['owned_count']}</b> ({inv['total_owned_value']} ⭐)\n"
            f"👥 Рефералов: <b>{user['referrals_count']}</b>"
        ),
        parse_mode="HTML",
        reply_markup=main_menu_keyboard(user["is_admin"]),
    )
    await call.answer()


@router.callback_query(F.data == "menu:bonus")
async def cb_bonus(call: CallbackQuery) -> None:
    user = await _ensure_tg_user(call.from_user)
    try:
        res = await user_service.claim_daily_bonus(user["id"])
        await call.answer(res["message"], show_alert=True)
    except HTTPException as exc:
        await call.answer(exc.detail, show_alert=True)


@router.callback_query(F.data == "menu:admin")
async def cb_admin(call: CallbackQuery) -> None:
    user = await _ensure_tg_user(call.from_user)
    if not user["is_admin"]:
        await call.answer("Нет доступа", show_alert=True)
        return
    await call.message.edit_text(
        "🛡 <b>Админ-панель Gift Zona</b>\nВыберите действие:",
        parse_mode="HTML",
        reply_markup=admin_keyboard(),
    )
    await call.answer()


@router.callback_query(F.data == "admin:withdrawals")
async def cb_admin_withdrawals(call: CallbackQuery) -> None:
    user = await _ensure_tg_user(call.from_user)
    if not user["is_admin"]:
        await call.answer("Нет доступа", show_alert=True)
        return
    pending = await cases_service.list_withdrawals(status_filter="pending")
    if not pending:
        await call.message.edit_text(
            "📦 Ожидающих заявок на вывод нет.",
            reply_markup=admin_keyboard(),
        )
        await call.answer()
        return

    w = pending[0]
    kb = InlineKeyboardMarkup(
        inline_keyboard=[
            [
                InlineKeyboardButton(text="✅ Одобрить", callback_data=f"adm_w_ok:{w['id']}"),
                InlineKeyboardButton(text="❌ Отклонить", callback_data=f"adm_w_no:{w['id']}"),
            ],
            [InlineKeyboardButton(text="⬅️ Назад", callback_data="menu:admin")],
        ]
    )
    await call.message.edit_text(
        (
            f"📦 <b>Заявка #{w['id']}</b> (всего ожидают: {len(pending)})\n"
            f"Подарок: {w['gift_emoji']} {w['gift_name']} ({w['gift_price']} ⭐)\n"
            f"Получатель: {w['target_username']}\n"
            f"От TG ID: <code>{w['user_tg_id']}</code>"
        ),
        parse_mode="HTML",
        reply_markup=kb,
    )
    await call.answer()


@router.callback_query(F.data.startswith("adm_w_ok:"))
@router.callback_query(F.data.startswith("adm_w_no:"))
async def cb_admin_process_withdrawal(call: CallbackQuery) -> None:
    user = await _ensure_tg_user(call.from_user)
    if not user["is_admin"]:
        await call.answer("Нет доступа", show_alert=True)
        return
    approve = call.data.startswith("adm_w_ok:")
    wid = int(call.data.split(":", 1)[1])
    try:
        res = await cases_service.process_withdrawal(wid, approve=approve)
    except HTTPException as exc:
        await call.answer(exc.detail, show_alert=True)
        return

    if res["user_tg_id"] and res["user_tg_id"] != 100001:
        try:
            msg_text = (
                f"✅ Заявка #{wid} на {res['gift_emoji']} {res['gift_name']} одобрена!"
                if approve
                else f"❌ Заявка #{wid} на {res['gift_emoji']} {res['gift_name']} отклонена, подарок возвращён."
            )
            await call.bot.send_message(res["user_tg_id"], msg_text)
        except Exception:
            pass

    await call.answer(res["message"], show_alert=True)
    await cb_admin_withdrawals(call)


@router.callback_query(F.data == "admin:events")
async def cb_admin_events(call: CallbackQuery) -> None:
    user = await _ensure_tg_user(call.from_user)
    if not user["is_admin"]:
        await call.answer("Нет доступа", show_alert=True)
        return
    events = await sports_service.list_events()
    open_events = [e for e in events if e["status"] in ("live", "upcoming")][:5]
    if not open_events:
        await call.answer("Нет открытых матчей", show_alert=True)
        return
    rows = [
        [
            InlineKeyboardButton(
                text=f"⚡ {e['team_home']} — {e['team_away']}",
                callback_data=f"adm_sim:{e['id']}",
            )
        ]
        for e in open_events
    ]
    rows.append([InlineKeyboardButton(text="⬅️ Назад", callback_data="menu:admin")])
    await call.message.edit_text(
        "⚡ Выберите матч для симуляции результата и расчёта ставок:",
        reply_markup=InlineKeyboardMarkup(inline_keyboard=rows),
    )
    await call.answer()


@router.callback_query(F.data.startswith("adm_sim:"))
async def cb_admin_simulate(call: CallbackQuery) -> None:
    user = await _ensure_tg_user(call.from_user)
    if not user["is_admin"]:
        await call.answer("Нет доступа", show_alert=True)
        return
    eid = int(call.data.split(":", 1)[1])
    try:
        res = await sports_service.simulate_event_finish(eid)
    except HTTPException as exc:
        await call.answer(exc.detail, show_alert=True)
        return
    await call.answer(f"{res['message']} (ставок рассчитано: {res['settled_bets_count']})", show_alert=True)
    await cb_admin(call)


@router.callback_query(F.data == "admin:seed_sports")
async def cb_admin_seed_sports(call: CallbackQuery) -> None:
    user = await _ensure_tg_user(call.from_user)
    if not user["is_admin"]:
        await call.answer("Нет доступа", show_alert=True)
        return
    res = await sports_service.seed_new_round()
    await call.answer(res["message"], show_alert=True)
