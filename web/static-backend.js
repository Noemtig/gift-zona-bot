(() => {
  const STORAGE_KEY = "gift_zona_static_v1";
  const STARTING_BALANCE = 1000;
  const DAILY_BONUS = 250;
  const REFERRAL_BONUS = 150;
  const WIN_INDEX = 36;
  const STRIP_LENGTH = 45;

  const SPORT_LABELS = {
    hockey: "🏒 Хоккей",
    football: "⚽ Футбол",
    esports: "🎮 Киберспорт",
    basketball: "🏀 Баскетбол",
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
    { id: 14, slug: "golden-star", name: "Звезда VIP", emoji: "🌟", rarity: "legendary", price_stars: 1100, description: "Сияющий символ клуба Gift Zona.", accent_color: "#f59e0b" },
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
    const tgUser = window.Telegram && window.Telegram.WebApp && window.Telegram.WebApp.initDataUnsafe
      ? window.Telegram.WebApp.initDataUnsafe.user
      : null;

    const user = {
      id: 1,
      tg_id: tgUser && tgUser.id ? tgUser.id : 100001,
      username: tgUser && tgUser.username ? tgUser.username : "demo_player",
      first_name: tgUser && tgUser.first_name ? tgUser.first_name : "Demo Player",
      balance: STARTING_BALANCE,
      total_wagered: 0,
      total_won: 0,
      last_daily_bonus: null,
      last_free_case: null,
      is_admin: true,
      referrals_count: 0,
    };

    const events = [
      { id: 1, sport: "hockey", league: "КХЛ • Плей-офф", team_home: "СКА", team_away: "ЦСКА", home_emoji: "🔵", away_emoji: "🔴", status: "live", score_home: 2, score_away: 1, match_clock: "2-й период • 34'", odds_home: 1.85, odds_draw: 4.10, odds_away: 3.25, odds_over: 1.92, odds_under: 1.88, total_line: 4.5 },
      { id: 2, sport: "hockey", league: "КХЛ • Восток", team_home: "Металлург Мг", team_away: "Авангард", home_emoji: "🦊", away_emoji: "🦅", status: "live", score_home: 1, score_away: 1, match_clock: "1-й период • 18'", odds_home: 2.15, odds_draw: 3.90, odds_away: 2.75, odds_over: 1.95, odds_under: 1.85, total_line: 4.5 },
      { id: 3, sport: "hockey", league: "NHL", team_home: "Эдмонтон Ойлерз", team_away: "Флорида Пантерз", home_emoji: "🛢️", away_emoji: "🐆", status: "upcoming", score_home: 0, score_away: 0, match_clock: "Сегодня", odds_home: 2.05, odds_draw: 4.00, odds_away: 2.95, odds_over: 1.85, odds_under: 1.95, total_line: 5.5 },
      { id: 4, sport: "hockey", league: "NHL", team_home: "Вашингтон Кэпиталз", team_away: "Тампа-Бэй Лайтнинг", home_emoji: "🦅", away_emoji: "⚡", status: "upcoming", score_home: 0, score_away: 0, match_clock: "Сегодня", odds_home: 2.35, odds_draw: 3.95, odds_away: 2.45, odds_over: 1.90, odds_under: 1.90, total_line: 5.5 },
      { id: 5, sport: "football", league: "РПЛ • Дерби", team_home: "Зенит", team_away: "Спартак Москва", home_emoji: "🩵", away_emoji: "🟥", status: "live", score_home: 2, score_away: 1, match_clock: "58'", odds_home: 1.72, odds_draw: 3.65, odds_away: 4.50, odds_over: 1.80, odds_under: 2.00, total_line: 2.5 },
      { id: 6, sport: "football", league: "Ла Лига • Эль-Класико", team_home: "Реал Мадрид", team_away: "Барселона", home_emoji: "👑", away_emoji: "🔵", status: "live", score_home: 1, score_away: 1, match_clock: "27'", odds_home: 2.10, odds_draw: 3.55, odds_away: 3.15, odds_over: 1.72, odds_under: 2.10, total_line: 2.5 },
      { id: 7, sport: "football", league: "АПЛ", team_home: "Арсенал", team_away: "Ливерпуль", home_emoji: "🔴", away_emoji: "🦅", status: "upcoming", score_home: 0, score_away: 0, match_clock: "Сегодня", odds_home: 2.25, odds_draw: 3.40, odds_away: 2.95, odds_over: 1.78, odds_under: 2.02, total_line: 2.5 },
      { id: 8, sport: "football", league: "Лига Чемпионов", team_home: "Бавария", team_away: "ПСЖ", home_emoji: "🛡️", away_emoji: "🗼", status: "upcoming", score_home: 0, score_away: 0, match_clock: "Вечер", odds_home: 1.95, odds_draw: 3.70, odds_away: 3.50, odds_over: 1.68, odds_under: 2.18, total_line: 2.5 },
      { id: 9, sport: "esports", league: "CS2 • Major", team_home: "Team Spirit", team_away: "NAVI", home_emoji: "🐉", away_emoji: "💛", status: "live", score_home: 1, score_away: 0, match_clock: "Карта 2 • BO3", odds_home: 1.62, odds_draw: null, odds_away: 2.25, odds_over: 2.05, odds_under: 1.75, total_line: 2.5 },
      { id: 10, sport: "esports", league: "Dota 2 • DreamLeague", team_home: "BetBoom Team", team_away: "Team Liquid", home_emoji: "💣", away_emoji: "🐴", status: "upcoming", score_home: 0, score_away: 0, match_clock: "BO3", odds_home: 1.95, odds_draw: null, odds_away: 1.82, odds_over: 1.95, odds_under: 1.85, total_line: 2.5 },
      { id: 11, sport: "basketball", league: "Единая Лига ВТБ", team_home: "ЦСКА", team_away: "УНИКС", home_emoji: "🏀", away_emoji: "💚", status: "live", score_home: 48, score_away: 44, match_clock: "3-я четв.", odds_home: 1.68, odds_draw: null, odds_away: 2.15, odds_over: 1.88, odds_under: 1.92, total_line: 162.5 },
      { id: 12, sport: "basketball", league: "NBA", team_home: "Лос-Анджелес Лейкерс", team_away: "Бостон Селтикс", home_emoji: "💜", away_emoji: "☘️", status: "upcoming", score_home: 0, score_away: 0, match_clock: "Ночь", odds_home: 2.30, odds_draw: null, odds_away: 1.62, odds_over: 1.90, odds_under: 1.90, total_line: 224.5 },
    ].map((e) => ({ ...e, sport_label: SPORT_LABELS[e.sport] || e.sport }));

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
      seq: 100,
      user,
      inventory: [],
      withdrawals: [],
      live_drops: starterDrops.reverse(),
      events,
      bets: [],
      redeemed_promos: [],
      promocodes: {
        GIFTZONA: { reward: 300, active: true },
        HOCKEY: { reward: 250, active: true },
        START500: { reward: 500, active: true },
      },
      transactions: [
        { id: 1, type: "welcome", amount: STARTING_BALANCE, description: "Стартовый баланс Gift Zona (GitHub Pages Demo)", created_at: new Date(now).toISOString() },
      ],
    };
  }

  function loadDb() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) return JSON.parse(raw);
    } catch (_) {}
    const fresh = initialDb();
    saveDb(fresh);
    return fresh;
  }

  function saveDb(db) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
    } catch (_) {}
  }

  function nextId(db) {
    db.seq = (db.seq || 100) + 1;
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

  function generateRealisticScore(ev) {
    const curH = ev.score_home || 0;
    const curA = ev.score_away || 0;
    const wH = 1 / Math.max(1.05, ev.odds_home);
    const wA = 1 / Math.max(1.05, ev.odds_away);
    const wD = ev.odds_draw ? 1 / ev.odds_draw : 0;
    const total = wH + wA + wD;
    let roll = Math.random() * total;
    let winner = "home";
    if (roll < wH) winner = "home";
    else if (roll < wH + wA) winner = "away";
    else winner = "draw";

    if (ev.sport === "esports") {
      if (winner === "home") return [2, Math.min(1, Math.max(curA, Math.random() < 0.5 ? 0 : 1))];
      return [Math.min(1, Math.max(curH, Math.random() < 0.5 ? 0 : 1)), 2];
    }
    if (ev.sport === "basketball") {
      let sh = Math.max(curH + 20, 78 + Math.floor(Math.random() * 30));
      let sa = Math.max(curA + 20, 78 + Math.floor(Math.random() * 30));
      if (winner === "home" && sh <= sa) sh = sa + 4;
      else if (winner === "away" && sa <= sh) sa = sh + 4;
      else if (sh === sa) sh += 3;
      return [sh, sa];
    }
    let sh = curH + Math.floor(Math.random() * (ev.sport === "hockey" ? 4 : 3));
    let sa = curA + Math.floor(Math.random() * (ev.sport === "hockey" ? 4 : 3));
    if (winner === "home" && sh <= sa) sh = sa + 1;
    else if (winner === "away" && sa <= sh) sa = sh + 1;
    else if (winner === "draw") sh = sa = Math.max(sh, sa, ev.sport === "hockey" ? 1 : 0);
    return [sh, sa];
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
        bot_username: "gift_zona_demo_bot",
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
      const sport = url.searchParams.get("sport");
      const statusF = url.searchParams.get("status");
      let list = [...db.events];
      if (sport && sport !== "all") list = list.filter((e) => e.sport === sport);
      if (statusF && statusF !== "all") list = list.filter((e) => e.status === statusF);
      const order = { live: 0, upcoming: 1, finished: 2 };
      list.sort((a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9) || b.id - a.id);
      return { events: list };
    }

    if (pathname === "/api/sports/bets" && method === "POST") {
      const stake = Number(body.stake || 0);
      if (stake < 10) throw new Error("Минимальная ставка — 10 ⭐");
      const ev = db.events.find((e) => e.id === Number(body.event_id));
      if (!ev) throw new Error("Матч не найден");
      if (ev.status !== "upcoming" && ev.status !== "live") throw new Error("Приём ставок закрыт");

      let odds = null;
      let label = "";
      if (body.market === "1X2") {
        if (body.selection === "home") { odds = ev.odds_home; label = `П1 (${ev.team_home})`; }
        if (body.selection === "draw") { odds = ev.odds_draw; label = "Ничья (Х)"; }
        if (body.selection === "away") { odds = ev.odds_away; label = `П2 (${ev.team_away})`; }
      } else if (body.market === "TOTAL") {
        if (body.selection === "over") { odds = ev.odds_over; label = `ТБ ${ev.total_line}`; }
        if (body.selection === "under") { odds = ev.odds_under; label = `ТМ ${ev.total_line}`; }
      }
      if (!odds) throw new Error("Выбранный исход недоступен");
      if (db.user.balance < stake) throw new Error(`Недостаточно звёзд. Баланс: ${db.user.balance} ⭐`);

      db.user.balance -= stake;
      db.user.total_wagered += stake;
      const pot = Math.round(stake * odds);
      const bet = {
        id: nextId(db),
        event_id: ev.id,
        sport: ev.sport,
        sport_label: ev.sport_label,
        league: ev.league,
        team_home: ev.team_home,
        team_away: ev.team_away,
        home_emoji: ev.home_emoji,
        away_emoji: ev.away_emoji,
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

    if (pathname === "/api/sports/bets" && method === "GET") {
      const enriched = db.bets.map((b) => {
        const ev = db.events.find((e) => e.id === b.event_id);
        return ev
          ? { ...b, score_home: ev.score_home, score_away: ev.score_away, event_status: ev.status }
          : b;
      });
      return { bets: enriched };
    }

    const simMatch = pathname.match(/^\/api\/sports\/events\/(\d+)\/simulate$/);
    if (simMatch && method === "POST") {
      const eid = Number(simMatch[1]);
      const ev = db.events.find((e) => e.id === eid);
      if (!ev) throw new Error("Событие не найдено");
      if (ev.status === "finished") throw new Error("Матч уже завершён");

      const [sh, sa] = generateRealisticScore(ev);
      ev.status = "finished";
      ev.score_home = sh;
      ev.score_away = sa;
      ev.match_clock = "Завершён";

      const total = sh + sa;
      let count = 0;
      for (const b of db.bets) {
        if (b.event_id !== eid || b.status !== "pending") continue;
        count += 1;
        let outcome = "lost";
        if (b.market === "1X2") {
          if (b.selection === "home" && sh > sa) outcome = "won";
          else if (b.selection === "draw" && sh === sa) outcome = "won";
          else if (b.selection === "away" && sh < sa) outcome = "won";
        } else if (b.market === "TOTAL" && ev.total_line != null) {
          if (total === ev.total_line) outcome = "refunded";
          else if (b.selection === "over" && total > ev.total_line) outcome = "won";
          else if (b.selection === "under" && total < ev.total_line) outcome = "won";
        }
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
      saveDb(db);
      return {
        event: ev,
        settled_bets_count: count,
        message: `Матч ${ev.team_home} — ${ev.team_away} завершён со счётом ${sh}:${sa}`,
      };
    }

    if (pathname === "/api/sports/seed-round" && method === "POST") {
      const pool = [
        { sport: "hockey", league: "КХЛ", team_home: "Ак Барс", team_away: "Салават Юлаев", home_emoji: "🐆", away_emoji: "💚", status: "live", score_home: 1, score_away: 0, match_clock: "1-й период • 15'", odds_home: 2.05, odds_draw: 3.85, odds_away: 2.95, odds_over: 1.90, odds_under: 1.90, total_line: 4.5 },
        { sport: "football", league: "РПЛ", team_home: "Динамо Москва", team_away: "Локомотив", home_emoji: "🔵", away_emoji: "🚂", status: "live", score_home: 1, score_away: 1, match_clock: "42'", odds_home: 2.20, odds_draw: 3.35, odds_away: 3.10, odds_over: 1.85, odds_under: 1.95, total_line: 2.5 },
        { sport: "esports", league: "CS2 • IEM", team_home: "FaZe Clan", team_away: "G2 Esports", home_emoji: "🔴", away_emoji: "🥷", status: "live", score_home: 1, score_away: 1, match_clock: "Карта 3 • BO3", odds_home: 1.88, odds_draw: null, odds_away: 1.88, odds_over: 1.75, odds_under: 2.05, total_line: 2.5 },
        { sport: "basketball", league: "NBA", team_home: "Денвер Наггетс", team_away: "Голден Стэйт", home_emoji: "⛏️", away_emoji: "🌉", status: "upcoming", score_home: 0, score_away: 0, match_clock: "Ночь", odds_home: 1.74, odds_draw: null, odds_away: 2.10, odds_over: 1.92, odds_under: 1.88, total_line: 228.5 },
      ];
      pool.forEach((ev) => {
        db.events.unshift({ ...ev, id: nextId(db), sport_label: SPORT_LABELS[ev.sport] });
      });
      saveDb(db);
      return { added: pool.length, message: `Добавлено ${pool.length} новых матчей в линию!` };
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

    if (pathname === "/api/admin/withdrawals" && method === "GET") {
      return { withdrawals: db.withdrawals };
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

  window.GiftZonaStaticBackend = { handle };
})();
