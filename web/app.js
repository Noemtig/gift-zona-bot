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
    events: [],
    myBets: [],
    inventory: { items: [], withdrawals: [], owned_count: 0, total_owned_value: 0 },
    transactions: [],
    adminWithdrawals: [],
    activeTab: "cases",
    sportsFilter: "all",
    soundEnabled: true,
    isSpinning: false,
    currentCase: null,
    lastWonInventoryId: null,
    withdrawTargetInvId: null,
    selectedBet: null,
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

  const urlParams = new URLSearchParams(window.location.search);
  const customApiBase = (urlParams.get("api") || "").trim().replace(/\/$/, "");
  const isStaticHost =
    !customApiBase &&
    (window.location.hostname.endsWith("github.io") ||
      window.location.protocol === "file:" ||
      Boolean(window.__STATIC_DEMO__));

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
    const targetUrl = customApiBase ? `${customApiBase}${path}` : path;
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

    const seedBtn = document.getElementById("seed-sports-btn");
    if (state.me.demo_mode || state.me.is_admin) {
      seedBtn.classList.remove("hidden");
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
    if (state.sportsFilter === "my_bets") {
      await loadMyBets();
      return;
    }
    const params = new URLSearchParams();
    if (state.sportsFilter === "live") {
      params.set("status", "live");
    } else if (state.sportsFilter !== "all") {
      params.set("sport", state.sportsFilter);
    }
    const qs = params.toString() ? `?${params.toString()}` : "";
    const res = await api(`/api/sports/events${qs}`);
    state.events = res.events || [];
    renderEvents();
  }

  async function loadMyBets() {
    const res = await api("/api/sports/bets");
    state.myBets = res.bets || [];
    renderMyBets();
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

  // --- Renderers ---
  function renderLiveDrops() {
    const track = document.getElementById("live-drops-track");
    if (!state.drops.length) {
      track.innerHTML = `<span class="muted small">Пока нет дропов...</span>`;
      return;
    }
    track.innerHTML = state.drops
      .map(
        (d) => `
      <div class="live-drop-chip rarity-${escapeHtml(d.gift_rarity)}">
        <span class="drop-emoji">${escapeHtml(d.gift_emoji)}</span>
        <div class="drop-meta">
          <span class="drop-name">${escapeHtml(d.gift_name)}</span>
          <span class="drop-user">${escapeHtml(d.username_display)} • ${formatStars(d.gift_price)}⭐</span>
        </div>
      </div>`
      )
      .join("");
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

  function renderEvents() {
    const eventsList = document.getElementById("events-list");
    const betsList = document.getElementById("my-bets-list");
    eventsList.classList.remove("hidden");
    betsList.classList.add("hidden");

    if (!state.events.length) {
      eventsList.innerHTML = `<div class="card-block muted">Матчей по выбранному фильтру нет.</div>`;
      return;
    }

    const canSim = state.me && (state.me.demo_mode || state.me.is_admin);

    eventsList.innerHTML = state.events
      .map((ev) => {
        const isClosed = ev.status === "finished";
        const statusCls = ev.status;
        const statusText =
          ev.status === "live"
            ? `🔴 LIVE • ${escapeHtml(ev.match_clock)}`
            : ev.status === "finished"
            ? "🏁 Завершён"
            : `🕒 ${escapeHtml(ev.match_clock || "Скоро")}`;

        const scoreText =
          ev.status === "upcoming" ? "VS" : `${ev.score_home} : ${ev.score_away}`;

        const hasDraw = ev.odds_draw !== null && ev.odds_draw !== undefined;
        const colsClass = hasDraw ? "cols-3" : "cols-2";

        const isSel = (m, s) =>
          state.selectedBet &&
          state.selectedBet.eventId === ev.id &&
          state.selectedBet.market === m &&
          state.selectedBet.selection === s
            ? "selected"
            : "";

        return `
        <article class="event-card">
          <div class="event-top">
            <span class="event-league">${escapeHtml(ev.sport_label)} • ${escapeHtml(ev.league)}</span>
            <span class="status-tag ${statusCls}">${statusText}</span>
          </div>
          <div class="event-matchup">
            <div class="team-side">
              <span>${escapeHtml(ev.home_emoji)}</span>
              <span>${escapeHtml(ev.team_home)}</span>
            </div>
            <div class="event-score">${escapeHtml(scoreText)}</div>
            <div class="team-side away">
              <span>${escapeHtml(ev.team_away)}</span>
              <span>${escapeHtml(ev.away_emoji)}</span>
            </div>
          </div>

          <div class="odds-grid ${colsClass}">
            <button type="button" class="odd-btn ${isSel("1X2", "home")}" ${isClosed ? "disabled" : ""}
              data-eid="${ev.id}" data-market="1X2" data-sel="home"
              data-label="П1 (${escapeHtml(ev.team_home)})" data-odds="${ev.odds_home}"
              data-match="${escapeHtml(ev.team_home)} — ${escapeHtml(ev.team_away)}">
              <span class="odd-lbl">П1</span>
              <span class="odd-val">${Number(ev.odds_home).toFixed(2)}</span>
            </button>
            ${
              hasDraw
                ? `<button type="button" class="odd-btn ${isSel("1X2", "draw")}" ${isClosed ? "disabled" : ""}
                    data-eid="${ev.id}" data-market="1X2" data-sel="draw"
                    data-label="Ничья (Х)" data-odds="${ev.odds_draw}"
                    data-match="${escapeHtml(ev.team_home)} — ${escapeHtml(ev.team_away)}">
                    <span class="odd-lbl">Х</span>
                    <span class="odd-val">${Number(ev.odds_draw).toFixed(2)}</span>
                  </button>`
                : ""
            }
            <button type="button" class="odd-btn ${isSel("1X2", "away")}" ${isClosed ? "disabled" : ""}
              data-eid="${ev.id}" data-market="1X2" data-sel="away"
              data-label="П2 (${escapeHtml(ev.team_away)})" data-odds="${ev.odds_away}"
              data-match="${escapeHtml(ev.team_home)} — ${escapeHtml(ev.team_away)}">
              <span class="odd-lbl">П2</span>
              <span class="odd-val">${Number(ev.odds_away).toFixed(2)}</span>
            </button>
          </div>

          ${
            ev.total_line !== null && ev.total_line !== undefined
              ? `<div class="odds-grid cols-2 odds-totals">
                  <button type="button" class="odd-btn ${isSel("TOTAL", "over")}" ${isClosed ? "disabled" : ""}
                    data-eid="${ev.id}" data-market="TOTAL" data-sel="over"
                    data-label="ТБ ${ev.total_line}" data-odds="${ev.odds_over}"
                    data-match="${escapeHtml(ev.team_home)} — ${escapeHtml(ev.team_away)}">
                    <span class="odd-lbl">ТБ ${ev.total_line}</span>
                    <span class="odd-val">${Number(ev.odds_over).toFixed(2)}</span>
                  </button>
                  <button type="button" class="odd-btn ${isSel("TOTAL", "under")}" ${isClosed ? "disabled" : ""}
                    data-eid="${ev.id}" data-market="TOTAL" data-sel="under"
                    data-label="ТМ ${ev.total_line}" data-odds="${ev.odds_under}"
                    data-match="${escapeHtml(ev.team_home)} — ${escapeHtml(ev.team_away)}">
                    <span class="odd-lbl">ТМ ${ev.total_line}</span>
                    <span class="odd-val">${Number(ev.odds_under).toFixed(2)}</span>
                  </button>
                </div>`
              : ""
          }

          ${
            canSim && !isClosed
              ? `<div class="event-admin-bar">
                  <button type="button" class="btn btn-sm btn-ghost sim-event-btn" data-eid="${ev.id}">
                    ⚡ Симулировать итог и расчёт
                  </button>
                </div>`
              : ""
          }
        </article>`;
      })
      .join("");

    eventsList.querySelectorAll(".odd-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (btn.disabled) return;
        openBetSlip({
          eventId: Number(btn.dataset.eid),
          market: btn.dataset.market,
          selection: btn.dataset.sel,
          label: btn.dataset.label,
          odds: Number(btn.dataset.odds),
          match: btn.dataset.match,
        });
      });
    });

    eventsList.querySelectorAll(".sim-event-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const eid = Number(btn.dataset.eid);
        btn.disabled = true;
        try {
          const res = await api(`/api/sports/events/${eid}/simulate`, { method: "POST" });
          toast(`${res.message} (ставок: ${res.settled_bets_count})`, "success");
          await Promise.all([loadMe(), loadEvents(), loadMyBets(), loadTransactions()]);
        } catch (err) {
          toast(err.message, "error");
          btn.disabled = false;
        }
      });
    });
  }

  function renderMyBets() {
    const eventsList = document.getElementById("events-list");
    const betsList = document.getElementById("my-bets-list");
    eventsList.classList.add("hidden");
    betsList.classList.remove("hidden");

    if (!state.myBets.length) {
      betsList.innerHTML = `<div class="card-block muted">У вас пока нет ставок. Выберите матч в линии и нажмите на коэффициент!</div>`;
      return;
    }

    const statusLabels = {
      pending: "⏳ В игре",
      won: "✅ Выигрыш",
      lost: "❌ Проигрыш",
      refunded: "↩️ Возврат",
    };

    betsList.innerHTML = state.myBets
      .map((b) => {
        const payoutText =
          b.status === "won"
            ? `+${formatStars(b.payout)} ⭐`
            : b.status === "pending"
            ? `До ${formatStars(b.potential_win)} ⭐`
            : `${formatStars(b.payout)} ⭐`;
        return `
        <article class="bet-card">
          <div class="event-top">
            <span class="event-league">${escapeHtml(b.sport_label)} • ${escapeHtml(b.league)}</span>
            <span class="bet-status ${escapeHtml(b.status)}">${statusLabels[b.status] || b.status}</span>
          </div>
          <div style="font-weight:700;margin-bottom:6px;">
            ${escapeHtml(b.home_emoji)} ${escapeHtml(b.team_home)} — ${escapeHtml(b.team_away)} ${escapeHtml(b.away_emoji)}
            ${b.event_status !== "upcoming" ? `(${b.score_home}:${b.score_away})` : ""}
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

  function renderInventory() {
    const summary = document.getElementById("inventory-summary");
    summary.textContent = `В наличии: ${state.inventory.owned_count} шт. на сумму ${formatStars(
      state.inventory.total_owned_value
    )} ⭐`;

    const grid = document.getElementById("inventory-grid");
    const items = state.inventory.items || [];
    if (!items.length) {
      grid.innerHTML = `<div class="card-block muted" style="grid-column:1/-1;">Инвентарь пуст. Откройте кейс!</div>`;
    } else {
      grid.innerHTML = items
        .map((item) => {
          const isOwned = item.status === "owned";
          const statusNote =
            item.status === "withdraw_pending"
              ? `<div class="small muted" style="text-align:center;">⏳ На выводе</div>`
              : item.status === "withdrawn"
              ? `<div class="small muted" style="text-align:center;">✅ Выведен</div>`
              : "";
          return `
          <div class="inv-card rarity-${escapeHtml(item.rarity)}">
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

      grid.querySelectorAll(".inv-sell-btn").forEach((btn) => {
        btn.addEventListener("click", () => sellInventoryItem(Number(btn.dataset.id), btn));
      });
      grid.querySelectorAll(".inv-withdraw-btn").forEach((btn) => {
        btn.addEventListener("click", () => openWithdrawModal(Number(btn.dataset.id)));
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
    document.getElementById("profile-name").textContent = state.me.first_name || "Игрок";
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

    const botUser = state.me.bot_username || "your_gift_zona_bot";
    document.getElementById("ref-link-input").value = `https://t.me/${botUser}?start=ref_${state.me.tg_id}`;

    const adminSec = document.getElementById("admin-section");
    if (state.me.is_admin) {
      adminSec.classList.remove("hidden");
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
      setBalance(res.new_balance);
      toast(res.message, "success");
      haptic("success");
      await Promise.all([loadInventory(), loadTransactions()]);
    } catch (err) {
      toast(err.message, "error");
      if (btnEl) btnEl.disabled = false;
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

  // --- Bet Slip ---
  function openBetSlip(bet) {
    state.selectedBet = bet;
    renderEvents();
    document.getElementById("slip-match").textContent = bet.match;
    document.getElementById("slip-selection").textContent = `${bet.label} @ ${bet.odds.toFixed(2)}`;
    document.getElementById("bet-slip").classList.remove("hidden");
    updateSlipPotential();
    haptic("light");
  }

  function closeBetSlip() {
    state.selectedBet = null;
    document.getElementById("bet-slip").classList.add("hidden");
    if (state.sportsFilter !== "my_bets") renderEvents();
  }

  function updateSlipPotential() {
    if (!state.selectedBet) return;
    const stake = Math.max(0, Number(document.getElementById("slip-stake-input").value || 0));
    const pot = Math.round(stake * state.selectedBet.odds);
    document.getElementById("slip-potential").textContent = `${formatStars(pot)} ⭐`;
    document.getElementById("place-bet-btn").textContent = `Поставить ${formatStars(stake)} ⭐`;
  }

  async function submitBet() {
    if (!state.selectedBet) return;
    const stake = Number(document.getElementById("slip-stake-input").value || 0);
    if (stake < 10) {
      toast("Минимальная ставка — 10 ⭐", "error");
      return;
    }
    const btn = document.getElementById("place-bet-btn");
    btn.disabled = true;
    try {
      const res = await api("/api/sports/bets", {
        method: "POST",
        body: JSON.stringify({
          event_id: state.selectedBet.eventId,
          market: state.selectedBet.market,
          selection: state.selectedBet.selection,
          stake,
        }),
      });
      setBalance(res.new_balance);
      toast(res.message, "success");
      haptic("success");
      closeBetSlip();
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

    if (tab !== "sports") {
      document.getElementById("bet-slip").classList.add("hidden");
    } else if (state.selectedBet) {
      document.getElementById("bet-slip").classList.remove("hidden");
    }

    if (tab === "inventory") loadInventory();
    if (tab === "sports") loadEvents();
    if (tab === "profile") {
      loadTransactions();
      loadAdminWithdrawals();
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
    loadEvents();
  });

  document.getElementById("seed-sports-btn").addEventListener("click", async () => {
    try {
      const res = await api("/api/sports/seed-round", { method: "POST" });
      toast(res.message, "success");
      await loadEvents();
    } catch (err) {
      toast(err.message, "error");
    }
  });

  document.getElementById("close-slip-btn").addEventListener("click", closeBetSlip);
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
      await Promise.all([loadMe(), loadTransactions()]);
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
      await Promise.all([loadMe(), loadTransactions()]);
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
      await Promise.all([loadMe(), loadTransactions()]);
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

  document.getElementById("refresh-admin-btn").addEventListener("click", loadAdminWithdrawals);

  // --- Bootstrap ---
  async function init() {
    try {
      await loadMe();
      await Promise.all([loadDrops(), loadCases(), loadEvents(), loadInventory()]);
      setInterval(() => {
        loadDrops().catch(() => {});
      }, 15000);
    } catch (err) {
      toast(`Ошибка загрузки: ${err.message}`, "error");
    }
  }

  init();
})();
