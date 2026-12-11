# Next Out

![Next Out showing live train departures at Waitemata](docs/screenshot.png)

<sup>This screenshot predates the current layout: the app now shows the next 3 services as "to &lt;destination&gt;", and buses can carry the seats indicator.</sup>

A phone-first web app for Auckland public transport: finds the stops and stations nearest you by GPS, shows the next departures with live tracking, and keeps favourite stops one tap away.

- **Nearby**: stops within 1.5 km, sorted by distance, each showing where its services go ("to Henderson, Manukau"), filterable to trains, buses or ferries. Train platforms and bus interchange stops are grouped under their station.
- **Departures**: the next 3 services from the stop, with times corrected by AT's live tracking (green dot) or straight from the timetable where a vehicle isn't tracked yet. Cancelled services are left out. Refreshes every 30 seconds, and only while the app is on screen.
- **How full**: a three-bar seats indicator (Seats, Few seats, Standing, Full) on live-tracked buses, from AT's vehicle feed. It's best-effort: bus values do vary (empty, many seats, few seats), but their accuracy is unverified, and they can lag or be missing. Trains and ferries don't show it. AT's feed does carry `occupancy_status` for trains, but a live sample only ever reported empty or many seats, and during an event the train values read low while the trains were clearly full, so they can't be trusted. Ferries are left out too.
- **Favourites**: star any stop; stored on the device.
- **Search**: by stop name or the stop number on the sign, for when GPS is off.
- **Walk there**: opens walking directions to the stop.
- Installable as a PWA (Add to Home Screen). No server: the app talks to AT directly.

## Use it

1. Get a free AT API key: sign up at https://dev-portal.at.govt.nz, open **Products**, subscribe to **Public Transport Dev** (covers the GTFS and Realtime APIs), then copy the primary key from **Profile**.
2. Open the app at https://mikeartee.github.io/next-out on your phone and allow location.
3. Paste the key on the one-time setup screen. It's stored on that device only (browser storage) and is sent only to AT. Remove it any time under **Settings**.
4. Add it to your home screen (iPhone: Share, Add to Home Screen; Android: menu, Install app).

The key never goes in this repo. The free tier allows 35,000 calls a week; the app only calls AT while it's on screen, and only for stops you've opened.

## Publishing

Every push to `main` runs the tests and publishes the `web/` folder to GitHub Pages (`.github/workflows/pages.yml`). One-time setup: repo **Settings, Pages, Source: GitHub Actions**.

## Run locally

Needs Node 20+, nothing to install.

```bash
node dev-server.mjs     # http://localhost:5173
node --test test/lib.test.mjs
```

Browsers allow GPS on `localhost` and HTTPS sites only.

## AT API calls

All `GET`, with the key in the `Ocp-Apim-Subscription-Key` header. AT allows calls from any web origin, so the browser calls it directly.

```
https://api.at.govt.nz/gtfs/v3/stops                       ~7,000 stops, cached on the device for 24 h
https://api.at.govt.nz/gtfs/v3/routes                      cached 24 h
https://api.at.govt.nz/gtfs/v3/stops/{id}/stoptrips?filter[date]=YYYY-MM-DD&filter[start_hour]=H
https://api.at.govt.nz/realtime/legacy/tripupdates?tripid=a,b,c
https://api.at.govt.nz/realtime/legacy/vehiclelocations?tripid=a,b,c   how full (occupancy_status)
```

Tested against the live API on 4 Dec 2026. Stop mode comes from AT's `vehicle_type`; one `stoptrips` call returns about three hours of departures.

Quirks the app handles:

- AT rejects `filter[start_hour]=0` with HTTP 400, and returns 404 when the window has no trips. A 404 counts as "no departures", not an error.
- The service day runs past midnight, with times like `24:10:00`. In the small hours the app also queries the previous date with `start_hour` = hour + 24, so trips still running from yesterday's timetable appear.
- Departures are queried per stop. A board shows an error only if every one of its requests fails.

## Files

```
web/index.html      UI, styles, one-time key screen
web/app.js          views, geolocation, AT calls, favourites
web/lib.js          pure logic: distance, grouping, realtime merge (unit tested)
web/sw.js           offline app shell
test/lib.test.mjs   unit tests, including real AT response shapes
test/mock.mjs       invented data in AT response shapes, for tests
dev-server.mjs      local static server
.github/workflows/pages.yml   test and publish to GitHub Pages
tools/logo/         scripts that build web/logo.svg and the app icons from Archivo Black
                    (get the font with: npm pack @fontsource/archivo-black)
```

Data: Auckland Transport, CC BY 4.0.
