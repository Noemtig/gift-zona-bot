from __future__ import annotations

import logging
from typing import Any, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status

from app.auth import get_current_user
from app.config import settings
from app.database import get_db
from app.models import (
    AdminCreatePromoRequest,
    AdminGiveRequest,
    AdminWithdrawActionRequest,
    PlaceBetRequest,
    PlaceExpressBetRequest,
    RedeemPromoRequest,
    SellBulkInventoryRequest,
    SettleEventRequest,
    WithdrawRequest,
)
from app.services import cases_service, sports_service, user_service

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api", tags=["api"])


def _require_admin(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    if not user.get("is_admin"):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Требуются права администратора")
    return user


async def _notify_tg(request: Request, tg_id: int, text: str) -> None:
    bot = getattr(request.app.state, "bot", None)
    if not bot or not tg_id or tg_id == 100001:
        return
    try:
        await bot.send_message(chat_id=tg_id, text=text, parse_mode="HTML")
    except Exception as exc:
        logger.debug("Failed to send TG notification to %s: %s", tg_id, exc)


async def _notify_admins(request: Request, text: str) -> None:
    for admin_tg_id in settings.admin_ids:
        await _notify_tg(request, admin_tg_id, text)


@router.get("/me")
async def api_me(request: Request, user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    bot_username = getattr(request.app.state, "bot_username", "")
    return {
        **user,
        "demo_mode": settings.demo_mode,
        "daily_bonus_amount": settings.daily_bonus,
        "referral_bonus_amount": settings.referral_bonus,
        "bot_username": bot_username,
        "is_https_webapp": settings.is_https_webapp,
    }


@router.get("/live-drops")
async def api_live_drops(limit: int = Query(default=20, ge=1, le=50)) -> dict[str, Any]:
    drops = await cases_service.get_live_drops(limit=limit)
    return {"drops": drops}


@router.get("/cases")
async def api_cases() -> dict[str, Any]:
    cases = await cases_service.list_cases()
    return {"cases": cases}


@router.post("/cases/{case_id}/open")
async def api_open_case(case_id: int, user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    return await cases_service.open_case(user["id"], case_id)


@router.get("/inventory")
async def api_inventory(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    return await cases_service.get_inventory(user["id"])


@router.post("/inventory/sell-bulk")
async def api_sell_inventory_bulk(
    payload: SellBulkInventoryRequest,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    return await cases_service.sell_inventory_bulk(
        user["id"],
        inventory_ids=payload.inventory_ids,
        sell_all=payload.sell_all,
    )


@router.post("/inventory/{inventory_id}/sell")
async def api_sell_inventory(inventory_id: int, user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    return await cases_service.sell_inventory_item(user["id"], inventory_id)


@router.post("/inventory/{inventory_id}/withdraw")
async def api_withdraw_inventory(
    inventory_id: int,
    payload: WithdrawRequest,
    request: Request,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    res = await cases_service.request_withdrawal(user["id"], inventory_id, payload.target_username)
    w = res["withdrawal"]
    await _notify_admins(
        request,
        (
            f"📦 <b>Новая заявка на вывод #{w['id']}</b>\n"
            f"Подарок: {w['gift_emoji']} {w['gift_name']} ({w['gift_price']} ⭐)\n"
            f"Получатель: {w['target_username']}\n"
            f"От пользователя: <code>{user['tg_id']}</code>"
        ),
    )
    return res


@router.get("/sports/events")
async def api_sports_events(
    sport: Optional[str] = Query(default=None),
    status_filter: Optional[str] = Query(default=None, alias="status"),
) -> dict[str, Any]:
    await sports_service.ensure_fresh_events()
    events = await sports_service.list_events(sport=sport, status_filter=status_filter)
    return {"events": events}


@router.get("/sports/events/{event_id}/markets")
async def api_event_markets(event_id: int) -> dict[str, Any]:
    return await sports_service.get_event_markets(event_id)


@router.post("/sports/refresh")
async def api_refresh_sports(request: Request) -> dict[str, Any]:
    res = await sports_service.sync_real_events(force=True)
    await _notify_settled_bets(request, res)
    return {
        "inserted": res.get("inserted", 0),
        "updated": res.get("updated", 0),
        "total": res.get("total", 0),
        "settled_bets_count": res.get("settled_bets_count", 0),
        "message": f"Обновлено матчей: {res.get('total', 0)}",
    }


@router.post("/sports/bets")
async def api_place_bet(
    payload: PlaceBetRequest,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    return await sports_service.place_bet(
        user_id=user["id"],
        event_id=payload.event_id,
        market=payload.market,
        selection=payload.selection,
        stake=payload.stake,
    )


@router.post("/sports/express")
async def api_place_express(
    payload: PlaceExpressBetRequest,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    return await sports_service.place_express_bet(
        user_id=user["id"],
        legs=payload.legs,
        stake=payload.stake,
    )


@router.get("/sports/bets")
async def api_user_bets(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    bets = await sports_service.get_user_bets(user["id"])
    return {"bets": bets}


async def _notify_settled_bets(request: Request, settled: dict[str, Any]) -> None:
    for item in settled.get("settled_bets", []):
        if item["status"] == "won":
            await _notify_tg(
                request,
                item["tg_id"],
                (
                    f"🎉 <b>Ставка сыграла!</b>\n"
                    f"Матч: {item['match']} ({item['score']})\n"
                    f"Исход: {item['selection_label']}\n"
                    f"Выплата: <b>+{item['payout']} ⭐</b>"
                ),
            )
        elif item["status"] == "refunded":
            await _notify_tg(
                request,
                item["tg_id"],
                (
                    f"↩️ <b>Возврат ставки</b>\n"
                    f"Матч: {item['match']} ({item['score']})\n"
                    f"Возвращено: <b>{item['payout']} ⭐</b>"
                ),
            )


@router.post("/sports/events/{event_id}/simulate")
async def api_simulate_event(
    event_id: int,
    request: Request,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    if not (settings.demo_mode or user.get("is_admin")):
        raise HTTPException(status_code=403, detail="Симуляция доступна только администраторам или в демо-режиме")
    res = await sports_service.simulate_event_finish(event_id)
    await _notify_settled_bets(request, res)
    return res


@router.post("/sports/seed-round")
async def api_seed_round(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    if not (settings.demo_mode or user.get("is_admin")):
        raise HTTPException(status_code=403, detail="Доступно только администраторам или в демо-режиме")
    return await sports_service.seed_new_round()


@router.post("/bonus/daily")
async def api_claim_daily(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    return await user_service.claim_daily_bonus(user["id"])


@router.post("/bonus/faucet")
async def api_claim_faucet(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    return await user_service.claim_demo_faucet(user["id"], amount=500)


@router.post("/promo/redeem")
async def api_redeem_promo(
    payload: RedeemPromoRequest,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    return await user_service.redeem_promocode(user["id"], payload.code)


@router.get("/transactions")
async def api_transactions(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    txs = await user_service.get_transactions(user["id"])
    return {"transactions": txs}


# --- Admin API ---


@router.get("/admin/withdrawals")
async def api_admin_withdrawals(
    status_filter: Optional[str] = Query(default=None, alias="status"),
    admin: dict[str, Any] = Depends(_require_admin),
) -> dict[str, Any]:
    rows = await cases_service.list_withdrawals(status_filter=status_filter)
    return {"withdrawals": rows}


@router.post("/admin/withdrawals/{withdrawal_id}/approve")
async def api_admin_approve_withdrawal(
    withdrawal_id: int,
    request: Request,
    payload: AdminWithdrawActionRequest | None = None,
    admin: dict[str, Any] = Depends(_require_admin),
) -> dict[str, Any]:
    note = payload.note if payload and payload.note else ""
    res = await cases_service.process_withdrawal(withdrawal_id, approve=True, admin_note=note)
    await _notify_tg(
        request,
        res["user_tg_id"],
        (
            f"✅ <b>Заявка на вывод #{withdrawal_id} одобрена!</b>\n"
            f"Подарок {res['gift_emoji']} {res['gift_name']} отправлен на {res['target_username']}."
        ),
    )
    return res


@router.post("/admin/withdrawals/{withdrawal_id}/reject")
async def api_admin_reject_withdrawal(
    withdrawal_id: int,
    request: Request,
    payload: AdminWithdrawActionRequest | None = None,
    admin: dict[str, Any] = Depends(_require_admin),
) -> dict[str, Any]:
    note = payload.note if payload and payload.note else ""
    res = await cases_service.process_withdrawal(withdrawal_id, approve=False, admin_note=note)
    await _notify_tg(
        request,
        res["user_tg_id"],
        (
            f"❌ <b>Заявка на вывод #{withdrawal_id} отклонена.</b>\n"
            f"Подарок {res['gift_emoji']} {res['gift_name']} возвращён в ваш инвентарь."
        ),
    )
    return res


@router.post("/admin/events/{event_id}/settle")
async def api_admin_settle_event(
    event_id: int,
    payload: SettleEventRequest,
    request: Request,
    admin: dict[str, Any] = Depends(_require_admin),
) -> dict[str, Any]:
    res = await sports_service.settle_event(event_id, payload.score_home, payload.score_away)
    await _notify_settled_bets(request, res)
    return res


@router.get("/admin/users")
async def api_admin_users(admin: dict[str, Any] = Depends(_require_admin)) -> dict[str, Any]:
    async with get_db() as db:
        cur = await db.execute(
            "SELECT id, tg_id, username, first_name, balance, total_wagered, total_won, is_admin, created_at FROM users ORDER BY id DESC LIMIT 100"
        )
        rows = [dict(r) for r in await cur.fetchall()]
        return {"users": rows}


@router.get("/admin/stats")
async def api_admin_stats(admin: dict[str, Any] = Depends(_require_admin)) -> dict[str, Any]:
    async with get_db() as db:
        u_cnt = (await (await db.execute("SELECT COUNT(*) AS c FROM users")).fetchone())["c"]
        b_cnt = (await (await db.execute("SELECT COUNT(*) AS c FROM bets")).fetchone())["c"]
        w_pending = (
            await (await db.execute("SELECT COUNT(*) AS c FROM withdrawals WHERE status = 'pending'")).fetchone()
        )["c"]
        drops_cnt = (await (await db.execute("SELECT COUNT(*) AS c FROM live_drops")).fetchone())["c"]
        return {
            "users_count": u_cnt,
            "bets_count": b_cnt,
            "pending_withdrawals": w_pending,
            "drops_count": drops_cnt,
        }


@router.post("/admin/give")
async def api_admin_give(
    payload: AdminGiveRequest,
    admin: dict[str, Any] = Depends(_require_admin),
) -> dict[str, Any]:
    res = await user_service.admin_give_stars(payload.tg_id, payload.amount)
    return {
        **res,
        "message": f"Пользователю {res['tg_id']} начислено {res['delta']:+d} ⭐. Баланс: {res['new_balance']} ⭐",
    }


@router.post("/admin/promos")
async def api_admin_create_promo(
    payload: AdminCreatePromoRequest,
    admin: dict[str, Any] = Depends(_require_admin),
) -> dict[str, Any]:
    res = await user_service.admin_create_promocode(payload.code, payload.reward_stars, payload.max_uses)
    return {
        **res,
        "message": f"Промокод {res['code']} на {res['reward_stars']} ⭐ создан (лимит: {res['max_uses']})",
    }
