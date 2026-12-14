(() => {
  "use strict";

  const REFRESH_MS = 30000;
  const RETRY_MS = 5000;
  const MAX_ROWS = 40;
  const TZ = "Europe/Zurich";

  // Stop groups merged into one board when one of these stations is opened (not a default station).
  const STATION_GROUPS = [
    { id: "8501031", ids: ["8501031", "8570030", "8581935", "8594161"], name: "Gland (Gare)" },
    { id: "8581927", ids: ["8581927", "8583432"], name: "Gland Eikenøtt" },
    { id: "8501030", ids: ["8501030", "8570000", "8501227"], name: "Nyon" },
    { id: "8501008", ids: ["8501008", "8587057"], name: "Genève Cornavin" },
    { id: "8501120", ids: ["8501120", "8592050"], name: "Lausanne" },
  ];
  const MODES = [
    { key: "all", label: "TOUS", hot: "a" },
    { key: "train", label: "TRAINS", hot: "t" },
    { key: "bus", label: "BUS", hot: "b" },
    { key: "tram", label: "TRAMS · MÉTRO", hot: "m" },
    { key: "boat", label: "BATEAUX", hot: "l" },
  ];
  const GROUP = { train: "train", bus: "bus", tram: "tram", metro: "tram", cable: "tram", boat: "boat" };
  const svg = (d) => `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="square">${d}</svg>`;
  // Filled pictograms (even-odd cut-outs) so each mode reads by silhouette at 16 px.
  const ico = (d) => `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">${d}</svg>`;
  const dot = (x, y, r) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`;
  const vehicle = (type, label) => `<span class="mi" title="${label || ""}">${ICONS[type] || ""}</span>`;
  const ICONS = {
    train: ico(`<path fill="currentColor" fill-rule="evenodd" d="M8 2h8a4 4 0 0 1 4 4v9a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V6a4 4 0 0 1 4-4zM6.5 6.5v4h11v-4zM10 3.5v1.4h4V3.5z${dot(8, 14.5, 1.1)}${dot(16, 14.5, 1.1)}"/><path stroke="currentColor" stroke-width="1.6" fill="none" d="M8.5 18 6 22M15.5 18 18 22M6.5 20.5h11"/>`),
    bus: ico(`<path fill="currentColor" fill-rule="evenodd" d="M6.5 2h11A1.5 1.5 0 0 1 19 3.5V17a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V3.5A1.5 1.5 0 0 1 6.5 2zM6.5 5v6.5h11V5zM8 3h8v1H8z${dot(8, 14.8, 1)}${dot(16, 14.8, 1)}M6.5 18.5h3V22h-3zM14.5 18.5h3V22h-3z"/><path stroke="currentColor" stroke-width="1.4" fill="none" d="M3 5.5v4M21 5.5v4"/>`),
    tram: ico(`<path stroke="currentColor" stroke-width="1.4" fill="none" d="M8 1.5h8M12 1.5 9.5 5h5z"/><path fill="currentColor" fill-rule="evenodd" d="M6.5 5h11A1.5 1.5 0 0 1 19 6.5V16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6.5A1.5 1.5 0 0 1 6.5 5zM6.5 7v4.5h4.6V7zM12.9 7v4.5h4.6V7z${dot(12, 15, 1)}"/><path stroke="currentColor" stroke-width="1.6" fill="none" d="M8.5 18 6.5 22M15.5 18 17.5 22"/>`),
    metro: ico(`<path fill="currentColor" fill-rule="evenodd" d="M5 2h14a3 3 0 0 1 3 3v14a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3V5a3 3 0 0 1 3-3zM7 17h2.2V10.6L12 14.4l2.8-3.8V17H17V7h-2.2L12 10.8 9.2 7H7z"/>`),
    boat: ico(`<path fill="currentColor" fill-rule="evenodd" d="M11 2h2v3h4v7H7V5h4zM9 7v2h2V7zM13 7v2h2V7zM2.5 13h19l-2.5 5H5z"/><path stroke="currentColor" stroke-width="1.4" fill="none" d="M2 21.5c2-1.2 4-1.2 6 0s4 1.2 6 0 4-1.2 6 0"/>`),
    cable: ico(`<path stroke="currentColor" stroke-width="1.4" fill="none" d="M2 3.5 22 7.5M12 5.5V9"/><path fill="currentColor" fill-rule="evenodd" d="M7.5 9h9a2 2 0 0 1 2 2v8a3 3 0 0 1-3 3h-7a3 3 0 0 1-3-3v-8a2 2 0 0 1 2-2zM7.5 11v4.5h4V11zM12.5 11v4.5h4V11z"/>`),
  };

  const TYPE = {
    B: "bus", BUS: "bus", NFB: "bus", EXB: "bus", KB: "bus", NB: "bus", EV: "bus",
    T: "tram", TRAM: "tram", NFT: "tram",
    M: "metro",
    BAT: "boat", BAV: "boat", FAE: "boat",
    FUN: "cable", PB: "cable", GB: "cable", SL: "cable", ASC: "cable",
  };
  const TYPE_LABEL = { bus: "BUS", tram: "TRAM", metro: "M", boat: "BATEAU", cable: "FUNI" };
  const MODE_LABEL = { train: "TRAIN", bus: "BUS", tram: "TRAM", metro: "MÉTRO", boat: "BATEAU", cable: "FUNI" };

  const OPERATORS = {
    PAG: "CARPOSTAL", SBB: "CFF", BNP: "TPN", TPG: "TPG", TL: "TL", TPN: "TPN", MBC: "MBC",
    NStCM: "NSTCM", BLS: "BLS", MOB: "MOB", TMR: "TMR", CGN: "CGN", VMCV: "VMCV",
    SNCF: "SNCF", TRAVYS: "TRAVYS", LEB: "LEB", TSOL: "TL", MVR: "MVR", TPC: "TPC",
    BAM: "MBC", AOMC: "TPC", ASD: "TPC", SAPJV: "TRAVYS", TRN: "TRANSN", GoldenPass: "GOLDENPASS",
    TPF: "TPF", LEX: "LÉMAN EXPRESS", TAC: "TAC", MGB: "MGB", RA: "RA",
  };
  const NETWORKS = {
    "PAG:831": "TUG", "PAG:820": "TPN",
    ...Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((n) => [`SBB:L${n}`, "LÉMAN EXPRESS"])),
  };

  const $ = (s) => document.querySelector(s);
  const el = {
    q: $("#q"), results: $("#results"),
    name: $("#stationName"), rows: $("#rows"), alerts: $("#alerts"),
    dot: $("#dot"), sync: $("#syncText"), bar: $("#bar"),
    clock: $("#clock"), date: $("#date"), modes: $("#modes"),
    geo: $("#geo"), lines: $("#lines"), notice: $("#notice"), disrupt: $("#disrupt"), label: $("#stationLabel"),
    timenav: $("#timenav"), earlierDeps: $("#earlierDeps"), nowDeps: $("#nowDeps"), pastNote: $("#pastNote"),
    laternav: $("#laternav"), laterDeps: $("#laterDeps"), laterNote: $("#laterNote"),
  };

  const fmtTime = new Intl.DateTimeFormat("fr-CH", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
  const fmtClock = new Intl.DateTimeFormat("fr-CH", { timeZone: TZ, hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const fmtDate = new Intl.DateTimeFormat("fr-CH", { timeZone: TZ, weekday: "long", day: "2-digit", month: "long", year: "numeric" });
  const fmtDay = new Intl.DateTimeFormat("fr-CH", { timeZone: TZ, weekday: "long", day: "2-digit", month: "long" });

  const state = {
    station: null, // {id, name, ids?}
    mode: "all",
    stale: false,
    stops: [],
    deps: [],
    lastSync: 0,
    nextSync: 0,
    ctrl: null,
    error: null,
    from: 0, // PLUS TÔT: also list departures since this time (ms); 0 = live default (upcoming only)
    pastN: 0,
    pastBusy: false,
    until: 0, // PLUS TARD: list every departure scheduled up to this time (ms); 0 = live default (next MAX_ROWS)
    laterFrom: 0, // where the extra timetable pages start (ms): end of the live board at the first PLUS TARD
    laterBusy: false,
    laterEnd: false, // the source's page budget was reached: no further PLUS TARD
  };

  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  function parseIso(s) {
    if (!s) return null;
    const t = Date.parse(s.replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
    return Number.isNaN(t) ? null : t;
  }

  function countdown(ms) {
    const min = Math.floor(ms / 60000);
    if (ms < -30000) return { text: "parti", cls: "gone" };
    if (ms < 60000) { const sec = Math.max(0, Math.ceil(ms / 1000)); return { text: sec ? `dans ${sec} s` : "départ", cls: "now" }; }
    if (min < 60) return { text: `dans ${min} min`, cls: min <= 3 ? "soon" : "" };
    const h = Math.floor(min / 60), m = min % 60;
    return { text: `dans ${h} h ${String(m).padStart(2, "0")}`, cls: "" };
  }

  // Badge/marker colour per operator, sampled from each operator's own website (Dec 2026).
  // BLS: green and blue of its app icon on bls.ch (green background, blue logo).
  // TPN (codes TPN and BNP): blue of the TPN logo on bustpn.ch.
  // TPG: from its logo on Wikimedia Commons (tpg.ch blocked automated checks). Unknown operators: indigo #6366F1 (bone #E8E4D8 in Obsidian, see style.css).
  const OP_COLORS = {
    SBB: "#EB0000", ZB: "#EB0000", PAG: "#FFCC00", TL: "#005198", TSOL: "#005198", TPG: "#FD5312",
    BLS: "#A0E100", RHB: "#E2001A", SOB: "#E10E23", THURBO: "#E23420", TPF: "#9E1B32", VBZ: "#057FAC",
    BVB: "#00843D", VBL: "#114E8E", TPL: "#0B4E99", MBC: "#03A84B", BAM: "#03A84B", NSTCM: "#EE2821",
    CGN: "#193B79", VMCV: "#0677BA", MGB: "#E3081A", TPC: "#5023A0", AOMC: "#5023A0", ASD: "#5023A0",
    TRAVYS: "#C6183D", AB: "#D10006", TPN: "#164C7B", BNP: "#164C7B",
  };
  const OP_INK = { BLS: "#002595" };
  const FALLBACK_COLOR = "#6366F1";
  const lum = (h) => { const v = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
  // White text when it reaches 4:1 contrast (as on SBB red), else near-black.
  const ink = (h) => (1.05 / (lum(h) + 0.05) >= 4 ? "#FFFFFF" : "#111111");
  function opColor(op, type) {
    const k = String(op || "").split(/[-\s]/)[0].toUpperCase();
    const col = OP_COLORS[k] || FALLBACK_COLOR;
    return col ? { col, ink: (OP_COLORS[k] && OP_INK[k]) || ink(col), opKnown: !!OP_COLORS[k] } : { col: null, ink: null, opKnown: false };
  }
  const opStyle = (b) => (b && b.col ? ` data-op${b.opKnown ? "" : " data-op-unknown"} style="--op:${b.col};--opt:${b.ink}"` : "");

  const fold = (v) => String(v).normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const EV_RE = /ersatz|remplacement/i;
  const EV_BADGE = '<span class="evb" role="img" aria-label="Bus de remplacement ferroviaire" title="Bus de remplacement ferroviaire (Ersatzverkehr)">[BUS-EV]</span>';
  function badge(d) {
    const cat = (d.category || "").toUpperCase();
    const type = TYPE[cat] || "train";
    let c = type === "train" ? cat : TYPE_LABEL[type];
    let n = d.number || "";
    if (type === "train" && /^\d{4,}$/.test(n)) n = "";
    if (type === "train" && !c) c = "TRAIN";
    if (type === "train" && /^L\d$/.test(n)) c = "LEX";
    const op = d.operator || "";
    const net = NETWORKS[`${op}:${d.number}`];
    const base = op.split("-")[0];
    const opN = OPERATORS[op] || OPERATORS[base] || base.toUpperCase();
    const opName = net ? `${net} · ${opN}` : opN;
    // Rail-replacement bus: category EV, or a bus whose labels say Ersatz(verkehr) / remplacement.
    const ev = cat === "EV" || (type === "bus" && EV_RE.test(fold([d.number, d.operator, d.to].filter(Boolean).join(" "))));
    const opLabel = [ev ? "BUS DE REMPLACEMENT" : MODE_LABEL[type], opName].filter(Boolean).join(" · ");
    return { type, mode: GROUP[type] || "train", c, n, ev, opLabel, net: net || opN, ...opColor(op, type) };
  }

  const capVal = (v) => ([1, 2, 3].includes(Number(v)) ? Number(v) : null);
  const OCC = { 1: "FAIBLE", 2: "MOYENNE", 3: "FORTE" };
  const occTag = (n) => (OCC[n] ? `<span class="occ o${n}" title="Affluence prévue en 2e classe (prévision CFF)"><i></i><i></i><i></i><b>2E CL. ${OCC[n]}</b></span>` : "");
  const FORK = svg('<path d="M7 3v7M5 3v5a2 2 0 0 0 4 0V3M7 10v11M17 21V3c-2.2 1.3-3 4-3 7.5h3"/>');
  const LONG_DIST = /^(IC|ICN|EC|ICE|IR|TGV|RJ|RJX|EN|NJ)$/;
  const disCard = (x) => `<div class="dis-card${x.current ? "" : " planned"}"><b>${x.current ? "⚠ " : "PRÉVU · "}${esc(x.summary.toUpperCase())}</b>${x.reason || x.duration ? `<span>${esc([x.reason, x.duration].filter(Boolean).join(" · "))}</span>` : ""}${x.description ? `<span>${esc(x.description)}</span>` : ""}${x.consequence ? `<span>${esc(x.consequence)}</span>` : ""}${x.recommendation ? `<span>${esc(x.recommendation)}</span>` : ""}</div>`;
  function infoHtml(inf, mode, cat) {
    if (!inf || !inf.found) return "";
    let h = "";
    if (inf.restaurant) h += `<span class="feat wr">${FORK} VOITURE RESTAURANT</span>`;
    else if (mode === "train" && LONG_DIST.test(cat || "")) h += `<span class="feat no">PAS DE VOITURE RESTAURANT ANNONCÉE</span>`;
    h = h ? `<div class="frow">${h}</div>` : "";
    const other = (inf.attrs || []).filter((a) => a.code !== "WR").map((a) => a.label);
    if (other.length) h += `<div class="attrs">${esc(other.join(" · ").toUpperCase())}</div>`;
    const seen = new Set();
    return h + (inf.disruptions || []).filter((x) => !seen.has(`${x.summary}|${x.duration}`) && seen.add(`${x.summary}|${x.duration}`)).map(disCard).join("");
  }
  const infoMemo = new Map();
  const INFO_TTL = 600000;
  let infoPauseUntil = 0;
  function getInfo(qs) {
    const hit = infoMemo.get(qs);
    if (hit && Date.now() - hit.t < INFO_TTL) return hit.p;
    const e = { t: Date.now(), v: hit && hit.v };
    e.p = ttFetch(`api/info?${qs}`).then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status))))
      .catch(() => { e.t = Date.now() - INFO_TTL + 120000; infoPauseUntil = Date.now() + 120000; return e.v || { found: false, error: true }; })
      .then((v) => (e.v = v));
    infoMemo.set(qs, e);
    return e.p;
  }
  const infoCached = (qs) => { const h = infoMemo.get(qs); return h ? h.v : undefined; };
  function infoQ(d) {
    if (!d || d.estimated || !d.raw.stopId) return "";
    const pl = (d.raw.passList || []).filter((p) => p.station);
    const sid = (p) => p && (p.station.id || p.station.name);
    const nxt = sid(pl[1]), last = sid(pl[pl.length - 1]);
    if (!nxt) return "";
    return new URLSearchParams({ from: d.raw.stopId, to: last || nxt, alt: last && last !== nxt ? nxt : "", ts: String(Math.round(d.sched / 1000)), num: d.raw.number || "", dest: d.to }).toString();
  }
  // search.ch rate-limits per visitor IP: trains are looked up per run, other modes once per line and direction.
  const lineRep = new Map();
  const repKey = (d) => `${d.raw.stopId || ""}|${d.c}|${d.n}|${d.to}`;
  const infoOf = (d) => {
    const q = infoQ(d);
    const v = q ? infoCached(q) : undefined;
    if (v !== undefined || d.mode === "train") return v;
    const rq = lineRep.get(repKey(d));
    return rq ? infoCached(rq) : undefined;
  };
  const pfKey = (d) => `${d.raw.stopId || ""}|${d.c}|${d.n}|${d.to}|${d.sched}`;
  let pfSeen = new Map();
  let infoBusy = 0, infoTimer = 0;
  function enrich(visible) {
    if (Date.now() < infoPauseUntil) return;
    const list = [], lines = new Set();
    let trains = 0;
    for (const d of visible) {
      if (d.mode === "train") { if (trains++ < 8) list.push(d); continue; }
      const k = repKey(d);
      if (lines.has(k) || lines.size >= 6) continue;
      lines.add(k);
      const rq = lineRep.get(k), h = rq && infoMemo.get(rq);
      if (h && Date.now() - h.t < INFO_TTL) continue;
      if (infoQ(d)) { lineRep.set(k, infoQ(d)); list.push(d); }
    }
    for (const d of list) {
      if (infoBusy >= 3) break;
      const q = infoQ(d);
      const h = q && infoMemo.get(q);
      if (!q || (h && Date.now() - h.t < INFO_TTL)) continue;
      infoBusy++;
      getInfo(q).then(() => {
        infoBusy--;
        clearTimeout(infoTimer);
        infoTimer = setTimeout(() => { renderRows(); if (sheetDep) renderSheet(); }, 150);
      });
    }
  }
  function feats(d) {
    const inf = infoOf(d);
    let h = "";
    if (d.platformChanged) h += `<span class="feat chg">${d.mode === "train" ? "VOIE" : "QUAI"} MODIFIÉ${d.mode === "train" ? "E" : ""} · ${esc(d.planned)} → ${esc(d.platform)}</span>`;
    if (inf && inf.disruptions && inf.disruptions.some((x) => x.current)) h += `<span class="feat dis">⚠ PERTURBATION</span>`;
    if (inf && inf.restaurant) h += `<span class="feat wr" title="Voiture restaurant dans la composition">${FORK} RESTAURANT</span>`;
    const occ = d.occ2 || (inf && inf.found && d.mode === "train" ? inf.occ2 : null);
    if (occ) h += occTag(occ);
    return h ? `<span class="feats">${h}</span>` : "";
  }
  function disruptionsOf(list) {
    const by = new Map();
    list.forEach((d) => {
      const inf = infoOf(d);
      ((inf && inf.disruptions) || []).forEach((x) => {
        const k = `${x.summary}|${x.duration}`;
        const e = by.get(k) || Object.assign({ lines: new Set() }, x);
        e.lines.add(`${d.c} ${d.n}`.trim());
        by.set(k, e);
      });
    });
    return [...by.values()].map((x) => Object.assign({}, x, { lines: [...x.lines].join(", ") })).sort((a, b) => b.current - a.current);
  }
  function renderDisrupt(list) {
    el.disrupt.hidden = !list.length;
    if (!list.length) { el.disrupt.innerHTML = ""; return; }
    const cur = list.filter((x) => x.current).length;
    el.disrupt.classList.toggle("planned", !cur);
    el.disrupt.innerHTML = `<div class="dh">${cur ? "[ALERT]" : "[WARN]"} PERTURBATIONS · ${cur ? `${cur} EN COURS` : ""}${list.length > cur ? `${cur ? " · " : ""}${list.length - cur} PRÉVUE${list.length - cur > 1 ? "S" : ""}` : ""}</div>
      <ul>${list.slice(0, 4).map((x) => `<li class="${x.current ? "" : "planned"}"${x.description ? ` title="${esc(x.description)}"` : ""}><b>${x.current ? "" : "PRÉVU · "}${esc(x.summary)}</b><span>${esc([x.lines, x.duration].filter(Boolean).join(" · "))}</span></li>`).join("")}</ul>
      ${list.length > 4 ? `<div class="dsrc">+${list.length - 4} AUTRE${list.length - 4 > 1 ? "S" : ""}</div>` : ""}`;
  }

  function normalize(sb) {
    return (sb || []).map((d) => {
      const s = d.stop || {};
      const sched = (s.departureTimestamp || 0) * 1000;
      const delay = typeof s.delay === "number" ? s.delay : null;
      const progDep = parseIso(s.prognosis && s.prognosis.departure);
      const expected = progDep || (delay != null ? sched + delay * 60000 : sched);
      const planned = s.platform ? String(s.platform).replace(/!$/, "") : null;
      const prog = s.prognosis && s.prognosis.platform ? String(s.prognosis.platform).replace(/!$/, "") : null;
      return {
        ...badge(d),
        to: d.to || "—",
        stopName: d.stopName || "",
        estimated: d.estimated || null,
        raw: d,
        sched, expected, delay,
        platform: prog || planned,
        planned,
        platformChanged: !!(prog && planned && prog !== planned),
        occ2: capVal(d.capacity2nd) || capVal(s.prognosis && s.prognosis.capacity2nd),
      };
    }).filter((d) => d.sched);
  }

  // Shown until the real (delay-adjusted) departure second has elapsed, not the scheduled one.
  const pending = (d, now) => d.expected - now > -1000;

  function renderModes() {
    const now = Date.now();
    const live = state.deps.filter((d) => pending(d, now));
    const count = { all: live.length };
    live.forEach((d) => { count[d.mode] = (count[d.mode] || 0) + 1; });
    el.modes.innerHTML = MODES.map((m) =>
      `<button type="button" data-mode="${m.key}" aria-pressed="${state.mode === m.key}"${m.key !== "all" && state.lastSync && !count[m.key] ? ' class="none"' : ""}>${m.key !== "all" ? `<span class="mi">${ICONS[m.key]}</span>` : ""}${m.label}<span class="cnt">${state.lastSync ? count[m.key] || 0 : "··"}</span></button>`
    ).join("");
  }

  const lineKey = (d) => `${d.type}|${d.c}|${d.n}|${d.net}`;
  const numSort = (a, b) => (parseInt(a.n, 10) || 9999) - (parseInt(b.n, 10) || 9999) || String(a.n).localeCompare(String(b.n));
  const ORDER = { train: 0, bus: 1, tram: 2, boat: 3 };
  function renderLines(list) {
    const by = new Map();
    list.forEach((d) => { const k = lineKey(d); if (!by.has(k)) by.set(k, d); });
    const lines = [...by.values()].sort((a, b) => ORDER[a.mode] - ORDER[b.mode] || numSort(a, b));
    if (state.line && !by.has(state.line)) state.line = null;
    el.lines.hidden = !lines.length;
    el.lines.innerHTML = `<span class="lh">LIGNES · ${lines.length}</span>` + lines.map((d) =>
      `<button type="button" data-line="${esc(lineKey(d))}" aria-pressed="${state.line === lineKey(d)}" title="${esc(d.opLabel)} · prochain ${fmtTime.format(d.expected)}">${vehicle(d.type, "", true)}<span class="badge sm ${d.type}"${opStyle(d)}><span class="c">${esc(d.c)}</span>${d.n ? `<span class="n">${esc(d.n)}</span>` : ""}</span><span class="ln">${esc(d.net)}</span><span class="lt">${fmtTime.format(d.expected)}</span></button>`
    ).join("");
  }

  function subStop(d) {
    if (!d.stopName || !state.stops || state.stops.length < 2) return "";
    return d.stopName.split(",").slice(1).join(",").trim();
  }

  function renderRows() {
    const now = Date.now();
    renderModes();
    // Departed runs are listed only after PLUS TÔT (scheduled at or after state.from), above the live ones.
    const past = (d) => state.from && !pending(d, now) && d.sched >= state.from;
    const inMode = state.deps
      .filter((d) => pending(d, now) || past(d))
      .filter((d) => state.mode === "all" || d.mode === state.mode);
    renderLines(inMode.filter((d) => pending(d, now)));
    const inLine = inMode.filter((d) => !state.line || lineKey(d) === state.line);
    // After PLUS TARD every departure scheduled up to state.until is listed too (all stops are complete up to there).
    const gone = inLine.filter(past);
    const live = inLine.filter((d) => pending(d, now))
      .filter((d, i) => i < MAX_ROWS || (state.until && d.sched <= state.until)).slice(0, state.until ? LATER_ROWS : MAX_ROWS);
    // Row budget reached: the list is complete only up to its last row, and stops there.
    if (state.until && !state.laterBusy && !state.laterEnd && live.length === LATER_ROWS && live[LATER_ROWS - 1].sched < state.until) {
      state.until = live[LATER_ROWS - 1].sched;
      state.laterEnd = true;
    }
    const visible = gone.concat(live);
    state.visible = visible;
    state.pastN = gone.length;
    renderTimeNav(now);

    if (!state.deps.length && !state.error) {
      el.rows.innerHTML = state.lastSync
        ? `<div class="msg">AUCUN DÉPART PRÉVU</div>`
        : Array.from({ length: 8 }, () => `<div class="row"><span class="skel"></span><span class="skel"></span><span class="skel"></span><span class="skel"></span><span class="skel"></span><span class="skel"></span></div>`).join("");
    } else if (!visible.length && state.error) {
      el.rows.innerHTML = `<div class="msg err">ERREUR DE CONNEXION — ${esc(state.error)}</div>`;
    } else if (!visible.length) {
      el.rows.innerHTML = `<div class="msg">AUCUN DÉPART PRÉVU</div>`;
    } else {
      el.rows.innerHTML = visible.map((d, i) => {
        const was = i < gone.length, cd = was ? { text: "parti", cls: "gone" } : countdown(d.expected - now);
        const late = d.delay != null && d.delay > 0;
        const delayTxt = d.delay == null ? "—" : d.delay > 0 ? `+${d.delay} min` : "à l'heure";
        const delayCls = late ? (d.delay >= 5 ? "on big" : "on") : "";
        const nowLine = gone.length && i === gone.length ? `<div class="nowline" role="row"><span role="cell">MAINTENANT · ${fmtTime.format(now)}</span></div>` : "";
        const day = fmtDay.format(d.sched), prevDay = fmtDay.format(i ? visible[i - 1].sched : now);
        const dayLine = day !== prevDay ? `<div class="nowline day" role="row"><span role="cell">${esc(day.toUpperCase())}</span></div>` : "";
        return `${nowLine}${dayLine}<div class="row tap${cd.cls === "gone" ? " gone" : ""}${was ? " past" : ""}${d.flash ? " flash" : ""}" role="row" tabindex="0" data-i="${i}" aria-label="${esc(`${d.ev ? "Bus de remplacement" : d.c} ${d.n} vers ${d.to}, ${fmtTime.format(d.sched)} — voir les arrêts`)}">
          <span class="line" role="cell">${d.ev ? `${EV_BADGE}${d.n ? `<span class="badge bus"><span class="n">${esc(d.n)}</span></span>` : ""}` : `${vehicle(d.type, esc(MODE_LABEL[d.type]))}<span class="badge ${d.type}"${opStyle(d)}><span class="c">${esc(d.c)}</span>${d.n ? `<span class="n">${esc(d.n)}</span>` : ""}</span>`}${d.opLabel ? `<span class="op">${esc(d.opLabel)}</span>` : ""}</span>
          <span class="dest" role="cell">${esc(d.to)}${subStop(d) ? `<small>DEP. ${esc(subStop(d).toUpperCase())}${d.estimated ? ` · <b class="est" title="L'horaire open data fait partir cette course de ${esc(d.estimated.via)} ; heure à ${esc(subStop(d))} estimée (−5 min).">HEURE ESTIMÉE</b> · ${esc(d.estimated.via.split(",").slice(1).join(",").trim().toUpperCase())} ${fmtTime.format(d.estimated.viaTs * 1000)}` : ""}</small>` : ""}${feats(d)}</span>
          <span class="cdw r" role="cell"><span class="cd ${cd.cls}">${cd.text}</span></span>
          <span class="meta">
            <span class="sched r${late ? " late" : ""}" role="cell">${d.estimated ? "~" : ""}${fmtTime.format(d.sched)}</span>
            <span class="delay r ${delayCls}" role="cell"${was && d.delay == null ? ` title="Aucun retard publié pour ce départ passé : heure prévue seulement"` : ""}>${delayTxt}</span>
            <span class="pf r${d.platformChanged ? " chg" : ""}" role="cell" title="${d.platformChanged ? "Changement de voie" : "Voie"}">${d.platform ? `<span class="pfl">${d.mode === "train" ? "VOIE" : "QUAI"} </span>${d.platformChanged ? `<s class="pfold">${esc(d.planned)}</s><b class="pfnew">${esc(d.platform)}</b>` : esc(d.platform)}` : "—"}</span>
          </span>
        </div>`;
      }).join("");
    }

    const delayed = live.filter((d) => d.delay > 0);
    const changed = live.filter((d) => d.platformChanged);
    const parts = [];
    if (delayed.length) parts.push(`${delayed.length} RETARD${delayed.length > 1 ? "S" : ""} · MAX +${Math.max(...delayed.map((d) => d.delay))} MIN`);
    if (changed.length) parts.push(`${changed.length} CHANGEMENT${changed.length > 1 ? "S" : ""} DE VOIE`);
    const dis = disruptionsOf(live);
    const disNow = dis.filter((x) => x.current).length;
    if (disNow) parts.push(`${disNow} PERTURBATION${disNow > 1 ? "S" : ""}`);
    renderDisrupt(dis);
    enrich(live.slice(0, 24));
    el.alerts.textContent = parts.length ? `${disNow ? "[ALERT]" : "[WARN]"} ${parts.join(" · ")}` : (state.lastSync ? "TRAFIC NOMINAL" : "");
    el.alerts.classList.toggle("clear", !parts.length);
  }

  function renderStatus() {
    const now = Date.now();
    el.clock.textContent = fmtClock.format(now);
    el.date.textContent = fmtDate.format(now).toUpperCase();
    if (state.ctrl) {
      el.dot.className = "dot loading";
      el.sync.textContent = "SYNC…";
    } else if (state.error) {
      el.dot.className = "dot err";
      el.sync.textContent = `HORS LIGNE · RETRY ${Math.max(0, Math.ceil((state.nextSync - now) / 1000))}S`;
    } else if (state.lastSync) {
      el.dot.className = "dot";
      const left = Math.max(0, Math.ceil((state.nextSync - now) / 1000));
      el.sync.textContent = `${state.stale ? "CACHE" : "LIVE"} · MAJ ${fmtClock.format(state.lastSync)} · ${left}S`;
      el.dot.className = state.stale ? "dot loading" : "dot";
    }
    const pct = state.nextSync ? Math.max(0, Math.min(1, (state.nextSync - now) / REFRESH_MS)) : 1;
    el.bar.style.width = `${pct * 100}%`;
  }

  // ---------- earlier departures (PLUS TÔT / MAINTENANT) ----------
  const PAST_STEP = 30 * 60000, PAST_MAX = 3 * 3600000;
  const LATER_STEP = 60 * 60000, LATER_MAX = 24 * 3600000, LATER_ROWS = 400;
  function renderTimeNav(now) {
    el.timenav.hidden = !state.station;
    el.nowDeps.hidden = !state.from && !state.until;
    el.nowDeps.textContent = state.from ? "MAINTENANT ↓" : "MAINTENANT ↑";
    el.pastNote.hidden = !state.from;
    el.laternav.hidden = !state.station || !state.lastSync;
    const full = state.laterEnd || (!!state.until && state.until - now >= LATER_MAX - 60000);
    el.laterDeps.disabled = state.laterBusy || full;
    el.laterDeps.textContent = state.laterBusy ? "CHARGEMENT…" : "↓ PLUS TARD";
    el.laterNote.hidden = !state.until;
    // The board always keeps its first MAX_ROWS departures, which can reach past state.until (quiet stop, one line).
    const vis = state.visible || [], end = Math.max(state.until, vis.length > state.pastN ? vis[vis.length - 1].sched : 0);
    el.laterNote.textContent = state.until ? `JUSQU'À ${fmtTime.format(end)}${fmtDay.format(end) !== fmtDay.format(now) ? ` (${fmtDay.format(end).toUpperCase()})` : ""} · HORAIRE PRÉVU, RETARD SI PUBLIÉ${full ? " · LIMITE ATTEINTE" : ""}` : "";
    el.earlierDeps.disabled = state.pastBusy || (!!state.from && now - state.from >= PAST_MAX - 60000);
    el.earlierDeps.textContent = state.pastBusy ? "CHARGEMENT…" : "↑ PLUS TÔT";
    // Past runs: timetable times; a delay is shown only where the source still publishes one.
    el.pastNote.textContent = state.from ? `DEPUIS ${fmtTime.format(state.from)} · PASSÉS : HORAIRE PRÉVU, RETARD SI PUBLIÉ` : "";
  }
  el.earlierDeps.addEventListener("click", () => {
    const now = Date.now();
    const f = Math.max(Math.ceil((now - PAST_MAX) / 60000) * 60000, Math.floor(((state.from || now) - PAST_STEP) / 60000) * 60000);
    if (state.pastBusy || (state.from && f >= state.from)) return;
    state.from = f;
    state.pastBusy = true;
    renderRows();
    load();
  });
  // ---------- later departures (PLUS TARD) ----------
  el.laterDeps.addEventListener("click", () => {
    const now = Date.now();
    if (state.laterBusy || state.laterEnd) return;
    // First press: continue from the last row of the unfiltered live board (its first MAX_ROWS departures).
    const all = state.deps.filter((d) => pending(d, now));
    const base = state.until || (all.length ? all[Math.min(all.length, MAX_ROWS) - 1].sched : now);
    if (!state.until) state.laterFrom = Math.floor(base / 60000) * 60000;
    state.until = Math.min(now + LATER_MAX, Math.ceil((base + LATER_STEP) / 60000) * 60000);
    state.laterBusy = true;
    renderRows();
    load();
  });
  el.nowDeps.addEventListener("click", () => {
    state.from = 0;
    state.pastBusy = false;
    state.until = state.laterFrom = 0;
    state.laterBusy = state.laterEnd = false;
    renderRows();
    load();
    window.scrollTo(0, 0);
  });

  let timer = null;
  async function load() {
    if (!state.station) return;
    clearTimeout(timer);
    if (state.ctrl) state.ctrl.abort();
    const ctrl = new AbortController();
    state.ctrl = ctrl;
    renderStatus();
    const ids = state.station.ids || [state.station.id];
    const params = new URLSearchParams({ ids: ids.join(","), auto: state.station.ids ? "0" : "1" });
    if (state.from) params.set("from", String(Math.floor(state.from / 1000)));
    const asked = state.until;
    if (asked) { params.set("later", String(Math.floor(state.laterFrom / 1000))); params.set("until", String(Math.floor(asked / 1000))); }
    const forId = state.station.id;
    try {
      const res = await ttFetch(`api/board?${params}`, { signal: ctrl.signal, cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (forId !== state.station.id) return;
      // The source may cover less than asked (page budget): list only what is complete for every stop.
      if (asked && state.until === asked && data.until > 0 && data.until * 1000 < asked) {
        state.until = Math.max(state.laterFrom, data.until * 1000);
        state.laterEnd = true;
      }
      const first = data.stops && data.stops[0];
      if (state.station.name === "…" && first && first.name) {
        state.station.name = first.name;
        el.name.textContent = first.name;
        document.title = `${first.name} — Terminal Transit`;
        if (!state.station.auto) try { localStorage.setItem("tt.pick", JSON.stringify({ id: state.station.id, name: first.name })); } catch {}
      }
      state.deps = normalize(data.stationboard).sort((a, b) => a.expected - b.expected);
      const moved = [];
      state.deps.forEach((d) => {
        const was = pfSeen.get(pfKey(d));
        if (was && d.platform && was !== d.platform) { d.flash = true; moved.push([d, was]); }
      });
      pfSeen = new Map(state.deps.filter((d) => d.platform).map((d) => [pfKey(d), d.platform]));
      if (moved.length) {
        const [d, was] = moved[0];
        notify(`${d.mode === "train" ? "VOIE" : "QUAI"} MODIFIÉE · ${d.c} ${d.n} ${fmtTime.format(d.sched)} → ${d.to.toUpperCase()} · ${was} → ${d.platform}${moved.length > 1 ? ` (+${moved.length - 1} AUTRE${moved.length > 2 ? "S" : ""})` : ""}`, "warn", 12000);
      }
      state.error = null;
      state.stale = !!data.stale;
      state.stops = data.stops || [];
      state.lastSync = Date.now();
    } catch (e) {
      if (e.name === "AbortError") return;
      state.error = e.message || "ERREUR";
    } finally {
      if (state.ctrl === ctrl) {
        state.ctrl = null;
        state.pastBusy = false;
        state.laterBusy = false;
        const wait = state.error ? RETRY_MS : REFRESH_MS;
        state.nextSync = Date.now() + wait;
        timer = setTimeout(load, wait);
        renderRows();
        renderStatus();
        document.dispatchEvent(new Event("tt:board"));
      }
    }
  }

  function selectStation(st) {
    const group = !st.ids && STATION_GROUPS.find((g) => g.id === st.id);
    if (group) st = { ...st, ids: group.ids };
    state.station = st;
    state.from = 0;
    state.pastBusy = false;
    state.until = state.laterFrom = 0;
    state.laterBusy = state.laterEnd = false;
    pfSeen = new Map();
    state.deps = [];
    state.lastSync = 0;
    state.stale = false;
    state.stops = [];
    state.error = null;
    el.name.textContent = st.name;
    el.label.textContent = st.geo ? geoLabel(st.geo) : "STATION";
    el.geo.classList.toggle("on", !!st.geo);
    document.title = `${st.name} — Terminal Transit`;
    // Only explicit picks are remembered; located stations are re-located on the next visit.
    if (!st.auto) try { localStorage.setItem("tt.pick", JSON.stringify({ id: st.id, name: st.name })); } catch {}
    history.replaceState(null, "", st.auto ? location.pathname + location.search : `#${st.id}`);
    renderRows();
    load();
  }

  // Geolocation: nearest stop
  let noticeTimer = null;
  function notify(text, kind = "", ms = 7000) {
    clearTimeout(noticeTimer);
    el.notice.textContent = text;
    el.notice.className = `notice ${kind}`;
    el.notice.hidden = !text;
    if (text && ms) noticeTimer = setTimeout(() => { el.notice.hidden = true; }, ms);
  }

  const GEO_ERRORS = {
    1: "LOCALISATION REFUSÉE — AUTORISEZ L'ACCÈS À LA POSITION DANS LE NAVIGATEUR, OU UTILISEZ LA RECHERCHE.",
    2: "POSITION INDISPONIBLE — SIGNAL GPS / RÉSEAU INTROUVABLE. RÉESSAYEZ OU UTILISEZ LA RECHERCHE.",
    3: "DÉLAI DÉPASSÉ — LA POSITION N'A PAS PU ÊTRE DÉTERMINÉE À TEMPS. RÉESSAYEZ.",
  };

  function getPosition() {
    return new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
    });
  }

  const geoLabel = (g) => [g.ip ? "POSITION APPROX. (IP)" : "AUTOUR DE MOI", g.city && g.city.toUpperCase(),
    !g.ip && (g.distance >= 1000 ? `${(g.distance / 1000).toFixed(1)} KM` : `${g.distance} M`)].filter(Boolean).join(" · ");
  const cityOf = (name) => String(name || "").split(",")[0].trim();

  async function nearbyStations(lat, lon) {
    const ok = (list) => (list || []).filter((s) => s.id).sort((a, b) => (a.distance ?? 1e9) - (b.distance ?? 1e9));
    try {
      const res = await fetch(`https://transport.opendata.ch/v1/locations?x=${lat}&y=${lon}`, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      return ok(data.stations);
    } catch {
      const res = await ttFetch(`api/nearby?x=${lat}&y=${lon}`, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (data.outside) return [];
      return ok(data.stations);
    }
  }

  let geoBusy = false;
  async function locateMe() {
    if (geoBusy) return;
    if (!("geolocation" in navigator)) return notify("GÉOLOCALISATION NON SUPPORTÉE PAR CE NAVIGATEUR — UTILISEZ LA RECHERCHE.", "err");
    if (!window.isSecureContext) return notify("GÉOLOCALISATION INDISPONIBLE — CONNEXION NON SÉCURISÉE (HTTPS REQUIS).", "err");
    geoBusy = true;
    el.geo.setAttribute("aria-busy", "true");
    notify("LOCALISATION EN COURS…", "", 0);
    try {
      let pos;
      try {
        pos = await getPosition();
      } catch (e) {
        notify(GEO_ERRORS[e && e.code] || "ERREUR DE GÉOLOCALISATION — RÉESSAYEZ.", "err", 10000);
        return;
      }
      const { latitude: lat, longitude: lon, accuracy } = pos.coords;
      notify(`POSITION ${lat.toFixed(4)}, ${lon.toFixed(4)} (±${Math.round(accuracy)} M) — RECHERCHE DE L'ARRÊT LE PLUS PROCHE…`, "", 0);
      let list;
      try {
        list = await nearbyStations(lat, lon);
      } catch {
        notify("ERREUR API — IMPOSSIBLE DE TROUVER LES ARRÊTS PROCHES. RÉESSAYEZ DANS UN INSTANT.", "err", 10000);
        return;
      }
      const near = list[0];
      if (!near) {
        notify("AUCUN ARRÊT TROUVÉ À PROXIMITÉ — HORS DU RÉSEAU SUISSE ? UTILISEZ LA RECHERCHE.", "warn", 10000);
        return;
      }
      const dist = Math.round(near.distance ?? 0);
      notify(`ARRÊT LE PLUS PROCHE : ${near.name.toUpperCase()} · ${dist} M`, "", 6000);
      selectStation({ id: near.id, name: near.name, auto: true, geo: { distance: dist, city: cityOf(near.name) } });
    } finally {
      geoBusy = false;
      el.geo.removeAttribute("aria-busy");
    }
  }
  el.geo.addEventListener("click", locateMe);

  // First visit: browser position if allowed, else approximate city from the IP address.
  const IP_GEO = [
    ["https://ipapi.co/json/", (j) => (j.error ? null : { lat: +j.latitude, lon: +j.longitude, city: j.city })],
    ["https://get.geojs.io/v1/ip/geo.json", (j) => ({ lat: +j.latitude, lon: +j.longitude, city: j.city })],
    ["https://ipwho.is/", (j) => (j.success === false ? null : { lat: +j.latitude, lon: +j.longitude, city: j.city })],
  ];
  let ipOnce = null;
  const ipPosition = () => (ipOnce ||= ipLookup().then((g) => g || ((ipOnce = null), null)));
  async function ipLookup() {
    for (const [url, read] of IP_GEO) {
      try {
        const res = await fetch(url, { cache: "no-store" });
        if (!res.ok) continue;
        const g = read(await res.json());
        if (g && Number.isFinite(g.lat) && Number.isFinite(g.lon)) return g;
      } catch { /* next provider */ }
    }
    return null;
  }
  const FALLBACK_STATION = { id: "8507000", name: "Bern" };
  async function autoLocate() {
    state.station = { id: "", name: "…", auto: true };
    el.name.textContent = "LOCALISATION…";
    el.label.textContent = "POSITION";
    const ipP = ipPosition();
    let fix = null;
    if ("geolocation" in navigator && window.isSecureContext) {
      try {
        // An unanswered permission prompt never times out on its own.
        const pos = await Promise.race([getPosition(), new Promise((_, no) => setTimeout(no, 8000))]);
        fix = { lat: pos.coords.latitude, lon: pos.coords.longitude, ip: false };
      } catch { /* denied, unavailable or no answer */ }
    }
    if (!fix) { const g = await ipP; if (g) fix = { ...g, ip: true }; }
    if (fix) {
      try {
        const near = (await nearbyStations(fix.lat, fix.lon))[0];
        if (near && near.distance != null && near.distance < 30000) {
          const dist = Math.round(near.distance);
          const city = (fix.ip && fix.city) || cityOf(near.name);
          selectStation({ id: near.id, name: near.name, auto: true, geo: { distance: dist, city, ip: fix.ip } });
          if (fix.ip) notify(`POSITION APPROXIMATIVE (ADRESSE IP) : ${city.toUpperCase()} — AUTOUR DE MOI DONNE LA POSITION EXACTE.`, "", 9000);
          return;
        }
      } catch { /* fall through to the default station */ }
    }
    selectStation({ ...FALLBACK_STATION, auto: true });
    notify(fix ? "POSITION HORS DU RÉSEAU SUISSE — GARE PAR DÉFAUT : BERN. UTILISEZ LA RECHERCHE."
      : "POSITION INCONNUE — GARE PAR DÉFAUT : BERN. UTILISEZ LA RECHERCHE OU AUTOUR DE MOI.", "warn", 10000);
  }

  // Search
  let searchCtrl = null, searchTimer = null, results = [], active = -1;
  function closeResults() { el.results.hidden = true; active = -1; }
  function renderResults() {
    if (!results.length) {
      el.results.innerHTML = `<li class="empty">AUCUNE GARE TROUVÉE</li>`;
    } else {
      el.results.innerHTML = results.map((r, i) =>
        `<li role="option" data-i="${i}" aria-selected="${i === active}"><span>${esc(r.name)}</span><span class="t">${esc((r.icon || "arrêt").toUpperCase())}</span></li>`
      ).join("");
    }
    el.results.hidden = false;
  }
  async function search(q) {
    if (searchCtrl) searchCtrl.abort();
    if (q.trim().length < 2) { results = []; closeResults(); return; }
    searchCtrl = new AbortController();
    try {
      const res = await ttFetch(`api/search?q=${encodeURIComponent(q)}`, { signal: searchCtrl.signal });
      const data = await res.json();
      results = (data.stations || []).filter((s) => s.id).slice(0, 10);
      active = results.length ? 0 : -1;
      if (document.activeElement === el.q) renderResults();
    } catch (e) {
      if (e.name !== "AbortError") { results = []; renderResults(); }
    }
  }
  function pick(i) {
    const r = results[i];
    if (!r) return;
    el.q.value = "";
    closeResults();
    el.q.blur();
    selectStation({ id: r.id, name: r.name });
  }

  el.q.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => search(el.q.value), 160);
  });
  el.q.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!results.length) return;
      e.preventDefault();
      active = (active + (e.key === "ArrowDown" ? 1 : -1) + results.length) % results.length;
      renderResults();
    } else if (e.key === "Enter") {
      e.preventDefault();
      pick(active < 0 ? 0 : active);
    } else if (e.key === "Escape") {
      el.q.value = ""; closeResults(); el.q.blur();
    }
  });
  el.q.addEventListener("focus", () => { if (results.length) renderResults(); });
  el.results.addEventListener("mousedown", (e) => {
    const li = e.target.closest("li[data-i]");
    if (li) { e.preventDefault(); pick(Number(li.dataset.i)); }
  });
  document.addEventListener("click", (e) => { if (!e.target.closest(".search")) closeResults(); });

  el.modes.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-mode]");
    if (!b) return;
    setMode(b.dataset.mode);
  });
  el.lines.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-line]");
    if (!b) return;
    state.line = state.line === b.dataset.line ? null : b.dataset.line;
    renderRows();
  });
  function setMode(m) {
    state.mode = m;
    state.line = null;
    try { localStorage.setItem("tt.mode", m); } catch {}
    renderRows();
  }

  // ---------- trip preview sheet (Départs) ----------
  // Back button / hardware back: every open sheet is one history entry; back closes the topmost one.
  const layers = [], layerQ = [];
  let popSkip = 0;
  function layerOpen(id, close) {
    if (layers.some((l) => l.id === id)) return;
    layers.push({ id, close });
    if (popSkip) layerQ.push(id); else history.pushState({ ttLayer: id }, "");
  }
  // Closed from the UI (X, outside tap, swipe): drop its history entry and close any layer opened above it.
  function layerDone(id) {
    const i = layers.findIndex((l) => l.id === id);
    if (i < 0) return;
    const gone = layers.splice(i), q = gone.filter((l) => layerQ.includes(l.id)).length;
    gone.slice(1).reverse().forEach((l) => l.close());
    gone.forEach((l) => { const k = layerQ.indexOf(l.id); if (k >= 0) layerQ.splice(k, 1); });
    const n = gone.length - q;
    if (n > 0) { popSkip++; history.go(-n); }
  }
  window.addEventListener("popstate", () => {
    if (popSkip) {
      if (--popSkip === 0) layerQ.splice(0).forEach((id) => history.pushState({ ttLayer: id }, ""));
      return;
    }
    const l = layers.pop();
    if (l) l.close();
  });

  const sh = {
    modal: $("#tripSheet"), title: $("#sheetTitle"), meta: $("#sheetMeta"), stops: $("#sheetStops"),
    close: $("#sheetClose"), grip: $("#sheetGrip"), panel: $("#tripSheet .sheetpanel"), info: $("#sheetInfo"), map: $("#sheetMap"), note: $("#sheetNote"), live: $("#sheetLive"),
  };
  let sheetDep = null, sheetFocus = null;
  const delayTag = (dl) => dl == null ? "" : dl > 0 ? `<span class="sdl late">+${dl} MIN</span>` : `<span class="sdl ok">À L'HEURE</span>`;
  let sheetTrip = null, sheetTimer = 0;
  const sheetList = (d) => {
    const own = (d.raw.passList || []).filter((p) => p.station);
    return sheetTrip && sheetTrip.found ? { pl: sheetTrip.passList, at: sheetTrip.at } : { pl: own, at: 0 };
  };
  const stopT = (p, last) => last ? p.arrivalTimestamp || p.departureTimestamp : p.departureTimestamp || p.arrivalTimestamp;
  const expT = (p, last) => { const ts = stopT(p, last); return ts ? ts * 1000 + (typeof p.delay === "number" ? p.delay * 60000 : 0) : null; };
  // Estimated vehicle position from timetable times (+ reported delays): index of the last stop passed.
  function vehicleAt(pl, now) {
    const ex = pl.map((p, i) => expT(p, i === pl.length - 1));
    if (ex[0] == null || now < ex[0]) return { state: "before", ex };
    const lastT = ex[ex.length - 1];
    if (lastT != null && now > lastT) return { state: "done", ex };
    let i = 0;
    for (let k = 0; k < pl.length; k++) if (ex[k] != null && ex[k] <= now) i = k;
    return { state: "moving", i, ex };
  }
  function sheetConn(d) {
    const { pl, at } = sheetList(d);
    const c = connOf(d, pl, at);
    if (c && sheetTrip !== null) Object.assign(c, { expanded: true, routeNote: sh.note.textContent.replace(/ · \d+ DÉJÀ DESSERVIS?.*$| · TRANSPORT\.OPENDATA\.CH$/, "") });
    return c;
  }
  // One-section connection (for the map) of run d over stops pl, focused on stop index at.
  function connOf(d, pl, at) {
    if (pl.length < 2) return null;
    const a = pl[0], z = pl[pl.length - 1];
    return { sections: [{
      departure: { station: a.station, departureTimestamp: a.departureTimestamp, delay: a.delay },
      arrival: { station: z.station, arrivalTimestamp: z.arrivalTimestamp || z.departureTimestamp, delay: z.delay },
      journey: { category: d.raw.category, number: d.raw.number, operator: d.raw.operator, to: d.raw.to, passList: pl },
    }], focus: { name: (pl[at].station || {}).name, ts: expT(pl[at]) }, rt: pl.some((p) => typeof p.delay === "number") };
  }
  function renderSheet() {
    const d = sheetDep;
    if (!d) return;
    const now = Date.now();
    const { pl, at } = sheetList(d);
    const vname = d.type === "train" || d.type === "metro" ? "TRAIN" : d.type === "tram" ? "TRAM" : d.type === "boat" ? "BATEAU" : "BUS";
    const rt = pl.some((p) => typeof p.delay === "number");
    sh.title.innerHTML = `${vehicle(d.type)}<span class="badge ${d.type}"${opStyle(d)}><span class="c">${esc(d.c)}</span>${d.n ? `<span class="n">${esc(d.n)}</span>` : ""}</span> <span class="sdest">→ ${esc(d.to)}</span>`;
    sh.meta.textContent = [d.opLabel || MODE_LABEL[d.type], d.stopName ? `VOTRE ARRÊT ${d.stopName}` : ""].filter(Boolean).join(" · ").toUpperCase();
    const v = pl.length > 1 ? vehicleAt(pl, now) : null;
    let live = "";
    if (v) {
      const mine = v.ex[at], mins = mine != null ? Math.round((mine - now) / 60000) : null;
      const src = rt ? "HORAIRE + RETARDS SIGNALÉS" : "HORAIRE SEUL, AUCUNE DONNÉE TEMPS RÉEL";
      if (v.state === "before") live = `${vname} PAS ENCORE PARTI · DÉPART DE ${(pl[0].station.name || "").toUpperCase()} À ${fmtTime.format(v.ex[0])}`;
      else if (v.state === "done") live = `COURSE TERMINÉE`;
      else if (v.i < at) {
        const n = at - v.i;
        live = `${vname} EN ROUTE · À ${n} ARRÊT${n > 1 ? "S" : ""} DE VOTRE ARRÊT · ARRIVÉE ~${fmtTime.format(mine)}${mins > 0 ? ` (${mins} MIN)` : ""}`;
      } else live = `${vname} A PASSÉ VOTRE ARRÊT · ENTRE ${(pl[v.i].station.name || "").toUpperCase()} ET ${((pl[v.i + 1] || pl[v.i]).station.name || "").toUpperCase()}`;
      if (v.state !== "done") live += ` · POSITION ESTIMÉE (${src}), PAS DE GPS`;
    }
    sh.live.hidden = !live;
    sh.live.textContent = live;
    sh.live.classList.toggle("rt", rt);
    const iq = infoQ(d), inf = iq ? infoCached(iq) : undefined;
    let ih = "";
    if (d.platformChanged) ih += `<div class="frow"><span class="feat chg">${d.mode === "train" ? "VOIE" : "QUAI"} MODIFIÉ${d.mode === "train" ? "E" : ""} · PRÉVU ${esc(d.planned)} → ACTUEL ${esc(d.platform)}</span></div>`;
    const occ = d.occ2 || (inf && inf.found && d.mode === "train" ? inf.occ2 : null);
    if (occ) ih += `<div class="frow">${occTag(occ)}</div>`;
    if (inf && inf.found) ih += infoHtml(inf, d.mode, d.c);
    else if (iq && inf === undefined) ih += `<div class="attrs">COMPOSITION ET PERTURBATIONS…</div>`;
    else if (d.mode === "train") ih += `<div class="attrs">COMPOSITION / AFFLUENCE NON PUBLIÉES POUR CETTE COURSE</div>`;
    sh.info.hidden = !ih;
    sh.info.innerHTML = ih;
    if (!pl.length) {
      sh.stops.innerHTML = `<li class="smsg">LISTE DES ARRÊTS INDISPONIBLE POUR CETTE COURSE</li>`;
    } else {
      sh.stops.innerHTML = pl.map((p, i) => {
        const ts = stopT(p, i === pl.length - 1) * 1000;
        const arr = p.arrivalTimestamp && p.departureTimestamp && p.arrivalTimestamp !== p.departureTimestamp ? `<small>ARR. ${fmtTime.format(p.arrivalTimestamp * 1000)}</small>` : "";
        const kind = i === 0 ? " first" : i === pl.length - 1 ? " last" : "";
        const passed = v && (v.state === "done" || (v.state === "moving" && i <= v.i));
        const row = `<li class="sstop${kind}${i < at ? " before" : ""}${i === at && at > 0 ? " mine" : ""}${passed ? " past" : ""}">
          <span class="st">${p.estimated ? "~" : ""}${ts ? fmtTime.format(ts) : "—"}${arr}</span>
          <span class="sdot" aria-hidden="true"></span>
          <span class="sn">${esc(p.station.name || "—")}${i === at && at > 0 ? ` <b class="mytag">VOTRE ARRÊT</b>` : ""}${p.estimated ? ` <b class="est">HEURE ESTIMÉE</b>` : ""}</span>
          <span class="sx">${delayTag(p.delay)}${i === at && d.platformChanged
            ? `<span class="spf chg" title="Changement de voie">${d.mode === "train" ? "VOIE" : "QUAI"} <s class="pfold">${esc(d.planned)}</s><b class="pfnew">${esc(d.platform)}</b></span>`
            : p.platform ? `<span class="spf">${d.mode === "train" ? "VOIE" : "QUAI"} ${esc(String(p.platform).replace(/!$/, ""))}</span>` : ""}</span>
        </li>`;
        const veh = v && v.state === "moving" && v.i === i && i < pl.length - 1
          ? `<li class="sveh" aria-label="Position estimée"><span class="st"></span><span class="vdot" aria-hidden="true"></span><span class="sn">${vname} ICI · POSITION ESTIMÉE</span></li>` : "";
        return row + veh;
      }).join("");
    }
    const c = sheetConn(d);
    sh.map.disabled = !c;
    const origin = pl.length ? (pl[0].station.name || "").toUpperCase() : "";
    let note = "";
    if (sheetTrip === null && !d.estimated) note = "CHARGEMENT DE LA COURSE COMPLÈTE…";
    else if (sheetTrip && sheetTrip.found) note = sheetTrip.mid ? `COURSE DEPUIS ${origin} · ${pl.length} ARRÊTS` : `COURSE COMPLÈTE · ${pl.length} ARRÊTS DEPUIS ${origin} (TERMINUS D'ORIGINE)`;
    else if (sheetTrip && sheetTrip.startsHere) note = `LA COURSE PART DE ${origin} (TERMINUS) · ${pl.length} ARRÊTS`;
    else if (d.estimated) note = `DÉPART ESTIMÉ À ${origin} · ${pl.length} ARRÊTS`;
    else if (pl.length) note = `ARRÊTS PRÉCÉDENTS INDISPONIBLES (ORIGINE NON TROUVÉE) · ${pl.length} ARRÊTS DEPUIS ${origin}`;
    const nPassed = v ? (v.state === "done" ? pl.length : v.state === "moving" ? v.i + 1 : 0) : 0;
    if (note && nPassed) note += ` · ${nPassed} DÉJÀ DESSERVI${nPassed > 1 ? "S" : ""} (GRISÉ${nPassed > 1 ? "S" : ""})`;
    sh.note.textContent = note ? `${note} · TRANSPORT.OPENDATA.CH` : "";
  }
  const tripQ = (d) => {
    const own = (d.raw.passList || []).filter((p) => p.station);
    return new URLSearchParams({ sid: d.raw.stopId || "", sname: (own[0] && own[0].station.name) || d.stopName || "",
      num: d.raw.number || "", cat: d.raw.category || "", op: d.raw.operator || "", to: d.raw.to || "",
      ts: String((d.raw.stop || {}).departureTimestamp || 0) });
  };
  async function loadTrip(d) {
    if (d.estimated) { sheetTrip = { found: false }; return renderSheet(); }
    try {
      const r = await ttFetch(`api/trip?${tripQ(d)}`);
      const j = await r.json();
      if (sheetDep !== d) return;
      if (r.ok) sheetTrip = j;
      else if (!sheetTrip) sheetTrip = { found: false };
    } catch { if (sheetDep === d && !sheetTrip) sheetTrip = { found: false }; }
    if (sheetDep !== d) return;
    const first = sheetTrip.found;
    renderSheet();
    if (first) {
      const target = sh.stops.querySelector(".sveh") || sh.stops.querySelector(".sstop.mine");
      if (target && !loadTrip.scrolled) { loadTrip.scrolled = true; sh.stops.scrollTop += target.getBoundingClientRect().top - sh.stops.getBoundingClientRect().top - sh.stops.clientHeight / 3; }
    }
  }
  function openSheet(d) {
    sheetDep = d;
    sheetTrip = null;
    loadTrip.scrolled = false;
    sheetFocus = document.activeElement;
    renderSheet();
    if (sh.modal.hidden) layerOpen("sheet", closeSheet);
    sh.modal.hidden = false;
    document.body.classList.add("noscroll");
    sh.stops.scrollTop = 0;
    sh.close.focus({ preventScroll: true });
    loadTrip(d);
    const iq = infoQ(d);
    if (iq) getInfo(iq).then(() => { if (sheetDep === d) renderSheet(); });
    clearInterval(sheetTimer);
    let n = 0;
    sheetTimer = setInterval(() => { if (++n % 6 === 0) loadTrip(d); else renderSheet(); }, 5000);
  }
  function closeSheet() {
    if (sh.modal.hidden) return;
    sh.modal.hidden = true;
    sh.panel.style.transform = "";
    layerDone("sheet");
    sheetDep = null;
    clearInterval(sheetTimer);
    document.body.classList.remove("noscroll");
    if (sheetFocus && sheetFocus.focus) sheetFocus.focus({ preventScroll: true });
  }
  el.rows.addEventListener("click", (e) => {
    const r = e.target.closest(".row[data-i]");
    if (r && state.visible && state.visible[+r.dataset.i]) openSheet(state.visible[+r.dataset.i]);
  });
  el.rows.addEventListener("keydown", (e) => {
    const r = e.target.closest(".row[data-i]");
    if (r && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); r.click(); }
  });
  sh.close.addEventListener("click", closeSheet);
  sh.grip.addEventListener("click", () => { if (!sheetSwiped) closeSheet(); });
  // Swipe the sheet down by its handle or header to close it.
  let sheetDrag = null, sheetSwiped = false;
  sh.panel.addEventListener("pointerdown", (e) => {
    if (e.button > 0 || !e.target.closest(".sheet-grip, .maphead") || e.target.closest("button:not(.sheet-grip), a")) return;
    sheetDrag = { y: e.clientY, t: performance.now(), id: e.pointerId, moved: false };
  });
  window.addEventListener("pointermove", (e) => {
    if (!sheetDrag || e.pointerId !== sheetDrag.id) return;
    const dy = Math.max(0, e.clientY - sheetDrag.y);
    if (!sheetDrag.moved && dy < 6) return;
    sheetDrag.moved = true;
    sh.panel.style.transition = "none";
    sh.panel.style.transform = `translateY(${dy}px)`;
  });
  const sheetUp = (e) => {
    if (!sheetDrag || e.pointerId !== sheetDrag.id) return;
    const d = sheetDrag, dy = e.clientY - d.y, v = dy / Math.max(1, performance.now() - d.t);
    sheetDrag = null;
    sh.panel.style.transition = "";
    if (!d.moved) return;
    sheetSwiped = true; setTimeout(() => { sheetSwiped = false; }, 0);
    if (e.type === "pointerup" && (dy > 110 || (dy > 30 && v > 0.5))) closeSheet();
    else sh.panel.style.transform = "";
  };
  window.addEventListener("pointerup", sheetUp);
  window.addEventListener("pointercancel", sheetUp);
  sh.modal.addEventListener("click", (e) => { if (e.target === sh.modal) closeSheet(); });
  sh.map.addEventListener("click", () => { const c = sheetDep && sheetConn(sheetDep); if (c && window.TTMap) window.TTMap.open(c); });
  document.addEventListener("keydown", (e) => {
    if (sh.modal.hidden) return;
    const mapOpen = !document.getElementById("mapModal").hidden;
    if (mapOpen) return;
    if (e.key === "Escape") { e.preventDefault(); closeSheet(); }
    if (e.key !== "Tab") e.stopPropagation();
  }, true);

  document.addEventListener("keydown", (e) => {
    if (e.target.closest && e.target.closest("input, textarea, select") || e.metaKey || e.ctrlKey || e.altKey) return;
    if (document.body.dataset.view !== "board") return;
    if (e.key === "/") { e.preventDefault(); el.q.focus(); return; }
    if (e.key === "r" || e.key === "R") { load(); return; }
    const k = e.key.toLowerCase();
    const mk = MODES.find((m) => m.hot === k);
    if (mk) return setMode(mk.key);
    if (k === "g") return locateMe();
  });

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && state.lastSync && Date.now() - state.lastSync > 10000) load();
  });
  window.addEventListener("online", load);

  setInterval(() => { renderStatus(); }, 1000);
  setInterval(() => { if (state.deps.length) renderRows(); }, 15000);
  // Per-second countdown for imminent departures; re-render once one actually leaves.
  setInterval(() => {
    const now = Date.now();
    const vis = state.visible || [];
    if (vis.slice(state.pastN).some((d) => !pending(d, now))) return renderRows();
    vis.forEach((d, i) => {
      if (d.expected - now > 61000) return;
      const node = el.rows.querySelector(`.row[data-i="${i}"] .cd`);
      if (!node) return;
      const cd = countdown(d.expected - now);
      node.textContent = cd.text;
      node.className = `cd ${cd.cls}`;
    });
  }, 1000);

  // First-visit manual; dismissal persists in localStorage (tt_onboarded).
  (() => {
    const g = document.getElementById("guide");
    let seen = false;
    try { seen = localStorage.getItem("tt_onboarded") === "1"; } catch {}
    if (!g || seen) return;
    const onKey = (e) => {
      if (e.key === "Escape" || e.key === "Enter") { e.preventDefault(); close(); }
      if (e.key !== "Tab") e.stopPropagation();
    };
    const close = () => {
      if (g.hidden) return;
      g.hidden = true;
      try { localStorage.setItem("tt_onboarded", "1"); } catch {}
      document.removeEventListener("keydown", onKey, true);
    };
    g.addEventListener("click", (e) => { if (e.target === g || e.target.closest("[data-guide-close]")) close(); });
    document.addEventListener("keydown", onKey, true);
    g.hidden = false;
    document.getElementById("guideOk").focus({ preventScroll: true });
  })();

  // Init
  let initial = null;
  const hash = location.hash.slice(1);
  // Earlier builds wrote the old Gland default (#8501031) into every URL; it is not an explicit pick.
  let picked = null;
  try { picked = localStorage.getItem("tt.pick"); } catch {}
  if (/^\d+$/.test(hash) && !(hash === "8501031" && !picked)) initial = STATION_GROUPS.find((p) => p.id === hash) || { id: hash, name: "…" };
  if (!initial) { try { initial = JSON.parse(picked); } catch {} }
  try { const m = localStorage.getItem("tt.mode"); if (MODES.some((x) => x.key === m)) state.mode = m; } catch {}
  renderStatus();
  if (!initial || !initial.id || !/^\d+$/.test(initial.id)) autoLocate();
  else {
    selectStation({ id: initial.id, name: initial.name });
  }
  // Themes: CFF / SBB (default), Obsidian (always pure black whatever the system), CarPostal and BLS; saved per browser.
  // The transport themes follow the system light/dark setting (prefers-color-scheme).
  const THEMES = { dark: null, light: ["light", "cff-dark"], carpostal: ["carpostal", "carpostal-dark"], bls: ["bls-light", "bls"] };
  const THEME_COLOR = { light: "#ffffff", "cff-dark": "#121212", carpostal: "#ffcc00", "carpostal-dark": "#161512", bls: "#0f161d", "bls-light": "#f3f5f1" };
  const sysDark = window.matchMedia ? matchMedia("(prefers-color-scheme: dark)") : null;
  const themeBtns = [...document.querySelectorAll("[data-theme-set]")];
  let themePref = "light";
  try { const s = localStorage.getItem("tt-theme"); if (s in THEMES) themePref = s; } catch { /* private mode */ }
  function applyTheme(t) {
    if (!(t in THEMES)) t = "light";
    themePref = t;
    const v = THEMES[t] ? THEMES[t][sysDark && sysDark.matches ? 1 : 0] : null;
    if (v) document.documentElement.dataset.theme = v; else delete document.documentElement.dataset.theme;
    const m = document.querySelector('meta[name="theme-color"]'); if (m) m.content = v ? THEME_COLOR[v] : "#000000";
    themeBtns.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.themeSet === t)));
  }
  applyTheme(themePref);
  if (sysDark) sysDark.addEventListener("change", () => {
    if (themePref === "dark") return;
    applyTheme(themePref);
    document.dispatchEvent(new CustomEvent("tt:theme", { detail: themePref }));
  });
  themeBtns.forEach((b) => b.addEventListener("click", () => {
    const t = b.dataset.themeSet;
    try { localStorage.setItem("tt-theme", t); } catch { /* private mode */ }
    applyTheme(t);
    document.dispatchEvent(new CustomEvent("tt:theme", { detail: t }));
  }));

  if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});

  window.TT = { opStyle, opColor, occTag, infoHtml, getInfo, infoCached, esc, badge, ICONS, fmtTime, parseIso, countdown, notify, getPosition, ipPosition, nearbyStations, GEO_ERRORS, STATION_GROUPS, OPERATORS,
    state, pending, lineKey, openSheet, infoQ, vehicle, MODE_LABEL, connOf, tripQ, vehicleAt, expT, normalize, layerOpen, layerDone };
})();
