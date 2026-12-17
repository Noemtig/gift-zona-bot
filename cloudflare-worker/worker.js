const WIN_INDEX = 36;
const STRIP_LENGTH = 45;
const SYNC_TTL_MS = 60_000;
const KHL_STANDINGS_TTL_MS = 6 * 3600 * 1000;
const ESPN_BASE = "https://site.api.espn.com/apis/site/v2/sports";
const KHL_EVENTS_URL = "https://khl.api.webcaster.pro/api/khl_mobile/events_v2.json";
const KHL_TABLES_URL = "https://khl.api.webcaster.pro/api/khl_mobile/tables_v2.json";

const SPORT_LABELS = {
  hockey: "🏒 Хоккей",
  football: "⚽ Футбол",
  basketball: "🏀 Баскетбол",
  nfl: "🏈 NFL",
  esports: "🎮 Киберспорт",
};

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, X-Telegram-Init-Data",
  "Access-Control-Max-Age": "86400",
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...CORS_HEADERS,
    },
  });
}

function logInfo(event, extra = {}) {
  console.log(JSON.stringify({ level: "info", event, ts: new Date().toISOString(), ...extra }));
}

function logError(event, err, extra = {}) {
  console.error(
    JSON.stringify({
      level: "error",
      event,
      error: err instanceof Error ? err.message : String(err),
      ts: new Date().toISOString(),
      ...extra,
    })
  );
}

function secureRandomFloat() {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return arr[0] / 4294967296;
}

function weightedPick(items) {
  const total = items.reduce((s, it) => s + Number(it.weight || 0), 0) || 1;
  let r = secureRandomFloat() * total;
  for (const it of items) {
    r -= Number(it.weight || 0);
    if (r <= 0) return it;
  }
  return items[items.length - 1];
}

function parseAdminIds(raw) {
  const set = new Set();
  for (const part of String(raw || "").split(",")) {
    const clean = part.trim();
    if (/^-?\d+$/.test(clean)) set.add(Number(clean));
  }
  return set;
}

function cooldownRemaining(lastIso, hours = 24) {
  if (!lastIso) return 0;
  const ms = new Date(lastIso).getTime();
  if (!Number.isFinite(ms)) return 0;
  return Math.max(0, Math.floor((ms + hours * 3600 * 1000 - Date.now()) / 1000));
}

function formatUserRow(row, referralsCount = 0) {
  const dailyCd = cooldownRemaining(row.last_daily_bonus, 24);
  const freeCd = cooldownRemaining(row.last_free_case, 24);
  return {
    id: row.id,
    tg_id: row.tg_id,
    username: row.username || "",
    first_name: row.first_name || "Игрок",
    balance: Number(row.balance || 0),
    total_wagered: Number(row.total_wagered || 0),
    total_won: Number(row.total_won || 0),
    referrer_id: row.referrer_id ?? null,
    is_admin: Boolean(row.is_admin),
    created_at: row.created_at,
    can_claim_daily: dailyCd === 0,
    daily_cooldown_seconds: dailyCd,
    can_open_free_case: freeCd === 0,
    free_case_cooldown_seconds: freeCd,
    referrals_count: Number(referralsCount || 0),
  };
}

// --- Telegram WebApp HMAC Verification ---
function hexToBytes(hex) {
  if (!/^[0-9a-f]+$/i.test(hex) || hex.length % 2 !== 0) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < hex.length; i += 2) {
    out[i / 2] = parseInt(hex.slice(i, i + 2), 16);
  }
  return out;
}

async function verifyTelegramInitData(initData, botToken, maxAgeSeconds = 86400) {
  if (!initData) throw new HttpError(401, "Missing initData");
  if (!botToken) throw new HttpError(401, "BOT_TOKEN not configured");

  const params = new URLSearchParams(initData);
  const receivedHash = params.get("hash");
  if (!receivedHash) throw new HttpError(401, "Missing hash in initData");

  const pairs = [];
  for (const [k, v] of params.entries()) {
    if (k !== "hash") pairs.push([k, v]);
  }
  pairs.sort((a, b) => a[0].localeCompare(b[0]));
  const dataCheckString = pairs.map(([k, v]) => `${k}=${v}`).join("\n");

  const enc = new TextEncoder();
  const webAppKey = await crypto.subtle.importKey(
    "raw",
    enc.encode("WebAppData"),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const secretKeyBytes = await crypto.subtle.sign("HMAC", webAppKey, enc.encode(botToken));
  const checkKey = await crypto.subtle.importKey(
    "raw",
    secretKeyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"]
  );
  const hashBytes = hexToBytes(receivedHash);
  if (!hashBytes) throw new HttpError(401, "Malformed hash");

  const valid = await crypto.subtle.verify("HMAC", checkKey, hashBytes, enc.encode(dataCheckString));
  if (!valid) throw new HttpError(401, "Invalid Telegram initData signature");

  const authDate = Number(params.get("auth_date") || 0);
  if (!Number.isFinite(authDate) || Math.floor(Date.now() / 1000) - authDate > maxAgeSeconds) {
    throw new HttpError(401, "Expired Telegram initData");
  }

  let tgUser = null;
  try {
    tgUser = JSON.parse(params.get("user") || "{}");
  } catch {
    throw new HttpError(401, "Invalid user payload");
  }
  if (!tgUser?.id) throw new HttpError(401, "Missing user id in initData");

  return {
    user: tgUser,
    start_param: params.get("start_param") || "",
  };
}

// --- User Service ---
async function getOrCreateUser(env, { tgId, username = "", firstName = "Игрок", referrerTgId = null }) {
  const nowIso = new Date().toISOString();
  const cleanUsername = String(username || "").replace(/^@/, "").trim();
  const cleanName = (String(firstName || "Игрок").trim() || "Игрок").slice(0, 64);
  const adminSet = parseAdminIds(env.ADMIN_IDS);
  const shouldBeAdmin = adminSet.has(Number(tgId)) ? 1 : 0;

  const existing = await env.DB.prepare("SELECT * FROM users WHERE tg_id = ?").bind(tgId).first();
  if (existing) {
    const newAdmin = existing.is_admin || shouldBeAdmin ? 1 : 0;
    if (
      (existing.username || "") !== cleanUsername ||
      (existing.first_name || "") !== cleanName ||
      Number(existing.is_admin) !== newAdmin
    ) {
      await env.DB.prepare("UPDATE users SET username = ?, first_name = ?, is_admin = ? WHERE id = ?")
        .bind(cleanUsername, cleanName, newAdmin, existing.id)
        .run();
    }
    const updated = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(existing.id).first();
    const refRow = await env.DB.prepare("SELECT COUNT(*) AS cnt FROM users WHERE referrer_id = ?")
      .bind(existing.id)
      .first();
    return formatUserRow(updated, refRow?.cnt || 0);
  }

  let referrerDbId = null;
  if (referrerTgId && Number(referrerTgId) !== Number(tgId)) {
    const refUser = await env.DB.prepare("SELECT id FROM users WHERE tg_id = ?").bind(Number(referrerTgId)).first();
    if (refUser) referrerDbId = refUser.id;
  }

  const startBal = Number(env.STARTING_BALANCE || 1000);
  const ins = await env.DB.prepare(
    "INSERT OR IGNORE INTO users (tg_id, username, first_name, balance, referrer_id, is_admin, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
  )
    .bind(tgId, cleanUsername, cleanName, startBal, referrerDbId, shouldBeAdmin, nowIso)
    .run();

  const created = await env.DB.prepare("SELECT * FROM users WHERE tg_id = ?").bind(tgId).first();
  if (!created) throw new HttpError(500, "Failed to create user");

  if (ins.meta.changes > 0) {
    await env.DB.prepare(
      "INSERT INTO transactions (user_id, type, amount, description, created_at) VALUES (?, 'welcome', ?, 'Стартовый баланс Arsbet', ?)"
    )
      .bind(created.id, startBal, nowIso)
      .run();

    if (referrerDbId) {
      const refBonus = Number(env.REFERRAL_BONUS || 150);
      await env.DB.batch([
        env.DB.prepare("UPDATE users SET balance = balance + ? WHERE id = ?").bind(refBonus, referrerDbId),
        env.DB.prepare(
          "INSERT INTO transactions (user_id, type, amount, description, created_at) VALUES (?, 'referral', ?, ?, ?)"
        ).bind(referrerDbId, refBonus, `Бонус за приглашение ${cleanName}`, nowIso),
      ]);
    }
  }

  const refRow = await env.DB.prepare("SELECT COUNT(*) AS cnt FROM users WHERE referrer_id = ?")
    .bind(created.id)
    .first();
  return formatUserRow(created, refRow?.cnt || 0);
}

async function resolveRequestUser(request, env) {
  const initData = request.headers.get("X-Telegram-Init-Data") || "";
  if (initData) {
    const parsed = await verifyTelegramInitData(initData, env.BOT_TOKEN);
    const startParam = parsed.start_param || "";
    const refTgId = startParam.startsWith("ref_") && /^\d+$/.test(startParam.slice(4)) ? Number(startParam.slice(4)) : null;
    return getOrCreateUser(env, {
      tgId: Number(parsed.user.id),
      username: parsed.user.username || "",
      firstName: parsed.user.first_name || "Игрок",
      referrerTgId: refTgId,
    });
  }

  if (String(env.DEMO_MODE || "true").toLowerCase() === "true") {
    return getOrCreateUser(env, {
      tgId: 100001,
      username: "demo_player",
      firstName: "Demo Player",
    });
  }

  throw new HttpError(401, "Откройте приложение через Telegram-бота");
}

// --- Telegram Messaging ---
async function sendTgMessage(env, chatId, text, replyMarkup = null) {
  if (!env.BOT_TOKEN || !chatId || Number(chatId) === 100001) return;
  try {
    const body = { chat_id: chatId, text, parse_mode: "HTML" };
    if (replyMarkup) body.reply_markup = replyMarkup;
    await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch (err) {
    logError("tg_send_failed", err, { chatId });
  }
}

async function notifyAdmins(env, text) {
  const ids = parseAdminIds(env.ADMIN_IDS);
  await Promise.all(
    Array.from(ids)
      .filter((id) => id !== 100001)
      .map((id) => sendTgMessage(env, id, text))
  );
}

// --- ESPN + KHL Real Feed Parsers ---
async function fetchJsonTimeout(url, ms = 8500) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const resp = await fetch(url, {
      signal: ctrl.signal,
      headers: { "User-Agent": "ArsbetWorker/1.0" },
    });
    if (!resp.ok) return null;
    return await resp.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function americanToDecimal(rawOdds) {
  if (rawOdds === null || rawOdds === undefined) return null;
  const s = String(rawOdds).trim().toUpperCase();
  if (!s || s === "OFF" || s === "N/A" || s === "NL" || s === "--") return null;
  if (s === "EVEN" || s === "EV" || s === "PK") return 2.0;
  const val = Number(s.replace("+", ""));
  if (!Number.isFinite(val) || val === 0) return null;
  if (val > 0) return Number((1 + val / 100).toFixed(2));
  return Number((1 + 100 / Math.abs(val)).toFixed(2));
}

function safeFloat(val) {
  if (val === null || val === undefined) return null;
  const n = Number(String(val).trim().replace(/^[oOuU+]+/, ""));
  return Number.isFinite(n) ? n : null;
}

function safeScore(val) {
  const n = Number(val);
  return Number.isFinite(n) ? Math.trunc(n) : 0;
}

function pickOdds(node, key) {
  if (!node || typeof node !== "object") return null;
  for (const b of ["close", "open", "current"]) {
    if (node[b] && node[b][key] !== undefined && node[b][key] !== null) return node[b][key];
  }
  return node[key] !== undefined ? node[key] : null;
}

function parseEspnScoreboard(payload, sport, leagueTitle) {
  const out = [];
  for (const ev of payload?.events || []) {
    const comp = ev.competitions?.[0];
    if (!comp) continue;
    const competitors = comp.competitors || [];
    const homeComp = competitors.find((c) => c.homeAway === "home");
    const awayComp = competitors.find((c) => c.homeAway === "away");
    if (!homeComp || !awayComp) continue;

    const homeTeam = homeComp.team || {};
    const awayTeam = awayComp.team || {};
    const statusType = comp.status?.type || ev.status?.type || {};
    const st = statusType.state || "pre";
    const normStatus = st === "in" ? "live" : st === "post" ? "finished" : "upcoming";
    const matchClock =
      normStatus === "finished"
        ? "Завершён"
        : String(statusType.shortDetail || statusType.detail || "").trim();

    const oddsObj = comp.odds?.[0] || {};
    const ml = oddsObj.moneyline || {};
    const oddsHome = americanToDecimal(pickOdds(ml.home, "odds") ?? oddsObj.homeTeamOdds?.moneyLine);
    const oddsAway = americanToDecimal(pickOdds(ml.away, "odds") ?? oddsObj.awayTeamOdds?.moneyLine);
    const oddsDraw = americanToDecimal(pickOdds(ml.draw, "odds") ?? oddsObj.drawOdds?.moneyLine);

    if (normStatus === "upcoming" && (!oddsHome || !oddsAway)) continue;

    const tot = oddsObj.total || {};
    const totalLine = safeFloat(oddsObj.overUnder) ?? safeFloat(pickOdds(tot.over, "line"));
    let oddsOver = americanToDecimal(pickOdds(tot.over, "odds"));
    let oddsUnder = americanToDecimal(pickOdds(tot.under, "odds"));
    if (totalLine !== null) {
      if (!oddsOver) oddsOver = 1.9;
      if (!oddsUnder) oddsUnder = 1.9;
    }

    const ps = oddsObj.pointSpread || {};
    let spreadHome = safeFloat(pickOdds(ps.home, "line")) ?? safeFloat(oddsObj.spread);
    let spreadAway = safeFloat(pickOdds(ps.away, "line"));
    if (spreadAway === null && spreadHome !== null) spreadAway = Number((-spreadHome).toFixed(2));
    let oddsSpreadHome = americanToDecimal(pickOdds(ps.home, "odds"));
    let oddsSpreadAway = americanToDecimal(pickOdds(ps.away, "odds"));
    if (spreadHome !== null && (!oddsSpreadHome || !oddsSpreadAway)) {
      spreadHome = null;
      spreadAway = null;
      oddsSpreadHome = null;
      oddsSpreadAway = null;
    }

    out.push({
      external_id: `espn:${sport}:${ev.id}`,
      sport,
      league: leagueTitle,
      team_home: (homeTeam.shortDisplayName || homeTeam.displayName || "Home").trim(),
      team_away: (awayTeam.shortDisplayName || awayTeam.displayName || "Away").trim(),
      home_logo: homeTeam.logo || "",
      away_logo: awayTeam.logo || "",
      home_color: String(homeTeam.color || "").replace(/^#/, ""),
      away_color: String(awayTeam.color || "").replace(/^#/, ""),
      home_record: homeComp.records?.[0]?.summary || "",
      away_record: awayComp.records?.[0]?.summary || "",
      start_time: ev.date || "",
      status: normStatus,
      score_home: safeScore(homeComp.score),
      score_away: safeScore(awayComp.score),
      match_clock: matchClock,
      odds_home: oddsHome || 1.9,
      odds_draw: oddsDraw,
      odds_away: oddsAway || 1.9,
      odds_over: oddsOver,
      odds_under: oddsUnder,
      total_line: totalLine,
      spread_home: spreadHome,
      odds_spread_home: oddsSpreadHome,
      spread_away: spreadAway,
      odds_spread_away: oddsSpreadAway,
      odds_provider: oddsObj.provider?.displayName || oddsObj.provider?.name || "DraftKings",
    });
  }
  return out;
}

function formatYmdEst(offsetDays = 0) {
  const estMs = Date.now() - 5 * 3600 * 1000 + offsetDays * 86400 * 1000;
  const d = new Date(estMs);
  return `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}${String(d.getUTCDate()).padStart(2, "0")}`;
}

function buildFeedSpecs() {
  const d0 = formatYmdEst(0);
  const d1 = formatYmdEst(1);
  return [
    ["hockey", "NHL", `${ESPN_BASE}/hockey/nhl/scoreboard`],
    ["hockey", "NHL", `${ESPN_BASE}/hockey/nhl/scoreboard?dates=${d0}`],
    ["hockey", "NHL", `${ESPN_BASE}/hockey/nhl/scoreboard?dates=${d1}`],
    ["football", "АПЛ", `${ESPN_BASE}/soccer/eng.1/scoreboard`],
    ["football", "Ла Лига", `${ESPN_BASE}/soccer/esp.1/scoreboard`],
    ["football", "Серия А", `${ESPN_BASE}/soccer/ita.1/scoreboard`],
    ["football", "Бундеслига", `${ESPN_BASE}/soccer/ger.1/scoreboard`],
    ["football", "Лига Чемпионов", `${ESPN_BASE}/soccer/uefa.champions/scoreboard`],
    ["football", "Лига Европы", `${ESPN_BASE}/soccer/uefa.europa/scoreboard`],
    ["football", "Лига Конференций", `${ESPN_BASE}/soccer/uefa.europa.conf/scoreboard`],
    ["football", "РПЛ", `${ESPN_BASE}/soccer/rus.1/scoreboard`],
    ["basketball", "NBA", `${ESPN_BASE}/basketball/nba/scoreboard`],
    ["basketball", "NBA", `${ESPN_BASE}/basketball/nba/scoreboard?dates=${d0}`],
    ["basketball", "NBA", `${ESPN_BASE}/basketball/nba/scoreboard?dates=${d1}`],
    ["nfl", "NFL", `${ESPN_BASE}/football/nfl/scoreboard`],
  ];
}

function poissonProbs(lam, maxK = 10) {
  const probs = [];
  const expNeg = Math.exp(-lam);
  let fact = 1;
  for (let k = 0; k <= maxK; k++) {
    if (k > 0) fact *= k;
    probs.push((expNeg * Math.pow(lam, k)) / fact);
  }
  return probs;
}

function probToOdd(prob, margin = 1.05, lo = 1.18, hi = 11.0) {
  const safeP = Math.max(0.03, Math.min(0.92, prob));
  return Number(Math.max(lo, Math.min(hi, 1 / (safeP * margin))).toFixed(2));
}

function computeKhlOdds(homeStats, awayStats) {
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const hGp = homeStats?.gp > 0 ? homeStats.gp : 0;
  const aGp = awayStats?.gp > 0 ? awayStats.gp : 0;
  const hGf = hGp ? homeStats.gf / hGp : 2.65;
  const hGa = hGp ? homeStats.ga / hGp : 2.65;
  const aGf = aGp ? awayStats.gf / aGp : 2.65;
  const aGa = aGp ? awayStats.ga / aGp : 2.65;

  const lamH = clamp(0.55 * hGf + 0.45 * aGa + 0.25, 1.3, 4.4);
  const lamA = clamp(0.55 * aGf + 0.45 * hGa - 0.10, 1.1, 4.2);
  const ph = poissonProbs(lamH, 10);
  const pa = poissonProbs(lamA, 10);
  const totalLine = lamH + lamA >= 5.35 ? 5.5 : 4.5;

  let pHome = 0, pDraw = 0, pAway = 0, pOver = 0, pHm = 0, pAm = 0;
  for (let k1 = 0; k1 < ph.length; k1++) {
    for (let k2 = 0; k2 < pa.length; k2++) {
      const p = ph[k1] * pa[k2];
      if (k1 > k2) pHome += p;
      else if (k1 === k2) pDraw += p;
      else pAway += p;
      if (k1 + k2 > totalLine) pOver += p;
      if (k1 - k2 >= 2) pHm += p;
      if (k2 - k1 >= 2) pAm += p;
    }
  }
  const norm = pHome + pDraw + pAway || 1;
  pHome /= norm;
  pDraw /= norm;
  pAway /= norm;
  const pUnder = Math.max(0.05, 1 - pOver);

  let spreadHome, spreadAway, oddsSpreadHome, oddsSpreadAway;
  if (pHome >= pAway) {
    spreadHome = -1.5;
    spreadAway = 1.5;
    oddsSpreadHome = probToOdd(pHm, 1.06, 1.35, 5.8);
    oddsSpreadAway = probToOdd(1 - pHm, 1.06, 1.18, 3.8);
  } else {
    spreadHome = 1.5;
    spreadAway = -1.5;
    oddsSpreadAway = probToOdd(pAm, 1.06, 1.35, 5.8);
    oddsSpreadHome = probToOdd(1 - pAm, 1.06, 1.18, 3.8);
  }

  return {
    odds_home: probToOdd(pHome),
    odds_draw: probToOdd(pDraw, 1.05, 2.8, 6.5),
    odds_away: probToOdd(pAway),
    total_line: totalLine,
    odds_over: probToOdd(pOver, 1.06, 1.45, 2.95),
    odds_under: probToOdd(pUnder, 1.06, 1.45, 2.95),
    spread_home: spreadHome,
    odds_spread_home: oddsSpreadHome,
    spread_away: spreadAway,
    odds_spread_away: oddsSpreadAway,
  };
}

async function fetchKhlStandings(env) {
  try {
    const cached = await env.DB.prepare("SELECT value, updated_at FROM kv_meta WHERE key = 'khl_standings'").first();
    if (cached) {
      const age = Date.now() - new Date(cached.updated_at).getTime();
      if (age < KHL_STANDINGS_TTL_MS) {
        return JSON.parse(cached.value);
      }
    }
  } catch {}

  const tables = await fetchJsonTimeout(`${KHL_TABLES_URL}?locale=ru`);
  if (!tables) return {};

  let bestId = -1;
  let bestReg = [];
  for (const s of tables || []) {
    for (const st of s.stages || []) {
      if (st.regular?.length && Number(st.id) > bestId) {
        bestId = Number(st.id);
        bestReg = st.regular;
      }
    }
  }
  const map = {};
  for (const r of bestReg) {
    map[String(r.id)] = {
      gp: Number(r.gp || 0),
      pts: Number(r.pts || 0),
      gf: Number(r.gf || 0),
      ga: Number(r.ga || 0),
      record: `${r.pts || 0} очк.`,
    };
  }
  if (Object.keys(map).length) {
    await env.DB.prepare(
      "INSERT INTO kv_meta (key, value, updated_at) VALUES ('khl_standings', ?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at"
    )
      .bind(JSON.stringify(map), new Date().toISOString())
      .run();
  }
  return map;
}

async function fetchKhlEvents(env) {
  const yest = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const [standings, rawList] = await Promise.all([
    fetchKhlStandings(env),
    fetchJsonTimeout(`${KHL_EVENTS_URL}?locale=ru&q[s]=start_at+asc&q[start_at_gteq]=${yest}`),
  ]);
  if (!Array.isArray(rawList)) return [];

  const out = [];
  for (const w of rawList) {
    const ev = w?.event;
    if (!ev || !ev.id || !ev.team_a?.name || !ev.team_b?.name) continue;
    const sk = String(ev.game_state_key || "not_yet_started");
    const normStatus = sk === "finished" ? "finished" : sk === "not_yet_started" ? "upcoming" : "live";
    const startIso = ev.start_at ? new Date(Number(ev.start_at)).toISOString() : "";
    const nums = String(ev.score || "").match(/\d+/g) || [];
    const sh = nums.length >= 2 ? Number(nums[0]) : 0;
    const sa = nums.length >= 2 ? Number(nums[1]) : 0;
    const matchClock =
      normStatus === "finished"
        ? "Завершён"
        : normStatus === "live"
        ? ev.period
          ? `${ev.period}-й пер.`
          : "В игре"
        : "";
    const stA = standings[String(ev.team_a.id)] || null;
    const stB = standings[String(ev.team_b.id)] || null;
    const odds = computeKhlOdds(stA, stB);

    out.push({
      external_id: `khl:${ev.id}`,
      sport: "hockey",
      league: "КХЛ",
      team_home: ev.team_a.name.trim(),
      team_away: ev.team_b.name.trim(),
      home_logo: ev.team_a.image || "",
      away_logo: ev.team_b.image || "",
      home_color: "",
      away_color: "",
      home_record: stA ? stA.record : "",
      away_record: stB ? stB.record : "",
      start_time: startIso,
      status: normStatus,
      score_home: sh,
      score_away: sa,
      match_clock: matchClock,
      odds_provider: "КХЛ • Линия",
      ...odds,
    });
  }
  return out;
}

// --- Full Markets Engine (11 market types) ---
function clampVal(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function probToMarketOdd(prob, margin = 1.06, lo = 1.06, hi = 35.0) {
  const safeP = clampVal(prob, 0.015, 0.94);
  return Number(clampVal(1 / (safeP * margin), lo, hi).toFixed(2));
}

function mathErf(x) {
  const sign = x >= 0 ? 1 : -1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-ax * ax);
  return sign * y;
}

function normCdf(x, mu, sd) {
  return 0.5 * (1 + mathErf((x - mu) / (Math.max(0.5, sd) * Math.SQRT2)));
}

function fmtNum(v) {
  const n = Number(v);
  return Number.isInteger(n) ? String(n) : String(Number(n.toFixed(2)));
}

function fmtSigned(v) {
  const n = Number(v);
  if (n === 0) return "0";
  const s = fmtNum(Math.abs(n));
  return n > 0 ? `+${s}` : `-${s}`;
}

function getBaseTotalLine(ev) {
  if (ev.total_line != null) return Number(ev.total_line);
  if (ev.sport === "football") return 2.5;
  if (ev.sport === "hockey") return 5.5;
  if (ev.sport === "basketball") return 220.5;
  return 44.5;
}

function estimateLambdas(ev) {
  const sport = ev.sport || "football";
  const oh = Number(ev.odds_home || 2.0);
  const oa = Number(ev.odds_away || 2.5);
  const od = ev.odds_draw ? Number(ev.odds_draw) : null;

  const rH = 1 / Math.max(1.05, oh);
  const rA = 1 / Math.max(1.05, oa);
  const rD = od ? 1 / Math.max(1.5, od) : 0;
  const shareH = clampVal((rH + 0.5 * rD) / (rH + rA + rD || 1), 0.22, 0.78);

  const baseTotal = getBaseTotalLine(ev);
  let totalEst;
  if (ev.total_line != null && ev.odds_over && ev.odds_under) {
    const po = 1 / Math.max(1.05, Number(ev.odds_over));
    const pu = 1 / Math.max(1.05, Number(ev.odds_under));
    const pOv = po / (po + pu);
    totalEst = clampVal(baseTotal + (pOv - 0.5) * (sport === "football" ? 1.3 : 1.8), 1.3, 7.6);
  } else {
    totalEst = sport === "football" ? 2.6 : 5.2;
  }

  const diffScale = sport === "hockey" ? 0.72 : 0.95;
  const delta = (shareH - 0.5) * diffScale;
  return [
    clampVal(totalEst * (0.5 + delta), 0.45, 5.2),
    clampVal(totalEst * (0.5 - delta), 0.45, 5.2),
  ];
}

function buildGridMarkets(ev) {
  const sport = ev.sport || "football";
  const homeName = ev.team_home || "Хозяева";
  const awayName = ev.team_away || "Гости";
  const hasDraw = ev.odds_draw != null;
  const baseTotal = getBaseTotalLine(ev);

  const [lamH, lamA] = estimateLambdas(ev);
  const ph = poissonProbs(lamH, 10);
  const pa = poissonProbs(lamA, 10);
  const mat = Array.from({ length: 11 }, (_, i) => Array.from({ length: 11 }, (_, j) => ph[i] * pa[j]));

  let pHome = 0, pDraw = 0, pAway = 0, pBtts = 0, pEven = 0, pHNil = 0, pANil = 0;
  for (let i = 0; i <= 10; i++) {
    if (i >= 1) pHNil += mat[i][0];
    if (i >= 1) pANil += mat[0][i];
    for (let j = 0; j <= 10; j++) {
      const p = mat[i][j];
      if (i > j) pHome += p;
      else if (i === j) pDraw += p;
      else pAway += p;
      if (i >= 1 && j >= 1) pBtts += p;
      if ((i + j) % 2 === 0) pEven += p;
    }
  }

  const rawH = 1 / Math.max(1.05, Number(ev.odds_home));
  const rawA = 1 / Math.max(1.05, Number(ev.odds_away));
  const rawD = hasDraw ? 1 / Math.max(1.5, Number(ev.odds_draw)) : 0;
  const rawSum = rawH + rawA + rawD || 1;
  const ch = rawH / rawSum, cd = rawD / rawSum, ca = rawA / rawSum;

  const groups = [];
  const mainItems = [
    { market: "1X2", selection: "home", short_label: "П1", label: `П1 (${homeName})`, odds: Number(Number(ev.odds_home).toFixed(2)) },
  ];
  if (hasDraw) {
    mainItems.push({ market: "1X2", selection: "draw", short_label: "Х", label: "Ничья (Х)", odds: Number(Number(ev.odds_draw).toFixed(2)) });
  }
  mainItems.push({ market: "1X2", selection: "away", short_label: "П2", label: `П2 (${awayName})`, odds: Number(Number(ev.odds_away).toFixed(2)) });
  groups.push({ key: "1X2", title: "Основной исход", category: "outcomes", cols: hasDraw ? 3 : 2, items: mainItems });

  if (hasDraw) {
    groups.push({
      key: "DOUBLE_CHANCE",
      title: "Двойной шанс",
      category: "outcomes",
      cols: 3,
      items: [
        { market: "DOUBLE_CHANCE", selection: "1X", short_label: "1Х", label: "1Х (П1 или Ничья)", odds: probToMarketOdd(ch + cd, 1.05, 1.05) },
        { market: "DOUBLE_CHANCE", selection: "12", short_label: "12", label: "12 (Кто-то победит)", odds: probToMarketOdd(ch + ca, 1.05, 1.05) },
        { market: "DOUBLE_CHANCE", selection: "X2", short_label: "Х2", label: "Х2 (Ничья или П2)", odds: probToMarketOdd(cd + ca, 1.05, 1.05) },
      ],
    });
  }

  let totalLines = sport === "football" ? [1.5, 2.5, 3.5, 4.5] : [3.5, 4.5, 5.5, 6.5, 7.5];
  if (!totalLines.includes(baseTotal)) totalLines = [...new Set([...totalLines, baseTotal])].sort((a, b) => a - b);
  const totalItems = [];
  for (const line of totalLines) {
    const lStr = fmtNum(line);
    let ovOdd, unOdd;
    if (ev.total_line != null && Math.abs(Number(ev.total_line) - line) < 1e-6 && ev.odds_over && ev.odds_under) {
      ovOdd = Number(Number(ev.odds_over).toFixed(2));
      unOdd = Number(Number(ev.odds_under).toFixed(2));
    } else {
      let pOv = 0, pEq = 0;
      for (let i = 0; i <= 10; i++) {
        for (let j = 0; j <= 10; j++) {
          if (i + j > line) pOv += mat[i][j];
          else if (i + j === line) pEq += mat[i][j];
        }
      }
      const denom = Math.max(0.05, 1 - pEq);
      ovOdd = probToMarketOdd(pOv / denom, 1.06, 1.08, 12);
      unOdd = probToMarketOdd(Math.max(0.02, 1 - pOv / denom), 1.06, 1.08, 12);
    }
    totalItems.push({ market: "TOTAL", selection: `over:${lStr}`, short_label: `ТБ ${lStr}`, label: `ТБ ${lStr}`, odds: ovOdd });
    totalItems.push({ market: "TOTAL", selection: `under:${lStr}`, short_label: `ТМ ${lStr}`, label: `ТМ ${lStr}`, odds: unOdd });
  }
  groups.push({ key: "TOTAL", title: "Тоталы (Больше / Меньше)", category: "totals", cols: 2, items: totalItems });

  const spreadPairs = sport === "football" ? [[-1.5, 1.5], [0, 0], [1.5, -1.5]] : [[-2.5, 2.5], [-1.5, 1.5], [0, 0], [1.5, -1.5]];
  const spreadItems = [];
  for (const [shLine, saLine] of spreadPairs) {
    let oSh, oSa;
    if (ev.spread_home != null && Math.abs(Number(ev.spread_home) - shLine) < 1e-6 && ev.odds_spread_home && ev.odds_spread_away) {
      oSh = Number(Number(ev.odds_spread_home).toFixed(2));
      oSa = Number(Number(ev.odds_spread_away).toFixed(2));
    } else if (shLine === 0) {
      const denom = Math.max(0.05, pHome + pAway);
      oSh = probToMarketOdd(pHome / denom, 1.06, 1.12, 9);
      oSa = probToMarketOdd(pAway / denom, 1.06, 1.12, 9);
    } else {
      let pCovH = 0, pCovA = 0;
      for (let i = 0; i <= 10; i++) {
        for (let j = 0; j <= 10; j++) {
          if (i + shLine > j) pCovH += mat[i][j];
          if (j + saLine > i) pCovA += mat[i][j];
        }
      }
      oSh = probToMarketOdd(pCovH, 1.06, 1.08, 12);
      oSa = probToMarketOdd(pCovA, 1.06, 1.08, 12);
    }
    spreadItems.push({ market: "SPREAD", selection: `home:${fmtNum(shLine)}`, short_label: `Ф1 (${fmtSigned(shLine)})`, label: `Ф1 (${fmtSigned(shLine)})`, odds: oSh });
    spreadItems.push({ market: "SPREAD", selection: `away:${fmtNum(saLine)}`, short_label: `Ф2 (${fmtSigned(saLine)})`, label: `Ф2 (${fmtSigned(saLine)})`, odds: oSa });
  }
  groups.push({ key: "SPREAD", title: "Форы (Гандикап)", category: "spreads", cols: 2, items: spreadItems });

  groups.push({
    key: "BTTS",
    title: "Обе команды забьют",
    category: "combos",
    cols: 2,
    items: [
      { market: "BTTS", selection: "yes", short_label: "ОЗ — Да", label: "Обе забьют: Да", odds: probToMarketOdd(pBtts, 1.06, 1.12, 6.5) },
      { market: "BTTS", selection: "no", short_label: "ОЗ — Нет", label: "Обе забьют: Нет", odds: probToMarketOdd(1 - pBtts, 1.06, 1.12, 6.5) },
    ],
  });

  const ttLines = sport === "football" ? [0.5, 1.5, 2.5] : [1.5, 2.5, 3.5];
  const ttHome = [], ttAway = [];
  for (const tl of ttLines) {
    const s = fmtNum(tl);
    let pHOv = 0, pAOv = 0;
    for (let k = 0; k <= 10; k++) {
      if (k > tl) { pHOv += ph[k]; pAOv += pa[k]; }
    }
    ttHome.push({ market: "TEAM_TOTAL_HOME", selection: `over:${s}`, short_label: `ИТ1 Б ${s}`, label: `ИТ1 (${homeName}) Б ${s}`, odds: probToMarketOdd(pHOv, 1.06, 1.08, 10) });
    ttHome.push({ market: "TEAM_TOTAL_HOME", selection: `under:${s}`, short_label: `ИТ1 М ${s}`, label: `ИТ1 (${homeName}) М ${s}`, odds: probToMarketOdd(1 - pHOv, 1.06, 1.08, 10) });
    ttAway.push({ market: "TEAM_TOTAL_AWAY", selection: `over:${s}`, short_label: `ИТ2 Б ${s}`, label: `ИТ2 (${awayName}) Б ${s}`, odds: probToMarketOdd(pAOv, 1.06, 1.08, 10) });
    ttAway.push({ market: "TEAM_TOTAL_AWAY", selection: `under:${s}`, short_label: `ИТ2 М ${s}`, label: `ИТ2 (${awayName}) М ${s}`, odds: probToMarketOdd(1 - pAOv, 1.06, 1.08, 10) });
  }
  groups.push({ key: "TEAM_TOTAL_HOME", title: `Инд. тотал: ${homeName}`, category: "team_totals", cols: 2, items: ttHome });
  groups.push({ key: "TEAM_TOTAL_AWAY", title: `Инд. тотал: ${awayName}`, category: "team_totals", cols: 2, items: ttAway });

  const btStr = fmtNum(baseTotal);
  let pHO = 0, pHU = 0, pAO = 0, pAU = 0;
  for (let i = 0; i <= 10; i++) {
    for (let j = 0; j <= 10; j++) {
      const p = mat[i][j];
      if (i > j && i + j > baseTotal) pHO += p;
      if (i > j && i + j < baseTotal) pHU += p;
      if (i < j && i + j > baseTotal) pAO += p;
      if (i < j && i + j < baseTotal) pAU += p;
    }
  }
  groups.push({
    key: "RESULT_AND_TOTAL",
    title: `Исход + Тотал (${btStr})`,
    category: "combos",
    cols: 2,
    items: [
      { market: "RESULT_AND_TOTAL", selection: "home_over", short_label: `П1 и ТБ ${btStr}`, label: `П1 и ТБ ${btStr}`, odds: probToMarketOdd(pHO, 1.08, 1.4, 18) },
      { market: "RESULT_AND_TOTAL", selection: "home_under", short_label: `П1 и ТМ ${btStr}`, label: `П1 и ТМ ${btStr}`, odds: probToMarketOdd(pHU, 1.08, 1.4, 18) },
      { market: "RESULT_AND_TOTAL", selection: "away_over", short_label: `П2 и ТБ ${btStr}`, label: `П2 и ТБ ${btStr}`, odds: probToMarketOdd(pAO, 1.08, 1.4, 22) },
      { market: "RESULT_AND_TOTAL", selection: "away_under", short_label: `П2 и ТМ ${btStr}`, label: `П2 и ТМ ${btStr}`, odds: probToMarketOdd(pAU, 1.08, 1.4, 22) },
    ],
  });

  groups.push({
    key: "WIN_TO_NIL",
    title: "Победа всухую",
    category: "combos",
    cols: 2,
    items: [
      { market: "WIN_TO_NIL", selection: "home", short_label: `${homeName} всухую`, label: `П1 всухую (${homeName})`, odds: probToMarketOdd(pHNil, 1.08, 1.6, 24) },
      { market: "WIN_TO_NIL", selection: "away", short_label: `${awayName} всухую`, label: `П2 всухую (${awayName})`, odds: probToMarketOdd(pANil, 1.08, 1.6, 28) },
    ],
  });

  groups.push({
    key: "ODD_EVEN",
    title: "Тотал: Чёт / Нечёт",
    category: "combos",
    cols: 2,
    items: [
      { market: "ODD_EVEN", selection: "even", short_label: "Чёт", label: "Тотал Чёт", odds: probToMarketOdd(pEven, 1.05, 1.75, 2.15) },
      { market: "ODD_EVEN", selection: "odd", short_label: "Нечёт", label: "Тотал Нечёт", odds: probToMarketOdd(1 - pEven, 1.05, 1.75, 2.15) },
    ],
  });

  const csPairs = sport === "football"
    ? [[1,0],[2,0],[2,1],[1,1],[0,0],[0,1],[1,2],[3,1],[2,2]]
    : [[2,1],[3,1],[3,2],[4,2],[2,2],[3,3],[1,2],[2,3],[1,3]];
  groups.push({
    key: "CORRECT_SCORE",
    title: "Точный счёт",
    category: "score",
    cols: 3,
    items: csPairs.map(([sh, sa]) => ({
      market: "CORRECT_SCORE",
      selection: `${sh}:${sa}`,
      short_label: `${sh}:${sa}`,
      label: `Точный счёт ${sh}:${sa}`,
      odds: probToMarketOdd(mat[sh][sa], 1.1, 4.5, 35),
    })),
  });

  return groups;
}

function buildNormalMarkets(ev) {
  const sport = ev.sport || "basketball";
  const homeName = ev.team_home || "Хозяева";
  const awayName = ev.team_away || "Гости";
  const baseTotal = getBaseTotalLine(ev);
  const totalSd = sport === "basketball" ? 14.5 : 9.5;
  let spreadMean;
  if (ev.spread_home != null) {
    spreadMean = -Number(ev.spread_home);
  } else {
    const rh = 1 / Math.max(1.05, Number(ev.odds_home));
    const ra = 1 / Math.max(1.05, Number(ev.odds_away));
    spreadMean = (rh / (rh + ra) - 0.5) * (sport === "basketball" ? 16 : 11);
  }
  const meanH = (baseTotal + spreadMean) / 2;
  const meanA = (baseTotal - spreadMean) / 2;
  const teamSd = totalSd * 0.72;
  const spreadSd = sport === "basketball" ? 11.5 : 8.5;

  const groups = [
    {
      key: "1X2",
      title: "Победитель матча",
      category: "outcomes",
      cols: 2,
      items: [
        { market: "1X2", selection: "home", short_label: "П1", label: `П1 (${homeName})`, odds: Number(Number(ev.odds_home).toFixed(2)) },
        { market: "1X2", selection: "away", short_label: "П2", label: `П2 (${awayName})`, odds: Number(Number(ev.odds_away).toFixed(2)) },
      ],
    },
  ];

  const deltas = sport === "basketball" ? [-10, -5, 0, 5, 10] : [-6, -3, 0, 3, 6];
  const totalItems = [];
  for (const d of deltas) {
    const line = Number((baseTotal + d).toFixed(1));
    const lStr = fmtNum(line);
    let ovOdd, unOdd;
    if (d === 0 && ev.odds_over && ev.odds_under) {
      ovOdd = Number(Number(ev.odds_over).toFixed(2));
      unOdd = Number(Number(ev.odds_under).toFixed(2));
    } else {
      const pOv = 1 - normCdf(line, baseTotal, totalSd);
      ovOdd = probToMarketOdd(pOv, 1.05, 1.15, 6.5);
      unOdd = probToMarketOdd(1 - pOv, 1.05, 1.15, 6.5);
    }
    totalItems.push({ market: "TOTAL", selection: `over:${lStr}`, short_label: `ТБ ${lStr}`, label: `ТБ ${lStr}`, odds: ovOdd });
    totalItems.push({ market: "TOTAL", selection: `under:${lStr}`, short_label: `ТМ ${lStr}`, label: `ТМ ${lStr}`, odds: unOdd });
  }
  groups.push({ key: "TOTAL", title: "Тоталы (Больше / Меньше)", category: "totals", cols: 2, items: totalItems });

  const baseSp = ev.spread_home != null ? Number(ev.spread_home) : Math.round(-spreadMean * 2) / 2;
  const spDeltas = sport === "basketball" ? [-4, 0, 4] : [-3.5, 0, 3.5];
  const spreadItems = [];
  for (const d of spDeltas) {
    const shLine = Number((baseSp + d).toFixed(1));
    const saLine = Number((-shLine).toFixed(1));
    let oSh, oSa;
    if (d === 0 && ev.spread_home != null && ev.odds_spread_home && ev.odds_spread_away) {
      oSh = Number(Number(ev.odds_spread_home).toFixed(2));
      oSa = Number(Number(ev.odds_spread_away).toFixed(2));
    } else {
      const pCovH = 1 - normCdf(-shLine, spreadMean, spreadSd);
      oSh = probToMarketOdd(pCovH, 1.05, 1.15, 6.5);
      oSa = probToMarketOdd(1 - pCovH, 1.05, 1.15, 6.5);
    }
    spreadItems.push({ market: "SPREAD", selection: `home:${fmtNum(shLine)}`, short_label: `Ф1 (${fmtSigned(shLine)})`, label: `Ф1 (${fmtSigned(shLine)})`, odds: oSh });
    spreadItems.push({ market: "SPREAD", selection: `away:${fmtNum(saLine)}`, short_label: `Ф2 (${fmtSigned(saLine)})`, label: `Ф2 (${fmtSigned(saLine)})`, odds: oSa });
  }
  groups.push({ key: "SPREAD", title: "Форы (Гандикап)", category: "spreads", cols: 2, items: spreadItems });

  const ttStep = sport === "basketball" ? 5 : 3;
  for (const [key, tName, mu] of [["TEAM_TOTAL_HOME", homeName, meanH], ["TEAM_TOTAL_AWAY", awayName, meanA]]) {
    const center = Math.floor(mu) + 0.5;
    const prefix = key === "TEAM_TOTAL_HOME" ? "ИТ1" : "ИТ2";
    const ttItems = [];
    for (const d of [-ttStep, 0, ttStep]) {
      const line = Number(Math.max(1.5, center + d).toFixed(1));
      const s = fmtNum(line);
      const pOv = 1 - normCdf(line, mu, teamSd);
      ttItems.push({ market: key, selection: `over:${s}`, short_label: `${prefix} Б ${s}`, label: `${prefix} (${tName}) Б ${s}`, odds: probToMarketOdd(pOv, 1.05, 1.18, 5.5) });
      ttItems.push({ market: key, selection: `under:${s}`, short_label: `${prefix} М ${s}`, label: `${prefix} (${tName}) М ${s}`, odds: probToMarketOdd(1 - pOv, 1.05, 1.18, 5.5) });
    }
    groups.push({ key, title: `Инд. тотал: ${tName}`, category: "team_totals", cols: 2, items: ttItems });
  }

  groups.push({
    key: "ODD_EVEN",
    title: "Тотал: Чёт / Нечёт",
    category: "combos",
    cols: 2,
    items: [
      { market: "ODD_EVEN", selection: "even", short_label: "Чёт", label: "Тотал Чёт", odds: 1.9 },
      { market: "ODD_EVEN", selection: "odd", short_label: "Нечёт", label: "Тотал Нечёт", odds: 1.9 },
    ],
  });
  return groups;
}

function buildEventMarkets(ev) {
  if (ev.sport === "basketball" || ev.sport === "nfl") return buildNormalMarkets(ev);
  return buildGridMarkets(ev);
}

function countEventOutcomes(ev) {
  return buildEventMarkets(ev).reduce((sum, g) => sum + g.items.length, 0);
}

function resolveSelection(ev, market, selection) {
  let normSel = selection;
  if (market === "TOTAL" && (selection === "over" || selection === "under")) {
    normSel = `${selection}:${fmtNum(getBaseTotalLine(ev))}`;
  } else if (market === "SPREAD" && selection === "spread_home" && ev.spread_home != null) {
    normSel = `home:${fmtNum(ev.spread_home)}`;
  } else if (market === "SPREAD" && selection === "spread_away" && ev.spread_away != null) {
    normSel = `away:${fmtNum(ev.spread_away)}`;
  }
  for (const grp of buildEventMarkets(ev)) {
    for (const item of grp.items) {
      if (item.market === market && item.selection === normSel) {
        return { odds: Number(item.odds), label: item.label };
      }
    }
  }
  throw new HttpError(400, "Выбранный исход недоступен для данного матча");
}

function parseLineSel(sel) {
  if (String(sel).includes(":")) {
    const [side, raw] = String(sel).split(":", 2);
    const n = Number(raw);
    return [side, Number.isFinite(n) ? n : null];
  }
  return [sel, null];
}

function evaluateOutcome(market, selection, sh, sa, ev) {
  const total = sh + sa;
  if (market === "1X2") {
    if (selection === "home") return sh > sa ? "won" : "lost";
    if (selection === "draw") return sh === sa ? "won" : "lost";
    if (selection === "away") return sh < sa ? "won" : "lost";
    return "lost";
  }
  if (market === "DOUBLE_CHANCE") {
    if (selection === "1X") return sh >= sa ? "won" : "lost";
    if (selection === "12") return sh !== sa ? "won" : "lost";
    if (selection === "X2") return sa >= sh ? "won" : "lost";
    return "lost";
  }
  if (market === "TOTAL") {
    const [side, parsedLine] = parseLineSel(selection);
    const line = parsedLine != null ? parsedLine : ev.total_line;
    if (line == null) return "lost";
    if (total === line) return "refunded";
    return (side === "over" ? total > line : total < line) ? "won" : "lost";
  }
  if (market === "SPREAD") {
    let side, line;
    if (selection === "spread_home" && ev.spread_home != null) { side = "home"; line = Number(ev.spread_home); }
    else if (selection === "spread_away" && ev.spread_away != null) { side = "away"; line = Number(ev.spread_away); }
    else [side, line] = parseLineSel(selection);
    if (line == null) return "lost";
    const diff = side === "home" ? sh + line - sa : sa + line - sh;
    return diff > 0 ? "won" : diff === 0 ? "refunded" : "lost";
  }
  if (market === "BTTS") {
    const both = sh > 0 && sa > 0;
    return (selection === "yes" ? both : !both) ? "won" : "lost";
  }
  if (market === "TEAM_TOTAL_HOME") {
    const [side, line] = parseLineSel(selection);
    if (line == null) return "lost";
    if (sh === line) return "refunded";
    return (side === "over" ? sh > line : sh < line) ? "won" : "lost";
  }
  if (market === "TEAM_TOTAL_AWAY") {
    const [side, line] = parseLineSel(selection);
    if (line == null) return "lost";
    if (sa === line) return "refunded";
    return (side === "over" ? sa > line : sa < line) ? "won" : "lost";
  }
  if (market === "RESULT_AND_TOTAL") {
    const baseLine = getBaseTotalLine(ev);
    if (selection === "home_over") return sh > sa && total > baseLine ? "won" : "lost";
    if (selection === "home_under") return sh > sa && total < baseLine ? "won" : "lost";
    if (selection === "away_over") return sa > sh && total > baseLine ? "won" : "lost";
    if (selection === "away_under") return sa > sh && total < baseLine ? "won" : "lost";
    return "lost";
  }
  if (market === "WIN_TO_NIL") {
    if (selection === "home") return sh > sa && sa === 0 ? "won" : "lost";
    if (selection === "away") return sa > sh && sh === 0 ? "won" : "lost";
    return "lost";
  }
  if (market === "ODD_EVEN") {
    const isEven = total % 2 === 0;
    return (selection === "even" ? isEven : !isEven) ? "won" : "lost";
  }
  if (market === "CORRECT_SCORE") {
    return `${sh}:${sa}` === selection ? "won" : "lost";
  }
  return "lost";
}

function formatEventOut(ev) {
  return {
    ...ev,
    sport_label: SPORT_LABELS[ev.sport] || ev.sport,
    markets_count: countEventOutcomes(ev),
  };
}

// --- Sports Sync & Settlement ---
async function settleEventInDb(env, ev, sh, sa, nowIso) {
  await env.DB.prepare(
    "UPDATE sports_events SET status = 'finished', score_home = ?, score_away = ?, match_clock = 'Завершён', result_summary = ? WHERE id = ?"
  )
    .bind(sh, sa, `${sh}:${sa}`, ev.id)
    .run();

  const settledNotifications = [];

  // 1. Single bets
  const singles = (
    await env.DB.prepare(
      "SELECT b.*, u.tg_id FROM bets b JOIN users u ON u.id = b.user_id WHERE b.event_id = ? AND b.status = 'pending'"
    )
      .bind(ev.id)
      .all()
  ).results;

  for (const b of singles) {
    const outcome = evaluateOutcome(b.market, b.selection, sh, sa, ev);
    let payout = 0;
    if (outcome === "won") payout = Number(b.potential_win);
    else if (outcome === "refunded") payout = Number(b.stake);

    const upd = await env.DB.prepare(
      "UPDATE bets SET status = ?, payout = ?, settled_at = ? WHERE id = ? AND status = 'pending'"
    )
      .bind(outcome, payout, nowIso, b.id)
      .run();
    if (upd.meta.changes === 0) continue;

    if (outcome === "won") {
      await env.DB.batch([
        env.DB.prepare("UPDATE users SET balance = balance + ?, total_won = total_won + ? WHERE id = ?").bind(
          payout,
          payout,
          b.user_id
        ),
        env.DB.prepare(
          "INSERT INTO transactions (user_id, type, amount, description, created_at) VALUES (?, 'bet_win', ?, ?, ?)"
        ).bind(b.user_id, payout, `Выигрыш ставки: ${ev.team_home} ${sh}:${sa} ${ev.team_away}`, nowIso),
      ]);
    } else if (outcome === "refunded") {
      await env.DB.batch([
        env.DB.prepare("UPDATE users SET balance = balance + ? WHERE id = ?").bind(payout, b.user_id),
        env.DB.prepare(
          "INSERT INTO transactions (user_id, type, amount, description, created_at) VALUES (?, 'bet_refund', ?, ?, ?)"
        ).bind(b.user_id, payout, `Возврат ставки: ${ev.team_home} ${sh}:${sa} ${ev.team_away}`, nowIso),
      ]);
    }

    settledNotifications.push({
      tg_id: b.tg_id,
      status: outcome,
      payout,
      match: `${ev.team_home} — ${ev.team_away}`,
      score: `${sh}:${sa}`,
      selection_label: b.selection_label,
    });
  }

  // 2. Express legs
  const legs = (
    await env.DB.prepare(
      "SELECT el.id, el.express_id, el.market, el.selection FROM express_legs el WHERE el.event_id = ? AND el.status = 'pending'"
    )
      .bind(ev.id)
      .all()
  ).results;

  const touchedExpressIds = new Set();
  for (const leg of legs) {
    const legOutcome = evaluateOutcome(leg.market, leg.selection, sh, sa, ev);
    await env.DB.prepare("UPDATE express_legs SET status = ?, settled_at = ? WHERE id = ?")
      .bind(legOutcome, nowIso, leg.id)
      .run();
    touchedExpressIds.add(leg.express_id);
  }

  for (const expId of touchedExpressIds) {
    const exp = await env.DB.prepare(
      "SELECT e.*, u.tg_id FROM express_bets e JOIN users u ON u.id = e.user_id WHERE e.id = ? AND e.status = 'pending'"
    )
      .bind(expId)
      .first();
    if (!exp) continue;

    const allLegs = (await env.DB.prepare("SELECT * FROM express_legs WHERE express_id = ?").bind(expId).all()).results;
    if (allLegs.some((l) => l.status === "lost")) {
      const upd = await env.DB.prepare(
        "UPDATE express_bets SET status = 'lost', payout = 0, settled_at = ? WHERE id = ? AND status = 'pending'"
      )
        .bind(nowIso, expId)
        .run();
      if (upd.meta.changes > 0) {
        settledNotifications.push({
          tg_id: exp.tg_id,
          status: "lost",
          payout: 0,
          match: `Экспресс #${expId} (${allLegs.length} соб.)`,
          score: `${sh}:${sa}`,
          selection_label: `${ev.team_home} — ${ev.team_away}`,
        });
      }
      continue;
    }

    if (allLegs.some((l) => l.status === "pending")) continue;

    const wonLegs = allLegs.filter((l) => l.status === "won");
    if (wonLegs.length === 0) {
      const payout = Number(exp.stake);
      const upd = await env.DB.prepare(
        "UPDATE express_bets SET status = 'refunded', payout = ?, settled_at = ? WHERE id = ? AND status = 'pending'"
      )
        .bind(payout, nowIso, expId)
        .run();
      if (upd.meta.changes > 0) {
        await env.DB.batch([
          env.DB.prepare("UPDATE users SET balance = balance + ? WHERE id = ?").bind(payout, exp.user_id),
          env.DB.prepare(
            "INSERT INTO transactions (user_id, type, amount, description, created_at) VALUES (?, 'bet_refund', ?, ?, ?)"
          ).bind(exp.user_id, payout, `Возврат экспресса #${expId}`, nowIso),
        ]);
        settledNotifications.push({
          tg_id: exp.tg_id,
          status: "refunded",
          payout,
          match: `Экспресс #${expId}`,
          score: `${sh}:${sa}`,
          selection_label: "Возврат",
        });
      }
    } else {
      const effOdds = Number(wonLegs.reduce((acc, l) => acc * Number(l.odds), 1).toFixed(2));
      const payout = Math.round(Number(exp.stake) * effOdds);
      const upd = await env.DB.prepare(
        "UPDATE express_bets SET status = 'won', payout = ?, settled_at = ? WHERE id = ? AND status = 'pending'"
      )
        .bind(payout, nowIso, expId)
        .run();
      if (upd.meta.changes > 0) {
        await env.DB.batch([
          env.DB.prepare("UPDATE users SET balance = balance + ?, total_won = total_won + ? WHERE id = ?").bind(
            payout,
            payout,
            exp.user_id
          ),
          env.DB.prepare(
            "INSERT INTO transactions (user_id, type, amount, description, created_at) VALUES (?, 'bet_win', ?, ?, ?)"
          ).bind(
            exp.user_id,
            payout,
            `Выигрыш экспресса #${expId} (${allLegs.length} соб. @ ×${effOdds.toFixed(2)})`,
            nowIso
          ),
        ]);
        settledNotifications.push({
          tg_id: exp.tg_id,
          status: "won",
          payout,
          match: `Экспресс #${expId} (${allLegs.length} соб.)`,
          score: `${sh}:${sa}`,
          selection_label: `×${effOdds.toFixed(2)}`,
        });
      }
    }
  }

  return settledNotifications;
}

async function syncRealEvents(env, force = false) {
  const nowIso = new Date().toISOString();
  if (!force) {
    const meta = await env.DB.prepare("SELECT value FROM kv_meta WHERE key = 'last_sync_at'").first();
    const evCnt = (await env.DB.prepare("SELECT COUNT(*) AS c FROM sports_events").first())?.c || 0;
    if (meta && evCnt > 0 && Date.now() - Number(meta.value) < SYNC_TTL_MS) {
      return { skipped: true, total: evCnt, settled_bets_count: 0, settled_bets: [] };
    }
  }

  const specs = buildFeedSpecs();
  const fetchedMap = new Map();

  await Promise.allSettled([
    ...specs.map(async ([sport, league, url]) => {
      const json = await fetchJsonTimeout(url);
      if (!json) return;
      for (const ev of parseEspnScoreboard(json, sport, league)) {
        const prev = fetchedMap.get(ev.external_id);
        if (!prev || (ev.odds_home !== 1.9 && ev.odds_away !== 1.9)) {
          fetchedMap.set(ev.external_id, ev);
        }
      }
    }),
    fetchKhlEvents(env).then((khlList) => {
      for (const ev of khlList) fetchedMap.set(ev.external_id, ev);
    }),
  ]);

  if (fetchedMap.size === 0) {
    const evCnt = (await env.DB.prepare("SELECT COUNT(*) AS c FROM sports_events").first())?.c || 0;
    return { skipped: false, total: evCnt, settled_bets_count: 0, settled_bets: [] };
  }

  const existingRows = (await env.DB.prepare("SELECT * FROM sports_events").all()).results;
  const existingByExt = new Map(existingRows.map((r) => [r.external_id, r]));

  const stmts = [];
  const toSettle = [];
  let inserted = 0;
  let updated = 0;

  for (const item of fetchedMap.values()) {
    const ex = existingByExt.get(item.external_id);
    if (!ex) {
      stmts.push(
        env.DB.prepare(
          `INSERT INTO sports_events (
            external_id, sport, league, team_home, team_away,
            home_logo, away_logo, home_color, away_color, home_record, away_record,
            start_time, status, score_home, score_away, match_clock,
            odds_home, odds_draw, odds_away, odds_over, odds_under, total_line,
            spread_home, odds_spread_home, spread_away, odds_spread_away,
            odds_provider, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          item.external_id,
          item.sport,
          item.league,
          item.team_home,
          item.team_away,
          item.home_logo,
          item.away_logo,
          item.home_color,
          item.away_color,
          item.home_record,
          item.away_record,
          item.start_time,
          item.status,
          item.score_home,
          item.score_away,
          item.match_clock,
          item.odds_home,
          item.odds_draw,
          item.odds_away,
          item.odds_over,
          item.odds_under,
          item.total_line,
          item.spread_home,
          item.odds_spread_home,
          item.spread_away,
          item.odds_spread_away,
          item.odds_provider,
          nowIso
        )
      );
      inserted += 1;
      continue;
    }

    const wasFinished = ex.status === "finished";
    const oh = item.odds_home !== 1.9 ? item.odds_home : ex.odds_home;
    const oa = item.odds_away !== 1.9 ? item.odds_away : ex.odds_away;
    const od = item.odds_draw ?? ex.odds_draw;
    const tl = item.total_line ?? ex.total_line;
    const oo = item.odds_over ?? ex.odds_over;
    const ou = item.odds_under ?? ex.odds_under;
    const shLine = item.spread_home ?? ex.spread_home;
    const osh = item.odds_spread_home ?? ex.odds_spread_home;
    const saLine = item.spread_away ?? ex.spread_away;
    const osa = item.odds_spread_away ?? ex.odds_spread_away;

    stmts.push(
      env.DB.prepare(
        `UPDATE sports_events SET
          league = ?, team_home = ?, team_away = ?,
          home_logo = ?, away_logo = ?, home_color = ?, away_color = ?,
          home_record = ?, away_record = ?, start_time = ?,
          status = ?, score_home = ?, score_away = ?, match_clock = ?,
          odds_home = ?, odds_draw = ?, odds_away = ?,
          odds_over = ?, odds_under = ?, total_line = ?,
          spread_home = ?, odds_spread_home = ?, spread_away = ?, odds_spread_away = ?,
          odds_provider = ?
        WHERE id = ?`
      ).bind(
        item.league,
        item.team_home,
        item.team_away,
        item.home_logo || ex.home_logo || "",
        item.away_logo || ex.away_logo || "",
        item.home_color || ex.home_color || "",
        item.away_color || ex.away_color || "",
        item.home_record || ex.home_record || "",
        item.away_record || ex.away_record || "",
        item.start_time,
        item.status,
        item.score_home,
        item.score_away,
        item.match_clock,
        oh,
        od,
        oa,
        oo,
        ou,
        tl,
        shLine,
        osh,
        saLine,
        osa,
        item.odds_provider || ex.odds_provider || "",
        ex.id
      )
    );
    if (!wasFinished && item.status === "finished") {
      toSettle.push({ ev: ex, score_home: item.score_home, score_away: item.score_away });
    }
    updated += 1;
  }

  for (let i = 0; i < stmts.length; i += 40) {
    await env.DB.batch(stmts.slice(i, i + 40));
  }

  await env.DB.prepare(
    "INSERT INTO kv_meta (key, value, updated_at) VALUES ('last_sync_at', ?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at"
  )
    .bind(String(Date.now()), nowIso)
    .run();

  const settledBets = [];
  for (const s of toSettle) {
    const notes = await settleEventInDb(env, s.ev, s.score_home, s.score_away, nowIso);
    settledBets.push(...notes);
  }

  return {
    skipped: false,
    inserted,
    updated,
    total: fetchedMap.size,
    settled_bets_count: settledBets.length,
    settled_bets: settledBets,
  };
}

async function notifySettledBets(env, settledBets) {
  for (const item of settledBets || []) {
    if (item.status === "won") {
      await sendTgMessage(
        env,
        item.tg_id,
        `🎉 <b>Ставка сыграла!</b>\nМатч: ${item.match} (${item.score})\nИсход: ${item.selection_label}\nВыплата: <b>+${item.payout} ⭐</b>`
      );
    } else if (item.status === "refunded") {
      await sendTgMessage(
        env,
        item.tg_id,
        `↩️ <b>Возврат ставки</b>\nМатч: ${item.match} (${item.score})\nВозвращено: <b>${item.payout} ⭐</b>`
      );
    }
  }
}

// --- Cases Helpers ---
async function listCases(env) {
  const cases = (
    await env.DB.prepare("SELECT * FROM cases WHERE is_active = 1 ORDER BY sort_order ASC, id ASC").all()
  ).results;
  const items = (
    await env.DB.prepare(
      "SELECT ci.case_id, ci.weight, g.* FROM case_items ci JOIN gifts g ON g.id = ci.gift_id ORDER BY g.price_stars DESC"
    ).all()
  ).results;

  const byCase = new Map();
  for (const r of items) {
    const cid = r.case_id;
    const copy = { ...r };
    delete copy.case_id;
    if (!byCase.has(cid)) byCase.set(cid, []);
    byCase.get(cid).push(copy);
  }

  return cases.map((c) => {
    const raw = byCase.get(c.id) || [];
    const totalW = raw.reduce((s, i) => s + Number(i.weight || 0), 0) || 1;
    return {
      ...c,
      is_free_daily: Boolean(c.is_free_daily),
      items: raw.map((it) => ({
        ...it,
        chance_pct: Number(((Number(it.weight) / totalW) * 100).toFixed(2)),
      })),
    };
  });
}

// --- Telegram Bot Webhook Handler ---
async function handleTelegramWebhook(request, env, ctx) {
  const secret = request.headers.get("X-Telegram-Bot-Api-Secret-Token") || "";
  if (env.TG_WEBHOOK_SECRET && secret !== env.TG_WEBHOOK_SECRET) {
    return new Response("Forbidden", { status: 403 });
  }

  const update = await request.json().catch(() => null);
  if (!update) return jsonResponse({ ok: true });

  const webappUrl = env.WEBAPP_URL || "https://noemtig.github.io/gift-zona-bot/?v=11";
  const mainKb = (isAdmin) => {
    const rows = [
      [{ text: "🚀 Открыть Arsbet Mini App", web_app: { url: webappUrl } }],
      [
        { text: "🎁 Кейсы", callback_data: "menu:cases" },
        { text: "🏒 Ставки", callback_data: "menu:sports" },
      ],
      [
        { text: "👤 Профиль", callback_data: "menu:profile" },
        { text: "🎁 Бонус", callback_data: "menu:bonus" },
      ],
    ];
    if (isAdmin) rows.push([{ text: "🛡 Админ-панель", callback_data: "menu:admin" }]);
    return { inline_keyboard: rows };
  };

  if (update.message && update.message.from) {
    const msg = update.message;
    const from = msg.from;
    const text = String(msg.text || "").trim();

    let refTgId = null;
    if (text.startsWith("/start ")) {
      const arg = text.slice(7).trim();
      if (arg.startsWith("ref_") && /^\d+$/.test(arg.slice(4))) refTgId = Number(arg.slice(4));
    }

    const user = await getOrCreateUser(env, {
      tgId: from.id,
      username: from.username || "",
      firstName: from.first_name || "Игрок",
      referrerTgId: refTgId,
    });

    const cmd = text.split(/\s+/)[0].split("@")[0].toLowerCase();
    const args = text.split(/\s+/).slice(1);

    if (cmd === "/start") {
      await sendTgMessage(
        env,
        msg.chat.id,
        `⚡ <b>Добро пожаловать в ARSBET, ${user.first_name}!</b>\n\n💰 Ваш баланс: <b>${user.balance} ⭐</b> (виртуальная валюта)\n🎁 Открывайте кейсы с Telegram-подарками\n🏒 Ставьте на КХЛ, NHL, футбол и баскетбол\n\nНажмите кнопку ниже, чтобы запустить <b>Arsbet Mini App</b>!`,
        mainKb(user.is_admin)
      );
    } else if (cmd === "/profile") {
      const owned = (
        await env.DB.prepare("SELECT COUNT(*) AS cnt, COALESCE(SUM(g.price_stars),0) AS val FROM inventory i JOIN gifts g ON g.id = i.gift_id WHERE i.user_id = ? AND i.status = 'owned'")
          .bind(user.id)
          .first()
      ) || { cnt: 0, val: 0 };
      await sendTgMessage(
        env,
        msg.chat.id,
        `👤 <b>Профиль игрока</b>\n\nИмя: <b>${user.first_name}</b> (@${user.username || "без_ника"})\nTelegram ID: <code>${user.tg_id}</code>\n💰 Баланс: <b>${user.balance} ⭐</b>\n🎒 Подарков: <b>${owned.cnt}</b> (на ${owned.val} ⭐)\n👥 Рефералов: ${user.referrals_count}\n\n💡 Промокоды: <code>ARSBET</code>, <code>HOCKEY</code>, <code>START500</code>`,
        mainKb(user.is_admin)
      );
    } else if (cmd === "/bonus") {
      if (cooldownRemaining(user.last_daily_bonus) > 0) {
        await sendTgMessage(env, msg.chat.id, "⏳ Ежедневный бонус уже получен сегодня. Загляните завтра!");
      } else {
        const reward = Number(env.DAILY_BONUS || 250);
        const nowIso = new Date().toISOString();
        await env.DB.batch([
          env.DB.prepare("UPDATE users SET balance = balance + ?, last_daily_bonus = ? WHERE id = ?").bind(reward, nowIso, user.id),
          env.DB.prepare("INSERT INTO transactions (user_id, type, amount, description, created_at) VALUES (?, 'daily_bonus', ?, 'Ежедневный бонус', ?)").bind(user.id, reward, nowIso),
        ]);
        await sendTgMessage(env, msg.chat.id, `🎁 Начислено +${reward} ⭐!\nНовый баланс: <b>${user.balance + reward} ⭐</b>`);
      }
    } else if (cmd === "/promo") {
      const code = (args[0] || "").trim().toUpperCase();
      if (!code) {
        await sendTgMessage(env, msg.chat.id, "Использование: <code>/promo ARSBET</code>");
      } else {
        const promo = await env.DB.prepare("SELECT * FROM promocodes WHERE code = ? AND is_active = 1").bind(code).first();
        const used = promo ? await env.DB.prepare("SELECT id FROM promo_redemptions WHERE user_id = ? AND promo_id = ?").bind(user.id, promo.id).first() : null;
        if (!promo || promo.uses_count >= promo.max_uses) {
          await sendTgMessage(env, msg.chat.id, "⚠️ Промокод не найден или исчерпан.");
        } else if (used) {
          await sendTgMessage(env, msg.chat.id, "⚠️ Вы уже активировали этот промокод.");
        } else {
          const nowIso = new Date().toISOString();
          await env.DB.batch([
            env.DB.prepare("INSERT INTO promo_redemptions (user_id, promo_id, redeemed_at) VALUES (?, ?, ?)").bind(user.id, promo.id, nowIso),
            env.DB.prepare("UPDATE promocodes SET uses_count = uses_count + 1 WHERE id = ?").bind(promo.id),
            env.DB.prepare("UPDATE users SET balance = balance + ? WHERE id = ?").bind(promo.reward_stars, user.id),
            env.DB.prepare("INSERT INTO transactions (user_id, type, amount, description, created_at) VALUES (?, 'promo', ?, ?, ?)").bind(user.id, promo.reward_stars, `Промокод ${code}`, nowIso),
          ]);
          await sendTgMessage(env, msg.chat.id, `✅ Промокод ${code} активирован! +${promo.reward_stars} ⭐\nНовый баланс: <b>${user.balance + promo.reward_stars} ⭐</b>`);
        }
      }
    } else if (cmd === "/users" && user.is_admin) {
      const rows = (await env.DB.prepare("SELECT tg_id, username, first_name, balance, is_admin FROM users ORDER BY id DESC LIMIT 30").all()).results;
      const lines = rows.map((r) => `• <b>${r.first_name}</b> (@${r.username || "—"}) • <code>${r.tg_id}</code> • ${r.balance} ⭐${r.is_admin ? " 🛡" : ""}`);
      await sendTgMessage(env, msg.chat.id, `👥 <b>Игроки (${rows.length}):</b>\n\n${lines.join("\n") || "Пока пусто"}`);
    } else if (cmd === "/admin" && user.is_admin) {
      const uCnt = (await env.DB.prepare("SELECT COUNT(*) AS c FROM users").first())?.c || 0;
      const wCnt = (await env.DB.prepare("SELECT COUNT(*) AS c FROM withdrawals WHERE status = 'pending'").first())?.c || 0;
      const bCnt = (await env.DB.prepare("SELECT COUNT(*) AS c FROM bets WHERE status = 'pending'").first())?.c || 0;
      await sendTgMessage(
        env,
        msg.chat.id,
        `🛡 <b>Админ-панель Arsbet</b>\n\n👥 Пользователей: <b>${uCnt}</b>\n📦 Ожидающих выводов: <b>${wCnt}</b>\n🎟 Активных ставок: <b>${bCnt}</b>\n\nКоманды:\n<code>/users</code> — список игроков\n<code>/give &lt;tg_id&gt; &lt;amount&gt;</code> — выдать ⭐\n<code>/newpromo &lt;CODE&gt; &lt;AMOUNT&gt; &lt;USES&gt;</code> — создать промокод`
      );
    } else if (cmd === "/give" && user.is_admin) {
      if (args.length !== 2 || !/^-?\d+$/.test(args[0]) || !/^-?\d+$/.test(args[1])) {
        await sendTgMessage(env, msg.chat.id, "Формат: <code>/give 6145371289 500</code>");
      } else {
        const targetTg = Number(args[0]);
        const amount = Number(args[1]);
        const target = await env.DB.prepare("SELECT id, balance FROM users WHERE tg_id = ?").bind(targetTg).first();
        if (!target) {
          await sendTgMessage(env, msg.chat.id, `⚠️ Пользователь <code>${targetTg}</code> ещё не заходил в бота.`);
        } else {
          const newBal = Math.max(0, Number(target.balance) + amount);
          await env.DB.batch([
            env.DB.prepare("UPDATE users SET balance = ? WHERE id = ?").bind(newBal, target.id),
            env.DB.prepare("INSERT INTO transactions (user_id, type, amount, description, created_at) VALUES (?, 'admin_adjust', ?, 'Начисление администратором', ?)").bind(target.id, amount, new Date().toISOString()),
          ]);
          await sendTgMessage(env, msg.chat.id, `✅ Пользователю <code>${targetTg}</code> изменено: ${amount >= 0 ? "+" : ""}${amount} ⭐.\nБаланс: <b>${newBal} ⭐</b>`);
        }
      }
    } else if (cmd === "/newpromo" && user.is_admin) {
      if (args.length !== 3 || !/^\d+$/.test(args[1]) || !/^\d+$/.test(args[2])) {
        await sendTgMessage(env, msg.chat.id, "Формат: <code>/newpromo ARSBET500 500 50</code>");
      } else {
        const code = args[0].toUpperCase();
        const reward = Number(args[1]);
        const maxUses = Number(args[2]);
        await env.DB.prepare(
          "INSERT INTO promocodes (code, reward_stars, max_uses, uses_count, is_active) VALUES (?, ?, ?, 0, 1) ON CONFLICT(code) DO UPDATE SET reward_stars=excluded.reward_stars, max_uses=excluded.max_uses, is_active=1"
        )
          .bind(code, reward, maxUses)
          .run();
        await sendTgMessage(env, msg.chat.id, `✅ Промокод <code>${code}</code> на <b>${reward} ⭐</b> (${maxUses} активаций) создан!`);
      }
    } else {
      await sendTgMessage(
        env,
        msg.chat.id,
        "Откройте <b>Arsbet Mini App</b> кнопкой ниже 👇",
        mainKb(user.is_admin)
      );
    }
  } else if (update.callback_query && update.callback_query.from) {
    const cq = update.callback_query;
    const chatId = cq.message?.chat?.id;
    const user = await getOrCreateUser(env, {
      tgId: cq.from.id,
      username: cq.from.username || "",
      firstName: cq.from.first_name || "Игрок",
    });
    if (chatId) {
      if (cq.data === "menu:bonus") {
        if (cooldownRemaining(user.last_daily_bonus) > 0) {
          await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/answerCallbackQuery`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ callback_query_id: cq.id, text: "Бонус уже получен сегодня!", show_alert: true }),
          });
          return jsonResponse({ ok: true });
        }
        const reward = Number(env.DAILY_BONUS || 250);
        const nowIso = new Date().toISOString();
        await env.DB.batch([
          env.DB.prepare("UPDATE users SET balance = balance + ?, last_daily_bonus = ? WHERE id = ?").bind(reward, nowIso, user.id),
          env.DB.prepare("INSERT INTO transactions (user_id, type, amount, description, created_at) VALUES (?, 'daily_bonus', ?, 'Ежедневный бонус', ?)").bind(user.id, reward, nowIso),
        ]);
        await sendTgMessage(env, chatId, `🎁 Начислено +${reward} ⭐! Новый баланс: <b>${user.balance + reward} ⭐</b>`);
      } else {
        await sendTgMessage(env, chatId, `🚀 Откройте визуальный Mini App кнопкой ниже:`, mainKb(user.is_admin));
      }
      await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/answerCallbackQuery`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ callback_query_id: cq.id }),
      }).catch(() => {});
    }
  }

  return jsonResponse({ ok: true });
}

// --- HTTP API Router ---
async function handleApi(request, env, ctx) {
  const url = new URL(request.url);
  const pathname = url.pathname;
  const method = request.method.toUpperCase();

  if (pathname === "/api/health" && method === "GET") {
    return jsonResponse({ ok: true, service: "arsbet-api", storage: "d1" });
  }

  if (pathname === "/tg/webhook" && method === "POST") {
    return handleTelegramWebhook(request, env, ctx);
  }

  // Public read routes
  if (pathname === "/api/live-drops" && method === "GET") {
    const limit = Math.max(1, Math.min(50, Number(url.searchParams.get("limit") || 20)));
    const drops = (
      await env.DB.prepare(
        "SELECT id, username_display, case_name, gift_id, gift_name, gift_emoji, gift_rarity, gift_price, created_at FROM live_drops ORDER BY id DESC LIMIT ?"
      )
        .bind(limit)
        .all()
    ).results;
    return jsonResponse({ drops });
  }

  if (pathname === "/api/cases" && method === "GET") {
    const cases = await listCases(env);
    return jsonResponse({ cases });
  }

  if (pathname === "/api/sports/events" && method === "GET") {
    const syncRes = await syncRealEvents(env, false);
    if (syncRes.settled_bets?.length) ctx.waitUntil(notifySettledBets(env, syncRes.settled_bets));

    const sport = url.searchParams.get("sport");
    const statusFilter = url.searchParams.get("status");
    let query = "SELECT * FROM sports_events WHERE 1=1";
    const binds = [];
    if (sport && sport !== "all") {
      query += " AND sport = ?";
      binds.push(sport);
    }
    if (statusFilter && statusFilter !== "all") {
      query += " AND status = ?";
      binds.push(statusFilter);
    }
    const rows = (await env.DB.prepare(query).bind(...binds).all()).results;
    const order = { live: 0, upcoming: 1, finished: 2 };
    rows.sort((a, b) => {
      const oa = order[a.status] ?? 9;
      const ob = order[b.status] ?? 9;
      if (oa !== ob) return oa - ob;
      if (a.status === "finished") return String(b.start_time).localeCompare(String(a.start_time));
      return String(a.start_time).localeCompare(String(b.start_time));
    });
    return jsonResponse({ events: rows.map(formatEventOut) });
  }

  const marketsMatch = pathname.match(/^\/api\/sports\/events\/(\d+)\/markets$/);
  if (marketsMatch && method === "GET") {
    const eid = Number(marketsMatch[1]);
    const ev = await env.DB.prepare("SELECT * FROM sports_events WHERE id = ?").bind(eid).first();
    if (!ev) throw new HttpError(404, "Спортивное событие не найдено");
    const evOut = formatEventOut(ev);
    const markets = buildEventMarkets(evOut);
    const totalOutcomes = markets.reduce((s, g) => s + g.items.length, 0);
    return jsonResponse({ event: evOut, markets, total_outcomes: totalOutcomes });
  }

  if (pathname === "/api/sports/refresh" && method === "POST") {
    const res = await syncRealEvents(env, true);
    if (res.settled_bets?.length) ctx.waitUntil(notifySettledBets(env, res.settled_bets));
    return jsonResponse({
      inserted: res.inserted || 0,
      updated: res.updated || 0,
      total: res.total || 0,
      settled_bets_count: res.settled_bets_count || 0,
      message: `Обновлено матчей: ${res.total || 0}`,
    });
  }

  // Authenticated routes
  const user = await resolveRequestUser(request, env);
  const body = method === "POST" ? await request.json().catch(() => ({})) : {};
  const nowIso = new Date().toISOString();

  if (pathname === "/api/me" && method === "GET") {
    return jsonResponse({
      ...user,
      demo_mode: String(env.DEMO_MODE || "true").toLowerCase() === "true",
      daily_bonus_amount: Number(env.DAILY_BONUS || 250),
      referral_bonus_amount: Number(env.REFERRAL_BONUS || 150),
      bot_username: env.BOT_USERNAME || "Casinoisshitbot",
      is_https_webapp: true,
      server_mode: true,
    });
  }

  const openMatch = pathname.match(/^\/api\/cases\/(\d+)\/open$/);
  if (openMatch && method === "POST") {
    const caseId = Number(openMatch[1]);
    const c = await env.DB.prepare("SELECT * FROM cases WHERE id = ? AND is_active = 1").bind(caseId).first();
    if (!c) throw new HttpError(404, "Кейс не найден или отключён");

    const items = (
      await env.DB.prepare("SELECT ci.weight, g.* FROM case_items ci JOIN gifts g ON g.id = ci.gift_id WHERE ci.case_id = ?")
        .bind(caseId)
        .all()
    ).results;
    if (!items.length) throw new HttpError(400, "Кейс пуст");

    if (c.is_free_daily) {
      const thresholdIso = new Date(Date.now() - 86400 * 1000).toISOString();
      const upd = await env.DB.prepare(
        "UPDATE users SET last_free_case = ? WHERE id = ? AND (last_free_case IS NULL OR last_free_case <= ?)"
      )
        .bind(nowIso, user.id, thresholdIso)
        .run();
      if (upd.meta.changes === 0) throw new HttpError(400, "Бесплатный кейс уже открыт. Попробуйте позже.");
    } else {
      const price = Number(c.price_stars);
      const upd = await env.DB.prepare(
        "UPDATE users SET balance = balance - ?, total_wagered = total_wagered + ? WHERE id = ? AND balance >= ?"
      )
        .bind(price, price, user.id, price)
        .run();
      if (upd.meta.changes === 0) {
        const fresh = await env.DB.prepare("SELECT balance FROM users WHERE id = ?").bind(user.id).first();
        throw new HttpError(400, `Недостаточно звёзд. Нужно ${price} ⭐, у вас ${fresh?.balance ?? 0} ⭐`);
      }
      await env.DB.prepare(
        "INSERT INTO transactions (user_id, type, amount, description, created_at) VALUES (?, 'case_open', ?, ?, ?)"
      )
        .bind(user.id, -price, `Открытие кейса «${c.name}»`, nowIso)
        .run();
    }

    const wonRaw = weightedPick(items);
    const wonGift = { ...wonRaw };
    delete wonGift.weight;

    const invIns = await env.DB.prepare(
      "INSERT INTO inventory (user_id, gift_id, case_id, status, acquired_at) VALUES (?, ?, ?, 'owned', ?)"
    )
      .bind(user.id, wonGift.id, caseId, nowIso)
      .run();

    const disp = user.username ? `@${user.username}` : user.first_name || `User${user.tg_id}`;
    await env.DB.batch([
      env.DB.prepare("UPDATE users SET total_won = total_won + ? WHERE id = ?").bind(wonGift.price_stars, user.id),
      env.DB.prepare(
        "INSERT INTO live_drops (user_id, username_display, case_name, gift_id, gift_name, gift_emoji, gift_rarity, gift_price, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
      ).bind(user.id, disp, c.name, wonGift.id, wonGift.name, wonGift.emoji, wonGift.rarity, wonGift.price_stars, nowIso),
    ]);

    const balRow = await env.DB.prepare("SELECT balance FROM users WHERE id = ?").bind(user.id).first();
    const strip = [];
    for (let i = 0; i < STRIP_LENGTH; i++) {
      if (i === WIN_INDEX) strip.push(wonGift);
      else {
        const pick = { ...weightedPick(items) };
        delete pick.weight;
        strip.push(pick);
      }
    }

    return jsonResponse({
      case: { id: c.id, name: c.name, price_stars: c.price_stars, is_free_daily: Boolean(c.is_free_daily) },
      won_gift: wonGift,
      inventory_item: {
        id: invIns.meta.last_row_id,
        gift_id: wonGift.id,
        name: wonGift.name,
        emoji: wonGift.emoji,
        rarity: wonGift.rarity,
        price_stars: wonGift.price_stars,
        accent_color: wonGift.accent_color,
        status: "owned",
        acquired_at: nowIso,
      },
      new_balance: Number(balRow.balance),
      strip,
      win_index: WIN_INDEX,
    });
  }

  if (pathname === "/api/inventory" && method === "GET") {
    const items = (
      await env.DB.prepare(
        `SELECT i.id, i.gift_id, i.case_id, i.status, i.acquired_at,
                g.name, g.emoji, g.rarity, g.price_stars, g.description, g.accent_color,
                c.name AS case_name
         FROM inventory i
         JOIN gifts g ON g.id = i.gift_id
         LEFT JOIN cases c ON c.id = i.case_id
         WHERE i.user_id = ? AND i.status IN ('owned', 'withdraw_pending', 'withdrawn')
         ORDER BY CASE i.status WHEN 'owned' THEN 0 WHEN 'withdraw_pending' THEN 1 ELSE 2 END, i.id DESC`
      )
        .bind(user.id)
        .all()
    ).results;

    const withdrawals = (
      await env.DB.prepare(
        `SELECT w.*, g.name AS gift_name, g.emoji AS gift_emoji, g.rarity AS gift_rarity, g.price_stars AS gift_price
         FROM withdrawals w
         JOIN gifts g ON g.id = w.gift_id
         WHERE w.user_id = ?
         ORDER BY w.id DESC`
      )
        .bind(user.id)
        .all()
    ).results;

    const ownedItems = items.filter((i) => i.status === "owned");
    return jsonResponse({
      items,
      withdrawals,
      owned_count: ownedItems.length,
      total_owned_value: ownedItems.reduce((s, i) => s + Number(i.price_stars), 0),
    });
  }

  if (pathname === "/api/inventory/sell-bulk" && method === "POST") {
    const sellAll = Boolean(body.sell_all);
    const cleanIds = [...new Set((Array.isArray(body.inventory_ids) ? body.inventory_ids : []).map((x) => Math.trunc(Number(x))).filter((x) => x > 0))];
    if (!sellAll && cleanIds.length === 0) {
      throw new HttpError(400, "Выберите хотя бы один подарок для продажи");
    }

    let targets;
    if (sellAll) {
      targets = (
        await env.DB.prepare(
          "SELECT i.id, g.name, g.emoji, g.price_stars FROM inventory i JOIN gifts g ON g.id = i.gift_id WHERE i.user_id = ? AND i.status = 'owned'"
        )
          .bind(user.id)
          .all()
      ).results;
    } else {
      const ph = cleanIds.map(() => "?").join(",");
      targets = (
        await env.DB.prepare(
          `SELECT i.id, g.name, g.emoji, g.price_stars FROM inventory i JOIN gifts g ON g.id = i.gift_id WHERE i.user_id = ? AND i.status = 'owned' AND i.id IN (${ph})`
        )
          .bind(user.id, ...cleanIds)
          .all()
      ).results;
    }
    if (!targets.length) throw new HttpError(400, "Нет доступных подарков для продажи");

    const priceById = new Map(targets.map((r) => [Number(r.id), r]));
    const targetIds = targets.map((r) => Number(r.id));
    const soldRows = [];
    for (let i = 0; i < targetIds.length; i += 40) {
      const chunk = targetIds.slice(i, i + 40);
      const ph = chunk.map(() => "?").join(",");
      const res = await env.DB.prepare(
        `UPDATE inventory SET status = 'sold' WHERE user_id = ? AND status = 'owned' AND id IN (${ph}) RETURNING id`
      )
        .bind(user.id, ...chunk)
        .all();
      for (const r of res.results || []) soldRows.push(Number(r.id));
    }

    if (!soldRows.length) throw new HttpError(400, "Нет доступных подарков для продажи");
    const earned = soldRows.reduce((s, id) => s + Number(priceById.get(id)?.price_stars || 0), 0);
    const first = priceById.get(soldRows[0]);
    const desc =
      soldRows.length === 1
        ? `Продажа подарка ${first.emoji} ${first.name}`
        : `Массовая продажа подарков (${soldRows.length} шт.)`;

    await env.DB.batch([
      env.DB.prepare("UPDATE users SET balance = balance + ? WHERE id = ?").bind(earned, user.id),
      env.DB.prepare("INSERT INTO transactions (user_id, type, amount, description, created_at) VALUES (?, 'gift_sell', ?, ?, ?)").bind(
        user.id,
        earned,
        desc,
        nowIso
      ),
    ]);

    const balRow = await env.DB.prepare("SELECT balance FROM users WHERE id = ?").bind(user.id).first();
    return jsonResponse({
      sold_ids: soldRows,
      sold_count: soldRows.length,
      earned,
      new_balance: Number(balRow.balance),
      message: `Продано подарков: ${soldRows.length} шт. на сумму +${earned} ⭐`,
    });
  }

  const sellMatch = pathname.match(/^\/api\/inventory\/(\d+)\/sell$/);
  if (sellMatch && method === "POST") {
    const iid = Number(sellMatch[1]);
    const item = await env.DB.prepare(
      "SELECT i.id, i.status, g.name, g.emoji, g.price_stars FROM inventory i JOIN gifts g ON g.id = i.gift_id WHERE i.id = ? AND i.user_id = ?"
    )
      .bind(iid, user.id)
      .first();
    if (!item) throw new HttpError(404, "Подарок в инвентаре не найден");

    const upd = await env.DB.prepare("UPDATE inventory SET status = 'sold' WHERE id = ? AND user_id = ? AND status = 'owned'")
      .bind(iid, user.id)
      .run();
    if (upd.meta.changes === 0) throw new HttpError(400, "Нельзя продать этот подарок");

    const price = Number(item.price_stars);
    await env.DB.batch([
      env.DB.prepare("UPDATE users SET balance = balance + ? WHERE id = ?").bind(price, user.id),
      env.DB.prepare("INSERT INTO transactions (user_id, type, amount, description, created_at) VALUES (?, 'gift_sell', ?, ?, ?)").bind(
        user.id,
        price,
        `Продажа подарка ${item.emoji} ${item.name}`,
        nowIso
      ),
    ]);
    const balRow = await env.DB.prepare("SELECT balance FROM users WHERE id = ?").bind(user.id).first();
    return jsonResponse({
      sold_id: iid,
      earned: price,
      new_balance: Number(balRow.balance),
      message: `Подарок ${item.emoji} ${item.name} продан за +${price} ⭐`,
    });
  }

  const wdMatch = pathname.match(/^\/api\/inventory\/(\d+)\/withdraw$/);
  if (wdMatch && method === "POST") {
    const iid = Number(wdMatch[1]);
    const cleanTarget = String(body.target_username || "").trim().replace(/^@/, "");
    if (!/^[a-zA-Z0-9_]{3,32}$/.test(cleanTarget)) {
      throw new HttpError(400, "Укажите корректный Telegram @username (от 3 до 32 латинских символов/цифр/_)");
    }

    const item = await env.DB.prepare(
      "SELECT i.id, i.gift_id, i.status, g.name, g.emoji, g.price_stars FROM inventory i JOIN gifts g ON g.id = i.gift_id WHERE i.id = ? AND i.user_id = ?"
    )
      .bind(iid, user.id)
      .first();
    if (!item) throw new HttpError(404, "Подарок не найден");

    const upd = await env.DB.prepare(
      "UPDATE inventory SET status = 'withdraw_pending' WHERE id = ? AND user_id = ? AND status = 'owned'"
    )
      .bind(iid, user.id)
      .run();
    if (upd.meta.changes === 0) throw new HttpError(400, "Подарок недоступен для вывода");

    const ins = await env.DB.prepare(
      "INSERT INTO withdrawals (user_id, inventory_id, gift_id, target_username, status, created_at) VALUES (?, ?, ?, ?, 'pending', ?)"
    )
      .bind(user.id, iid, item.gift_id, `@${cleanTarget}`, nowIso)
      .run();

    const wid = ins.meta.last_row_id;
    ctx.waitUntil(
      notifyAdmins(
        env,
        `📦 <b>Новая заявка на вывод #${wid}</b>\nПодарок: ${item.emoji} ${item.name} (${item.price_stars} ⭐)\nПолучатель: @${cleanTarget}\nОт пользователя: <code>${user.tg_id}</code>`
      )
    );

    return jsonResponse({
      withdrawal: {
        id: wid,
        inventory_id: iid,
        gift_id: item.gift_id,
        gift_name: item.name,
        gift_emoji: item.emoji,
        gift_price: item.price_stars,
        target_username: `@${cleanTarget}`,
        status: "pending",
        created_at: nowIso,
      },
      message: `Заявка #${wid} на вывод ${item.emoji} ${item.name} для @${cleanTarget} создана!`,
    });
  }

  if (pathname === "/api/sports/bets" && method === "POST") {
    const stake = Math.trunc(Number(body.stake || 0));
    if (stake < 10 || stake > 1000000) throw new HttpError(400, "Ставка должна быть от 10 до 1 000 000 ⭐");
    const ev = await env.DB.prepare("SELECT * FROM sports_events WHERE id = ?").bind(Number(body.event_id)).first();
    if (!ev) throw new HttpError(404, "Матч не найден");
    if (ev.status !== "upcoming" && ev.status !== "live") throw new HttpError(400, "Приём ставок на этот матч закрыт");

    const { odds, label } = resolveSelection(ev, body.market, body.selection);
    const upd = await env.DB.prepare(
      "UPDATE users SET balance = balance - ?, total_wagered = total_wagered + ? WHERE id = ? AND balance >= ?"
    )
      .bind(stake, stake, user.id, stake)
      .run();
    if (upd.meta.changes === 0) {
      const fresh = await env.DB.prepare("SELECT balance FROM users WHERE id = ?").bind(user.id).first();
      throw new HttpError(400, `Недостаточно звёзд. Баланс: ${fresh?.balance ?? 0} ⭐`);
    }

    const pot = Math.round(stake * odds);
    const ins = await env.DB.prepare(
      "INSERT INTO bets (user_id, event_id, market, selection, selection_label, odds, stake, potential_win, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)"
    )
      .bind(user.id, ev.id, body.market, body.selection, label, odds, stake, pot, nowIso)
      .run();

    await env.DB.prepare("INSERT INTO transactions (user_id, type, amount, description, created_at) VALUES (?, 'bet_place', ?, ?, ?)")
      .bind(user.id, -stake, `Ставка: ${ev.team_home} — ${ev.team_away} (${label} @ ${odds.toFixed(2)})`, nowIso)
      .run();

    const balRow = await env.DB.prepare("SELECT balance FROM users WHERE id = ?").bind(user.id).first();
    return jsonResponse({
      bet: {
        id: ins.meta.last_row_id,
        bet_type: "single",
        event_id: ev.id,
        sport: ev.sport,
        sport_label: SPORT_LABELS[ev.sport] || ev.sport,
        league: ev.league,
        team_home: ev.team_home,
        team_away: ev.team_away,
        home_logo: ev.home_logo || "",
        away_logo: ev.away_logo || "",
        market: body.market,
        selection: body.selection,
        selection_label: label,
        odds,
        stake,
        potential_win: pot,
        payout: 0,
        status: "pending",
        created_at: nowIso,
      },
      new_balance: Number(balRow.balance),
      message: `Ставка ${stake} ⭐ на «${label}» принята! Возможный выигрыш: ${pot} ⭐`,
    });
  }

  if (pathname === "/api/sports/express" && method === "POST") {
    const stake = Math.trunc(Number(body.stake || 0));
    const legsReq = Array.isArray(body.legs) ? body.legs : [];
    if (stake < 10 || stake > 1000000) throw new HttpError(400, "Ставка должна быть от 10 до 1 000 000 ⭐");
    if (legsReq.length < 2 || legsReq.length > 10) throw new HttpError(400, "В экспрессе должно быть от 2 до 10 событий");

    const seen = new Set();
    let oddsProd = 1;
    const resolvedLegs = [];
    for (const l of legsReq) {
      const eid = Number(l.event_id);
      if (seen.has(eid)) throw new HttpError(400, "В один экспресс нельзя добавить два исхода из одного матча");
      seen.add(eid);
      const ev = await env.DB.prepare("SELECT * FROM sports_events WHERE id = ?").bind(eid).first();
      if (!ev) throw new HttpError(404, "Матч не найден");
      if (ev.status !== "upcoming" && ev.status !== "live") {
        throw new HttpError(400, `Приём ставок на матч ${ev.team_home} — ${ev.team_away} закрыт`);
      }
      const { odds, label } = resolveSelection(ev, l.market, l.selection);
      oddsProd *= odds;
      resolvedLegs.push({
        event_id: ev.id,
        sport: ev.sport,
        sport_label: SPORT_LABELS[ev.sport] || ev.sport,
        league: ev.league,
        team_home: ev.team_home,
        team_away: ev.team_away,
        home_logo: ev.home_logo || "",
        away_logo: ev.away_logo || "",
        score_home: ev.score_home,
        score_away: ev.score_away,
        event_status: ev.status,
        market: l.market,
        selection: l.selection,
        selection_label: label,
        odds,
        status: "pending",
      });
    }

    const totalOdds = Number(oddsProd.toFixed(2));
    const pot = Math.round(stake * totalOdds);
    const upd = await env.DB.prepare(
      "UPDATE users SET balance = balance - ?, total_wagered = total_wagered + ? WHERE id = ? AND balance >= ?"
    )
      .bind(stake, stake, user.id, stake)
      .run();
    if (upd.meta.changes === 0) {
      const fresh = await env.DB.prepare("SELECT balance FROM users WHERE id = ?").bind(user.id).first();
      throw new HttpError(400, `Недостаточно звёзд. Баланс: ${fresh?.balance ?? 0} ⭐`);
    }

    const expIns = await env.DB.prepare(
      "INSERT INTO express_bets (user_id, total_odds, stake, potential_win, status, created_at) VALUES (?, ?, ?, ?, 'pending', ?)"
    )
      .bind(user.id, totalOdds, stake, pot, nowIso)
      .run();
    const expId = expIns.meta.last_row_id;

    const legStmts = resolvedLegs.map((rl) =>
      env.DB.prepare(
        "INSERT INTO express_legs (express_id, event_id, market, selection, selection_label, odds, status) VALUES (?, ?, ?, ?, ?, ?, 'pending')"
      ).bind(expId, rl.event_id, rl.market, rl.selection, rl.selection_label, rl.odds)
    );
    legStmts.push(
      env.DB.prepare("INSERT INTO transactions (user_id, type, amount, description, created_at) VALUES (?, 'bet_place', ?, ?, ?)").bind(
        user.id,
        -stake,
        `Экспресс (${resolvedLegs.length} соб. @ ×${totalOdds.toFixed(2)})`,
        nowIso
      )
    );
    await env.DB.batch(legStmts);

    const balRow = await env.DB.prepare("SELECT balance FROM users WHERE id = ?").bind(user.id).first();
    return jsonResponse({
      express: {
        id: expId,
        bet_type: "express",
        total_odds: totalOdds,
        stake,
        potential_win: pot,
        payout: 0,
        status: "pending",
        legs: resolvedLegs,
        created_at: nowIso,
      },
      new_balance: Number(balRow.balance),
      message: `Экспресс (${resolvedLegs.length} соб. @ ×${totalOdds.toFixed(2)}) на ${stake} ⭐ принят! Возможный выигрыш: ${pot} ⭐`,
    });
  }

  if (pathname === "/api/sports/bets" && method === "GET") {
    const singles = (
      await env.DB.prepare(
        `SELECT b.*, e.sport, e.league, e.team_home, e.team_away, e.home_logo, e.away_logo, e.score_home, e.score_away, e.status AS event_status
         FROM bets b
         JOIN sports_events e ON e.id = b.event_id
         WHERE b.user_id = ?
         ORDER BY b.id DESC LIMIT 60`
      )
        .bind(user.id)
        .all()
    ).results.map((b) => ({ ...b, bet_type: "single", sport_label: SPORT_LABELS[b.sport] || b.sport }));

    const expressesRaw = (
      await env.DB.prepare("SELECT * FROM express_bets WHERE user_id = ? ORDER BY id DESC LIMIT 40").bind(user.id).all()
    ).results;

    const expIds = expressesRaw.map((e) => e.id);
    const legsByExp = new Map();
    if (expIds.length) {
      const ph = expIds.map(() => "?").join(",");
      const legRows = (
        await env.DB.prepare(
          `SELECT el.*, e.sport, e.league, e.team_home, e.team_away, e.home_logo, e.away_logo, e.score_home, e.score_away, e.status AS event_status
           FROM express_legs el
           JOIN sports_events e ON e.id = el.event_id
           WHERE el.express_id IN (${ph})
           ORDER BY el.id ASC`
        )
          .bind(...expIds)
          .all()
      ).results;
      for (const l of legRows) {
        if (!legsByExp.has(l.express_id)) legsByExp.set(l.express_id, []);
        legsByExp.get(l.express_id).push({ ...l, sport_label: SPORT_LABELS[l.sport] || l.sport });
      }
    }

    const expresses = expressesRaw.map((e) => ({
      ...e,
      bet_type: "express",
      legs: legsByExp.get(e.id) || [],
    }));

    const combined = [...singles, ...expresses].sort((a, b) => {
      const pa = a.status === "pending" ? 0 : 1;
      const pb = b.status === "pending" ? 0 : 1;
      if (pa !== pb) return pa - pb;
      return String(b.created_at || "").localeCompare(String(a.created_at || ""));
    });
    return jsonResponse({ bets: combined });
  }

  if (pathname === "/api/bonus/daily" && method === "POST") {
    const reward = Number(env.DAILY_BONUS || 250);
    const thresholdIso = new Date(Date.now() - 86400 * 1000).toISOString();
    const upd = await env.DB.prepare(
      "UPDATE users SET balance = balance + ?, last_daily_bonus = ? WHERE id = ? AND (last_daily_bonus IS NULL OR last_daily_bonus <= ?)"
    )
      .bind(reward, nowIso, user.id, thresholdIso)
      .run();
    if (upd.meta.changes === 0) throw new HttpError(400, "Ежедневный бонус уже получен сегодня");

    await env.DB.prepare(
      "INSERT INTO transactions (user_id, type, amount, description, created_at) VALUES (?, 'daily_bonus', ?, 'Ежедневный бонус', ?)"
    )
      .bind(user.id, reward, nowIso)
      .run();
    const balRow = await env.DB.prepare("SELECT balance FROM users WHERE id = ?").bind(user.id).first();
    return jsonResponse({ reward, new_balance: Number(balRow.balance), message: `Начислено +${reward} ⭐ ежедневного бонуса!` });
  }

  if (pathname === "/api/bonus/faucet" && method === "POST") {
    if (String(env.DEMO_MODE || "true").toLowerCase() !== "true") {
      throw new HttpError(403, "Демо-пополнение отключено");
    }
    const added = 500;
    await env.DB.batch([
      env.DB.prepare("UPDATE users SET balance = balance + ? WHERE id = ?").bind(added, user.id),
      env.DB.prepare("INSERT INTO transactions (user_id, type, amount, description, created_at) VALUES (?, 'faucet', ?, 'Виртуальное пополнение баланса', ?)").bind(user.id, added, nowIso),
    ]);
    const balRow = await env.DB.prepare("SELECT balance FROM users WHERE id = ?").bind(user.id).first();
    return jsonResponse({ added, new_balance: Number(balRow.balance), message: "Баланс пополнен на +500 ⭐ (виртуальная валюта)" });
  }

  if (pathname === "/api/promo/redeem" && method === "POST") {
    const code = String(body.code || "").trim().toUpperCase();
    const promo = await env.DB.prepare("SELECT * FROM promocodes WHERE code = ? AND is_active = 1").bind(code).first();
    if (!promo || promo.uses_count >= promo.max_uses) throw new HttpError(404, "Промокод не найден или исчерпан");

    const used = await env.DB.prepare("SELECT id FROM promo_redemptions WHERE user_id = ? AND promo_id = ?")
      .bind(user.id, promo.id)
      .first();
    if (used) throw new HttpError(400, "Вы уже активировали этот промокод");

    const reward = Number(promo.reward_stars);
    await env.DB.batch([
      env.DB.prepare("INSERT INTO promo_redemptions (user_id, promo_id, redeemed_at) VALUES (?, ?, ?)").bind(user.id, promo.id, nowIso),
      env.DB.prepare("UPDATE promocodes SET uses_count = uses_count + 1 WHERE id = ?").bind(promo.id),
      env.DB.prepare("UPDATE users SET balance = balance + ? WHERE id = ?").bind(reward, user.id),
      env.DB.prepare("INSERT INTO transactions (user_id, type, amount, description, created_at) VALUES (?, 'promo', ?, ?, ?)").bind(user.id, reward, `Промокод ${code}`, nowIso),
    ]);

    const balRow = await env.DB.prepare("SELECT balance FROM users WHERE id = ?").bind(user.id).first();
    return jsonResponse({ code, reward, new_balance: Number(balRow.balance), message: `Промокод ${code} активирован! +${reward} ⭐` });
  }

  if (pathname === "/api/transactions" && method === "GET") {
    const transactions = (
      await env.DB.prepare("SELECT id, type, amount, description, created_at FROM transactions WHERE user_id = ? ORDER BY id DESC LIMIT 30")
        .bind(user.id)
        .all()
    ).results;
    return jsonResponse({ transactions });
  }

  // --- Admin Endpoints ---
  if (pathname.startsWith("/api/admin/")) {
    if (!user.is_admin) throw new HttpError(403, "Требуются права администратора");
  }

  if (pathname === "/api/admin/users" && method === "GET") {
    const users = (
      await env.DB.prepare("SELECT id, tg_id, username, first_name, balance, total_wagered, total_won, is_admin, created_at FROM users ORDER BY id DESC LIMIT 100").all()
    ).results;
    return jsonResponse({ users });
  }

  if (pathname === "/api/admin/withdrawals" && method === "GET") {
    const statusF = url.searchParams.get("status");
    let q = `SELECT w.*, u.tg_id AS user_tg_id, u.username AS user_username,
                    g.name AS gift_name, g.emoji AS gift_emoji, g.rarity AS gift_rarity, g.price_stars AS gift_price
             FROM withdrawals w
             JOIN users u ON u.id = w.user_id
             JOIN gifts g ON g.id = w.gift_id`;
    const binds = [];
    if (statusF) {
      q += " WHERE w.status = ?";
      binds.push(statusF);
    }
    q += " ORDER BY w.id DESC";
    const withdrawals = (await env.DB.prepare(q).bind(...binds).all()).results;
    return jsonResponse({ withdrawals });
  }

  const admWdMatch = pathname.match(/^\/api\/admin\/withdrawals\/(\d+)\/(approve|reject)$/);
  if (admWdMatch && method === "POST") {
    const wid = Number(admWdMatch[1]);
    const approve = admWdMatch[2] === "approve";
    const note = String(body.note || "").slice(0, 200);
    const w = await env.DB.prepare(
      "SELECT w.*, u.tg_id AS user_tg_id, g.name AS gift_name, g.emoji AS gift_emoji FROM withdrawals w JOIN users u ON u.id = w.user_id JOIN gifts g ON g.id = w.gift_id WHERE w.id = ?"
    )
      .bind(wid)
      .first();
    if (!w) throw new HttpError(404, "Заявка не найдена");
    if (w.status !== "pending") throw new HttpError(400, "Заявка уже обработана");

    const nextWStatus = approve ? "approved" : "rejected";
    const nextInvStatus = approve ? "withdrawn" : "owned";
    await env.DB.batch([
      env.DB.prepare("UPDATE withdrawals SET status = ?, admin_note = ?, processed_at = ? WHERE id = ?").bind(nextWStatus, note, nowIso, wid),
      env.DB.prepare("UPDATE inventory SET status = ? WHERE id = ?").bind(nextInvStatus, w.inventory_id),
    ]);

    ctx.waitUntil(
      sendTgMessage(
        env,
        w.user_tg_id,
        approve
          ? `✅ <b>Заявка на вывод #${wid} одобрена!</b>\nПодарок ${w.gift_emoji} ${w.gift_name} отправлен на ${w.target_username}.`
          : `❌ <b>Заявка на вывод #${wid} отклонена.</b>\nПодарок ${w.gift_emoji} ${w.gift_name} возвращён в ваш инвентарь.`
      )
    );

    return jsonResponse({
      id: wid,
      status: nextWStatus,
      message: approve ? `Заявка #${wid} одобрена` : `Заявка #${wid} отклонена, подарок возвращён`,
    });
  }

  if (pathname === "/api/admin/give" && method === "POST") {
    const tgId = Number(body.tg_id || 0);
    const amount = Math.trunc(Number(body.amount || 0));
    if (!Number.isFinite(tgId) || !tgId) throw new HttpError(400, "Укажите Telegram ID");
    if (!Number.isFinite(amount) || amount === 0 || Math.abs(amount) > 1_000_000) {
      throw new HttpError(400, "Сумма должна быть от -1 000 000 до 1 000 000 ⭐ (не 0)");
    }

    const target = await env.DB.prepare("SELECT id, balance FROM users WHERE tg_id = ?").bind(tgId).first();
    if (!target) throw new HttpError(404, `Пользователь tg_id=${tgId} ещё не заходил в бота/Mini App`);

    const newBalance = Math.max(0, Number(target.balance) + amount);
    await env.DB.batch([
      env.DB.prepare("UPDATE users SET balance = ? WHERE id = ?").bind(newBalance, target.id),
      env.DB.prepare("INSERT INTO transactions (user_id, type, amount, description, created_at) VALUES (?, 'admin_adjust', ?, 'Начисление администратором', ?)").bind(target.id, amount, nowIso),
    ]);

    return jsonResponse({
      tg_id: tgId,
      delta: amount,
      new_balance: newBalance,
      message: `Пользователю ${tgId} начислено ${amount >= 0 ? "+" : ""}${amount} ⭐. Баланс: ${newBalance} ⭐`,
    });
  }

  if (pathname === "/api/admin/promos" && method === "POST") {
    const code = String(body.code || "").trim().toUpperCase();
    const rewardStars = Math.trunc(Number(body.reward_stars || 0));
    const maxUses = Math.trunc(Number(body.max_uses || 100));
    if (code.length < 2 || code.length > 32) throw new HttpError(400, "Код от 2 до 32 символов");
    if (rewardStars < 1 || rewardStars > 1_000_000) throw new HttpError(400, "Награда от 1 до 1 000 000 ⭐");
    if (maxUses < 1 || maxUses > 100_000) throw new HttpError(400, "Лимит от 1 до 100 000");

    await env.DB.prepare(
      "INSERT INTO promocodes (code, reward_stars, max_uses, uses_count, is_active) VALUES (?, ?, ?, 0, 1) ON CONFLICT(code) DO UPDATE SET reward_stars=excluded.reward_stars, max_uses=excluded.max_uses, is_active=1"
    )
      .bind(code, rewardStars, maxUses)
      .run();

    return jsonResponse({
      code,
      reward_stars: rewardStars,
      max_uses: maxUses,
      message: `Промокод ${code} на ${rewardStars} ⭐ создан (лимит: ${maxUses})`,
    });
  }

  if (pathname === "/api/admin/stats" && method === "GET") {
    const [u, b, w, d] = await Promise.all([
      env.DB.prepare("SELECT COUNT(*) AS c FROM users").first(),
      env.DB.prepare("SELECT COUNT(*) AS c FROM bets").first(),
      env.DB.prepare("SELECT COUNT(*) AS c FROM withdrawals WHERE status = 'pending'").first(),
      env.DB.prepare("SELECT COUNT(*) AS c FROM live_drops").first(),
    ]);
    return jsonResponse({
      users_count: u?.c || 0,
      bets_count: b?.c || 0,
      pending_withdrawals: w?.c || 0,
      drops_count: d?.c || 0,
    });
  }

  throw new HttpError(404, `Неизвестный маршрут: ${method} ${pathname}`);
}

export default {
  async fetch(request, env, ctx) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }
    try {
      const resp = await handleApi(request, env, ctx);
      logInfo("http_request", {
        method: request.method,
        path: new URL(request.url).pathname,
        status: resp.status,
      });
      return resp;
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 500;
      const msg = err instanceof HttpError ? err.message : "Внутренняя ошибка сервера";
      if (status >= 500) logError("http_error", err, { path: request.url });
      return jsonResponse({ detail: msg }, status);
    }
  },

  async scheduled(event, env, ctx) {
    try {
      const res = await syncRealEvents(env, true);
      logInfo("cron_sync", {
        cron: event.cron,
        total: res.total,
        inserted: res.inserted,
        updated: res.updated,
        settled: res.settled_bets_count,
      });
      if (res.settled_bets?.length) {
        await notifySettledBets(env, res.settled_bets);
      }
    } catch (err) {
      logError("cron_sync_failed", err);
    }
  },
};
