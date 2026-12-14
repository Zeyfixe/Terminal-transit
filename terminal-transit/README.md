# Terminal Transit

Surgical Swiss public transport dashboard. 100% client-side static app (HTML/CSS/JS, no build, no backend). `api.js` calls the public CORS APIs directly from the browser: transport.opendata.ch (timetable), OSRM (road/foot geometry) and BRouter (rail geometry). It keeps a 15 s board cache in memory (stale data served for up to 15 min if the API fails) and caches route shapes in localStorage for 7 days.

On a first visit (no station in the URL `#<id>` and none picked before) the board opens at the stop nearest to the visitor: browser geolocation if allowed (8 s), otherwise the approximate city from the IP address (get.geojs.io, then ipwho.is). The header shows `AUTOUR DE MOI · <CITY> · <distance>` or `POSITION APPROX. (IP) · <CITY> · <distance>`. If both fail, or the position is more than 30 km from any Swiss stop, it falls back to Bern and says so. Stations picked from the search are remembered per browser (`tt.pick`); located stations are not.

Each board merges the train station with its bus/tram stops (a few station groups are hard-wired; searched stations auto-include `<Name>, gare…` stops within 350 m), so trains, CarPostal, TUG and TPN buses appear together. Filter with TOUS / TRAINS / BUS / TRAMS · MÉTRO / BATEAUX (keys A/T/B/M/L); the LIGNES strip lists every line on the merged board with its next departure and filters to one line on click. The Gland group also includes Gland, Mont Blanc sud (8594161), the main Gland stop of TPN 811.

All upstream stationboard and connections requests explicitly enable every mode (`transportations[]=train,bus,tramway,ship,cableway`); nothing is filtered by operator or line (CFF/SBB, Léman Express L1–L7, TPG, TL, TPN, TUG, CarPostal, CGN…).

Below the board, ↓ PLUS TARD extends the list by one hour per press (timetable pages from `stationboard?datetime=`, up to 24 h ahead or 400 rows, whichever comes first); ↑ PLUS TÔT above it lists departures already gone (30 min steps, up to 3 h). MAINTENANT returns to the live board.

## Itinéraire

Press `I` (or the ITINÉRAIRE tab) for the journey planner: Départ/Arrivée with autocomplete, swap, and MA POSITION (nearest stop via geolocation) as Départ. Results come from `/v1/connections` (20 s cache, `api.js`), which merges an all-modes query with a bus/tram/boat-only query, because the default fastest-first ranking hides bus routes (e.g. Gland → Nyon by TPN 811); filter with TOUTES / AVEC TRAIN / BUS · TRAM · BATEAU and show departure/arrival, duration, correspondances, lines and voie; expand a row for each leg (line, direction, voie/quai, delay, platform change, walks, transfer times). Refreshes every 30 s. `D` returns to departures.

Run: serve the folder with any static file server, e.g. `python3 -m http.server 8080`. See `DEPLOY.md`.

Keys: `A/T/B` mode · `G` autour de moi (nearest stop via browser geolocation) · `/` search · `R` refresh. Auto-refresh every 30 s.

Note: transport.opendata.ch has no stop named "Eikenøtt"; the group merges the nearest stops, `Gland, Borgeaud` (8581927) and `Gland, Communet` (8583432).

## TPN 817 at Gland, gare nord (estimated departures)

TPN 817 (numbered 811 until the December 2026 timetable) runs Gland – Nyon. The open-data timetable now publishes its runs towards Nyon from `Gland, gare nord` (8570030) at :34, then `Gland, Mont Blanc sud` (8594161) at :37. If a run is published only from Mont Blanc sud, `api.js` (`THROUGH_RUNS`) adds it to gare nord at the Mont Blanc sud time minus 3 min, marked `~` / HEURE ESTIMÉE in both Départs and Itinéraire; runs already published from gare nord are not duplicated. Planner searches from a hub stop also query the other stops of the hub (`HUB_GROUPS`).

## Route map

Expanded journeys have VOIR LE TRAJET SUR LA CARTE: a Leaflet map (vendored in `vendor/leaflet`, OpenStreetMap tiles darkened with CSS) with straight lines between the stops of each leg. transport.opendata.ch has no vehicle positions, so the marker is either an animated preview or, during the trip, a position interpolated from timetable times plus reported delays — labelled as such, never as GPS.

## Changelog

### 2026-12-14

- **TPN 811 → 817.** The Gland – Nyon line is numbered 817 since the December 2026 timetable. `THROUGH_RUNS` in `api.js` now targets 817: when a run towards Nyon is published only from `Gland, Mont Blanc sud`, it is added to `Gland, gare nord` 3 minutes earlier (previously 5), marked `~` / HEURE ESTIMÉE. Runs already published from gare nord are not duplicated, in Départs or in Itinéraire.
- **`[BUS-EV]` badge.** Rail-replacement buses show a compact amber monospace `[BUS-EV]` badge instead of the bus pictogram and BUS label, with the caption BUS DE REMPLACEMENT. A row qualifies when its category is `EV`, or when it is a bus whose line, operator or destination contains "Ersatz" or "Remplacement" (case and accents ignored). Ordinary buses and trains are unchanged. On mobile the badge is narrower so that it stays on one line with a line number of up to 3 digits.
- **Platform changes.** Wherever a platform has changed, the planned platform is struck through and the current one is shown in an inverted monochrome block: board rows, the departure sheet, itinerary rows and itinerary leg details. Itinerary legs now receive current platforms from the same OJP / search.ch lookup as the board (departure platform of train legs leaving within 3 hours, at most 8 stations per search). The VOIE MODIFIÉE labels and the alert bar stay amber.
- **OJP hardening.** An OJP answer that is not well-formed XML (`parsererror`) now counts as an OJP failure, so the existing silent fallback to search.ch and the scheduled platform applies. Train matching ignores case, spaces and punctuation in category + number ("IC 1", "ic1", "IC-1") and leading zeros in train numbers; the match on stop and scheduled minute and the rule that drops ambiguous matches are unchanged.
