# Next Out

![Next Out showing live train departures at Waitemata](docs/screenshot.png)

A phone-first web app for Auckland public transport: finds the stops and stations nearest you by GPS, shows the next departures with live delays, and keeps favourite stops one tap away.

- **Nearby**: stops within 1.5 km, sorted by distance, filterable to trains, buses or ferries. Train platforms are grouped under their station.
- **Departures**: next 8 services, with times corrected by AT's live tracking (green dot) or straight from the timetable where a vehicle isn't tracked yet. Cancellations are struck through. Refreshes every 30 seconds, and only while the app is on screen.
- **Favourites**: star any stop; stored on the device.
- **Search**: by stop name or the stop number on the sign, for when GPS is off.
- **Walk there**: opens walking directions to the stop.
- Installable as a PWA (Add to Home Screen).

## Why there's a proxy

The AT API needs an `Ocp-Apim-Subscription-Key`. Putting that in browser code exposes it, and browser calls may also hit CORS limits. So the app calls a small proxy that adds the key and only forwards four read-only paths:

```
/gtfs/v3/stops
/gtfs/v3/routes
/gtfs/v3/stops/{stop_id}/stoptrips?filter[date]=YYYY-MM-DD&filter[start_hour]=H
/realtime/legacy/tripupdates?tripid=a,b,c
```

## Run locally

Needs Node 20+. No dependencies to install.

```bash
# Demo with invented stops and times (no key needed)
AT_MOCK=1 node dev-server.mjs

# Live data
AT_API_KEY=your-key node dev-server.mjs
```

Open http://localhost:5173. Browsers only allow GPS on `localhost` or HTTPS, so to test on your phone use the deployed version (below) or a tunnel.

Tests: `node --test test/lib.test.mjs`

## Get an AT key

Register at https://dev-portal.at.govt.nz, subscribe to the GTFS and Realtime products, and copy the primary key from your profile.

## Deploy (AWS)

1. **Proxy**: create a Lambda (Node.js 20, handler `lambda.handler`) from the two files `proxy/lambda.mjs` and `proxy/core.mjs`. Set env vars `AT_API_KEY` and `ALLOW_ORIGIN` (your site's origin). Add a Function URL with auth type NONE.
2. **Site**: upload the `web/` folder to S3 + CloudFront (or Amplify Hosting). Any HTTPS static host works.
3. Open the site, go to **Settings**, paste the Function URL, Save. It's remembered on that device. To skip this step, change the default `'/api'` in `web/app.js` to the Function URL before uploading.

## Tested against the live API

Checked with a real key on 4 Dec 2026: about 7,000 stops (bus interchanges and train stations group their platforms), departures from `stoptrips` (one call returns roughly three hours from `start_hour`), and live delays from `tripupdates`. Stop mode comes from AT's `vehicle_type` field. The stops list is cached on the device for 24 hours.

## Files

```
web/index.html      UI and styles
web/app.js          views, geolocation, fetching, favourites
web/lib.js          pure logic: distance, grouping, realtime merge (unit tested)
web/sw.js           offline app shell
proxy/core.mjs      allowlist + key injection, shared by both runtimes
proxy/lambda.mjs    AWS Lambda Function URL handler
proxy/mock.mjs      invented demo data in AT response shapes
dev-server.mjs      local server + proxy
```

Data: Auckland Transport, CC BY 4.0.
