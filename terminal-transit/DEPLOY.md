# Deploying Terminal Transit (static)

Terminal Transit is a fully client-side static site: no server code, no build step, no API keys.

## Files to publish (site root)
    index.html  style.css  theme-light.css  theme-carpostal.css
    api.js  app.js  trip.js  map.js  live.js  vendor/leaflet/*

Upload these files unchanged to any static host (Poke site, Netlify, Vercel static, GitHub Pages, S3, Cloudflare Pages…). All paths are relative, so a sub-path works too.

## External services called from the browser (all send `Access-Control-Allow-Origin: *`)
| Purpose | Endpoint |
|---|---|
| Timetable, stations, connections, 2nd-class occupancy | https://transport.opendata.ch/v1/ |
| Dining car, train attributes, disruptions | https://timetable.search.ch/api/route.json (rate-limited per visitor IP) |
| Bus/tram road geometry | https://router.project-osrm.org (public OSRM demo) |
| Walking geometry | https://routing.openstreetmap.de/routed-foot |
| Rail geometry | https://brouter.de (profile `rail`) |
| Approximate city from the IP address (first visit, when geolocation is unavailable) | https://get.geojs.io, https://ipwho.is |
| Map tiles | https://tile.openstreetmap.org |
| Font | Google Fonts (JetBrains Mono); falls back to system monospace |

## Requirements
- HTTPS is required for "Autour de moi" / "Ma position" (browser geolocation).
- If the host sets a Content-Security-Policy, allow the domains above in `connect-src`, `img-src` (tiles) and `style-src`/`font-src` (Google Fonts).

## Local test
    python3 -m http.server 8080   # then open http://localhost:8080

## Permanent free hosting (no build step; publish directory = repo root)
- **Netlify Drop:** sign in, open https://app.netlify.com/drop and drag the unzipped folder in.
- **Cloudflare Pages:** create a project, connect the GitHub repo (or upload the folder directly), leave the build command empty, output directory `/`.
- **Vercel:** import the GitHub repo, framework preset "Other", no build command.
- **GitHub Pages:** in the repo, go to Settings → Pages → Deploy from branch → `main` / root.
