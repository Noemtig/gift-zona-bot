from __future__ import annotations

import math
from typing import Any

ALL_MARKETS = {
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
}


def _clamp(v: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, v))


def _prob_to_odd(prob: float, margin: float = 1.06, lo: float = 1.06, hi: float = 35.0) -> float:
    safe_p = _clamp(prob, 0.015, 0.94)
    return round(_clamp(1.0 / (safe_p * margin), lo, hi), 2)


def _norm_cdf(x: float, mu: float, sd: float) -> float:
    return 0.5 * (1.0 + math.erf((x - mu) / (max(0.5, sd) * math.sqrt(2.0))))


def _poisson_vec(lam: float, max_k: int = 10) -> list[float]:
    vec: list[float] = []
    exp_neg = math.exp(-lam)
    fact = 1.0
    for k in range(max_k + 1):
        if k > 0:
            fact *= k
        vec.append(exp_neg * (lam ** k) / fact)
    return vec


def _fmt_num(val: float) -> str:
    if float(val).is_integer():
        return str(int(val))
    return f"{val:g}"


def _fmt_signed(val: float) -> str:
    num = float(val)
    if num == 0:
        return "0"
    s = _fmt_num(abs(num))
    return f"+{s}" if num > 0 else f"-{s}"


def get_base_total_line(ev: dict[str, Any]) -> float:
    if ev.get("total_line") is not None:
        return float(ev["total_line"])
    sport = ev.get("sport")
    if sport == "football":
        return 2.5
    if sport == "hockey":
        return 5.5
    if sport == "basketball":
        return 220.5
    return 44.5


def _estimate_lambdas(ev: dict[str, Any]) -> tuple[float, float]:
    sport = ev.get("sport", "football")
    oh = float(ev.get("odds_home") or 2.0)
    oa = float(ev.get("odds_away") or 2.5)
    od = float(ev["odds_draw"]) if ev.get("odds_draw") else None

    r_h = 1.0 / max(1.05, oh)
    r_a = 1.0 / max(1.05, oa)
    r_d = (1.0 / max(1.5, od)) if od else 0.0
    share_h = (r_h + 0.5 * r_d) / (r_h + r_a + r_d or 1.0)
    share_h = _clamp(share_h, 0.22, 0.78)

    base_total = get_base_total_line(ev)
    if ev.get("total_line") is not None and ev.get("odds_over") and ev.get("odds_under"):
        po = 1.0 / max(1.05, float(ev["odds_over"]))
        pu = 1.0 / max(1.05, float(ev["odds_under"]))
        p_ov = po / (po + pu)
        total_est = _clamp(base_total + (p_ov - 0.5) * (1.3 if sport == "football" else 1.8), 1.3, 7.6)
    else:
        total_est = 2.6 if sport == "football" else 5.2

    diff_scale = 0.72 if sport == "hockey" else 0.95
    delta = (share_h - 0.5) * diff_scale
    lam_h = _clamp(total_est * (0.5 + delta), 0.45, 5.2)
    lam_a = _clamp(total_est * (0.5 - delta), 0.45, 5.2)
    return lam_h, lam_a


def _build_grid_markets(ev: dict[str, Any]) -> list[dict[str, Any]]:
    sport = ev.get("sport", "football")
    home_name = ev.get("team_home", "Хозяева")
    away_name = ev.get("team_away", "Гости")
    has_draw = ev.get("odds_draw") is not None
    base_total = get_base_total_line(ev)

    lam_h, lam_a = _estimate_lambdas(ev)
    ph = _poisson_vec(lam_h, 10)
    pa = _poisson_vec(lam_a, 10)

    # Precompute full matrix probabilities
    mat = [[ph[i] * pa[j] for j in range(11)] for i in range(11)]

    p_home = sum(mat[i][j] for i in range(11) for j in range(11) if i > j)
    p_draw = sum(mat[i][i] for i in range(11))
    p_away = sum(mat[i][j] for i in range(11) for j in range(11) if i < j)
    p_btts = sum(mat[i][j] for i in range(1, 11) for j in range(1, 11))
    p_even = sum(mat[i][j] for i in range(11) for j in range(11) if (i + j) % 2 == 0)
    p_h_nil = sum(mat[i][0] for i in range(1, 11))
    p_a_nil = sum(mat[0][j] for j in range(1, 11))

    # Calibrate 1X2 probabilities to match actual event odds when available
    raw_h = 1.0 / max(1.05, float(ev["odds_home"]))
    raw_a = 1.0 / max(1.05, float(ev["odds_away"]))
    raw_d = (1.0 / max(1.5, float(ev["odds_draw"]))) if has_draw else 0.0
    raw_sum = raw_h + raw_a + raw_d or 1.0
    ch, cd, ca = raw_h / raw_sum, raw_d / raw_sum, raw_a / raw_sum

    groups: list[dict[str, Any]] = []

    # 1. Main 1X2
    main_items = [
        {
            "market": "1X2",
            "selection": "home",
            "short_label": "П1",
            "label": f"П1 ({home_name})",
            "odds": round(float(ev["odds_home"]), 2),
        }
    ]
    if has_draw:
        main_items.append(
            {
                "market": "1X2",
                "selection": "draw",
                "short_label": "Х",
                "label": "Ничья (Х)",
                "odds": round(float(ev["odds_draw"]), 2),
            }
        )
    main_items.append(
        {
            "market": "1X2",
            "selection": "away",
            "short_label": "П2",
            "label": f"П2 ({away_name})",
            "odds": round(float(ev["odds_away"]), 2),
        }
    )
    groups.append(
        {
            "key": "1X2",
            "title": "Основной исход",
            "category": "outcomes",
            "cols": 3 if has_draw else 2,
            "items": main_items,
        }
    )

    # 2. Double Chance (only when draw exists in regulation)
    if has_draw:
        groups.append(
            {
                "key": "DOUBLE_CHANCE",
                "title": "Двойной шанс",
                "category": "outcomes",
                "cols": 3,
                "items": [
                    {"market": "DOUBLE_CHANCE", "selection": "1X", "short_label": "1Х", "label": "1Х (П1 или Ничья)", "odds": _prob_to_odd(ch + cd, 1.05, 1.05)},
                    {"market": "DOUBLE_CHANCE", "selection": "12", "short_label": "12", "label": "12 (Кто-то победит)", "odds": _prob_to_odd(ch + ca, 1.05, 1.05)},
                    {"market": "DOUBLE_CHANCE", "selection": "X2", "short_label": "Х2", "label": "Х2 (Ничья или П2)", "odds": _prob_to_odd(cd + ca, 1.05, 1.05)},
                ],
            }
        )

    # 3. Multi-line Totals
    total_lines = [1.5, 2.5, 3.5, 4.5] if sport == "football" else [3.5, 4.5, 5.5, 6.5, 7.5]
    if base_total not in total_lines:
        total_lines = sorted(set([*total_lines, base_total]))
    total_items: list[dict[str, Any]] = []
    for line in total_lines:
        l_str = _fmt_num(line)
        if ev.get("total_line") is not None and abs(float(ev["total_line"]) - line) < 1e-6 and ev.get("odds_over") and ev.get("odds_under"):
            ov_odd = round(float(ev["odds_over"]), 2)
            un_odd = round(float(ev["odds_under"]), 2)
        else:
            p_ov = sum(mat[i][j] for i in range(11) for j in range(11) if (i + j) > line)
            p_eq = sum(mat[i][j] for i in range(11) for j in range(11) if (i + j) == line)
            denom = max(0.05, 1.0 - p_eq)
            ov_odd = _prob_to_odd(p_ov / denom, 1.06, 1.08, 12.0)
            un_odd = _prob_to_odd(max(0.02, 1.0 - (p_ov / denom)), 1.06, 1.08, 12.0)
        total_items.append({"market": "TOTAL", "selection": f"over:{l_str}", "short_label": f"ТБ {l_str}", "label": f"ТБ {l_str}", "odds": ov_odd})
        total_items.append({"market": "TOTAL", "selection": f"under:{l_str}", "short_label": f"ТМ {l_str}", "label": f"ТМ {l_str}", "odds": un_odd})

    groups.append(
        {
            "key": "TOTAL",
            "title": "Тоталы (Больше / Меньше)",
            "category": "totals",
            "cols": 2,
            "items": total_items,
        }
    )

    # 4. Multi-line Spreads (Handicaps)
    spread_pairs = [(-1.5, 1.5), (0.0, 0.0), (1.5, -1.5)] if sport == "football" else [(-2.5, 2.5), (-1.5, 1.5), (0.0, 0.0), (1.5, -1.5)]
    spread_items: list[dict[str, Any]] = []
    for sh_line, sa_line in spread_pairs:
        if (
            ev.get("spread_home") is not None
            and abs(float(ev["spread_home"]) - sh_line) < 1e-6
            and ev.get("odds_spread_home")
            and ev.get("odds_spread_away")
        ):
            o_sh = round(float(ev["odds_spread_home"]), 2)
            o_sa = round(float(ev["odds_spread_away"]), 2)
        elif sh_line == 0.0:
            # Draw-no-bet (Фора 0): push on draw
            denom = max(0.05, p_home + p_away)
            o_sh = _prob_to_odd(p_home / denom, 1.06, 1.12, 9.0)
            o_sa = _prob_to_odd(p_away / denom, 1.06, 1.12, 9.0)
        else:
            p_cov_h = sum(mat[i][j] for i in range(11) for j in range(11) if (i + sh_line) > j)
            p_cov_a = sum(mat[i][j] for i in range(11) for j in range(11) if (j + sa_line) > i)
            o_sh = _prob_to_odd(p_cov_h, 1.06, 1.08, 12.0)
            o_sa = _prob_to_odd(p_cov_a, 1.06, 1.08, 12.0)

        s_h_txt = _fmt_signed(sh_line)
        s_a_txt = _fmt_signed(sa_line)
        spread_items.append(
            {
                "market": "SPREAD",
                "selection": f"home:{_fmt_num(sh_line)}",
                "short_label": f"Ф1 ({s_h_txt})",
                "label": f"Ф1 ({s_h_txt})",
                "odds": o_sh,
            }
        )
        spread_items.append(
            {
                "market": "SPREAD",
                "selection": f"away:{_fmt_num(sa_line)}",
                "short_label": f"Ф2 ({s_a_txt})",
                "label": f"Ф2 ({s_a_txt})",
                "odds": o_sa,
            }
        )

    groups.append(
        {
            "key": "SPREAD",
            "title": "Форы (Гандикап)",
            "category": "spreads",
            "cols": 2,
            "items": spread_items,
        }
    )

    # 5. Both Teams To Score
    groups.append(
        {
            "key": "BTTS",
            "title": "Обе команды забьют",
            "category": "combos",
            "cols": 2,
            "items": [
                {"market": "BTTS", "selection": "yes", "short_label": "ОЗ — Да", "label": "Обе забьют: Да", "odds": _prob_to_odd(p_btts, 1.06, 1.12, 6.5)},
                {"market": "BTTS", "selection": "no", "short_label": "ОЗ — Нет", "label": "Обе забьют: Нет", "odds": _prob_to_odd(1.0 - p_btts, 1.06, 1.12, 6.5)},
            ],
        }
    )

    # 6. Team Totals
    tt_lines = [0.5, 1.5, 2.5] if sport == "football" else [1.5, 2.5, 3.5]
    tt_home_items: list[dict[str, Any]] = []
    tt_away_items: list[dict[str, Any]] = []
    for tl in tt_lines:
        tl_str = _fmt_num(tl)
        p_h_ov = sum(ph[i] for i in range(11) if i > tl)
        p_a_ov = sum(pa[j] for j in range(11) if j > tl)
        tt_home_items.append({"market": "TEAM_TOTAL_HOME", "selection": f"over:{tl_str}", "short_label": f"ИТ1 Б {tl_str}", "label": f"ИТ1 ({home_name}) Б {tl_str}", "odds": _prob_to_odd(p_h_ov, 1.06, 1.08, 10.0)})
        tt_home_items.append({"market": "TEAM_TOTAL_HOME", "selection": f"under:{tl_str}", "short_label": f"ИТ1 М {tl_str}", "label": f"ИТ1 ({home_name}) М {tl_str}", "odds": _prob_to_odd(1.0 - p_h_ov, 1.06, 1.08, 10.0)})
        tt_away_items.append({"market": "TEAM_TOTAL_AWAY", "selection": f"over:{tl_str}", "short_label": f"ИТ2 Б {tl_str}", "label": f"ИТ2 ({away_name}) Б {tl_str}", "odds": _prob_to_odd(p_a_ov, 1.06, 1.08, 10.0)})
        tt_away_items.append({"market": "TEAM_TOTAL_AWAY", "selection": f"under:{tl_str}", "short_label": f"ИТ2 М {tl_str}", "label": f"ИТ2 ({away_name}) М {tl_str}", "odds": _prob_to_odd(1.0 - p_a_ov, 1.06, 1.08, 10.0)})

    groups.append({"key": "TEAM_TOTAL_HOME", "title": f"Инд. тотал: {home_name}", "category": "team_totals", "cols": 2, "items": tt_home_items})
    groups.append({"key": "TEAM_TOTAL_AWAY", "title": f"Инд. тотал: {away_name}", "category": "team_totals", "cols": 2, "items": tt_away_items})

    # 7. Result + Total Combo
    bt_str = _fmt_num(base_total)
    p_ho = sum(mat[i][j] for i in range(11) for j in range(11) if i > j and (i + j) > base_total)
    p_hu = sum(mat[i][j] for i in range(11) for j in range(11) if i > j and (i + j) < base_total)
    p_ao = sum(mat[i][j] for i in range(11) for j in range(11) if i < j and (i + j) > base_total)
    p_au = sum(mat[i][j] for i in range(11) for j in range(11) if i < j and (i + j) < base_total)
    groups.append(
        {
            "key": "RESULT_AND_TOTAL",
            "title": f"Исход + Тотал ({bt_str})",
            "category": "combos",
            "cols": 2,
            "items": [
                {"market": "RESULT_AND_TOTAL", "selection": "home_over", "short_label": f"П1 и ТБ {bt_str}", "label": f"П1 и ТБ {bt_str}", "odds": _prob_to_odd(p_ho, 1.08, 1.40, 18.0)},
                {"market": "RESULT_AND_TOTAL", "selection": "home_under", "short_label": f"П1 и ТМ {bt_str}", "label": f"П1 и ТМ {bt_str}", "odds": _prob_to_odd(p_hu, 1.08, 1.40, 18.0)},
                {"market": "RESULT_AND_TOTAL", "selection": "away_over", "short_label": f"П2 и ТБ {bt_str}", "label": f"П2 и ТБ {bt_str}", "odds": _prob_to_odd(p_ao, 1.08, 1.40, 22.0)},
                {"market": "RESULT_AND_TOTAL", "selection": "away_under", "short_label": f"П2 и ТМ {bt_str}", "label": f"П2 и ТМ {bt_str}", "odds": _prob_to_odd(p_au, 1.08, 1.40, 22.0)},
            ],
        }
    )

    # 8. Win to Nil
    groups.append(
        {
            "key": "WIN_TO_NIL",
            "title": "Победа всухую",
            "category": "combos",
            "cols": 2,
            "items": [
                {"market": "WIN_TO_NIL", "selection": "home", "short_label": f"{home_name} всухую", "label": f"П1 всухую ({home_name})", "odds": _prob_to_odd(p_h_nil, 1.08, 1.60, 24.0)},
                {"market": "WIN_TO_NIL", "selection": "away", "short_label": f"{away_name} всухую", "label": f"П2 всухую ({away_name})", "odds": _prob_to_odd(p_a_nil, 1.08, 1.60, 28.0)},
            ],
        }
    )

    # 9. Odd / Even
    groups.append(
        {
            "key": "ODD_EVEN",
            "title": "Тотал: Чёт / Нечёт",
            "category": "combos",
            "cols": 2,
            "items": [
                {"market": "ODD_EVEN", "selection": "even", "short_label": "Чёт", "label": "Тотал Чёт", "odds": _prob_to_odd(p_even, 1.05, 1.75, 2.15)},
                {"market": "ODD_EVEN", "selection": "odd", "short_label": "Нечёт", "label": "Тотал Нечёт", "odds": _prob_to_odd(1.0 - p_even, 1.05, 1.75, 2.15)},
            ],
        }
    )

    # 10. Correct Score (Top realistic scores)
    score_candidates = (
        [(1, 0), (2, 0), (2, 1), (1, 1), (0, 0), (0, 1), (1, 2), (3, 1), (2, 2)]
        if sport == "football"
        else [(2, 1), (3, 1), (3, 2), (4, 2), (2, 2), (3, 3), (1, 2), (2, 3), (1, 3)]
    )
    cs_items = []
    for sh, sa in score_candidates:
        sc_str = f"{sh}:{sa}"
        cs_items.append(
            {
                "market": "CORRECT_SCORE",
                "selection": sc_str,
                "short_label": sc_str,
                "label": f"Точный счёт {sc_str}",
                "odds": _prob_to_odd(mat[sh][sa], 1.10, 4.50, 35.0),
            }
        )
    groups.append({"key": "CORRECT_SCORE", "title": "Точный счёт", "category": "score", "cols": 3, "items": cs_items})

    return groups


def _build_normal_markets(ev: dict[str, Any]) -> list[dict[str, Any]]:
    sport = ev.get("sport", "basketball")
    home_name = ev.get("team_home", "Хозяева")
    away_name = ev.get("team_away", "Гости")

    base_total = get_base_total_line(ev)
    total_sd = 14.5 if sport == "basketball" else 9.5

    if ev.get("spread_home") is not None:
        spread_mean = -float(ev["spread_home"])
    else:
        rh = 1.0 / max(1.05, float(ev["odds_home"]))
        ra = 1.0 / max(1.05, float(ev["odds_away"]))
        spread_mean = ((rh / (rh + ra)) - 0.5) * (16.0 if sport == "basketball" else 11.0)

    mean_h = (base_total + spread_mean) / 2.0
    mean_a = (base_total - spread_mean) / 2.0
    team_sd = total_sd * 0.72
    spread_sd = 11.5 if sport == "basketball" else 8.5

    groups: list[dict[str, Any]] = []

    # 1. Main Moneyline
    groups.append(
        {
            "key": "1X2",
            "title": "Победитель матча",
            "category": "outcomes",
            "cols": 2,
            "items": [
                {"market": "1X2", "selection": "home", "short_label": "П1", "label": f"П1 ({home_name})", "odds": round(float(ev["odds_home"]), 2)},
                {"market": "1X2", "selection": "away", "short_label": "П2", "label": f"П2 ({away_name})", "odds": round(float(ev["odds_away"]), 2)},
            ],
        }
    )

    # 2. Multi-line Totals
    deltas = [-10.0, -5.0, 0.0, 5.0, 10.0] if sport == "basketball" else [-6.0, -3.0, 0.0, 3.0, 6.0]
    total_items: list[dict[str, Any]] = []
    for d in deltas:
        line = round(base_total + d, 1)
        l_str = _fmt_num(line)
        if d == 0.0 and ev.get("odds_over") and ev.get("odds_under"):
            ov_odd = round(float(ev["odds_over"]), 2)
            un_odd = round(float(ev["odds_under"]), 2)
        else:
            p_ov = 1.0 - _norm_cdf(line, base_total, total_sd)
            ov_odd = _prob_to_odd(p_ov, 1.05, 1.15, 6.5)
            un_odd = _prob_to_odd(1.0 - p_ov, 1.05, 1.15, 6.5)
        total_items.append({"market": "TOTAL", "selection": f"over:{l_str}", "short_label": f"ТБ {l_str}", "label": f"ТБ {l_str}", "odds": ov_odd})
        total_items.append({"market": "TOTAL", "selection": f"under:{l_str}", "short_label": f"ТМ {l_str}", "label": f"ТМ {l_str}", "odds": un_odd})
    groups.append({"key": "TOTAL", "title": "Тоталы (Больше / Меньше)", "category": "totals", "cols": 2, "items": total_items})

    # 3. Multi-line Spreads
    base_sp = float(ev["spread_home"]) if ev.get("spread_home") is not None else round(-spread_mean * 2) / 2
    sp_deltas = [-4.0, 0.0, 4.0] if sport == "basketball" else [-3.5, 0.0, 3.5]
    spread_items: list[dict[str, Any]] = []
    for d in sp_deltas:
        sh_line = round(base_sp + d, 1)
        sa_line = round(-sh_line, 1)
        if d == 0.0 and ev.get("spread_home") is not None and ev.get("odds_spread_home") and ev.get("odds_spread_away"):
            o_sh = round(float(ev["odds_spread_home"]), 2)
            o_sa = round(float(ev["odds_spread_away"]), 2)
        else:
            p_cov_h = 1.0 - _norm_cdf(-sh_line, spread_mean, spread_sd)
            o_sh = _prob_to_odd(p_cov_h, 1.05, 1.15, 6.5)
            o_sa = _prob_to_odd(1.0 - p_cov_h, 1.05, 1.15, 6.5)
        spread_items.append({"market": "SPREAD", "selection": f"home:{_fmt_num(sh_line)}", "short_label": f"Ф1 ({_fmt_signed(sh_line)})", "label": f"Ф1 ({_fmt_signed(sh_line)})", "odds": o_sh})
        spread_items.append({"market": "SPREAD", "selection": f"away:{_fmt_num(sa_line)}", "short_label": f"Ф2 ({_fmt_signed(sa_line)})", "label": f"Ф2 ({_fmt_signed(sa_line)})", "odds": o_sa})
    groups.append({"key": "SPREAD", "title": "Форы (Гандикап)", "category": "spreads", "cols": 2, "items": spread_items})

    # 4. Team Totals
    tt_step = 5.0 if sport == "basketball" else 3.0
    for key, t_name, mu in [("TEAM_TOTAL_HOME", home_name, mean_h), ("TEAM_TOTAL_AWAY", away_name, mean_a)]:
        center = math.floor(mu) + 0.5
        tt_items: list[dict[str, Any]] = []
        prefix = "ИТ1" if key == "TEAM_TOTAL_HOME" else "ИТ2"
        for d in (-tt_step, 0.0, tt_step):
            line = round(max(1.5, center + d), 1)
            l_str = _fmt_num(line)
            p_ov = 1.0 - _norm_cdf(line, mu, team_sd)
            tt_items.append({"market": key, "selection": f"over:{l_str}", "short_label": f"{prefix} Б {l_str}", "label": f"{prefix} ({t_name}) Б {l_str}", "odds": _prob_to_odd(p_ov, 1.05, 1.18, 5.5)})
            tt_items.append({"market": key, "selection": f"under:{l_str}", "short_label": f"{prefix} М {l_str}", "label": f"{prefix} ({t_name}) М {l_str}", "odds": _prob_to_odd(1.0 - p_ov, 1.05, 1.18, 5.5)})
        groups.append({"key": key, "title": f"Инд. тотал: {t_name}", "category": "team_totals", "cols": 2, "items": tt_items})

    # 5. Odd / Even
    groups.append(
        {
            "key": "ODD_EVEN",
            "title": "Тотал: Чёт / Нечёт",
            "category": "combos",
            "cols": 2,
            "items": [
                {"market": "ODD_EVEN", "selection": "even", "short_label": "Чёт", "label": "Тотал Чёт", "odds": 1.90},
                {"market": "ODD_EVEN", "selection": "odd", "short_label": "Нечёт", "label": "Тотал Нечёт", "odds": 1.90},
            ],
        }
    )
    return groups


def build_event_markets(ev: dict[str, Any]) -> list[dict[str, Any]]:
    sport = ev.get("sport", "football")
    if sport in ("basketball", "nfl"):
        return _build_normal_markets(ev)
    return _build_grid_markets(ev)


def count_event_outcomes(ev: dict[str, Any]) -> int:
    return sum(len(g["items"]) for g in build_event_markets(ev))


def _normalize_legacy_selection(ev: dict[str, Any], market: str, selection: str) -> str:
    if market == "TOTAL" and selection in ("over", "under"):
        line = _fmt_num(get_base_total_line(ev))
        return f"{selection}:{line}"
    if market == "SPREAD" and selection == "spread_home" and ev.get("spread_home") is not None:
        return f"home:{_fmt_num(float(ev['spread_home']))}"
    if market == "SPREAD" and selection == "spread_away" and ev.get("spread_away") is not None:
        return f"away:{_fmt_num(float(ev['spread_away']))}"
    return selection


def resolve_market_selection(ev: dict[str, Any], market: str, selection: str) -> tuple[float, str] | None:
    norm_sel = _normalize_legacy_selection(ev, market, selection)
    for grp in build_event_markets(ev):
        for item in grp["items"]:
            if item["market"] == market and item["selection"] == norm_sel:
                return float(item["odds"]), str(item["label"])
    return None


def _parse_line_selection(selection: str) -> tuple[str, float | None]:
    if ":" in selection:
        side, raw = selection.split(":", 1)
        try:
            return side, float(raw)
        except ValueError:
            return side, None
    return selection, None


def evaluate_market_outcome(
    market: str,
    selection: str,
    score_home: int,
    score_away: int,
    ev: dict[str, Any],
) -> str:
    total = score_home + score_away

    if market == "1X2":
        if selection == "home":
            return "won" if score_home > score_away else "lost"
        if selection == "draw":
            return "won" if score_home == score_away else "lost"
        if selection == "away":
            return "won" if score_home < score_away else "lost"
        return "lost"

    if market == "DOUBLE_CHANCE":
        if selection == "1X":
            return "won" if score_home >= score_away else "lost"
        if selection == "12":
            return "won" if score_home != score_away else "lost"
        if selection == "X2":
            return "won" if score_away >= score_home else "lost"
        return "lost"

    if market == "TOTAL":
        side, line = _parse_line_selection(selection)
        if line is None:
            line = ev.get("total_line")
        if line is None:
            return "lost"
        line_f = float(line)
        if total == line_f:
            return "refunded"
        if side == "over":
            return "won" if total > line_f else "lost"
        if side == "under":
            return "won" if total < line_f else "lost"
        return "lost"

    if market == "SPREAD":
        if selection == "spread_home" and ev.get("spread_home") is not None:
            side, line = "home", float(ev["spread_home"])
        elif selection == "spread_away" and ev.get("spread_away") is not None:
            side, line = "away", float(ev["spread_away"])
        else:
            side, line = _parse_line_selection(selection)
        if line is None:
            return "lost"
        diff = (score_home + float(line) - score_away) if side == "home" else (score_away + float(line) - score_home)
        if diff > 0:
            return "won"
        if diff == 0:
            return "refunded"
        return "lost"

    if market == "BTTS":
        both = score_home > 0 and score_away > 0
        if selection == "yes":
            return "won" if both else "lost"
        if selection == "no":
            return "won" if not both else "lost"
        return "lost"

    if market == "TEAM_TOTAL_HOME":
        side, line = _parse_line_selection(selection)
        if line is None:
            return "lost"
        if score_home == line:
            return "refunded"
        return "won" if (score_home > line if side == "over" else score_home < line) else "lost"

    if market == "TEAM_TOTAL_AWAY":
        side, line = _parse_line_selection(selection)
        if line is None:
            return "lost"
        if score_away == line:
            return "refunded"
        return "won" if (score_away > line if side == "over" else score_away < line) else "lost"

    if market == "RESULT_AND_TOTAL":
        base_line = get_base_total_line(ev)
        if selection == "home_over":
            return "won" if (score_home > score_away and total > base_line) else "lost"
        if selection == "home_under":
            return "won" if (score_home > score_away and total < base_line) else "lost"
        if selection == "away_over":
            return "won" if (score_away > score_home and total > base_line) else "lost"
        if selection == "away_under":
            return "won" if (score_away > score_home and total < base_line) else "lost"
        return "lost"

    if market == "WIN_TO_NIL":
        if selection == "home":
            return "won" if (score_home > score_away and score_away == 0) else "lost"
        if selection == "away":
            return "won" if (score_away > score_home and score_home == 0) else "lost"
        return "lost"

    if market == "ODD_EVEN":
        is_even = (total % 2) == 0
        if selection == "even":
            return "won" if is_even else "lost"
        if selection == "odd":
            return "won" if not is_even else "lost"
        return "lost"

    if market == "CORRECT_SCORE":
        return "won" if f"{score_home}:{score_away}" == selection else "lost"

    return "lost"
