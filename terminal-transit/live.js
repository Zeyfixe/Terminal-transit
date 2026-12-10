/* Terminal Transit — CARTE view, whole of Switzerland, loaded by viewport.
   Zoomed out (< DETAIL_ZOOM): trains from the boards of the Swiss rail hubs inside the view.
   Zoomed in: every mode, from the stops of the ~5 km tiles covering the view (tile stops cached,
   boards cached 90 s, requests de-duplicated, older loads abandoned when the map moves).
   Runs seen on several boards are merged by journey.
   No keyless public source publishes Swiss vehicle GPS positions (opentransportdata.swiss
   GTFS-RT and geOps both require an API key), so each position is computed from timetable
   times + reported delays and is always labelled as an estimate. */
(() => {
  "use strict";
  const TT = window.TT, M = window.TTMap.lib;
  const { esc, fmtTime, badge } = TT;
  const $ = (s) => document.querySelector(s);
  const el = {
    view: $("#viewMap"), canvas: $("#liveCanvas"), msg: $("#liveMsg"), name: $("#liveName"),
    stat: $("#liveStat"), src: $("#liveSrc"), dot: $("#liveDot"), panel: $("#livePanel"), body: $("#livePanelBody"), note: $("#liveNote"),
  };
  const RM = matchMedia("(prefers-reduced-motion: reduce)");
  const AHEAD_MS = 60 * 60000, TRIP_TTL = 90000, WAIT_SHOW_MS = 25 * 60000;
  const DETAIL_ZOOM = 12, REFRESH_MS = 90000, BOARD_MS = 90000;
  const KIND = { train: "train", metro: "train", cable: "train", tram: "tram", bus: "bus", boat: "boat" };
  const VNAME = { train: "TRAIN", metro: "MÉTRO", cable: "FUNI", tram: "TRAM", bus: "BUS", boat: "BATEAU" };

  let map = null, gRoutes, gStops, gVeh, gHome, tick = 0, fitted = null;
  let runs = [], sel = null, lsheet = null; // sel = { line, run }
  let view = { stops: [], mode: "", need: 0, done: 0, ok: 0, fail: 0, at: 0, from: 0, to: 0 }, moveT = 0, settleT = 0, shapeGen = 0, loadGen = 0;
  let finding = false, anim = false;
  const loading = () => finding || view.done < view.need;
  const tripMem = new Map(), shapeMem = new Map(), markers = new Map();

  const runKey = (d) => [d.raw.stopId, d.raw.category, d.raw.number, d.raw.operator, d.raw.to, (d.raw.stop || {}).departureTimestamp].join("|");
  const label = (d) => `${d.c}${d.n ? " " + d.n : ""}`;
  const badgeHtml = (d, sm) => `<span class="badge${sm ? " sm" : ""} ${d.type}"${TT.opStyle(d)}><span class="c">${esc(d.c)}</span>${d.n ? `<span class="n">${esc(d.n)}</span>` : ""}</span>`;
  const stamp = () => fmtTime.format(Date.now()) + ":" + String(new Date().getSeconds()).padStart(2, "0");

  async function pool(items, n, fn) {
    let i = 0;
    await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) await fn(items[i++]); }));
  }

  // Full run from its origin terminus when it can be reconstructed, else from the selected stop.
  async function fetchRun(d) {
    const own = (d.raw.passList || []).filter((p) => p.station);
    if (d.estimated) return { pl: own, at: 0, full: false };
    const k = runKey(d), hit = tripMem.get(k);
    if (hit && Date.now() - hit.t < TRIP_TTL) return hit.v;
    let v = { pl: own, at: 0, full: false };
    try {
      const r = await ttFetch(`api/trip?${TT.tripQ(d)}`);
      const j = await r.json();
      if (r.ok && j.found) v = { pl: j.passList, at: j.at, full: true };
    } catch { /* keep the stop-onward list */ }
    tripMem.set(k, { t: Date.now(), v });
    return v;
  }

  const wide = () => matchMedia("(min-width: 821px)").matches;
  const isHub = (st) => !/,/.test(st.name) || /, gare\b/i.test(st.name);
  // Bus stops at a station ("X, gare sud") start the local lines; ranked by distance alone they lose to
  // nearer minor stops and their lines (e.g. Gland 831) never reach the map.
  const GROUPED = new Set(TT.STATION_GROUPS.flatMap((g) => g.ids));
  const isInterchange = (st) => /, gare\b/i.test(st.name) || GROUPED.has(st.id);
  const RAIL = { train: 1, metro: 1 };

  // Swiss rail hubs [id, name, lat, lon] (transport.opendata.ch): their train boards make the national view.
  const HUBS = [
    ["8503000", "Zürich HB", 47.37818, 8.54021], ["8507000", "Bern", 46.94883, 7.43913], ["8500010", "Basel SBB", 47.54741, 7.58956], ["8501008", "Genève", 46.21021, 6.14245],
    ["8501120", "Lausanne", 46.51679, 6.62909], ["8505000", "Luzern", 47.05018, 8.31018], ["8506000", "Winterthur", 47.50033, 8.72382], ["8506302", "St. Gallen", 47.42318, 9.3699],
    ["8505300", "Lugano", 46.0055, 8.947], ["8504300", "Biel/Bienne", 47.13289, 7.24291], ["8500218", "Olten", 47.35193, 7.9077], ["8509000", "Chur", 46.85309, 9.52894],
    ["8504100", "Fribourg/Freiburg", 46.80315, 7.15105], ["8504221", "Neuchâtel", 46.99673, 6.9357], ["8501506", "Sion", 46.22755, 7.3592], ["8501609", "Brig", 46.31943, 7.9881],
    ["8502204", "Zug", 47.17371, 8.51505], ["8502113", "Aarau", 47.39136, 8.05128], ["8507100", "Thun", 46.75485, 7.62961], ["8503424", "Schaffhausen", 47.69828, 8.63276],
    ["8505213", "Bellinzona", 46.19543, 9.02951], ["8501605", "Visp", 46.29403, 7.88147], ["8505004", "Arth-Goldau", 47.04904, 8.54945], ["8504200", "Yverdon-les-Bains", 46.78154, 6.64095],
    ["8507492", "Interlaken Ost", 46.69112, 7.87027], ["8507483", "Spiez", 46.68639, 7.6801], ["8506100", "Frauenfeld", 47.55816, 8.89656], ["8503110", "Rapperswil SG", 47.22489, 8.81675],
    ["8509411", "Sargans", 47.04483, 9.44626], ["8509002", "Landquart", 46.96744, 9.55404], ["8503504", "Baden", 47.47642, 8.30771], ["8500207", "Solothurn", 47.20419, 7.54269],
    ["8500109", "Delémont", 47.36201, 7.35006], ["8504314", "La Chaux-de-Fonds", 47.09837, 6.82598], ["8501500", "Martigny", 46.10583, 7.07912], ["8501300", "Montreux", 46.43588, 6.91044],
    ["8501200", "Vevey", 46.463, 6.84345], ["8501030", "Nyon", 46.38442, 6.23597], ["8501037", "Morges", 46.5111, 6.49397], ["8504014", "Palézieux", 46.54276, 6.83788],
    ["8508100", "Langenthal", 47.2173, 7.78472], ["8508005", "Burgdorf", 47.0607, 7.62169], ["8506206", "Wil SG", 47.46241, 9.041], ["8506121", "Romanshorn", 47.56552, 9.37937],
    ["8506131", "Kreuzlingen", 47.65255, 9.16908], ["8509404", "Buchs SG", 47.16841, 9.47864], ["8503225", "Ziegelbrücke", 47.13616, 9.06005], ["8503209", "Pfäffikon SZ", 47.203, 8.77813],
    ["8503016", "Zürich Flughafen", 47.45039, 8.5624], ["8500309", "Brugg AG", 47.48086, 8.20884], ["8502119", "Lenzburg", 47.3912, 8.17039], ["8502001", "Zofingen", 47.28805, 7.94312],
    ["8502007", "Sursee", 47.1708, 8.09789], ["8500023", "Liestal", 47.48446, 7.73137], ["8505119", "Göschenen", 46.66581, 8.58881], ["8505114", "Erstfeld", 46.82034, 8.65045],
    ["8505400", "Locarno", 46.17242, 8.80136], ["8505307", "Chiasso", 45.83217, 9.03145], ["8505305", "Mendrisio", 45.86911, 8.97861], ["8509253", "St. Moritz", 46.49799, 9.84585],
    ["8509073", "Davos Platz", 46.79177, 9.82101], ["8509179", "Disentis/Mustér", 46.70509, 8.85518], ["8505165", "Andermatt", 46.63689, 8.59328], ["8507290", "Zweisimmen", 46.55348, 7.37486],
    ["8504316", "Le Locle", 47.05786, 6.74615], ["8504023", "Romont FR", 46.69351, 6.91181], ["8504134", "Payerne", 46.81965, 6.93988], ["8501026", "Genève-Aéroport", 46.23254, 6.11198],
    ["8501421", "Monthey", 46.25565, 6.95522], ["8501400", "Aigle", 46.31686, 6.96369], ["8501509", "Sierre/Siders", 46.29212, 7.53282], ["8501689", "Zermatt", 46.024, 7.74784],
    ["8503202", "Thalwil", 47.29598, 8.56477], ["8503125", "Uster", 47.35037, 8.71871], ["8506139", "Stein am Rhein", 47.65611, 8.85502], ["8506290", "Herisau", 47.39016, 9.27681],
    ["8506210", "Gossau SG", 47.41184, 9.25305], ["8506319", "Altstätten SG", 47.37423, 9.55652], ["8503230", "Glarus", 47.03992, 9.07156], ["8503283", "Einsiedeln", 47.12858, 8.74448],
    ["8505006", "Schwyz", 47.0264, 8.63215], ["8505007", "Brunnen", 46.99917, 8.61007], ["8508391", "Stans", 46.9584, 8.36658], ["8508399", "Engelberg", 46.81952, 8.40251],
    ["8508308", "Meiringen", 46.72733, 8.18425], ["8504414", "Lyss", 47.07632, 7.3063], ["8504128", "Murten/Morat", 46.92535, 7.11529], ["8500105", "Moutier", 47.28067, 7.38104],
    ["8500126", "Porrentruy", 47.42092, 7.08008], ["8500113", "Laufen", 47.41935, 7.50264], ["8502213", "Wohlen AG", 47.34846, 8.26979], ["8502224", "Affoltern am Albis", 47.27607, 8.4466],
    ["8503400", "Bülach", 47.52395, 8.53621], ["8506105", "Weinfelden", 47.56622, 9.10637], ["8509171", "Ilanz", 46.77525, 9.20771], ["8509189", "Thusis", 46.69804, 9.44061],
    ["8509268", "Scuol-Tarasp", 46.7938, 10.28681], ["8509361", "Poschiavo", 46.32467, 10.05448], ["8505201", "Airolo", 46.52752, 8.60862], ["8505209", "Biasca", 46.35198, 8.97418],
  ];
  const CH = [[45.78, 5.9], [47.86, 10.55]];
  // Detail tiles of 0.05° × 0.075° (~5.5 × 5.7 km).
  const TLAT = 0.05, TLON = 0.075, TILE_STOPS = 5, MAX_TILES = 16, MAX_DETAIL = 40, MAX_HUBS = 100;
  const tiles = new Map(), boards = new Map(), store = new Map();

  // A tile's main stops (rail stations and piers first), found once from 4 nearby-stop queries.
  function tileStops(i, j) {
    const k = `${i},${j}`;
    if (!tiles.has(k)) tiles.set(k, (async () => {
      const s0 = i * TLAT, w0 = j * TLON, found = new Map();
      let ok = 0;
      await pool([[0.25, 0.25], [0.25, 0.75], [0.75, 0.25], [0.75, 0.75]], 2, async ([a, b]) => {
        try {
          const r = await ttFetch(`api/nearby?x=${(s0 + a * TLAT).toFixed(4)}&y=${(w0 + b * TLON).toFixed(4)}`);
          const j2 = await r.json();
          if (!r.ok) return;
          ok++;
          (j2.stations || []).forEach((st, rank) => {
            const c = st.coordinate || {};
            if (c.x == null || c.x < s0 || c.x >= s0 + TLAT || c.y < w0 || c.y >= w0 + TLON) return;
            const o = found.get(st.id);
            if (!o || rank < o.rank) found.set(st.id, { id: st.id, name: st.name, coordinate: c, rank, icon: st.icon || "" });
          });
        } catch { /* sample point skipped */ }
      });
      if (!ok) { tiles.delete(k); return []; }
      const prio = (st) => (st.icon === "train" ? -20 : st.icon === "ship" ? -10 : 0) + st.rank - (isHub(st) ? 3 : 0) - (isInterchange(st) ? 9 : 0);
      return [...found.values()].sort((p, q) => prio(p) - prio(q)).slice(0, TILE_STOPS);
    })());
    return tiles.get(k);
  }

  const journeyKey = (d, pl) => { const z = pl[pl.length - 1] || {}; return [TT.lineKey(d), d.raw.name || "", d.raw.to, z.arrivalTimestamp || z.departureTimestamp || ""].join("|"); };
  function mkLeg(d, pl) {
    const conn = TT.connOf(d, pl, 0);
    const leg = conn && M.build(conn).find((l) => !l.walk);
    if (leg) { M.measure(leg); geoFill(leg); }
    return leg;
  }
  // A new or refreshed run starts on the track already shaped for its stops or its line, not on straight lines.
  function geoFill(leg) {
    const sh = shapeMem.get(shapeKey(leg));
    if (sh) { leg.coords = sh.coords; leg.source = sh.source; M.measure(leg); return true; }
    if (M.reuse(leg)) return true;
    // Shape stored by an earlier visit: drawn at once, without waiting for the zone's timetables and shaping pass.
    if (M.peek(leg)) { shapeMem.set(shapeKey(leg), { coords: leg.coords, source: leg.source, quick: !!leg.quick }); return true; }
    return M.track(leg);
  }
  const bboxOf = (pl) => pl.reduce((b, p) => { const c = p.station.coordinate; return [Math.min(b[0], c.x), Math.min(b[1], c.y), Math.max(b[2], c.x), Math.max(b[3], c.y)]; }, [90, 180, -90, -180]);

  // Merge one board into the run store: per journey, keep the longest stop list (full trips are kept).
  function ingest(sb) {
    TT.normalize(sb).forEach((d) => {
      const pl = (d.raw.passList || []).filter((p) => p.station && p.station.coordinate && p.station.coordinate.x != null);
      if (pl.length < 2) return;
      const k = journeyKey(d, pl), o = store.get(k);
      if (o && (o.full || o.pl.length > pl.length)) return;
      const leg = mkLeg(d, pl);
      if (!leg) return;
      store.set(k, { key: k, line: TT.lineKey(d), d, pl, at: 0, full: false, leg, bb: bboxOf(pl), rt: pl.some((p) => typeof p.delay === "number") });
    });
    if (store.size > 6000) [...store.keys()].slice(0, store.size - 6000).forEach((k) => store.delete(k));
  }

  // One board, de-duplicated while in flight and reused for BOARD_MS.
  function loadBoard(st, modes) {
    const k = `${st.id}|${modes}`, o = boards.get(k);
    if (o && (o.p || Date.now() - o.at < BOARD_MS)) return o.p || Promise.resolve(o.ok);
    const rec = { at: 0, ok: false };
    rec.p = (async () => {
      try {
        const r = await ttFetch(`api/areaboard?id=${st.id}${modes === "train" ? "&modes=train&limit=30" : ""}`);
        const j = await r.json();
        if (!r.ok) throw new Error(j.error);
        ingest(j.stationboard);
        rec.ok = true;
      } catch { rec.ok = false; }
      rec.at = Date.now(); rec.p = null;
      return rec.ok;
    })();
    boards.set(k, rec);
    return rec.p;
  }

  // Runs to show for the current view: active within the hour, crossing the view; trains only when zoomed out.
  function compute() {
    if (!map) return;
    const now = Date.now(), b = map.getBounds().pad(0.15), all = map.getZoom() >= DETAIL_ZOOM, out = [], ends = new Set();
    const S = b.getSouth(), N = b.getNorth(), W = b.getWest(), E = b.getEast();
    const later = new Map();
    store.forEach((r, k) => {
      const v = TT.vehicleAt(r.pl, now);
      r.later = false;
      if (v.state === "done") { if (!(sel && sel.run === k)) store.delete(k); return; }
      ends.add(r.d.to);
      const far = v.state === "before" && v.ex[0] - now > AHEAD_MS;
      // The selected line stays on the map whatever the zoom or view, so a fly-to never drops it.
      if (sel && r.line === sel.line && (k === sel.run || !far)) { r.later = far; out.push(r); return; }
      if (!all && !RAIL[r.d.type]) return;
      if (r.bb[2] < S || r.bb[0] > N || r.bb[3] < W || r.bb[1] > E) return;
      // No run within the hour: keep the next run per line and direction so the line still shows (e.g. TUG 831 at night).
      if (far) { const lk = `${r.line}|${r.d.to}`, o = later.get(lk); if (!o || r.d.expected < o.d.expected) later.set(lk, r); return; }
      out.push(r);
    });
    const live = new Set(out.map((r) => r.line));
    later.forEach((r) => { if (!live.has(r.line)) { r.later = true; out.push(r); } });
    // A run starts at a terminus when other runs end at that stop.
    out.forEach((r) => { r.term = ends.has(r.pl[0].station.name); });
    runs = out.sort((p, q) => p.d.expected - q.d.expected);
    if (sel && !runs.some((r) => r.line === sel.line)) sel = null;
    if (sel && sel.run && !runs.some((r) => r.key === sel.run)) sel.run = (runs.find((r) => r.line === sel.line) || {}).key || null;
  }

  // Load what the view needs. Never blocks the map: a newer move abandons this load (fetches in flight stay cached).
  async function build() {
    if (!map) return;
    const gen = ++loadGen, b = map.getBounds(), detail = map.getZoom() >= DETAIL_ZOOM;
    let jobs;
    finding = true;
    if (detail) {
      status("RECHERCHE DES ARRÊTS DE LA ZONE…", "loading");
      const c = b.getCenter(), cells = [];
      for (let i = Math.floor(b.getSouth() / TLAT); i <= Math.floor(b.getNorth() / TLAT); i++)
        for (let j = Math.floor(b.getWest() / TLON); j <= Math.floor(b.getEast() / TLON); j++) cells.push([i, j]);
      const dist = ([i, j]) => Math.hypot((i + 0.5) * TLAT - c.lat, ((j + 0.5) * TLON - c.lng) * 0.69);
      cells.sort((p, q) => dist(p) - dist(q));
      const lists = new Array(Math.min(cells.length, MAX_TILES));
      await pool(cells.slice(0, MAX_TILES).map((x, n) => [x, n]), 3, async ([[i, j], n]) => { if (gen === loadGen) lists[n] = await tileStops(i, j); });
      if (gen !== loadGen) return;
      // Round-robin over tiles (nearest first) so every tile gets its main stops before any gets more.
      const pick = new Map(), pb = b.pad(0.05);
      (TT.state.stops || []).forEach((st) => { const k = st.coordinate || {}; if (k.x != null && pb.contains([k.x, k.y])) pick.set(st.id, { id: st.id, name: st.name, coordinate: k, icon: "" }); });
      for (let r = 0; r < TILE_STOPS && pick.size < MAX_DETAIL; r++) lists.forEach((l) => { const st = l && l[r]; if (st && pick.size < MAX_DETAIL) pick.set(st.id, st); });
      jobs = [...pick.values()].map((st) => [st, "all"]);
    } else {
      const pb = b.pad(0.1);
      jobs = HUBS.filter((h) => pb.contains([h[2], h[3]])).slice(0, MAX_HUBS).map((h) => [{ id: h[0], name: h[1], coordinate: { x: h[2], y: h[3] }, icon: "train" }, "train"]);
    }
    finding = false;
    view = { stops: jobs.map((x) => x[0]), mode: detail ? "detail" : "overview", need: jobs.length, done: 0, ok: 0, fail: 0, at: 0, from: 0, to: 0 };
    const unit = detail ? "ARRÊTS" : "GARES";
    status(`HORAIRES DE ${jobs.length} ${unit}… 0/${jobs.length}`, "loading");
    await pool(jobs, 6, async ([st, m]) => {
      if (gen !== loadGen) return;
      const ok = await loadBoard(st, m);
      if (gen !== loadGen) return;
      ok ? view.ok++ : view.fail++;
      view.done++;
      if (loading()) status(`HORAIRES DE ${jobs.length} ${unit}… ${view.done}/${jobs.length}`, "loading");
      redrawSoon();
      shapeSoon(gen);
    });
    if (gen !== loadGen) return;
    const ats = jobs.map(([st, m]) => (boards.get(`${st.id}|${m}`) || {}).at).filter(Boolean);
    Object.assign(view, { done: view.need, at: Date.now(), from: ats.length ? Math.min(...ats) : 0, to: ats.length ? Math.max(...ats) : 0 });
    if (anim) redrawSoon(); else { compute(); draw(); update(); panel(); }
    shapeAll();
  }

  // Follow roads/tracks: shape one route per line + direction, then fit the other runs onto it.
  function applyShape(r, sh) { r.leg.coords = sh.coords; r.leg.source = sh.source; r.leg.quick = !!sh.quick; M.measure(r.leg); M.remember(r.leg); }
  const shapeKey = (leg) => `${leg.geom}|${leg.b ? leg.b.n : ""}|${leg.stops.map((p) => p.ll.join(",")).join(";")}`;
  function fitOnto(r, rep) {
    const names = rep.leg.stops.map((p) => p.name), st = r.leg.stops;
    const i0 = names.indexOf(st[0].name), i1 = names.lastIndexOf(st[st.length - 1].name);
    if (i0 < 0 || i1 <= i0 || i1 - i0 !== st.length - 1 || !rep.leg.cum) return false;
    const d0 = rep.leg.stopD[i0], d1 = rep.leg.stopD[i1], c = rep.leg.coords, cum = rep.leg.cum;
    const coords = [st[0].ll];
    for (let k = 0; k < c.length; k++) if (cum[k] > d0 && cum[k] < d1) coords.push(c[k]);
    coords.push(st[st.length - 1].ll);
    applyShape(r, { coords, source: rep.leg.source, quick: rep.leg.quick });
    return true;
  }
  // Lines whose shape request failed: retried after 30 s, 60 s, then left as they are (max 3 tries per session).
  const shapeTry = new Map();
  let shapeRetryT = 0;
  let drawQ = 0;
  // Lines of a new view start following streets/tracks while its timetables are still loading (a view of 40
  // stops can take 10-30 s), not only once all are in: a quick next pan used to cancel the view before any shaping.
  let shapeQ = 0;
  const shapeSoon = (gen) => { if (!shapeQ) shapeQ = setTimeout(() => { shapeQ = 0; if (gen !== loadGen) return; if (anim) return shapeSoon(gen); compute(); shapeAll(); }, 1500); };
  const redrawSoon = () => { if (!drawQ) drawQ = setTimeout(() => { drawQ = 0; if (anim) return redrawSoon(); compute(); draw(); update(); if (!sel) panel(); }, 700); };
  async function shapeAll() {
    const gen = ++shapeGen;
    if (!map || map.getZoom() < 11) return;
    // Selected line first, then lines running within the hour, then idle lines (dotted, e.g. at night): all get shaped.
    // Within each group, lines crossing the current view are shaped before those off-screen.
    const vb = map.getBounds().pad(0.1), vis = new Map(), seen = (r) => { if (!vis.has(r)) vis.set(r, r.leg.stops.some((p) => vb.contains(p.ll))); return vis.get(r); };
    const reps = routesByDir().sort((p, q) => (q.line === (sel && sel.line)) - (p.line === (sel && sel.line)) || seen(q) - seen(p) || !!p.later - !!q.later || (q.d.type === "train") - (p.d.type === "train"));
    const settle = (rep) => runs.forEach((r) => { if (r !== rep && r.line === rep.line && r.d.to === rep.d.to && (r.leg.source !== rep.leg.source || !!r.leg.quick !== !!rep.leg.quick)) fitOnto(r, rep); });
    const todo = [];
    reps.forEach((rep) => { const sh = shapeMem.get(shapeKey(rep.leg)); if (sh) { applyShape(rep, sh); settle(rep); } if ((!sh || sh.quick) && rep.leg.geom) { const f = shapeTry.get(shapeKey(rep.leg)); if (!f || (f.n < 3 && Date.now() >= f.at)) todo.push(rep); } });
    redrawSoon();
    // Street/rail routing first (about 1 s per line), so no line waits for its OSM itinerary (Overpass, often 10-40 s
    // per line); the itinerary replaces it when it arrives. Road and rail lines have separate queues: slow or refused
    // rail requests (BRouter) never hold back the bus lines of a newly reached view.
    const fast = async (rep) => {
      if (gen !== shapeGen || map.getZoom() < 11) return;
      await M.shape(rep.leg, true);
      M.measure(rep.leg);
      if (rep.leg.source !== "straight") shapeMem.set(shapeKey(rep.leg), { coords: rep.leg.coords, source: rep.leg.source, quick: !!rep.leg.quick });
      if (gen !== shapeGen) return;
      settle(rep);
      redrawSoon();
    };
    const full = async (rep) => {
      if (gen !== shapeGen) return;
      const k = shapeKey(rep.leg);
      if (map.getZoom() < 11) return;
      await M.shape(rep.leg);
      M.measure(rep.leg);
      // A failed request is not remembered as a shape: the line keeps its placeholder and is retried.
      if (rep.leg.source !== "straight" && !rep.leg.quick) { shapeMem.set(k, { coords: rep.leg.coords, source: rep.leg.source }); shapeTry.delete(k); }
      else { const n = (shapeTry.get(k) || { n: 0 }).n + 1; shapeTry.set(k, { n, at: Date.now() + 30000 * n }); }
      if (gen !== shapeGen) return;
      settle(rep);
      redrawSoon();
    };
    const lane = async (list, n) => {
      await pool(list.filter((rep) => !shapeMem.has(shapeKey(rep.leg))).slice(0, 120), n, fast);
      if (gen !== shapeGen) return;
      await pool(list.filter((rep) => { const sh = shapeMem.get(shapeKey(rep.leg)); return !sh || sh.quick; }).slice(0, 120), n, full);
    };
    await Promise.all([lane(todo.filter((rep) => rep.leg.geom !== "rail"), 3), lane(todo.filter((rep) => rep.leg.geom === "rail"), 2)]);
    if (gen !== shapeGen) return;
    const next = [...shapeTry.values()].filter((f) => f.n < 3).map((f) => f.at);
    clearTimeout(shapeRetryT);
    if (next.length) shapeRetryT = setTimeout(() => { if (gen === shapeGen) shapeAll(); }, Math.max(5000, Math.min(...next) - Date.now()));
  }

  function status(text, cls) {
    el.stat.textContent = text;
    el.dot.className = `dot ${cls || ""}`;
  }

  // One drawn route per stop pattern. Boards list runs from the queried stop onward, so most runs are a
  // contiguous part of a longer pattern of the same line and direction: they ride on it instead of being
  // drawn (and shaped) as separate fragments. Branches and short turns keep their own route.
  const names = (leg) => leg.stops.map((p) => p.name);
  const within = (a, b) => { const n = names(b), i0 = n.indexOf(a.stops[0].name); return i0 >= 0 && a.stops.every((p, i) => n[i0 + i] === p.name); };
  function routesByDir() {
    const by = new Map();
    runs.forEach((r) => { const k = `${r.line}|${r.d.to}|${names(r.leg).join(">")}`; const o = by.get(k); if (!o || (o.leg.source === "straight" && r.leg.source !== "straight")) by.set(k, r); });
    const kept = [];
    [...by.values()].sort((p, q) => q.leg.stops.length - p.leg.stops.length || (p.key < q.key ? -1 : 1))
      .forEach((r) => { if (!kept.some((o) => o.line === r.line && o.d.to === r.d.to && within(r.leg, o.leg))) kept.push(r); });
    return kept;
  }

  let trail = null, routeSig = "", homeSig = "";
  const cids = new WeakMap();
  let cidN = 0;
  const cid = (a) => { let n = cids.get(a); if (!n) cids.set(a, (n = ++cidN)); return n; };
  function draw() {
    const C = M.pal();
    const has = !!sel, detail = view.mode === "detail", now = Date.now();
    const ordered = routesByDir().sort((a, b) => (a.line === (sel && sel.line)) - (b.line === (sel && sel.line)));
    const onRun = (r) => runs.find((x) => x.key === sel.run && x.line === r.line && x.d.to === r.d.to && within(x.leg, r.leg)) || r;
    // Rebuilding every canvas path on each pan or timetable update caused the frame drops: routes are rebuilt
    // only when what they show changes (lines, traces, selection, passed stops, theme, zoom level class).
    const sig = [has && sel.line, has && sel.run, detail, C.route, C.sel, C.bg, C.past, C.pastFill].concat(ordered.map((r) => {
      const v = has && r.line === sel.line ? vehState(onRun(r), now) : null;
      return `${r.key}:${cid(r.leg.coords)}:${r.leg.source}:${r.later ? 1 : 0}${v ? `:${v.state}${v.i}` : ""}`;
    })).join("|");
    if (sig !== routeSig) { routeSig = sig; selTaps = []; gRoutes.clearLayers(); gStops.clearLayers(); trail = null; drawRoutes(C, has, detail, ordered, onRun); }
    drawHome(C, has, detail, ordered);
  }
  function drawRoutes(C, has, detail, ordered, onRun) {
    ordered.forEach((r) => {
      const on = has && r.line === sel.line, train = r.d.type === "train";
      const dash = detail && (r.leg.source === "straight" || r.leg.source === "water") ? "8 6" : null;
      const style = !has ? { color: C.route, weight: detail ? (train ? 3 : 2.25) : 1.75, opacity: train ? (detail ? 0.9 : 0.6) : 0.65, dashArray: dash }
        : on ? { color: C.sel, weight: 6, opacity: 1, dashArray: dash } : { color: C.route, weight: 1.5, opacity: 0.14, dashArray: dash };
      if (r.later && !on) Object.assign(style, { weight: 1.5, opacity: has ? 0.12 : 0.5, dashArray: "2 5" });
      // A line with no run within the hour is drawn only once it follows the streets/tracks; meanwhile only its stops show.
      if (r.later && !on && r.leg.source === "straight") return;
      if (on) L.polyline(r.leg.coords, { color: C.bg, weight: 11, opacity: 1, interactive: false }).addTo(gRoutes);
      // Route lines are inert: taps fall through to the map (stop hit test / close details). Unselected lines are
      // simplified a little more on screen (1.5 px tolerance, Leaflet default 1); the stored trace is untouched.
      const pl = L.polyline(r.leg.coords, Object.assign({ lineCap: "butt", interactive: false, smoothFactor: on ? 1 : 1.5 }, style)).addTo(gRoutes);
      if (on) {
        const run = onRun(r);
        // Part already travelled by the selected run: grey trail (updated in update()) and grey stops.
        if (!trail || sel.run === run.key) { trail = L.polyline([], { color: C.past, weight: 6, opacity: 1, lineCap: "butt", interactive: false }).addTo(gRoutes); trail.run = run.key; }
        const v = vehState(run, Date.now()), gone = (i) => v.state === "done" || (v.state === "moving" && i <= v.i);
        const sIdx = run.leg.stops.map((p) => run.pl.findIndex((q) => q.station && q.station.name === p.name));
        // Every stop of every drawn pattern of the line is tappable; a stop without an id is resolved on open.
        const taps = run.leg.stops.map((p, i) => ({ id: ((run.pl[sIdx[i]] || {}).station || {}).id || "", name: p.name, coordinate: { x: p.ll[0], y: p.ll[1] } }));
        selTaps = selTaps.concat(taps);
        run.leg.stops.forEach((p, i) => L.circleMarker(p.ll, Object.assign({ radius: i === 0 || i === run.leg.stops.length - 1 ? 5 : 3.5, color: C.sel, weight: 2, fillColor: C.bg, fillOpacity: 1 },
          gone(sIdx[i]) ? { color: C.past, fillColor: C.pastFill } : {}))
          .bindTooltip(`${esc(p.name)} · ${fmtTime.format(p.t)}`, { direction: "top", className: "maptip" }).addTo(gStops)
          .on("click", (e) => { L.DomEvent.stop(e); tapStop(e.latlng) || openStop(taps[i]); }));
        taps.forEach((t) => L.circleMarker([t.coordinate.x, t.coordinate.y], { radius: HIT, stroke: false, fillOpacity: 0 }).on("click", (e) => { L.DomEvent.stop(e); tapStop(e.latlng) || openStop(t); }).addTo(gStops));
      } else if (!has) pl.bringToBack();
    });
  }
  function drawHome(C, has, detail, ordered) {
    // Every stop served by a drawn line, not only the sampled zone stops, is shown and tappable.
    const known = new Set(view.stops.concat(selTaps).map((s) => s.name)), vb = map.getBounds().pad(0.25), lineStops = [];
    ordered.forEach((r) => {
      const ids = new Map(r.pl.map((p) => [p.station.name, p.station.id]));
      r.leg.stops.forEach((p) => {
        if (!p.name || known.has(p.name) || !vb.contains(p.ll)) return;
        known.add(p.name);
        lineStops.push({ id: ids.get(p.name) || "", name: p.name, coordinate: { x: p.ll[0], y: p.ll[1] }, icon: r.d.type === "train" ? "train" : "" });
      });
    });
    tapStops = view.stops.concat(selTaps, lineStops);
    const ss = stopSel && stopSel.st.coordinate;
    const hs = [has, detail, C.route, C.bg, C.sel, ss ? `${ss.x},${ss.y}` : ""].concat(view.stops.concat(lineStops).map((st) => `${st.name}@${st.coordinate.x},${st.coordinate.y}${st.icon}`)).join("|");
    if (hs !== homeSig) { homeSig = hs; gHome.clearLayers(); drawStops(C, has, detail, lineStops, ss); }
    notes(detail);
  }
  function drawStops(C, has, detail, lineStops, ss) {
    view.stops.concat(lineStops).forEach((st) => {
      const ll = [st.coordinate.x, st.coordinate.y];
      L.circleMarker(ll, { radius: !detail ? 3 : st.icon === "train" || isHub(st) ? 4 : 2.5, color: C.route, weight: 1.5, fillColor: C.bg, fillOpacity: 1, opacity: has ? 0.35 : 0.8, interactive: false }).addTo(gHome);
      // Invisible finger-sized target (the drawn dot stays small): tap near a stop for its departures.
      L.circleMarker(ll, { radius: HIT, stroke: false, fillOpacity: 0 })
        .on("click", (e) => { L.DomEvent.stop(e); tapStop(e.latlng) || openStop(st); })
        .bindTooltip(esc(st.name), { direction: "top", className: "maptip" }).addTo(gHome);
    });
    if (ss && ss.x != null) L.circleMarker([ss.x, ss.y], { radius: 7, color: C.sel, weight: 3, fillColor: C.bg, fillOpacity: 1, interactive: false }).addTo(gHome);
  }
  function notes(detail) {
    const srcs = [...new Set(runs.map((r) => M.SRC[r.leg.source] || r.leg.source))];
    // Name every line whose trace is not a line-specific route instead of hiding the gap.
    const gapOf = (l, r) => r && r.later && l.source === "straight" && !(sel && sel.line === r.line) ? "SANS COURSE, TRACÉ EN CALCUL (ARRÊTS SEULS)" : l.source === "straight" || l.source === "water" ? "SANS GÉOMÉTRIE" : l.gaps ? "INCOMPLET" : l.source === "osrm-driving" || l.source === "brouter-rail" || l.source === "orr-rail" ? "ESTIMÉ (ROUTAGE)" : "";
    const gaps = {};
    runs.forEach((r) => { const g = gapOf(r.leg, r); if (g) (gaps[g] = gaps[g] || new Set()).add(label(r.d)); });
    const gapTxt = Object.entries(gaps).map(([g, s]) => `${g} : ${[...s].slice(0, 10).join(", ")}${s.size > 10 ? ` +${s.size - 10}` : ""}`).join(" · ");
    el.note.textContent = detail ? [srcs.length ? `TRACÉS : ${srcs.join(" · ")}` : "", gapTxt ? `LACUNES — ${gapTxt}` : "", "AUCUN TRACÉ OFFICIEL PUBLIÉ (GTFS CH SANS SHAPES)"].filter(Boolean).join(" · ")
      : "TRACÉS SIMPLIFIÉS (LIGNES DROITES ENTRE ARRÊTS) EN VUE NATIONALE";
    const fresh = view.from ? ` · HORAIRES LUS ${fmtTime.format(view.from)}${view.to - view.from > 60000 ? `–${fmtTime.format(view.to)}` : ""}` : "";
    const cov = detail
      ? `COUVERTURE : TOUS MODES, LIGNES AU DÉPART DE ${view.ok} ARRÊTS DE LA ZONE (≤ ${TILE_STOPS} PAR CARREAU DE ~5 KM, ≤ ${MAX_DETAIL} AU TOTAL)`
      : `VUE NATIONALE : TRAINS SEULEMENT, AU DÉPART DE ${view.ok} GARES PRINCIPALES DANS LA ZONE (${HUBS.length} EN SUISSE) · BUS, TRAMS ET BATEAUX AU ZOOM ${DETAIL_ZOOM}+`;
    el.src.textContent = `POS: ESTIMÉE // SANS GPS${view.fail ? ` // ${view.fail} SANS RÉPONSE` : ""}`;
    el.src.title = `Positions estimées, pas de GPS · calculées depuis l'horaire et les retards publiés · ${cov} · courses de −15 à ~+45 min${view.fail ? ` · ${view.fail} sans réponse` : ""}${fresh} · source transport.opendata.ch · aucun flux GPS public sans clé`;
  }

  // Zoom toward the selection, never out: zooming out would switch to the trains-only overview and drop vehicles.
  function fitLine(line) {
    const pts = runs.filter((r) => r.line === line).flatMap((r) => r.leg.coords);
    if (pts.length < 2) return;
    const pad = M.sheetPad(el.panel, lsheet && lsheet.peekH()), fly = { duration: RM.matches ? 0 : 2, easeLinearity: 0.1, animate: !RM.matches };
    const b = L.latLngBounds(pts), z = map.getZoom();
    const fz = Math.min(15, map.getBoundsZoom(b, false, L.point(pad.paddingTopLeft).add(pad.paddingBottomRight)));
    if (fz >= z) return map.flyToBounds(b, Object.assign({ maxZoom: 15 }, fly, pad));
    const r = runs.find((x) => sel && x.key === sel.run), p = r && M.posAt([r.leg], Date.now());
    if (!p || !p.ll) return;
    // Keep the zoom, centre the vehicle in the part of the map the sheet leaves free.
    const off = L.point(pad.paddingTopLeft).subtract(pad.paddingBottomRight).divideBy(2);
    map.flyTo(map.unproject(map.project(p.ll, z).subtract(off), z), z, fly);
  }

  function vehState(r, now) { return TT.vehicleAt(r.pl, now); }
  function vehIcon(r, st, k = 0, extra = 0, mini = false) {
    const stack = k, kind = KIND[r.d.type] || "bus";
    k = kind;
    const txt = M.mkLabel({ type: k, c: r.d.c, n: r.d.n });
    const time = st === "before" ? `<em>${fmtTime.format(TT.expT(r.pl[0]))}${extra ? ` · +${extra}` : ""}</em>` : "";
    return L.divIcon({ className: "lvm", iconSize: [0, 0], html: `<div class="lmk lmk-${k}${st === "before" ? " wait" : ""}${mini ? " mini" : ""}"${r.d.col ? ` data-op${r.d.opKnown ? "" : " data-op-unknown"} style="--op:${r.d.col};--opt:${r.d.ink}${stack ? `;margin-top:${stack * 44}px` : ""}"` : stack ? ` style="margin-top:${stack * 44}px"` : ""}><span>${esc(txt)}</span>${time}</div>` });
  }

  // Place every vehicle at its estimated position for now (timetable + reported delays).
  function update() {
    if (!map) return;
    const now = Date.now(), seen = new Set();
    let moving = 0, waiting = 0;
    // Waiting vehicles: the next departure per line and terminus, at most `cap` stacked per stop.
    const z = map.getZoom(), cap = z >= 15 ? 6 : z >= 11 ? 2 : 0, mini = z < 9.5, vb = map.getBounds().pad(0.3), waitAt = new Map(), parked = new Set();
    runs.forEach((r) => {
      const v = vehState(r, now);
      if (r.later || v.state !== "before" || !r.term || v.ex[0] - now >= WAIT_SHOW_MS) return;
      const pk = `${r.line}|${r.pl[0].station.name}`;
      if (parked.has(pk)) return;
      parked.add(pk);
      const sk = r.pl[0].station.name;
      if (!waitAt.has(sk)) waitAt.set(sk, []);
      waitAt.get(sk).push(r.key);
    });
    runs.forEach((r) => {
      const v = vehState(r, now);
      const mine = !!(sel && sel.run === r.key);
      const show = !r.later && (v.state === "moving" || (v.state === "before" && (mine || (r.term && v.ex[0] - now < WAIT_SHOW_MS))));
      if (!show) return;
      let stack = 0, extra = 0;
      if (v.state === "before" && !mine) {
        const list = waitAt.get(r.pl[0].station.name) || [];
        stack = list.indexOf(r.key);
        if (stack < 0 || stack >= cap) return;
        if (stack === cap - 1) extra = list.length - cap;
      }
      const p = M.posAt([r.leg], now);
      if (!p || !p.ll || (!vb.contains(p.ll) && !mine)) return;
      let m = markers.get(r.key);
      const sid = `${stack}|${extra}|${mini && !(sel && sel.line === r.line)}`;
      if (!m || m.st !== v.state || m.stack !== sid) {
        if (m) m.remove();
        m = L.marker(p.ll, { icon: vehIcon(r, v.state, stack, extra, mini && !(sel && sel.line === r.line)), keyboard: true, title: `${label(r.d)} → ${r.d.to} · position estimée` })
          .on("click", (e) => { L.DomEvent.stop(e); if (m.st === "moving" || !tapStop(tapLL(e))) choose(r.line, r.key); }).addTo(gVeh);
        m.st = v.state; m.stack = sid; m.line = r.line;
        markers.set(r.key, m);
      } else m.setLatLng(p.ll);
      seen.add(r.key);
      v.state === "moving" ? moving++ : waiting++;
      if (trail && trail.run === r.key) trail.setLatLngs(v.state === "moving" && p.leg && p.leg.cum ? M.trailTo(p.leg, p.d) : []);
      const elm = m.getElement();
      if (elm) {
        const on = sel && sel.line === r.line;
        elm.classList.toggle("dim", !!sel && !on);
        elm.classList.toggle("sel", !!mine);
        m.setZIndexOffset(mine ? 2000 : on ? 1000 : v.state === "moving" ? 100 : 0);
      }
    });
    markers.forEach((m, k) => { if (!seen.has(k)) { m.remove(); markers.delete(k); } });
    if (cap) waiting = parked.size;
    const lines = new Set(runs.filter((r) => !r.later).map((r) => r.line)).size, ov = view.mode === "overview";
    const nLater = new Set(runs.filter((r) => r.later).map((r) => r.line)).size;
    if (!loading()) status(view.need && !view.ok ? `AUCUNE RÉPONSE DE LA SOURCE POUR CETTE ZONE · NOUVEL ESSAI DANS ${REFRESH_MS / 1000} S` :
      `${ov ? "TRAINS · " : ""}${lines} LIGNE${lines > 1 ? "S" : ""}${nLater ? ` (+${nLater} SANS COURSE DANS L'HEURE)` : ""} · ${moving} EN ROUTE${cap ? ` · ${waiting} AU TERMINUS` : ""} · ${view.ok} ${ov ? "GARES" : "ARRÊTS"} · HORAIRES ${view.at ? fmtTime.format(view.at) : "—"} · POSITIONS ESTIMÉES`, view.ok ? "live" : view.need ? "err" : "");
  }

  function choose(line, run) {
    if (stopSel) { stopSel = null; clearTimeout(stopT); }
    if (!line || (sel && sel.line === line && (!run || sel.run === run))) { sel = null; draw(); update(); panel(); if (lsheet) lsheet.snap("peek"); return; }
    const first = runs.filter((r) => r.line === line).map((r) => [r, vehState(r, Date.now())])
      .sort((a, b) => (a[1].state === "moving" ? 0 : 1) - (b[1].state === "moving" ? 0 : 1) || a[0].d.expected - b[0].d.expected)[0];
    const changed = !sel || sel.line !== line;
    sel = { line, run: run || (first && first[0].key) || null };
    draw(); update(); panel();
    loadFull(sel.run);
    if (lsheet && lsheet.cur() === "peek") { lsheet.snap(matchMedia("(min-width: 821px)").matches ? "full" : "half"); setTimeout(scrollHere, 360); }
    if (changed) fitLine(line);
  }

  // Full run from its origin terminus for the selected vehicle (the boards only list stops onward).
  async function loadFull(key) {
    const r = runs.find((x) => x.key === key);
    if (!r || r.full || r.loading) return;
    r.loading = true;
    const v = await fetchRun(r.d);
    r.loading = false;
    if (!v.full || v.pl.length <= r.pl.length) { r.full = v.full && v.pl.length >= r.pl.length; if (sel && sel.run === key) panel(); return; }
    const leg = mkLeg(r.d, v.pl);
    if (!leg) return;
    // Shape the full run before switching to it: the vehicle keeps moving on the current track meanwhile.
    if (leg.source === "straight" && leg.geom) {
      await M.shape(leg); M.measure(leg);
      if (leg.source !== "straight") shapeMem.set(shapeKey(leg), { coords: leg.coords, source: leg.source });
    }
    const keep = leg.source === "straight" && r.leg.source !== "straight";
    Object.assign(r, { pl: v.pl, at: v.at, full: true, bb: bboxOf(v.pl) }, keep ? {} : { leg });
    if (sel && sel.run === key) { draw(); update(); panel(); }
  }
  const myStop = (r) => r.at > 0 && (TT.state.stops || []).some((s) => s.id === (r.pl[r.at].station || {}).id);

  function statusText(r, now) {
    const v = vehState(r, now), vn = VNAME[r.d.type] || "VÉHICULE";
    const mine = v.ex[r.at], mins = mine != null ? Math.round((mine - now) / 60000) : null;
    const origin = (r.pl[0].station.name || "").toUpperCase();
    if (v.state === "before") return `${vn} AU TERMINUS ${origin} · DÉPART ${fmtTime.format(v.ex[0])}`;
    if (v.state === "done") return "COURSE TERMINÉE";
    const a = (r.pl[v.i].station.name || "").toUpperCase(), b = ((r.pl[v.i + 1] || r.pl[v.i]).station.name || "").toUpperCase();
    if (myStop(r) && v.i < r.at) return `${vn} EN ROUTE · ENTRE ${a} ET ${b} · À ${r.at - v.i} ARRÊT${r.at - v.i > 1 ? "S" : ""} DE ${TT.state.station.name.toUpperCase()} · ARRIVÉE ~${fmtTime.format(mine)}${mins > 0 ? ` (${mins} MIN)` : ""}`;
    return `${vn} EN ROUTE · ENTRE ${a} ET ${b}`;
  }

  // ---------- Stop sheet: tap a stop for its next departures, delays and disruptions ----------
  let stopSel = null, stopT = 0, tapStops = [], selTaps = [];
  // Tap radius in screen pixels: a fingertip (~44 px) on touch screens, smaller with a mouse.
  const COARSE = matchMedia("(pointer: coarse)").matches, HIT = COARSE ? 26 : 16;
  // Touch: a moving vehicle within a fingertip of the tap wins over any stop underneath it.
  function tapVeh(ll) {
    if (!COARSE || !map || !ll) return false;
    const p = map.latLngToContainerPoint(ll);
    let best = null, bd = 22;
    markers.forEach((m, k) => {
      if (m.st !== "moving") return;
      const d = p.distanceTo(map.latLngToContainerPoint(m.getLatLng()));
      if (d <= bd) { bd = d; best = k; }
    });
    if (best) choose(markers.get(best).line, best);
    return !!best;
  }
  // Opens the stop closest to a tap, so neighbouring targets that overlap resolve to the nearer stop.
  // Where the finger or pointer actually landed (marker events report the marker's own position).
  function tapLL(e) {
    const o = e.originalEvent || {}, t = (o.changedTouches && o.changedTouches[0]) || o;
    return t && t.clientX != null ? map.mouseEventToLatLng(t) : e.latlng;
  }
  function tapStop(ll, px = HIT) {
    if (!map || !ll) return false;
    if (tapVeh(ll)) return true;
    const p = map.latLngToContainerPoint(ll);
    let best = null, bd = px;
    tapStops.forEach((st) => {
      const c = st.coordinate;
      if (!c || c.x == null) return;
      const d = p.distanceTo(map.latLngToContainerPoint([c.x, c.y]));
      if (d <= bd) { bd = d; best = st; }
    });
    if (best) openStop(best);
    return !!best;
  }
  function openStop(st) {
    if (!st || (!st.id && !(st.coordinate && st.coordinate.x != null))) return;
    sel = null; clearTimeout(stopT);
    stopSel = { st: { id: st.id || "", name: st.name, coordinate: st.coordinate }, deps: null, err: "", dis: null, at: 0 };
    draw(); update(); panel();
    if (lsheet && lsheet.cur() === "peek") lsheet.snap(wide() ? "full" : "half");
    loadStop();
  }
  function closeStop() { stopSel = null; clearTimeout(stopT); draw(); update(); panel(); if (lsheet) lsheet.snap("peek"); }
  async function loadStop() {
    const s = stopSel;
    if (!s) return;
    clearTimeout(stopT);
    s.busy = true;
    try {
      if (!s.st.id) s.st.id = await stopId(s.st);
      const r = await ttFetch(`api/board?ids=${encodeURIComponent(s.st.id)}&auto=0`, { cache: "no-store" });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
      if (stopSel !== s) return;
      const now = Date.now();
      const all = TT.normalize(j.stationboard).filter((d) => TT.pending(d, now)).sort((a, b) => a.expected - b.expected);
      const ORD = { train: 0, metro: 1, tram: 2, bus: 3, boat: 4, cable: 5 }, lines = new Map();
      all.forEach((d) => { const k = `${d.type}|${d.c}|${d.n}`; if (!lines.has(k)) lines.set(k, d); });
      s.lines = [...lines.values()].sort((p, q) => (ORD[p.type] ?? 9) - (ORD[q.type] ?? 9) || String(p.c).localeCompare(String(q.c)) || (parseInt(p.n, 10) || 9999) - (parseInt(q.n, 10) || 9999) || String(p.n).localeCompare(String(q.n)));
      s.deps = all.slice(0, 40);
      if (j.stops && j.stops[0] && j.stops[0].name) s.st.name = j.stops[0].name;
      Object.assign(s, { err: "", stale: !!j.stale, at: now });
    } catch (e) {
      if (stopSel !== s) return;
      s.err = String(e.message || "ERREUR").toUpperCase();
    }
    s.busy = false;
    panel();
    if (!s.err) stopInfo(s);
    stopT = setTimeout(() => { if (stopSel === s && !el.view.hidden) loadStop(); }, s.err ? 20000 : 60000);
  }
  // A stop known only by name and position (no id in the run data): the timetable stop of that name nearby.
  async function stopId(st) {
    const c = st.coordinate, r = await ttFetch(`api/nearby?x=${c.x}&y=${c.y}`), j = await r.json();
    const list = (j.stations || []).filter((x) => x.id && x.coordinate && x.coordinate.x != null);
    const d = (x) => L.latLng(c.x, c.y).distanceTo([x.coordinate.x, x.coordinate.y]);
    const hit = list.find((x) => x.name === st.name) || list.filter((x) => d(x) < 150).sort((a, b) => d(a) - d(b))[0];
    if (!hit) throw new Error("arrêt introuvable dans l'horaire");
    return hit.id;
  }
  // Disruptions come with the run details (search.ch, CFF HAFAS + SIRI-SX): one lookup per line and direction.
  async function stopInfo(s) {
    const seen = new Set(), qs = [];
    s.deps.forEach((d) => { const k = `${d.c}|${d.n}|${d.to}`, q = TT.infoQ(d); if (q && !seen.has(k) && qs.length < 6) { seen.add(k); qs.push([d, q]); } });
    if (!qs.length) { s.dis = []; s.disOk = false; panel(); return; }
    const res = await Promise.all(qs.map(([d, q]) => TT.getInfo(q).then((inf) => [d, inf], () => [d, null])));
    if (stopSel !== s) return;
    const by = new Map();
    res.forEach(([d, inf]) => ((inf && inf.disruptions) || []).forEach((x) => {
      const k = `${x.summary}|${x.duration}`, e = by.get(k) || Object.assign({ lines: new Set() }, x);
      e.lines.add(label(d)); by.set(k, e);
    }));
    s.dis = [...by.values()].sort((a, b) => b.current - a.current);
    s.disOk = res.some(([, inf]) => inf && !inf.error);
    panel();
  }
  function stopPanel(now) {
    const s = stopSel, rows = (s.deps || []).filter((d) => TT.pending(d, now)), late = rows.filter((d) => d.delay > 0);
    s.shown = rows;
    const meta = [s.deps ? `${rows.length} DÉPART${rows.length > 1 ? "S" : ""}` : "", late.length ? `${late.length} RETARD${late.length > 1 ? "S" : ""} · MAX +${Math.max(...late.map((d) => d.delay))} MIN` : s.deps && rows.length ? "AUCUN RETARD SIGNALÉ" : "",
      s.at ? `MAJ ${fmtTime.format(s.at)}` : ""].filter(Boolean).join(" · ");
    const dis = s.dis == null ? (s.deps && rows.length ? `<div class="sp-note">PERTURBATIONS · VÉRIFICATION…</div>` : "")
      : s.dis.length ? `<div class="sp-dis">${s.dis.map((x) => `<div class="dis-card${x.current ? "" : " planned"}"><b>${x.current ? "⚠ " : "PRÉVU · "}${esc(x.summary.toUpperCase())}</b><span>${esc([`LIGNE${x.lines.size > 1 ? "S" : ""} ${[...x.lines].join(", ")}`, x.reason, x.duration].filter(Boolean).join(" · "))}</span>${x.description ? `<span>${esc(x.description)}</span>` : ""}${x.consequence ? `<span>${esc(x.consequence)}</span>` : ""}</div>`).join("")}</div>`
      : `<div class="sp-note">${s.disOk ? "AUCUNE PERTURBATION SIGNALÉE SUR CES LIGNES" : "PERTURBATIONS INDISPONIBLES POUR CET ARRÊT"}</div>`;
    const list = !s.deps ? `<div class="lp-empty">${s.err ? `HORAIRE INDISPONIBLE · ${esc(s.err)}<br>NOUVEL ESSAI AUTOMATIQUE DANS 20 S` : "CHARGEMENT DES DÉPARTS…"}</div>${s.err ? `<button type="button" class="go lp-go" data-act="stop-retry">RÉESSAYER</button>` : ""}`
      : !rows.length ? `<div class="lp-empty">AUCUN DÉPART PRÉVU À CET ARRÊT</div>`
      : `<ul class="lp-lines sp-deps">${rows.map((d, i) => {
        const cd = TT.countdown(d.expected - now), lt = d.delay > 0;
        const dl = d.delay == null ? "HORAIRE" : lt ? `+${d.delay} MIN` : "À L'HEURE";
        const pf = d.platform ? ` · ${d.mode === "train" ? "VOIE" : "QUAI"} ${esc(d.platform)}${d.platformChanged ? "!" : ""}` : "";
        return `<li><button type="button" data-dep="${i}"><span class="sp-t">${fmtTime.format(d.expected)}${lt ? `<s>${fmtTime.format(d.sched)}</s>` : ""}</span>${badgeHtml(d, true)}<span class="sp-to">${esc(d.to)}<small${d.platformChanged ? ' class="chg"' : ""}>${esc((d.opLabel || TT.MODE_LABEL[d.type] || "").toUpperCase())}${pf}</small></span><span class="sp-r"><b class="cd ${cd.cls}">${cd.text}</b><i class="${lt ? (d.delay >= 5 ? "late big" : "late") : d.delay == null ? "none" : ""}">${dl}</i></span></button></li>`;
      }).join("")}</ul>`;
    el.body.innerHTML = `<div class="bs-peek"><div class="bs-head lp-top"><span class="lp-title"><span class="mi">${TT.ICONS[/,/.test(s.st.name) && !isHub(s.st) ? "bus" : "train"] || ""}</span><span class="sdest">${esc(s.st.name)}</span></span><button type="button" class="lp-x" data-act="stop-close" aria-label="Fermer l'arrêt">×</button></div>
      <div class="lp-meta">ARRÊT · PROCHAINS DÉPARTS${meta ? ` · ${esc(meta)}` : ""}${s.busy && s.deps ? " · MISE À JOUR…" : ""}${s.err && s.deps ? ` · MISE À JOUR ÉCHOUÉE` : ""}</div></div>
      ${s.lines && s.lines.length ? `<div class="sp-lines"><span>LIGNES · ${s.lines.length}</span>${s.lines.map((d) => badgeHtml(d, true)).join("")}</div>` : ""}${dis}${list}
      <div class="lp-src sp-src">TEMPS RÉEL TRANSPORT.OPENDATA.CH${s.stale ? " (CACHE)" : ""} · PERTURBATIONS SEARCH.CH (CFF HAFAS) · TOUCHEZ UN DÉPART POUR SES ARRÊTS</div>`;
    if (lsheet) lsheet.refresh();
  }

  // One history entry while a stop or trip detail is open, so back returns to the map.
  const liveClose = () => { sel = null; stopSel = null; clearTimeout(stopT); draw(); update(); panel(); if (lsheet) lsheet.snap("peek"); };
  const dayFmt = new Intl.DateTimeFormat("fr-CH", { weekday: "short" });
  const whenTxt = (t, now) => { const d = new Date(t); return `${d.toDateString() === new Date(now).toDateString() ? "" : `${dayFmt.format(d).replace(".", "").toUpperCase()} `}${fmtTime.format(d)}`; };
  function panel() {
    if (TT.layerOpen) { if (sel || stopSel) TT.layerOpen("live", liveClose); else TT.layerDone("live"); }
    const now = Date.now();
    if (stopSel) return stopPanel(now);
    if (!sel) {
      const by = new Map(), lat = new Map();
      runs.forEach((r) => { if (!r.later) return; const o = lat.get(r.line) || { r, dirs: new Set() }; o.dirs.add(r.d.to); if (r.d.expected < o.r.d.expected) o.r = r; lat.set(r.line, o); });
      runs.forEach((r) => { if (r.later) return; if (!by.has(r.line)) by.set(r.line, { r, dirs: new Set(), n: 0 }); const o = by.get(r.line); o.dirs.add(r.d.to); if (vehState(r, now).state === "moving") o.n++; });
      const ORD = { train: 0, metro: 1, tram: 2, bus: 3, boat: 4, cable: 5 };
      const ordr = (p, q) => (ORD[p.r.d.type] ?? 9) - (ORD[q.r.d.type] ?? 9) || String(p.r.d.c).localeCompare(String(q.r.d.c)) || (parseInt(p.r.d.n, 10) || 9999) - (parseInt(q.r.d.n, 10) || 9999) || String(p.r.d.n).localeCompare(String(q.r.d.n));
      const list = [...by.values()].sort(ordr), lateList = [...lat.values()].sort(ordr);
      const lateHtml = lateList.length ? `<div class="lp-hint lp-sub">SANS COURSE DANS L'HEURE · ${lateList.length} · PROCHAIN DÉPART</div><ul class="lp-lines lp-later">${lateList.map((o) => `<li><button type="button" data-line="${esc(o.r.line)}">${badgeHtml(o.r.d, true)}<span class="lp-dirs">${o.r.d.net && o.r.d.type !== "train" ? `${esc(o.r.d.net)} ` : ""}→ ${esc([...o.dirs].join(" / "))}</span><span class="lp-n">${esc(whenTxt(TT.expT(o.r.pl[0]) || o.r.d.expected, now))}</span></button></li>`).join("")}</ul>` : "";
      el.body.innerHTML = `<div class="bs-peek"><div class="bs-head lp-h">${view.mode === "overview" ? "TRAINS" : "LIGNES"} ACTIVES DANS LA ZONE · ${by.size}${loading() ? " · CHARGEMENT…" : ""}</div><div class="lp-hint">TOUCHEZ UNE LIGNE OU UN VÉHICULE · ${view.mode === "overview" ? `ZOOMEZ (${DETAIL_ZOOM}+) POUR LES BUS, TRAMS ET BATEAUX` : "DÉPLACEZ OU DÉZOOMEZ POUR UNE AUTRE ZONE"}</div></div>` +
        (by.size ? `<ul class="lp-lines">${list.slice(0, 160).map((o) => `<li><button type="button" data-line="${esc(o.r.line)}">${badgeHtml(o.r.d, true)}<span class="lp-dirs">${o.r.d.net && o.r.d.type !== "train" ? `${esc(o.r.d.net)} ` : ""}→ ${esc([...o.dirs].join(" / "))}</span><span class="lp-n">${o.n ? `${o.n} EN ROUTE` : "AU TERMINUS"}</span></button></li>`).join("")}</ul>`
          : `<div class="lp-empty">${loading() ? "CHARGEMENT…" : view.need && !view.ok ? "LA SOURCE N'A PAS RÉPONDU · NOUVEL ESSAI AUTOMATIQUE" : view.at ? (view.need ? "AUCUNE COURSE DANS L'HEURE DANS CETTE ZONE" : "AUCUNE GARE PRINCIPALE DANS CETTE ZONE · ZOOMEZ POUR TOUS LES ARRÊTS") : "CHARGEMENT…"}</div>`) + lateHtml;
      panel.lastRun = null;
      if (lsheet) lsheet.refresh();
      return;
    }
    const r = runs.find((x) => x.key === sel.run) || runs.find((x) => x.line === sel.line);
    if (!r) return;
    const v = vehState(r, now), rt = r.rt;
    const others = runs.filter((x) => x.line === sel.line);
    el.body.innerHTML = `<div class="bs-peek"><div class="bs-head lp-top"><span class="lp-title">${TT.vehicle(r.d.type)}${badgeHtml(r.d)}<span class="sdest">→ ${esc(r.d.to)}</span></span><button type="button" class="lp-x" data-act="close" aria-label="Fermer le détail">×</button></div>
      <div class="lp-meta">${esc([r.d.opLabel || TT.MODE_LABEL[r.d.type], `${r.pl[0].station.name} ${fmtTime.format(TT.expT(r.pl[0]) || r.d.expected)} → ${r.d.to}`].join(" · ").toUpperCase())}</div>
      <div class="lp-live">${esc(statusText(r, now))}</div></div>
      <div class="lp-src">POSITION ESTIMÉE · ${rt ? "HORAIRE + RETARDS SIGNALÉS" : "HORAIRE SEUL, AUCUNE DONNÉE TEMPS RÉEL"} · PAS DE GPS${r.full ? " · COURSE COMPLÈTE" : r.loading ? " · RECHERCHE DES ARRÊTS PRÉCÉDENTS…" : r.term ? " · DÉPART DU TERMINUS" : ` · LISTE DEPUIS ${esc((r.pl[0].station.name || "").toUpperCase())} (ARRÊTS PRÉCÉDENTS NON PUBLIÉS)`}</div>
      ${others.length > 1 ? `<div class="lp-runs">${others.slice(0, 12).map((x) => `<button type="button" data-run="${esc(x.key)}" aria-pressed="${x.key === r.key}">${fmtTime.format(TT.expT(x.pl[0]) || x.d.expected)} → ${esc(x.d.to)}</button>`).join("")}</div>` : ""}
      <ol class="tl">${r.pl.map((p, i) => {
        const ex = v.ex[i], past = v.state === "done" || (v.state === "moving" && i <= v.i);
        const here = v.state === "moving" && v.i === i && i < r.pl.length - 1;
        return `<li class="${past ? "past" : ""}${i === r.at && myStop(r) ? " mine" : ""}${!past && (v.state !== "moving" ? i === 0 : i === v.i + 1) ? " next" : ""}"><span class="t">${ex ? fmtTime.format(ex) : "—"}</span><i class="d" aria-hidden="true"></i><span class="n">${esc(p.station.name || "—")}${i === r.at && myStop(r) ? ` <b class="mytag">VOTRE ARRÊT</b>` : ""}</span>${typeof p.delay === "number" && p.delay > 0 ? `<span class="dl">+${p.delay}</span>` : ""}</li>${here ? `<li class="veh-here"><span class="t"></span><i class="d" aria-hidden="true"></i><span class="n">${VNAME[r.d.type] || "VÉHICULE"} ICI · ESTIMÉ</span></li>` : ""}`;
      }).join("")}</ol>
      <button type="button" class="go lp-go" data-act="sheet">ARRÊTS ET DÉTAILS →</button>`;
    if (lsheet) lsheet.refresh();
    if (panel.lastRun !== r.key) scrollHere();
    panel.lastRun = r.key;
  }

  // Bring the vehicle (or the selected stop) into view below the sheet's sticky header.
  function scrollHere() {
    const here = el.body.querySelector(".veh-here") || el.body.querySelector("li.mine") || el.body.querySelector(".tl li.next");
    const pk = el.body.querySelector(".bs-peek");
    if (!here) return;
    const top = pk ? pk.offsetHeight : 0;
    el.body.scrollTop = Math.max(0, here.offsetTop - top - (el.body.clientHeight - top) / 3);
  }

  el.panel.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.line) return choose(b.dataset.line, null);
    if (b.dataset.run) { sel.run = b.dataset.run; draw(); update(); panel(); loadFull(sel.run); return; }
    if (b.dataset.act === "close") return choose(null);
    if (b.dataset.act === "stop-close") return closeStop();
    if (b.dataset.act === "stop-retry") { stopSel.err = ""; panel(); return loadStop(); }
    if (b.dataset.dep && stopSel && stopSel.shown) { const d = stopSel.shown[+b.dataset.dep]; if (d) TT.openSheet(d); return; }
    if (b.dataset.act === "sheet") { const r = runs.find((x) => x.key === sel.run); if (r) TT.openSheet(r.d); }
  });

  async function init() {
    try { await M.loadLeaflet(); } catch {
      el.msg.textContent = "CARTE INDISPONIBLE · LA BIBLIOTHÈQUE CARTOGRAPHIQUE (LEAFLET) N'A PU ÊTRE CHARGÉE NI LOCALEMENT NI DEPUIS LES CDN · VÉRIFIEZ LA CONNEXION";
      const b = Object.assign(document.createElement("button"), { type: "button", className: "go mapretry", textContent: "RÉESSAYER" });
      b.onclick = () => { el.msg.textContent = "CHARGEMENT DE LA CARTE…"; activate(); };
      el.msg.append(b); el.msg.hidden = false;
      return;
    }
    map = L.map(el.canvas, { zoomControl: false, attributionControl: true, zoomSnap: 0.5, preferCanvas: true,
      // Lines are drawn 40% beyond the view (20% on phones) so a quick pan shows routes instead of blank edges.
      renderer: L.canvas({ padding: COARSE ? 0.2 : 0.4 }), minZoom: 7, maxBounds: L.latLngBounds(CH).pad(0.6) });
    L.control.zoom({ position: "topright" }).addTo(map);
    const Ch = L.Control.extend({ options: { position: "topright" }, onAdd() {
      const b = L.DomUtil.create("button", "leaflet-bar mapch");
      Object.assign(b, { type: "button", textContent: "CH", title: "Toute la Suisse" });
      b.setAttribute("aria-label", "Afficher toute la Suisse");
      L.DomEvent.disableClickPropagation(b);
      b.onclick = () => map.flyToBounds(CH, { duration: RM.matches ? 0 : 1.2, animate: !RM.matches });
      return b;
    } });
    new Ch().addTo(map);
    const Me = L.Control.extend({ options: { position: "topright" }, onAdd() {
      const b = L.DomUtil.create("button", "leaflet-bar mapch mapme");
      Object.assign(b, { type: "button", title: "Ma position", innerHTML: '<i aria-hidden="true"></i>' });
      b.setAttribute("aria-label", "Centrer la carte sur ma position");
      L.DomEvent.disableClickPropagation(b);
      b.onclick = () => meStart(true);
      return (meBtn = b);
    } });
    new Me().addTo(map);
    map.createPane("me").style.zIndex = 650;
    lsheet = M.sheet(el.panel, { peekDismiss: true, onDismiss: () => { if (sel || stopSel) liveClose(); } });
    map.attributionControl.setPrefix(false);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19, className: "tt-dark",
      attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>',
    }).addTo(map);
    map.fitBounds(CH);
    gRoutes = L.layerGroup().addTo(map); gStops = L.layerGroup().addTo(map); gHome = L.layerGroup().addTo(map); gVeh = L.layerGroup().addTo(map);
    map.on("click", (e) => { if (tapStop(e.latlng, HIT + 8)) return; if (sel) choose(null); else if (stopSel) closeStop(); });
    // While the map animates, leave markers alone (Leaflet moves them); reconcile once it stops.
    map.on("movestart zoomstart", () => { anim = true; clearTimeout(settleT); clearTimeout(moveT); });
    // Rapid pans: Leaflet keeps translating the drawn canvas; the layers are reconciled once the view has settled
    // for 120 ms, and zone timetables/traces are fetched after 400 ms without movement.
    map.on("moveend", () => {
      anim = false;
      if (el.view.hidden) return;
      clearTimeout(settleT);
      settleT = setTimeout(() => { if (anim || el.view.hidden) return; compute(); draw(); update(); if (!sel) panel(); }, 120);
      clearTimeout(moveT); moveT = setTimeout(() => { if (!el.view.hidden && !anim) build(); }, 400);
    });
    el.msg.hidden = true;
  }

  // ---------- Your position: blue dot, followed with watchPosition while CARTE is open ----------
  const GLAND = [46.419988, 6.269136], BLUE = "hsl(211,100%,52%)";
  let me = null, meAcc = null, meWatch = null, meBtn = null, meWant = false, meSeen = false, meWarned = false;
  const geoOk = () => "geolocation" in navigator && window.isSecureContext;
  const meFocus = (ll, zoom) => {
    const z = Math.max(map.getZoom(), zoom);
    if (RM.matches) map.setView(ll, z, { animate: false }); else map.flyTo(ll, z, { duration: 1 });
  };
  function meDraw(ll, acc) {
    if (me) { me.setLatLng(ll); meAcc.setLatLng(ll).setRadius(acc); return; }
    meAcc = L.circle(ll, { radius: acc, interactive: false, weight: 1, color: BLUE, opacity: 0.35, fillColor: BLUE, fillOpacity: 0.1 }).addTo(map);
    me = L.marker(ll, { pane: "me", interactive: false, keyboard: false,
      icon: L.divIcon({ className: "me-puck", html: '<i class="me-ring"></i><i class="me-dot"></i>', iconSize: [22, 22], iconAnchor: [11, 11] }) }).addTo(map);
  }
  function meStart(explicit) {
    if (explicit) meWant = true;
    if (!geoOk()) return meFail(null);
    if (meWatch != null) { if (explicit && me) { meWant = false; meFocus(me.getLatLng(), 15); } return; }
    meBtn.classList.add("busy");
    meWatch = navigator.geolocation.watchPosition(meFix, meErr, { enableHighAccuracy: true, maximumAge: 10000, timeout: 20000 });
  }
  function meStop() {
    if (meWatch != null) navigator.geolocation.clearWatch(meWatch);
    meWatch = null;
    if (meBtn) meBtn.classList.remove("busy");
  }
  function meFix(p) {
    const ll = L.latLng(p.coords.latitude, p.coords.longitude);
    meDraw(ll, Math.min(p.coords.accuracy || 0, 2000));
    meBtn.classList.remove("busy", "off"); meBtn.classList.add("on");
    if (meWant) { meWant = false; meFocus(ll, 15); }
    else if (!meSeen && !map.getBounds().pad(-0.1).contains(ll) && L.latLngBounds(CH).pad(0.2).contains(ll)) map.panTo(ll, { animate: !RM.matches });
    meSeen = true;
  }
  function meErr(e) {
    meBtn.classList.remove("busy");
    if (e.code === 1) { meStop(); meBtn.classList.add("off"); }
    else if (me) return; // keep the last dot through a timeout or a lost signal
    meFail(e);
  }
  // Denied / unavailable: say why; a tap on the locate button (or a map with no station yet) falls back to
  // the approximate IP position, and to Gland only if no IP provider answers with a usable position.
  async function meFail(e) {
    const why = !geoOk() ? "GÉOLOCALISATION INDISPONIBLE SUR CE NAVIGATEUR (HTTPS REQUIS)." : (TT.GEO_ERRORS[e && e.code] || "ERREUR DE GÉOLOCALISATION.");
    const fallback = meWant || fitted == null;
    if (!fallback && meWarned) return;
    meWarned = true; meWant = false;
    if (!fallback) return TT.notify(why, "warn", 9000);
    const g = await TT.ipPosition();
    const ll = g && L.latLng(g.lat, g.lon);
    if (ll && map.options.maxBounds.contains(ll)) {
      TT.notify(`${why} CARTE CENTRÉE SUR VOTRE POSITION APPROX. (IP)${g.city ? " · " + String(g.city).toUpperCase() : ""}.`, "warn", 9000);
      meFocus(ll, 13);
    } else {
      TT.notify(`${why} ${ll ? "POSITION IP HORS SUISSE" : "POSITION IP INDISPONIBLE"} — CARTE CENTRÉE SUR GLAND (PAR DÉFAUT).`, "warn", 9000);
      meFocus(L.latLng(GLAND), 14);
    }
  }

  // Centre on the selected station the first time and whenever it changes.
  function center() {
    const st = (TT.state.stops || []).find((x) => x.coordinate && x.coordinate.x != null);
    if (!st || !TT.state.station || fitted === TT.state.station.id) return false;
    fitted = TT.state.station.id;
    sel = null;
    map.setView([st.coordinate.x, st.coordinate.y], wide() ? 13 : 13.5, { animate: false });
    return true;
  }
  async function activate() {
    if (!map) await init();
    if (!map) return;
    map.invalidateSize();
    el.name.textContent = TT.state.station ? TT.state.station.name : "—";
    center();
    meSeen = false; meStart(false);
    panel();
    build();
    clearInterval(tick);
    let n = 0;
    tick = setInterval(() => { if (anim) return; update(); if (++n % 5 === 0 && (sel || stopSel)) panel(); if (n % 30 === 0) build(); }, RM.matches ? 5000 : 1000);
  }
  function deactivate() { clearInterval(tick); tick = 0; meStop(); }

  document.addEventListener("tt:theme", () => { if (map) { draw(); update(); } });
  document.addEventListener("tt:view", (e) => (e.detail === "map" ? activate() : deactivate()));
  document.addEventListener("tt:board", () => {
    if (el.view.hidden) return;
    if (TT.state.station && fitted !== TT.state.station.id) return activate();
  });
  window.TTLive = { get map() { return map; } };
  if (document.body.dataset.view === "map") activate();
})();
