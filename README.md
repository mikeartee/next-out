# Next Out

![Next Out showing live departures near Waitemata, with a bus stop open and the seats indicator](docs/screenshot.png)

A phone-first web app for Auckland public transport: finds the stops and stations nearest you by GPS, shows the next departures with live tracking, and keeps favourite stops one tap away.

- **Nearby**: stops within 1.5 km, sorted by distance, each showing where its services go ("to Henderson, Manukau"), filterable to trains, buses or ferries. Train platforms and bus interchange stops are grouped under their station.
- **Departures**: the next 3 services from the stop, with times corrected by AT's live tracking (green dot) or straight from the timetable where a vehicle isn't tracked yet. Cancelled services are left out. Refreshes every 30 seconds, and only while the app is on screen.
- **How full**: a three-bar seats indicator (Seats, Few seats, Standing, Full) on live-tracked buses, from AT's vehicle feed. It's best-effort: bus values do vary (empty, many seats, few seats), but their accuracy is unverified, and they can lag or be missing. Trains and ferries don't show it. AT's feed does carry `occupancy_status` for trains, but a live sample only ever reported empty or many seats, and during an event the train values read low while the trains were clearly full, so they can't be trusted. Ferries are left out too.
- **Favourites**: star any stop; stored on the device.
- **Search**: by stop name or the stop number on the sign, for when GPS is off.
- **Events**: a banner above the bottom nav lists events in the next 7 days from AT's service alerts: what, where, and when it starts and ends (NZ time). Tap it to see them all; the cross collapses it to a small Events chip that you can tap to reopen. New events expand it again.
- **Walk there**: opens walking directions to the stop.
- **Demo mode**: a "Try the demo" button on the key screen runs the whole app on built-in sample data, with no key and no calls to AT.
- Installable as a PWA (Add to Home Screen). No server: the app talks to AT directly.

## Use it

**Try it without a key:** tap **Try the demo** on the setup screen. It runs on built-in sample stops, departures and events (generated around the current time, clearly marked "Demo mode: sample data"), with a fixed location in central Auckland and no calls to AT. The demo is not real: never use it to catch a service. To leave, tap **Exit demo** under the header, or **Remove key from this device** in Settings.

1. Get a free AT API key: sign up at https://dev-portal.at.govt.nz, open **Products**, subscribe to **Public Transport Dev** (covers the GTFS and Realtime APIs), then copy the primary key from **Profile**.
2. Open the app at https://mikeartee.github.io/next-out on your phone and allow location.
3. Paste the key on the one-time setup screen. It's stored on that device only (browser storage) and is sent only to AT. Remove it any time under **Settings**.
4. Add it to your home screen (iPhone: Share, Add to Home Screen; Android: menu, Install app).

The key never goes in this repo. The free tier allows 35,000 calls a week; the app only calls AT while it's on screen, and only for stops you've opened.

## Security

- **Where the key lives:** in your browser's localStorage on that device. It is sent only to `api.at.govt.nz`, never to this repo or any other server. To remove it, open **Settings** and tap **Remove key from this device**.
- **Content Security Policy:** `web/index.html` sets a CSP that only allows the app's own scripts, connections to `api.at.govt.nz`, and Google Fonts. GitHub Pages can't send headers, so it's a `<meta>` tag.
- **Shared origin on GitHub Pages:** every Pages site under `https://mikeartee.github.io` shares one localStorage. A script on any of those sites, including a compromised third-party CDN script, could read this app's key. The impact is limited: the key is read-only, covers public transport data, and has a quota of 35,000 calls a week, so the worst case is someone using up the quota. To remove the risk, serve this app from its own custom domain, or don't host other Pages sites with third-party scripts on the same origin.
- **If you suspect exposure:** regenerate the key in the AT developer portal, then paste the new one into the app.

## Publishing

Every push to `main` runs the tests and publishes the `web/` folder to GitHub Pages (`.github/workflows/pages.yml`). One-time setup: repo **Settings, Pages, Source: GitHub Actions**.

## Run locally

Needs Node 20+, nothing to install.

```bash
node dev-server.mjs     # http://localhost:5173
node --test test/lib.test.mjs
```

Browsers allow GPS on `localhost` and HTTPS sites only.

## Design notes

What I decided while building this, and why.

- **No backend.** The browser calls AT directly with a key you supply. It is kept in localStorage and sent only to `api.at.govt.nz`. That means no server cost and no secrets in the repo, but every user needs their own key. So there is a demo mode (`web/demo.js`) with sample data. It doesn't read the key or the real caches, and it makes no network requests.
- **Quota.** AT's free tier is 35,000 calls a week. The app polls only while the page is visible and only for stops you've opened. Stops and routes are cached for 24 h, destination hints for 24 h (30 min if empty, 5 min back-off after a failure), and service alerts are fetched at most every 15 min.
- **Logic apart from I/O.** `web/lib.js` has no DOM and no fetch, so it can be unit tested. The 29 tests use fixtures in AT's real response shapes.
- **Bugs only the live API showed.** `filter[start_hour]=0` returns 400, and a window with no trips returns 404 (treated as "no departures"). AT's service day runs past midnight (times like `24:10`), so in the small hours the app also queries the previous date with `start_hour` = hour + 24 (`tripWindows`). A board shows an error only if every stop request fails.
- **Occupancy: don't show a number you can't trust.** AT's feed has `occupancy_status` for trains, but a live sample only showed empty or many seats, and during an event a clearly full train read low. So the bars appear on buses only, described as best-effort.
- **Events from service alerts.** AT has no event field, so events are detected from alert wording and cause (`isEventAlert`, `normaliseEventAlerts`). The limits are listed under AT API calls below: only events that affect bus stops appear, nothing is attached to train lines, and where `active_period` and the text disagree the banner follows `active_period`. The banner collapses to a chip so it can't get in the way, and reopens when a new event arrives.
- **Security.** A CSP in a `<meta>` tag, because GitHub Pages can't send headers. Every API-derived string goes through `esc()`. The shared `mikeartee.github.io` origin is a known caveat (see Security), limited by the key being read-only with a quota.
- **Mobile.** The filter pills use `clamp()` sizing and drop their icons before they clip (found on a real phone about 384 CSS px wide). The app re-acquires GPS when it returns to the foreground, because Android can stop `watchPosition` in the background. Icons are original train, bus and ferry pictograms, not English letters.
- **Testing and delivery.** Unit tests run in CI before every deploy to GitHub Pages, and UI changes were checked in headless Chromium.

### Next

- A small proxy would remove the key requirement. It needs AT's agreement on the quota.
- Train occupancy, if AT's data improves.
- Translations. UI strings are hard-coded English; place names would stay as AT gives them.

## AT API calls

All `GET`, with the key in the `Ocp-Apim-Subscription-Key` header. AT allows calls from any web origin, so the browser calls it directly.

```
https://api.at.govt.nz/gtfs/v3/stops                       ~7,000 stops, cached on the device for 24 h
https://api.at.govt.nz/gtfs/v3/routes                      cached 24 h
https://api.at.govt.nz/gtfs/v3/stops/{id}/stoptrips?filter[date]=YYYY-MM-DD&filter[start_hour]=H
https://api.at.govt.nz/realtime/legacy/tripupdates?tripid=a,b,c
https://api.at.govt.nz/realtime/legacy/vehiclelocations?tripid=a,b,c   how full (occupancy_status)
https://api.at.govt.nz/realtime/legacy/servicealerts   event banner, cached 15 min
```

Tested against the live API on 12 Dec 2026. Stop mode comes from AT's `vehicle_type`; one `stoptrips` call returns about three hours of departures.

What counts as an event: AT has no event field. Events appear as bus stop closure or detour alerts (cause `OTHER_CAUSE`, sometimes `CONSTRUCTION`) whose wording names the event, for example "The Auckland FC vs Sydney FC match is taking place" or "There is an event taking place at Spark Arena". The app looks for event wording (event, match, concert, festival, parade, taking place) in the header and first paragraph, and skips roadworks, road inspections, permanent closures, trip and ferry cancellations. Limits:

- Only events that disrupt bus stops appear. There is no train specific data, and an event with no AT alert won't show.
- Start and end come from the alert's active period. "Until the end of daily services" has no clock end, so AT's end (often 11:59pm) is shown as given. The alert's wording and its period can occasionally differ.
- Unusual wording can be missed, and a few non-events could slip through.
- The feed is fetched at most every 15 minutes, only while the app is on screen. The last good copy is kept on the device; a failed fetch is silent.

Quirks the app handles:

- AT rejects `filter[start_hour]=0` with HTTP 400, and returns 404 when the window has no trips. A 404 counts as "no departures", not an error.
- The service day runs past midnight, with times like `24:10:00`. In the small hours the app also queries the previous date with `start_hour` = hour + 24, so trips still running from yesterday's timetable appear.
- Departures are queried per stop. A board shows an error only if every one of its requests fails.

## Files

```
web/index.html      UI, styles, one-time key screen
web/app.js          views, geolocation, AT calls, favourites
web/demo.js         sample data in AT's response shapes, for demo mode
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
