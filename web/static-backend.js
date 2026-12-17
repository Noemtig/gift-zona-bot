(() => {
  const STORAGE_KEY = "gift_zona_static_v2";
  const LEGACY_KEY = "gift_zona_static_v1";
  const KHL_STANDINGS_KEY = "gift_zona_khl_standings_v1";
  const ESPN_BASE = "https://site.api.espn.com/apis/site/v2/sports";
  const KHL_EVENTS_URL = "https://khl.api.webcaster.pro/api/khl_mobile/events_v2.json";
  const KHL_TABLES_URL = "https://khl.api.webcaster.pro/api/khl_mobile/tables_v2.json";
  const STARTING_BALANCE = 1000;
  const DAILY_BONUS = 250;
  const REFERRAL_BONUS = 150;
  const WIN_INDEX = 36;
  const STRIP_LENGTH = 45;
  const SYNC_TTL_MS = 60000;
  const ADMIN_TG_IDS = new Set([6145371289, 100001]);

  let lastSyncAt = 0;

  const SPORT_LABELS = {
    hockey: "🏒 Хоккей",
    football: "⚽ Футбол",
    basketball: "🏀 Баскетбол",
    nfl: "🏈 NFL",
    esports: "🎮 Киберспорт",
  };

  const GIFTS = [
    { id: 1, slug: "teddy-bear", name: "Плюшевый мишка", emoji: "🧸", rarity: "common", price_stars: 25, description: "Классический мягкий подарок Telegram.", accent_color: "#64748b" },
    { id: 2, slug: "heart-box", name: "Сердечко", emoji: "💝", rarity: "common", price_stars: 30, description: "Милый подарок с бантиком.", accent_color: "#64748b" },
    { id: 3, slug: "red-rose", name: "Красная роза", emoji: "🌹", rarity: "common", price_stars: 40, description: "Элегантный знак внимания.", accent_color: "#64748b" },
    { id: 4, slug: "lollipop", name: "Леденец", emoji: "🍭", rarity: "common", price_stars: 50, description: "Сладкий бонус из стартового бокса.", accent_color: "#64748b" },
    { id: 5, slug: "champagne", name: "Шампанское", emoji: "🍾", rarity: "rare", price_stars: 90, description: "Праздничная бутылка для победителей.", accent_color: "#38bdf8" },
    { id: 6, slug: "bouquet", name: "Букет цветов", emoji: "💐", rarity: "rare", price_stars: 120, description: "Яркий букет для коллекции.", accent_color: "#38bdf8" },
    { id: 7, slug: "party-cake", name: "Праздничный торт", emoji: "🎂", rarity: "rare", price_stars: 150, description: "Подарок со свечами и удачей.", accent_color: "#38bdf8" },
    { id: 8, slug: "hockey-stick", name: "Золотая клюшка", emoji: "🏒", rarity: "rare", price_stars: 180, description: "Спортивный трофей хоккейной лиги.", accent_color: "#38bdf8" },
    { id: 9, slug: "champion-cup", name: "Кубок чемпиона", emoji: "🏆", rarity: "epic", price_stars: 280, description: "Награда лучшего прогнозиста.", accent_color: "#a855f7" },
    { id: 10, slug: "crystal-ball", name: "Магический шар", emoji: "🔮", rarity: "epic", price_stars: 350, description: "Предсказывает точные исходы матчей.", accent_color: "#a855f7" },
    { id: 11, slug: "neon-ring", name: "Неоновое кольцо", emoji: "💍", rarity: "epic", price_stars: 450, description: "Редкий коллекционный аксессуар.", accent_color: "#a855f7" },
    { id: 12, slug: "cyber-crown", name: "Кибер-корона", emoji: "👑", rarity: "epic", price_stars: 600, description: "Атрибут короля арены.", accent_color: "#a855f7" },
    { id: 13, slug: "diamond-gem", name: "Голубой бриллиант", emoji: "💎", rarity: "legendary", price_stars: 850, description: "Чистый карат из закрытой серии.", accent_color: "#f59e0b" },
    { id: 14, slug: "golden-star", name: "Звезда VIP", emoji: "🌟", rarity: "legendary", price_stars: 1100, description: "Сияющий символ клуба Arsbet.", accent_color: "#f59e0b" },
    { id: 15, slug: "plush-pepe", name: "Plush Pepe", emoji: "🐸", rarity: "legendary", price_stars: 1500, description: "Легендарная коллекционная лягушка.", accent_color: "#f59e0b" },
    { id: 16, slug: "swiss-watch", name: "Swiss Watch", emoji: "⌚", rarity: "legendary", price_stars: 2000, description: "Элитные швейцарские часы NFT.", accent_color: "#f59e0b" },
    { id: 17, slug: "astral-shard", name: "Astral Shard", emoji: "💠", rarity: "mythic", price_stars: 3200, description: "Мифический осколок редкой коллекции.", accent_color: "#f43f5e" },
    { id: 18, slug: "neon-unicorn", name: "Neon Unicorn NFT", emoji: "🦄", rarity: "mythic", price_stars: 5000, description: "Ультра-редкий неоновый единорог.", accent_color: "#f43f5e" },
    { id: 19, slug: "golden-dragon", name: "Золотой дракон NFT", emoji: "🐉", rarity: "mythic", price_stars: 8500, description: "Древний хранитель главного джекпота.", accent_color: "#f43f5e" },
    { id: 20, slug: "durovs-cap", name: "Durov's Cap NFT", emoji: "💫", rarity: "mythic", price_stars: 15000, description: "Культовый мифический артефакт Telegram.", accent_color: "#f43f5e" },
  ];

  const GIFT_BY_SLUG = Object.fromEntries(GIFTS.map((g) => [g.slug, g]));

  const CASES_DEF = [
    {
      id: 1, slug: "free-daily", name: "Бесплатный день", subtitle: "Раз в 24 часа • без затрат", emoji: "🎁",
      price_stars: 0, badge: "FREE", gradient: "linear-gradient(135deg, #065f46 0%, #10b981 100%)", is_free_daily: true,
      items: [["teddy-bear", 42], ["heart-box", 28], ["red-rose", 16], ["lollipop", 9], ["champagne", 3.5], ["bouquet", 1.3], ["champion-cup", 0.2]],
    },
    {
      id: 2, slug: "starter-box", name: "Стартовый", subtitle: "Лёгкий вход • быстрые плюсы", emoji: "📦",
      price_stars: 50, badge: "HIT", gradient: "linear-gradient(135deg, #1e3a8a 0%, #3b82f6 100%)", is_free_daily: false,
      items: [["teddy-bear", 30], ["red-rose", 26], ["lollipop", 20], ["champagne", 13], ["bouquet", 7], ["party-cake", 3], ["champion-cup", 0.8], ["diamond-gem", 0.2]],
    },
    {
      id: 3, slug: "gift-box", name: "Подарочный бокс", subtitle: "Популярные Telegram-подарки", emoji: "🎀",
      price_stars: 150, badge: "TOP", gradient: "linear-gradient(135deg, #581c87 0%, #a855f7 100%)", is_free_daily: false,
      items: [["lollipop", 18], ["champagne", 24], ["bouquet", 22], ["party-cake", 16], ["champion-cup", 11], ["neon-ring", 5.5], ["diamond-gem", 2.5], ["plush-pepe", 1.0]],
    },
    {
      id: 4, slug: "sport-pack", name: "Спорт-Пак", subtitle: "Трофеи для фанатов ставок", emoji: "🏆",
      price_stars: 250, badge: "SPORT", gradient: "linear-gradient(135deg, #0f766e 0%, #06b6d4 100%)", is_free_daily: false,
      items: [["champagne", 16], ["hockey-stick", 28], ["party-cake", 14], ["champion-cup", 22], ["crystal-ball", 10], ["cyber-crown", 6], ["golden-star", 3], ["swiss-watch", 1]],
    },
    {
      id: 5, slug: "neon-zone", name: "Неоновая Зона", subtitle: "Высокий шанс на Legendary", emoji: "⚡",
      price_stars: 500, badge: "NEW", gradient: "linear-gradient(135deg, #831843 0%, #ec4899 100%)", is_free_daily: false,
      items: [["bouquet", 12], ["champion-cup", 22], ["crystal-ball", 20], ["neon-ring", 18], ["cyber-crown", 14], ["diamond-gem", 8], ["plush-pepe", 4], ["astral-shard", 1.6], ["neon-unicorn", 0.4]],
    },
    {
      id: 6, slug: "vip-nft", name: "VIP NFT", subtitle: "Только элитные и мифические призы", emoji: "👑",
      price_stars: 1500, badge: "VIP", gradient: "linear-gradient(135deg, #78350f 0%, #f59e0b 100%)", is_free_daily: false,
      items: [["cyber-crown", 26], ["diamond-gem", 24], ["golden-star", 20], ["plush-pepe", 14], ["swiss-watch", 9], ["astral-shard", 4], ["neon-unicorn", 2], ["golden-dragon", 0.8], ["durovs-cap", 0.2]],
    },
  ].map((c) => {
    const totalW = c.items.reduce((acc, [, w]) => acc + w, 0) || 1;
    const expanded = c.items
      .map(([slug, weight]) => {
        const g = GIFT_BY_SLUG[slug];
        return { ...g, weight, chance_pct: Number(((weight / totalW) * 100).toFixed(2)) };
      })
      .sort((a, b) => b.price_stars - a.price_stars);
    return { ...c, items: expanded };
  });

  function initialDb() {
    const now = Date.now();
    const tgUser =
      window.Telegram && window.Telegram.WebApp && window.Telegram.WebApp.initDataUnsafe
        ? window.Telegram.WebApp.initDataUnsafe.user
        : null;

    let legacy = null;
    try {
      const rawOld = localStorage.getItem(LEGACY_KEY);
      if (rawOld) legacy = JSON.parse(rawOld);
    } catch (_) {}

    const tgId = tgUser && tgUser.id ? Number(tgUser.id) : legacy?.user?.tg_id || 100001;
    const user = {
      id: 1,
      tg_id: tgId,
      username: tgUser && tgUser.username ? tgUser.username : legacy?.user?.username || "demo_player",
      first_name: tgUser && tgUser.first_name ? tgUser.first_name : legacy?.user?.first_name || "Demo Player",
      balance: typeof legacy?.user?.balance === "number" ? legacy.user.balance : STARTING_BALANCE,
      total_wagered: legacy?.user?.total_wagered || 0,
      total_won: legacy?.user?.total_won || 0,
      last_daily_bonus: legacy?.user?.last_daily_bonus || null,
      last_free_case: legacy?.user?.last_free_case || null,
      is_admin: ADMIN_TG_IDS.has(Number(tgId)),
      referrals_count: 0,
    };

    const starterDrops = [
      ["Alex_KHL", "Спорт-Пак", "champion-cup"],
      ["Masha_VIP", "Неоновая Зона", "plush-pepe"],
      ["Dima777", "Подарочный бокс", "neon-ring"],
      ["VovaStar", "VIP NFT", "swiss-watch"],
      ["Katya_G", "Стартовый", "bouquet"],
      ["NeonWolf", "Неоновая Зона", "diamond-gem"],
      ["HockeyFan", "Спорт-Пак", "hockey-stick"],
      ["MaxPro", "VIP NFT", "astral-shard"],
    ].map(([uname, cname, slug], i) => {
      const g = GIFT_BY_SLUG[slug];
      return {
        id: i + 1,
        username_display: uname,
        case_name: cname,
        gift_id: g.id,
        gift_name: g.name,
        gift_emoji: g.emoji,
        gift_rarity: g.rarity,
        gift_price: g.price_stars,
        created_at: new Date(now - (8 - i) * 120000).toISOString(),
      };
    });

    return {
      seq: legacy?.seq ? Math.max(legacy.seq, 200) : 200,
      user,
      inventory: legacy?.inventory || [],
      withdrawals: legacy?.withdrawals || [],
      live_drops: legacy?.live_drops || starterDrops.reverse(),
      events: [],
      bets: [],
      express_bets: [],
      redeemed_promos: legacy?.redeemed_promos || [],
      promocodes: {
        ARSBET: { reward: 300, active: true },
        GIFTZONA: { reward: 300, active: true },
        HOCKEY: { reward: 250, active: true },
        START500: { reward: 500, active: true },
      },
      transactions: legacy?.transactions || [
        {
          id: 1,
          type: "welcome",
          amount: STARTING_BALANCE,
          description: "Стартовый баланс Arsbet",
          created_at: new Date(now).toISOString(),
        },
      ],
    };
  }

  function syncTelegramUser(db) {
    if (!db || !db.user) return false;
    const tgUser =
      window.Telegram && window.Telegram.WebApp && window.Telegram.WebApp.initDataUnsafe
        ? window.Telegram.WebApp.initDataUnsafe.user
        : null;
    let changed = false;
    if (tgUser && tgUser.id) {
      const nextId = Number(tgUser.id);
      const nextUsername = tgUser.username || "";
      const nextFirst = tgUser.first_name || "Игрок";
      if (db.user.tg_id !== nextId || db.user.username !== nextUsername || db.user.first_name !== nextFirst) {
        db.user.tg_id = nextId;
        db.user.username = nextUsername;
        db.user.first_name = nextFirst;
        changed = true;
      }
    }
    const shouldBeAdmin = ADMIN_TG_IDS.has(Number(db.user.tg_id));
    if (Boolean(db.user.is_admin) !== shouldBeAdmin) {
      db.user.is_admin = shouldBeAdmin;
      changed = true;
    }
    return changed;
  }

  function loadDb() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed.express_bets)) parsed.express_bets = [];
        parsed.promocodes = parsed.promocodes || {};
        if (!parsed.promocodes.ARSBET) {
          parsed.promocodes.ARSBET = { reward: 300, active: true };
          saveDb(parsed);
        }
        if (syncTelegramUser(parsed)) saveDb(parsed);
        return parsed;
      }
    } catch (_) {}
    const fresh = initialDb();
    syncTelegramUser(fresh);
    saveDb(fresh);
    return fresh;
  }

  function saveDb(db) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
    } catch (_) {}
  }

  function nextId(db) {
    db.seq = (db.seq || 200) + 1;
    return db.seq;
  }

  function cooldownRemaining(lastIso) {
    if (!lastIso) return 0;
    const diff = Math.floor((new Date(lastIso).getTime() + 86400000 - Date.now()) / 1000);
    return Math.max(0, diff);
  }

  function weightedPick(items) {
    const total = items.reduce((s, it) => s + it.weight, 0);
    let r = Math.random() * total;
    for (const it of items) {
      r -= it.weight;
      if (r <= 0) return it;
    }
    return items[items.length - 1];
  }

  function addTx(db, type, amount, description) {
    db.transactions.unshift({
      id: nextId(db),
      type,
      amount,
      description,
      created_at: new Date().toISOString(),
    });
    db.transactions = db.transactions.slice(0, 50);
  }

  // --- ESPN Real Sports Feed ---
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
    const rawEvents = payload?.events || [];
    for (const ev of rawEvents) {
      const comp = ev.competitions?.[0];
      if (!comp) continue;
      const competitors = comp.competitors || [];
      const homeComp = competitors.find((c) => c.homeAway === "home");
      const awayComp = competitors.find((c) => c.homeAway === "away");
      if (!homeComp || !awayComp) continue;

      const homeTeam = homeComp.team || {};
      const awayTeam = awayComp.team || {};
      const statusType = comp.status?.type || ev.status?.type || {};
      const state = statusType.state || "pre";
      const normStatus = state === "in" ? "live" : state === "post" ? "finished" : "upcoming";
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
        sport_label: SPORT_LABELS[sport] || sport,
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
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, "0");
    const day = String(d.getUTCDate()).padStart(2, "0");
    return `${y}${m}${day}`;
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

  // --- KHL Real Feed + Poisson Odds ---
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
    const val = Math.max(lo, Math.min(hi, 1 / (safeP * margin)));
    return Number(val.toFixed(2));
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

  async function fetchKhlStandings() {
    try {
      const cachedRaw = localStorage.getItem(KHL_STANDINGS_KEY);
      if (cachedRaw) {
        const cached = JSON.parse(cachedRaw);
        if (cached && Date.now() - cached.ts < 6 * 3600 * 1000 && cached.data) {
          return cached.data;
        }
      }
      const resp = await fetch(`${KHL_TABLES_URL}?locale=ru`);
      if (!resp.ok) return {};
      const tables = await resp.json();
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
        localStorage.setItem(KHL_STANDINGS_KEY, JSON.stringify({ ts: Date.now(), data: map }));
      }
      return map;
    } catch (_) {
      return {};
    }
  }

  function parseKhlEvents(rawList, standingsMap) {
    const out = [];
    for (const w of rawList || []) {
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
      const stA = standingsMap[String(ev.team_a.id)] || null;
      const stB = standingsMap[String(ev.team_b.id)] || null;
      const odds = computeKhlOdds(stA, stB);

      out.push({
        external_id: `khl:${ev.id}`,
        sport: "hockey",
        sport_label: SPORT_LABELS.hockey,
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

  async function fetchKhlEvents() {
    try {
      const yest = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
      const [standings, resp] = await Promise.all([
        fetchKhlStandings(),
        fetch(`${KHL_EVENTS_URL}?locale=ru&q[s]=start_at+asc&q[start_at_gteq]=${yest}`),
      ]);
      if (!resp.ok) return [];
      const json = await resp.json();
      return parseKhlEvents(json, standings);
    } catch (_) {
      return [];
    }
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
    throw new Error("Выбранный исход недоступен");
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
      const diff = side === "home" ? (sh + line - sa) : (sa + line - sh);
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
      if (selection === "home_over") return (sh > sa && total > baseLine) ? "won" : "lost";
      if (selection === "home_under") return (sh > sa && total < baseLine) ? "won" : "lost";
      if (selection === "away_over") return (sa > sh && total > baseLine) ? "won" : "lost";
      if (selection === "away_under") return (sa > sh && total < baseLine) ? "won" : "lost";
      return "lost";
    }
    if (market === "WIN_TO_NIL") {
      if (selection === "home") return (sh > sa && sa === 0) ? "won" : "lost";
      if (selection === "away") return (sa > sh && sh === 0) ? "won" : "lost";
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

  function settleEventBetsInDb(db, ev, sh, sa) {
    let count = 0;
    for (const b of db.bets) {
      if (b.event_id !== ev.id || b.status !== "pending") continue;
      count += 1;
      const outcome = evaluateOutcome(b.market, b.selection, sh, sa, ev);
      b.status = outcome;
      if (outcome === "won") {
        b.payout = b.potential_win;
        db.user.balance += b.payout;
        db.user.total_won += b.payout;
        addTx(db, "bet_win", b.payout, `Выигрыш ставки: ${ev.team_home} ${sh}:${sa} ${ev.team_away}`);
      } else if (outcome === "refunded") {
        b.payout = b.stake;
        db.user.balance += b.payout;
        addTx(db, "bet_refund", b.payout, `Возврат ставки: ${ev.team_home} ${sh}:${sa} ${ev.team_away}`);
      }
    }

    for (const exp of db.express_bets || []) {
      if (exp.status !== "pending") continue;
      let touched = false;
      for (const leg of exp.legs || []) {
        if (leg.event_id === ev.id && leg.status === "pending") {
          leg.status = evaluateOutcome(leg.market, leg.selection, sh, sa, ev);
          touched = true;
        }
      }
      if (!touched) continue;

      if (exp.legs.some((l) => l.status === "lost")) {
        exp.status = "lost";
        exp.payout = 0;
        count += 1;
      } else if (!exp.legs.some((l) => l.status === "pending")) {
        const wonLegs = exp.legs.filter((l) => l.status === "won");
        count += 1;
        if (wonLegs.length === 0) {
          exp.status = "refunded";
          exp.payout = exp.stake;
          db.user.balance += exp.payout;
          addTx(db, "bet_refund", exp.payout, `Возврат экспресса #${exp.id}`);
        } else {
          const effOdds = Number(wonLegs.reduce((acc, l) => acc * l.odds, 1).toFixed(2));
          exp.status = "won";
          exp.payout = Math.round(exp.stake * effOdds);
          db.user.balance += exp.payout;
          db.user.total_won += exp.payout;
          addTx(db, "bet_win", exp.payout, `Выигрыш экспресса #${exp.id} (${exp.legs.length} соб. @ ×${effOdds.toFixed(2)})`);
        }
      }
    }
    return count;
  }

  async function syncRealEvents(force = false) {
    const nowMs = Date.now();
    const db = loadDb();
    if (!force && db.events.length > 0 && nowMs - lastSyncAt < SYNC_TTL_MS) {
      return { skipped: true, total: db.events.length, settled_bets_count: 0 };
    }

    const specs = buildFeedSpecs();
    const fetchedMap = new Map();

    await Promise.allSettled([
      ...specs.map(async ([sport, league, url]) => {
        const resp = await fetch(url);
        if (!resp.ok) return;
        const json = await resp.json();
        const parsed = parseEspnScoreboard(json, sport, league);
        for (const ev of parsed) {
          const prev = fetchedMap.get(ev.external_id);
          if (!prev || (ev.odds_home !== 1.9 && ev.odds_away !== 1.9)) {
            fetchedMap.set(ev.external_id, ev);
          }
        }
      }),
      fetchKhlEvents().then((khlList) => {
        for (const ev of khlList) {
          fetchedMap.set(ev.external_id, ev);
        }
      }),
    ]);

    if (fetchedMap.size === 0) {
      return { skipped: false, total: db.events.length, settled_bets_count: 0 };
    }

    const freshDb = loadDb();
    let inserted = 0;
    let updated = 0;
    let settledCount = 0;

    for (const item of fetchedMap.values()) {
      const existing = freshDb.events.find((e) => e.external_id === item.external_id);
      if (!existing) {
        freshDb.events.push({ ...item, id: nextId(freshDb) });
        inserted += 1;
        continue;
      }

      const wasFinished = existing.status === "finished";
      existing.league = item.league;
      existing.team_home = item.team_home;
      existing.team_away = item.team_away;
      existing.home_logo = item.home_logo || existing.home_logo;
      existing.away_logo = item.away_logo || existing.away_logo;
      existing.home_color = item.home_color || existing.home_color;
      existing.away_color = item.away_color || existing.away_color;
      existing.home_record = item.home_record || existing.home_record;
      existing.away_record = item.away_record || existing.away_record;
      existing.start_time = item.start_time;
      existing.score_home = item.score_home;
      existing.score_away = item.score_away;
      existing.match_clock = item.match_clock;
      existing.status = item.status;

      if (item.odds_home !== 1.9) existing.odds_home = item.odds_home;
      if (item.odds_away !== 1.9) existing.odds_away = item.odds_away;
      if (item.odds_draw != null) existing.odds_draw = item.odds_draw;
      if (item.total_line != null) existing.total_line = item.total_line;
      if (item.odds_over != null) existing.odds_over = item.odds_over;
      if (item.odds_under != null) existing.odds_under = item.odds_under;
      if (item.spread_home != null) existing.spread_home = item.spread_home;
      if (item.odds_spread_home != null) existing.odds_spread_home = item.odds_spread_home;
      if (item.spread_away != null) existing.spread_away = item.spread_away;
      if (item.odds_spread_away != null) existing.odds_spread_away = item.odds_spread_away;

      if (!wasFinished && item.status === "finished") {
        settledCount += settleEventBetsInDb(freshDb, existing, item.score_home, item.score_away);
      }
      updated += 1;
    }

    saveDb(freshDb);
    lastSyncAt = Date.now();
    return { skipped: false, inserted, updated, total: fetchedMap.size, settled_bets_count: settledCount };
  }

  async function handle(path, options = {}) {
    const method = (options.method || "GET").toUpperCase();
    const url = new URL(path, "https://static.local");
    const pathname = url.pathname;
    const body = options.body ? JSON.parse(options.body) : {};
    const db = loadDb();
    const nowIso = new Date().toISOString();

    if (pathname === "/api/me" && method === "GET") {
      const dailyCd = cooldownRemaining(db.user.last_daily_bonus);
      const freeCd = cooldownRemaining(db.user.last_free_case);
      return {
        ...db.user,
        can_claim_daily: dailyCd === 0,
        daily_cooldown_seconds: dailyCd,
        can_open_free_case: freeCd === 0,
        free_case_cooldown_seconds: freeCd,
        demo_mode: true,
        daily_bonus_amount: DAILY_BONUS,
        referral_bonus_amount: REFERRAL_BONUS,
        bot_username: "Casinoisshitbot",
        is_https_webapp: true,
      };
    }

    if (pathname === "/api/live-drops" && method === "GET") {
      return { drops: db.live_drops.slice(0, 20) };
    }

    if (pathname === "/api/cases" && method === "GET") {
      return { cases: CASES_DEF };
    }

    const openMatch = pathname.match(/^\/api\/cases\/(\d+)\/open$/);
    if (openMatch && method === "POST") {
      const cid = Number(openMatch[1]);
      const c = CASES_DEF.find((x) => x.id === cid);
      if (!c) throw new Error("Кейс не найден");

      if (c.is_free_daily) {
        const cd = cooldownRemaining(db.user.last_free_case);
        if (cd > 0) throw new Error("Бесплатный кейс уже открыт. Попробуйте позже.");
        db.user.last_free_case = nowIso;
      } else {
        if (db.user.balance < c.price_stars) {
          throw new Error(`Недостаточно звёзд. Нужно ${c.price_stars} ⭐, у вас ${db.user.balance} ⭐`);
        }
        db.user.balance -= c.price_stars;
        db.user.total_wagered += c.price_stars;
        addTx(db, "case_open", -c.price_stars, `Открытие кейса «${c.name}»`);
      }

      const won = weightedPick(c.items);
      const invId = nextId(db);
      const invItem = {
        id: invId,
        gift_id: won.id,
        case_id: c.id,
        case_name: c.name,
        name: won.name,
        emoji: won.emoji,
        rarity: won.rarity,
        price_stars: won.price_stars,
        description: won.description,
        accent_color: won.accent_color,
        status: "owned",
        acquired_at: nowIso,
      };
      db.inventory.unshift(invItem);
      db.user.total_won += won.price_stars;

      const disp = db.user.username ? `@${db.user.username}` : db.user.first_name;
      db.live_drops.unshift({
        id: nextId(db),
        username_display: disp,
        case_name: c.name,
        gift_id: won.id,
        gift_name: won.name,
        gift_emoji: won.emoji,
        gift_rarity: won.rarity,
        gift_price: won.price_stars,
        created_at: nowIso,
      });
      db.live_drops = db.live_drops.slice(0, 30);

      const strip = [];
      for (let i = 0; i < STRIP_LENGTH; i++) {
        strip.push(i === WIN_INDEX ? won : weightedPick(c.items));
      }

      saveDb(db);
      return {
        case: { id: c.id, name: c.name, price_stars: c.price_stars, is_free_daily: c.is_free_daily },
        won_gift: won,
        inventory_item: invItem,
        new_balance: db.user.balance,
        strip,
        win_index: WIN_INDEX,
      };
    }

    if (pathname === "/api/inventory" && method === "GET") {
      const items = db.inventory.filter((i) => i.status !== "sold");
      const ownedItems = items.filter((i) => i.status === "owned");
      return {
        items,
        withdrawals: db.withdrawals,
        owned_count: ownedItems.length,
        total_owned_value: ownedItems.reduce((s, i) => s + i.price_stars, 0),
      };
    }

    if (pathname === "/api/inventory/sell-bulk" && method === "POST") {
      const sellAll = Boolean(body.sell_all);
      const rawIds = Array.isArray(body.inventory_ids) ? body.inventory_ids.map(Number) : [];
      if (!sellAll && rawIds.length === 0) {
        throw new Error("Выберите хотя бы один подарок для продажи");
      }
      const idSet = new Set(rawIds);
      const targets = db.inventory.filter(
        (i) => i.status === "owned" && (sellAll || idSet.has(Number(i.id)))
      );
      if (targets.length === 0) {
        throw new Error("Нет доступных подарков для продажи");
      }
      let earned = 0;
      const soldIds = [];
      for (const item of targets) {
        item.status = "sold";
        earned += Number(item.price_stars || 0);
        soldIds.push(item.id);
      }
      db.user.balance += earned;
      const desc =
        targets.length === 1
          ? `Продажа подарка ${targets[0].emoji} ${targets[0].name}`
          : `Массовая продажа подарков (${targets.length} шт.)`;
      addTx(db, "gift_sell", earned, desc);
      saveDb(db);
      return {
        sold_ids: soldIds,
        sold_count: targets.length,
        earned,
        new_balance: db.user.balance,
        message: `Продано подарков: ${targets.length} шт. на сумму +${earned} ⭐`,
      };
    }

    const sellMatch = pathname.match(/^\/api\/inventory\/(\d+)\/sell$/);
    if (sellMatch && method === "POST") {
      const iid = Number(sellMatch[1]);
      const item = db.inventory.find((i) => i.id === iid);
      if (!item || item.status !== "owned") throw new Error("Нельзя продать этот подарок");
      item.status = "sold";
      db.user.balance += item.price_stars;
      addTx(db, "gift_sell", item.price_stars, `Продажа подарка ${item.emoji} ${item.name}`);
      saveDb(db);
      return {
        sold_id: iid,
        earned: item.price_stars,
        new_balance: db.user.balance,
        message: `Подарок ${item.emoji} ${item.name} продан за +${item.price_stars} ⭐`,
      };
    }

    const wdMatch = pathname.match(/^\/api\/inventory\/(\d+)\/withdraw$/);
    if (wdMatch && method === "POST") {
      const iid = Number(wdMatch[1]);
      const cleanTarget = String(body.target_username || "").trim().replace(/^@/, "");
      if (!/^[a-zA-Z0-9_]{3,32}$/.test(cleanTarget)) {
        throw new Error("Укажите корректный Telegram @username");
      }
      const item = db.inventory.find((i) => i.id === iid);
      if (!item || item.status !== "owned") throw new Error("Подарок недоступен для вывода");
      item.status = "withdraw_pending";
      const wid = nextId(db);
      const wd = {
        id: wid,
        inventory_id: iid,
        gift_id: item.gift_id,
        gift_name: item.name,
        gift_emoji: item.emoji,
        gift_rarity: item.rarity,
        gift_price: item.price_stars,
        target_username: `@${cleanTarget}`,
        user_tg_id: db.user.tg_id,
        status: "pending",
        created_at: nowIso,
      };
      db.withdrawals.unshift(wd);
      saveDb(db);
      return {
        withdrawal: wd,
        message: `Заявка #${wid} на вывод ${item.emoji} ${item.name} для @${cleanTarget} создана!`,
      };
    }

    if (pathname === "/api/sports/events" && method === "GET") {
      await syncRealEvents(false);
      const freshDb = loadDb();
      const sport = url.searchParams.get("sport");
      const statusF = url.searchParams.get("status");
      let list = [...freshDb.events];
      if (sport && sport !== "all") list = list.filter((e) => e.sport === sport);
      if (statusF && statusF !== "all") list = list.filter((e) => e.status === statusF);

      const order = { live: 0, upcoming: 1, finished: 2 };
      list.sort((a, b) => {
        const oa = order[a.status] ?? 9;
        const ob = order[b.status] ?? 9;
        if (oa !== ob) return oa - ob;
        if (a.status === "finished") return String(b.start_time).localeCompare(String(a.start_time));
        return String(a.start_time).localeCompare(String(b.start_time));
      });
      return { events: list.map((e) => ({ ...e, markets_count: countEventOutcomes(e) })) };
    }

    const marketsMatch = pathname.match(/^\/api\/sports\/events\/(\d+)\/markets$/);
    if (marketsMatch && method === "GET") {
      const eid = Number(marketsMatch[1]);
      const ev = db.events.find((e) => e.id === eid);
      if (!ev) throw new Error("Спортивное событие не найдено");
      const markets = buildEventMarkets(ev);
      const totalOutcomes = markets.reduce((s, g) => s + g.items.length, 0);
      return { event: ev, markets, total_outcomes: totalOutcomes };
    }

    if (pathname === "/api/sports/refresh" && method === "POST") {
      const res = await syncRealEvents(true);
      return {
        ...res,
        message: `Линия обновлена (${res.total} матчей)`,
      };
    }

    if (pathname === "/api/sports/bets" && method === "POST") {
      const stake = Number(body.stake || 0);
      if (stake < 10) throw new Error("Минимальная ставка — 10 ⭐");
      const ev = db.events.find((e) => e.id === Number(body.event_id));
      if (!ev) throw new Error("Матч не найден");
      if (ev.status !== "upcoming" && ev.status !== "live") throw new Error("Приём ставок закрыт");

      const { odds, label } = resolveSelection(ev, body.market, body.selection);
      if (db.user.balance < stake) throw new Error(`Недостаточно звёзд. Баланс: ${db.user.balance} ⭐`);

      db.user.balance -= stake;
      db.user.total_wagered += stake;
      const pot = Math.round(stake * odds);
      const bet = {
        id: nextId(db),
        bet_type: "single",
        event_id: ev.id,
        sport: ev.sport,
        sport_label: ev.sport_label,
        league: ev.league,
        team_home: ev.team_home,
        team_away: ev.team_away,
        home_logo: ev.home_logo || "",
        away_logo: ev.away_logo || "",
        home_color: ev.home_color || "",
        away_color: ev.away_color || "",
        score_home: ev.score_home,
        score_away: ev.score_away,
        event_status: ev.status,
        market: body.market,
        selection: body.selection,
        selection_label: label,
        odds,
        stake,
        potential_win: pot,
        payout: 0,
        status: "pending",
        created_at: nowIso,
      };
      db.bets.unshift(bet);
      addTx(db, "bet_place", -stake, `Ставка: ${ev.team_home} — ${ev.team_away} (${label} @ ${odds.toFixed(2)})`);
      saveDb(db);
      return {
        bet,
        new_balance: db.user.balance,
        message: `Ставка ${stake} ⭐ на «${label}» принята! Возможный выигрыш: ${pot} ⭐`,
      };
    }

    if (pathname === "/api/sports/express" && method === "POST") {
      const stake = Number(body.stake || 0);
      const legsReq = Array.isArray(body.legs) ? body.legs : [];
      if (stake < 10) throw new Error("Минимальная ставка — 10 ⭐");
      if (legsReq.length < 2 || legsReq.length > 10) throw new Error("В экспрессе должно быть от 2 до 10 событий");

      const seen = new Set();
      let oddsProd = 1;
      const resolvedLegs = [];

      for (const l of legsReq) {
        const eid = Number(l.event_id);
        if (seen.has(eid)) throw new Error("В один экспресс нельзя добавить два исхода из одного матча");
        seen.add(eid);
        const ev = db.events.find((e) => e.id === eid);
        if (!ev) throw new Error("Матч не найден");
        if (ev.status !== "upcoming" && ev.status !== "live") {
          throw new Error(`Приём ставок на матч ${ev.team_home} — ${ev.team_away} закрыт`);
        }
        const { odds, label } = resolveSelection(ev, l.market, l.selection);
        oddsProd *= odds;
        resolvedLegs.push({
          event_id: ev.id,
          sport: ev.sport,
          sport_label: ev.sport_label,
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
      if (db.user.balance < stake) throw new Error(`Недостаточно звёзд. Баланс: ${db.user.balance} ⭐`);

      db.user.balance -= stake;
      db.user.total_wagered += stake;
      const exp = {
        id: nextId(db),
        bet_type: "express",
        total_odds: totalOdds,
        stake,
        potential_win: pot,
        payout: 0,
        status: "pending",
        legs: resolvedLegs,
        created_at: nowIso,
      };
      db.express_bets = db.express_bets || [];
      db.express_bets.unshift(exp);
      addTx(db, "bet_place", -stake, `Экспресс (${resolvedLegs.length} соб. @ ×${totalOdds.toFixed(2)})`);
      saveDb(db);
      return {
        express: exp,
        new_balance: db.user.balance,
        message: `Экспресс (${resolvedLegs.length} соб. @ ×${totalOdds.toFixed(2)}) на ${stake} ⭐ принят! Возможный выигрыш: ${pot} ⭐`,
      };
    }

    if (pathname === "/api/sports/bets" && method === "GET") {
      const singles = db.bets.map((b) => {
        const ev = db.events.find((e) => e.id === b.event_id);
        return {
          ...b,
          bet_type: "single",
          score_home: ev ? ev.score_home : b.score_home,
          score_away: ev ? ev.score_away : b.score_away,
          event_status: ev ? ev.status : b.event_status,
          home_logo: (ev && ev.home_logo) || b.home_logo || "",
          away_logo: (ev && ev.away_logo) || b.away_logo || "",
        };
      });
      const expresses = (db.express_bets || []).map((exp) => ({
        ...exp,
        bet_type: "express",
        legs: (exp.legs || []).map((l) => {
          const ev = db.events.find((e) => e.id === l.event_id);
          return ev
            ? {
                ...l,
                score_home: ev.score_home,
                score_away: ev.score_away,
                event_status: ev.status,
                home_logo: ev.home_logo || l.home_logo || "",
                away_logo: ev.away_logo || l.away_logo || "",
              }
            : l;
        }),
      }));
      const combined = [...singles, ...expresses];
      combined.sort((a, b) => {
        const pa = a.status === "pending" ? 0 : 1;
        const pb = b.status === "pending" ? 0 : 1;
        if (pa !== pb) return pa - pb;
        return String(b.created_at || "").localeCompare(String(a.created_at || ""));
      });
      return { bets: combined };
    }

    if (pathname === "/api/bonus/daily" && method === "POST") {
      if (cooldownRemaining(db.user.last_daily_bonus) > 0) {
        throw new Error("Ежедневный бонус уже получен сегодня");
      }
      db.user.last_daily_bonus = nowIso;
      db.user.balance += DAILY_BONUS;
      addTx(db, "daily_bonus", DAILY_BONUS, "Ежедневный бонус");
      saveDb(db);
      return { reward: DAILY_BONUS, new_balance: db.user.balance, message: `Начислено +${DAILY_BONUS} ⭐ ежедневного бонуса!` };
    }

    if (pathname === "/api/bonus/faucet" && method === "POST") {
      db.user.balance += 500;
      addTx(db, "faucet", 500, "Виртуальное пополнение баланса");
      saveDb(db);
      return { added: 500, new_balance: db.user.balance, message: "Баланс пополнен на +500 ⭐ (виртуальная валюта)" };
    }

    if (pathname === "/api/promo/redeem" && method === "POST") {
      const code = String(body.code || "").trim().toUpperCase();
      const promo = db.promocodes[code];
      if (!promo || !promo.active) throw new Error("Промокод не найден или неактивен");
      if (db.redeemed_promos.includes(code)) throw new Error("Вы уже активировали этот промокод");
      db.redeemed_promos.push(code);
      db.user.balance += promo.reward;
      addTx(db, "promo", promo.reward, `Промокод ${code}`);
      saveDb(db);
      return { code, reward: promo.reward, new_balance: db.user.balance, message: `Промокод ${code} активирован! +${promo.reward} ⭐` };
    }

    if (pathname === "/api/transactions" && method === "GET") {
      return { transactions: db.transactions };
    }

    if (pathname.startsWith("/api/admin/")) {
      if (!db.user.is_admin) throw new Error("Требуются права администратора");
    }

    if (pathname === "/api/admin/withdrawals" && method === "GET") {
      return { withdrawals: db.withdrawals };
    }

    if (pathname === "/api/admin/give" && method === "POST") {
      const tgId = Number(body.tg_id || db.user.tg_id);
      const amount = Math.trunc(Number(body.amount || 0));
      if (!Number.isFinite(amount) || amount === 0) throw new Error("Укажите ненулевую сумму ⭐");
      if (Math.abs(amount) > 1000000) throw new Error("Максимум 1 000 000 ⭐ за один раз");
      if (tgId !== Number(db.user.tg_id)) {
        throw new Error(
          `В автономном режиме GitHub Pages можно изменять только свой баланс (ID ${db.user.tg_id}). Для других игроков запустите Python-бот.`
        );
      }
      db.user.balance = Math.max(0, db.user.balance + amount);
      addTx(db, "admin_adjust", amount, "Начисление администратором");
      saveDb(db);
      const signStr = amount >= 0 ? `+${amount}` : String(amount);
      return {
        tg_id: tgId,
        delta: amount,
        new_balance: db.user.balance,
        message: `Пользователю ${tgId} начислено ${signStr} ⭐. Баланс: ${db.user.balance} ⭐`,
      };
    }

    if (pathname === "/api/admin/promos" && method === "POST") {
      const code = String(body.code || "").trim().toUpperCase();
      const rewardStars = Math.trunc(Number(body.reward_stars || 0));
      const maxUses = Math.trunc(Number(body.max_uses || 100));
      if (code.length < 2 || code.length > 32) throw new Error("Код промокода от 2 до 32 символов");
      if (!Number.isFinite(rewardStars) || rewardStars < 1 || rewardStars > 1000000) {
        throw new Error("Укажите награду от 1 до 1 000 000 ⭐");
      }
      db.promocodes = db.promocodes || {};
      db.promocodes[code] = { reward: rewardStars, active: true };
      db.redeemed_promos = (db.redeemed_promos || []).filter((c) => c !== code);
      saveDb(db);
      return {
        code,
        reward_stars: rewardStars,
        max_uses: maxUses,
        message: `Промокод ${code} на ${rewardStars} ⭐ создан`,
      };
    }

    const admWdMatch = pathname.match(/^\/api\/admin\/withdrawals\/(\d+)\/(approve|reject)$/);
    if (admWdMatch && method === "POST") {
      const wid = Number(admWdMatch[1]);
      const approve = admWdMatch[2] === "approve";
      const w = db.withdrawals.find((x) => x.id === wid);
      if (!w || w.status !== "pending") throw new Error("Заявка не найдена или уже обработана");
      w.status = approve ? "approved" : "rejected";
      const inv = db.inventory.find((i) => i.id === w.inventory_id);
      if (inv) inv.status = approve ? "withdrawn" : "owned";
      saveDb(db);
      return {
        id: wid,
        status: w.status,
        message: approve ? `Заявка #${wid} одобрена` : `Заявка #${wid} отклонена, подарок возвращён`,
      };
    }

    throw new Error(`Неизвестный метод: ${method} ${pathname}`);
  }

  window.GiftZonaStaticBackend = { handle, americanToDecimal, parseEspnScoreboard };
})();
