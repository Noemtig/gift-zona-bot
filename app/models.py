from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel, Field, field_validator


class WithdrawRequest(BaseModel):
    target_username: str = Field(..., min_length=2, max_length=64)


MarketType = Literal[
    "1X2",
    "DOUBLE_CHANCE",
    "TOTAL",
    "SPREAD",
    "BTTS",
    "TEAM_TOTAL_HOME",
    "TEAM_TOTAL_AWAY",
    "RESULT_AND_TOTAL",
    "WIN_TO_NIL",
    "ODD_EVEN",
    "CORRECT_SCORE",
]


class PlaceBetRequest(BaseModel):
    event_id: int
    market: MarketType
    selection: str = Field(..., min_length=1, max_length=32)
    stake: int = Field(..., ge=10, le=1000000)


class ExpressLegRequest(BaseModel):
    event_id: int
    market: MarketType
    selection: str = Field(..., min_length=1, max_length=32)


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


class AdminGiveRequest(BaseModel):
    tg_id: int
    amount: int = Field(..., ge=-1000000, le=1000000)

    @field_validator("amount")
    @classmethod
    def _non_zero_amount(cls, v: int) -> int:
        if v == 0:
            raise ValueError("Сумма не должна быть равна 0")
        return v


class AdminCreatePromoRequest(BaseModel):
    code: str = Field(..., min_length=2, max_length=32)
    reward_stars: int = Field(..., ge=1, le=1000000)
    max_uses: int = Field(default=100, ge=1, le=100000)


class SellBulkInventoryRequest(BaseModel):
    sell_all: bool = False
    inventory_ids: list[int] = Field(default_factory=list, max_length=500)
