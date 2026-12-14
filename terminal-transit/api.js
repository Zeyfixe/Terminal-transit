/* Terminal Transit — client-side data layer.
   Implements the former /api/* endpoints in the browser against public CORS APIs:
   transport.opendata.ch (timetable), Overpass (OpenStreetMap bus/tram line itineraries),
   router.project-osrm.org + routing.openstreetmap.de (road/foot geometry) brouter.de and routing.openrailrouting.org (rail geometry). */
(() => {
  "use strict";
  const API = "https://transport.opendata.ch/v1";
  const BOARD_TTL = 15, STALE_MAX = 900, SEARCH_TTL = 3600, LIMIT = 40, NEARBY_RADIUS_M = 350;
  // Request every mode explicitly so no operator/line is ever filtered upstream.
  const ALL_MODES = ["train", "bus", "tramway", "ship", "cableway"];
  const LOCAL_MODES = ["bus", "tramway", "ship", "cableway"];
  // Rail station + the bus stops around it (mirrors the presets in app.js).
  const HUB_GROUPS = [
    ["8501031", "8570030", "8581935", "8594161"], // Gland: gare, gare nord, gare sud, Mont Blanc sud (TPN 817)
    ["8581927", "8583432"], // Gland Eikenøtt: Borgeaud, Communet
    ["8501030", "8570000", "8501227"], // Nyon: gare, Nyon gare (bus), Nyon (lac)
    ["8501008", "8587057"], // Genève Cornavin
    ["8501120", "8592050"], // Lausanne
  ];
  const HUBS = {};
  HUB_GROUPS.forEach((g) => g.forEach((i) => { HUBS[i] = g; }));
  // TPN 817 (811 until Dec 2026) towards Nyon boards at Gland, gare nord. When the open-data
  // timetable starts a run at Gland, Mont Blanc sud instead, its departure from `stop` is
  // estimated as the `via` departure minus `lead_s` and flagged as estimated.
  const THROUGH_RUNS = [
    { operator: "TPN", number: "817", stop: "8570030", stop_name: "Gland, gare nord",
      stop_xy: { x: 46.420087, y: 6.268902 },
      via: "8594161", via_name: "Gland, Mont Blanc sud", lead_s: 180 },
  ];
  const THROUGH_DEDUP_S = 480;

  const FIELDS = [
    "station/id", "station/name", "station/coordinate",
    "stationboard/category", "stationboard/number", "stationboard/operator", "stationboard/to", "stationboard/capacity2nd",
    "stationboard/stop/departureTimestamp", "stationboard/stop/delay",
    "stationboard/stop/platform", "stationboard/stop/prognosis/platform",
    "stationboard/stop/prognosis/departure", "stationboard/stop/prognosis/capacity2nd",
    "stationboard/passList/station/id", "stationboard/passList/station/name", "stationboard/passList/station/coordinate",
    "stationboard/passList/arrivalTimestamp", "stationboard/passList/departureTimestamp",
    "stationboard/passList/delay", "stationboard/passList/platform",
    "stationboard/passList/prognosis/arrival", "stationboard/passList/prognosis/departure",
  ];
  const CONN_FIELDS = [
    "from/name", "from/coordinate", "to/name",
    "connections/duration", "connections/transfers", "connections/products",
    "connections/from/departureTimestamp", "connections/from/delay", "connections/from/platform", "connections/from/prognosis",
    "connections/to/arrivalTimestamp", "connections/to/delay", "connections/to/platform", "connections/to/prognosis",
    "connections/sections/walk",
    "connections/sections/journey/category", "connections/sections/journey/number",
    "connections/sections/journey/operator", "connections/sections/journey/to", "connections/sections/journey/capacity2nd",
    "connections/sections/departure/station/id", "connections/sections/departure/station/name", "connections/sections/departure/station/coordinate",
    "connections/sections/departure/departureTimestamp",
    "connections/sections/departure/delay", "connections/sections/departure/platform",
    "connections/sections/departure/prognosis",
    "connections/sections/arrival/station/id", "connections/sections/arrival/station/name", "connections/sections/arrival/station/coordinate",
    "connections/sections/arrival/arrivalTimestamp",
    "connections/sections/journey/passList/station/name", "connections/sections/journey/passList/station/coordinate",
    "connections/sections/journey/passList/arrivalTimestamp", "connections/sections/journey/passList/departureTimestamp",
    "connections/sections/journey/passList/delay",
    "connections/sections/arrival/delay", "connections/sections/arrival/platform",
    "connections/sections/arrival/prognosis",
  ];

  const nowS = () => Date.now() / 1000;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const enc = (pairs) => { const p = new URLSearchParams(); pairs.forEach(([k, v]) => p.append(k, v)); return p.toString(); };
  const modeQ = (modes) => modes.map((t) => ["transportations[]", t]);
  const fieldQ = (fs) => fs.map((f) => ["fields[]", f]);

  class HttpError extends Error {
    constructor(status, msg) { super(msg); this.status = status; }
  }

  async function getJSON(url, timeout = 12000) {
    let last;
    for (let attempt = 0; attempt < 2; attempt++) {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), timeout);
      try {
        const r = await fetch(url, { signal: ctrl.signal });
        const body = await r.json().catch(() => null);
        if (r.ok && body) return body;
        const msg = (body && body.errors && body.errors[0] && body.errors[0].message) || `HTTP ${r.status}`;
        last = new HttpError(r.status, msg);
        if (r.status < 500 && r.status !== 429) throw last;
      } catch (e) {
        if (e instanceof HttpError && e.status < 500 && e.status !== 429) throw e;
        last = e.name === "AbortError" ? new Error("timeout") : e;
      } finally {
        clearTimeout(t);
      }
      await sleep(400 * (attempt + 1));
    }
    throw last;
  }

  // In-memory TTL cache with stale fallback; `persist` also keeps entries in localStorage.
  const mem = new Map();
  const inflight = new Map();
  const LS = "tt.c:";
  // Stored traces keep their coordinates as 1e-5° integer deltas ("4621020,614240;12,-5;…"), about 3x smaller than
  // JSON arrays: the 5 MB of localStorage then holds the routes of several cities instead of evicting the first one.
  const pack = (e) => {
    const c = e.v && e.v.coords;
    if (!Array.isArray(c) || !c.length) return JSON.stringify(e);
    let pa = 0, po = 0;
    const z = c.map(([a, o]) => { const A = Math.round(a * 1e5), O = Math.round(o * 1e5), d = `${A - pa},${O - po}`; pa = A; po = O; return d; }).join(";");
    return JSON.stringify({ t: e.t, v: Object.assign({}, e.v, { coords: undefined, z }) });
  };
  const unpack = (s) => {
    const e = JSON.parse(s);
    if (e && e.v && typeof e.v.z === "string") {
      let a = 0, o = 0;
      e.v.coords = e.v.z.split(";").map((d) => { const [x, y] = d.split(","); a += +x; o += +y; return [a / 1e5, o / 1e5]; });
      delete e.v.z;
    }
    return e;
  };
  function cached(key, ttl, fn, persist = false) {
    let hit = mem.get(key);
    if (!hit && persist) {
      try { const s = localStorage.getItem(LS + key); if (s) { hit = unpack(s); mem.set(key, hit); } } catch {}
    }
    const now = nowS();
    if (hit && now - hit.t < ttl) return Promise.resolve([hit.v, false]);
    if (inflight.has(key)) return inflight.get(key);
    const p = (async () => {
      try {
        const v = await fn();
        const e = { t: nowS(), v };
        mem.set(key, e);
        if (persist) store(LS + key, pack(e));
        return [v, false];
      } catch (err) {
        if (hit && now - hit.t < STALE_MAX) return [hit.v, true];
        throw err;
      } finally {
        inflight.delete(key);
      }
    })();
    inflight.set(key, p);
    return p;
  }
  // localStorage holds ~5 MB: when it is full, the oldest persisted entries are dropped and the write retried once.
  function store(k, s) {
    try { localStorage.setItem(k, s); return; } catch {}
    try {
      const old = [];
      for (let i = 0; i < localStorage.length; i++) {
        const x = localStorage.key(i);
        if (!x || !x.startsWith(LS) || x === k) continue;
        let t = 0;
        try { t = JSON.parse(localStorage.getItem(x)).t || 0; } catch {}
        old.push([t, x]);
      }
      old.sort((a, b) => a[0] - b[0]);
      let freed = 0;
      for (const [, x] of old) {
        freed += (localStorage.getItem(x) || "").length;
        localStorage.removeItem(x);
        if (freed > 2 * s.length + 200000) break;
      }
      localStorage.setItem(k, s);
    } catch {}
  }
  // purge expired persistent entries (shapes 7 d, companion stops 1 d)
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith(LS)) continue;
      const e = JSON.parse(localStorage.getItem(k) || "null");
      if (!e || nowS() - e.t > 7 * 86400) localStorage.removeItem(k);
    }
  } catch {}

  function dist(a, b) {
    const r = Math.PI / 180;
    const lat1 = a.x * r, lon1 = a.y * r, lat2 = b.x * r, lon2 = b.y * r;
    const h = Math.sin((lat2 - lat1) / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin((lon2 - lon1) / 2) ** 2;
    return 12742000 * Math.asin(Math.sqrt(h));
  }

  // ---------- departures ----------
  const fetchBoard = (sid) => cached(`board:${sid}`, BOARD_TTL,
    () => getJSON(`${API}/stationboard?${enc([["id", sid], ["limit", String(LIMIT)], ...modeQ(ALL_MODES), ...fieldQ(FIELDS)])}`));

  // The default board drops a departure as soon as its *scheduled* minute starts, even when it
  // is delayed. A look-back board recovers runs whose real (prognosis/delay) departure is still ahead.
  const LOOKBACK_S = 3600;
  const fetchRecent = (sid) => cached(`recent:${sid}`, 30,
    () => getJSON(`${API}/stationboard?${enc([["id", sid], ["datetime", zdt(nowS() - LOOKBACK_S)], ["limit", "80"], ...modeQ(ALL_MODES), ...fieldQ(FIELDS)])}`));
  const expTs = (d) => {
    const st = d.stop || {};
    const p = st.prognosis && st.prognosis.departure ? Date.parse(String(st.prognosis.departure).replace(/([+-]\d\d)(\d\d)$/, "$1:$2")) / 1000 : NaN;
    if (p > 0) return p;
    return (st.departureTimestamp || 0) + (typeof st.delay === "number" ? st.delay * 60 : 0);
  };

  // Bus/tram stops serving the same interchange, e.g. "Rolle" -> "Rolle, gare nord", "Bern" -> "Bern, Bahnhof".
  async function companionStops(station) {
    const coord = station.coordinate || {};
    if (coord.x == null) return [];
    const base = station.name.split(",")[0].trim().toLowerCase();
    const [val] = await cached(`nearby2:${station.id}`, 86400, async () => {
      const d = await getJSON(`${API}/locations?${enc([["x", coord.x], ["y", coord.y], ["type", "station"]])}`);
      const out = [];
      for (const s of d.stations || []) {
        if (!s.id || s.id === station.id) continue;
        const n = (s.name || "").toLowerCase();
        if (!(n === base || (n.startsWith(base + ",") && /gare|bahnhof|bhf|stazione/.test(n)))) continue;
        if (s.coordinate && dist(coord, s.coordinate) <= NEARBY_RADIUS_M) out.push(s.id);
      }
      return out.slice(0, 3);
    }, true);
    return val;
  }

  const realFromStop = (list, ts) => list.some((t) => Math.abs(t - ts) <= THROUGH_DEDUP_S);
  const depTs = (d) => (d.stop || {}).departureTimestamp || 0;

  function applyThroughRunsBoard(stopIds, deps) {
    let out = deps.slice();
    for (const r of THROUGH_RUNS) {
      if (!stopIds.has(r.stop) || !stopIds.has(r.via)) continue;
      const real = deps.filter((d) => d.number === r.number && d.stopName === r.stop_name).map(depTs);
      for (const d of deps) {
        if (!(d.number === r.number && d.operator === r.operator && d.stopName === r.via_name && d.to !== r.stop_name)) continue;
        const st = d.stop || {};
        const ts = st.departureTimestamp || 0;
        const est = ts - r.lead_s;
        if (realFromStop(real, est)) continue;
        const prog = Object.assign({}, st.prognosis || {});
        delete prog.platform;
        if (prog.departure && st.delay != null) prog.departure = null;
        const nst = Object.assign({}, st, { departureTimestamp: est, platform: null, prognosis: prog });
        const pl = (d.passList || []).filter((x) => (x.station || {}).name !== r.stop_name);
        const nd = Object.assign({}, d, {
          stop: nst, stopName: r.stop_name, estimated: { via: r.via_name, viaTs: ts },
          passList: [{ station: { name: r.stop_name, coordinate: r.stop_xy }, arrivalTimestamp: null,
            departureTimestamp: est, delay: nst.delay, platform: null, estimated: true }].concat(pl),
        });
        out = out.filter((x) => x !== d);
        out.push(nd);
      }
    }
    return out.sort((a, b) => depTs(a) - depTs(b));
  }

  // Earlier departures (PLUS TÔT): the timetable from `from` (epoch s) up to now, paged. Past runs carry a
  // delay/prognosis only where the source still publishes one; otherwise they are scheduled times only.
  const fetchPast = (sid, dt) => cached(`past:${sid}:${dt}`, 120,
    () => getJSON(`${API}/stationboard?${enc([["id", sid], ["datetime", dt], ["limit", "80"], ...modeQ(ALL_MODES), ...fieldQ(FIELDS)])}`, 15000));
  async function pastDeps(sid, from) {
    const out = [], now = nowS();
    let t = from;
    for (let i = 0; i < 5; i++) {
      const list = ((await fetchPast(sid, zdt(t)))[0].stationboard) || [];
      list.forEach((d) => { const ts = depTs(d); if (ts >= from && ts < now) out.push(d); });
      const last = Math.max(0, ...list.map(depTs));
      if (list.length < 2 || last >= now || last <= t) break;
      t = last;
    }
    return out;
  }

  // Later departures (PLUS TARD): the timetable from `start` (epoch s) up to `until`, paged. `start` is fixed by
  // the client (end of the live board when the user first asked) so the pages stay cached between refreshes.
  // Returns the time actually covered, which is short of `until` when the page budget runs out.
  const LATER_PAGES = 6;
  const fetchLater = (sid, dt) => cached(`later:${sid}:${dt}`, 300,
    () => getJSON(`${API}/stationboard?${enc([["id", sid], ["datetime", dt], ["limit", "80"], ...modeQ(ALL_MODES), ...fieldQ(FIELDS)])}`, 15000));
  async function laterDeps(sid, start, until) {
    const out = [];
    let t = Math.max(start, Math.floor(nowS() / 900) * 900);
    for (let i = 0; i < LATER_PAGES && t <= until; i++) {
      const list = ((await fetchLater(sid, zdt(t)))[0].stationboard) || [];
      // Runs after `until` are kept: an estimated boarding time (THROUGH_RUNS) can fall before it. The client cuts at `until`.
      out.push(...list);
      const last = Math.max(0, ...list.map(depTs));
      // A page ending in the minute of `until` may be cut inside that minute: read on from it.
      if (list.length < 2 || last > until) return { deps: out, covered: until };
      if (last <= t) break;
      t = last;
    }
    return { deps: out, covered: Math.min(t, until) };
  }

  // transport.opendata.ch always leaves prognosis.platform empty. Current platforms come from the SBB OJP 2.0 API
  // (EstimatedQuay, needs window.TT_OJP_KEY from config.js) and otherwise from search.ch, which marks a changed
  // platform with "!" (show_trackchanges). Train departures are matched on scheduled minute and line or train number
  // (OJP) or on category, line or train number and scheduled minute (search.ch).
  const SEARCH_CH = "https://timetable.search.ch/api/stationboard.json";
  const OJP = "https://api.opentransportdata.swiss/ojp20", OJP_TTL = 60;
  const NOT_RAIL = /^(B|BUS|NFB|EXB|KB|NB|EV|T|TRAM|NFT|BAT|BAV|FAE|FUN|PB|GB|SL|ASC)$/i;
  const zMin = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Zurich", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
  const minute = (t) => zMin.format(t).replace(",", "");
  const unz = (v) => String(v || "").replace(/^0+(?=.)/, "");
  // "IC 1", "ic1" and "IC-1" compare equal; a train number keeps its digits only ("IC 00708" -> "708").
  function trainKey(v) { return String(v || "").toUpperCase().replace(/[^A-Z0-9]/g, ""); }
  function trainNum(v) { return unz(String(v || "").replace(/\D/g, "")); }
  const pfNums = (p) => String(p).split("/").map((x) => (x.match(/\d+/) || [x])[0]);
  const fetchTracks = (sid) => cached(`tracks:${sid}`, BOARD_TTL, () => getJSON(`${SEARCH_CH}?${enc([["stop", sid], ["limit", "80"],
    ["show_tracks", "1"], ["show_trackchanges", "1"], ["transportation_types", "train"]])}`, 5000));
  let ojpOff = 0;
  const xmlText = (el, tag) => { const n = el && el.getElementsByTagNameNS("*", tag)[0]; return n ? n.textContent.trim() : ""; };
  async function fetchOjp(sid, at) {
    const key = window.TT_OJP_KEY;
    if (!key || Date.now() < ojpOff) throw new Error("OJP unavailable");
    const ts = new Date().toISOString(), from = new Date((at || Date.now()) - 300000).toISOString();
    const body = `<?xml version="1.0" encoding="UTF-8"?><OJP xmlns="http://www.vdv.de/ojp" xmlns:siri="http://www.siri.org.uk/siri" version="2.0"><OJPRequest><siri:ServiceRequest><siri:RequestTimestamp>${ts}</siri:RequestTimestamp><siri:RequestorRef>terminal-transit</siri:RequestorRef><OJPStopEventRequest><siri:RequestTimestamp>${ts}</siri:RequestTimestamp><Location><PlaceRef><siri:StopPointRef>${sid}</siri:StopPointRef></PlaceRef><DepArrTime>${from}</DepArrTime></Location><Params><NumberOfResults>100</NumberOfResults><StopEventType>departure</StopEventType><IncludeRealtimeData>true</IncludeRealtimeData></Params></OJPStopEventRequest></siri:ServiceRequest></OJPRequest></OJP>`;
    const ctrl = new AbortController(), t = setTimeout(() => ctrl.abort(), 6000);
    try {
      const r = await fetch(OJP, { method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/xml" }, body, signal: ctrl.signal });
      if (!r.ok) {
        if ([401, 403, 429].includes(r.status)) ojpOff = Date.now() + 120000;
        throw new HttpError(r.status, `OJP HTTP ${r.status}`);
      }
      const doc = new DOMParser().parseFromString(await r.text(), "application/xml");
      if (doc.querySelector("parsererror")) throw new Error("OJP XML malformed");
      const out = [];
      for (const ev of doc.getElementsByTagNameNS("*", "StopEvent")) {
        const c = ev.getElementsByTagNameNS("*", "ThisCall")[0];
        const planned = xmlText(c, "PlannedQuay"), est = xmlText(c, "EstimatedQuay");
        const at = xmlText(c && c.getElementsByTagNameNS("*", "ServiceDeparture")[0], "TimetabledTime");
        if (planned && est && at) out.push({ min: minute(new Date(at)), planned, est, name: trainKey(xmlText(ev, "PublishedServiceName")), num: trainNum(xmlText(ev, "TrainNumber")) });
      }
      return out;
    } finally {
      clearTimeout(t);
    }
  }
  // `timed`: look each stop up from its earliest listed departure (itinerary legs) instead of from now.
  async function trackChanges(deps, timed) {
    const sids = [...new Set(deps.filter((d) => d.stop && d.stop.platform && !NOT_RAIL.test(d.category || "")).map((d) => d.stopId))];
    if (!sids.length) return deps;
    const quays = new Map(), moved = new Map();
    await Promise.all(sids.map(async (sid) => {
      try {
        const t0 = timed ? Math.min(...deps.filter((d) => d.stopId === sid).map((d) => d.stop.departureTimestamp)) : 0;
        const [m] = await cached(timed ? `ojp2:${sid}:${Math.floor(t0 / 600)}` : `ojp2:${sid}`, OJP_TTL, () => fetchOjp(sid, t0 * 1000));
        for (const q of m) { const k = `${sid}|${q.min}`; quays.set(k, (quays.get(k) || []).concat(q)); }
        return;
      } catch {}
      const [d] = await fetchTracks(sid).catch(() => [{}]);
      (d.connections || []).forEach((c) => {
        const t = String(c.track || "");
        if (!t.includes("!") || !c.time) return;
        const at = `${sid}|${String(c["*G"] || "").toUpperCase()}|`, min = `|${String(c.time).slice(0, 16)}`;
        [c["*L"], c["*Z"]].filter(Boolean).forEach((x) => moved.set(at + unz(x) + min, t.replace(/!/g, "")));
      });
    }));
    if (!quays.size && !moved.size) return deps;
    return deps.map((d) => {
      const st = d.stop || {};
      if (!st.departureTimestamp || !st.platform) return d;
      const min = minute(st.departureTimestamp * 1000);
      // The same train is found by line ("R4") or train number; transport.opendata.ch may already list the new platform as planned.
      const cat = String(d.category || "").toUpperCase(), num = unz(d.number), here = quays.get(`${d.stopId}|${min}`) || [];
      const names = [trainKey(cat + num), trainKey(d.number)], digits = trainNum(d.number);
      let hit = here.filter(function (q) { return (q.name && names.indexOf(q.name) >= 0) || (digits && q.num === digits); });
      if (hit.length > 1) hit = hit.filter((q) => q.planned === st.platform || q.est === st.platform);
      if (!hit.length) hit = here.filter((q) => q.planned === st.platform);
      const q = hit.length === 1 ? hit[0] : null;
      // "43/44" -> "43" or "5" -> "5E-H" only narrows the planned platform: shown as the platform, not as a change.
      if (q && pfNums(q.planned).includes(pfNums(q.est)[0])) return Object.assign({}, d, { stop: Object.assign({}, st, { platform: q.est }) });
      if (q) return Object.assign({}, d, { stop: Object.assign({}, st, { platform: q.planned, prognosis: Object.assign({}, st.prognosis, { platform: q.est }) }) });
      const pf = moved.get(`${d.stopId}|${String(d.category || "").toUpperCase()}|${unz(d.number)}|${min}`);
      return pf ? Object.assign({}, d, { stop: Object.assign({}, st, { prognosis: Object.assign({}, st.prognosis, { platform: pf }) }) }) : d;
    });
  }

  async function board(ids, auto, from = 0, later = 0, until = 0) {
    const safe = (p) => p.then((v) => v, () => null);
    let recent = ids.map((i) => safe(fetchRecent(i)));
    let results = await Promise.all(ids.map((i) => safe(fetchBoard(i))));
    const primary = results.find((r) => r && r[0]);
    if (auto && primary && primary[0].station) {
      let extra = [];
      try { extra = (await companionStops(primary[0].station)).filter((i) => !ids.includes(i)); } catch {}
      if (extra.length) {
        ids = ids.concat(extra);
        recent = recent.concat(extra.map((i) => safe(fetchRecent(i))));
        results = results.concat(await Promise.all(extra.map((i) => safe(fetchBoard(i)))));
      }
    }
    recent = await Promise.all(recent);
    const past = from ? await Promise.all(ids.map((i) => pastDeps(i, from).catch(() => []))) : [];
    // A stop whose live board already reaches `until` needs no extra page; one that ends before `later` is paged from its own end.
    const liveEnd = (r) => Math.max(0, ...((r && r[0].stationboard) || []).map(depTs));
    const ahead = until ? await Promise.all(ids.map((i, n) => !results[n] || liveEnd(results[n]) >= until
      ? { deps: [], covered: until }
      : laterDeps(i, Math.min(later, liveEnd(results[n]) || later), until).catch(() => ({ deps: [], covered: 0, failed: true })))) : [];
    const now = nowS();
    const stops = [], errors = [], seen = new Set();
    let deps = [], stale = false;
    ids.forEach((sid, n) => {
      const res = results[n];
      if (!res) { errors.push(sid); return; }
      const [data, wasStale] = res;
      stale = stale || wasStale;
      const st = data.station || {};
      stops.push({ id: st.id || sid, name: st.name || "", coordinate: st.coordinate });
      const back = ((recent[n] && recent[n][0].stationboard) || []).filter((d) => expTs(d) >= now);
      for (const d of (data.stationboard || []).concat(back, past[n] || [], (ahead[n] || {}).deps || [])) {
        const key = JSON.stringify([d.category, d.number, d.to, depTs(d)]);
        if (seen.has(key)) continue;
        seen.add(key);
        deps.push(Object.assign({}, d, { stopName: st.name || "", stopId: st.id || sid }));
      }
    });
    if (!stops.length) throw new Error("upstream unavailable");
    deps = applyThroughRunsBoard(new Set(stops.map((s) => s.id)), deps);
    try { deps = await trackChanges(deps); } catch {}
    const out = { stops, stationboard: deps, stale, errors, generated: Math.floor(nowS()) };
    // `until`: how far the merged board is complete for every stop (0 = a later page failed, retry).
    if (until) out.until = ahead.some((a) => a.failed) ? 0 : Math.floor(Math.min(until, ...ahead.map((a) => a.covered)));
    return out;
  }

  // ---------- full trip (from the origin terminus) ----------
  // The stationboard only lists stops from the queried stop onwards. To get the stops before
  // it, find where this line's runs in the other direction end (= likely origin terminus),
  // query that terminus' board shortly before and pick the run that passes our stop at `ts`.
  const zdt = (ts) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Zurich", year: "numeric",
      month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(new Date(ts * 1000)).map((x) => [x.type, x.value]));
    return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
  };
  // Run details from search.ch (CFF HAFAS + SIRI-SX): dining car, 2nd-class forecast, track, disruptions.
  const SC = "https://timetable.search.ch/api";
  async function info(q) {
    const g = (k) => String(q.get(k) || "").slice(0, 120);
    const from = g("from"), to = g("to"), alt = g("alt"), num = g("num"), dest = g("dest"), ts = Number(g("ts"));
    if (!from || !to || !(ts > 0)) return { status: 400, body: { error: "from, to and ts required" } };
    const key = zdt(ts);
    const date = `${key.slice(5, 7)}/${key.slice(8, 10)}/${key.slice(0, 4)}`;
    const term = (l) => (typeof l.terminal === "string" ? l.terminal : (l.terminal || {}).name) || "";
    const same = (l) => String(l.departure).slice(0, 16) === key;
    // Querying to the terminus returns disruptions for the whole run; the next stop is the fallback.
    let leg = null;
    for (const dst of [to, alt].filter(Boolean)) {
      const [r] = await cached(`info:${from}:${dst}:${key}`, 120, () => getJSON(`${SC}/route.json?${enc([["from", from], ["to", dst],
        ["date", date], ["time", key.slice(11)], ["num", "4"], ["lang", "fr"], ["show_delays", "1"], ["show_trackchanges", "1"]])}`, 12000));
      const legs = (r.connections || []).map((c) => (c.legs || [])[0]).filter((l) => l && l.departure);
      leg = legs.find((l) => same(l) && (l["*Z"] === num || l["*L"] === num || l.line === num || term(l) === dest)) || null;
      if (leg) break;
    }
    if (!leg) return { status: 200, body: { found: false } };
    const now = nowS();
    const inside = (p) => Array.isArray(p) && p.some((x) => Array.isArray(x) && x[0] <= now && now <= x[1]);
    const disruptions = Object.values(leg.disruptions || {}).filter((x) => x && typeof x === "object")
      .filter((x) => !(x.periods && x.periods.publication) || inside(x.periods.publication))
      .map((x) => {
        const t = (x.texts && (x.texts.M || x.texts.L || x.texts.S)) || {};
        const v = (k) => String(t[k] || "").trim();
        return { id: String(x.id || v("summary")), summary: v("summary"), reason: v("reason"), duration: v("duration"),
          description: v("description"), consequence: v("consequence"), recommendation: v("recommendation"),
          current: !(x.periods && x.periods.validity) || inside(x.periods.validity) };
      })
      .filter((x) => x.summary)
      .sort((a, b) => b.current - a.current);
    const attrs = Object.entries(leg.attributes || {}).map(([k, v]) => ({ code: k.split("_").pop(), label: String(v) }));
    const occ = String(leg.occupancy || "");
    return { status: 200, body: { found: true, restaurant: attrs.some((a) => a.code === "WR"), attrs,
      occ2: /^[1-3][1-3]$/.test(occ) ? Number(occ[1]) : null, track: leg.track || null, disruptions } };
  }

  const fetchBoardAt = (sid, dt) => cached(`boardat:${sid}:${dt}`, 20,
    () => getJSON(`${API}/stationboard?${enc([["id", sid], ["datetime", dt], ["limit", "80"], ...modeQ(ALL_MODES), ...fieldQ(FIELDS)])}`, 15000));

  async function trip(q) {
    const g = (k) => (q.get(k) || "").slice(0, 120);
    const sid = g("sid"), sname = g("sname"), num = g("num"), cat = g("cat"), op = g("op"), to = g("to"), ts = +g("ts");
    if (!/^\d+$/.test(sid) || !ts) return { status: 400, body: { error: "sid and ts required" } };
    const same = (d) => (d.number || "") === num && (d.category || "") === cat && (d.operator || "") === op;
    const atStop = (p) => (p.station || {}).id === sid || (sname && (p.station || {}).name === sname);
    const [home] = await fetchBoard(sid);
    const cands = new Map();
    for (const d of home.stationboard || []) {
      if (!same(d) || d.to === to || cands.has(d.to)) continue;
      const pl = (d.passList || []).filter((p) => p.station);
      const z = pl[pl.length - 1];
      if (!z || !z.station.id || z.station.id === sid) continue;
      const dur = (z.arrivalTimestamp || z.departureTimestamp || 0) - (pl[0].departureTimestamp || 0);
      cands.set(d.to, { id: z.station.id, name: d.to, dur: dur > 0 && dur < 6 * 3600 ? dur : 3600 });
    }
    // A terminus that is part of a station area (e.g. Gland) may publish the run from a sibling stop.
    const list = [], seenId = new Set([sid]);
    for (const c of [...cands.values()].slice(0, 3)) {
      for (const id of [c.id].concat(HUBS[c.id] || [])) {
        if (seenId.has(id) || list.length >= 6) continue;
        seenId.add(id);
        list.push(Object.assign({}, c, { id }));
      }
    }
    let endsHere = false;
    // The run passing our stop at `ts`, as listed on stop `id`'s board from `dt`.
    const runFrom = async (id, dt, name) => {
      const [b] = await fetchBoardAt(id, dt);
      for (const d of b.stationboard || []) {
        if (!same(d)) continue;
        if (d.to === sname || (HUBS[sid] || []).some((h) => (d.passList || []).slice(-1).some((p) => (p.station || {}).id === h))) endsHere = true;
        if (d.to !== to) continue;
        const pl = (d.passList || []).filter((p) => p.station);
        const at = pl.findIndex((p) => atStop(p) && Math.abs((p.departureTimestamp || p.arrivalTimestamp || 0) - ts) <= 60);
        if (at > 0) return { origin: (b.station || {}).name || name, passList: pl, at };
      }
      return null;
    };
    const found = await Promise.all(list.map((c) => runFrom(c.id, zdt(ts - c.dur - 900), c.name).catch(() => null)));
    let hit = found.filter(Boolean).sort((a, b) => b.at - a.at)[0];
    // Fallback: over a longer window (search.ch board, ~3 h back), runs of this line in the other
    // direction end at the likely origin terminus; their stop times give the travel time from there.
    const n0 = (s) => String(s || "").replace(/^0+/, "");
    const lt = (x) => Date.parse(String(x).replace(" ", "T") + "Z") / 1000;
    const viaReverse = async () => {
      const key = zdt(ts - 3 * 3600);
      const date = `${key.slice(5, 7)}/${key.slice(8, 10)}/${key.slice(0, 4)}`;
      const [sb] = await cached(`revb:${sid}:${key.slice(0, 13)}`, 600, () => getJSON(`${SC}/stationboard.json?${enc([["stop", sid],
        ["date", date], ["time", key.slice(11)], ["limit", "300"], ["show_subsequent_stops", "1"]])}`, 15000));
      // Candidates: each reverse terminus, plus stops near the end of the closest reverse run
      // (a run may start short of the terminus, e.g. at Genève instead of Genève-Aéroport).
      const seen = new Set(list.map((c) => c.id)), cands = [];
      const add = (id, name, t, mid = false) => {
        const dur = lt(t) - lt(ref);
        if (!id || seen.has(String(id)) || String(id) === sid || name === to || name === sname) return;
        seen.add(String(id));
        cands.push({ id: String(id), name, mid, dur: dur > 0 && dur < 8 * 3600 ? dur : 3600 });
      };
      let ref = null, near = null;
      for (const c of sb.connections || []) {
        const t = c.terminal || {}, ss = c.subsequent_stops || [];
        if ((c["*G"] || "") !== cat || ![c["*L"], c.line, c["*Z"]].some((v) => v && n0(v) === n0(num)) || !ss.length) continue;
        if (t.name === to) continue;
        ref = c.time;
        const z = ss[ss.length - 1];
        add(t.id, t.name, z.arr || z.dep);
        if (!near || Math.abs(lt(c.time) - lt(zdt(ts))) < Math.abs(lt(near.time) - lt(zdt(ts)))) near = c;
        if (cands.length >= 3) break;
      }
      if (near) {
        const ss = near.subsequent_stops;
        ref = near.time;
        [ss.length - 2, ss.length - 3, Math.floor(ss.length / 2)].filter((i) => i > 0).forEach((i) => add(ss[i].id, ss[i].name, ss[i].arr || ss[i].dep, true));
      }
      const res = await Promise.all(cands.map((c) => runFrom(c.id, zdt(ts - c.dur - 900), c.name).then((r) => r && Object.assign(r, { mid: c.mid })).catch(() => null)));
      return res.filter(Boolean).sort((x, y) => y.at - x.at)[0] || null;
    };
    if (!hit) { try { hit = await viaReverse(); } catch { /* keep the list from our stop onwards */ } }
    // No earlier stops found, but runs of this line terminate here: the selected run starts here.
    return { status: 200, body: hit ? Object.assign({ found: true }, hit)
      : { found: false, startsHere: endsHere, tried: [...new Set(list.map((c) => c.name))] } };
  }

  // ---------- connections ----------
  function applyThroughRunsConns(conns, origin) {
    for (const r of THROUGH_RUNS) {
      if (!(HUBS[r.stop] || []).includes(origin) || origin === r.via) continue;
      const real = [];
      for (const c of conns) {
        for (const x of c.sections || []) {
          const j = x.journey || {}, dep = x.departure || {};
          if (j.number === r.number && (dep.station || {}).name === r.stop_name) real.push(dep.departureTimestamp || 0);
        }
      }
      const out = [], seen = new Set();
      for (const c of conns) {
        const secs = c.sections || [];
        const i = secs.findIndex((x) => x.journey);
        if (i < 0) { out.push(c); continue; }
        const leg = secs[i], j = leg.journey || {}, dep = leg.departure || {};
        if (!(j.operator === r.operator && j.number === r.number && (dep.station || {}).name === r.via_name
          && j.to !== r.stop_name && secs.slice(0, i).every((x) => !x.journey))) { out.push(c); continue; }
        const ts = dep.departureTimestamp || 0;
        const est = ts - r.lead_s;
        if (realFromStop(real, est)) continue; // same bus, already listed from `stop`
        const k = `${ts}|${(c.to || {}).arrivalTimestamp}`;
        if (seen.has(k)) continue;
        seen.add(k);
        const ndep = { station: { name: r.stop_name, coordinate: r.stop_xy }, departureTimestamp: est,
          delay: dep.delay, platform: null, prognosis: null };
        const nleg = Object.assign({}, leg, { departure: ndep, estimated: { via: r.via_name, viaTs: ts } });
        if (j.passList) nleg.journey = Object.assign({}, j, { passList: [{ station: ndep.station, departureTimestamp: est }].concat(j.passList) });
        const nc = Object.assign({}, c, { sections: [nleg].concat(secs.slice(i + 1)) });
        nc.from = Object.assign({}, c.from || {}, { departureTimestamp: est, platform: null, prognosis: null });
        const dur = ((c.to || {}).arrivalTimestamp || 0) - est;
        const pad = (v) => String(v).padStart(2, "0");
        if (dur > 0) nc.duration = `00d${pad(Math.floor(dur / 3600))}:${pad(Math.floor(dur % 3600 / 60))}:00`;
        nc.estimated = true;
        out.push(nc);
      }
      conns = out;
    }
    return conns;
  }

  async function connections(q) {
    const p = (k, n = 80) => (q.get(k) || "").trim().slice(0, n);
    const frm = p("from"), to = p("to");
    if (!frm || !to) return { status: 400, body: { error: "from and to required" } };
    const base = [["from", frm], ["to", to], ["limit", String(Math.min(6, Math.max(1, parseInt(p("limit", 2), 10) || 5)))]];
    const date = p("date", 10), tm = p("time", 5), arrival = p("isArrivalTime", 1) === "1";
    if (date) base.push(["date", date]);
    if (tm) base.push(["time", tm]);
    if (arrival) base.push(["isArrivalTime", "1"]);
    const bucket = tm ? "" : Math.floor(nowS() / 60);
    const fetchC = (modes, tag, origin) => {
      const qq = origin ? [["from", origin]].concat(base.slice(1)) : base;
      const url = `${API}/connections?${enc(qq.concat(modeQ(modes), fieldQ(CONN_FIELDS)))}`;
      return cached(`conn:${tag}:${origin || ""}:${JSON.stringify(base)}:${bucket}`, 20, () => getJSON(url, 15000));
    };
    // Fastest-first ranking hides slower bus routes (e.g. Gland -> Nyon by TPN 817): merge an
    // all-modes query with a bus/tram/boat-only query, and from a hub stop also search from the
    // hub's other stops (some lines leave a hub from another of its stops in the published data).
    const alts = arrival ? [] : (HUBS[frm] || []).filter((i) => i !== frm);
    const jobs = [fetchC(ALL_MODES, "all"), fetchC(LOCAL_MODES, "local")].concat(alts.map((i) => fetchC(LOCAL_MODES, "hub", i)));
    const settled = await Promise.allSettled(jobs);
    let merged = [], stale = false;
    const seen = new Set(), errs = [], meta = {};
    const legKey = (c) => {
      const first = (c.sections || []).find((x) => x.journey) || {};
      const j = first.journey || {};
      return JSON.stringify([j.category, j.number, (first.departure || {}).departureTimestamp, (c.to || {}).arrivalTimestamp]);
    };
    settled.forEach((s, n) => {
      const isAlt = n >= 2;
      if (s.status !== "fulfilled") { errs.push(s.reason); return; }
      const [data, wasStale] = s.value;
      stale = stale || wasStale;
      if (!isAlt) { if (!meta.from) meta.from = data.from; if (!meta.to) meta.to = data.to; }
      for (const c0 of data.connections || []) {
        const k = legKey(c0);
        if (seen.has(k)) continue;
        seen.add(k);
        merged.push(Object.assign({}, c0, isAlt ? { _alt: true } : {}));
      }
    });
    if (errs.length >= 2 && !merged.length) {
      const e = errs[0];
      return { status: e instanceof HttpError && e.status < 500 ? 400 : 502, body: { error: e.message || String(e) } };
    }
    const originXY = (meta.from || {}).coordinate || {};
    merged = applyThroughRunsConns(merged, frm);
    const now = nowS(), keep = [];
    for (const c of merged) {
      const isAlt = !!c._alt;
      delete c._alt;
      const secs = c.sections || [];
      if (isAlt && secs.length && !secs[0].journey) continue; // alternate-stop result that starts by walking
      const dep = ((secs[0] || {}).departure || {}).station || {};
      const xy = dep.coordinate || {};
      if (originXY.x != null && xy.x != null) {
        const m = dist(originXY, xy);
        if (m > 80) {
          c.originOffset = { name: dep.name || "", m: Math.round(m / 10) * 10 };
          // walking at ~75 m/min, a departure from another stop sooner than this is unreachable
          const ts = (c.from || {}).departureTimestamp || 0;
          if (isAlt && !tm && ts < now + m / 75 * 60) continue;
        }
      }
      keep.push(c);
    }
    merged = keep;
    if (arrival && settled[0].status === "fulfilled") {
      // Arrive-by: the bus-only query reaches further back in time; keep the all-modes window.
      const arr = (settled[0].value[0].connections || []).map((c) => (c.to || {}).arrivalTimestamp || 0).filter(Boolean);
      const floor = arr.length ? Math.min(...arr) : 0;
      merged = merged.filter((c) => ((c.to || {}).arrivalTimestamp || 0) >= floor);
    }
    merged.sort((a, b) => ((a.from || {}).departureTimestamp || 0) - ((b.from || {}).departureTimestamp || 0)
      || ((a.to || {}).arrivalTimestamp || 0) - ((b.to || {}).arrivalTimestamp || 0));
    try {
      // Current platforms for train legs leaving within 3 h (at most 8 stations per search).
      const legs = [], sids = new Set();
      merged.forEach((c) => (c.sections || []).forEach((s) => {
        const d = s.departure || {}, id = (d.station || {}).id;
        if (!s.journey || !id || !d.platform || !d.departureTimestamp || d.departureTimestamp > now + 10800) return;
        if (!sids.has(id) && sids.size >= 8) return;
        sids.add(id);
        legs.push(s);
      }));
      const fixed = await trackChanges(legs.map((s) => ({ stopId: s.departure.station.id, stop: s.departure, category: s.journey.category, number: s.journey.number })), true);
      fixed.forEach((d, i) => { legs[i].departure = d.stop; });
    } catch {}
    return { status: 200, body: { connections: merged, from: meta.from, to: meta.to, stale } };
  }

  // ---------- route geometry ----------
  const OSRM = { road: "https://router.project-osrm.org/route/v1/driving/",
    foot: "https://routing.openstreetmap.de/routed-foot/route/v1/foot/" };
  const BROUTER = "https://brouter.de/brouter", ORR = "https://routing.openrailrouting.org/route";
  const thin = (pts, n = 40) => {
    if (pts.length <= n) return pts;
    const step = (pts.length - 1) / (n - 1);
    return Array.from({ length: n }, (_, i) => pts[Math.round(i * step)]);
  };
  // Bus/tram lines: the line's own itinerary as mapped in OpenStreetMap (PTv2 route relations, kept in
  // sync with the operators' timetables by the Swiss OSM community). Swiss Overpass instance first.
  const OVERPASS = ["https://overpass.osm.ch/api/interpreter", "https://overpass-api.de/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter"];
  const OSM_ROUTES = { bus: "bus|trolleybus|minibus|share_taxi|coach", tram: "tram|light_rail",
    train: "train|light_rail|subway|monorail|funicular|railway" };
  const REF_RE = /^[\p{L}\d][\p{L}\d .+\/-]{0,9}$/u;
  let opBusy = 0;
  const opWait = [];
  async function overpass(query) {
    if (opBusy >= 2) await new Promise((r) => opWait.push(r));
    opBusy++;
    try {
      let last;
      for (const ep of OVERPASS) {
        try {
          const d = await getJSON(`${ep}?data=${encodeURIComponent(query)}`, 20000);
          if (Array.isArray(d.elements)) return d;
        } catch (e) { last = e; }
      }
      throw last || new Error("overpass");
    } finally {
      opBusy--;
      const next = opWait.shift();
      if (next) next();
    }
  }
  const mdist = (a, b) => Math.hypot((b[0] - a[0]) * 111320, (b[1] - a[1]) * 111320 * Math.cos(a[0] * Math.PI / 180));
  // Chain a relation's ways (in member order) into one polyline; roundabouts are walked from entry to exit.
  function relLine(rel) {
    const ways = (rel.members || []).filter((m) => m.type === "way" && /^(|forward|backward)$/.test(m.role) && m.geometry && m.geometry.length > 1)
      .map((m) => m.geometry.map((g) => [+g.lat.toFixed(6), +g.lon.toFixed(6)]));
    const key = (p) => `${p[0]},${p[1]}`, ring = (w) => w.length > 3 && key(w[0]) === key(w[w.length - 1]);
    const line = [], gaps = [];
    ways.forEach((w, i) => {
      const nxt = ways[i + 1], nk = nxt && new Set(ring(nxt) ? nxt.map(key) : [key(nxt[0]), key(nxt[nxt.length - 1])]);
      const joins = (p) => !!nk && nk.has(key(p));
      if (!line.length) { line.push(...(!ring(w) && joins(w[0]) && !joins(w[w.length - 1]) ? w.slice().reverse() : w)); return; }
      const e = line[line.length - 1], end = key(e);
      if (ring(w)) {
        const loop = w.slice(0, -1), k = loop.findIndex((p) => key(p) === end);
        if (k >= 0) {
          for (let s = 1; s <= loop.length; s++) { const p = loop[(k + s) % loop.length]; line.push(p); if (joins(p)) break; }
          return;
        }
      }
      if (key(w[0]) === end) line.push(...w.slice(1));
      else if (key(w[w.length - 1]) === end) line.push(...w.slice(0, -1).reverse());
      else {
        const seg = mdist(e, w[0]) <= mdist(e, w[w.length - 1]) ? w : w.slice().reverse();
        if (mdist(e, seg[0]) > 40) gaps.push(line.length);
        line.push(...seg);
      }
    });
    return { c: line, gaps };
  }
  // Project the run's stops, in travel order, onto a mapped line; null unless it serves every stop.
  function fitLine(rl, pts, tol = 90) {
    const line = rl.c, k = Math.cos(pts[0][0] * Math.PI / 180) * 111320, xy = (p) => [p[1] * k, p[0] * 111320];
    const L = line.map(xy), cum = [0];
    for (let i = 1; i < L.length; i++) cum.push(cum[i - 1] + Math.hypot(L[i][0] - L[i - 1][0], L[i][1] - L[i - 1][1]));
    const proj = (q, i) => {
      const a = L[i], b = L[i + 1], dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
      const t = l2 ? Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / l2)) : 0;
      return { i, t, d: Math.hypot(q[0] - a[0] - t * dx, q[1] - a[1] - t * dy), at: cum[i] + t * Math.sqrt(l2) };
    };
    // Terminus poles often sit in a bus station off the mapped way; one stop in ~7 may be mapped off-route.
    const hits = [], last = pts.length - 1, maxSkip = Math.max(1, Math.floor(pts.length * 0.15));
    let from = 0, prevAt = 0, prevPt = null, cost = 0, skipped = 0;
    const skips = [];
    for (let s = 0; s < pts.length; s++) {
      const q = xy(pts[s]), lim = s === 0 || s === last ? Math.max(250, 2 * tol) : tol;
      let best = null;
      for (let i = from; i < L.length - 1; i++) {
        // Keep the first pass near an intermediate stop (loop lines); the terminus takes the closest point
        // on the rest of the route, which may first run past it on a one-way loop (817 at Gland, gare nord).
        if (best && s !== last && cum[i] - best.at > 300) break;
        const h = proj(q, i);
        if (h.at >= prevAt && h.d <= lim && (!best || h.d < best.d)) best = h;
      }
      if (!best && s > 0 && s < last && ++skipped <= maxSkip) { cost += tol; skips.push(s); continue; }
      if (!best || (prevPt && best.at - prevAt > 3 * mdist(prevPt, pts[s]) + 1500)) return null;
      cost += best.d; best.s = s; hits.push(best); prevAt = best.at; prevPt = pts[s]; from = best.i;
    }
    const a = hits[0], z = hits[hits.length - 1];
    if (z.at - a.at < 1 || rl.gaps.some((g) => g > a.i && g <= z.i)) return null;
    const pt = (h) => { const p = line[h.i], q = line[h.i + 1]; return [+(p[0] + (q[0] - p[0]) * h.t).toFixed(6), +(p[1] + (q[1] - p[1]) * h.t).toFixed(6)]; };
    hits.forEach((h) => { h.p = pt(h); h.k = h.i - a.i; });
    return { coords: [pt(a), ...line.slice(a.i + 1, z.i + 1), pt(z)], cost: cost / pts.length, m: z.at - a.at, hits, skips };
  }
  // A timetable stop far from the mapped way is a detour missing from the relation (e.g. a village loop):
  // route just that stretch through the stop. Poles within ~300 m are left on the mapped way.
  async function addDetours(f, pts) {
    const far = f.skips.filter((s) => f.coords.every((c) => mdist(c, pts[s]) > 300));
    if (!far.length) return f;
    let coords = f.coords;
    const spans = [];
    far.forEach((s) => {
      const p = f.hits.filter((h) => h.s < s).pop(), n = f.hits.find((h) => h.s > s), o = spans[spans.length - 1];
      if (o && o.p === p) o.stops.push(pts[s]); else spans.push({ p, n, stops: [pts[s]] });
    });
    for (const { p, n, stops } of spans.reverse()) {
      const wp = [p.p, ...stops, n.p];
      const d = await getJSON(`${OSRM.road}${wp.map((q) => `${q[1]},${q[0]}`).join(";")}?overview=full&geometries=geojson`, 20000);
      if (d.code !== "Ok") throw new Error(d.code || "osrm");
      const r = d.routes[0].geometry.coordinates.map((c) => [+c[1].toFixed(6), +c[0].toFixed(6)]);
      coords = [...coords.slice(0, p.k + 1), ...r, ...coords.slice(n.k + 1)];
    }
    return { ...f, coords, m: coords.slice(1).reduce((m, q, i) => m + mdist(coords[i], q), 0) };
  }
  // A mapped route that stops short of a terminus pole (bus station bays, turning loops) is extended along
  // the street to it, so every trace runs terminus to terminus; implausible detours are not added.
  async function extendEnds(f, pts) {
    let coords = f.coords;
    const leg = async (a, b) => {
      const gap = mdist(a, b);
      if (gap <= 60) return null;
      const d = await getJSON(`${OSRM.road}${a[1]},${a[0]};${b[1]},${b[0]}?overview=full&geometries=geojson`, 20000);
      return d.code === "Ok" && d.routes[0].distance <= 3 * gap + 300 ? d.routes[0].geometry.coordinates.map((c) => [+c[1].toFixed(6), +c[0].toFixed(6)]) : null;
    };
    const head = await leg(pts[0], coords[0]), tail = await leg(coords[coords.length - 1], pts[pts.length - 1]);
    if (!head && !tail) return f;
    coords = [...(head ? head.slice(0, -1) : []), ...coords, ...(tail ? tail.slice(1) : [])];
    return { ...f, coords, m: coords.slice(1).reduce((m, q, i) => m + mdist(coords[i], q), 0) };
  }
  async function osmShape(kind, ref, pts) {
    const b = pts.reduce((o, [la, lo]) => [Math.min(o[0], la), Math.min(o[1], lo), Math.max(o[2], la), Math.max(o[3], lo)], [90, 180, -90, -180]);
    // Long-distance trains span the country: their relations are too heavy to fetch, BRouter handles them.
    if (kind === "train" && b[2] - b[0] + b[3] - b[1] > 0.9) return null;
    const bb = [Math.floor(b[0] * 20) / 20, Math.floor(b[1] * 20) / 20, Math.ceil(b[2] * 20) / 20, Math.ceil(b[3] * 20) / 20].map((v) => v.toFixed(2));
    // Train refs are tagged "R55" or "IR 15": accept both spellings.
    const tm = kind === "train" && /^([A-Za-z]+) ?(\d[\dA-Za-z]*)$/.exec(ref);
    const rf = tm ? `["ref"~"^${tm[1]} ?${tm[2]}$"]` : `["ref"="${ref}"]`;
    const q = `[out:json][timeout:20];rel["type"="route"]["route"~"^(${OSM_ROUTES[kind]})$"]${rf}(${bb.join(",")});out geom;`;
    const [lines] = await cached(`osmrel:${kind}:${ref}:${bb.join(",")}`, 7 * 86400, async () => (await overpass(q)).elements.map(relLine).filter((l) => l.c.length > 1));
    let best = null;
    lines.forEach((l) => { const f = fitLine(l, pts, kind === "train" ? 150 : 90); if (f && (!best || f.cost < best.cost)) best = f; });
    if (best && kind !== "train") {
      try { best = await addDetours(best, pts); } catch { /* keep the mapped way */ }
      try { best = await extendEnds(best, pts); } catch { /* keep the mapped way */ }
    }
    return best && { coords: best.coords, source: "osm-route", m: Math.round(best.m) };
  }

  // brouter.de refuses about half of the requests when busy (HTTP 403 "retry later", whatever the pace): at most
  // 2 at a time; once refused, it is skipped for 20 s and rail lines go to OpenRailRouting instead of fanning out
  // into chunk requests. Answers are kept per request for this visit.
  let brBusy = 0, brHold = 0;
  const brWait = [], brMem = new Map();
  const refused = (e) => e instanceof HttpError && (e.status === 403 || e.status === 429);
  async function brouter(wp) {
    const url = `${BROUTER}?lonlats=${wp.map(([la, lo]) => `${lo},${la}`).join("|")}&profile=rail&alternativeidx=0&format=geojson`;
    if (brMem.has(url)) return brMem.get(url);
    if (Date.now() < brHold) throw new HttpError(429, "brouter busy");
    if (brBusy >= 2) await new Promise((r) => brWait.push(r));
    brBusy++;
    try {
      const c = (await getJSON(url, 25000)).features[0].geometry.coordinates;
      if (brMem.size > 300) brMem.delete(brMem.keys().next().value);
      brMem.set(url, c);
      return c;
    } catch (e) {
      if (refused(e)) brHold = Date.now() + 20000;
      throw e;
    } finally {
      brBusy--;
      const next = brWait.shift();
      if (next) next();
    }
  }
  // OpenRailRouting (GraphHopper on OSM rail tracks, all gauges): rail geometry when BRouter refuses or fails.
  async function orrLine(wp) {
    const d = await getJSON(`${ORR}?${wp.map(([la, lo]) => `point=${la},${lo}`).join("&")}&profile=all_tracks&points_encoded=false&instructions=false`, 20000);
    const c = d.paths && d.paths[0] && d.paths[0].points && d.paths[0].points.coordinates;
    if (!c || c.length < 2) throw new Error("openrailrouting");
    return c;
  }
  // One stop off the routable network (e.g. an underground platform snapped to another line) fails the
  // whole request: retry in chunks, then stop by stop, and bridge only the pairs that still fail.
  async function brouterLine(wp) {
    try { return await brouter(wp); } catch (e) { if (refused(e) || wp.length < 3) throw e; }
    const out = [];
    let ok = 0, gaps = 0;
    const add = (c) => out.push(...(out.length ? c.slice(1) : c));
    for (let i = 0; i < wp.length - 1; i += 5) {
      const ch = wp.slice(i, i + 6);
      try { add(await brouter(ch)); ok++; continue; } catch (e) { if (refused(e)) throw e; }
      for (let j = 0; j < ch.length - 1; j++) {
        try { add(await brouter([ch[j], ch[j + 1]])); ok++; } catch (e) { if (refused(e)) throw e; add([[ch[j][1], ch[j][0]], [ch[j + 1][1], ch[j + 1][0]]]); gaps++; }
      }
    }
    if (!ok) throw new Error("brouter");
    out.gaps = gaps;
    return out;
  }

  async function routeShape(mode, pts, kind, ref) {
    let retry = false;
    if (ref && OSM_ROUTES[kind]) {
      try { const r = await osmShape(kind, ref, pts); if (r) return r; } catch { retry = true; }
    }
    const wp = thin(pts);
    let coords, source;
    if (mode === "rail") {
      try { coords = await brouterLine(wp); source = "brouter-rail"; } catch { coords = await orrLine(wp); source = "orr-rail"; }
    } else {
      const url = `${OSRM[mode]}${wp.map(([la, lo]) => `${lo},${la}`).join(";")}?overview=full&geometries=geojson`;
      const d = await getJSON(url, 20000);
      if (d.code !== "Ok") throw new Error(d.code || "osrm");
      coords = d.routes[0].geometry.coordinates;
      source = "osrm-" + (mode === "foot" ? "foot" : "driving");
    }
    const line = coords.map((c) => [+c[1].toFixed(6), +c[0].toFixed(6)]);
    const len = (arr) => arr.slice(1).reduce((s, b, i) => s + dist({ x: arr[i][0], y: arr[i][1] }, { x: b[0], y: b[1] }), 0);
    const direct = len(pts), length = len(line), gaps = coords.gaps || 0;
    // reject implausible detours (e.g. a snap to the wrong network)
    if (line.length < 2 || (direct > 0 && length > 3 * direct + 2000)) throw new Error("implausible geometry");
    const out = { coords: line, source, m: Math.round(length) };
    if (gaps) out.gaps = gaps;
    if (retry) out.retry = true;
    return out;
  }

  function shapeReq(q) {
    const mode = q.get("mode") || "road";
    const k = q.get("kind"), kind = OSM_ROUTES[k] && (k === "train" ? mode === "rail" : mode === "road") ? k : "", ref = (q.get("ref") || "").trim();
    const lineRef = kind && REF_RE.test(ref) ? ref : "";
    const pts = (q.get("pts") || "").split(";").filter(Boolean).map((pair) => pair.split(",").map((v) => +(+v).toFixed(5)));
    if (!["road", "rail", "foot"].includes(mode) || pts.length < 2 || pts.length > 80
      || pts.some((p) => p.length !== 2 || p.some((v) => !Number.isFinite(v)))) return null;
    return { mode, kind, lineRef, pts, key: `shape5:${mode}:${lineRef ? `${kind}:${lineRef}:` : ""}${pts.join(";")}` };
  }
  const SHAPE_TTL = 7 * 86400;
  // Stored coordinates are rounded to 1e-5° (~1 m): same drawn route, about a third less storage.
  const compact = (d) => (d && Array.isArray(d.coords) ? Object.assign({}, d, { coords: d.coords.map((c) => [+(+c[0]).toFixed(5), +(+c[1]).toFixed(5)]) }) : d);
  async function shape(q) {
    const r = shapeReq(q);
    if (!r) return { status: 400, body: { error: "mode and 2-80 pts required" } };
    try {
      const [data] = await cached(r.key, SHAPE_TTL, async () => compact(await routeShape(r.mode, r.pts, r.kind, r.lineRef)), true);
      // Overpass was unreachable: keep the router shape for this visit only, retry the line itinerary next time.
      if (data.retry) { mem.delete(r.key); try { localStorage.removeItem(LS + r.key); } catch {} }
      return { status: 200, body: data };
    } catch (e) {
      return { status: 200, body: { coords: r.pts, source: "straight", error: String(e.message || e) } };
    }
  }
  // Synchronous lookup of a shape already stored (memory or localStorage), no network: the map draws known
  // routes as soon as a run is listed, instead of after every timetable of the zone has loaded.
  window.ttShapePeek = (path) => {
    const r = shapeReq(new URL(path, location.href).searchParams);
    if (!r) return null;
    let hit = mem.get(r.key);
    if (!hit) try { const s = localStorage.getItem(LS + r.key); if (s) { hit = unpack(s); mem.set(r.key, hit); } } catch {}
    return hit && hit.v && !hit.v.retry && nowS() - hit.t < SHAPE_TTL ? hit.v : null;
  };

  // ---------- stations ----------
  async function search(q) {
    const s = (q.get("q") || "").trim().slice(0, 80);
    if (s.length < 2) return { status: 200, body: { stations: [] } };
    const [data] = await cached(`search:${s.toLowerCase()}`, SEARCH_TTL,
      () => getJSON(`${API}/locations?${enc([["query", s], ["type", "station"]])}`, 8000));
    return { status: 200, body: { stations: (data.stations || []).filter((x) => x.id).slice(0, 10) } };
  }

  async function nearby(q) {
    const x = parseFloat(q.get("x")), y = parseFloat(q.get("y"));
    if (!Number.isFinite(x) || !Number.isFinite(y)) return { status: 400, body: { error: "x and y required" } };
    if (!(x >= 45.0 && x <= 48.5 && y >= 5.0 && y <= 11.5)) return { status: 200, body: { stations: [], outside: true } };
    const [data] = await cached(`nearby-xy:${x.toFixed(4)},${y.toFixed(4)}`, 300,
      () => getJSON(`${API}/locations?${enc([["x", x.toFixed(6)], ["y", y.toFixed(6)]])}`, 10000));
    return { status: 200, body: { stations: (data.stations || []).filter((s) => s.id).slice(0, 10) } };
  }

  // CARTE area mode: one stop's departures from 15 min ago (so vehicles between stops are covered),
  // with the journey id so the same run seen at several stops can be merged.
  const AREA_FIELDS = FIELDS.concat(["stationboard/name"]);
  async function areaBoard(q) {
    const sid = (q.get("id") || "").trim();
    if (!/^\d+$/.test(sid)) return { status: 400, body: { error: "id required" } };
    const train = q.get("modes") === "train", lim = Math.min(40, Math.max(10, parseInt(q.get("limit"), 10) || 40));
    const slot = Math.floor(nowS() / 60) * 60;
    const [data, stale] = await cached(`area:${sid}:${train ? "t" : "a"}${lim}:${slot}`, 60,
      () => getJSON(`${API}/stationboard?${enc([["id", sid], ["datetime", zdt(slot - 900)], ["limit", String(lim)], ...modeQ(train ? ["train"] : ALL_MODES), ...fieldQ(AREA_FIELDS)])}`, 15000));
    const st = data.station || {};
    return { status: 200, body: { station: { id: st.id || sid, name: st.name || "", coordinate: st.coordinate }, stale,
      stationboard: (data.stationboard || []).map((d) => Object.assign({}, d, { stopName: st.name || "", stopId: st.id || sid })) } };
  }

  async function route(name, q) {
    try {
      if (name === "board") {
        const ids = (q.get("ids") || "").split(",").filter((i) => /^\d+$/.test(i.trim())).slice(0, 6);
        if (!ids.length) return { status: 400, body: { error: "ids required" } };
        const from = Math.floor(+q.get("from") || 0), now = nowS();
        const until = Math.floor(+q.get("until") || 0), later = Math.floor(+q.get("later") || 0);
        const fwd = until > now && until < now + 26 * 3600 && later > now - 26 * 3600 && later < until;
        return { status: 200, body: await board(ids, q.get("auto") === "1", from > now - 6 * 3600 && from < now ? from : 0,
          fwd ? later : 0, fwd ? until : 0) };
      }
      if (name === "search") return await search(q);
      if (name === "connections") return await connections(q);
      if (name === "shape") return await shape(q);
      if (name === "nearby") return await nearby(q);
      if (name === "areaboard") return await areaBoard(q);
      if (name === "trip") return await trip(q);
      if (name === "info") return await info(q);
      return { status: 404, body: { error: "not found" } };
    } catch (e) {
      return { status: 502, body: { error: String((e && e.message) || e) } };
    }
  }

  // Drop-in replacement for fetch("api/<endpoint>?…"): resolves to a real Response.
  window.ttFetch = async (path, opts = {}) => {
    const u = new URL(path, location.href);
    const name = u.pathname.split("/api/").pop();
    const work = route(name, u.searchParams);
    const sig = opts.signal;
    const res = await (sig ? Promise.race([work, new Promise((_, rej) => {
      const abort = () => rej(new DOMException("Aborted", "AbortError"));
      if (sig.aborted) abort(); else sig.addEventListener("abort", abort, { once: true });
    })]) : work);
    return new Response(JSON.stringify(res.body), { status: res.status, headers: { "Content-Type": "application/json" } });
  };
})();
