(() => {
  const tg = window.Telegram && window.Telegram.WebApp ? window.Telegram.WebApp : null;
  const initData = tg && tg.initData ? tg.initData : "";

  if (tg) {
    try {
      tg.ready();
      tg.expand();
      if (tg.setHeaderColor) tg.setHeaderColor("#0b0e17");
      if (tg.setBackgroundColor) tg.setBackgroundColor("#0b0e17");
    } catch (_) {}
  }

  const state = {
    me: null,
    cases: [],
    drops: [],
    lastRenderedDropIds: "",
    knownDropIds: new Set(),
    allEvents: [],
    myBets: [],
    inventory: { items: [], withdrawals: [], owned_count: 0, total_owned_value: 0 },
    transactions: [],
    adminWithdrawals: [],
    adminUsers: [],
    activeTab: "cases",
    sportsFilter: "all",
    sportsSearch: "",
    invStatusFilter: "all",
    invRarityFilter: "all",
    invSort: "newest",
    invSelectMode: false,
    invSelectedIds: new Set(),
    invSellAllConfirming: false,
    invSellAllConfirmTimer: null,
    soundEnabled: true,
    isSpinning: false,
    currentCase: null,
    lastWonInventoryId: null,
    withdrawTargetInvId: null,
    slipItems: [],
    slipExpanded: false,
    marketsModal: { event: null, markets: [], category: "all" },
  };

  // --- Audio (Web Audio API) ---
  let audioCtx = null;
  function ensureAudio() {
    if (!state.soundEnabled) return null;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function playTick() {
    const ctx = ensureAudio();
    if (!ctx) return;
    try {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(640, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(280, ctx.currentTime + 0.035);
      gain.gain.setValueAtTime(0.06, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.04);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.045);
    } catch (_) {}
  }

  function playWin() {
    const ctx = ensureAudio();
    if (!ctx) return;
    try {
      [523.25, 659.25, 783.99, 1046.5].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        const start = ctx.currentTime + idx * 0.07;
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, start);
        gain.gain.setValueAtTime(0.08, start);
        gain.gain.exponentialRampToValueAtTime(0.001, start + 0.25);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + 0.26);
      });
    } catch (_) {}
  }

  function haptic(type = "light") {
    try {
      if (tg && tg.HapticFeedback) {
        if (type === "success" || type === "error") {
          tg.HapticFeedback.notificationOccurred(type);
        } else {
          tg.HapticFeedback.impactOccurred(type);
        }
      }
    } catch (_) {}
  }

  // --- Helpers ---
  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatStars(n) {
    return Number(n || 0).toLocaleString("ru-RU");
  }

  function toast(msg, type = "info") {
    const container = document.getElementById("toast-container");
    const el = document.createElement("div");
    el.className = `toast ${type}`;
    el.textContent = msg;
    container.appendChild(el);
    setTimeout(() => {
      el.remove();
    }, 3200);
  }

  const CLOUD_API_BASE = "https://arsbet-api.arsbet-cloud.workers.dev";
  const urlParams = new URLSearchParams(window.location.search);
  const customApiBase = (urlParams.get("api") || "").trim().replace(/\/$/, "");
  const useLocalDemo = urlParams.get("demo") === "local";
  const apiBase =
    customApiBase || (window.location.hostname.endsWith("github.io") && !useLocalDemo ? CLOUD_API_BASE : "");
  const isStaticHost =
    !apiBase &&
    (useLocalDemo || window.location.protocol === "file:" || Boolean(window.__STATIC_DEMO__));

  async function api(path, options = {}) {
    if (isStaticHost && window.GiftZonaStaticBackend) {
      return await window.GiftZonaStaticBackend.handle(path, options);
    }
    const headers = { ...(options.headers || {}) };
    if (initData) {
      headers["X-Telegram-Init-Data"] = initData;
    }
    if (options.body && !headers["Content-Type"]) {
      headers["Content-Type"] = "application/json";
    }
    const targetUrl = apiBase ? `${apiBase}${path}` : path;
    const res = await fetch(targetUrl, { ...options, headers });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.detail || `Ошибка ${res.status}`);
    }
    return data;
  }

  function setBalance(val) {
    if (state.me) state.me.balance = val;
    document.getElementById("balance-value").textContent = formatStars(val);
    document.getElementById("stat-balance").textContent = `${formatStars(val)} ⭐`;
  }

  function formatCooldown(sec) {
    if (!sec || sec <= 0) return "";
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    return `${h}ч ${m}м`;
  }

  // --- Data Loaders ---
  async function loadMe() {
    state.me = await api("/api/me");
    setBalance(state.me.balance);

    const demoBadge = document.getElementById("demo-badge");
    if (state.me.demo_mode && !initData) {
      demoBadge.classList.remove("hidden");
    } else {
      demoBadge.classList.add("hidden");
    }

    const faucetBtn = document.getElementById("faucet-btn");
    if (state.me.demo_mode) {
      faucetBtn.classList.remove("hidden");
    } else {
      faucetBtn.classList.add("hidden");
    }

    renderProfile();
  }

  async function loadDrops() {
    const res = await api("/api/live-drops?limit=20");
    state.drops = res.drops || [];
    renderLiveDrops();
  }

  async function loadCases() {
    const res = await api("/api/cases");
    state.cases = res.cases || [];
    renderCases();
  }

  async function loadEvents() {
    const [evRes, betsRes] = await Promise.all([api("/api/sports/events"), api("/api/sports/bets")]);
    state.allEvents = evRes.events || [];
    state.myBets = betsRes.bets || [];
    updateSportsChipCounts();
    if (state.sportsFilter === "my_bets") {
      renderMyBets();
    } else {
      renderEvents();
    }
  }

  async function loadMyBets() {
    const res = await api("/api/sports/bets");
    state.myBets = res.bets || [];
    updateSportsChipCounts();
    if (state.sportsFilter === "my_bets") {
      renderMyBets();
    }
  }

  async function loadInventory() {
    state.inventory = await api("/api/inventory");
    renderInventory();
  }

  async function loadTransactions() {
    const res = await api("/api/transactions");
    state.transactions = res.transactions || [];
    renderTransactions();
  }

  async function loadAdminWithdrawals() {
    if (!state.me || !state.me.is_admin) return;
    const res = await api("/api/admin/withdrawals");
    state.adminWithdrawals = res.withdrawals || [];
    renderAdminWithdrawals();
  }

  async function loadAdminUsers() {
    if (!state.me || !state.me.is_admin) return;
    try {
      const res = await api("/api/admin/users");
      state.adminUsers = res.users || [];
      renderAdminUsers();
    } catch (_) {}
  }

  // --- Renderers ---
  function renderLiveDrops() {
    const track = document.getElementById("live-drops-track");
    if (!state.drops.length) {
      state.lastRenderedDropIds = "";
      track.innerHTML = `<span class="muted small">Пока нет дропов...</span>`;
      return;
    }

    const sig = state.drops.map((d) => d.id).join(",");
    if (sig === state.lastRenderedDropIds && track.querySelector(".live-drop-chip")) {
      return;
    }

    const isFirstRender = state.knownDropIds.size === 0;
    let hasNewDrops = false;

    track.innerHTML = state.drops
      .map((d) => {
        const isNew = !isFirstRender && !state.knownDropIds.has(d.id);
        if (isNew) hasNewDrops = true;
        return `
      <div class="live-drop-chip rarity-${escapeHtml(d.gift_rarity)}${isNew ? " drop-new" : ""}" data-case-name="${escapeHtml(
          d.case_name || ""
        )}" title="${escapeHtml(d.gift_name)} • Кейс «${escapeHtml(d.case_name || "")}»">
        <span class="drop-emoji">${escapeHtml(d.gift_emoji)}</span>
        <div class="drop-meta">
          <span class="drop-name">${escapeHtml(d.gift_name)}</span>
          <span class="drop-user"><span>${escapeHtml(d.username_display)}</span><span>•</span><span class="drop-user-price">${formatStars(
            d.gift_price
          )} ⭐</span></span>
        </div>
      </div>`;
      })
      .join("");

    state.lastRenderedDropIds = sig;
    state.drops.forEach((d) => state.knownDropIds.add(d.id));

    track.querySelectorAll(".live-drop-chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        if (state.isSpinning) return;
        const cname = chip.dataset.caseName;
        if (!cname) return;
        const found = state.cases.find((c) => c.name === cname);
        if (found) openCaseModal(found);
      });
    });

    if (hasNewDrops) {
      track.scrollTo({ left: 0, behavior: "smooth" });
    }
  }

  function renderCases() {
    const grid = document.getElementById("cases-grid");
    grid.innerHTML = state.cases
      .map((c) => {
        let priceLabel = `${formatStars(c.price_stars)} ⭐`;
        if (c.is_free_daily) {
          const cd = state.me ? state.me.free_case_cooldown_seconds : 0;
          priceLabel = cd > 0 ? `⏳ ${formatCooldown(cd)}` : "БЕСПЛАТНО";
        }
        return `
        <article class="case-card" data-case-id="${c.id}" style="background: ${escapeHtml(c.gradient)}">
          ${c.badge ? `<span class="case-badge">${escapeHtml(c.badge)}</span>` : ""}
          <div class="case-emoji">${escapeHtml(c.emoji)}</div>
          <div>
            <div class="case-name">${escapeHtml(c.name)}</div>
            <div class="case-sub">${escapeHtml(c.subtitle)}</div>
            <div class="case-price-btn">${escapeHtml(priceLabel)}</div>
          </div>
        </article>`;
      })
      .join("");

    grid.querySelectorAll(".case-card").forEach((el) => {
      el.addEventListener("click", () => {
        const cid = Number(el.dataset.caseId);
        const found = state.cases.find((x) => x.id === cid);
        if (found) openCaseModal(found);
      });
    });
  }

  function formatMatchDateTime(isoStr) {
    if (!isoStr) return "";
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return "";
    const now = new Date();
    const sameDay = (a, b) =>
      a.getFullYear() === b.getFullYear() &&
      a.getMonth() === b.getMonth() &&
      a.getDate() === b.getDate();
    const tom = new Date(now.getTime() + 86400000);
    const timePart = d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
    if (sameDay(d, now)) return `Сегодня, ${timePart}`;
    if (sameDay(d, tom)) return `Завтра, ${timePart}`;
    return d.toLocaleDateString("ru-RU", { day: "numeric", month: "short" }) + `, ${timePart}`;
  }

  function renderTeamEmblem(logoUrl, teamName, colorHex) {
    const clean = (teamName || "T").trim();
    const abbr = escapeHtml(
      clean
        .split(/\s+/)
        .slice(0, 2)
        .map((w) => w[0] || "")
        .join("")
        .toUpperCase()
    );
    const glow = colorHex && /^[0-9a-fA-F]{6}$/.test(colorHex)
      ? `border-color: #${colorHex}55; box-shadow: inset 0 0 14px #${colorHex}26;`
      : "";
    if (!logoUrl) {
      return `<div class="team-emblem" style="${glow}"><span class="team-fallback">${abbr}</span></div>`;
    }
    return `
      <div class="team-emblem" style="${glow}">
        <img class="team-logo-img" src="${escapeHtml(logoUrl)}" alt="" loading="lazy"
             onerror="this.style.display='none';this.nextElementSibling.style.display='block';" />
        <span class="team-fallback" style="display:none;">${abbr}</span>
      </div>`;
  }

  function updateSportsChipCounts() {
    const evs = state.allEvents || [];
    const active = evs.filter((e) => e.status !== "finished");
    const counts = {
      all: active.length,
      live: evs.filter((e) => e.status === "live").length,
      khl: active.filter((e) => e.league === "КХЛ").length,
      nhl: active.filter((e) => e.league === "NHL").length,
      football: active.filter((e) => e.sport === "football").length,
      basketball: active.filter((e) => e.sport === "basketball").length,
      nfl: active.filter((e) => e.sport === "nfl").length,
      finished: evs.filter((e) => e.status === "finished").length,
      my_bets: (state.myBets || []).filter((b) => b.status === "pending").length,
    };
    document.querySelectorAll(".chip-cnt[data-cnt]").forEach((el) => {
      const val = counts[el.dataset.cnt];
      el.textContent = val > 0 ? `(${val})` : "";
    });
  }

  function getFilteredEvents() {
    const f = state.sportsFilter;
    const q = (state.sportsSearch || "").trim().toLowerCase();
    return (state.allEvents || []).filter((ev) => {
      if (f === "live" && ev.status !== "live") return false;
      else if (f === "finished" && ev.status !== "finished") return false;
      else if (f === "all" && ev.status === "finished") return false;
      else if (f === "khl" && (ev.league !== "КХЛ" || ev.status === "finished")) return false;
      else if (f === "nhl" && (ev.league !== "NHL" || ev.status === "finished")) return false;
      else if (["hockey", "football", "basketball", "nfl"].includes(f) && (ev.sport !== f || ev.status === "finished")) {
        return false;
      }
      if (q) {
        const hay = `${ev.team_home} ${ev.team_away} ${ev.league}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function renderEvents() {
    const eventsList = document.getElementById("events-list");
    const betsSec = document.getElementById("my-bets-section");
    eventsList.classList.remove("hidden");
    betsSec.classList.add("hidden");

    const filtered = getFilteredEvents();
    if (!filtered.length) {
      eventsList.innerHTML = `<div class="card-block muted">Матчей по выбранному фильтру пока нет.</div>`;
      return;
    }

    const isSel = (eid, m, s) =>
      state.slipItems.some(
        (item) => item.eventId === eid && item.market === m && item.selection === s
      )
        ? "selected"
        : "";

    const fmtNum = (v) => {
      const n = Number(v);
      return Number.isInteger(n) ? String(n) : String(Number(n.toFixed(2)));
    };
    const fmtSpread = (v) => {
      const n = Number(v);
      return n > 0 ? `+${fmtNum(n)}` : fmtNum(n);
    };

    // Group by sport + league preserving priority order
    const groups = [];
    const groupMap = new Map();
    for (const ev of filtered) {
      const icon = (ev.sport_label || "").split(" ")[0] || "🏆";
      const key = `${ev.sport}:${ev.league}`;
      if (!groupMap.has(key)) {
        const grp = { key, title: `${icon} ${ev.league}`, items: [] };
        groupMap.set(key, grp);
        groups.push(grp);
      }
      groupMap.get(key).items.push(ev);
    }

    eventsList.innerHTML = groups
      .map((grp) => {
        const cardsHtml = grp.items
          .map((ev) => {
            const isClosed = ev.status === "finished";
            const isLive = ev.status === "live";
            const timeLabel = formatMatchDateTime(ev.start_time) || ev.match_clock || "Скоро";
            const badgeText = isLive
              ? `🔴 LIVE • ${escapeHtml(ev.match_clock)}`
              : isClosed
              ? "🏁 Завершён"
              : `🕒 ${escapeHtml(timeLabel)}`;

            const centerHtml =
              ev.status === "upcoming"
                ? `<div class="match-vs-pill">VS</div>`
                : `<div class="live-score-board ${isLive ? "live" : ""}">${ev.score_home} : ${ev.score_away}</div>`;

            const hasDraw = ev.odds_draw !== null && ev.odds_draw !== undefined;
            const colsClass = hasDraw ? "cols-3" : "cols-2";
            const hasTotal = ev.total_line !== null && ev.total_line !== undefined && ev.odds_over && ev.odds_under;
            const hasSpread =
              ev.spread_home !== null &&
              ev.spread_home !== undefined &&
              ev.odds_spread_home &&
              ev.odds_spread_away;
            const matchName = `${ev.team_home} — ${ev.team_away}`;

            return `
            <article class="pro-match-card ${isLive ? "is-live" : ""}">
              <div class="pro-match-top">
                <span class="pro-match-time">${escapeHtml(ev.odds_provider || "DraftKings")}</span>
                <span class="status-tag ${ev.status}">${badgeText}</span>
              </div>

              <div class="pro-matchup">
                <div class="pro-team">
                  ${renderTeamEmblem(ev.home_logo, ev.team_home, ev.home_color)}
                  <span class="pro-team-name">${escapeHtml(ev.team_home)}</span>
                  ${ev.home_record ? `<span class="team-record">${escapeHtml(ev.home_record)}</span>` : ""}
                </div>

                <div class="match-center-box">
                  ${centerHtml}
                </div>

                <div class="pro-team">
                  ${renderTeamEmblem(ev.away_logo, ev.team_away, ev.away_color)}
                  <span class="pro-team-name">${escapeHtml(ev.team_away)}</span>
                  ${ev.away_record ? `<span class="team-record">${escapeHtml(ev.away_record)}</span>` : ""}
                </div>
              </div>

              <div class="odds-grid ${colsClass}">
                <button type="button" class="odd-tile ${isSel(ev.id, "1X2", "home")}" ${isClosed ? "disabled" : ""}
                  data-eid="${ev.id}" data-market="1X2" data-sel="home"
                  data-league="${escapeHtml(ev.league)}"
                  data-label="П1 (${escapeHtml(ev.team_home)})" data-odds="${ev.odds_home}"
                  data-match="${escapeHtml(matchName)}">
                  <span class="odd-tile-lbl">П1</span>
                  <span class="odd-tile-val">${Number(ev.odds_home).toFixed(2)}</span>
                </button>
                ${
                  hasDraw
                    ? `<button type="button" class="odd-tile ${isSel(ev.id, "1X2", "draw")}" ${isClosed ? "disabled" : ""}
                        data-eid="${ev.id}" data-market="1X2" data-sel="draw"
                        data-league="${escapeHtml(ev.league)}"
                        data-label="Ничья (Х)" data-odds="${ev.odds_draw}"
                        data-match="${escapeHtml(matchName)}">
                        <span class="odd-tile-lbl">Х</span>
                        <span class="odd-tile-val">${Number(ev.odds_draw).toFixed(2)}</span>
                      </button>`
                    : ""
                }
                <button type="button" class="odd-tile ${isSel(ev.id, "1X2", "away")}" ${isClosed ? "disabled" : ""}
                  data-eid="${ev.id}" data-market="1X2" data-sel="away"
                  data-league="${escapeHtml(ev.league)}"
                  data-label="П2 (${escapeHtml(ev.team_away)})" data-odds="${ev.odds_away}"
                  data-match="${escapeHtml(matchName)}">
                  <span class="odd-tile-lbl">П2</span>
                  <span class="odd-tile-val">${Number(ev.odds_away).toFixed(2)}</span>
                </button>
              </div>

              ${
                hasTotal || hasSpread
                  ? `<div class="extra-markets">
                      ${
                        hasTotal
                          ? `<div class="market-row">
                              <span class="market-row-lbl">Тотал</span>
                              <button type="button" class="odd-pill-sm ${isSel(ev.id, "TOTAL", `over:${fmtNum(ev.total_line)}`)}" ${isClosed ? "disabled" : ""}
                                data-eid="${ev.id}" data-market="TOTAL" data-sel="over:${fmtNum(ev.total_line)}"
                                data-league="${escapeHtml(ev.league)}"
                                data-label="ТБ ${fmtNum(ev.total_line)}" data-odds="${ev.odds_over}"
                                data-match="${escapeHtml(matchName)}">
                                <span class="lbl">ТБ ${fmtNum(ev.total_line)}</span>
                                <span class="val">${Number(ev.odds_over).toFixed(2)}</span>
                              </button>
                              <button type="button" class="odd-pill-sm ${isSel(ev.id, "TOTAL", `under:${fmtNum(ev.total_line)}`)}" ${isClosed ? "disabled" : ""}
                                data-eid="${ev.id}" data-market="TOTAL" data-sel="under:${fmtNum(ev.total_line)}"
                                data-league="${escapeHtml(ev.league)}"
                                data-label="ТМ ${fmtNum(ev.total_line)}" data-odds="${ev.odds_under}"
                                data-match="${escapeHtml(matchName)}">
                                <span class="lbl">ТМ ${fmtNum(ev.total_line)}</span>
                                <span class="val">${Number(ev.odds_under).toFixed(2)}</span>
                              </button>
                            </div>`
                          : ""
                      }
                      ${
                        hasSpread
                          ? `<div class="market-row">
                              <span class="market-row-lbl">Фора</span>
                              <button type="button" class="odd-pill-sm ${isSel(ev.id, "SPREAD", `home:${fmtNum(ev.spread_home)}`)}" ${isClosed ? "disabled" : ""}
                                data-eid="${ev.id}" data-market="SPREAD" data-sel="home:${fmtNum(ev.spread_home)}"
                                data-league="${escapeHtml(ev.league)}"
                                data-label="Ф1 (${fmtSpread(ev.spread_home)})" data-odds="${ev.odds_spread_home}"
                                data-match="${escapeHtml(matchName)}">
                                <span class="lbl">Ф1 (${fmtSpread(ev.spread_home)})</span>
                                <span class="val">${Number(ev.odds_spread_home).toFixed(2)}</span>
                              </button>
                              <button type="button" class="odd-pill-sm ${isSel(ev.id, "SPREAD", `away:${fmtNum(ev.spread_away)}`)}" ${isClosed ? "disabled" : ""}
                                data-eid="${ev.id}" data-market="SPREAD" data-sel="away:${fmtNum(ev.spread_away)}"
                                data-league="${escapeHtml(ev.league)}"
                                data-label="Ф2 (${fmtSpread(ev.spread_away)})" data-odds="${ev.odds_spread_away}"
                                data-match="${escapeHtml(matchName)}">
                                <span class="lbl">Ф2 (${fmtSpread(ev.spread_away)})</span>
                                <span class="val">${Number(ev.odds_spread_away).toFixed(2)}</span>
                              </button>
                            </div>`
                          : ""
                      }
                    </div>`
                  : ""
              }
              ${
                !isClosed
                  ? `<button type="button" class="more-markets-btn" data-open-markets="${ev.id}">
                      <span>📊 Все рынки (Двойной шанс, ОЗ, ИТ, Счёт)</span>
                      <span>+${ev.markets_count || 20} ›</span>
                    </button>`
                  : ""
              }
            </article>`;
          })
          .join("");

        return `
          <div class="league-group">
            <div class="league-header">
              <span class="league-header-title">${escapeHtml(grp.title)}</span>
              <span class="league-count">${grp.items.length}</span>
            </div>
            ${cardsHtml}
          </div>`;
      })
      .join("");

    eventsList.querySelectorAll(".odd-tile, .odd-pill-sm").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (btn.disabled) return;
        toggleSlipSelection({
          eventId: Number(btn.dataset.eid),
          market: btn.dataset.market,
          selection: btn.dataset.sel,
          label: btn.dataset.label,
          odds: Number(btn.dataset.odds),
          match: btn.dataset.match,
          league: btn.dataset.league,
        });
      });
    });

    eventsList.querySelectorAll("[data-open-markets]").forEach((btn) => {
      btn.addEventListener("click", () => openEventMarketsModal(Number(btn.dataset.openMarkets)));
    });
  }

  // --- All Event Markets Modal ---
  async function openEventMarketsModal(eventId) {
    const modal = document.getElementById("markets-modal");
    const bodyEl = document.getElementById("markets-modal-body");
    const heroEl = document.getElementById("markets-modal-hero");
    bodyEl.innerHTML = `<div class="card-block muted">Загрузка росписи...</div>`;
    heroEl.innerHTML = "";
    modal.classList.remove("hidden");

    try {
      const res = await api(`/api/sports/events/${eventId}/markets`);
      state.marketsModal = {
        event: res.event,
        markets: res.markets || [],
        category: "all",
      };
      document.querySelectorAll("#markets-cat-tabs .chip").forEach((c) => {
        c.classList.toggle("active", c.dataset.mcat === "all");
      });

      const ev = res.event;
      document.getElementById("markets-modal-title").textContent = `${ev.team_home} — ${ev.team_away}`;
      document.getElementById("markets-modal-sub").textContent = `${ev.sport_label} • ${ev.league} • ${res.total_outcomes} исходов`;

      const isLive = ev.status === "live";
      const center =
        ev.status === "upcoming"
          ? `<div class="match-vs-pill">${escapeHtml(formatMatchDateTime(ev.start_time) || "VS")}</div>`
          : `<div class="live-score-board ${isLive ? "live" : ""}">${ev.score_home} : ${ev.score_away}</div>`;

      heroEl.innerHTML = `
        <div class="pro-matchup" style="margin-bottom:0;">
          <div class="pro-team">
            ${renderTeamEmblem(ev.home_logo, ev.team_home, ev.home_color)}
            <span class="pro-team-name">${escapeHtml(ev.team_home)}</span>
            ${ev.home_record ? `<span class="team-record">${escapeHtml(ev.home_record)}</span>` : ""}
          </div>
          <div class="match-center-box">${center}</div>
          <div class="pro-team">
            ${renderTeamEmblem(ev.away_logo, ev.team_away, ev.away_color)}
            <span class="pro-team-name">${escapeHtml(ev.team_away)}</span>
            ${ev.away_record ? `<span class="team-record">${escapeHtml(ev.away_record)}</span>` : ""}
          </div>
        </div>`;

      renderMarketsModalBody();
    } catch (err) {
      bodyEl.innerHTML = `<div class="card-block muted">Ошибка: ${escapeHtml(err.message)}</div>`;
    }
  }

  function renderMarketsModalBody() {
    const modal = document.getElementById("markets-modal");
    if (modal.classList.contains("hidden") || !state.marketsModal.event) return;

    const ev = state.marketsModal.event;
    const cat = state.marketsModal.category;
    const isClosed = ev.status === "finished";
    const matchName = `${ev.team_home} — ${ev.team_away}`;
    const groups = (state.marketsModal.markets || []).filter((g) => cat === "all" || g.category === cat);

    const bodyEl = document.getElementById("markets-modal-body");
    if (!groups.length) {
      bodyEl.innerHTML = `<div class="card-block muted">В этой категории нет рынков для данного вида спорта.</div>`;
      return;
    }

    const isSel = (m, s) =>
      state.slipItems.some((item) => item.eventId === ev.id && item.market === m && item.selection === s)
        ? "selected"
        : "";

    bodyEl.innerHTML = groups
      .map((grp) => {
        const gridCls = grp.cols === 3 ? "market-grid-3" : "market-grid-2";
        const tiles = grp.items
          .map(
            (it) => `
          <button type="button" class="odd-tile ${isSel(it.market, it.selection)}" ${isClosed ? "disabled" : ""}
            data-eid="${ev.id}" data-market="${escapeHtml(it.market)}" data-sel="${escapeHtml(it.selection)}"
            data-league="${escapeHtml(ev.league)}" data-label="${escapeHtml(it.label)}"
            data-odds="${it.odds}" data-match="${escapeHtml(matchName)}">
            <span class="odd-tile-lbl">${escapeHtml(it.short_label)}</span>
            <span class="odd-tile-val">${Number(it.odds).toFixed(2)}</span>
          </button>`
          )
          .join("");
        return `
          <div class="market-group-card">
            <div class="market-group-title">${escapeHtml(grp.title)}</div>
            <div class="${gridCls}">${tiles}</div>
          </div>`;
      })
      .join("");

    bodyEl.querySelectorAll(".odd-tile").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (btn.disabled) return;
        toggleSlipSelection({
          eventId: Number(btn.dataset.eid),
          market: btn.dataset.market,
          selection: btn.dataset.sel,
          label: btn.dataset.label,
          odds: Number(btn.dataset.odds),
          match: btn.dataset.match,
          league: btn.dataset.league,
        });
      });
    });
  }

  function renderMyBets() {
    const eventsList = document.getElementById("events-list");
    const betsSec = document.getElementById("my-bets-section");
    const betsSummary = document.getElementById("bets-summary");
    const betsList = document.getElementById("my-bets-list");
    eventsList.classList.add("hidden");
    betsSec.classList.remove("hidden");

    const bets = state.myBets || [];
    const pendingBets = bets.filter((b) => b.status === "pending");
    const potSum = pendingBets.reduce((s, b) => s + (b.potential_win || 0), 0);
    const wonSum = bets.filter((b) => b.status === "won").reduce((s, b) => s + (b.payout || 0), 0);

    betsSummary.innerHTML = `
      <div class="bet-sum-box">
        <span class="s-lbl">В игре</span>
        <span class="s-val">${pendingBets.length}</span>
      </div>
      <div class="bet-sum-box">
        <span class="s-lbl">Ожидается до</span>
        <span class="s-val" style="color:var(--accent);">${formatStars(potSum)} ⭐</span>
      </div>
      <div class="bet-sum-box">
        <span class="s-lbl">Выиграно</span>
        <span class="s-val" style="color:var(--green);">+${formatStars(wonSum)} ⭐</span>
      </div>`;

    if (!bets.length) {
      betsList.innerHTML = `<div class="card-block muted">У вас пока нет ставок. Выберите реальный матч в линии и нажмите на коэффициент!</div>`;
      return;
    }

    const statusLabels = {
      pending: "⏳ В игре",
      won: "✅ Выигрыш",
      lost: "❌ Проигрыш",
      refunded: "↩️ Возврат",
    };

    const legIcon = { pending: "⏳", won: "✅", lost: "❌", refunded: "↩️" };

    betsList.innerHTML = bets
      .map((b) => {
        const payoutText =
          b.status === "won"
            ? `+${formatStars(b.payout)} ⭐`
            : b.status === "pending"
            ? `До ${formatStars(b.potential_win)} ⭐`
            : `${formatStars(b.payout)} ⭐`;

        if (b.bet_type === "express") {
          const legsHtml = (b.legs || [])
            .map((l) => {
              const logo = l.home_logo
                ? `<img class="mini-logo" src="${escapeHtml(l.home_logo)}" alt="" onerror="this.style.display='none'" />`
                : "";
              const sc = l.event_status !== "upcoming" ? ` (${l.score_home}:${l.score_away})` : "";
              return `
                <div class="express-leg-item">
                  <div class="express-leg-left">
                    <span>${legIcon[l.status] || "⏳"}</span>
                    ${logo}
                    <span class="express-leg-match">${escapeHtml(l.team_home)} — ${escapeHtml(l.team_away)}${sc}</span>
                  </div>
                  <div class="express-leg-right">
                    <span>${escapeHtml(l.selection_label)}</span>
                    <span style="color:var(--accent);">@${Number(l.odds).toFixed(2)}</span>
                  </div>
                </div>`;
            })
            .join("");

          return `
          <article class="bet-ticket express-ticket status-${escapeHtml(b.status)}">
            <div class="pro-match-top">
              <span class="slip-market-badge is-express">⚡ ЭКСПРЕСС • ${(b.legs || []).length} соб.</span>
              <span class="bet-status ${escapeHtml(b.status)}">${statusLabels[b.status] || b.status}</span>
            </div>
            <div class="express-legs-wrap">${legsHtml}</div>
            <div class="row-between small">
              <span>Общий кэф: <strong style="color:var(--gold);">× ${Number(b.total_odds).toFixed(2)}</strong></span>
              <span>Ставка: <strong>${formatStars(b.stake)} ⭐</strong></span>
            </div>
            <div class="row-between small" style="margin-top:6px;">
              <span class="muted">Выплата:</span>
              <strong>${payoutText}</strong>
            </div>
          </article>`;
        }

        const hLogo = b.home_logo
          ? `<img class="mini-logo" src="${escapeHtml(b.home_logo)}" alt="" onerror="this.style.display='none'" />`
          : "";
        const aLogo = b.away_logo
          ? `<img class="mini-logo" src="${escapeHtml(b.away_logo)}" alt="" onerror="this.style.display='none'" />`
          : "";
        return `
        <article class="bet-ticket status-${escapeHtml(b.status)}">
          <div class="pro-match-top">
            <span class="pro-match-time">${escapeHtml(b.sport_label)} • ${escapeHtml(b.league)}</span>
            <span class="bet-status ${escapeHtml(b.status)}">${statusLabels[b.status] || b.status}</span>
          </div>
          <div class="bet-ticket-teams">
            ${hLogo}
            <span>${escapeHtml(b.team_home)} — ${escapeHtml(b.team_away)}</span>
            ${aLogo}
            ${b.event_status !== "upcoming" ? `<span class="muted">(${b.score_home}:${b.score_away})</span>` : ""}
          </div>
          <div class="row-between small">
            <span>Исход: <strong>${escapeHtml(b.selection_label)}</strong> @ ${Number(b.odds).toFixed(2)}</span>
            <span>Ставка: <strong>${formatStars(b.stake)} ⭐</strong></span>
          </div>
          <div class="row-between small" style="margin-top:6px;">
            <span class="muted">Выплата:</span>
            <strong>${payoutText}</strong>
          </div>
        </article>`;
      })
      .join("");
  }

  function getWithdrawalTargetForItem(invId) {
    const ws = state.inventory.withdrawals || [];
    const match = ws.find(
      (w) => Number(w.inventory_id) === Number(invId) && (w.status === "pending" || w.status === "approved")
    );
    return match ? match.target_username : "";
  }

  function getFilteredInventoryItems() {
    const items = [...(state.inventory.items || [])];
    const filtered = items.filter((item) => {
      if (state.invStatusFilter !== "all" && item.status !== state.invStatusFilter) return false;
      if (state.invRarityFilter !== "all" && item.rarity !== state.invRarityFilter) return false;
      return true;
    });
    if (state.invSort === "price_desc") {
      filtered.sort((a, b) => Number(b.price_stars) - Number(a.price_stars) || Number(b.id) - Number(a.id));
    } else if (state.invSort === "price_asc") {
      filtered.sort((a, b) => Number(a.price_stars) - Number(b.price_stars) || Number(b.id) - Number(a.id));
    } else {
      const rank = { owned: 0, withdraw_pending: 1, withdrawn: 2 };
      filtered.sort(
        (a, b) => (rank[a.status] ?? 9) - (rank[b.status] ?? 9) || Number(b.id) - Number(a.id)
      );
    }
    return filtered;
  }

  function resetSellAllConfirm() {
    state.invSellAllConfirming = false;
    if (state.invSellAllConfirmTimer) {
      clearTimeout(state.invSellAllConfirmTimer);
      state.invSellAllConfirmTimer = null;
    }
  }

  function renderInventory() {
    const allItems = state.inventory.items || [];
    const ownedItems = allItems.filter((i) => i.status === "owned");
    const ownedIds = new Set(ownedItems.map((i) => Number(i.id)));

    for (const sid of Array.from(state.invSelectedIds)) {
      if (!ownedIds.has(sid)) state.invSelectedIds.delete(sid);
    }
    if (!ownedItems.length) {
      state.invSelectMode = false;
      resetSellAllConfirm();
    }

    const pendingCount = allItems.filter((i) => i.status === "withdraw_pending").length;
    const withdrawnCount = allItems.filter((i) => i.status === "withdrawn").length;

    const summary = document.getElementById("inventory-summary");
    summary.textContent = `В наличии: ${state.inventory.owned_count} шт. на сумму ${formatStars(
      state.inventory.total_owned_value
    )} ⭐${pendingCount ? ` • На выводе: ${pendingCount}` : ""}`;

    const invCnts = {
      all: allItems.length,
      owned: ownedItems.length,
      withdraw_pending: pendingCount,
      withdrawn: withdrawnCount,
    };
    Object.entries(invCnts).forEach(([k, val]) => {
      const el = document.querySelector(`[data-inv-cnt="${k}"]`);
      if (el) el.textContent = val ? String(val) : "";
    });

    const bulkBar = document.getElementById("inv-bulk-bar");
    const selectModeBtn = document.getElementById("inv-select-mode-btn");
    const sellAllBtn = document.getElementById("inv-sell-all-btn");
    const selectBar = document.getElementById("inv-select-bar");
    const selectedSummaryEl = document.getElementById("inv-selected-summary");
    const sellSelectedBtn = document.getElementById("inv-sell-selected-btn");

    if (ownedItems.length > 0) {
      bulkBar.classList.remove("hidden");
      selectModeBtn.textContent = state.invSelectMode ? "✕ Отменить выбор" : "☑ Выбрать";
      selectModeBtn.classList.toggle("btn-primary", state.invSelectMode);
      selectModeBtn.classList.toggle("btn-ghost", !state.invSelectMode);

      if (state.invSellAllConfirming) {
        sellAllBtn.textContent = `⚠️ Продать все ${ownedItems.length} шт. (${formatStars(
          state.inventory.total_owned_value
        )} ⭐)?`;
      } else {
        sellAllBtn.textContent = `💰 Продать всё (${ownedItems.length} • ${formatStars(
          state.inventory.total_owned_value
        )} ⭐)`;
      }

      if (state.invSelectMode || state.invSelectedIds.size > 0) {
        selectBar.classList.remove("hidden");
        const selectedItems = ownedItems.filter((i) => state.invSelectedIds.has(Number(i.id)));
        const selSum = selectedItems.reduce((s, it) => s + Number(it.price_stars || 0), 0);
        selectedSummaryEl.textContent = `Выбрано: ${selectedItems.length} шт. (${formatStars(selSum)} ⭐)`;
        sellSelectedBtn.disabled = selectedItems.length === 0;
        sellSelectedBtn.textContent =
          selectedItems.length > 0
            ? `💰 Продать выбранные (+${formatStars(selSum)} ⭐)`
            : "💰 Продать выбранные";
      } else {
        selectBar.classList.add("hidden");
      }
    } else {
      bulkBar.classList.add("hidden");
      selectBar.classList.add("hidden");
    }

    const filteredItems = getFilteredInventoryItems();
    const grid = document.getElementById("inventory-grid");
    if (!allItems.length) {
      grid.innerHTML = `<div class="card-block muted" style="grid-column:1/-1;">Инвентарь пуст. Откройте кейс!</div>`;
    } else if (!filteredItems.length) {
      grid.innerHTML = `<div class="card-block muted" style="grid-column:1/-1;">Нет подарков по выбранному фильтру.</div>`;
    } else {
      grid.innerHTML = filteredItems
        .map((item) => {
          const isOwned = item.status === "owned";
          const isSelected = isOwned && state.invSelectedIds.has(Number(item.id));
          const targetUser = getWithdrawalTargetForItem(item.id);
          const statusNote =
            item.status === "withdraw_pending"
              ? `<div class="inv-status-badge pending">⏳ На выводе${
                  targetUser ? ` → ${escapeHtml(targetUser)}` : ""
                }</div>`
              : item.status === "withdrawn"
              ? `<div class="inv-status-badge withdrawn">✅ Выведен${
                  targetUser ? ` → ${escapeHtml(targetUser)}` : ""
                }</div>`
              : "";
          return `
          <div class="inv-card rarity-${escapeHtml(item.rarity)} ${
            isOwned && state.invSelectMode ? "selectable" : ""
          } ${isSelected ? "selected" : ""}" data-inv-id="${item.id}" data-owned="${isOwned ? "1" : "0"}">
            ${
              isOwned
                ? `<button type="button" class="inv-check-btn ${isSelected ? "checked" : ""}" data-id="${
                    item.id
                  }" title="Выбрать">${isSelected ? "✓" : ""}</button>`
                : ""
            }
            <span class="rarity-pill ${escapeHtml(item.rarity)}">${escapeHtml(item.rarity)}</span>
            <div class="inv-emoji">${escapeHtml(item.emoji)}</div>
            <div class="inv-name">${escapeHtml(item.name)}</div>
            <div class="inv-price">${formatStars(item.price_stars)} ⭐</div>
            ${
              isOwned
                ? `<div class="inv-actions">
                    <button type="button" class="btn btn-sm btn-primary inv-sell-btn" data-id="${item.id}">💰 Продать</button>
                    <button type="button" class="btn btn-sm btn-ghost inv-withdraw-btn" data-id="${item.id}">📤 Вывод</button>
                  </div>`
                : statusNote
            }
          </div>`;
        })
        .join("");

      grid.querySelectorAll(".inv-check-btn").forEach((btn) => {
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          const iid = Number(btn.dataset.id);
          state.invSelectMode = true;
          if (state.invSelectedIds.has(iid)) state.invSelectedIds.delete(iid);
          else state.invSelectedIds.add(iid);
          haptic("light");
          renderInventory();
        });
      });

      grid.querySelectorAll(".inv-card[data-owned='1']").forEach((card) => {
        card.addEventListener("click", (e) => {
          if (!state.invSelectMode) return;
          if (e.target.closest("button")) return;
          const iid = Number(card.dataset.invId);
          if (state.invSelectedIds.has(iid)) state.invSelectedIds.delete(iid);
          else state.invSelectedIds.add(iid);
          haptic("light");
          renderInventory();
        });
      });

      grid.querySelectorAll(".inv-sell-btn").forEach((btn) => {
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          sellInventoryItem(Number(btn.dataset.id), btn);
        });
      });
      grid.querySelectorAll(".inv-withdraw-btn").forEach((btn) => {
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          openWithdrawModal(Number(btn.dataset.id));
        });
      });
    }

    const wList = document.getElementById("withdrawals-list");
    const ws = state.inventory.withdrawals || [];
    if (!ws.length) {
      wList.innerHTML = `<div class="card-block muted small">Заявок на вывод пока нет.</div>`;
    } else {
      const wMap = { pending: "⏳ Ожидает", approved: "✅ Одобрено", rejected: "❌ Отклонено" };
      wList.innerHTML = ws
        .map(
          (w) => `
        <div class="list-row">
          <div>
            <strong>${escapeHtml(w.gift_emoji)} ${escapeHtml(w.gift_name)}</strong>
            <div class="muted small">Получатель: ${escapeHtml(w.target_username)}</div>
          </div>
          <span class="bet-status ${w.status === "approved" ? "won" : w.status === "rejected" ? "lost" : "pending"}">
            ${wMap[w.status] || w.status}
          </span>
        </div>`
        )
        .join("");
    }
  }

  function renderProfile() {
    if (!state.me) return;
    const safeName = escapeHtml(state.me.first_name || "Игрок");
    document.getElementById("profile-name").innerHTML = state.me.is_admin
      ? `${safeName} <span class="admin-badge">🛡 ADMIN</span>`
      : safeName;
    document.getElementById("profile-sub").textContent = state.me.username
      ? `@${state.me.username} • ID ${state.me.tg_id}`
      : `ID ${state.me.tg_id}`;
    document.getElementById("profile-avatar").textContent = (state.me.first_name || "G")[0].toUpperCase();
    document.getElementById("stat-balance").textContent = `${formatStars(state.me.balance)} ⭐`;
    document.getElementById("stat-wagered").textContent = `${formatStars(state.me.total_wagered)} ⭐`;
    document.getElementById("stat-won").textContent = `${formatStars(state.me.total_won)} ⭐`;
    document.getElementById("stat-refs").textContent = String(state.me.referrals_count || 0);

    const dailyBtn = document.getElementById("daily-bonus-btn");
    if (state.me.can_claim_daily) {
      dailyBtn.disabled = false;
      dailyBtn.textContent = `🎁 Забрать ежедневный бонус (+${state.me.daily_bonus_amount} ⭐)`;
    } else {
      dailyBtn.disabled = true;
      dailyBtn.textContent = `⏳ Ежедневный бонус через ${formatCooldown(state.me.daily_cooldown_seconds)}`;
    }

    const botUser = state.me.bot_username || "Casinoisshitbot";
    document.getElementById("ref-link-input").value = `https://t.me/${botUser}?start=ref_${state.me.tg_id}`;

    const adminSec = document.getElementById("admin-section");
    if (state.me.is_admin) {
      adminSec.classList.remove("hidden");
      const giveTgInput = document.getElementById("admin-give-tgid");
      if (giveTgInput && !giveTgInput.value) {
        giveTgInput.value = String(state.me.tg_id);
      }
    } else {
      adminSec.classList.add("hidden");
    }
  }

  function renderTransactions() {
    const el = document.getElementById("transactions-list");
    if (!state.transactions.length) {
      el.innerHTML = `<div class="muted small">История операций пуста.</div>`;
      return;
    }
    el.innerHTML = state.transactions
      .map(
        (t) => `
      <div class="list-row">
        <div>
          <div>${escapeHtml(t.description)}</div>
          <div class="muted small">${new Date(t.created_at).toLocaleString("ru-RU")}</div>
        </div>
        <strong style="color:${t.amount >= 0 ? "var(--green)" : "var(--red)"}">
          ${t.amount >= 0 ? "+" : ""}${formatStars(t.amount)} ⭐
        </strong>
      </div>`
      )
      .join("");
  }

  function renderAdminWithdrawals() {
    const el = document.getElementById("admin-withdrawals-list");
    const pending = state.adminWithdrawals.filter((w) => w.status === "pending");
    if (!pending.length) {
      el.innerHTML = `<div class="muted small">Ожидающих заявок на вывод нет.</div>`;
      return;
    }
    el.innerHTML = pending
      .map(
        (w) => `
      <div class="list-row">
        <div>
          <strong>#${w.id} ${escapeHtml(w.gift_emoji)} ${escapeHtml(w.gift_name)}</strong>
          <div class="muted small">Кому: ${escapeHtml(w.target_username)} • от ID ${w.user_tg_id}</div>
        </div>
        <div style="display:flex;gap:6px;">
          <button type="button" class="btn btn-sm btn-primary adm-approve" data-id="${w.id}">✅</button>
          <button type="button" class="btn btn-sm btn-danger adm-reject" data-id="${w.id}">❌</button>
        </div>
      </div>`
      )
      .join("");

    el.querySelectorAll(".adm-approve").forEach((b) =>
      b.addEventListener("click", () => adminProcessWithdrawal(Number(b.dataset.id), true))
    );
    el.querySelectorAll(".adm-reject").forEach((b) =>
      b.addEventListener("click", () => adminProcessWithdrawal(Number(b.dataset.id), false))
    );
  }

  function renderAdminUsers() {
    const el = document.getElementById("admin-users-list");
    if (!el) return;
    const list = state.adminUsers || [];
    if (!list.length) {
      el.innerHTML = `<div class="muted small">Пока нет зарегистрированных игроков.</div>`;
      return;
    }
    el.innerHTML = list
      .map(
        (u) => `
      <div class="list-row adm-user-row" data-tg-id="${u.tg_id}" style="cursor:pointer;" title="Нажмите, чтобы подставить ID">
        <div>
          <strong>${escapeHtml(u.first_name || "Игрок")}${u.is_admin ? " 🛡" : ""}</strong>
          <div class="muted small">${u.username ? `@${escapeHtml(u.username)} • ` : ""}ID ${u.tg_id}</div>
        </div>
        <strong style="color:var(--gold)">${formatStars(u.balance)} ⭐</strong>
      </div>`
      )
      .join("");

    el.querySelectorAll(".adm-user-row").forEach((row) => {
      row.addEventListener("click", () => {
        const input = document.getElementById("admin-give-tgid");
        if (input) {
          input.value = row.dataset.tgId;
          toast(`Выбран ID ${row.dataset.tgId}`, "info");
        }
      });
    });
  }

  // --- Case Modal & Roulette ---
  function renderStripItems(items, winIndex = -1) {
    const track = document.getElementById("roulette-track");
    track.innerHTML = items
      .map(
        (g, idx) => `
      <div class="roulette-item rarity-${escapeHtml(g.rarity)} ${idx === winIndex ? "winner-slot" : ""}" data-idx="${idx}">
        <div class="r-emoji">${escapeHtml(g.emoji)}</div>
        <div class="r-name">${escapeHtml(g.name)}</div>
        <div class="r-price">${formatStars(g.price_stars)} ⭐</div>
      </div>`
      )
      .join("");
  }

  function openCaseModal(c) {
    if (state.isSpinning) return;
    state.currentCase = c;
    state.lastWonInventoryId = null;

    document.getElementById("modal-case-title").textContent = `${c.emoji} ${c.name}`;
    document.getElementById("modal-case-sub").textContent = c.subtitle;
    document.getElementById("win-banner").classList.add("hidden");

    const spinBtn = document.getElementById("spin-btn");
    if (c.is_free_daily) {
      const cd = state.me ? state.me.free_case_cooldown_seconds : 0;
      spinBtn.disabled = cd > 0;
      spinBtn.textContent = cd > 0 ? `⏳ Доступно через ${formatCooldown(cd)}` : "🎁 Открыть бесплатно";
    } else {
      spinBtn.disabled = false;
      spinBtn.textContent = `Открыть за ${formatStars(c.price_stars)} ⭐`;
    }

    // Preview strip
    const preview = [];
    for (let i = 0; i < 24; i++) {
      preview.push(c.items[i % c.items.length]);
    }
    const track = document.getElementById("roulette-track");
    track.style.transition = "none";
    track.style.transform = "translateX(0px)";
    renderStripItems(preview);

    document.getElementById("case-contents-grid").innerHTML = c.items
      .map(
        (g) => `
      <div class="content-item rarity-${escapeHtml(g.rarity)}">
        <div class="c-emoji">${escapeHtml(g.emoji)}</div>
        <div class="c-name">${escapeHtml(g.name)}</div>
        <div class="c-meta">${formatStars(g.price_stars)}⭐ • ${g.chance_pct}%</div>
      </div>`
      )
      .join("");

    document.getElementById("case-modal").classList.remove("hidden");
  }

  async function spinCurrentCase() {
    if (!state.currentCase || state.isSpinning) return;
    ensureAudio();

    const spinBtn = document.getElementById("spin-btn");
    spinBtn.disabled = true;
    document.getElementById("win-banner").classList.add("hidden");
    state.isSpinning = true;

    let res;
    try {
      res = await api(`/api/cases/${state.currentCase.id}/open`, { method: "POST" });
    } catch (err) {
      state.isSpinning = false;
      spinBtn.disabled = false;
      toast(err.message, "error");
      haptic("error");
      return;
    }

    setBalance(res.new_balance);
    state.lastWonInventoryId = res.inventory_item.id;

    const track = document.getElementById("roulette-track");
    const winEl = document.getElementById("roulette-window");

    track.style.transition = "none";
    track.style.transform = "translateX(0px)";
    renderStripItems(res.strip, res.win_index);

    const itemWidth = 104;
    const gap = 10;
    const step = itemWidth + gap;
    const windowWidth = winEl.clientWidth || 340;
    const jitter = Math.floor(Math.random() * 32) - 16;
    const targetX = -(res.win_index * step + itemWidth / 2 - windowWidth / 2 + jitter);

    const isFast = document.getElementById("fast-spin-checkbox").checked;
    const duration = isFast ? 1200 : 4500;

    let lastStepIndex = 0;
    let animRunning = true;

    function tickLoop() {
      if (!animRunning) return;
      const matrix = new WebKitCSSMatrix(getComputedStyle(track).transform);
      const currentIdx = Math.floor(Math.abs(matrix.m41) / step);
      if (currentIdx !== lastStepIndex) {
        lastStepIndex = currentIdx;
        playTick();
        haptic("light");
      }
      requestAnimationFrame(tickLoop);
    }

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        track.style.transition = `transform ${duration}ms cubic-bezier(0.12, 0.85, 0.18, 1)`;
        track.style.transform = `translateX(${targetX}px)`;
        requestAnimationFrame(tickLoop);
      });
    });

    const finishSpin = async () => {
      if (!animRunning) return;
      animRunning = false;
      state.isSpinning = false;

      const winnerSlot = track.querySelector(`.roulette-item[data-idx="${res.win_index}"]`);
      if (winnerSlot) winnerSlot.classList.add("winner");

      const g = res.won_gift;
      document.getElementById("win-emoji").textContent = g.emoji;
      const rarEl = document.getElementById("win-rarity");
      rarEl.textContent = g.rarity;
      rarEl.className = `rarity-pill ${g.rarity}`;
      document.getElementById("win-name").textContent = g.name;
      document.getElementById("win-price").textContent = `${formatStars(g.price_stars)} ⭐`;

      const sellBtn = document.getElementById("win-sell-btn");
      sellBtn.disabled = false;
      sellBtn.textContent = `💰 Продать за ${formatStars(g.price_stars)} ⭐`;
      document.getElementById("win-banner").classList.remove("hidden");

      playWin();
      haptic("success");

      if (res.case.is_free_daily) {
        spinBtn.disabled = true;
        spinBtn.textContent = "⏳ Доступно через 24ч";
      } else {
        spinBtn.disabled = false;
        spinBtn.textContent = `Крутить ещё (${formatStars(res.case.price_stars)} ⭐)`;
      }

      await Promise.all([loadMe(), loadCases(), loadDrops(), loadInventory(), loadTransactions()]);
    };

    setTimeout(finishSpin, duration + 60);
  }

  // --- Inventory & Withdraw ---
  async function sellInventoryItem(invId, btnEl) {
    if (btnEl) btnEl.disabled = true;
    try {
      const res = await api(`/api/inventory/${invId}/sell`, { method: "POST" });
      state.invSelectedIds.delete(Number(invId));
      setBalance(res.new_balance);
      toast(res.message, "success");
      haptic("success");
      await Promise.all([loadInventory(), loadTransactions()]);
    } catch (err) {
      toast(err.message, "error");
      if (btnEl) btnEl.disabled = false;
    }
  }

  async function sellBulkInventory({ sellAll = false, ids = [] }) {
    const sellAllBtn = document.getElementById("inv-sell-all-btn");
    const sellSelBtn = document.getElementById("inv-sell-selected-btn");
    if (sellAllBtn) sellAllBtn.disabled = true;
    if (sellSelBtn) sellSelBtn.disabled = true;
    try {
      const res = await api("/api/inventory/sell-bulk", {
        method: "POST",
        body: JSON.stringify({ sell_all: sellAll, inventory_ids: ids }),
      });
      setBalance(res.new_balance);
      state.invSelectedIds.clear();
      state.invSelectMode = false;
      resetSellAllConfirm();
      toast(res.message, "success");
      haptic("success");
      await Promise.all([loadInventory(), loadTransactions()]);
    } catch (err) {
      toast(err.message, "error");
      haptic("error");
    } finally {
      if (sellAllBtn) sellAllBtn.disabled = false;
      renderInventory();
    }
  }

  function openWithdrawModal(invId) {
    const item = (state.inventory.items || []).find((i) => i.id === invId);
    if (!item) return;
    state.withdrawTargetInvId = invId;
    document.getElementById("withdraw-gift-info").textContent = `Подарок: ${item.emoji} ${item.name} (${formatStars(
      item.price_stars
    )} ⭐)`;
    const input = document.getElementById("withdraw-username");
    input.value = state.me && state.me.username ? `@${state.me.username}` : "";
    document.getElementById("withdraw-modal").classList.remove("hidden");
  }

  async function adminProcessWithdrawal(wid, approve) {
    try {
      const action = approve ? "approve" : "reject";
      const res = await api(`/api/admin/withdrawals/${wid}/${action}`, {
        method: "POST",
        body: JSON.stringify({ note: "" }),
      });
      toast(res.message, "success");
      await Promise.all([loadAdminWithdrawals(), loadInventory()]);
    } catch (err) {
      toast(err.message, "error");
    }
  }

  // --- Multi-Bet Slip (Single & Express) ---
  function getSlipTotalOdds() {
    if (!state.slipItems.length) return 1;
    const prod = state.slipItems.reduce((acc, it) => acc * it.odds, 1);
    return Number(prod.toFixed(2));
  }

  function toggleSlipSelection(bet) {
    const exactIdx = state.slipItems.findIndex(
      (x) => x.eventId === bet.eventId && x.market === bet.market && x.selection === bet.selection
    );
    if (exactIdx >= 0) {
      state.slipItems.splice(exactIdx, 1);
    } else {
      const sameEventIdx = state.slipItems.findIndex((x) => x.eventId === bet.eventId);
      if (sameEventIdx >= 0) {
        state.slipItems[sameEventIdx] = bet;
      } else {
        if (state.slipItems.length >= 10) {
          toast("Максимум 10 событий в экспрессе", "error");
          return;
        }
        state.slipItems.push(bet);
      }
    }

    if (state.slipItems.length === 0) {
      state.slipExpanded = false;
    }
    renderEvents();
    renderMarketsModalBody();
    renderSlipUI();
    haptic("light");
  }

  function removeSlipLeg(eventId) {
    state.slipItems = state.slipItems.filter((x) => x.eventId !== eventId);
    if (state.slipItems.length === 0) state.slipExpanded = false;
    renderEvents();
    renderMarketsModalBody();
    renderSlipUI();
  }

  function clearSlip() {
    state.slipItems = [];
    state.slipExpanded = false;
    if (state.sportsFilter !== "my_bets") renderEvents();
    renderMarketsModalBody();
    renderSlipUI();
  }

  function renderSlipUI() {
    const couponBar = document.getElementById("coupon-bar");
    const betSlip = document.getElementById("bet-slip");

    if (state.activeTab !== "sports" || state.slipItems.length === 0) {
      couponBar.classList.add("hidden");
      betSlip.classList.add("hidden");
      return;
    }

    const n = state.slipItems.length;
    const isExp = n >= 2;
    const totalOdds = getSlipTotalOdds();

    if (!state.slipExpanded) {
      betSlip.classList.add("hidden");
      couponBar.classList.remove("hidden");
      const barType = document.getElementById("coupon-bar-type");
      barType.textContent = isExp ? `⚡ ЭКСПРЕСС (${n})` : "🎟 ОРДИНАР (1)";
      barType.classList.toggle("is-express", isExp);
      document.getElementById("coupon-bar-odds").textContent = `× ${totalOdds.toFixed(2)}`;
      return;
    }

    couponBar.classList.add("hidden");
    betSlip.classList.remove("hidden");

    const badge = document.getElementById("slip-market-badge");
    badge.textContent = isExp ? `⚡ ЭКСПРЕСС (${n})` : "🎟 ОРДИНАР";
    badge.classList.toggle("is-express", isExp);
    document.getElementById("slip-total-odds").textContent = `× ${totalOdds.toFixed(2)}`;
    document.getElementById("slip-express-hint").textContent = isExp
      ? "Выиграют все исходы — получите сумму с перемноженным кэфом"
      : "Нажмите на кэф в другом матче, чтобы собрать Экспресс";

    const listEl = document.getElementById("slip-legs-list");
    listEl.innerHTML = state.slipItems
      .map(
        (item) => `
      <div class="slip-leg-row">
        <div class="slip-leg-meta">
          <div class="slip-leg-match">${escapeHtml(item.league)} • ${escapeHtml(item.match)}</div>
          <div class="slip-leg-pick">${escapeHtml(item.label)}</div>
        </div>
        <div class="slip-leg-right">
          <span class="slip-leg-odd">@${item.odds.toFixed(2)}</span>
          <button type="button" class="slip-leg-rm" data-rm-eid="${item.eventId}" title="Удалить">✕</button>
        </div>
      </div>`
      )
      .join("");

    listEl.querySelectorAll(".slip-leg-rm").forEach((b) => {
      b.addEventListener("click", () => removeSlipLeg(Number(b.dataset.rmEid)));
    });

    updateSlipPotential();
  }

  function updateSlipPotential() {
    if (!state.slipItems.length) return;
    const totalOdds = getSlipTotalOdds();
    const stake = Math.max(0, Number(document.getElementById("slip-stake-input").value || 0));
    const pot = Math.round(stake * totalOdds);
    const profit = Math.max(0, pot - stake);
    document.getElementById("slip-profit").textContent = `+${formatStars(profit)} ⭐`;
    document.getElementById("slip-potential").textContent = `${formatStars(pot)} ⭐`;
    const prefix = state.slipItems.length >= 2 ? "Экспресс" : "Поставить";
    document.getElementById("place-bet-btn").textContent = `${prefix} ${formatStars(stake)} ⭐`;
  }

  async function submitBet() {
    if (!state.slipItems.length) return;
    const stake = Number(document.getElementById("slip-stake-input").value || 0);
    if (stake < 10) {
      toast("Минимальная ставка — 10 ⭐", "error");
      return;
    }
    const btn = document.getElementById("place-bet-btn");
    btn.disabled = true;
    try {
      let res;
      if (state.slipItems.length === 1) {
        const single = state.slipItems[0];
        res = await api("/api/sports/bets", {
          method: "POST",
          body: JSON.stringify({
            event_id: single.eventId,
            market: single.market,
            selection: single.selection,
            stake,
          }),
        });
      } else {
        res = await api("/api/sports/express", {
          method: "POST",
          body: JSON.stringify({
            legs: state.slipItems.map((it) => ({
              event_id: it.eventId,
              market: it.market,
              selection: it.selection,
            })),
            stake,
          }),
        });
      }
      setBalance(res.new_balance);
      toast(res.message, "success");
      haptic("success");
      clearSlip();
      await Promise.all([loadMe(), loadMyBets(), loadTransactions()]);
    } catch (err) {
      toast(err.message, "error");
      haptic("error");
    } finally {
      btn.disabled = false;
    }
  }

  // --- Navigation ---
  function switchTab(tab) {
    state.activeTab = tab;
    document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
    document.getElementById(`tab-${tab}`).classList.add("active");
    document.querySelectorAll(".nav-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.tab === tab);
    });

    renderSlipUI();

    if (tab === "inventory") loadInventory();
    if (tab === "sports") loadEvents();
    if (tab === "profile") {
      loadTransactions();
      loadAdminWithdrawals();
      loadAdminUsers();
    }
  }

  // --- Event Listeners ---
  document.querySelectorAll(".nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  document.getElementById("balance-pill").addEventListener("click", () => {
    switchTab("profile");
  });

  document.getElementById("sound-toggle").addEventListener("click", (e) => {
    state.soundEnabled = !state.soundEnabled;
    e.currentTarget.textContent = state.soundEnabled ? "🔊" : "🔇";
  });

  document.querySelectorAll("[data-close-modal]").forEach((el) => {
    el.addEventListener("click", () => {
      if (state.isSpinning) return;
      document.getElementById(el.dataset.closeModal).classList.add("hidden");
    });
  });

  document.getElementById("spin-btn").addEventListener("click", spinCurrentCase);

  document.getElementById("win-sell-btn").addEventListener("click", async (e) => {
    if (!state.lastWonInventoryId) return;
    await sellInventoryItem(state.lastWonInventoryId, e.currentTarget);
    document.getElementById("win-banner").classList.add("hidden");
    state.lastWonInventoryId = null;
  });

  document.getElementById("win-keep-btn").addEventListener("click", () => {
    document.getElementById("win-banner").classList.add("hidden");
    toast("Подарок сохранён в инвентаре!", "success");
  });

  document.getElementById("sports-filters").addEventListener("click", (e) => {
    const chip = e.target.closest(".chip");
    if (!chip) return;
    document.querySelectorAll("#sports-filters .chip").forEach((c) => c.classList.remove("active"));
    chip.classList.add("active");
    state.sportsFilter = chip.dataset.filter;
    if (state.sportsFilter === "my_bets") {
      renderMyBets();
    } else {
      renderEvents();
    }
  });

  document.getElementById("sports-search-input").addEventListener("input", (e) => {
    state.sportsSearch = e.target.value || "";
    if (state.sportsFilter === "my_bets") {
      state.sportsFilter = "all";
      document.querySelectorAll("#sports-filters .chip").forEach((c) => {
        c.classList.toggle("active", c.dataset.filter === "all");
      });
    }
    renderEvents();
  });

  document.getElementById("refresh-sports-btn").addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.classList.add("spinning");
    btn.disabled = true;
    try {
      const res = await api("/api/sports/refresh", { method: "POST" });
      await Promise.all([loadMe(), loadEvents()]);
      toast(res.message || "Линия обновлена", "success");
    } catch (err) {
      toast(err.message, "error");
    } finally {
      btn.classList.remove("spinning");
      btn.disabled = false;
    }
  });

  document.getElementById("markets-cat-tabs").addEventListener("click", (e) => {
    const chip = e.target.closest(".chip");
    if (!chip) return;
    document.querySelectorAll("#markets-cat-tabs .chip").forEach((c) => c.classList.remove("active"));
    chip.classList.add("active");
    state.marketsModal.category = chip.dataset.mcat;
    renderMarketsModalBody();
  });

  document.getElementById("coupon-bar-info").addEventListener("click", () => {
    state.slipExpanded = true;
    renderSlipUI();
  });
  document.getElementById("coupon-expand-btn").addEventListener("click", () => {
    state.slipExpanded = true;
    renderSlipUI();
  });
  document.getElementById("coupon-clear-mini").addEventListener("click", clearSlip);
  document.getElementById("clear-slip-btn").addEventListener("click", clearSlip);
  document.getElementById("collapse-slip-btn").addEventListener("click", () => {
    state.slipExpanded = false;
    renderSlipUI();
  });
  document.getElementById("slip-stake-input").addEventListener("input", updateSlipPotential);
  document.getElementById("place-bet-btn").addEventListener("click", submitBet);

  document.querySelectorAll(".stake-chip").forEach((btn) => {
    btn.addEventListener("click", () => {
      const val = btn.dataset.stake;
      const input = document.getElementById("slip-stake-input");
      if (val === "max") {
        input.value = state.me ? Math.max(10, state.me.balance) : 100;
      } else {
        input.value = val;
      }
      updateSlipPotential();
    });
  });

  document.getElementById("withdraw-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!state.withdrawTargetInvId) return;
    const username = document.getElementById("withdraw-username").value.trim();
    try {
      const res = await api(`/api/inventory/${state.withdrawTargetInvId}/withdraw`, {
        method: "POST",
        body: JSON.stringify({ target_username: username }),
      });
      toast(res.message, "success");
      document.getElementById("withdraw-modal").classList.add("hidden");
      await Promise.all([loadInventory(), loadAdminWithdrawals()]);
    } catch (err) {
      toast(err.message, "error");
    }
  });

  document.getElementById("daily-bonus-btn").addEventListener("click", async () => {
    try {
      const res = await api("/api/bonus/daily", { method: "POST" });
      setBalance(res.new_balance);
      toast(res.message, "success");
      haptic("success");
      await Promise.all([loadMe(), loadTransactions(), loadAdminUsers()]);
    } catch (err) {
      toast(err.message, "error");
    }
  });

  document.getElementById("faucet-btn").addEventListener("click", async () => {
    try {
      const res = await api("/api/bonus/faucet", { method: "POST" });
      setBalance(res.new_balance);
      toast(res.message, "success");
      haptic("success");
      await Promise.all([loadMe(), loadTransactions(), loadAdminUsers()]);
    } catch (err) {
      toast(err.message, "error");
    }
  });

  document.getElementById("promo-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = document.getElementById("promo-input");
    const code = input.value.trim();
    if (!code) return;
    try {
      const res = await api("/api/promo/redeem", {
        method: "POST",
        body: JSON.stringify({ code }),
      });
      setBalance(res.new_balance);
      input.value = "";
      toast(res.message, "success");
      haptic("success");
      await Promise.all([loadMe(), loadTransactions(), loadAdminUsers()]);
    } catch (err) {
      toast(err.message, "error");
    }
  });

  document.querySelectorAll(".promo-tag").forEach((tag) => {
    tag.addEventListener("click", () => {
      document.getElementById("promo-input").value = tag.dataset.code;
    });
  });

  document.getElementById("copy-ref-btn").addEventListener("click", async () => {
    const val = document.getElementById("ref-link-input").value;
    try {
      await navigator.clipboard.writeText(val);
      toast("Реферальная ссылка скопирована!", "success");
    } catch (_) {
      toast("Скопируйте ссылку вручную", "info");
    }
  });

  document.getElementById("refresh-admin-btn").addEventListener("click", () => {
    loadAdminWithdrawals();
    loadAdminUsers();
  });

  // Inventory filters & bulk sell listeners
  document.getElementById("inventory-status-filters").addEventListener("click", (e) => {
    const chip = e.target.closest(".chip");
    if (!chip) return;
    document.querySelectorAll("#inventory-status-filters .chip").forEach((c) => c.classList.remove("active"));
    chip.classList.add("active");
    state.invStatusFilter = chip.dataset.invStatus;
    resetSellAllConfirm();
    renderInventory();
  });

  document.getElementById("inv-rarity-filter").addEventListener("change", (e) => {
    state.invRarityFilter = e.target.value;
    renderInventory();
  });

  document.getElementById("inv-sort-select").addEventListener("change", (e) => {
    state.invSort = e.target.value;
    renderInventory();
  });

  document.getElementById("inv-select-mode-btn").addEventListener("click", () => {
    state.invSelectMode = !state.invSelectMode;
    if (!state.invSelectMode) {
      state.invSelectedIds.clear();
    }
    resetSellAllConfirm();
    renderInventory();
  });

  document.getElementById("inv-select-visible-btn").addEventListener("click", () => {
    const visibleOwned = getFilteredInventoryItems().filter((i) => i.status === "owned");
    visibleOwned.forEach((i) => state.invSelectedIds.add(Number(i.id)));
    state.invSelectMode = true;
    haptic("light");
    renderInventory();
  });

  document.getElementById("inv-clear-select-btn").addEventListener("click", () => {
    state.invSelectedIds.clear();
    renderInventory();
  });

  document.getElementById("inv-sell-selected-btn").addEventListener("click", async () => {
    const ids = Array.from(state.invSelectedIds);
    if (!ids.length) return;
    await sellBulkInventory({ sellAll: false, ids });
  });

  document.getElementById("inv-sell-all-btn").addEventListener("click", async () => {
    if (!state.inventory.owned_count) return;
    if (!state.invSellAllConfirming) {
      state.invSellAllConfirming = true;
      renderInventory();
      state.invSellAllConfirmTimer = setTimeout(() => {
        resetSellAllConfirm();
        renderInventory();
      }, 4500);
      return;
    }
    await sellBulkInventory({ sellAll: true });
  });

  async function submitAdminGive(tgId, amount) {
    try {
      const res = await api("/api/admin/give", {
        method: "POST",
        body: JSON.stringify({ tg_id: tgId, amount }),
      });
      if (state.me && Number(res.tg_id) === Number(state.me.tg_id)) {
        setBalance(res.new_balance);
      }
      toast(res.message, "success");
      haptic("success");
      await Promise.all([loadMe(), loadTransactions(), loadAdminUsers()]);
    } catch (err) {
      toast(err.message, "error");
    }
  }

  document.getElementById("admin-give-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const tgId = Number(document.getElementById("admin-give-tgid").value || state.me?.tg_id || 0);
    const amount = Math.trunc(Number(document.getElementById("admin-give-amount").value || 0));
    await submitAdminGive(tgId, amount);
  });

  document.querySelectorAll("[data-admin-quick]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!state.me) return;
      const amount = Number(btn.dataset.adminQuick);
      await submitAdminGive(state.me.tg_id, amount);
    });
  });

  document.getElementById("admin-promo-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const codeInput = document.getElementById("admin-promo-code");
    const rewardInput = document.getElementById("admin-promo-reward");
    const code = codeInput.value.trim().toUpperCase();
    const rewardStars = Math.trunc(Number(rewardInput.value || 0));
    try {
      const res = await api("/api/admin/promos", {
        method: "POST",
        body: JSON.stringify({ code, reward_stars: rewardStars, max_uses: 100 }),
      });
      codeInput.value = "";
      toast(res.message, "success");
      haptic("success");
    } catch (err) {
      toast(err.message, "error");
    }
  });

  function enableHorizontalMouseScroll(selector) {
    document.querySelectorAll(selector).forEach((el) => {
      let isDown = false;
      let startX = 0;
      let startScrollLeft = 0;
      let hasDragged = false;

      el.addEventListener(
        "wheel",
        (e) => {
          if (el.scrollWidth <= el.clientWidth) return;
          if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && e.deltaY !== 0) {
            e.preventDefault();
            el.scrollLeft += e.deltaY;
          }
        },
        { passive: false }
      );

      el.addEventListener("mousedown", (e) => {
        if (e.button !== 0) return;
        isDown = true;
        hasDragged = false;
        startX = e.clientX;
        startScrollLeft = el.scrollLeft;
      });

      window.addEventListener("mousemove", (e) => {
        if (!isDown) return;
        const dx = e.clientX - startX;
        if (Math.abs(dx) > 5) {
          hasDragged = true;
          el.classList.add("dragging");
          el.scrollLeft = startScrollLeft - dx;
        }
      });

      window.addEventListener("mouseup", () => {
        if (!isDown) return;
        isDown = false;
        el.classList.remove("dragging");
      });

      el.addEventListener(
        "click",
        (e) => {
          if (hasDragged) {
            e.preventDefault();
            e.stopPropagation();
            hasDragged = false;
          }
        },
        true
      );
    });
  }

  // --- Bootstrap ---
  async function init() {
    enableHorizontalMouseScroll(".chips-scroll, .live-drops-track");
    try {
      await loadMe();
      await Promise.all([loadDrops(), loadCases(), loadEvents(), loadInventory()]);
      setInterval(() => {
        loadDrops().catch(() => {});
      }, 6000);
    } catch (err) {
      toast(`Ошибка загрузки: ${err.message}`, "error");
    }
  }

  init();
})();
