(() => {
  "use strict";
  const TT = window.TT;
  const { esc, badge, fmtTime, parseIso, countdown, notify } = TT;
  const REFRESH_MS = 30000;
  const LIMIT = 5; // per mode group; the server merges all-modes + bus/tram/boat results

  const $ = (s, r = document) => r.querySelector(s);
  const el = {
    views: $("#views"), board: $("#viewBoard"), trip: $("#viewTrip"), mapv: $("#viewMap"),
    form: $("#tripForm"), from: $("#from"), to: $("#to"), swap: $("#swap"), fromGeo: $("#fromGeo"),
    timeMode: $("#timeMode"), date: $("#tDate"), time: $("#tTime"), now: $("#tNow"),
    title: $("#tripTitle"), label: $("#tripLabel"), alerts: $("#tripAlerts"), dot: $("#tripDot"), sync: $("#tripSync"),
    rows: $("#tripRows"), modes: $("#tripModes"), later: $("#later"), earlier: $("#earlier"), tripNow: $("#tripNow"),
  };

  const state = {
    view: "board",
    isArrival: false,
    conns: [],
    open: new Set(),
    query: null, // {from, to, date, time, isArrival}
    lastSync: 0,
    loading: false,
    error: null,
    lastField: "from",
    tmode: "all",
    ctrl: null,
  };

  // ---------- views ----------
  function setView(v) {
    state.view = v;
    document.body.dataset.view = v;
    el.board.hidden = v !== "board";
    el.trip.hidden = v !== "trip";
    el.mapv.hidden = v !== "map";
    el.views.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.view === v)));
    try { localStorage.setItem("tt.view", v); } catch {}
    if (v === "trip") {
      if (!el.from.value) el.from.focus();
      if (state.query && Date.now() - state.lastSync > REFRESH_MS) search(state.query, { quiet: true });
    }
    document.dispatchEvent(new CustomEvent("tt:view", { detail: v }));
  }
  el.views.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-view]");
    if (b) setView(b.dataset.view);
  });

  // ---------- fields + autocomplete ----------
  function setField(input, st) {
    input.value = st ? st.name : "";
    if (st && st.id) input.dataset.id = st.id; else delete input.dataset.id;
    if (st && st.geo) input.dataset.geo = String(st.geo); else delete input.dataset.geo;
  }
  function getField(input) {
    const name = input.value.trim();
    if (!name) return null;
    return { id: input.dataset.id || "", name, geo: input.dataset.geo ? Number(input.dataset.geo) : null };
  }

  function attachAutocomplete(input) {
    const list = input.parentElement.querySelector(".results");
    let items = [], active = -1, timer = null, ctrl = null;
    const close = () => { list.hidden = true; active = -1; };
    const render = () => {
      list.innerHTML = items.length
        ? items.map((r, i) => `<li role="option" data-i="${i}" aria-selected="${i === active}"><span>${esc(r.name)}</span><span class="t">${esc((r.icon || "arrêt").toUpperCase())}</span></li>`).join("")
        : `<li class="empty">AUCUNE GARE TROUVÉE</li>`;
      list.hidden = false;
    };
    const pick = (i) => {
      const r = items[i];
      if (!r) return false;
      setField(input, { id: r.id, name: r.name });
      close();
      const other = input === el.from ? el.to : el.from;
      if (!other.value) other.focus(); else el.form.requestSubmit();
      return true;
    };
    input.addEventListener("focus", () => { state.lastField = input === el.from ? "from" : "to"; input.select(); });
    input.addEventListener("input", () => {
      delete input.dataset.id; delete input.dataset.geo;
      clearTimeout(timer);
      const q = input.value.trim();
      if (q.length < 2) { items = []; close(); return; }
      timer = setTimeout(async () => {
        if (ctrl) ctrl.abort();
        ctrl = new AbortController();
        try {
          const res = await ttFetch(`api/search?q=${encodeURIComponent(q)}`, { signal: ctrl.signal });
          const data = await res.json();
          items = (data.stations || []).slice(0, 8);
          active = items.length ? 0 : -1;
          if (document.activeElement === input) render();
        } catch (e) {
          if (e.name !== "AbortError") { items = []; render(); }
        }
      }, 160);
    });
    input.addEventListener("keydown", (e) => {
      if (list.hidden) { if (e.key === "Escape") input.blur(); return; }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        if (!items.length) return;
        e.preventDefault();
        active = (active + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
        render();
      } else if (e.key === "Enter") {
        if (items.length) { e.preventDefault(); pick(active < 0 ? 0 : active); }
      } else if (e.key === "Escape") { close(); }
    });
    input.addEventListener("blur", () => setTimeout(close, 120));
    list.addEventListener("mousedown", (e) => {
      const li = e.target.closest("li[data-i]");
      if (li) { e.preventDefault(); pick(Number(li.dataset.i)); }
    });
  }
  attachAutocomplete(el.from);
  attachAutocomplete(el.to);

  el.swap.addEventListener("click", () => {
    const a = getField(el.from), b = getField(el.to);
    setField(el.from, b); setField(el.to, a);
    el.swap.classList.toggle("spun");
    if (a && b) el.form.requestSubmit();
  });

  // ---------- GPS as Départ ----------
  let geoBusy = false;
  el.fromGeo.addEventListener("click", async () => {
    if (geoBusy) return;
    if (!("geolocation" in navigator)) return notify("GÉOLOCALISATION NON SUPPORTÉE PAR CE NAVIGATEUR — SAISISSEZ LE DÉPART.", "err");
    if (!window.isSecureContext) return notify("GÉOLOCALISATION INDISPONIBLE — CONNEXION NON SÉCURISÉE (HTTPS REQUIS).", "err");
    geoBusy = true;
    el.fromGeo.setAttribute("aria-busy", "true");
    notify("LOCALISATION EN COURS…", "", 0);
    try {
      let pos;
      try { pos = await TT.getPosition(); }
      catch (e) { notify(TT.GEO_ERRORS[e && e.code] || "ERREUR DE GÉOLOCALISATION — RÉESSAYEZ.", "err", 10000); return; }
      let list;
      try { list = await TT.nearbyStations(pos.coords.latitude, pos.coords.longitude); }
      catch { notify("ERREUR API — IMPOSSIBLE DE TROUVER LES ARRÊTS PROCHES. RÉESSAYEZ.", "err", 10000); return; }
      const near = list[0];
      if (!near) { notify("AUCUN ARRÊT TROUVÉ À PROXIMITÉ — SAISISSEZ LE DÉPART.", "warn", 10000); return; }
      const dist = Math.round(near.distance ?? 0);
      setField(el.from, { id: near.id, name: near.name, geo: dist });
      notify(`DÉPART : ARRÊT LE PLUS PROCHE — ${near.name.toUpperCase()} · ${dist} M`, "", 6000);
      if (el.to.value) el.form.requestSubmit(); else el.to.focus();
    } finally {
      geoBusy = false;
      el.fromGeo.removeAttribute("aria-busy");
    }
  });

  // ---------- time options ----------
  el.timeMode.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-v]");
    if (!b) return;
    state.isArrival = b.dataset.v === "1";
    el.timeMode.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    setCustom(true);
  });
  // Date/time are always filled (Europe/Zurich) so the controls never render empty;
  // until the user edits them, searches send no date/time and the API uses "now".
  const fillNow = () => { const z = zurichParts(Date.now()); el.date.value = z.date; el.time.value = z.time; };
  const setCustom = (v) => { state.custom = v; el.now.setAttribute("aria-pressed", String(!v)); };
  [el.date, el.time].forEach((x) => x.addEventListener("input", () => setCustom(true)));
  setInterval(() => { if (!state.custom && document.activeElement !== el.date && document.activeElement !== el.time) fillNow(); }, 30000);
  el.now.addEventListener("click", () => {
    fillNow(); setCustom(false);
    state.isArrival = false;
    el.timeMode.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", String(x.dataset.v === "0")));
    if (el.from.value && el.to.value) el.form.requestSubmit();
  });

  // ---------- search ----------
  const zurichParts = (ms) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Zurich", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(ms).map((x) => [x.type, x.value]));
    return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
  };
  fillNow(); setCustom(false);

  el.form.addEventListener("submit", (e) => {
    e.preventDefault();
    const from = getField(el.from), to = getField(el.to);
    if (!from) { el.from.focus(); return notify("SAISISSEZ UN DÉPART.", "warn"); }
    if (!to) { el.to.focus(); return notify("SAISISSEZ UNE ARRIVÉE.", "warn"); }
    if (from.id && from.id === to.id) return notify("DÉPART ET ARRIVÉE IDENTIQUES.", "warn");
    let date = state.custom ? el.date.value : "", time = state.custom ? el.time.value : "";
    if (time && !date) date = zurichParts(Date.now()).date;
    if (date && !time) time = "00:00";
    document.activeElement && document.activeElement.blur && el.form.contains(document.activeElement) && document.activeElement.blur();
    try { localStorage.setItem("tt.trip", JSON.stringify({ from, to })); } catch {}
    state.open.clear();
    search({ from, to, date, time, isArrival: state.isArrival });
  });

  function connKey(c) { return `${c.from.departureTimestamp}|${(c.products || []).join(",")}|${c.to.arrivalTimestamp}`; }

  function connParams(q) {
    const params = new URLSearchParams({ from: q.from.id || q.from.name, to: q.to.id || q.to.name, limit: String(LIMIT) });
    if (q.date) params.set("date", q.date);
    if (q.time) params.set("time", q.time);
    if (q.isArrival) params.set("isArrivalTime", "1");
    return params;
  }

  const getConns = async (q) => {
    const res = await ttFetch(`api/connections?${connParams(q)}`, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()).connections || [];
  };
  // Connections departing in the `span` minutes before `dep0` (epoch s), paged forward so slow buses
  // are not skipped. If there are none, "arrive by" the first result's arrival jumps over the gap.
  async function fetchBefore(q, first, span) {
    const dep0 = first.from.departureTimestamp, out = new Map();
    let t = dep0 - span * 60;
    for (let i = 0; i < 4; i++) {
      const z = zurichParts(t * 1000);
      const list = await getConns({ ...q, date: z.date, time: z.time, isArrival: false });
      list.filter((c) => c.from.departureTimestamp < dep0).forEach((c) => out.set(connKey(c), c));
      const last = Math.max(0, ...list.map((c) => c.from.departureTimestamp));
      if (!list.length || last >= dep0 || last < t) break;
      t = last + 60;
    }
    if (!out.size) {
      const z = zurichParts(first.to.arrivalTimestamp * 1000 - 60000);
      (await getConns({ ...q, date: z.date, time: z.time, isArrival: true }))
        .filter((c) => c.from.departureTimestamp < dep0).forEach((c) => out.set(connKey(c), c));
    }
    return [...out.values()];
  }
  function prepend(list) {
    const seen = new Set(state.conns.map(connKey));
    const add = list.filter((c) => !seen.has(connKey(c)));
    state.conns = add.concat(state.conns).sort((a, b) => a.from.departureTimestamp - b.from.departureTimestamp);
    return add.length;
  }

  // As in the CFF app, a timed search also shows the last connection before the requested time.
  async function addPrevious(q) {
    const first = state.conns[0];
    if (!first || state.query !== q || state.conns.some((c) => c._before)) return;
    try {
      const prev = (await fetchBefore(q, first, 30)).sort((a, b) => b.from.departureTimestamp - a.from.departureTimestamp)[0];
      if (!prev || state.query !== q || state.conns.some((c) => c._before)) return;
      if (prepend([Object.assign(prev, { _before: true })])) renderRows();
    } catch { /* optional extra row */ }
  }

  let timer = null;
  async function search(q, { quiet = false, append = 0 } = {}) {
    if (!append) clearTimeout(timer);
    if (state.ctrl) state.ctrl.abort();
    const ctrl = new AbortController();
    state.ctrl = ctrl;
    if (!append) state.query = q;
    state.loading = true;
    if (!append) {
      el.title.textContent = `${q.from.name} → ${q.to.name}`;
      el.label.textContent = q.from.geo ? `ITINÉRAIRE · DÉPART À ${q.from.geo} M` : "ITINÉRAIRE";
      if (!quiet) { state.conns = []; renderRows(); }
    }
    renderStatus();
    try {
      const res = await ttFetch(`api/connections?${connParams(q)}`, { signal: ctrl.signal, cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      const list = data.connections || [];
      if (append > 0) {
        const seen = new Set(state.conns.map(connKey));
        state.conns = state.conns.concat(list.filter((c) => !seen.has(connKey(c))));
      } else if (append < 0) {
        const seen = new Set(state.conns.map(connKey));
        state.conns = list.filter((c) => !seen.has(connKey(c))).concat(state.conns);
      } else {
        // A quiet refresh keeps the earlier connections already shown (PLUS TÔT, previous one).
        const keys = new Set(list.map(connKey)), ts = list.map((c) => c.from.departureTimestamp);
        const lo = Math.min(...ts), hi = Math.max(...ts);
        const kept = quiet && list.length ? state.conns.filter((c) => !keys.has(connKey(c)) && (c.from.departureTimestamp < lo || c.from.departureTimestamp > hi)) : [];
        state.conns = kept.concat(list);
        if (data.from && data.from.name && !q.from.id) el.title.textContent = `${data.from.name} → ${(data.to && data.to.name) || q.to.name}`;
      }
      state.conns.sort((a, b) => a.from.departureTimestamp - b.from.departureTimestamp);
      state.stale = !!data.stale;
      state.error = null;
      state.lastSync = Date.now();
    } catch (e) {
      if (e.name === "AbortError") return;
      state.error = e.message || "ERREUR";
    } finally {
      if (state.ctrl === ctrl) {
        state.ctrl = null;
        state.loading = false;
        renderRows();
        renderStatus();
        if (!append) {
          timer = setTimeout(refresh, state.error ? 8000 : REFRESH_MS);
          if (q.time && !q.isArrival && !state.error) addPrevious(q);
        }
      }
    }
  }
  function refresh() {
    if (!state.query) return;
    if (state.view !== "trip" || document.hidden) { timer = setTimeout(refresh, REFRESH_MS); return; }
    search(state.query, { quiet: true });
  }
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && state.view === "trip" && state.query && Date.now() - state.lastSync > REFRESH_MS) search(state.query, { quiet: true });
  });

  el.later.addEventListener("click", () => {
    const last = state.conns[state.conns.length - 1];
    if (!last || !state.query) return;
    const t = zurichParts(last.from.departureTimestamp * 1000 + 60000);
    search({ ...state.query, date: t.date, time: t.time, isArrival: false }, { append: 1 });
  });
  el.tripNow.addEventListener("click", () => el.now.click());
  el.earlier.addEventListener("click", async () => {
    const first = state.conns[0], q = state.query;
    if (!first || !q || state.earlierBusy) return;
    state.earlierBusy = true;
    renderRows();
    try {
      const list = await fetchBefore(q, first, 60);
      if (state.query === q && !prepend(list)) notify("AUCUNE CONNEXION PLUS TÔT TROUVÉE.", "", 5000);
    } catch {
      notify("ERREUR API — CONNEXIONS PLUS TÔT INDISPONIBLES. RÉESSAYEZ.", "err", 6000);
    } finally {
      state.earlierBusy = false;
      renderRows();
    }
  });
  // Rows departing before the requested time (previous connection, PLUS TÔT) are tagged as such.
  const beforeReq = (c) => {
    const q = state.query;
    if (!q || !q.time || q.isArrival) return "";
    const z = zurichParts(c.from.departureTimestamp * 1000);
    return `${z.date} ${z.time}` < `${q.date} ${q.time}` ? `<span class="est before">AVANT ${esc(q.time)}</span>` : "";
  };

  // ---------- rendering ----------
  const strip = (p) => (p ? String(p).replace(/!$/, "") : null);
  function stopInfo(s, kind) {
    if (!s) return null;
    const ts = (kind === "dep" ? s.departureTimestamp : s.arrivalTimestamp) || 0;
    const sched = ts * 1000;
    const delay = typeof s.delay === "number" ? s.delay : null;
    const progT = parseIso(s.prognosis && (kind === "dep" ? s.prognosis.departure : s.prognosis.arrival));
    const expected = progT || (delay != null ? sched + delay * 60000 : sched);
    const planned = strip(s.platform), prog = strip(s.prognosis && s.prognosis.platform);
    const realDelay = delay != null ? delay : progT ? Math.round((progT - sched) / 60000) : null;
    return {
      sched, expected, delay: realDelay,
      platform: prog || planned,
      planned,
      platformChanged: !!(prog && planned && prog !== planned),
      station: s.station && s.station.name,
    };
  }
  function durText(str) {
    const m = /(\d+)d(\d+):(\d+):(\d+)/.exec(str || "");
    if (!m) return "—";
    const mins = Number(m[1]) * 1440 + Number(m[2]) * 60 + Number(m[3]);
    return mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)} h ${String(mins % 60).padStart(2, "0")}`;
  }
  const minsText = (ms) => {
    const m = Math.max(0, Math.round(ms / 60000));
    return m < 60 ? `${m} MIN` : `${Math.floor(m / 60)} H ${String(m % 60).padStart(2, "0")}`;
  };
  function timeCell(i) {
    if (!i || !i.sched) return `<span class="tm">—</span>`;
    const late = i.delay > 0;
    return `<span class="tm${late ? " late" : ""}">${fmtTime.format(i.sched)}</span>${late ? `<span class="dl${i.delay >= 5 ? " big" : ""}">+${i.delay} min</span>` : ""}`;
  }
  const pfCell = (i, word = "VOIE") => i && i.platform
    ? i.platformChanged
      ? `<span class="pf chg" title="Changement de voie">${word} <s class="pfold">${esc(i.planned)}</s><b class="pfnew">${esc(i.platform)}</b></span>`
      : `<span class="pf" title="${word}">${word} ${esc(i.platform)}</span>`
    : `<span class="pf dim">—</span>`;

  function productBadges(c) {
    const out = [];
    (c.sections || []).forEach((s) => {
      if (s.journey) {
        const b = badge(s.journey);
        out.push(`${TT.vehicle(b.type, "", true)}<span class="badge sm ${b.type}"${TT.opStyle(b)}><span class="c">${esc(b.c)}</span>${b.n ? `<span class="n">${esc(b.n)}</span>` : ""}</span>`);
      } else if (s.walk && s.walk.duration) {
        out.push(`<span class="walk-ico" title="Marche">MARCHE</span>`);
      }
    });
    return out.join(`<span class="sep">›</span>`);
  }

  function legs(c) {
    const secs = c.sections || [];
    let html = "";
    let prevArr = null;
    secs.forEach((s, idx) => {
      const dep = stopInfo(s.departure, "dep");
      const arr = stopInfo(s.arrival, "arr");
      if (s.journey) {
        if (prevArr && dep && idx > 0 && secs[idx - 1].journey) {
          html += `<div class="xfer">CORRESPONDANCE · ${minsText(dep.expected - prevArr.expected)} · ${esc((dep.station || "").toUpperCase())}</div>`;
        }
        const b = badge(s.journey);
        const word = b.mode === "train" ? "VOIE" : "QUAI";
        const est = s.estimated ? `<div class="estnote">HEURE DE DÉPART ESTIMÉE — l'horaire open data fait partir cette course de ${esc(s.estimated.via)} à ${new Intl.DateTimeFormat("fr-CH", { timeZone: "Europe/Zurich", hour: "2-digit", minute: "2-digit" }).format(s.estimated.viaTs * 1000)}.</div>` : "";
        const iq = !s.estimated && s.departure && s.departure.station && s.departure.station.id && s.arrival && s.arrival.station && s.arrival.station.id && s.departure.departureTimestamp
          ? new URLSearchParams({ from: s.departure.station.id, to: s.arrival.station.id, ts: String(s.departure.departureTimestamp), num: s.journey.number || "", dest: s.journey.to || "" }).toString() : "";
        const inf = iq ? TT.infoCached(iq) : undefined;
        if (iq && inf === undefined) pendingInfo.push(iq);
        const occN = [1, 2, 3].includes(Number(s.journey.capacity2nd)) ? Number(s.journey.capacity2nd) : inf && inf.found && b.mode === "train" ? inf.occ2 : null;
        const occ = occN ? `<div class="frow">${TT.occTag(occN)}</div>` : "";
        const chg = [[dep, "DÉPART"], [arr, "ARRIVÉE"]].filter(([i]) => i && i.platformChanged).map(([i, w]) => `<span class="feat chg">${word} MODIFIÉ${word === "VOIE" ? "E" : ""} À L'${w} · ${esc(i.planned)} → ${esc(i.platform)}</span>`).join("");
        const linfo = `${chg ? `<div class="frow">${chg}</div>` : ""}${occ}${inf ? TT.infoHtml(inf, b.mode, b.c) : ""}`;
        html += `<div class="leg">
          <div class="lhead">${TT.vehicle(b.type, esc(TT.MODE_LABEL[b.type] || ""))}<span class="badge ${b.type}"${TT.opStyle(b)}><span class="c">${esc(b.c)}</span>${b.n ? `<span class="n">${esc(b.n)}</span>` : ""}</span>
            <span class="ldir">DIRECTION ${esc((s.journey.to || "—").toUpperCase())}</span><span class="lop">${esc(b.opLabel)}</span></div>
          <div class="stop"><span class="st">${timeCell(dep)}</span><span class="sn">${esc(dep && dep.station || "—")}</span>${pfCell(dep, word)}</div>
          <div class="stop"><span class="st">${timeCell(arr)}</span><span class="sn">${esc(arr && arr.station || "—")}</span>${pfCell(arr, word)}</div>
          ${linfo ? `<div class="linfo">${linfo}</div>` : ""}
          ${est}
        </div>`;
        prevArr = arr;
      } else if (s.walk) {
        const d = s.walk.duration ? Math.round(s.walk.duration / 60) : null;
        html += `<div class="walk">MARCHE${d ? ` · ${d} MIN` : ""} → ${esc((arr && arr.station || "").toUpperCase())}</div>`;
      }
    });
    html += `<button type="button" class="mapbtn" data-map="${esc(connKey(c))}">VOIR LE TRAJET SUR LA CARTE →</button>`;
    return html;
  }

  const hasTrain = (c) => (c.sections || []).some((s) => s.journey && badge(s.journey).mode === "train");
  const TMODES = [
    { key: "all", label: "TOUTES" },
    { key: "train", label: "AVEC TRAIN", icon: "train" },
    { key: "local", label: "BUS · TRAM · BATEAU", icon: "bus" },
  ];
  function renderModes() {
    const n = { all: state.conns.length, train: state.conns.filter(hasTrain).length };
    n.local = n.all - n.train;
    el.modes.innerHTML = TMODES.map((m) =>
      `<button type="button" data-tmode="${m.key}" aria-pressed="${state.tmode === m.key}">${m.icon ? `<span class="mi">${TT.ICONS[m.icon]}</span>` : ""}${m.label}<span class="cnt">${state.lastSync ? n[m.key] : "··"}</span></button>`
    ).join("");
  }
  el.modes.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-tmode]");
    if (!b) return;
    state.tmode = b.dataset.tmode;
    renderRows();
  });

  let pendingInfo = [];
  function renderRows() {
    pendingInfo = [];
    const now = Date.now();
    renderModes();
    const shown = state.conns.filter((c) => state.tmode === "all" || (state.tmode === "train") === hasTrain(c));
    if (!state.query) {
      el.rows.innerHTML = `<div class="msg">SAISISSEZ UN DÉPART ET UNE ARRIVÉE</div>`;
    } else if (!state.conns.length && state.loading) {
      el.rows.innerHTML = Array.from({ length: 4 }, () => `<div class="trow">${"<span class='skel'></span>".repeat(6)}</div>`).join("");
    } else if (!state.conns.length && state.error) {
      el.rows.innerHTML = `<div class="msg err">ERREUR — ${esc(String(state.error).toUpperCase())}</div>`;
    } else if (!shown.length) {
      el.rows.innerHTML = `<div class="msg">${state.conns.length ? "AUCUNE CONNEXION DE CE TYPE — ESSAYEZ PLUS TARD →" : "AUCUNE CONNEXION TROUVÉE"}</div>`;
    } else {
      el.rows.innerHTML = shown.map((c) => {
        const key = connKey(c);
        const open = state.open.has(key);
        const dep = stopInfo(c.from, "dep"), arr = stopInfo(c.to, "arr");
        const firstLeg = (c.sections || []).find((s) => s.journey);
        const firstDep = firstLeg ? stopInfo(firstLeg.departure, "dep") : dep;
        const word = firstLeg && badge(firstLeg.journey).mode !== "train" ? "QUAI" : "VOIE";
        const cd = countdown(dep.expected - now);
        const tr = c.transfers || 0;
        const changed = (c.sections || []).some((s) => s.journey && ((stopInfo(s.departure, "dep") || {}).platformChanged || (stopInfo(s.arrival, "arr") || {}).platformChanged));
        return `<div class="conn${open ? " open" : ""}${cd.cls === "gone" ? " gone" : ""}" role="listitem">
          <button type="button" class="trow" data-key="${esc(key)}" aria-expanded="${open}">
            <span class="c-dep">${c.estimated ? "<i class='tilde'>~</i>" : ""}${timeCell(dep)}<span class="cd ${cd.cls}">${cd.text}</span>${c.estimated ? `<span class="est">HEURE ESTIMÉE</span>` : ""}${beforeReq(c)}${cd.cls === "gone" ? `<span class="est before" title="Connexion déjà partie : horaire prévu, retards affichés seulement s'ils ont été publiés">PASSÉE · HORAIRE</span>` : ""}${c.originOffset ? `<span class="orig">DEP. ${esc(c.originOffset.name.split(",").slice(1).join(",").trim().toUpperCase() || c.originOffset.name.toUpperCase())} · ${c.originOffset.m} M</span>` : ""}</span>
            <span class="c-arr">${timeCell(arr)}</span>
            <span class="c-dur r">${durText(c.duration)}</span>
            <span class="c-tr r${tr ? "" : " direct"}">${tr ? `${tr} CORRESP.` : "DIRECT"}</span>
            <span class="c-prod">${productBadges(c)}</span>
            <span class="c-pf r">${pfCell(firstDep, word)}${changed ? `<span class="chgflag">CHGT VOIE</span>` : ""}</span>
            <span class="c-x" aria-hidden="true">${open ? "−" : "+"}</span>
          </button>
          ${open ? `<div class="legs">${legs(c)}</div>` : ""}
        </div>`;
      }).join("");
    }
    el.later.hidden = el.earlier.hidden = !state.conns.length;
    el.later.disabled = el.earlier.disabled = !!state.loading || state.earlierBusy;
    el.earlier.textContent = state.earlierBusy ? "CHARGEMENT…" : "↑ PLUS TÔT";
    // Back to "now" once earlier, departed or timed connections are listed (same as the form's MAINTENANT).
    el.tripNow.hidden = !state.conns.length || !(state.query && (state.query.time || state.conns.some((c) => c.from.departureTimestamp * 1000 < now - 30000)));
    if (pendingInfo.length) Promise.all([...new Set(pendingInfo)].map(TT.getInfo)).then(() => renderRows());

    const delayed = state.conns.filter((c) => (c.sections || []).some((s) => s.journey && ((stopInfo(s.departure, "dep") || {}).delay > 0)));
    el.alerts.textContent = state.lastSync && state.conns.length
      ? (delayed.length ? `[WARN] ${delayed.length} CONNEXION${delayed.length > 1 ? "S" : ""} EN RETARD` : "TRAFIC NOMINAL")
      : "";
    el.alerts.classList.toggle("clear", !delayed.length);
  }

  function renderStatus() {
    if (state.loading) { el.dot.className = "dot loading"; el.sync.textContent = "RECHERCHE…"; return; }
    if (state.error) { el.dot.className = "dot err"; el.sync.textContent = "ERREUR · NOUVEL ESSAI AUTO"; return; }
    if (state.lastSync) {
      el.dot.className = state.stale ? "dot loading" : "dot";
      el.sync.textContent = `${state.stale ? "CACHE" : "LIVE"} · MAJ ${new Intl.DateTimeFormat("fr-CH", { timeZone: "Europe/Zurich", hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(state.lastSync)} · AUTO 30S`;
    }
  }

  el.rows.addEventListener("click", (e) => {
    const mb = e.target.closest("button.mapbtn[data-map]");
    if (mb) {
      const c = state.conns.find((x) => connKey(x) === mb.dataset.map);
      if (c && window.TTMap) window.TTMap.open(c);
      return;
    }
    const b = e.target.closest("button.trow[data-key]");
    if (!b) return;
    const k = b.dataset.key;
    if (state.open.has(k)) state.open.delete(k); else state.open.add(k);
    renderRows();
  });

  setInterval(() => { if (state.view === "trip" && state.conns.length) renderRows(); }, 15000);

  document.addEventListener("keydown", (e) => {
    if (e.target.closest && e.target.closest("input, textarea, select") || e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === "d") { e.preventDefault(); setView("board"); }
    else if (k === "i") { e.preventDefault(); setView("trip"); }
    else if (k === "c") { e.preventDefault(); setView("map"); }
    else if (state.view === "trip" && (k === "/" || k === "f")) { e.preventDefault(); el.from.focus(); }
    else if (state.view === "trip" && k === "r" && state.query) search(state.query, { quiet: true });
  });

  // ---------- init ----------
  try {
    const saved = JSON.parse(localStorage.getItem("tt.trip") || "null");
    if (saved) { setField(el.from, saved.from && !saved.from.geo ? saved.from : null); setField(el.to, saved.to); }
  } catch {}
  let v = "board";
  try { const sv = localStorage.getItem("tt.view"); v = sv === "trip" || sv === "map" ? sv : "board"; } catch {}
  const qv = (location.search.match(/view=(trip|map|board)/) || [])[1];
  if (qv) v = qv;
  setView(v);
  if (v === "trip" && el.from.value && el.to.value) el.form.requestSubmit();
})();
