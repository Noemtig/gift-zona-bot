from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel, Field


class WithdrawRequest(BaseModel):
    target_username: str = Field(..., min_length=2, max_length=64)


class PlaceBetRequest(BaseModel):
    event_id: int
    market: Literal["1X2", "TOTAL", "SPREAD"]
    selection: Literal["home", "draw", "away", "over", "under", "spread_home", "spread_away"]
    stake: int = Field(..., ge=10, le=1000000)


class ExpressLegRequest(BaseModel):
    event_id: int
    market: Literal["1X2", "TOTAL", "SPREAD"]
    selection: Literal["home", "draw", "away", "over", "under", "spread_home", "spread_away"]


class PlaceExpressBetRequest(BaseModel):
    legs: list[ExpressLegRequest] = Field(..., min_length=2, max_length=10)
    stake: int = Field(..., ge=10, le=1000000)


class RedeemPromoRequest(BaseModel):
    code: str = Field(..., min_length=2, max_length=32)


class SettleEventRequest(BaseModel):
    score_home: int = Field(..., ge=0, le=500)
    score_away: int = Field(..., ge=0, le=500)


class AdminWithdrawActionRequest(BaseModel):
    note: Optional[str] = Field(default="", max_length=200)
