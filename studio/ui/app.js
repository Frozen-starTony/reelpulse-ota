/**
 * Fisch Studio — Noir Guitar Controller & pywebview Bridge Client
 */
let API = null;
let themes = [];
let themeCfg = {
  themeId: "noir-guitar",
  accent: "#ffffff",
  accent2: "#a1a1aa",
  bg: "#050506",
  surface: "rgba(11, 11, 13, 0.78)",
  surfaceSolid: "#0c0c0e",
  border: "rgba(255, 255, 255, 0.09)",
  text: "#f4f4f6",
  muted: "#8a8a93",
  wallpaper: "",
  dim: 0.42,
  blur: 0,
  parallax: 0.45,
  animMode: "full",
  bgEffect: "strings",
  fontFamily: "inter",
  uiRadius: "soft",
  cardOpacity: 0.78,
  sfxPreset: "guitar-harmonic",
  sfxVolume: 0.7,
  sfxCustom: "",
  sfxByRarity: {
    common: "guitar-harmonic",
    rare: "crystal-bell",
    mythic: "soft-chime",
    pause: "osu-normal",
    goal: "goal-chord",
  },
  sfxCustomMap: {},
  closeToTray: true,
  minimizeToTray: false,
  alwaysOnTop: false,
  miniMode: false,
  onboarded: false,
};
let lastCatches = -1;
let liveState = {};
let saveTimer = null;
let pollTimer = null;
let currentHwid = "";

// ── Helpers ──────────────────────────────────────────────────────────────────
function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function updateRangeFill(el) {
  if (!el) return;
  const min = Number(el.min || 0);
  const max = Number(el.max || 100);
  const val = Number(el.value || 0);
  const pct = max > min ? ((val - min) / (max - min)) * 100 : 0;
  el.style.setProperty("--p", `${Math.max(0, Math.min(100, pct)).toFixed(1)}%`);
}

function syncAllRanges() {
  document.querySelectorAll('input[type="range"]').forEach(updateRangeFill);
}

function onRangeInput(el, labelId) {
  updateRangeFill(el);
  syncLbl(labelId, el.value);
}

function syncLbl(id, val) {
  const el = document.getElementById(id);
  if (el) el.textContent = val;
}

function ahkColorToHex(val) {
  const clean = String(val || "").trim().replace(/^0x/i, "").replace(/^#/, "");
  if (/^[0-9a-fA-F]{6}$/.test(clean)) return "#" + clean.toLowerCase();
  return "";
}

function hexToAhkColor(hex) {
  const clean = String(hex || "").trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{6}$/.test(clean)) return "0x" + clean.toUpperCase();
  return "";
}

function syncColorFromPicker(inputId, hex) {
  const txt = document.getElementById(inputId);
  if (txt) txt.value = hexToAhkColor(hex);
}

function syncPickerFromText(pickerId, val) {
  const pk = document.getElementById(pickerId);
  const hex = ahkColorToHex(val);
  if (pk && hex) pk.value = hex;
}

// ── Toasts ───────────────────────────────────────────────────────────────────
function toast(msg) {
  const host = document.getElementById("toastHost");
  if (!host) return;
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = msg;
  host.appendChild(el);
  requestAnimationFrame(() => el.classList.add("show"));
  setTimeout(() => {
    el.classList.remove("show");
    el.classList.add("hide");
    setTimeout(() => el.remove(), 220);
  }, 2200);
}

// ── Custom Dark Modal (replaces prompt/confirm) ──────────────────────────────
let modalResolver = null;

function closeModal(result) {
  const bd = document.getElementById("modalBackdrop");
  bd.classList.remove("open");
  bd.setAttribute("aria-hidden", "true");
  const r = modalResolver;
  modalResolver = null;
  if (r) r(result);
}

function openModal({ title, text = "", input = false, defaultValue = "", okText = "Готово", danger = false }) {
  return new Promise((resolve) => {
    modalResolver = resolve;
    const bd = document.getElementById("modalBackdrop");
    const tEl = document.getElementById("modalTitle");
    const pEl = document.getElementById("modalText");
    const inp = document.getElementById("modalInput");
    const okBtn = document.getElementById("modalOk");
    const cancelBtn = document.getElementById("modalCancel");

    tEl.textContent = title;
    pEl.textContent = text;
    pEl.style.display = text ? "block" : "none";
    inp.style.display = input ? "block" : "none";
    inp.value = defaultValue;
    okBtn.textContent = okText;
    okBtn.className = danger ? "btn btn-danger" : "btn btn-primary";

    bd.classList.add("open");
    bd.setAttribute("aria-hidden", "false");

    const finishOk = () => closeModal(input ? inp.value.trim() : true);
    const finishCancel = () => closeModal(input ? null : false);

    okBtn.onclick = finishOk;
    cancelBtn.onclick = finishCancel;
    bd.onclick = (e) => { if (e.target === bd) finishCancel(); };
    inp.onkeydown = (e) => {
      if (e.key === "Enter") { e.preventDefault(); finishOk(); }
      if (e.key === "Escape") { e.preventDefault(); finishCancel(); }
    };

    setTimeout(() => {
      if (input) { inp.focus(); inp.select(); }
      else okBtn.focus();
    }, 30);
  });
}

// ── Navigation & sliding indicators ──────────────────────────────────────────
function updateNavIndicator() {
  const nav = document.getElementById("sidebarNav");
  const ind = document.getElementById("navIndicator");
  const active = nav ? nav.querySelector(".nav-item.active") : null;
  if (!ind || !active) return;
  ind.style.transform = `translateY(${active.offsetTop}px)`;
  ind.style.height = `${active.offsetHeight}px`;
}

function updateSegPill(mode) {
  const pill = document.getElementById("segPill");
  if (!pill) return;
  const order = { full: 0, minimal: 1, static: 2 };
  const idx = order[mode] ?? 0;
  pill.style.transform = `translateX(${idx * 100}%)`;
}

// ── Custom Noir Dropdowns (RpSelect — portal menu, zero native popups) ──────
const RpSelect = (() => {
  let portal = null;
  let activeSelect = null;
  let activeWrap = null;
  let hoverIdx = -1;
  const instances = new Map();

  function ensurePortal() {
    if (portal) return portal;
    portal = document.createElement("div");
    portal.className = "rp-menu";
    portal.setAttribute("role", "listbox");
    document.body.appendChild(portal);
    document.addEventListener("mousedown", (e) => {
      if (!activeSelect) return;
      if (portal.contains(e.target) || (activeWrap && activeWrap.contains(e.target))) return;
      close();
    });
    window.addEventListener("resize", close);
    window.addEventListener("keydown", (e) => {
      if (!activeSelect) return;
      const opts = Array.from(portal.querySelectorAll(".rp-option"));
      if (e.key === "Escape") { e.preventDefault(); close(); return; }
      if (e.key === "ArrowDown") {
        e.preventDefault();
        hoverIdx = Math.min(opts.length - 1, hoverIdx + 1);
        paintHover(opts);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        hoverIdx = Math.max(0, hoverIdx - 1);
        paintHover(opts);
        return;
      }
      if (e.key === "Enter" && hoverIdx >= 0 && opts[hoverIdx]) {
        e.preventDefault();
        opts[hoverIdx].click();
      }
    });
    return portal;
  }

  function paintHover(opts) {
    opts.forEach((el, i) => {
      el.classList.toggle("hovered", i === hoverIdx);
      if (i === hoverIdx) el.scrollIntoView({ block: "nearest" });
    });
  }

  function syncButton(sel) {
    const inst = instances.get(sel);
    if (!inst) return;
    const opt = sel.options[sel.selectedIndex];
    inst.valEl.textContent = opt ? opt.textContent : "—";
  }

  function close() {
    if (!portal) return;
    portal.classList.remove("open");
    if (activeWrap) activeWrap.classList.remove("open");
    activeSelect = null;
    activeWrap = null;
    hoverIdx = -1;
  }

  function positionMenu(anchor) {
    const r = anchor.getBoundingClientRect();
    portal.style.width = `${Math.round(r.width)}px`;
    portal.style.left = `${Math.round(r.left)}px`;
    const estH = Math.min(240, portal.offsetHeight || portal.scrollHeight);
    const spaceBelow = window.innerHeight - r.bottom - 12;
    const openUp = spaceBelow < estH && r.top > spaceBelow;
    portal.classList.toggle("drop-up", openUp);
    if (openUp) {
      portal.style.top = `${Math.max(10, Math.round(r.top - estH - 6))}px`;
    } else {
      portal.style.top = `${Math.round(r.bottom + 6)}px`;
    }
  }

  function open(sel, wrap) {
    ensurePortal();
    if (activeSelect === sel) { close(); return; }
    close();
    activeSelect = sel;
    activeWrap = wrap;
    wrap.classList.add("open");

    const curVal = sel.value;
    hoverIdx = Math.max(0, sel.selectedIndex);
    portal.innerHTML = Array.from(sel.options).map((o, idx) => {
      const isSel = o.value === curVal;
      return `<button type="button" class="rp-option ${isSel ? "selected" : ""} ${idx === hoverIdx ? "hovered" : ""}" data-val="${esc(o.value)}" role="option" aria-selected="${isSel}">
        <span class="rp-option-lbl">${esc(o.textContent)}</span>
        <svg class="rp-option-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
      </button>`;
    }).join("");

    portal.querySelectorAll(".rp-option").forEach((btn) => {
      btn.addEventListener("click", () => {
        const val = btn.dataset.val;
        if (sel.value !== val) {
          sel.value = val;
          syncButton(sel);
          sel.dispatchEvent(new Event("change", { bubbles: true }));
        }
        close();
      });
    });

    positionMenu(wrap);
    requestAnimationFrame(() => {
      portal.classList.add("open");
      const activeOpt = portal.querySelector(".rp-option.selected");
      if (activeOpt) activeOpt.scrollIntoView({ block: "nearest" });
    });
  }

  function enhance(sel) {
    if (!sel || instances.has(sel)) { syncButton(sel); return; }
    sel.classList.add("rp-native-hidden");
    sel.setAttribute("tabindex", "-1");
    sel.setAttribute("aria-hidden", "true");

    const wrap = document.createElement("div");
    wrap.className = "rp-select";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "rp-select-btn";
    btn.innerHTML = `<span class="rp-select-val">—</span>
      <svg class="rp-select-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>`;
    wrap.appendChild(btn);
    sel.parentNode.insertBefore(wrap, sel.nextSibling);

    const valEl = btn.querySelector(".rp-select-val");
    instances.set(sel, { wrap, btn, valEl });

    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      open(sel, wrap);
    });
    sel.addEventListener("change", () => syncButton(sel));
    syncButton(sel);
  }

  function enhanceAll() {
    document.querySelectorAll("select.ctrl").forEach(enhance);
    document.querySelectorAll(".view").forEach((v) => {
      if (!v.dataset.rpScroll) {
        v.dataset.rpScroll = "1";
        v.addEventListener("scroll", close, { passive: true });
      }
    });
  }

  function refresh(sel) {
    if (sel) syncButton(sel);
    else instances.forEach((_, s) => syncButton(s));
  }

  function openById(id) {
    const sel = document.getElementById(id);
    const inst = sel && instances.get(sel);
    if (sel && inst) open(sel, inst.wrap);
  }

  return { enhanceAll, refresh, close, openById };
})();

function switchTab(tab) {
  RpSelect.close();
  const navKey = tab === "catches" ? "beta" : tab;
  document.querySelectorAll(".nav-item[data-tab]").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === navKey);
  });
  document.querySelectorAll(".view").forEach((v) => {
    v.classList.toggle("active", v.id === `view-${tab}`);
  });
  updateNavIndicator();
  if (tab === "catches") loadTrackerState();
}

// ── Chat Catch Tracker (Roblox OCR + Rarity Stats) ───────────────────────────
let cropSaveTimer = null;
const TR_STATUS_MAP = {
  idle: "Выключен",
  waiting_nick: "Укажи свой ник в Roblox",
  waiting_roblox: "Ожидание окна Roblox",
  scanning: "Сканирует чат Roblox",
  error: "Ошибка OCR",
};

function renderTracker(snap) {
  if (!snap) return;
  const cfg = snap.config || {};
  const nickEl = document.getElementById("trNick");
  if (nickEl && document.activeElement !== nickEl) nickEl.value = cfg.nick || "";
  const enEl = document.getElementById("trEnabled");
  const youEl = document.getElementById("trIncludeYou");
  if (enEl) enEl.checked = cfg.enabled !== false;
  if (youEl) youEl.checked = cfg.includeYou !== false;

  const stEl = document.getElementById("trStatusText");
  if (stEl) stEl.textContent = `Статус: ${TR_STATUS_MAP[snap.status] || snap.status || "—"}`;
  const msEl = document.getElementById("trScanMs");
  if (msEl) msEl.textContent = snap.last_scan_ms ? `OCR ${snap.last_scan_ms} мс` : "—";

  document.getElementById("trTotal").textContent = String(snap.total || 0);
  document.getElementById("trRate").textContent = Number(snap.rate || 0).toFixed(1);

  const last = snap.last_catch;
  const lastEl = document.getElementById("trLastBadge");
  if (lastEl) {
    if (last) {
      lastEl.innerHTML = `<span class="rar-dot" style="background:${esc(last.color || "#a1a1aa")}"></span><span>${esc(last.rarity || "Unknown")}</span>`;
    } else {
      lastEl.innerHTML = `<span class="rar-dot" style="background:#52525b"></span><span>—</span>`;
    }
  }

  const grid = document.getElementById("rarityGrid");
  const order = snap.rarity_order || [];
  const meta = snap.rarity_meta || {};
  const counts = snap.by_rarity || {};
  if (grid && order.length) {
    grid.innerHTML = order.map((r) => {
      const cnt = Number(counts[r] || 0);
      const m = meta[r] || { label: r, color: "#8a8a93" };
      return `<div class="rar-row ${cnt > 0 ? "nonzero" : ""}">
        <span class="rar-dot" style="background:${esc(m.color)}"></span>
        <span class="rar-name">${esc(m.label)}</span>
        <span class="rar-cnt">${cnt}</span>
      </div>`;
    }).join("");
  }

  const feed = document.getElementById("catchFeed");
  const hist = snap.history || [];
  document.getElementById("trFeedCount").textContent = `${hist.length} записей`;
  if (feed) {
    if (!hist.length) {
      feed.innerHTML = '<div class="feed-empty">Пока пусто. Введи свой ник и начни ловить.</div>';
    } else {
      feed.innerHTML = hist.map((c) => `
        <div class="feed-item">
          <span class="feed-time">${esc(c.time || "")}</span>
          <span class="rar-dot" style="background:${esc(c.color || "#8a8a93")}"></span>
          <span class="feed-fish" title="${esc(c.raw || "")}">${esc(c.fish || "")}</span>
          <span class="feed-rar">${esc(c.rarity || "")}</span>
        </div>
      `).join("");
    }
  }

  const crop = cfg.crop || { x: 0, y: 0.05, w: 0.34, h: 0.34 };
  const setCrop = (id, lid, val) => {
    const el = document.getElementById(id);
    if (!el) return;
    const pct = Math.round(val * 100);
    el.value = pct;
    syncLbl(lid, `${pct}%`);
    updateRangeFill(el);
  };
  setCrop("trCropX", "vCx", crop.x);
  setCrop("trCropY", "vCy", crop.y);
  setCrop("trCropW", "vCw", crop.w);
  setCrop("trCropH", "vCh", crop.h);

  window.__lastTrackerSnap = snap;
  if (typeof renderFilteredFeed === "function") renderFilteredFeed();
  if (typeof renderAnalyticsChart === "function") renderAnalyticsChart(snap);
  if (typeof renderTopFish === "function") renderTopFish(snap);
  if (typeof renderSessions === "function") renderSessions(snap);
  if (typeof syncGoalInputs === "function") syncGoalInputs(snap);
  if (typeof updateHomeGoal === "function") updateHomeGoal(snap);
}

async function loadTrackerState() {
  if (!API || !API.get_tracker_state) return;
  try {
    renderTracker(await API.get_tracker_state());
  } catch (e) {}
}

async function saveTrackerNick() {
  if (!API || !API.save_tracker_config) return;
  const nick = (document.getElementById("trNick").value || "").trim();
  const res = await API.save_tracker_config({ nick, enabled: true });
  if (res && res.ok) {
    renderTracker(res.state);
    toast(nick ? `Ник сохранён: ${nick}` : "Ник очищен (считаю «You caught»)");
  }
}

async function saveTrackerToggle() {
  if (!API || !API.save_tracker_config) return;
  const enabled = document.getElementById("trEnabled").checked;
  const includeYou = document.getElementById("trIncludeYou").checked;
  const res = await API.save_tracker_config({ enabled, includeYou });
  if (res && res.ok) renderTracker(res.state);
}

function onCropSlider() {
  const x = Number(document.getElementById("trCropX").value) / 100;
  const y = Number(document.getElementById("trCropY").value) / 100;
  const w = Number(document.getElementById("trCropW").value) / 100;
  const h = Number(document.getElementById("trCropH").value) / 100;
  syncLbl("vCx", `${Math.round(x * 100)}%`);
  syncLbl("vCy", `${Math.round(y * 100)}%`);
  syncLbl("vCw", `${Math.round(w * 100)}%`);
  syncLbl("vCh", `${Math.round(h * 100)}%`);
  syncAllRanges();
  clearTimeout(cropSaveTimer);
  cropSaveTimer = setTimeout(async () => {
    if (API && API.save_tracker_config) {
      await API.save_tracker_config({ crop: { x, y, w, h } });
    }
  }, 180);
}

async function openChatZoneSelector() {
  if (!API || !API.open_chat_zone_selector) {
    toast("Перезапусти ReelPulse для выбора зоны");
    return;
  }
  const res = await API.open_chat_zone_selector();
  if (!res || !res.ok) {
    toast(res && res.error ? res.error : "Не удалось открыть редактор зоны");
    return;
  }
  toast("Подгони рамку поверх чата Roblox и жми Enter");
}

window.__onChatZoneSaved = async function (payload) {
  if (payload && payload.crop) {
    const c = payload.crop;
    const setSl = (id, lbl, val) => {
      const el = document.getElementById(id);
      if (el) el.value = Math.round(val * 100);
      syncLbl(lbl, `${Math.round(val * 100)}%`);
    };
    setSl("trCropX", "vCx", c.x);
    setSl("trCropY", "vCy", c.y);
    setSl("trCropW", "vCw", c.w);
    setSl("trCropH", "vCh", c.h);
    syncAllRanges();
  }
  toast("Зона чата сохранена — проверяю OCR…");
  await testChatScan();
};

async function testChatScan() {
  if (!API || !API.test_tracker_scan) return;
  toast("Читаю чат Roblox…");
  const res = await API.test_tracker_scan();
  const box = document.getElementById("ocrTestBox");
  const img = document.getElementById("ocrPreviewImg");
  const lines = document.getElementById("ocrLines");
  if (!res || !res.ok) {
    toast(res && res.error ? res.error : "Ошибка сканирования");
    return;
  }
  box.style.display = "block";
  if (res.preview_url) img.src = res.preview_url;
  lines.textContent = (res.lines && res.lines.length)
    ? `(${res.ms} мс · твоих уловов: ${res.matched} · других игроков: ${res.other_catches || 0})\n` + res.lines.join("\n")
    : `(${res.ms} мс) Текст не найден — открой чат в Roblox (клавиша / или кнопка чата) и проверь зону.`;
}

async function resetTrackerStats() {
  const ok = await openModal({
    title: "Сбросить статистику чата?",
    text: "Счётчик пойманных рыб, редкости и лента за сессию будут очищены.",
    okText: "Сбросить",
    danger: true,
  });
  if (!ok || !API || !API.reset_tracker_stats) return;
  const res = await API.reset_tracker_stats();
  if (res && res.ok) {
    renderTracker(res.state);
    lastCatches = 0;
    toast("Статистика очищена");
  }
}

// ── Zen Wallpaper-Only Mode + Premium Orbital DVD REELPULSE Screensaver ──────
const _DVD_COLORS = ["#f8fafc", "#67e8f9", "#c4b5fd", "#f9a8d4", "#6ee7b7", "#fcd34d", "#93c5fd", "#fda4af"];
const _DVD_TRAIL_N = 5;
let _zenRaf = 0;
let _zenClockTimer = 0;
let _dvdTrailEls = [];
let _dvdHistory = [];
let _dvdState = { x: 100, y: 90, vx: 118, vy: 88, ci: 0, lastTs: 0, frame: 0 };

function _updateZenClock() {
  const c = document.getElementById("zenClock");
  if (!c) return;
  const now = new Date();
  c.textContent = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
}

function _ensureDvdTrail() {
  if (_dvdTrailEls.length) return;
  const host = document.getElementById("zenTrail");
  if (!host) return;
  host.innerHTML = "";
  _dvdTrailEls = [];
  for (let i = 0; i < _DVD_TRAIL_N; i++) {
    const g = document.createElement("span");
    g.className = "zen-ghost";
    g.textContent = "REELPULSE";
    g.style.fontStyle = "italic";
    g.style.opacity = "0";
    host.appendChild(g);
    _dvdTrailEls.push(g);
  }
}

function _triggerCornerBurst(cx, cy, color) {
  const rp = document.getElementById("zenRipple");
  if (!rp) return;
  rp.style.left = `${cx}px`;
  rp.style.top = `${cy}px`;
  rp.style.borderColor = color;
  rp.classList.remove("burst");
  void rp.offsetWidth;
  rp.classList.add("burst");
}

function _dvdStep(ts) {
  if (!document.body.classList.contains("zen-mode")) {
    _zenRaf = 0;
    return;
  }
  const el = document.getElementById("zenDvd");
  const host = document.getElementById("zenOverlay");
  if (!el || !host) { _zenRaf = 0; return; }
  if (!_dvdState.lastTs) _dvdState.lastTs = ts;
  const dt = Math.min(0.05, Math.max(0.001, (ts - _dvdState.lastTs) / 1000));
  _dvdState.lastTs = ts;

  const pad = 10;
  const maxX = Math.max(pad, host.clientWidth - el.offsetWidth - pad);
  const maxY = Math.max(pad, host.clientHeight - el.offsetHeight - pad);
  let nx = _dvdState.x + _dvdState.vx * dt;
  let ny = _dvdState.y + _dvdState.vy * dt;
  let hitX = false;
  let hitY = false;

  if (nx <= pad) { nx = pad; _dvdState.vx = Math.abs(_dvdState.vx); hitX = true; }
  else if (nx >= maxX) { nx = maxX; _dvdState.vx = -Math.abs(_dvdState.vx); hitX = true; }
  if (ny <= pad) { ny = pad; _dvdState.vy = Math.abs(_dvdState.vy); hitY = true; }
  else if (ny >= maxY) { ny = maxY; _dvdState.vy = -Math.abs(_dvdState.vy); hitY = true; }

  _dvdState.x = nx;
  _dvdState.y = ny;

  if (hitX || hitY) {
    _dvdState.ci = (_dvdState.ci + 1) % _DVD_COLORS.length;
    const col = _DVD_COLORS[_dvdState.ci];
    el.style.color = col;
    el.classList.remove("wall-hit");
    void el.offsetWidth;
    el.classList.add("wall-hit");
    // Celebrate corner hits (or near-corner within 14px)
    const nearX = (nx <= pad + 14) || (nx >= maxX - 14);
    const nearY = (ny <= pad + 14) || (ny >= maxY - 14);
    if (nearX && nearY) {
      _triggerCornerBurst(nx + el.offsetWidth / 2, ny + el.offsetHeight / 2, col);
    }
  }
  el.style.transform = `translate3d(${nx.toFixed(1)}px, ${ny.toFixed(1)}px, 0)`;

  // Soft motion echo trail sampled every 3 frames
  _dvdState.frame++;
  if (_dvdState.frame % 3 === 0) {
    _dvdHistory.unshift({ x: nx + 32, y: ny, c: _DVD_COLORS[_dvdState.ci] });
    if (_dvdHistory.length > _DVD_TRAIL_N) _dvdHistory.length = _DVD_TRAIL_N;
    for (let i = 0; i < _dvdTrailEls.length; i++) {
      const h = _dvdHistory[i];
      const g = _dvdTrailEls[i];
      if (!h) { g.style.opacity = "0"; continue; }
      g.style.color = h.c;
      g.style.opacity = String((0.18 * (1 - i / _DVD_TRAIL_N)).toFixed(3));
      g.style.transform = `translate3d(${h.x.toFixed(1)}px, ${h.y.toFixed(1)}px, 0) scale(${(1 - i * 0.02).toFixed(3)})`;
    }
  }

  _zenRaf = requestAnimationFrame(_dvdStep);
}

function toggleZenMode(forceState) {
  const on = typeof forceState === "boolean"
    ? forceState
    : !document.body.classList.contains("zen-mode");
  document.body.classList.toggle("zen-mode", on);
  const btn = document.getElementById("zenBtn");
  if (btn) btn.classList.toggle("active", on);
  const ov = document.getElementById("zenOverlay");
  if (ov) ov.setAttribute("aria-hidden", on ? "false" : "true");
  if (on) {
    _ensureDvdTrail();
    _dvdHistory = [];
    _updateZenClock();
    if (_zenClockTimer) clearInterval(_zenClockTimer);
    _zenClockTimer = setInterval(_updateZenClock, 10000);
    const el = document.getElementById("zenDvd");
    if (el) {
      el.style.color = _DVD_COLORS[_dvdState.ci];
      _dvdState.lastTs = 0;
    }
    if (!_zenRaf) _zenRaf = requestAnimationFrame(_dvdStep);
  } else {
    if (_zenRaf) { cancelAnimationFrame(_zenRaf); _zenRaf = 0; }
    if (_zenClockTimer) { clearInterval(_zenClockTimer); _zenClockTimer = 0; }
  }
}

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && document.body.classList.contains("zen-mode")) {
    toggleZenMode(false);
  }
});

// ── Collapsible Sidebar Drawer (animated icon rail) ──────────────────────────
function toggleSidebar(forceState) {
  const collapse = typeof forceState === "boolean"
    ? forceState
    : !document.body.classList.contains("sidebar-collapsed");
  document.body.classList.toggle("sidebar-collapsed", collapse);
  try { localStorage.setItem("rp_sidebar_collapsed", collapse ? "1" : "0"); } catch (e) {}
  setTimeout(() => {
    try {
      const act = document.querySelector(".nav-item.active");
      const ind = document.getElementById("navIndicator");
      if (act && ind) {
        ind.style.transform = `translateY(${act.offsetTop}px)`;
        ind.style.height = `${act.offsetHeight}px`;
      }
    } catch (e) {}
  }, 160);
}
try {
  if (localStorage.getItem("rp_sidebar_collapsed") === "1") {
    document.body.classList.add("sidebar-collapsed");
  }
} catch (e) {}

// ── Actions ──────────────────────────────────────────────────────────────────
function winAction(act) { if (API) API.window_action(act); }

function cmdEngine(cmd) {
  if (!API) return;
  API.send_cmd(cmd);
  if (cmd === "reload") toast("Перезагрузка движка…");
  if (cmd === "arm") toast("Переключаю в Roblox…");
}

function copyHwid() {
  if (!currentHwid) return toast("HWID ещё не получен");
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(currentHwid).then(() => toast("HWID скопирован")).catch(() => fallbackCopy(currentHwid));
  } else {
    fallbackCopy(currentHwid);
  }
}

function fallbackCopy(text) {
  const ta = document.createElement("textarea");
  ta.value = text;
  document.body.appendChild(ta);
  ta.select();
  try { document.execCommand("copy"); toast("HWID скопирован"); } catch (e) {}
  ta.remove();
}

function getCustomSfxUrl() {
  return themeCfg.sfxCustom ? `/sounds/${encodeURIComponent(themeCfg.sfxCustom)}` : "";
}

// ── Smooth Cinematic Splash Controller (~3.4s ease-out progress) ─────────────
const SPLASH_DURATION_MS = 3300;
const splashBootAt = performance.now();
let splashBackendReady = false;
let splashClosed = false;
let splashLastStage = "";

const SPLASH_STAGES = [
  [0.00, "Инициализация студии…"],
  [0.24, "Калибровка 6 струн…"],
  [0.52, "Загрузка профилей и тем…"],
  [0.78, "Синхронизация с движком…"],
  [0.96, "Готово"],
];

function easeOutCubic(t) {
  return 1 - Math.pow(1 - t, 3);
}

let splashTimer = null;

function tickSplash() {
  if (splashClosed) {
    clearInterval(splashTimer);
    return;
  }
  const now = performance.now();
  const fill = document.getElementById("splashFill");
  const st = document.getElementById("splashStatus");
  const raw = Math.max(0, Math.min(1, (now - splashBootAt) / SPLASH_DURATION_MS));
  // Cap gently at 92% until backend API finishes initializing
  const target = splashBackendReady ? raw : Math.min(0.92, raw);
  const eased = easeOutCubic(target);
  if (fill) fill.style.width = `${(eased * 100).toFixed(1)}%`;

  let stageLabel = SPLASH_STAGES[0][1];
  for (const [thr, lbl] of SPLASH_STAGES) {
    if (eased >= thr) stageLabel = lbl;
  }
  if (st && stageLabel !== splashLastStage) {
    splashLastStage = stageLabel;
    st.textContent = stageLabel;
  }

  if (splashBackendReady && raw >= 1) {
    clearInterval(splashTimer);
    dismissSplash();
  }
}

function dismissSplash() {
  if (splashClosed) return;
  splashClosed = true;
  clearInterval(splashTimer);
  const sp = document.getElementById("splashScreen");
  const fill = document.getElementById("splashFill");
  const st = document.getElementById("splashStatus");
  if (fill) fill.style.width = "100%";
  if (st) st.textContent = "Готово";
  document.body.classList.add("app-ready");
  // Auto-open the sleek Studio License & HWID modal if no verified key yet
  setTimeout(async () => {
    try {
      if (API && API.get_license_info) {
        const li = await API.get_license_info();
        if (li && !li.licensed) openLicenseModal();
      }
    } catch (e) {}
  }, 450);
  if (sp) {
    sp.classList.add("done");
    sp.setAttribute("aria-hidden", "true");
    setTimeout(() => { sp.style.display = "none"; }, 820);
  }
  try { if (window.GuitarFX) window.GuitarFX.strum(8.5, 58); } catch (e) {}
}

function testStrumOnly() {
  if (window.GuitarFX) window.GuitarFX.strum(10, 34);
}

// Use setInterval (NOT rAF) so splash never freezes when window is occluded/unfocused
splashTimer = setInterval(tickSplash, 32);
tickSplash();
setTimeout(() => { if (!splashClosed) dismissSplash(); }, 6500);

function handleStartStop() {
  if (window.GuitarFX) window.GuitarFX.strum(10, 34);
  if (!API) return;
  if (!liveState.licensed) {
    openLicenseModal();
    return;
  }
  if (liveState.running) {
    API.send_cmd("stop");
    toast("Остановлено");
  } else {
    API.send_cmd("start");
    toast("Запуск в Roblox…");
  }
}

// ── License Key & HWID Lock Screen + Live Countdown Timer ──────────────────
let licenseExpiresAt = null;
let licenseLocked = false;
let _licTimerInterval = null;

function fmtRemaining(sec) {
  const s = Math.max(0, Math.floor(sec));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const pad = (v) => String(v).padStart(2, "0");
  if (d > 0) return `${d}д ${pad(h)}:${pad(m)}`;
  return `${pad(h)}:${pad(m)}:${pad(r)}`;
}

function updateLicenseTimer() {
  const pill = document.getElementById("licTimerPill");
  const txt = document.getElementById("licTimerTxt");
  if (!pill || !txt) return;
  if (!liveState || !liveState.licensed) {
    pill.style.display = "none";
    return;
  }
  pill.style.display = "inline-flex";
  if (!licenseExpiresAt) {
    pill.className = "lic-timer-pill green";
    txt.textContent = "∞";
    pill.title = "Бессрочная лицензия";
    return;
  }
  const left = licenseExpiresAt - Math.floor(Date.now() / 1000);
  if (left <= 0) {
    pill.style.display = "none";
    if (!licenseLocked) {
      openLicenseModal(true);
      const msg = document.getElementById("licMsg");
      if (msg) { msg.className = "lic-msg err"; msg.textContent = "Срок действия ключа истёк — введите новый ключ."; }
    }
    return;
  }
  txt.textContent = fmtRemaining(left);
  // Color thresholds: > 30 min green, 15–30 min yellow, <= 15 min red pulsing
  let tone = "green";
  if (left > 1800) {
    tone = "green";
  } else if (left > 900) {
    tone = "yellow";
  } else {
    tone = "red";
  }
  pill.className = `lic-timer-pill ${tone}`;
  const dt = new Date(licenseExpiresAt * 1000);
  pill.title = `Лицензия истекает: ${dt.toLocaleString("ru-RU")}`;

  // Also keep the pill & subtitle inside the open License Modal ticking live every second
  const licBd = document.getElementById("licenseBackdrop");
  if (licBd && licBd.classList.contains("open")) {
    const mp = document.getElementById("licStatusPill");
    if (mp) {
      mp.textContent = `Осталось ${fmtRemaining(left)}`;
      mp.className = `lic-status-pill ${tone === "green" ? "ok" : (tone === "yellow" ? "warn" : "bad")}`;
    }
  }
}

if (!_licTimerInterval) {
  _licTimerInterval = setInterval(updateLicenseTimer, 1000);
}

function formatLicenseKeyInput(el) {
  if (!el) return;
  const raw = String(el.value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  let formatted = "";
  if (raw.startsWith("FISCH")) {
    const rest = raw.slice(5, 17);
    const groups = rest.match(/.{1,4}/g) || [];
    formatted = "FISCH" + (groups.length ? "-" + groups.join("-") : "");
  } else {
    const groups = raw.slice(0, 20).match(/.{1,4}/g) || [];
    formatted = groups.join("-");
  }
  if (el.value !== formatted) el.value = formatted;
}

async function openLicenseModal(forceLock = false) {
  const bd = document.getElementById("licenseBackdrop");
  if (!bd) return;
  bd.classList.add("open");
  bd.setAttribute("aria-hidden", "false");
  const msg = document.getElementById("licMsg");
  if (msg) { msg.className = "lic-msg"; msg.textContent = ""; }
  const info = await renderLicenseModal();
  const locked = Boolean(forceLock || (info && !info.licensed));
  licenseLocked = locked;
  bd.classList.toggle("locked", locked);
  const closeBtn = document.getElementById("licCloseBtn");
  if (closeBtn) closeBtn.style.display = locked ? "none" : "inline-flex";
  const inp = document.getElementById("licKeyInput");
  if (inp) setTimeout(() => inp.focus(), 60);
}

async function renderLicenseModal() {
  if (!API || !API.get_license_info) return null;
  const info = await API.get_license_info();
  if (!info) return null;
  const inp = document.getElementById("licKeyInput");
  const pill = document.getElementById("licStatusPill");
  const icon = document.getElementById("licIconBox");
  const bind = document.getElementById("licBindBadge");
  const hwidEl = document.getElementById("licHwidFull");
  const clrBtn = document.getElementById("licClearBtn");
  const actBtn = document.getElementById("licActivateBtn");
  const titleEl = document.getElementById("licTitle");
  const subEl = document.getElementById("licHeroSub");

  licenseExpiresAt = info.expires_at ? Number(info.expires_at) : null;
  if (info.hwid) currentHwid = info.hwid;
  if (hwidEl) hwidEl.textContent = info.hwid || "Получаем…";
  if (inp && info.key && !inp.value) inp.value = info.key;
  if (clrBtn) clrBtn.style.display = (info.key || info.verified_key) ? "inline-flex" : "none";

  if (info.licensed) {
    const leftNow = licenseExpiresAt ? Math.max(0, licenseExpiresAt - Date.now() / 1000) : null;
    const tone = leftNow === null ? "ok" : (leftNow > 1800 ? "ok" : (leftNow > 900 ? "warn" : "bad"));
    pill.className = `lic-status-pill ${tone}`;
    pill.textContent = leftNow !== null ? `Осталось ${fmtRemaining(leftNow)}` : "Навсегда";
    icon.className = "lic-icon ok";
    bind.className = "lic-bind-badge ok";
    bind.textContent = "Привязан к этому ПК";
    if (titleEl) titleEl.textContent = "Лицензия активна";
    if (subEl) {
      subEl.textContent = licenseExpiresAt
        ? `Действует до ${new Date(licenseExpiresAt * 1000).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}`
        : "Бессрочная лицензия · привязана к HWID";
    }
    if (actBtn) actBtn.textContent = "Проверить";
  } else if (info.expired) {
    pill.className = "lic-status-pill bad";
    pill.textContent = "Истёк";
    icon.className = "lic-icon bad";
    bind.className = "lic-bind-badge bad";
    bind.textContent = "Продлите ключ";
    if (titleEl) titleEl.textContent = "Срок ключа истёк";
    if (subEl) subEl.textContent = "Вставь новый ключ для продолжения работы";
    if (actBtn) actBtn.textContent = "Активировать";
  } else if (info.verified_key && info.verified_hwid && info.hwid && !info.hwid_match) {
    pill.className = "lic-status-pill bad";
    pill.textContent = "Чужой HWID";
    icon.className = "lic-icon bad";
    bind.className = "lic-bind-badge bad";
    bind.textContent = "Не совпадает";
    if (titleEl) titleEl.textContent = "Активация лицензии";
    if (subEl) subEl.textContent = "Ключ привязан к другому компьютеру";
    if (actBtn) actBtn.textContent = "Активировать";
  } else {
    pill.className = "lic-status-pill bad";
    pill.textContent = "Требуется ключ";
    icon.className = "lic-icon bad";
    bind.className = "lic-bind-badge";
    bind.textContent = info.hwid ? "Готов к привязке" : "Ожидание";
    if (titleEl) titleEl.textContent = "Активация лицензии";
    if (subEl) subEl.textContent = "Вставь ключ — он привяжется к этому ПК";
    if (actBtn) actBtn.textContent = "Активировать";
  }
  updateLicenseTimer();
  return info;
}

async function pasteLicenseKey() {
  const inp = document.getElementById("licKeyInput");
  if (!inp) return;
  try {
    const txt = await navigator.clipboard.readText();
    if (!txt) return toast("Буфер обмена пуст");
    inp.value = txt.trim();
    formatLicenseKeyInput(inp);
    inp.focus();
  } catch (e) {
    toast("Нажми Ctrl+V в поле ключа");
    inp.focus();
  }
}

async function submitLicenseKey() {
  if (!API || !API.activate_license) return;
  const inp = document.getElementById("licKeyInput");
  const btn = document.getElementById("licActivateBtn");
  const msg = document.getElementById("licMsg");
  const key = (inp ? inp.value : "").trim();
  if (!key) {
    if (msg) { msg.className = "lic-msg err"; msg.textContent = "Введите лицензионный ключ"; }
    if (inp) inp.focus();
    return;
  }
  if (btn) { btn.disabled = true; btn.textContent = "Проверка…"; }
  if (msg) { msg.className = "lic-msg"; msg.textContent = "Связываюсь с сервером лицензий…"; }
  try {
    const res = await API.activate_license(key);
    if (res && res.ok) {
      licenseExpiresAt = res.expires_at ? Number(res.expires_at) : null;
      liveState.licensed = true;
      liveState.expires_at = licenseExpiresAt;
      if (msg) { msg.className = "lic-msg ok"; msg.textContent = res.message || "Ключ активирован и привязан к этому ПК"; }
      toast("Ключ активирован!");
      const bd = document.getElementById("licenseBackdrop");
      licenseLocked = false;
      if (bd) bd.classList.remove("locked");
      const closeBtn = document.getElementById("licCloseBtn");
      if (closeBtn) closeBtn.style.display = "inline-flex";
      await renderLicenseModal();
      updateLicenseTimer();
      setTimeout(() => pollLive(), 500);
      // Smoothly unlock & show skippable mini-guide on first activation
      setTimeout(() => {
        closeOverlay("licenseBackdrop");
        if (!themeCfg.onboarded) openWizard();
      }, 650);
    } else {
      if (msg) { msg.className = "lic-msg err"; msg.textContent = (res && res.message) || "Ошибка активации"; }
    }
  } catch (e) {
    if (msg) { msg.className = "lic-msg err"; msg.textContent = "Ошибка связи с сервером"; }
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = "Активировать"; }
  }
}

async function clearLicenseKey() {
  if (!API || !API.clear_license) return;
  const ok = await openModal({
    title: "Выйти из ключа?",
    text: "Ключ будет удалён только с этого ПК. Привязка HWID на сервере сохраняется до сброса админом.",
    okText: "Выйти",
    danger: true,
  });
  if (!ok) return;
  await API.clear_license();
  licenseExpiresAt = null;
  liveState.licensed = false;
  updateLicenseTimer();
  const inp = document.getElementById("licKeyInput");
  if (inp) inp.value = "";
  const msg = document.getElementById("licMsg");
  if (msg) { msg.className = "lic-msg"; msg.textContent = "Ключ удалён с этого ПК."; }
  await openLicenseModal(true);
  setTimeout(() => pollLive(), 400);
}

function testCatchFX() {
  if (window.GuitarFX) window.GuitarFX.strum(14, 38);
  if (window.FischSFX) window.FischSFX.play(themeCfg.sfxPreset, themeCfg.sfxVolume, getCustomSfxUrl());
  const c = document.getElementById("comboNum");
  if (c) { c.classList.remove("pop"); void c.offsetWidth; c.classList.add("pop"); }
}

// ── Theme & Custom ───────────────────────────────────────────────────────────
function applyThemeToDOM() {
  const r = document.documentElement.style;
  r.setProperty("--accent", themeCfg.accent);
  r.setProperty("--accent-2", themeCfg.accent2 || "#a1a1aa");
  r.setProperty("--bg", themeCfg.bg || "#050506");
  r.setProperty("--surface", themeCfg.surface || "rgba(11,11,13,0.78)");
  r.setProperty("--surface-solid", themeCfg.surfaceSolid || "#0c0c0e");
  r.setProperty("--border", themeCfg.border || "rgba(255,255,255,0.09)");
  r.setProperty("--text", themeCfg.text || "#f4f4f6");
  r.setProperty("--muted", themeCfg.muted || "#8a8a93");

  const blurVal = Number(themeCfg.blur ?? 0);
  const dimVal = Number(themeCfg.dim ?? 0.42);
  const parVal = Number(themeCfg.parallax ?? 0.45);
  const volVal = Number(themeCfg.sfxVolume ?? 0.7);
  const cardOp = Number(themeCfg.cardOpacity ?? 0.78);
  r.setProperty("--wp-blur", `${blurVal}px`);
  r.setProperty("--surface", `rgba(11, 11, 13, ${Math.max(0.30, Math.min(0.96, cardOp)).toFixed(2)})`);

  document.body.dataset.font = themeCfg.fontFamily || "inter";
  document.body.dataset.radius = themeCfg.uiRadius || "soft";
  document.body.classList.toggle("mini-mode", Boolean(themeCfg.miniMode));
  const pinBtn = document.getElementById("pinBtn");
  if (pinBtn) pinBtn.classList.toggle("active", Boolean(themeCfg.alwaysOnTop || themeCfg.miniMode));
  const miniBtn = document.getElementById("miniBtn");
  if (miniBtn) miniBtn.classList.toggle("active", Boolean(themeCfg.miniMode));

  const wp = document.getElementById("wallpaperLayer");
  const hasCustom = Boolean(themeCfg.wallpaper);
  if (wp) {
    wp.style.backgroundImage = hasCustom
      ? `url('/wallpapers/${encodeURIComponent(themeCfg.wallpaper)}?t=1')`
      : `url('/guitar_bg.jpg')`;
  }
  const wpName = document.getElementById("wpName");
  if (wpName) wpName.textContent = hasCustom ? `Обои: ${themeCfg.wallpaper}` : "Встроенный фон: Чёрная электрогитара";

  const wpDim = document.getElementById("wallpaperDim");
  if (wpDim) wpDim.style.opacity = String(0.32 + dimVal * 0.68);
  const ca = document.getElementById("customAccent");
  const ca2 = document.getElementById("customAccent2");
  if (ca) ca.value = themeCfg.accent;
  if (ca2) ca2.value = themeCfg.accent2 || "#a1a1aa";

  const tDim = document.getElementById("tDim");
  const tBlur = document.getElementById("tBlur");
  const tPar = document.getElementById("tPar");
  const tCardOp = document.getElementById("tCardOp");
  const sfxVol = document.getElementById("sfxVol");
  if (tDim) { tDim.value = Math.round(dimVal * 100); syncLbl("vDim", `${Math.round(dimVal * 100)}%`); }
  if (tBlur) { tBlur.value = blurVal; syncLbl("vBlur", `${blurVal}px`); }
  if (tPar) { tPar.value = Math.round(parVal * 100); syncLbl("vPar", `${Math.round(parVal * 100)}%`); }
  if (tCardOp) { tCardOp.value = Math.round(cardOp * 100); syncLbl("vCardOp", `${Math.round(cardOp * 100)}%`); }
  if (sfxVol) { sfxVol.value = Math.round(volVal * 100); syncLbl("vVol", `${Math.round(volVal * 100)}%`); }

  const fSel = document.getElementById("uiFontSel");
  const rSel = document.getElementById("uiRadiusSel");
  const eSel = document.getElementById("bgEffectSel");
  if (fSel) { fSel.value = themeCfg.fontFamily || "inter"; RpSelect.refresh(fSel); }
  if (rSel) { rSel.value = themeCfg.uiRadius || "soft"; RpSelect.refresh(rSel); }
  if (eSel) { eSel.value = themeCfg.bgEffect || "strings"; RpSelect.refresh(eSel); }

  const ct = document.getElementById("cfgCloseTray");
  const mt = document.getElementById("cfgMinTray");
  if (ct) ct.checked = themeCfg.closeToTray !== false;
  if (mt) mt.checked = Boolean(themeCfg.minimizeToTray);

  document.querySelectorAll("#animSeg button").forEach((b) => {
    b.classList.toggle("active", b.dataset.mode === themeCfg.animMode);
  });
  updateSegPill(themeCfg.animMode);
  document.querySelectorAll(".theme-tile").forEach((t) => {
    t.classList.toggle("active", t.dataset.id === themeCfg.themeId);
  });

  renderSfxSlots();
  syncAllRanges();

  if (window.GuitarFX) {
    window.GuitarFX.configure({
      accent: themeCfg.accent,
      accent2: themeCfg.accent2,
      parallax: parVal,
      animMode: themeCfg.animMode,
      bgEffect: themeCfg.bgEffect || "strings",
      hasCustomWallpaper: hasCustom,
    });
  }
}

function scheduleSaveTheme() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { if (API) API.save_theme_config(themeCfg); }, 180);
}

function renderThemes() {
  const g = document.getElementById("themeGrid");
  const sorted = [...themes].sort((a, b) => (a.id === "noir-guitar" ? -1 : b.id === "noir-guitar" ? 1 : 0));
  g.innerHTML = sorted.map((t) => {
    const feat = t.id === "noir-guitar";
    return `
      <div class="theme-tile ${feat ? "featured" : ""} ${t.id === themeCfg.themeId ? "active" : ""}" data-id="${esc(t.id)}" onclick="selectTheme('${esc(t.id)}')">
        <span class="swatch" style="background:linear-gradient(135deg, ${esc(t.accent)}, ${esc(t.accent2)})"></span>
        <span class="theme-name">${esc(t.name)}</span>
        ${feat ? '<span class="theme-tag">по умолчанию</span>' : ""}
      </div>
    `;
  }).join("");
}

function selectTheme(id) {
  const t = themes.find((x) => x.id === id);
  if (!t) return;
  themeCfg = Object.assign({}, themeCfg, {
    themeId: t.id, accent: t.accent, accent2: t.accent2, bg: t.bg,
    surface: t.surface, surfaceSolid: t.surfaceSolid, border: t.border,
    text: t.text, muted: t.muted, dim: t.dim, blur: t.blur,
  });
  applyThemeToDOM();
  scheduleSaveTheme();
  if (window.GuitarFX) window.GuitarFX.strum(11, 32);
}

function setCustomAccent(hex) { themeCfg.accent = hex; themeCfg.themeId = "custom"; applyThemeToDOM(); scheduleSaveTheme(); }
function setCustomAccent2(hex) { themeCfg.accent2 = hex; themeCfg.themeId = "custom"; applyThemeToDOM(); scheduleSaveTheme(); }
function setAnimMode(mode) { themeCfg.animMode = mode; applyThemeToDOM(); scheduleSaveTheme(); }

function updateWpSliders() {
  themeCfg.dim = Number(document.getElementById("tDim").value) / 100;
  themeCfg.blur = Number(document.getElementById("tBlur").value);
  themeCfg.parallax = Number(document.getElementById("tPar").value) / 100;
  applyThemeToDOM();
  scheduleSaveTheme();
}

function updateSfx() {
  const sel = document.getElementById("sfxPreset");
  if (sel) themeCfg.sfxPreset = sel.value;
  const volEl = document.getElementById("sfxVol");
  if (volEl) {
    themeCfg.sfxVolume = Number(volEl.value) / 100;
    syncLbl("vVol", `${Math.round(themeCfg.sfxVolume * 100)}%`);
    updateRangeFill(volEl);
  }
  scheduleSaveTheme();
}

async function pickWallpaper() {
  const res = await API.pick_wallpaper();
  if (res && res.ok) { themeCfg.wallpaper = res.file; applyThemeToDOM(); if (typeof loadWallpaperGalleries === "function") loadWallpaperGalleries(); toast(`Обои: ${res.file}`); }
}

async function removeWallpaper() {
  await API.remove_wallpaper();
  themeCfg.wallpaper = "";
  applyThemeToDOM();
  if (typeof loadWallpaperGalleries === "function") loadWallpaperGalleries();
  toast("Возвращена чёрная гитара");
}

async function pickSound() {
  const res = await API.pick_sound();
  if (res && res.ok) {
    themeCfg.sfxCustom = res.file;
    themeCfg.sfxPreset = "custom";
    applyThemeToDOM();
    testCatchFX();
  }
}

function openCustomFolder() { if (API) API.open_custom_folder(); }

// ── Profiles & Settings ──────────────────────────────────────────────────────
function updateRodHint(p) {
  const hint = document.getElementById("rodModeHint");
  if (!hint) return;
  const rod = p.SpecialRod && p.SpecialRod !== "None" ? p.SpecialRod : (p.ControlMode || "Precision");
  const shake = p.ShakeMode && p.ShakeMode !== "None" ? `Шейк: ${p.ShakeMode}` : "Без шейка";
  hint.textContent = `${rod} · ${shake}`;
}

async function loadProfilesAndSettings() {
  const [profs, settings] = await Promise.all([API.list_profiles(), API.get_settings()]);
  const active = settings.ActiveProfile || "Default";
  for (const id of ["quickProfile", "profSelect"]) {
    const sel = document.getElementById(id);
    sel.innerHTML = profs.map((p) => `<option value="${esc(p)}" ${p === active ? "selected" : ""}>${esc(p)}</option>`).join("");
  }
  document.getElementById("sideProf").textContent = active;
  const ss = settings.StartStop || "F1";
  const rl = settings.Reload || "F3";
  const ex = settings.Exit || "F12";
  document.getElementById("sStartStop").value = ss;
  document.getElementById("sReload").value = rl;
  document.getElementById("sExit").value = ex;
  document.getElementById("hkStartHint").textContent = ss;
  document.getElementById("hkReload").textContent = rl;
  document.getElementById("hkExit").textContent = ex;
  document.getElementById("armedBadge").textContent = `Клавиша ${ss}`;
  fillProfileForm(await API.get_profile(active));
}

function fillProfileForm(p) {
  document.getElementById("pSpecialRod").value = p.SpecialRod || "None";
  document.getElementById("pShakeMode").value = p.ShakeMode || "Navigation";
  document.getElementById("pControlMode").value = p.ControlMode || "Precision";
  document.getElementById("pStealth").value = p.StealthProfile || "Solo / Turbo";
  document.getElementById("pHumanizer").checked = String(p.Humanizer).toLowerCase() === "true";
  document.getElementById("pAntiAFK").checked = String(p.AntiAFK).toLowerCase() !== "false";

  [
    ["pKp", "vKp", p.Kp || "0.58"],
    ["pKd", "vKd", p.Kd || "0.36"],
    ["pVel", "vVel", p.VelocitySmoothing || "0.22"],
    ["pStop", "vStop", p.StoppingDistanceMultiplier || "1.95"],
    ["pSide", "vSide", p.SideBarRatio || "0.68"],
  ].forEach(([i, l, v]) => {
    const el = document.getElementById(i);
    el.value = v;
    syncLbl(l, v);
    updateRangeFill(el);
  });

  document.getElementById("pFishColor").value = p.FishColor || "";
  document.getElementById("pArrowColor").value = p.ArrowColor || "";
  document.getElementById("pBarLeft").value = p.BarLeftColor || "";
  document.getElementById("pBarRight").value = p.BarRightColor || "";
  syncPickerFromText("pickFishColor", p.FishColor || "#434b5b");
  syncPickerFromText("pickArrowColor", p.ArrowColor || "#222226");
  syncPickerFromText("pickBarLeft", p.BarLeftColor || "#f1f1f1");
  syncPickerFromText("pickBarRight", p.BarRightColor || "#f1f1f1");

  document.getElementById("pBarTol").value = p.BarColorTolerance || "3";
  document.getElementById("pFishTol").value = p.FishBarColorTolerance || "12";
  document.getElementById("pRestartDelay").value = p.RestartDelay || "3000";
  document.getElementById("pCastHold").value = p.HoldRodCastDuration || "1000";
  RpSelect.refresh();
  updateRodHint(p);
}

async function changeActiveProfile(name) {
  await API.set_active_profile(name);
  document.getElementById("quickProfile").value = name;
  document.getElementById("profSelect").value = name;
  document.getElementById("sideProf").textContent = name;
  RpSelect.refresh();
  fillProfileForm(await API.get_profile(name));
  API.send_cmd("reload");
  toast(`Профиль: ${name}`);
}

async function loadSmartPause() {
  if (!API || !API.get_smart_pause) return;
  try {
    const sp = await API.get_smart_pause();
    const en = document.getElementById("spEnabled");
    const sec = document.getElementById("spIdleSec");
    if (en) en.checked = Boolean(sp.enabled);
    if (sec && sp.idle_sec) sec.value = String(sp.idle_sec);
    RpSelect.refresh(sec);
    updateSmartPauseLabel(sp);
  } catch (e) {}
}

function updateSmartPauseLabel(sp) {
  const lbl = document.getElementById("spStatusLbl");
  if (!lbl || !sp) return;
  if (sp.auto_paused) {
    lbl.className = "sp-lbl paused";
    lbl.textContent = `Автопауза · ${Math.ceil(Number(sp.resume_in || 0))}с`;
  } else {
    lbl.className = "sp-lbl";
    lbl.textContent = "Умная пауза";
  }
}

async function saveSmartPause() {
  if (!API || !API.save_smart_pause) return;
  const enabled = document.getElementById("spEnabled").checked;
  const idle_sec = Number(document.getElementById("spIdleSec").value || 15);
  const res = await API.save_smart_pause({ enabled, idle_sec });
  if (res && res.ok) {
    updateSmartPauseLabel(res.state);
    toast(enabled ? `Умная пауза: ${idle_sec}с бездействия` : "Умная пауза выключена");
  }
}

async function saveProfileAndSettings() {
  const active = document.getElementById("profSelect").value;
  const ss = document.getElementById("sStartStop").value.trim() || "F1";
  const rl = document.getElementById("sReload").value.trim() || "F3";
  const ex = document.getElementById("sExit").value.trim() || "F12";
  const profileData = {
    SpecialRod: document.getElementById("pSpecialRod").value,
    ShakeMode: document.getElementById("pShakeMode").value,
    ControlMode: document.getElementById("pControlMode").value,
    StealthProfile: document.getElementById("pStealth").value,
    Humanizer: document.getElementById("pHumanizer").checked ? "true" : "false",
    AntiAFK: document.getElementById("pAntiAFK").checked ? "true" : "false",
    Kp: document.getElementById("pKp").value,
    Kd: document.getElementById("pKd").value,
    VelocitySmoothing: document.getElementById("pVel").value,
    StoppingDistanceMultiplier: document.getElementById("pStop").value,
    SideBarRatio: document.getElementById("pSide").value,
    FishColor: document.getElementById("pFishColor").value.trim(),
    ArrowColor: document.getElementById("pArrowColor").value.trim(),
    BarLeftColor: document.getElementById("pBarLeft").value.trim(),
    BarRightColor: document.getElementById("pBarRight").value.trim(),
    BarColorTolerance: document.getElementById("pBarTol").value,
    FishBarColorTolerance: document.getElementById("pFishTol").value,
    RestartDelay: document.getElementById("pRestartDelay").value,
    HoldRodCastDuration: document.getElementById("pCastHold").value,
  };
  await Promise.all([
    API.save_profile(active, profileData),
    API.save_settings({ StartStop: ss, Reload: rl, Exit: ex }),
  ]).then(([pRes, sRes]) => {
    if (sRes && sRes.ok === false) {
      toast(sRes.error || "Ошибка горячих клавиш");
      return;
    }
    if (pRes && pRes.warnings && pRes.warnings.length) {
      toast(`Сохранено (${pRes.warnings[0]})`);
    } else {
      toast("Сохранено и применено");
    }
    if (pRes && pRes.values) fillProfileForm(pRes.values);
  });
  document.getElementById("hkStartHint").textContent = ss;
  document.getElementById("hkReload").textContent = rl;
  document.getElementById("hkExit").textContent = ex;
  document.getElementById("armedBadge").textContent = `Клавиша ${ss}`;
  updateRodHint(profileData);
  API.send_cmd("reload");
}

async function createNewProfile() {
  const name = await openModal({
    title: "Новый профиль",
    text: "Создастся копия Default.ini — потом можно настроить под любую удочку.",
    input: true,
    defaultValue: "",
    okText: "Создать",
  });
  if (!name) return;
  const res = await API.create_profile(name);
  if (res && res.ok) {
    await loadProfilesAndSettings();
    toast(`Создан: ${res.name}`);
  } else {
    toast("Некорректное название");
  }
}

async function deleteCurrentProfile() {
  const active = document.getElementById("profSelect").value;
  if (active === "Default") return toast("Нельзя удалить Default");
  const ok = await openModal({
    title: "Удалить профиль?",
    text: `Файл Profiles/${active}.ini будет удалён без возможности восстановления.`,
    okText: "Удалить",
    danger: true,
  });
  if (!ok) return;
  await API.delete_profile(active);
  await loadProfilesAndSettings();
  toast(`Удалён: ${active}`);
}

// ── Live Telemetry ───────────────────────────────────────────────────────────
function fmtDur(ms) {
  const sec = Math.max(0, Math.floor(ms / 1000));
  return [Math.floor(sec / 3600), Math.floor((sec % 3600) / 60), sec % 60]
    .map((v) => String(v).padStart(2, "0"))
    .join(":");
}

async function pollLive() {
  if (!API) return;
  try {
    const st = await API.get_live_state();
    liveState = st || {};
    const pill = document.getElementById("livePill");
    const ltxt = document.getElementById("liveText");
    const btn = document.getElementById("playBtn");
    const lbl = document.getElementById("playLabel");
    const icon = document.getElementById("playIcon");
    const waveBar = document.getElementById("waveBar");
    const waveState = document.getElementById("waveState");

    if (!st.licensed) {
      pill.className = "status-pill warn";
      ltxt.textContent = "НЕТ КЛЮЧА";
      btn.classList.remove("running");
      lbl.textContent = "АКТИВИРОВАТЬ";
      icon.innerHTML = '<polygon points="6 4 20 12 6 20 6 4"/>';
      waveBar.classList.remove("active");
      waveState.textContent = "ТРЕБУЕТСЯ КЛЮЧ";
    } else if (!st.engine_alive) {
      pill.className = "status-pill";
      ltxt.textContent = "ЗАПУСК";
      btn.classList.remove("running");
      lbl.textContent = "СТАРТ";
      icon.innerHTML = '<polygon points="6 4 20 12 6 20 6 4"/>';
      waveBar.classList.remove("active");
      waveState.textContent = "ОЖИДАНИЕ ДВИЖКА";
    } else if (st.running) {
      pill.className = "status-pill fishing";
      ltxt.textContent = "ЛОВИТ";
      btn.classList.add("running");
      lbl.textContent = "СТОП";
      icon.innerHTML = '<rect x="6" y="6" width="12" height="12" rx="1.5"/>';
      waveBar.classList.add("active");
      waveState.textContent = "АКТИВЕН";
    } else {
      pill.className = "status-pill ready";
      ltxt.textContent = "ГОТОВ";
      btn.classList.remove("running");
      lbl.textContent = "СТАРТ";
      icon.innerHTML = '<polygon points="6 4 20 12 6 20 6 4"/>';
      waveBar.classList.remove("active");
      waveState.textContent = st.armed ? "КЛАВИША АКТИВНА" : "ОЖИДАНИЕ";
    }

    // Keep Studio version badge (#verTag) intact — do NOT overwrite with engine version (5.9.9)!
    if (st.version) document.getElementById("verTag").title = `Студия + движок v${st.version}`;

    const rbx = document.getElementById("robloxStat");
    const rbxDot = document.getElementById("rbxDot");
    rbx.textContent = st.roblox ? "Найден" : "Закрыт";
    rbx.style.color = st.roblox ? "#f4f4f6" : "#f87171";
    rbxDot.className = "ns-dot " + (st.roblox ? "ok" : "bad");

    const lic = document.getElementById("licStat");
    const licDot = document.getElementById("licDot");
    lic.textContent = st.licensed ? "OK" : "Нет";
    lic.style.color = st.licensed ? "#f4f4f6" : "#f87171";
    licDot.className = "ns-dot " + (st.licensed ? "ok" : "bad");
    if (st.expires_at !== undefined) {
      licenseExpiresAt = st.expires_at ? Number(st.expires_at) : null;
    }
    updateLicenseTimer();

    if (st.hwid) {
      currentHwid = st.hwid;
      const short = st.hwid.length > 13 ? `${st.hwid.slice(0, 9)}…${st.hwid.slice(-4)}` : st.hwid;
      document.getElementById("hwidShort").textContent = short;
    }

    const useChat = Boolean(st.chat_enabled && Number(st.chat_total || 0) > 0);
    const catches = useChat ? Number(st.chat_total || 0) : Number(st.catches || 0);
    const cLbl = document.getElementById("catchLabel");
    if (cLbl) cLbl.textContent = useChat ? "Улов · чат" : (st.chat_enabled ? "Улов · авто" : "Улов");
    const comboEl = document.getElementById("comboNum");
    comboEl.textContent = String(catches);
    if (lastCatches >= 0 && catches > lastCatches) {
      comboEl.classList.remove("pop");
      void comboEl.offsetWidth;
      comboEl.classList.add("pop");
      if (window.GuitarFX) window.GuitarFX.strum(15, 38);
      if (window.FischSFX) window.FischSFX.play(themeCfg.sfxPreset, themeCfg.sfxVolume, getCustomSfxUrl());
      if (document.getElementById("view-catches")?.classList.contains("active")) loadTrackerState();
    }
    lastCatches = catches;

    const elapsedMs = st.running && st.start_tick ? Math.max(0, (st.now_tick || 0) - st.start_tick) : 0;
    document.getElementById("timerVal").textContent = fmtDur(elapsedMs);
    const hrs = elapsedMs / 3600000;
    if (useChat && Number(st.chat_rate || 0) > 0) {
      document.getElementById("rateVal").textContent = Number(st.chat_rate).toFixed(1);
    } else {
      document.getElementById("rateVal").textContent = hrs > 0.005 ? (catches / hrs).toFixed(1) : "0.0";
    }

    if (st.smart_pause) updateSmartPauseLabel(st.smart_pause);

    if (window.GuitarFX) window.GuitarFX.configure({ fishing: !!st.running });
  } catch (e) {}
}

function startPolling() {
  clearInterval(pollTimer);
  pollTimer = setInterval(() => {
    if (document.visibilityState === "visible") pollLive();
  }, 400);
}

// ── Keyboard shortcuts ───────────────────────────────────────────────────────
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && modalResolver) {
    e.preventDefault();
    closeModal(document.getElementById("modalInput").style.display === "block" ? null : false);
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
    const activeTab = document.querySelector(".view.active")?.id;
    if (activeTab === "view-profiles" || activeTab === "view-tuning") {
      e.preventDefault();
      saveProfileAndSettings();
    }
  }
});

window.addEventListener("resize", () => updateNavIndicator());
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") pollLive();
});

// ── Delta Hot-Patch OTA ──────────────────────────────────────────────────────
function fmtBytes(n) {
  if (!n || n <= 0) return "патч";
  if (n < 1024) return `${n} Б`;
  if (n < 1048576) return `${Math.round(n / 1024)} КБ`;
  return `${(n / 1048576).toFixed(1)} МБ`;
}

function renderUpdateState(st) {
  if (!st) return;
  if (st.current_version) {
    const vt = document.getElementById("verTag");
    if (vt) vt.textContent = `v${st.current_version}`;
  }
  const pill = document.getElementById("otaPill");
  if (!pill) return;
  const av = st.available;
  if (av && (st.status === "available" || st.status === "applying")) {
    pill.classList.add("show");
    document.getElementById("otaTitle").textContent = `Обновление v${av.version}`;
    document.getElementById("otaSub").textContent = av.need_shell
      ? "обновление оболочки"
      : `${av.files_count} ф. · ${fmtBytes(av.bytes)}`;
    const btn = document.getElementById("otaApplyBtn");
    btn.disabled = st.status === "applying";
    btn.textContent = st.status === "applying" ? `${st.progress || 10}%` : "Обновить";
  } else {
    pill.classList.remove("show");
  }
}

async function pollUpdateState() {
  if (!API || !API.get_update_state) return;
  try {
    renderUpdateState(await API.get_update_state());
  } catch (e) {}
}

async function applyStudioUpdate() {
  if (!API || !API.apply_update) {
    toast("Перезапусти ReelPulse для обновления");
    return;
  }
  const btn = document.getElementById("otaApplyBtn");
  const sub = document.getElementById("otaSub");
  const ln = document.getElementById("updStatusLine");
  if (btn) { btn.disabled = true; btn.textContent = "Качаю…"; }
  if (sub) sub.textContent = "загрузка патча…";
  toast("Качаю обновление…");
  try {
    const res = await API.apply_update();
    if (!res || !res.ok) {
      const errMsg = (res && res.error) ? res.error : "Ошибка обновления";
      if (btn) { btn.disabled = false; btn.textContent = "Повторить"; }
      if (sub) sub.textContent = errMsg;
      if (ln) ln.textContent = `Ошибка: ${errMsg}`;
      toast(errMsg);
      return;
    }
    if (res.restart_app) {
      toast("Перезапускаю ReelPulse…");
    } else if (res.reload_ui) {
      toast(`Обновлено до v${res.version}`);
      setTimeout(() => location.reload(), 400);
    } else {
      toast(`Обновлено до v${res.version}`);
      await pollUpdateState();
    }
  } catch (e) {
    if (btn) { btn.disabled = false; btn.textContent = "Повторить"; }
    if (sub) sub.textContent = "ошибка связи";
    toast("Не удалось применить обновление");
  }
}

// ── Boot ─────────────────────────────────────────────────────────────────────
window.addEventListener("pywebviewready", async () => {
  RpSelect.enhanceAll();
  API = window.pywebview.api;
  const [tList, tCfg] = await Promise.all([API.list_themes(), API.get_theme_config()]);
  themes = tList || [];
  if (!tCfg || tCfg.themeId === "osu-pink") {
    const ng = themes.find((x) => x.id === "noir-guitar");
    if (ng) themeCfg = Object.assign(themeCfg, ng, { themeId: "noir-guitar", wallpaper: "", sfxPreset: "guitar-harmonic", blur: 0 });
  } else {
    themeCfg = Object.assign(themeCfg, tCfg);
  }
  renderThemes();
  applyThemeToDOM();
  updateNavIndicator();
  await loadProfilesAndSettings();
  await loadTrackerState();
  await loadSmartPause();
  if (typeof loadHudCfg === "function") await loadHudCfg();
  if (typeof loadMgBarCfg === "function") await loadMgBarCfg();
  if (typeof loadNotifyCfg === "function") await loadNotifyCfg();
  if (typeof refreshDoctorDot === "function") refreshDoctorDot();
  if (typeof setTuneMode === "function") setTuneMode("simple");
  RpSelect.refresh();
  await pollLive();
  await pollUpdateState();
  startPolling();
  setInterval(pollUpdateState, 4000);
  // Only show onboarding wizard after activation (never behind the lock screen!)
  if (!themeCfg.onboarded && liveState && liveState.licensed && !licenseLocked && typeof openWizard === "function") {
    setTimeout(() => {
      if (!licenseLocked && !document.getElementById("licenseBackdrop")?.classList.contains("open")) {
        openWizard();
      }
    }, 600);
  }
  // Signal cinematic splash loop that data is ready; it finishes smoothly to 100%
  splashBackendReady = true;
});

// ── v6.1.0 Interactive Controllers ───────────────────────────────────────────
window.__lastTrackerSnap = null;

const _MODAL_IDS = ["doctorBackdrop", "backupsBackdrop", "wizardBackdrop", "licenseBackdrop"];

function closeOverlay(id) {
  if (id === "licenseBackdrop" && licenseLocked) return;
  const el = document.getElementById(id);
  if (el) { el.classList.remove("open"); el.setAttribute("aria-hidden", "true"); }
}

function openOverlay(id) {
  // Never stack multiple modals on top of each other (except blocking lock screen)
  for (const other of _MODAL_IDS) {
    if (other !== id && !(other === "licenseBackdrop" && licenseLocked)) {
      const oel = document.getElementById(other);
      if (oel && oel.classList.contains("open")) {
        oel.classList.remove("open");
        oel.setAttribute("aria-hidden", "true");
      }
    }
  }
  const el = document.getElementById(id);
  if (el) { el.classList.add("open"); el.setAttribute("aria-hidden", "false"); }
}

// Close unlocked modals on Escape or outside backdrop click
window.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  for (const id of _MODAL_IDS) {
    const el = document.getElementById(id);
    if (el && el.classList.contains("open")) {
      if (id === "licenseBackdrop" && licenseLocked) return;
      closeOverlay(id);
      return;
    }
  }
});
document.addEventListener("click", (e) => {
  const t = e.target;
  if (!t || !t.id || !_MODAL_IDS.includes(t.id)) return;
  if (t.id === "licenseBackdrop" && licenseLocked) return;
  closeOverlay(t.id);
});
window.addEventListener("resize", () => {
  const act = document.querySelector(".nav-item.active");
  const ind = document.getElementById("navIndicator");
  if (act && ind) {
    ind.style.transform = `translateY(${act.offsetTop}px)`;
    ind.style.height = `${act.offsetHeight}px`;
  }
});

function switchSubTab(group, sub) {
  RpSelect.close();
  document.querySelectorAll(`.subtabs[data-group="${group}"] .subtab`).forEach((b) => {
    b.classList.toggle("active", b.dataset.sub === sub);
  });
  document.querySelectorAll(`.subpane[data-group="${group}"]`).forEach((p) => {
    p.classList.toggle("active", p.dataset.sub === sub);
  });
  if (group === "catches" && window.__lastTrackerSnap) {
    renderAnalyticsChart(window.__lastTrackerSnap);
    renderTopFish(window.__lastTrackerSnap);
    renderSessions(window.__lastTrackerSnap);
  }
}

// ── Analytics, Filters, Goals & Sessions ─────────────────────────────────────
function renderFilteredFeed() {
  const snap = window.__lastTrackerSnap;
  const feed = document.getElementById("catchFeed");
  if (!snap || !feed) return;
  const q = (document.getElementById("feedSearch")?.value || "").trim().toLowerCase();
  const rf = (document.getElementById("feedRarityFilter")?.value || "").trim().toLowerCase();
  const hist = (snap.history || []).filter((c) => {
    if (rf && String(c.rarity || "").toLowerCase() !== rf) return false;
    if (q && !String(c.fish || "").toLowerCase().includes(q) && !String(c.raw || "").toLowerCase().includes(q)) return false;
    return true;
  });
  const cntEl = document.getElementById("trFeedCount");
  if (cntEl) cntEl.textContent = `${hist.length} записей`;
  if (!hist.length) {
    feed.innerHTML = '<div class="feed-empty">Ничего не найдено.</div>';
    return;
  }
  feed.innerHTML = hist.map((c) => `
    <div class="feed-item">
      <span class="feed-time">${esc(c.time || "")}</span>
      <span class="rar-dot" style="background:${esc(c.color || "#8a8a93")}"></span>
      <span class="feed-fish" title="${esc(c.raw || "")}">${esc(c.fish || "")}</span>
      <span class="feed-rar">${esc(c.rarity || "")}</span>
    </div>
  `).join("");
}

function renderAnalyticsChart(snap) {
  const host = document.getElementById("catchChartWrap");
  if (!host || !snap) return;
  const data = Array.isArray(snap.timeline) ? snap.timeline : [];
  if (!data.length) { host.innerHTML = '<div class="feed-empty">Пока нет данных</div>'; return; }
  const maxV = Math.max(1, ...data.map((d) => Number(d.c || 0)));
  const peakEl = document.getElementById("chartPeakLbl");
  if (peakEl) peakEl.textContent = `Пик: ${Math.max(0, ...data.map((d) => Number(d.c || 0)))} рыб/мин`;
  const W = 640, H = 138, padL = 8, padR = 8, padT = 14, padB = 22;
  const stepX = (W - padL - padR) / Math.max(1, data.length - 1);
  const pts = data.map((d, i) => {
    const x = padL + i * stepX;
    const y = padT + (1 - Number(d.c || 0) / maxV) * (H - padT - padB);
    return [x, y];
  });
  const lineD = pts.map((p, i) => `${i === 0 ? "M" : "L"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ");
  const areaD = `${lineD} L${pts[pts.length - 1][0].toFixed(1)},${H - padB} L${pts[0][0].toFixed(1)},${H - padB} Z`;
  const acc = themeCfg.accent || "#ffffff";
  host.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
    <defs><linearGradient id="rpChGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${esc(acc)}" stop-opacity="0.30"/>
      <stop offset="100%" stop-color="${esc(acc)}" stop-opacity="0.01"/>
    </linearGradient></defs>
    <line x1="${padL}" y1="${H - padB}" x2="${W - padR}" y2="${H - padB}" stroke="rgba(255,255,255,0.10)"/>
    <path d="${areaD}" fill="url(#rpChGrad)"/>
    <path d="${lineD}" fill="none" stroke="${esc(acc)}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
    <text x="${padL}" y="${H - 6}" fill="#8a8a93" font-size="10">-30 мин</text>
    <text x="${W / 2}" y="${H - 6}" text-anchor="middle" fill="#8a8a93" font-size="10">-15 мин</text>
    <text x="${W - padR}" y="${H - 6}" text-anchor="end" fill="#8a8a93" font-size="10">сейчас</text>
  </svg>`;
}

function renderTopFish(snap) {
  const host = document.getElementById("topFishList");
  if (!host || !snap) return;
  const list = Array.isArray(snap.top_fish) ? snap.top_fish : [];
  if (!list.length) {
    host.innerHTML = '<div class="feed-empty">Как только поймаешь пару рыб — здесь появится топ.</div>';
    return;
  }
  const maxC = Math.max(1, ...list.map((x) => Number(x.count || 0)));
  host.innerHTML = list.map((f) => `
    <div class="tf-row">
      <span class="rar-dot" style="background:${esc(f.color || "#8a8a93")}"></span>
      <span style="min-width:140px;color:#fff;font-weight:500">${esc(f.fish || "?")}</span>
      <div class="tf-bar"><i style="width:${Math.round((f.count / maxC) * 100)}%;background:${esc(f.color || "#fff")}"></i></div>
      <span class="mono" style="color:#fff;font-weight:600">${f.count}</span>
    </div>
  `).join("");
}

function renderSessions(snap) {
  const host = document.getElementById("sessionsList");
  if (!host || !snap) return;
  const list = Array.isArray(snap.sessions) ? snap.sessions : [];
  if (!list.length) {
    host.innerHTML = '<div class="feed-empty">История сохраняется автоматически при нажатии «Сбросить».</div>';
    return;
  }
  host.innerHTML = list.map((s) => {
    const dt = new Date((s.ended_at || 0) * 1000).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
    const mins = Math.max(1, Math.round((s.duration_sec || 0) / 60));
    const top = (s.top_fish || []).map((t) => `${t.fish}×${t.count}`).join(", ");
    return `<div class="sess-row">
      <div class="sess-meta">
        <strong style="color:#fff">${s.total} рыб · ${Number(s.rate || 0).toFixed(1)}/ч</strong>
        <small>${esc(dt)} · ${mins} мин${top ? " · " + esc(top) : ""}</small>
      </div>
    </div>`;
  }).join("");
}

function syncGoalInputs(snap) {
  const g = (snap && snap.goals) || {};
  const gc = document.getElementById("goalCatches");
  const gm = document.getElementById("goalMinutes");
  const gr = document.getElementById("goalRarity");
  if (gc && document.activeElement !== gc) gc.value = g.catches || "";
  if (gm && document.activeElement !== gm) gm.value = g.minutes || "";
  if (gr) { gr.value = g.rarity || ""; RpSelect.refresh(gr); }
}

function updateHomeGoal(snap) {
  const box = document.getElementById("homeGoalBox");
  if (!box || !snap) return;
  const gc = Number((snap.goals && snap.goals.catches) || 0);
  if (gc <= 0) { box.style.display = "none"; return; }
  const cur = Number(snap.total || 0);
  const pct = Math.min(100, Math.round((cur / gc) * 100));
  box.style.display = "block";
  document.getElementById("homeGoalLabel").textContent = `Цель: ${cur} / ${gc} рыб`;
  document.getElementById("homeGoalPct").textContent = `${pct}%`;
  document.getElementById("homeGoalFill").style.width = `${pct}%`;
}

async function saveGoals() {
  if (!API || !API.save_tracker_config) return;
  const catches = Number(document.getElementById("goalCatches")?.value || 0);
  const minutes = Number(document.getElementById("goalMinutes")?.value || 0);
  const rarity = document.getElementById("goalRarity")?.value || "";
  const res = await API.save_tracker_config({ goals: { catches, minutes, rarity } });
  if (res && res.ok) {
    renderTracker(res.state);
    toast("Цели сохранены");
  }
}

// ── Profiles Helpers, Rod Explain, Hotkey Capture & Backups ──────────────────
const ROD_HELP = {
  "None": "Обычный универсальный режим — подходит для большинства удочек.",
  "Fate's Blade": "Авто-режим для Fate's Blade с особым таймингом мини-игры.",
  "Nico's Yarncaster": "Калибровка под полосу и Perfect Catch для Nico's Yarncaster.",
  "Astral Serenade": "Точный ритм/контроль для Astral / Astraeus Serenade.",
  "Rainbow Cluster": "Детект пастельной радужной полосы и белого бегунка для Rainbow Cluster.",
  "Polaris Serenade": "Адаптивный профиль под Polaris Serenade.",
  "Tryhard": "Усиленный контроль для сложной и дёрганой рыбы.",
};

function updateRodExplain() {
  const v = document.getElementById("pSpecialRod")?.value || "None";
  const el = document.getElementById("rodExplain");
  if (el) el.textContent = ROD_HELP[v] || `Специальная логика для удочки ${v}.`;
}

function captureHotkey(inputEl) {
  if (!inputEl) return;
  inputEl.classList.add("listening");
  const prev = inputEl.value;
  inputEl.value = "…";
  const onKey = (e) => {
    e.preventDefault();
    e.stopPropagation();
    window.removeEventListener("keydown", onKey, true);
    inputEl.classList.remove("listening");
    if (e.key === "Escape") { inputEl.value = prev; return; }
    let key = e.key;
    if (key.length === 1) key = key.toUpperCase();
    else if (key === " ") key = "Space";
    inputEl.value = key;
    toast(`Клавиша: ${key} (нажми «Сохранить»)`);
  };
  window.addEventListener("keydown", onKey, true);
}

async function openBackupsModal() {
  if (!API || !API.list_profile_backups) return;
  const active = document.getElementById("profSelect")?.value || "";
  const list = await API.list_profile_backups(active);
  const host = document.getElementById("backupsList");
  if (!host) return;
  if (!list || !list.length) {
    host.innerHTML = '<div class="feed-empty">Для этого профиля пока нет сохранённых бэкапов.</div>';
  } else {
    host.innerHTML = list.map((b) => {
      const dt = new Date((b.ts || 0) * 1000).toLocaleString("ru-RU");
      return `<div class="doc-item ok">
        <span class="di-dot"></span>
        <div class="di-body">
          <div class="di-title">${esc(b.profile)} · ${esc(b.reason)}</div>
          <div class="di-detail">${esc(dt)} · ${b.size} Б</div>
        </div>
        <button class="btn btn-xs" onclick="restoreBackup('${esc(b.file)}')">Откатить</button>
      </div>`;
    }).join("");
  }
  openOverlay("backupsBackdrop");
}

async function restoreBackup(file) {
  const res = await API.restore_profile_backup(file);
  if (res && res.ok) {
    closeOverlay("backupsBackdrop");
    await loadProfilesAndSettings();
    API.send_cmd("reload");
    toast(`Откачено: ${res.profile}`);
  } else {
    toast(res && res.error ? res.error : "Ошибка отката");
  }
}

async function exportProfileIni() {
  const active = document.getElementById("profSelect")?.value || "Default";
  const res = await API.export_profile_ini(active);
  if (res && res.ok) toast(`Экспортировано: ${active}.ini`);
}

async function importProfileIni() {
  const res = await API.import_profile_ini();
  if (res && res.ok) {
    await loadProfilesAndSettings();
    API.send_cmd("reload");
    toast(`Импортирован профиль: ${res.name}`);
  }
}

// ── Tuning Simple/Pro Presets & Eyedropper ───────────────────────────────────
const TUNE_PRESETS = {
  smooth:   { Kp: "0.45", Kd: "0.42", Vel: "0.30", Stop: "2.25", Side: "0.62" },
  balanced: { Kp: "0.58", Kd: "0.36", Vel: "0.22", Stop: "1.95", Side: "0.68" },
  turbo:    { Kp: "0.86", Kd: "0.30", Vel: "0.14", Stop: "1.55", Side: "0.74" },
  perfect:  { Kp: "0.74", Kd: "0.48", Vel: "0.18", Stop: "2.15", Side: "0.78" },
};

function setTuneMode(mode) {
  document.querySelectorAll("#tuneModeSeg button").forEach((b) => b.classList.toggle("active", b.dataset.tm === mode));
  const pro = document.getElementById("tuneProCard");
  if (pro) pro.classList.toggle("dim-simple", mode === "simple");
}

function applyTunePreset(name) {
  const p = TUNE_PRESETS[name];
  if (!p) return;
  const map = [["pKp","vKp",p.Kp],["pKd","vKd",p.Kd],["pVel","vVel",p.Vel],["pStop","vStop",p.Stop],["pSide","vSide",p.Side]];
  map.forEach(([i, l, v]) => {
    const el = document.getElementById(i);
    if (el) { el.value = v; syncLbl(l, v); updateRangeFill(el); }
  });
  toast(`Применён пресет: ${name} (жми «Сохранить»)`);
}

function resetTuningDefaults() {
  applyTunePreset("balanced");
  document.getElementById("pBarTol").value = "3";
  document.getElementById("pFishTol").value = "12";
  document.getElementById("pRestartDelay").value = "3000";
  document.getElementById("pCastHold").value = "1000";
  toast("Сброшено к заводским значениям");
}

async function openEyedropper(fieldId) {
  if (!API || !API.open_color_picker) return toast("Пипетка недоступна");
  const res = await API.open_color_picker(fieldId);
  if (!res || !res.ok) return toast(res && res.error ? res.error : "Ошибка пипетки");
  toast("Кликни по нужному цвету в Roblox (Esc — отмена)");
}

window.__onColorPicked = function (payload) {
  if (!payload || !payload.field || !payload.color) return;
  const el = document.getElementById(payload.field);
  if (el) el.value = payload.color;
  const pickMap = { pFishColor: "pickFishColor", pArrowColor: "pickArrowColor", pBarLeft: "pickBarLeft", pBarRight: "pickBarRight" };
  if (pickMap[payload.field]) syncPickerFromText(pickMap[payload.field], payload.color);
  toast(`Цвет захвачен: ${payload.color}`);
};

// ── UI Appearance, HUD Customizer, Sound Slots & Skin Packs ──────────────────
function updateUiDesign() {
  themeCfg.fontFamily = document.getElementById("uiFontSel")?.value || "inter";
  themeCfg.uiRadius = document.getElementById("uiRadiusSel")?.value || "soft";
  const op = Number(document.getElementById("tCardOp")?.value || 78);
  themeCfg.cardOpacity = op / 100;
  applyThemeToDOM();
  scheduleSaveTheme();
}

function updateBgEffect() {
  themeCfg.bgEffect = document.getElementById("bgEffectSel")?.value || "strings";
  applyThemeToDOM();
  scheduleSaveTheme();
}

let hudSaveTimer = null;
async function loadHudCfg() {
  if (!API || !API.get_hud_config) return;
  const c = await API.get_hud_config();
  const setChk = (id, v) => { const e = document.getElementById(id); if (e) e.checked = Boolean(v); };
  const setVal = (id, v, lbl, suf) => {
    const e = document.getElementById(id);
    if (e) { e.value = v; if (lbl) syncLbl(lbl, `${v}${suf || ""}`); updateRangeFill(e); }
  };
  setChk("hudEnabled", c.enabled !== false);
  setChk("hudHideIdle", c.hide_idle);
  setChk("hudShowCatches", c.show_catches !== false);
  setChk("hudShowRate", c.show_rate !== false);
  setChk("hudShowTime", c.show_time !== false);
  setChk("hudShowPhase", c.show_phase !== false);
  setChk("hudShowProfile", c.show_profile !== false);
  setChk("hudShowGoal", c.show_goal !== false);
  setChk("hudShowEq", c.show_eq !== false);
  const st = document.getElementById("hudStyle"); if (st) { st.value = c.style || "island"; RpSelect.refresh(st); }
  const po = document.getElementById("hudPos"); if (po) { po.value = c.position || "top-center"; RpSelect.refresh(po); }
  setVal("hudOffX", c.offset_x ?? 0, "vHudX", "px");
  setVal("hudOffY", c.offset_y ?? 82, "vHudY", "px");
  setVal("hudScale", Math.round((c.scale ?? 1.0) * 100), "vHudScale", "%");
  setVal("hudOpacity", Math.round((c.opacity ?? 0.96) * 100), "vHudOp", "%");
  const ac = document.getElementById("hudAccent"); if (ac) ac.value = c.accent || "#ffffff";
  renderHudPreview();
}

function collectHudCfg() {
  return {
    enabled: Boolean(document.getElementById("hudEnabled")?.checked),
    style: document.getElementById("hudStyle")?.value || "island",
    position: document.getElementById("hudPos")?.value || "top-center",
    offset_x: Number(document.getElementById("hudOffX")?.value || 0),
    offset_y: Number(document.getElementById("hudOffY")?.value || 82),
    scale: Number(document.getElementById("hudScale")?.value || 100) / 100,
    opacity: Number(document.getElementById("hudOpacity")?.value || 96) / 100,
    accent: document.getElementById("hudAccent")?.value || "#ffffff",
    hide_idle: Boolean(document.getElementById("hudHideIdle")?.checked),
    show_catches: Boolean(document.getElementById("hudShowCatches")?.checked),
    show_rate: Boolean(document.getElementById("hudShowRate")?.checked),
    show_time: Boolean(document.getElementById("hudShowTime")?.checked),
    show_phase: Boolean(document.getElementById("hudShowPhase")?.checked),
    show_profile: Boolean(document.getElementById("hudShowProfile")?.checked),
    show_goal: Boolean(document.getElementById("hudShowGoal")?.checked),
    show_eq: Boolean(document.getElementById("hudShowEq")?.checked),
  };
}

function renderHudPreview() {
  const c = collectHudCfg();
  syncLbl("vHudX", `${c.offset_x}px`);
  syncLbl("vHudY", `${c.offset_y}px`);
  syncLbl("vHudScale", `${Math.round(c.scale * 100)}%`);
  syncLbl("vHudOp", `${Math.round(c.opacity * 100)}%`);
  syncAllRanges();
  const pill = document.getElementById("hudPreviewPill");
  if (!pill) return;
  pill.className = `hud-preview-pill style-${c.style}`;
  pill.style.opacity = String(c.opacity);
  pill.style.transform = `scale(${Math.min(1.18, Math.max(0.75, c.scale))})`;
  pill.style.borderColor = `${c.accent}55`;
  document.getElementById("hpDot").style.background = c.accent;
  document.getElementById("hpGoalFill").style.background = c.accent;
  document.getElementById("hpCatches").style.display = c.show_catches ? "" : "none";
  document.getElementById("hpRate").style.display = c.show_rate ? "" : "none";
  document.getElementById("hpTime").style.display = (c.show_time && c.style !== "chip") ? "" : "none";
  document.getElementById("hpPhase").textContent = c.show_phase ? "ЛОВЛЯ" : "АКТИВЕН";
  document.querySelector(".hp-goal").style.display = c.show_goal ? "" : "none";
}

function saveHudCfg(debounced = false) {
  renderHudPreview();
  clearTimeout(hudSaveTimer);
  const run = async () => {
    if (API && API.save_hud_config) await API.save_hud_config(collectHudCfg());
  };
  if (debounced) hudSaveTimer = setTimeout(run, 160);
  else run();
}

const SFX_SLOTS = [
  ["common", "Обычная рыба", "Common–Rare"],
  ["rare", "Legendary", "Редкий улов"],
  ["mythic", "Mythical+", "Mythical / Secret / Exotic"],
  ["pause", "Автопауза", "Вылет или переход"],
  ["goal", "Цель достигнута", "Прогресс выполнен"],
];

function renderSfxSlots() {
  const host = document.getElementById("sfxSlotsHost");
  if (!host) return;
  const rmap = themeCfg.sfxByRarity || {};
  const cmap = themeCfg.sfxCustomMap || {};
  const opts = [
    ["guitar-harmonic", "Electric Guitar Harmonic"],
    ["soft-chime", "Soft Chime"],
    ["crystal-bell", "Crystal Bell"],
    ["rare-fanfare", "Rare Fanfare"],
    ["goal-chord", "Goal Chord"],
    ["osu-normal", "Click / Pop"],
    ["custom", "Свой файл"],
    ["mute", "Без звука"],
  ];
  host.innerHTML = SFX_SLOTS.map(([id, title, sub]) => {
    const cur = rmap[id] || "guitar-harmonic";
    const fname = cmap[id] ? esc(cmap[id]) : "—";
    return `<div class="sfx-slot">
      <div class="sfx-slot-lbl">${esc(title)}<span class="sfx-slot-sub">${esc(sub)}</span></div>
      <select class="ctrl" onchange="setSfxSlotPreset('${id}', this.value)">
        ${opts.map(([v, l]) => `<option value="${v}" ${cur === v ? "selected" : ""}>${l}</option>`).join("")}
      </select>
      <span class="muted-txt mono ellipsis" style="max-width:110px;font-size:10px" title="${fname}">${fname}</span>
      <button class="btn btn-xs" onclick="pickSfxSlot('${id}')">Файл</button>
      <button class="btn btn-xs btn-primary" onclick="playSfxSlot('${id}')">Тест</button>
    </div>`;
  }).join("");
}

function setSfxSlotPreset(slot, val) {
  themeCfg.sfxByRarity = Object.assign({}, themeCfg.sfxByRarity || {}, { [slot]: val });
  scheduleSaveTheme();
  playSfxSlot(slot);
}

async function pickSfxSlot(slot) {
  if (!API || !API.pick_sound_slot) return;
  const res = await API.pick_sound_slot(slot);
  if (res && res.ok && res.theme) {
    themeCfg = Object.assign(themeCfg, res.theme);
    renderSfxSlots();
    playSfxSlot(slot);
    toast(`Звук для «${slot}»: ${res.file}`);
  }
}

function playSfxSlot(slot) {
  if (!window.FischSFX) return;
  const preset = (themeCfg.sfxByRarity && themeCfg.sfxByRarity[slot]) || themeCfg.sfxPreset || "guitar-harmonic";
  const customFile = (themeCfg.sfxCustomMap && themeCfg.sfxCustomMap[slot]) || (slot === "common" ? themeCfg.sfxCustom : "");
  const url = customFile ? `/sounds/${encodeURIComponent(customFile)}` : "";
  window.FischSFX.play(preset, Number(themeCfg.sfxVolume ?? 0.7), url);
}

async function exportSkinPack() {
  const name = await openModal({ title: "Экспорт скин-пака", text: "Название для .rpack файла (тема, обои, звуки, HUD):", input: true, defaultValue: "My Noir Pack", okText: "Сохранить" });
  if (!name) return;
  const res = await API.export_skin_pack(name);
  if (res && res.ok) toast(`Скин-пак сохранён (${fmtBytes(res.size)})`);
  else if (res && res.error) toast(res.error);
}

async function importSkinPack() {
  const res = await API.import_skin_pack();
  if (res && res.ok) {
    if (res.theme) themeCfg = Object.assign(themeCfg, res.theme);
    applyThemeToDOM();
    await loadHudCfg();
    toast(`Импортирован пак «${res.name}» от ${res.author}`);
  } else if (res && res.error) {
    toast(res.error);
  }
}

// ── Tray, Window Pin/Mini, Webhooks & Changelog ──────────────────────────────
function saveTrayPrefs() {
  themeCfg.closeToTray = Boolean(document.getElementById("cfgCloseTray")?.checked);
  themeCfg.minimizeToTray = Boolean(document.getElementById("cfgMinTray")?.checked);
  scheduleSaveTheme();
  toast("Настройки трея сохранены");
}

async function toggleAlwaysOnTop() {
  const next = !themeCfg.alwaysOnTop;
  themeCfg.alwaysOnTop = next;
  if (API && API.set_always_on_top) await API.set_always_on_top(next);
  applyThemeToDOM();
  toast(next ? "Окно закреплено поверх всех" : "Закрепление снято");
}

async function toggleMiniMode() {
  const next = !themeCfg.miniMode;
  themeCfg.miniMode = next;
  if (next) switchTab("home");
  if (API && API.set_mini_mode) await API.set_mini_mode(next);
  applyThemeToDOM();
}

async function loadNotifyCfg() {
  if (!API || !API.get_notify_config) return;
  const c = await API.get_notify_config();
  document.getElementById("ntEnabled").checked = Boolean(c.enabled);
  document.getElementById("ntDiscord").value = c.discord_url || "";
  document.getElementById("ntTgTok").value = c.telegram_token || "";
  document.getElementById("ntTgChat").value = c.telegram_chat_id || "";
  const mr = document.getElementById("ntMinRar");
  if (mr) { mr.value = c.min_rarity || "Legendary"; RpSelect.refresh(mr); }
  document.getElementById("ntOnRare").checked = c.on_rare !== false;
  document.getElementById("ntOnGoal").checked = c.on_goal !== false;
  document.getElementById("ntOnDisc").checked = c.on_disconnect !== false;
}

async function saveNotifyCfg() {
  if (!API || !API.save_notify_config) return;
  const cfg = {
    enabled: document.getElementById("ntEnabled").checked,
    discord_url: document.getElementById("ntDiscord").value.trim(),
    telegram_token: document.getElementById("ntTgTok").value.trim(),
    telegram_chat_id: document.getElementById("ntTgChat").value.trim(),
    min_rarity: document.getElementById("ntMinRar").value,
    on_rare: document.getElementById("ntOnRare").checked,
    on_goal: document.getElementById("ntOnGoal").checked,
    on_disconnect: document.getElementById("ntOnDisc").checked,
  };
  const res = await API.save_notify_config(cfg);
  if (res && res.ok) toast("Настройки уведомлений сохранены");
}

async function testNotifySend() {
  await saveNotifyCfg();
  const res = await API.test_notify();
  toast(res && res.ok ? "Тестовое сообщение отправлено!" : (res && res.error ? res.error : "Ошибка отправки"));
}

async function checkUpdateManual() {
  if (!API || !API.check_update) {
    toast("Апдейтер недоступен");
    return;
  }
  const ln = document.getElementById("updStatusLine");
  if (ln) ln.textContent = "Проверяю GitHub…";
  toast("Проверяю обновления…");
  try {
    const st = await API.check_update(true);
    renderUpdateState(st);
    if (st && st.status === "error") {
      if (ln) ln.textContent = `Ошибка проверки: ${st.error || "нет сети"}`;
      toast("Не удалось связаться с GitHub");
    } else if (st && st.available) {
      if (ln) ln.textContent = `Доступна v${st.available.version}: ${st.available.notes || "обновление"}`;
      toast(`Найдена v${st.available.version}!`);
    } else {
      if (ln) ln.textContent = `Установлена актуальная версия v${(st && st.current_version) || "6.2.0"}.`;
      toast("У тебя уже самая свежая версия");
    }
  } catch (e) {
    if (ln) ln.textContent = "Ошибка вызова проверки обновлений.";
    toast("Ошибка проверки обновлений");
  }
}

function openChangelog() {
  openModal({
    title: "Что нового в ReelPulse v6.2.0",
    text: "• Кастомная полоса мини-игры поверх Roblox (5 стилей, градиент, свечение, размер, тест на 4 сек)\n• Двойной OCR для чата Fisch (4× изоляция обводки от лавы + поддержка «has perfectly caught» и Divine Secret)\n• Исправлены кнопки обновления (z-index, drag-region, перезапуск в source-режиме)\n• Мастер, «Доктор», пипетка цвета, .rpack скин-паки, аналитика, звуки по редкости, трей и Discord/Telegram",
    okText: "Круто",
  });
}

// ── Custom Minigame Bar Overlay Controls + Anime/Photo Gallery ───────────────
window.__mgBarPhoto = "";
let mgSaveTimer = null;

window.__wpCat = "all";

function wpCategory(name) {
  const n = String(name || "").toLowerCase();
  if (n.startsWith("umamusume")) return "uma";
  if (/^(jjk|bleach|onepiece|csm|ds|solo|naruto|berserk)/.test(n)) return "shonen";
  return "vibe";
}

function setWpCat(cat) {
  window.__wpCat = cat || "all";
  document.querySelectorAll(".wp-cat").forEach((b) => {
    b.classList.toggle("active", b.getAttribute("onclick")?.includes(`'${window.__wpCat}'`));
  });
  loadWallpaperGalleries();
}

function prettyWpLabel(name) {
  const n = String(name || "");
  if (n.includes("umamusume_721lp3")) return "Tokai Teio";
  if (n.includes("umamusume_o31g77")) return "Meisho Doto";
  if (n.includes("umamusume_race")) return "Umamusume";
  if (n.includes("anime_girl_72yzje")) return "Neon Shore";
  if (n.includes("anime_girl_zmkwmv")) return "Noir Anime";
  if (n.includes("anime_night_2yw6q6")) return "Rainy City";
  if (n.includes("jjk_w5xdzx")) return "Mahoraga";
  if (n.includes("jjk_")) return "JJK";
  if (n.includes("bleach_")) return "Bleach";
  if (n.includes("onepiece_dgy7mg")) return "Straw Hats";
  if (n.includes("onepiece_")) return "One Piece";
  if (n.includes("csm_")) return "Makima";
  if (n.includes("ds_pkxwwe")) return "Nezuko";
  if (n.includes("ds_")) return "Demon Slayer";
  if (n.includes("solo_")) return "Solo Leveling";
  if (n.includes("naruto_")) return "Itachi";
  if (n.includes("eva_")) return "Evangelion";
  if (n.includes("berserk_")) return "Berserk";
  if (n.includes("fate_")) return "Saber";
  return n.replace(/\.[^.]+$/, "").slice(0, 14);
}

async function loadWallpaperGalleries() {
  if (!API || !API.list_wallpapers) return;
  try {
    const allFiles = await API.list_wallpapers();
    const cat = window.__wpCat || "all";
    const files = Array.isArray(allFiles)
      ? (cat === "all" ? allFiles : allFiles.filter((f) => wpCategory(f) === cat))
      : [];
    const gMain = document.getElementById("wpGalleryMain");
    const gBar = document.getElementById("wpGalleryBar");
    if (!files.length) {
      if (gMain) gMain.innerHTML = "";
      if (gBar) gBar.innerHTML = "";
      return;
    }
    const build = (activeName, fn) => files.map((f) => `
      <button type="button" class="wp-thumb ${f === activeName ? "active" : ""}" onclick="${fn}('${esc(f)}')" title="${esc(f)}">
        <img src="/wallpapers/${encodeURIComponent(f)}" loading="lazy" alt="" />
        <span>${esc(prettyWpLabel(f))}</span>
      </button>
    `).join("");
    if (gMain) gMain.innerHTML = build(themeCfg.wallpaper || "", "selectMainWallpaperPreset");
    if (gBar) gBar.innerHTML = build(window.__mgBarPhoto || "", "selectBarPhotoPreset");
  } catch (e) {}
}

async function selectMainWallpaperPreset(name) {
  if (!API || !API.set_wallpaper_preset) return;
  const res = await API.set_wallpaper_preset(name);
  if (res && res.ok) {
    themeCfg.wallpaper = res.file;
    applyThemeToDOM();
    loadWallpaperGalleries();
    toast(`Обои: ${prettyWpLabel(res.file)}`);
  }
}

async function selectBarPhotoPreset(name) {
  window.__mgBarPhoto = name;
  const en = document.getElementById("mgEnabled");
  if (en) en.checked = true;
  const st = document.getElementById("mgStyle");
  if (st) { st.value = "photo"; RpSelect.refresh(st); }
  const hEl = document.getElementById("mgHeight");
  if (hEl && (Number(hEl.value) < 28 || Number(hEl.value) > 54)) { hEl.value = 36; }
  const rEl = document.getElementById("mgRadius");
  if (rEl && Number(rEl.value) < 8) { rEl.value = 10; }
  const pName = document.getElementById("mgPhotoName");
  if (pName) pName.textContent = `Фото: ${prettyWpLabel(name)} (${name})`;
  await saveMgBarCfg();
  loadWallpaperGalleries();
  toast(`В полосе: ${prettyWpLabel(name)}`);
}

async function pickMgBarPhoto() {
  if (!API || !API.pick_minigame_bar_photo) return;
  const res = await API.pick_minigame_bar_photo();
  if (res && res.ok) {
    await loadMgBarCfg();
    await loadWallpaperGalleries();
    toast(`Фото для полосы: ${res.file}`);
  }
}

async function removeMgBarPhoto() {
  if (!API || !API.remove_minigame_bar_photo) return;
  const res = await API.remove_minigame_bar_photo();
  if (res && res.ok) {
    await loadMgBarCfg();
    await loadWallpaperGalleries();
    toast("Фото убрано из полосы");
  }
}

async function loadMgBarCfg() {
  if (!API || !API.get_minigame_bar_config) return;
  try {
    const c = await API.get_minigame_bar_config();
    window.__mgBarPhoto = c.photo || "";
    document.getElementById("mgEnabled").checked = c.enabled !== false;
    document.getElementById("mgAlwaysShow").checked = Boolean(c.always_show);
    document.getElementById("mgShowLabel").checked = c.show_label !== false;
    const st = document.getElementById("mgStyle");
    if (st) { st.value = c.style || "neon-glow"; RpSelect.refresh(st); }
    const pn = document.getElementById("mgPhotoName");
    if (pn) pn.textContent = c.photo ? `Фото: ${prettyWpLabel(c.photo)} (${c.photo})` : "Фото не выбрано";
    document.getElementById("mgColor1").value = c.color1 || "#60a5fa";
    document.getElementById("mgColor2").value = c.color2 || "#e879f9";
    document.getElementById("mgGlow").value = c.glow ?? 75;
    document.getElementById("mgOpacity").value = c.opacity ?? 92;
    document.getElementById("mgSpeed").value = Math.round((c.speed ?? 1.2) * 100);
    document.getElementById("mgWidth").value = c.width ?? 440;
    document.getElementById("mgHeight").value = c.height ?? 36;
    const oy = document.getElementById("mgOffsetY"); if (oy) oy.value = c.offset_y ?? 16;
    document.getElementById("mgRadius").value = c.radius ?? 10;
    document.getElementById("mgPosY").value = c.pos_y ?? 76;
    const py = document.getElementById("mgPhotoY"); if (py) py.value = c.photo_y ?? 30;
    const pd = document.getElementById("mgPhotoDim"); if (pd) pd.value = c.photo_dim ?? 22;
    const pb = document.getElementById("mgPhotoBlur"); if (pb) pb.value = c.photo_blur ?? 0;
    renderMgBarPreview();
    loadWallpaperGalleries();
  } catch (e) {}
}

function collectMgBarCfg() {
  return {
    enabled: Boolean(document.getElementById("mgEnabled")?.checked),
    always_show: Boolean(document.getElementById("mgAlwaysShow")?.checked),
    show_label: Boolean(document.getElementById("mgShowLabel")?.checked),
    style: document.getElementById("mgStyle")?.value || "neon-glow",
    photo: window.__mgBarPhoto || "",
    photo_y: Number(document.getElementById("mgPhotoY")?.value ?? 30),
    photo_dim: Number(document.getElementById("mgPhotoDim")?.value ?? 22),
    photo_blur: Number(document.getElementById("mgPhotoBlur")?.value ?? 0),
    color1: document.getElementById("mgColor1")?.value || "#60a5fa",
    color2: document.getElementById("mgColor2")?.value || "#e879f9",
    glow: Number(document.getElementById("mgGlow")?.value ?? 75),
    opacity: Number(document.getElementById("mgOpacity")?.value ?? 94),
    speed: Number(document.getElementById("mgSpeed")?.value ?? 120) / 100,
    width: Number(document.getElementById("mgWidth")?.value ?? 440),
    height: Number(document.getElementById("mgHeight")?.value ?? 36),
    offset_y: Number(document.getElementById("mgOffsetY")?.value ?? 16),
    radius: Number(document.getElementById("mgRadius")?.value ?? 10),
    pos_y: Number(document.getElementById("mgPosY")?.value ?? 76),
  };
}

function renderMgBarPreview() {
  const c = collectMgBarCfg();
  syncLbl("vMgGlow", `${c.glow}%`);
  syncLbl("vMgOp", `${c.opacity}%`);
  syncLbl("vMgSpd", `${c.speed.toFixed(1)}x`);
  syncLbl("vMgW", `${c.width}px`);
  syncLbl("vMgH", `${c.height}px`);
  syncLbl("vMgOy", `${c.offset_y >= 0 ? "+" : ""}${c.offset_y}px`);
  syncLbl("vMgRad", `${c.radius}px`);
  syncLbl("vMgY", `${c.pos_y}%`);
  syncLbl("vMgPy", `${c.photo_y}%`);
  syncLbl("vMgPd", `${c.photo_dim}%`);
  syncLbl("vMgPb", `${c.photo_blur}px`);
  syncAllRanges();

  const bar = document.getElementById("mgPrevBar");
  const fill = document.getElementById("mgPrevFill");
  const lbl = document.getElementById("mgPrevLbl");
  if (!bar || !fill) return;
  bar.style.width = `${Math.min(420, Math.round(c.width * 0.8))}px`;
  bar.style.height = `${Math.min(110, c.height)}px`;
  bar.style.borderRadius = `${Math.min(Math.floor(c.height / 2), c.radius)}px`;
  bar.style.opacity = String(c.opacity / 100);
  bar.style.boxShadow = c.glow > 0 ? `0 0 ${Math.round(c.glow * 0.28)}px ${c.color1}88` : "none";
  if (lbl) lbl.style.display = c.show_label ? "" : "none";

  if (c.photo) {
    const dimA = (c.photo_dim / 100).toFixed(2);
    fill.style.background = `linear-gradient(rgba(5,5,8,${dimA}),rgba(5,5,8,${dimA})), url('/wallpapers/${encodeURIComponent(c.photo)}') center ${c.photo_y}% / cover no-repeat`;
    fill.style.filter = c.photo_blur > 0 ? `blur(${c.photo_blur}px)` : "none";
    fill.style.animation = "none";
  } else {
    fill.style.filter = "none";
    fill.style.animation = `mgShimmer ${(2.6 / Math.max(0.3, c.speed)).toFixed(2)}s linear infinite`;
    if (c.style === "rainbow") {
      fill.style.background = "linear-gradient(90deg,#f43f5e,#fbbf24,#4ade80,#60a5fa,#e879f9,#f43f5e)";
    } else if (c.style === "obsidian") {
      fill.style.background = `linear-gradient(90deg,rgba(255,255,255,0.12),${c.color1}99,rgba(255,255,255,0.12))`;
    } else if (c.style === "minimal-line") {
      fill.style.background = `linear-gradient(90deg,transparent,${c.color1},${c.color2},transparent)`;
    } else {
      fill.style.background = `linear-gradient(90deg,${c.color1},${c.color2},${c.color1})`;
    }
    fill.style.backgroundSize = "200% 100%";
  }
}

function saveMgBarCfg(debounced = false) {
  renderMgBarPreview();
  clearTimeout(mgSaveTimer);
  const run = async () => {
    if (API && API.save_minigame_bar_config) await API.save_minigame_bar_config(collectMgBarCfg());
  };
  if (debounced) mgSaveTimer = setTimeout(run, 150);
  else run();
}

async function previewMgBarInRoblox() {
  await saveMgBarCfg();
  if (API && API.preview_minigame_bar) {
    await API.preview_minigame_bar(4.5);
    toast("Полоса показана поверх Roblox на 4.5 сек");
  }
}

// ── Doctor Diagnostics ───────────────────────────────────────────────────────
async function refreshDoctorDot() {
  if (!API || !API.run_diagnostics) return;
  try {
    const d = await API.run_diagnostics();
    const dot = document.getElementById("doctorDot");
    if (dot) dot.className = `doc-dot ${d.overall === "error" ? "error" : (d.overall === "warn" ? "warn" : "")}`;
  } catch (e) {}
}

async function openDoctor() {
  openOverlay("doctorBackdrop");
  await refreshDoctor();
}

async function refreshDoctor() {
  if (!API || !API.run_diagnostics) return;
  const host = document.getElementById("doctorList");
  host.innerHTML = '<div class="feed-empty">Проверяю систему…</div>';
  const d = await API.run_diagnostics();
  const dot = document.getElementById("doctorDot");
  if (dot) dot.className = `doc-dot ${d.overall === "error" ? "error" : (d.overall === "warn" ? "warn" : "")}`;
  host.innerHTML = (d.checks || []).map((c) => `
    <div class="doc-item ${esc(c.status)}">
      <span class="di-dot"></span>
      <div class="di-body">
        <div class="di-title">${esc(c.title)}</div>
        <div class="di-detail">${esc(c.detail)}</div>
      </div>
      ${c.action ? `<button class="btn btn-xs" onclick="doctorFix('${esc(c.action)}')">${esc(c.action_label || "Открыть")}</button>` : ""}
    </div>
  `).join("");
}

function doctorFix(act) {
  closeOverlay("doctorBackdrop");
  if (act === "arm" || act === "reload") cmdEngine(act);
  else if (act === "tab_profiles") switchTab("profiles");
  else if (act === "tab_beta") switchTab("beta");
  else if (act === "tab_catches") switchTab("catches");
  else if (act === "zone") { switchTab("catches"); openChatZoneSelector(); }
  else if (act === "update") applyStudioUpdate();
}

// ── First-Run Onboarding Wizard ──────────────────────────────────────────────
let wizStep = 0;
function openWizard() { wizStep = 0; renderWizard(); openOverlay("wizardBackdrop"); }
function wizNav(delta) {
  wizStep += delta;
  if (wizStep > 2) { finishWizard(); return; }
  wizStep = Math.max(0, wizStep);
  renderWizard();
}
function finishWizard() {
  closeOverlay("wizardBackdrop");
  themeCfg.onboarded = true;
  scheduleSaveTheme();
  toast("Готово! Приятной рыбалки.");
}
function renderWizard() {
  document.getElementById("wizStepTag").textContent = `Шаг ${wizStep + 1} из 3`;
  document.getElementById("wizBack").style.visibility = wizStep === 0 ? "hidden" : "visible";
  document.getElementById("wizNext").textContent = wizStep === 2 ? "Начать" : "Дальше";
  const body = document.getElementById("wizBody");
  if (wizStep === 0) {
    const rbxOk = liveState && liveState.roblox;
    body.innerHTML = `<h3>Добро пожаловать в ReelPulse</h3>
      <p>Короткий гайд на 15 секунд — можно пропустить в любой момент.</p>
      <div class="mg-grid">
        <div class="mg-card">
          <b>1. Выбери удочку</b>
          <span>Открой «Главная» или «Профили» и выбери пресет под свою удочку.</span>
        </div>
        <div class="mg-card">
          <b>2. Запусти в Roblox</b>
          <span>Нажми <span class="mg-kbd">СТАРТ</span> или <span class="mg-kbd">F1</span> — макрос сам переключится в игру.</span>
        </div>
        <div class="mg-card">
          <b>3. Хоткеи</b>
          <span><span class="mg-kbd">F1</span> старт/пауза · <span class="mg-kbd">F3</span> релоад · <span class="mg-kbd">F12</span> выход.</span>
        </div>
        <div class="mg-card">
          <b>Roblox: ${rbxOk ? "Найден" : "Не запущен"}</b>
          <span>${rbxOk ? "Можно начинать прямо сейчас." : "Открой Roblox перед запуском ловли."}</span>
        </div>
      </div>`;
  } else if (wizStep === 1) {
    body.innerHTML = `<h3>Кастомизация под себя</h3>
      <p>В разделе «Кастомизация» можно полностью переделать внешний вид ReelPulse.</p>
      <div class="mg-grid">
        <div class="mg-card">
          <b>Обои и темы</b>
          <span>Дефолтная гитара, 21 аниме-обоина или свой GIF / видео-вайб.</span>
        </div>
        <div class="mg-card">
          <b>Своя полоса мини-игры</b>
          <span>Ставь любое фото или GIF прямо на полосу ловли в Roblox (60 FPS).</span>
        </div>
        <div class="mg-card">
          <b>Живой HUD</b>
          <span>Dynamic Island поверх игры с уловом, скоростью и целью сессии.</span>
        </div>
        <div class="mg-card">
          <b>Звуки и эффекты</b>
          <span>Струны гитары, дождь, частицы и звуки на редкий улов.</span>
        </div>
      </div>`;
  } else {
    body.innerHTML = `<h3>Умные инструменты</h3>
      <p>Всё готово к долгому фарму на любом ПК или ноуте.</p>
      <div class="mg-grid">
        <div class="mg-card">
          <b>OCR-счётчик чата</b>
          <span>Открой чат в Roblox (<span class="mg-kbd">/</span>) и выдели область — считает улов и редкости.</span>
        </div>
        <div class="mg-card">
          <b>Доктор системы</b>
          <span>Кнопка «Доктор» вверху справа проверит DPI, окно Roblox и профили.</span>
        </div>
      </div>
      <div class="row-gap" style="margin-top:12px">
        <button class="btn btn-primary" onclick="finishWizard(); switchTab('custom');">Открыть кастомизацию</button>
        <button class="btn" onclick="closeOverlay('wizardBackdrop'); openDoctor();">Проверить «Доктором»</button>
      </div>`;
  }
}

// ── Live Event Hooks from Python Backend ─────────────────────────────────────
window.__onCatchEvent = function (entry) {
  if (!entry) return;
  const rar = String(entry.rarity || "Unknown").toLowerCase();
  if (["secret", "exotic", "mythical", "limited", "apex"].includes(rar)) playSfxSlot("mythic");
  else if (rar === "legendary") playSfxSlot("rare");
  else playSfxSlot("common");
  toast(`+${entry.fish || "рыба"} (${entry.rarity || "?"})`);
  if (document.getElementById("view-catches")?.classList.contains("active")) loadTrackerState();
};

window.__onGoalEvent = function (ev) {
  if (!ev) return;
  playSfxSlot("goal");
  toast(`${ev.title}: ${ev.message}`);
};

window.__onEngineEvent = function (ev) {
  if (!ev) return;
  playSfxSlot("pause");
  toast(ev.message || "Событие движка");
};
