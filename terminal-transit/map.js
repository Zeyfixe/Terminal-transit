/* Terminal Transit — journey route map (Leaflet, lazy-loaded).
   transport.opendata.ch exposes no vehicle positions: the marker is interpolated
   from timetable times (+ reported delays) and labelled as such. */
(() => {
  "use strict";
  const { esc, badge, vehicle, ICONS } = window.TT;
  const $ = (s) => document.querySelector(s);
  const el = {
    modal: $("#mapModal"), title: $("#mapTitle"), badges: $("#mapBadges"), close: $("#mapClose"),
    canvas: $("#mapCanvas"), msg: $("#mapMsg"), mode: $("#mapMode"), note: $("#mapNote"), tiles: $("#mapTiles"), play: $("#mapPlay"),
    stops: $("#mapStops"), stopsNote: $("#mapStopsNote"), sheet: $("#mapSheet"), sbody: $("#mapSheetBody"),
  };
  const fmt = new Intl.DateTimeFormat("fr-CH", { timeZone: "Europe/Zurich", hour: "2-digit", minute: "2-digit" });
  let mSheet = null, leafletP = null, map = null, layer = null, marker = null, raf = 0, tick = 0, lastFocus = null, redrawHook = null;

  // Leaflet 1.9.4: bundled copy first, then three public CDNs (the bundled file may be missing on some hosts).
  const LEAFLET = [
    ["vendor/leaflet/leaflet.js", "vendor/leaflet/leaflet.css"],
    ["https://unpkg.com/leaflet@1.9.4/dist/leaflet.js", "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"],
    ["https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js", "https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css"],
    ["https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js", "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css"],
  ];
  const addTag = (tag, attrs, ok) => new Promise((res) => {
    const n = Object.assign(document.createElement(tag), attrs);
    const done = (v) => { clearTimeout(to); if (!v) n.remove(); res(v); };
    const to = setTimeout(() => done(ok()), 10000);
    n.onload = () => done(ok()); n.onerror = () => done(false);
    document.head.appendChild(n);
  });
  const hasLeafletCss = () => {
    const p = document.createElement("div"); p.className = "leaflet-pane"; document.body.appendChild(p);
    const ok = getComputedStyle(p).position === "absolute"; p.remove(); return ok;
  };
  function loadLeaflet() {
    if (window.L && window.L.map && hasLeafletCss()) return Promise.resolve();
    if (leafletP) return leafletP;
    leafletP = (async () => {
      if (!(window.L && window.L.map)) {
        let js = false;
        for (const [src] of LEAFLET) if ((js = await addTag("script", { src, crossOrigin: src.startsWith("http") ? "anonymous" : null }, () => !!(window.L && window.L.map)))) break;
        if (!js) throw new Error("leaflet-js");
      }
      if (!hasLeafletCss()) {
        let css = false;
        for (const [, href] of LEAFLET) if ((css = await addTag("link", { rel: "stylesheet", href }, hasLeafletCss))) break;
        if (!css) throw new Error("leaflet-css");
      }
    })().catch((e) => { leafletP = null; throw e; });
    return leafletP;
  }
  // Map colours follow the active theme (CSS custom properties).
  function pal() {
    const cs = getComputedStyle(document.documentElement), v = (n, d) => cs.getPropertyValue(n).trim() || d;
    return { route: v("--map-route", "#e8e4d8"), sel: v("--map-sel", "#f4f0e4"), muted: v("--text-muted", "#8a867c"),
      bg: v("--map-bg", "#000"), past: v("--map-past", "#55524b"), pastFill: v("--map-pastfill", "#151412") };
  }

  const xy = (st) => st && st.coordinate && st.coordinate.x != null && st.coordinate.y != null ? [st.coordinate.x, st.coordinate.y] : null;
  const t = (ts, delay) => ts ? ts * 1000 + (typeof delay === "number" ? delay * 60000 : 0) : null;
  const GEOM = { bus: "road", tram: "road", train: "rail", metro: "rail", cable: "rail", boat: null };
  const SRC = {
    "osm-route": "ITINÉRAIRE DE LIGNE OSM (NON OFFICIEL)", "osrm-driving": "ROUTAGE ROUTIER ESTIMÉ (OSRM)", "osrm-foot": "CHEMINS PIÉTONS OSM (OSRM)",
    "brouter-rail": "ROUTAGE FERROVIAIRE ESTIMÉ (BROUTER)", "orr-rail": "ROUTAGE FERROVIAIRE ESTIMÉ (OPENRAILROUTING)", straight: "SANS GÉOMÉTRIE (LIGNE DIRECTE)", water: "SANS GÉOMÉTRIE (LIGNE DIRECTE SUR LE LAC)",
  };

  // Legs with their stops [{ll, t, name, kind}] in travel order.
  function build(c) {
    const legs = [];
    (c.sections || []).forEach((s) => {
      const d = s.departure || {}, a = s.arrival || {};
      if (s.journey) {
        const list = (s.journey.passList || []).length ? s.journey.passList : [d, a];
        const stops = [];
        list.forEach((p, i) => {
          const ll = xy(p.station);
          if (!ll) return;
          const tt = i === 0 ? t(d.departureTimestamp || p.departureTimestamp, d.delay) : i === list.length - 1 ? t(a.arrivalTimestamp || p.arrivalTimestamp, a.delay) : t(p.departureTimestamp || p.arrivalTimestamp, p.delay);
          stops.push({ ll, t: tt, name: p.station.name, kind: i === 0 || i === list.length - 1 ? "major" : "minor" });
        });
        const b = badge(s.journey);
        if (stops.length > 1) legs.push({ walk: false, b, geom: GEOM[b.type] === undefined ? "rail" : GEOM[b.type], stops });
      } else {
        const ll1 = xy(d.station), ll2 = xy(a.station);
        if (ll1 && ll2) legs.push({ walk: true, geom: "foot", stops: [
          { ll: ll1, t: t(d.departureTimestamp), name: d.station.name, kind: "major" },
          { ll: ll2, t: t(a.arrivalTimestamp), name: a.station.name, kind: "major" },
        ] });
      }
    });
    const all = legs.flatMap((l) => l.stops);
    for (let i = 0; i < all.length; i++) {
      if (all[i].t != null) continue;
      const prev = all.slice(0, i).reverse().find((p) => p.t != null), next = all.slice(i + 1).find((p) => p.t != null);
      all[i].t = prev && next ? (prev.t + next.t) / 2 : (prev || next || { t: 0 }).t;
    }
    legs.forEach((l) => { l.coords = l.stops.map((p) => p.ll); l.source = l.walk || l.geom ? "straight" : "water"; });
    return legs;
  }

  // metres between two [lat, lon] (equirectangular; fine at city scale)
  const dm = (a, b) => {
    const k = Math.cos(((a[0] + b[0]) / 2) * Math.PI / 180);
    return Math.hypot((b[0] - a[0]) * 111320, (b[1] - a[1]) * 111320 * k);
  };

  // Cumulative distances along the leg polyline and each stop's distance on it.
  function measure(l) {
    const cum = [0];
    for (let i = 1; i < l.coords.length; i++) cum.push(cum[i - 1] + dm(l.coords[i - 1], l.coords[i]));
    let from = 0;
    l.cum = cum;
    l.stopD = l.stops.map((p, si) => {
      if (si === 0) return 0;
      if (si === l.stops.length - 1) return cum[cum.length - 1];
      let best = from, bd = Infinity;
      for (let i = from; i < l.coords.length; i++) {
        const d = dm(p.ll, l.coords[i]);
        if (d < bd) { bd = d; best = i; }
        if (bd < 30 && d > bd + 1500) break;
      }
      from = best;
      return cum[best];
    });
    for (let i = 1; i < l.stopD.length; i++) l.stopD[i] = Math.max(l.stopD[i], l.stopD[i - 1]);
  }

  function pointAt(l, d) {
    const { coords, cum } = l;
    if (d <= 0) return coords[0];
    if (d >= cum[cum.length - 1]) return coords[coords.length - 1];
    let lo = 0, hi = cum.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= d) lo = m; else hi = m; }
    const f = cum[hi] > cum[lo] ? (d - cum[lo]) / (cum[hi] - cum[lo]) : 0;
    return [coords[lo][0] + (coords[hi][0] - coords[lo][0]) * f, coords[lo][1] + (coords[hi][1] - coords[lo][1]) * f];
  }

  // Geometry of leg l from its start up to distance d (the part already travelled).
  function trailTo(l, d) {
    const out = [];
    for (let k = 0; k < l.coords.length && l.cum[k] <= d; k++) out.push(l.coords[k]);
    out.push(pointAt(l, d));
    return out;
  }

  // Position at time `now`, moving along the drawn geometry between timetable anchors.
  function posAt(legs, now) {
    let last = null;
    for (const l of legs) {
      const st = l.stops;
      if (now < st[0].t) return last || { ll: l.coords[0], leg: l, d: 0 };
      if (now <= st[st.length - 1].t) {
        for (let i = 1; i < st.length; i++) {
          if (now <= st[i].t) {
            const f = st[i].t > st[i - 1].t ? (now - st[i - 1].t) / (st[i].t - st[i - 1].t) : 1;
            const d = l.stopD[i - 1] + (l.stopD[i] - l.stopD[i - 1]) * f;
            return { ll: pointAt(l, d), leg: l, d };
          }
        }
      }
      const end = l.cum[l.cum.length - 1];
      last = { ll: l.coords[l.coords.length - 1], leg: l, d: end };
    }
    return last;
  }

  // Screen-space heading of the route at distance d on leg l (degrees, 0 = east).
  function heading(l, d, w = 25) {
    const end = l.cum[l.cum.length - 1];
    const a = pointAt(l, Math.max(0, Math.min(d, end - w))), b = pointAt(l, Math.min(end, Math.max(d, 0) + w));
    const pa = map.latLngToLayerPoint(a), pb = map.latLngToLayerPoint(b);
    if (pa.distanceTo(pb) < 0.5) return null;
    return Math.atan2(pb.y - pa.y, pb.x - pa.x) * 180 / Math.PI;
  }

  // CFF-style round marker with the line number ("811", "RE33").
  const mkLabel = (b) => (b.type === "train" || b.type === "boat" || !b.n ? `${b.c}${b.n || ""}` : b.n);
  function vehicleHtml(type, label, b) {
    const kind = type === "train" || type === "metro" || type === "cable" ? "train" : type === "tram" ? "tram" : type === "boat" ? "boat" : "bus";
    return `<div class="lmk lmk-${kind}"${b ? window.TT.opStyle(b) : ""}><span>${label}</span></div>`;
  }

  const wide = () => matchMedia("(min-width: 821px)").matches;
  // Bottom sheet (SBB/CFF app style): drag the grip or header between peek, half and full; tap the grip to toggle.
  function sheet(root, opts = {}) {
    const grip = root.querySelector(".bs-grip"), host = root.parentElement;
    let cur = "peek", drag = null, swallow = false;
    const sizes = () => {
      const H = host.clientHeight, pk = root.querySelector(".bs-peek");
      const p = Math.min(grip.offsetHeight + (pk ? pk.offsetHeight : 96) + 4, H);
      return { peek: p, half: Math.max(p, Math.round(H * 0.5)), full: Math.max(p, H - (wide() ? 32 : 10)) };
    };
    const snap = (name) => {
      cur = name; root.dataset.snap = name;
      root.style.height = `${sizes()[name]}px`;
      grip.setAttribute("aria-expanded", String(name !== "peek"));
    };
    const toggle = () => snap(cur === "peek" ? "half" : "peek");
    const end = () => { drag = null; root.classList.remove("dragging"); };
    root.addEventListener("pointerdown", (e) => {
      if (e.button > 0 || !e.target.closest(".bs-grip, .bs-head, .bs-status") || e.target.closest("button:not(.bs-grip), a")) return;
      drag = { y: e.clientY, h: root.offsetHeight, t: performance.now(), moved: false, id: e.pointerId, from: cur };
    });
    window.addEventListener("pointermove", (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const dy = e.clientY - drag.y;
      if (!drag.moved && Math.abs(dy) < 6) return;
      if (!drag.moved) { drag.moved = true; root.classList.add("dragging"); }
      const s = sizes();
      root.style.height = `${Math.min(s.full, Math.max(s.peek * 0.75, drag.h - dy))}px`;
    });
    window.addEventListener("pointerup", (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const d = drag; end();
      if (!d.moved) return;
      swallow = true; setTimeout(() => { swallow = false; }, 0);
      const s = sizes(), h = root.offsetHeight, v = (e.clientY - d.y) / Math.max(1, performance.now() - d.t);
      const order = ["peek", "half", "full"];
      let name = order.reduce((a, b) => (Math.abs(s[b] - h) < Math.abs(s[a] - h) ? b : a));
      if (v < -0.4) name = order.find((k) => s[k] > h + 8) || "full";
      else if (v > 0.4) name = [...order].reverse().find((k) => s[k] < h - 8) || "peek";
      snap(name);
      // Swipe down below the collapsed sheet (or, with peekDismiss, down to it): close the details.
      if (opts.onDismiss && e.clientY > d.y && (h < s.peek - 8 || (d.from === "peek" && (v > 0.3 || e.clientY - d.y > 40)) || (opts.peekDismiss && name === "peek"))) opts.onDismiss();
    });
    window.addEventListener("pointercancel", () => { if (drag) { end(); snap(cur); } });
    grip.addEventListener("click", () => { if (!swallow) toggle(); });
    window.addEventListener("resize", () => snap(cur));
    snap("peek");
    return { snap, toggle, cur: () => cur, peekH: () => sizes().peek, refresh: () => snap(cur) };
  }
  // Map padding that keeps the route clear of the sheet (left card on desktop, bottom sheet on phones).
  function sheetPad(root, peek) {
    return wide() ? { paddingTopLeft: [(root.offsetWidth || 380) + 40, 36], paddingBottomRight: [56, 36] }
      : { paddingTopLeft: [24, 24], paddingBottomRight: [24, (peek || 150) + 24] };
  }

  // Shaped legs already drawn (CARTE or a trip map): a selected run or trip map of the same line reuses the
  // exact same track instead of re-shaping its own stop list (straight until the router answers, then a jump).
  const geoStore = new Map();
  const lineOf = (l) => (l.b ? `${l.b.type}|${l.b.c}|${l.b.n}` : "");
  const usable = (l) => l.b && l.coords && l.coords.length > 1 && l.source !== "straight" && l.source !== "water" && !l.gaps && !l.quick;
  function remember(l) {
    keepRail(l);
    if (!usable(l)) return;
    if (!l.cum || l.cum.length !== l.coords.length) measure(l);
    const names = l.stops.map((p) => p.name), key = names.join(">"), list = geoStore.get(lineOf(l)) || [];
    const g = { key, names, coords: l.coords, cum: l.cum, stopD: l.stopD, source: l.source }, i = list.findIndex((o) => o.key === key);
    if (i >= 0) list.splice(i, 1);
    list.unshift(g);
    if (list.length > 16) list.pop();
    geoStore.set(lineOf(l), list);
  }
  // The stretch of a remembered route of the same line that serves all of this leg's stops, in order.
  function reuse(l) {
    const list = !l.walk && l.geom && geoStore.get(lineOf(l));
    if (!list) return false;
    const want = l.stops.map((p) => p.name);
    // The opposite direction of the same line runs on the same road/track: it is reused reversed.
    const rev = (g) => { const L = g.cum[g.cum.length - 1]; return { names: g.names.slice().reverse(), coords: g.coords.slice().reverse(),
      cum: g.cum.map((c) => L - c).reverse(), stopD: g.stopD.map((c) => L - c).reverse(), source: g.source }; };
    for (const g of list.concat(list.map(rev))) {
      const idx = [];
      for (let i = 0, from = 0; i < want.length; i++) { const k = g.names.indexOf(want[i], from); if (k < 0) break; idx.push(k); from = k + 1; }
      if (idx.length !== want.length) continue;
      const d0 = g.stopD[idx[0]], d1 = g.stopD[idx[idx.length - 1]];
      if (!(d1 > d0)) continue;
      const coords = [pointAt(g, d0)];
      for (let k = 0; k < g.coords.length; k++) if (g.cum[k] > d0 && g.cum[k] < d1) coords.push(g.coords[k]);
      coords.push(pointAt(g, d1));
      l.coords = coords; l.source = g.source; l.gaps = 0;
      measure(l);
      return true;
    }
    return false;
  }

  // Rail traces of any line, by stop names: a train is drawn on tracks already traced for other trains between
  // each pair of its stops (IC, IR, RE and LEX share the lake line), without waiting for a BRouter request.
  const railStore = [];
  function keepRail(l) {
    if (l.geom !== "rail" || !l.coords || l.coords.length < 2 || l.gaps || l.source === "straight" || l.source === "water") return;
    if (!l.cum || l.cum.length !== l.coords.length) measure(l);
    const names = l.stops.map((p) => p.name), key = names.join(">"), i = railStore.findIndex((o) => o.key === key);
    if (i >= 0) railStore.splice(i, 1);
    const at = new Map();
    names.forEach((n, k) => { if (!at.has(n)) at.set(n, k); });
    railStore.unshift({ key, at, coords: l.coords, cum: l.cum, stopD: l.stopD, source: l.source, quick: !!l.quick });
    if (railStore.length > 80) railStore.pop();
  }
  function track(l) {
    if (l.geom !== "rail" || !railStore.length) return false;
    const st = l.stops, out = [st[0].ll];
    let src = "", quick = false;
    for (let i = 0; i < st.length - 1; i++) {
      let seg = null;
      for (const g of railStore) {
        const ia = g.at.get(st[i].name), ib = g.at.get(st[i + 1].name);
        if (ia == null || ib == null || ia === ib) continue;
        const d0 = g.stopD[Math.min(ia, ib)], d1 = g.stopD[Math.max(ia, ib)];
        if (!(d1 > d0) || d1 - d0 > 2.5 * dm(st[i].ll, st[i + 1].ll) + 2000) continue;
        const c = [];
        for (let k = 0; k < g.coords.length; k++) if (g.cum[k] > d0 && g.cum[k] < d1) c.push(g.coords[k]);
        seg = ib > ia ? c : c.reverse(); src = src || g.source; quick = quick || g.quick;
        break;
      }
      if (!seg) return false;
      out.push(...seg, st[i + 1].ll);
    }
    l.coords = out; l.source = src; l.gaps = 0; l.quick = quick; measure(l);
    return true;
  }

  // quick: road/rail routing only, without the line's OSM itinerary lookup (slower); marked l.quick until replaced.
  function shapeUrl(l, quick) {
    const pts = l.stops.map((p) => `${p.ll[0].toFixed(5)},${p.ll[1].toFixed(5)}`).join(";");
    const b = l.b, ref = !b || !b.n ? "" : l.geom === "road" ? `&kind=${b.type === "tram" ? "tram" : "bus"}&ref=${encodeURIComponent(b.n)}`
      : l.geom === "rail" ? `&kind=train&ref=${encodeURIComponent(/^\d/.test(b.n) ? `${b.c}${b.n}` : b.n)}` : "";
    return { url: `api/shape?mode=${l.geom}${quick ? "" : ref}&pts=${encodeURIComponent(pts)}`, ref };
  }
  function applyD(l, d, quick, ref) {
    if (!(d && d.coords && d.coords.length > 1 && d.source !== "straight")) return false;
    l.coords = d.coords; l.source = d.source; l.gaps = d.gaps || 0; l.quick = !!(quick && ref); measure(l); remember(l);
    return true;
  }
  async function shape(l, quick) {
    if (!l.geom) { l.source = "water"; return; }
    if (reuse(l)) { l.quick = false; return; }
    if (track(l) && (quick || !l.quick)) return;
    try {
      const { url, ref } = shapeUrl(l, quick);
      const res = await ttFetch(url);
      applyD(l, await res.json(), quick, ref);
    } catch { /* keep straight fallback */ }
  }
  // A shape stored by an earlier visit (localStorage, 7 days), without any request: line itinerary first, else routing.
  function peek(l) {
    if (!l.geom || !window.ttShapePeek) return false;
    for (const quick of [false, true]) {
      const { url, ref } = shapeUrl(l, quick);
      if (quick && !ref) break;
      if (applyD(l, window.ttShapePeek(url), quick, ref)) return true;
    }
    return false;
  }

  const PAST = "#55524b";
  const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

  function showMsg(text, retry) {
    el.msg.textContent = text; el.msg.hidden = !text;
    if (retry) {
      const b = Object.assign(document.createElement("button"), { type: "button", className: "go mapretry", textContent: "RÉESSAYER" });
      b.onclick = retry; el.msg.append(b);
    }
  }

  function stop() { cancelAnimationFrame(raf); clearInterval(tick); raf = 0; tick = 0; }
  // keep the vehicle facing the route after zooming
  const reorient = () => { if (redrawHook && !raf) redrawHook(); };

  function close() {
    stop();
    el.modal.hidden = true;
    document.documentElement.classList.remove("maplock");
    if (window.TT && TT.layerDone) TT.layerDone("map");
    if (lastFocus) lastFocus.focus();
  }

  // Earlier stops of the first ride (before the boarding stop), from the full-trip lookup.
  async function expand(c) {
    const secs = c.sections || [], k = secs.findIndex((s) => s.journey);
    if (k < 0) return null;
    const s = secs[k], d = s.departure || {}, st = d.station || {}, j = s.journey;
    const q = new URLSearchParams({ sid: st.id || "", sname: st.name || "", num: j.number || "", cat: j.category || "",
      op: j.operator || "", to: j.to || "", ts: String(d.departureTimestamp || 0) });
    const r = await (await ttFetch(`api/trip?${q}`)).json();
    const name = (st.name || "—").toUpperCase();
    const focus = c.focus || { name: st.name, ts: t(d.departureTimestamp, d.delay) };
    if (r.found && r.at > 0) {
      const own = (j.passList || []).filter((p) => p.station);
      const pl = r.passList.slice(0, r.at).concat(own.length ? own : [d]);
      const a = pl[0];
      const sections = secs.slice();
      sections[k] = Object.assign({}, s, { departure: { station: a.station, departureTimestamp: a.departureTimestamp, delay: a.delay },
        journey: Object.assign({}, j, { passList: pl }) });
      return Object.assign({}, c, { sections, focus, expanded: true, title: el.title.textContent,
        routeNote: `COURSE COMPLÈTE · ${r.at} ARRÊT${r.at > 1 ? "S" : ""} AVANT ${name} DEPUIS ${String(r.origin || a.station.name).toUpperCase()}` });
    }
    return Object.assign({}, c, { expanded: true, same: true, routeNote: r.startsHere || r.found
      ? `LA COURSE PART DE ${name} (TERMINUS) · AUCUN ARRÊT PRÉCÉDENT`
      : `ARRÊTS AVANT ${name} NON PUBLIÉS PAR LA SOURCE · LISTE DEPUIS ${name}` });
  }

  async function open(c) {
    if (el.modal.hidden) lastFocus = document.activeElement;
    const secs = (c.sections || []);
    const first = secs[0] && secs[0].departure, last = secs.length && secs[secs.length - 1].arrival;
    el.title.textContent = c.title || `${(first && first.station && first.station.name) || "—"} → ${(last && last.station && last.station.name) || "—"}`;
    const rides = secs.filter((s) => s.journey), lastJ = rides[rides.length - 1];
    el.badges.innerHTML = rides.map((s) => {
      const b = badge(s.journey);
      return `${vehicle(b.type, "")}<span class="badge ${b.type}"${TT.opStyle(b)}><span class="c">${esc(b.c)}</span>${b.n ? `<span class="n">${esc(b.n)}</span>` : ""}</span>`;
    }).join('<span class="sep">›</span>') + (lastJ && lastJ.journey.to ? `<span class="sdest">→ ${esc(lastJ.journey.to)}</span>` : "");
    if (el.modal.hidden && window.TT && TT.layerOpen) TT.layerOpen("map", close);
    el.modal.hidden = false;
    document.documentElement.classList.add("maplock");
    if (!mSheet) mSheet = sheet(el.sheet, { onDismiss: close });
    if (!c.reopen) { el.stops.innerHTML = ""; el.stopsNote.textContent = ""; mSheet.snap(wide() ? "full" : "peek"); }
    el.close.focus();
    showMsg("CHARGEMENT DE LA CARTE…");
    el.mode.textContent = "—";
    try { await loadLeaflet(); } catch { showMsg("CARTE INDISPONIBLE · LA BIBLIOTHÈQUE CARTOGRAPHIQUE (LEAFLET) N'A PU ÊTRE CHARGÉE NI LOCALEMENT NI DEPUIS LES CDN · VÉRIFIEZ LA CONNEXION", () => open(c)); return; }
    const C = pal();
    const legs = build(c);
    legs.forEach(reuse);
    const pts = legs.flatMap((l) => l.stops);
    if (pts.length < 2) { showMsg("COORDONNÉES DES ARRÊTS INDISPONIBLES POUR CE TRAJET"); return; }
    showMsg("");
    if (!map) {
      map = L.map(el.canvas, { zoomControl: false, attributionControl: true, tap: true });
      L.control.zoom({ position: "topright" }).addTo(map);
      map.attributionControl.setPrefix(false);
      map.on("zoomend", reorient);
      let fails = 0;
      // OpenStreetMap tiles, darkened with a CSS filter (.tt-dark) to match the obsidian UI.
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19, className: "tt-dark",
        attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>',
      }).on("tileerror", () => { if (++fails === 4) el.tiles.textContent = "FOND DE CARTE INDISPONIBLE — TRACÉ SEUL"; }).addTo(map);
    }
    map.invalidateSize();
    map.fitBounds(L.latLngBounds(pts.map((p) => p.ll)), Object.assign({ maxZoom: 15, animate: false }, sheetPad(el.sheet, mSheet.peekH())));
    if (layer) layer.remove();
    layer = L.layerGroup().addTo(map);
    const routeLayer = L.layerGroup().addTo(layer);
    const token = (open.token = (open.token || 0) + 1);

    const draw = () => {
      routeLayer.clearLayers();
      legs.forEach((l) => {
        L.polyline(l.coords, l.walk
          ? { color: C.muted, weight: 2, dashArray: "4 6", opacity: 0.9, interactive: false }
          : { color: C.route, weight: 3, opacity: 0.95, interactive: false, dashArray: l.source === "straight" || l.source === "water" ? "10 6" : null }).addTo(routeLayer);
      });
      legs.forEach(measure);
      const used = [];
      legs.forEach((l) => {
        const who = l.walk ? "MARCHE" : `${l.b.c}${l.b.n ? " " + l.b.n : ""}`;
        used.push(`${who}: ${SRC[l.source] || l.source}${l.gaps ? ` · INCOMPLET (${l.gaps} TRONÇON${l.gaps > 1 ? "S" : ""} SANS VOIE)` : ""}`);
      });
      el.note.textContent = [...new Set(used)].join(" · ") + " · AUCUN TRACÉ OFFICIEL PUBLIÉ (GTFS CH SANS SHAPES)";
      const approx = legs.some((l) => !l.walk && (l.source === "straight" || l.source === "water" || l.gaps));
      el.note.classList.toggle("warn", approx);
    };
    legs.forEach((l) => { if (!l.walk && (l.source === "straight" || !l.source) && !reuse(l)) peek(l); });
    draw();
    const trail = L.polyline([], { color: C.past, weight: 4, opacity: 1, interactive: false }).addTo(layer);
    const stopMk = pts.map((p) => ({ p, maj: p.kind === "major", m: L.circleMarker(p.ll, p.kind === "major"
      ? { radius: 6, color: C.route, weight: 2, fillColor: C.bg, fillOpacity: 1 }
      : { radius: 3, color: C.route, weight: 1, fillColor: C.bg, fillOpacity: 1 })
      .bindTooltip(`${esc(p.name)} · ${fmt.format(p.t)}`, { direction: "top", className: "maptip" })
      .addTo(layer) }));
    const rows = [], liOf = [];
    pts.forEach((p, i) => {
      const prev = rows[rows.length - 1];
      if (prev && prev.p.name === p.name) { liOf[i] = prev; return; }
      const r = { p, i };
      rows.push(r); liOf[i] = r;
    });
    const focus = c.focus && c.focus.name ? pts.filter((p) => p.name === c.focus.name)
      .sort((a, b) => Math.abs(a.t - (c.focus.ts || 0)) - Math.abs(b.t - (c.focus.ts || 0)))[0] : null;
    if (focus && focus !== pts[0]) {
      L.circleMarker(focus.ll, { radius: 10, color: C.route, weight: 3, fillColor: C.route, fillOpacity: 0.25, className: "myring" })
        .bindTooltip(`VOTRE ARRÊT · ${esc(focus.name)} · ${fmt.format(focus.t)}`, { permanent: true, direction: "right", offset: [10, 0], className: "maptip mytip" })
        .addTo(layer);
    }
    el.stopsNote.textContent = c.routeNote || (c.expanded ? "" : "RECHERCHE DES ARRÊTS PRÉCÉDENTS…");
    el.stops.innerHTML = rows.map((r, n) => `<li class="${n === 0 ? "first" : ""}${n === rows.length - 1 ? " last" : ""}${r.p === focus || (focus && liOf[pts.indexOf(focus)] === r) ? " mine" : ""}${r.p.kind === "major" ? " maj" : ""}">
      <span class="t">${r.p.t ? fmt.format(r.p.t) : "—"}</span><i class="d" aria-hidden="true"></i><span class="n">${esc(r.p.name || "—")}${(r.p === focus || (focus && liOf[pts.indexOf(focus)] === r)) ? ' <b class="mytag">VOTRE ARRÊT</b>' : ""}</span></li>`).join("");
    rows.forEach((r, n) => { r.li = el.stops.children[n]; });
    requestAnimationFrame(() => mSheet.refresh());
    let scrolled = false;
    const src = c.rt === false ? "HORAIRE SEUL, AUCUNE DONNÉE TEMPS RÉEL" : "HORAIRE + RETARDS SIGNALÉS";
    const firstJ = secs.find((s) => s.journey);
    const lb = firstJ ? badge(firstJ.journey) : { c: "•", n: "", type: "bus" };
    marker = L.marker(pts[0].ll, {
      icon: L.divIcon({ className: "vmark", html: vehicleHtml(lb.type, esc(mkLabel(lb)), lb), iconSize: [0, 0] }),
      keyboard: false, interactive: true, zIndexOffset: 1000, title: `${lb.c}${lb.n ? " " + lb.n : ""} · position estimée`,
    }).on("click", () => mSheet.toggle()).addTo(layer);
    setTimeout(() => { map.invalidateSize(); map.fitBounds(L.latLngBounds(pts.map((p) => p.ll)), Object.assign({ maxZoom: 15, animate: false }, sheetPad(el.sheet, mSheet.peekH()))); }, 30);

    if (!c.expanded && secs.some((s) => s.journey)) {
      expand(c).then((c2) => {
        if (!c2 || open.token !== token || el.modal.hidden) return;
        if (c2.same) { el.stopsNote.textContent = c2.routeNote; c.expanded = true; c.routeNote = c2.routeNote; }
        else open(Object.assign(c2, { reopen: true }));
      }).catch(() => { if (open.token === token) el.stopsNote.textContent = "ARRÊTS PRÉCÉDENTS INDISPONIBLES (SOURCE INJOIGNABLE)"; });
    }
    el.note.textContent = "CHARGEMENT DU TRACÉ…";
    Promise.all(legs.map(shape)).then(() => { if (open.token === token && !el.modal.hidden) { draw(); if (redrawHook) redrawHook(); } });

    stop();
    const t0 = pts[0].t, t1 = pts[pts.length - 1].t;
    // Route already travelled and stops already served are greyed out (at time t: real or preview).
    let trailAt = 0;
    const paintPast = (pos, t) => {
      const nowp = performance.now();
      if (nowp - trailAt < 400) return;
      trailAt = nowp;
      const ll = [];
      if (pos && t > t0) for (const l of legs) { if (!l.cum) break; if (l === pos.leg) { ll.push(...trailTo(l, pos.d)); break; } ll.push(...l.coords); }
      trail.setLatLngs(ll.length > 1 ? ll : []);
      trail.bringToFront();
      stopMk.forEach((s) => {
        const gone = t > t0 && s.p.t < t - 1000;
        if (s.gone !== gone) { s.gone = gone; s.m.setStyle(gone ? { color: C.past, fillColor: C.pastFill } : { color: C.route, fillColor: s.maj ? C.bg : C.bg }); }
        s.m.bringToFront();
      });
      let next = null;
      rows.forEach((r) => {
        const gone = t > t0 && r.p.t < t - 1000;
        r.li.classList.toggle("past", gone);
        r.li.classList.remove("next");
        if (!gone && !next) next = r;
      });
      if (next && t > t0) next.li.classList.add("next");
      const nPast = rows.filter((r) => r.li.classList.contains("past")).length;
      el.stops.dataset.past = nPast;
      if (!scrolled && el.sbody.clientHeight) {
        scrolled = true;
        const tgt = (next || rows[rows.length - 1]).li;
        const top = (el.sbody.querySelector(".bs-peek") || {}).offsetHeight || 0;
        el.sbody.scrollTop = Math.max(0, tgt.offsetTop - top - (el.sbody.clientHeight - top) / 3);
      }
    };
    const place = (p, t) => {
      if (!p) return;
      marker.setLatLng(p.ll);
      paintPast(p, t);
    };
    const setMode = (cls, text) => { el.mode.className = `maplive ${cls}`; el.mode.textContent = text; };
    const vehEl = () => marker.getElement() && marker.getElement().querySelector(".lmk");
    let vstate = "moving";
    const setState = (st) => { vstate = st; const v = vehEl(); if (v) v.dataset.state = st; };
    marker.on("add", () => setState(vstate));

    const rest = () => {
      stop();
      const now = Date.now();
      if (now >= t0 && now <= t1) {
        if (focus && focus !== pts[0] && now < focus.t) {
          const m = Math.round((focus.t - now) / 60000);
          setMode("est", `EN ROUTE VERS VOTRE ARRÊT · ARRIVÉE ~${fmt.format(focus.t)}${m > 0 ? ` (${m} MIN)` : ""} · POSITION ESTIMÉE (${src}) · PAS DE GPS`);
        } else setMode("est", `POSITION ESTIMÉE (${src}) · SIMULATION, PAS DE GPS`);
        setState("moving");
        place(posAt(legs, now), now);
        if (reduced()) tick = setInterval(() => { const t = Date.now(); place(posAt(legs, t), t); }, 5000);
        else { const frame = () => { const t = Date.now(); place(posAt(legs, t), t); raf = requestAnimationFrame(frame); }; raf = requestAnimationFrame(frame); }
      } else if (now < t0) {
        const mins = Math.round((t0 - now) / 60000);
        setMode("wait", `EN ATTENTE AU DÉPART${focus && focus !== pts[0] ? ` · ${(pts[0].name || "").toUpperCase()}` : ""} · ${fmt.format(t0)}${mins > 0 ? ` (DANS ${mins} MIN)` : ""} · PAS DE GPS`);
        setState("waiting");
        trailAt = 0; place(posAt(legs, t0), t0);
      } else {
        setMode("wait", `TRAJET TERMINÉ · ARRIVÉE ${fmt.format(t1)}`);
        setState("waiting");
        trailAt = 0; place(posAt(legs, t1), t1);
      }
      el.play.hidden = reduced();
      el.play.textContent = "▶ APERÇU SIMULÉ";
      el.play.onclick = preview;
    };
    const preview = () => {
      stop();
      if (reduced()) return rest();
      setMode("sim", "APERÇU SIMULÉ DU TRAJET · ACCÉLÉRÉ, PAS DE SUIVI GPS");
      setState("moving");
      el.play.textContent = "■ ARRÊTER L'APERÇU";
      el.play.onclick = rest;
      // Calm pace: 8 s per stop (60-240 s in total): eased travel, then a short dwell at each stop.
      const n = pts.length - 1, dur = Math.min(240000, Math.max(60000, n * 8000)), start = performance.now();
      const ease = (x) => x * x * (3 - 2 * x);
      const frame = (ts) => {
        const f = Math.min(1, (ts - start) / dur), s = f * n, i = Math.min(n - 1, Math.floor(s));
        const t = pts[i].t + (pts[i + 1].t - pts[i].t) * ease(Math.min(1, (s - i) / 0.8));
        place(posAt(legs, t), t);
        if (f < 1) raf = requestAnimationFrame(frame);
        else setTimeout(() => { if (!el.modal.hidden && open.token === token) rest(); }, 1200);
      };
      raf = requestAnimationFrame(frame);
    };
    redrawHook = () => { trailAt = 0; if (!raf) rest(); };
    rest();
  }

  el.close.addEventListener("click", close);
  el.modal.addEventListener("click", (e) => { if (e.target === el.modal) close(); });
  document.addEventListener("keydown", (e) => { if (!el.modal.hidden && e.key === "Escape") { e.stopPropagation(); close(); } }, true);
  window.TTMap = { open, close, lib: { pal, loadLeaflet, build, measure, posAt, shape, peek, reuse, track, remember, trailTo, SRC, PAST, sheet, sheetPad, mkLabel } };
})();
