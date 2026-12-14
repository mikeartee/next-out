// Demo mode: built-in sample data in the same shapes as the AT API, so the app's normal code
// paths run unchanged with no key and no network. Nothing here is real: departure times are
// generated from the clock you pass in, and the events are invented. Pure functions, no DOM.
import { aucklandNow } from './lib.js';

export const DEMO_POS = { lat: -36.8442, lon: 174.7684 }; // central Auckland, near the sample stops
const P = 'demo-'; // prefix on every sample id, so sample data can never be mistaken for real ids

// [id, code, name, lat, lon, location_type, parent, platform, vehicle_type]
const STOPS = [
  ['ST-BRIT', '', 'Britomart Train Station', -36.8443, 174.7690, 1, '', '', 2],
  ['ST-BRIT-1', '', 'Britomart Train Station Platform 1', -36.8444, 174.7691, 0, 'ST-BRIT', '1', 2],
  ['ST-BRIT-2', '', 'Britomart Train Station Platform 2', -36.8443, 174.7690, 0, 'ST-BRIT', '2', 2],
  ['ST-BRIT-3', '', 'Britomart Train Station Platform 3', -36.8442, 174.7689, 0, 'ST-BRIT', '3', 2],
  ['ST-AOT', '', 'Aotea Train Station', -36.8527, 174.7648, 1, '', '', 2],
  ['ST-AOT-1', '', 'Aotea Train Station Platform 1', -36.8527, 174.7649, 0, 'ST-AOT', '1', 2],
  ['ST-AOT-2', '', 'Aotea Train Station Platform 2', -36.8526, 174.7647, 0, 'ST-AOT', '2', 2],
  ['FT-DT', '', 'Downtown Ferry Terminal', -36.8425, 174.7678, 0, '', '', 4],
  ['7001', '7001', 'Customs Street East', -36.8452, 174.7672, 0, '', '', 3],
  ['7002', '7002', 'Queen Street Stop A', -36.8480, 174.7661, 0, '', '', 3],
  ['7003', '7003', 'Albert Street', -36.8470, 174.7625, 0, '', '', 3],
  ['7004', '7004', 'Symonds Street', -36.8545, 174.7665, 0, '', '', 3],
  ['7005', '7005', 'Wellesley Street East', -36.8510, 174.7694, 0, '', '', 3],
  ['7006', '7006', 'Quay Street', -36.8436, 174.7661, 0, '', '', 3],
];

// [id, short, long, route_type, colour]
const ROUTES = [
  ['EAST', 'EAST', 'Eastern Line', 2, 'E2373F'],
  ['WEST', 'WEST', 'Western Line', 2, '5DA246'],
  ['INN', 'INN', 'Inner Link', 3, ''],
  ['25B', '25B', 'Three Kings via Dominion Road', 3, ''],
  ['70', '70', 'Botany to City', 3, ''],
  ['NX1', 'NX1', 'Northern Express', 3, ''],
  ['DEV', 'DEV', 'Devonport Ferry', 4, ''],
  ['WHK', 'WHK', 'Waiheke Ferry', 4, ''],
];

// One service pattern per stop and route. A departure every `every` minutes on the clock, offset by `phase`.
// `tracked: false` patterns always show as timetable, like a vehicle AT cannot track yet.
const PATTERNS = [
  ['t1', 'ST-BRIT-1', 'EAST', 'Panmure', 10, 3, true],
  ['t2', 'ST-BRIT-2', 'WEST', 'Swanson', 15, 7, true],
  ['t3', 'ST-BRIT-3', 'EAST', 'Manukau', 20, 12, false],
  ['t4', 'ST-AOT-1', 'WEST', 'Swanson', 15, 2, true],
  ['t5', 'ST-AOT-2', 'EAST', 'Panmure', 15, 9, true],
  ['f1', 'FT-DT', 'DEV', 'Devonport', 30, 5, true],
  ['f2', 'FT-DT', 'WHK', 'Waiheke', 60, 20, false],
  ['b1', '7001', 'INN', 'Inner Link', 8, 1, true],
  ['b2', '7001', '25B', 'Three Kings', 12, 4, false],
  ['b3', '7002', '70', 'Botany', 10, 6, true],
  ['b4', '7002', 'NX1', 'Albany', 15, 9, true],
  ['b5', '7003', '25B', 'Three Kings', 12, 2, true],
  ['b6', '7003', 'INN', 'Inner Link', 8, 5, true],
  ['b7', '7004', '70', 'Botany', 10, 8, true],
  ['b8', '7004', '25B', 'Three Kings', 20, 3, false],
  ['b9', '7005', 'INN', 'Inner Link', 8, 3, true],
  ['b10', '7005', 'NX1', 'Albany', 20, 11, false],
  ['b11', '7006', '70', 'Botany', 12, 0, true],
].map(([id, stop, route, headsign, every, phase, tracked]) => ({ id, stop: P + stop, route: P + route, headsign, every, phase, tracked }));

const LIVE_HORIZON_MIN = 30; // vehicles further away than this are not tracked yet
const pad = n => String(n).padStart(2, '0');
const hms = s => `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:00`;
const hash = str => { let h = 2166136261; for (const c of str) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };

export function demoStops() {
  return { data: STOPS.map(([id, code, name, lat, lon, type, parent, plat, vt]) => ({
    type: 'stop', id: P + id, attributes: { stop_id: P + id, stop_code: code || undefined, stop_name: name, stop_lat: lat, stop_lon: lon,
      location_type: type, parent_station: parent ? P + parent : undefined, platform_code: plat || undefined, vehicle_type: vt } })) };
}

export function demoRoutes() {
  return { data: ROUTES.map(([id, short, long, type, colour]) => ({ type: 'route', id: P + id,
    attributes: { route_id: P + id, route_short_name: short, route_long_name: long, route_type: type, route_color: colour || undefined } })) };
}

// A trip id carries its pattern and its departure minute (minutes since the epoch), so it stays the same
// from one refresh to the next and the clock moves it closer.
const tripIdOf = (pat, absMin) => `${P}${pat.id}-${absMin}`;
function parseTripId(id) {
  const m = /^demo-([a-z0-9]+)-(\d+)$/.exec(String(id));
  const pat = m && PATTERNS.find(p => p.id === m[1]);
  return pat ? { pat, absMin: Number(m[2]) } : null;
}
const tracked = (t, nowAbsMin) => t.pat.tracked && t.absMin - nowAbsMin <= LIVE_HORIZON_MIN;

// Departures for one stop, from just before now to three hours ahead, like AT's stoptrips window.
// Only the "today" window (start_hour = current hour, or 24 just after midnight) returns trips.
export function demoStopTrips(stopId, startHour, nowMs) {
  const now = aucklandNow(new Date(nowMs));
  if (startHour !== now.hour && !(startHour === 24 && now.hour === 0)) return { data: [] };
  const nowAbsMin = Math.floor(nowMs / 60000);
  const nowMinOfDay = Math.floor(now.secOfDay / 60);
  const baseSec = nowMinOfDay * 60 + (startHour === 24 ? 86400 : 0);
  const data = [];
  for (const pat of PATTERNS.filter(p => p.stop === stopId)) {
    for (let d = -1; d <= 180; d++) {
      if (((nowMinOfDay + d - pat.phase) % pat.every + pat.every) % pat.every !== 0) continue;
      const tripId = tripIdOf(pat, nowAbsMin + d);
      const sec = baseSec + d * 60;
      data.push({ type: 'stoptrip', id: tripId + stopId, attributes: {
        trip_id: tripId, route_id: pat.route, route_short_name: pat.route.slice(P.length), trip_headsign: pat.headsign,
        stop_id: stopId, stop_sequence: 5, departure_time: hms(sec), arrival_time: hms(sec) } });
    }
  }
  return { data };
}

const DELAYS = [0, 0, 120, 0, 300, 60, 0, 0];

// GTFS-RT trip updates for the tracked trips among `ids`: mostly on time, some late, about one in eight cancelled.
export function demoTripUpdates(ids, nowMs) {
  const nowAbsMin = Math.floor(nowMs / 60000);
  const entity = [];
  for (const id of ids) {
    const t = parseTripId(id);
    if (!t || !tracked(t, nowAbsMin)) continue;
    const h = hash(id);
    const delay = DELAYS[h % DELAYS.length];
    const cancelled = t.absMin - nowAbsMin >= 6 && h % 8 === 3;
    entity.push({ id, trip_update: { trip: { trip_id: id, schedule_relationship: cancelled ? 3 : 0 },
      stop_time_update: { stop_sequence: 4, departure: { delay } }, delay } });
  }
  return { status: 'OK', response: { entity } };
}

const OCCUPANCY = [1, 2, 3, 5, 1, 2, 0, 3];

// GTFS-RT vehicle positions with occupancy for tracked trips (the app only asks about buses)
export function demoVehicles(ids, nowMs) {
  const nowAbsMin = Math.floor(nowMs / 60000);
  const entity = [];
  for (const id of ids) {
    const t = parseTripId(id);
    if (!t || !tracked(t, nowAbsMin)) continue;
    entity.push({ id: 'v-' + id, vehicle: { trip: { trip_id: id }, position: {}, occupancy_status: OCCUPANCY[hash(id) % OCCUPANCY.length] } });
  }
  return { status: 'OK', response: { entity } };
}

const tr = text => ({ translation: [{ text, language: 'en' }] });
const roundTo15 = sec => Math.floor(sec / 900) * 900;

// Service alerts in AT's shape: three invented events in the next 7 days. Every title says "Sample".
export function demoAlerts(nowMs) {
  const now = roundTo15(Math.floor(nowMs / 1000));
  const events = [
    ['concert', 'Sample concert at Spark Arena', 'Spark Arena', now + 3 * 3600, 3 * 3600],
    ['match', 'Sample match at Go Media Stadium', 'Go Media Stadium', now + 27 * 3600, 3 * 3600],
    ['festival', 'Sample festival in Auckland Domain', 'Auckland Domain', now + 3 * 86400 + 5 * 3600, 6 * 3600],
  ];
  const entity = events.map(([id, title, venue, start, len]) => ({ id: `${P}ev-${id}`, alert: {
    cause: 'OTHER_CAUSE', effect: 'DETOUR',
    header_text: tr(`Sample detour: Route INN - ${venue}`),
    description_text: tr(`${title} is taking place. This is invented sample data for the demo, not a real event or detour.`),
    active_period: [{ start, end: start + len }], informed_entity: [{ route_id: P + 'INN' }] } }));
  return { status: 'OK', error: null, response: { header: { timestamp: String(Math.floor(nowMs / 1000)) }, entity } };
}

// Answer an API path (with its query string) the way api.at.govt.nz would, without any network call.
export function demoApi(pathWithQuery, nowMs = Date.now()) {
  const u = new URL(pathWithQuery, 'https://demo.invalid');
  const path = u.pathname, q = u.searchParams;
  if (path === '/gtfs/v3/stops') return demoStops();
  if (path === '/gtfs/v3/routes') return demoRoutes();
  if (path === '/realtime/legacy/servicealerts') return demoAlerts(nowMs);
  const ids = (q.get('tripid') || '').split(',').filter(Boolean);
  if (path === '/realtime/legacy/tripupdates') return demoTripUpdates(ids, nowMs);
  if (path === '/realtime/legacy/vehiclelocations') return demoVehicles(ids, nowMs);
  const m = path.match(/^\/gtfs\/v3\/stops\/([^/]+)\/stoptrips$/);
  if (m) return demoStopTrips(decodeURIComponent(m[1]), Number(q.get('filter[start_hour]')), nowMs);
  throw Object.assign(new Error('404 Not Found on ' + path), { status: 404 });
}
