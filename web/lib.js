// Pure logic shared by the app and the tests. No DOM, no fetch.

export const MODES = { TRAIN: 'train', BUS: 'bus', FERRY: 'ferry' };

// GTFS route_type -> mode
export function modeFromRouteType(t) {
  const n = Number(t);
  if (n === 2) return MODES.TRAIN;
  if (n === 4) return MODES.FERRY;
  return MODES.BUS;
}

// Stops carry no mode in GTFS, so infer from structure and name.
export function modeFromStop(stop) {
  // AT stops carry vehicle_type (2 train, 4 ferry, 3/712 bus); fall back to the name
  if (stop.vt === 2) return MODES.TRAIN;
  if (stop.vt === 4) return MODES.FERRY;
  if (stop.vt === 3 || stop.vt === 712) return MODES.BUS;
  const name = (stop.name || '').toLowerCase();
  if (/train station/.test(name)) return MODES.TRAIN;
  if (/ferry|wharf|pier|terminal/.test(name) && !/bus/.test(name)) return MODES.FERRY;
  return MODES.BUS;
}

// Haversine distance in metres
export function distanceM(lat1, lon1, lat2, lon2) {
  const R = 6371000, toRad = d => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1), dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

// Normalise a JSON:API stop resource into a compact object
export function normaliseStop(res) {
  const a = res.attributes || res;
  return {
    id: String(a.stop_id ?? res.id),
    code: a.stop_code != null ? String(a.stop_code) : '',
    name: a.stop_name || '',
    lat: Number(a.stop_lat),
    lon: Number(a.stop_lon),
    type: Number(a.location_type || 0),
    parent: a.parent_station ? String(a.parent_station) : '',
    platform: a.platform_code || '',
    vt: a.vehicle_type != null ? Number(a.vehicle_type) : null,
  };
}

export function normaliseRoute(res) {
  const a = res.attributes || res;
  return {
    id: String(a.route_id ?? res.id),
    short: a.route_short_name || a.route_long_name || String(a.route_id ?? res.id),
    long: a.route_long_name || '',
    mode: modeFromRouteType(a.route_type),
    color: a.route_color ? '#' + String(a.route_color).replace('#', '') : '',
  };
}

// Collapse train platforms into their parent station so a station shows once.
// Returns "places": { key, name, lat, lon, mode, code, stopIds[] }
export function buildPlaces(stops) {
  const byId = new Map(stops.map(s => [s.id, s]));
  const places = new Map();
  for (const s of stops) {
    if (!Number.isFinite(s.lat) || !Number.isFinite(s.lon)) continue;
    if (s.type === 1) continue; // stations themselves handled via children
    const parent = s.parent && byId.get(s.parent);
    const key = parent ? parent.id : s.id;
    const base = parent || s;
    if (!places.has(key)) {
      places.set(key, {
        key,
        name: base.name,
        code: parent ? '' : s.code,
        lat: base.lat,
        lon: base.lon,
        mode: modeFromStop(base),
        stopIds: [],
        alt: [], // child stop names and codes, so search finds them
      });
    }
    const pl = places.get(key);
    pl.stopIds.push(s.id);
    if (parent) pl.alt.push(s.name.toLowerCase(), s.code);
    if (parent && !pl.code) pl.code = parent.code;
  }
  return [...places.values()];
}

export function nearest(places, lat, lon, { limit = 12, maxM = 1500, mode = 'all' } = {}) {
  return places
    .filter(p => mode === 'all' || p.mode === mode)
    .map(p => ({ ...p, dist: distanceM(lat, lon, p.lat, p.lon) }))
    .filter(p => p.dist <= maxM)
    .sort((a, b) => a.dist - b.dist)
    .slice(0, limit);
}

export function searchPlaces(places, q, limit = 20) {
  const t = q.trim().toLowerCase();
  if (!t) return [];
  return places
    .filter(p => p.name.toLowerCase().includes(t) || p.code === t || (p.alt || []).some(a => a === t || (a.length > 5 && a.includes(t))))
    .sort((a, b) => (a.code === t ? -1 : 0) - (b.code === t ? -1 : 0) || a.name.localeCompare(b.name))
    .slice(0, limit);
}

// Local NZ date pieces, independent of device timezone
export function aucklandNow(date = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-NZ', {
      timeZone: 'Pacific/Auckland', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    }).formatToParts(date).map(p => [p.type, p.value])
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    hour: Number(parts.hour),
    secOfDay: Number(parts.hour) * 3600 + Number(parts.minute) * 60 + Number(parts.second),
  };
}

// "YYYY-MM-DD" plus n days (UTC arithmetic, so no timezone or DST effects)
export function addDays(date, n) {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// Which stoptrips queries cover "now". AT's service day runs past midnight (times like 24:10),
// and filter[start_hour]=0 is rejected (400), so in the small hours we also ask for the
// previous day's late services, using start_hour = hour + 24. shiftSec moves those trips
// back onto today's clock (24:10 -> 00:10).
export function tripWindows(now) {
  const prev = { date: addDays(now.date, -1), hour: now.hour + 24, shiftSec: -86400 };
  if (now.hour === 0) return [prev];
  if (now.hour < 4) return [{ date: now.date, hour: now.hour, shiftSec: 0 }, prev];
  return [{ date: now.date, hour: now.hour, shiftSec: 0 }];
}

// GTFS times can exceed 24:00:00
export function gtfsTimeToSec(t) {
  if (!t) return NaN;
  const [h, m, s] = String(t).split(':').map(Number);
  return h * 3600 + m * 60 + (s || 0);
}

// AT headsigns read "Britomart (Lower Albert St) To Albany Station"; keep the destination
export function cleanHeadsign(trip, stop) {
  if (trip) {
    const parts = String(trip).split(/ to /i);
    let d = parts[parts.length - 1].trim();
    // Train headsigns carry platform codes: "Pukekohe 3 Via NKT 4, PPK 1" -> "Pukekohe"
    if (/\bvia\b.*\d/i.test(d)) d = d.replace(/\s+via\s+.*$/i, '');
    return d.replace(/\s+\d+$/, '');
  }
  if (stop) return String(stop).toLowerCase().replace(/\b\w/g, c => c.toUpperCase());
  return '';
}

// Normalise a stoptrip resource
export function normaliseStopTrip(res, stopId) {
  const a = res.attributes || res;
  return {
    tripId: String(a.trip_id),
    routeId: a.route_id ? String(a.route_id) : '',
    routeShort: a.route_short_name || '',
    headsign: cleanHeadsign(a.trip_headsign, a.stop_headsign),
    stopId: String(a.stop_id || stopId),
    stopSeq: a.stop_sequence != null ? Number(a.stop_sequence) : null,
    schedSec: gtfsTimeToSec(a.departure_time || a.arrival_time),
    platform: a.platform_code || '',
  };
}

// Pull per-trip delay out of the realtime trip-updates payload.
// Handles both { response: { entity: [] } } and { entity: [] }, and
// stop_time_update as either an object or an array.
export function parseTripUpdates(json) {
  const entities = json?.response?.entity || json?.entity || [];
  const out = new Map();
  for (const e of entities) {
    const tu = e.trip_update || e.tripUpdate;
    if (!tu?.trip?.trip_id) continue;
    const stus = [].concat(tu.stop_time_update || tu.stopTimeUpdate || []);
    const updates = stus.map(u => ({
      seq: u.stop_sequence != null ? Number(u.stop_sequence) : null,
      stopId: u.stop_id ? String(u.stop_id) : '',
      delay: Number(u.departure?.delay ?? u.arrival?.delay ?? NaN),
      // GTFS-RT: a stop marked SKIPPED (1) means the vehicle won't stop there
      cancelled: u.schedule_relationship === 1 || u.schedule_relationship === 'SKIPPED',
    }));
    out.set(String(tu.trip.trip_id), {
      delay: Number(tu.delay ?? NaN),
      cancelled: tu.trip.schedule_relationship === 3 || tu.trip.schedule_relationship === 'CANCELED',
      updates,
    });
  }
  return out;
}

// Best delay estimate for a trip at a given stop sequence:
// exact stop match, else latest update at or before this stop (delay propagates), else trip delay.
export function delayFor(rt, stopSeq, stopId) {
  if (!rt) return null;
  const exact = rt.updates.find(u => (stopId && u.stopId === stopId) || (stopSeq != null && u.seq === stopSeq));
  if (exact?.cancelled) return { delay: 0, cancelled: true };
  if (exact && Number.isFinite(exact.delay)) return { delay: exact.delay, cancelled: false };
  const before = rt.updates
    .filter(u => u.seq != null && stopSeq != null && u.seq <= stopSeq && Number.isFinite(u.delay))
    .sort((a, b) => b.seq - a.seq)[0];
  if (before) return { delay: before.delay, cancelled: false };
  if (Number.isFinite(rt.delay)) return { delay: rt.delay, cancelled: false };
  return null;
}

// Merge scheduled departures with realtime, drop past ones, sort by expected time
// Cancelled services are left out entirely.
export function buildBoard(trips, rtMap, routes, nowSec, { limit = 3, graceSec = 60 } = {}) {
  const seen = new Set();
  const rows = [];
  for (const t of trips) {
    const k = t.tripId + '|' + t.stopId;
    if (seen.has(k) || !Number.isFinite(t.schedSec)) continue;
    seen.add(k);
    const route = routes.get(t.routeId);
    const rt = delayFor(rtMap.get(t.tripId), t.stopSeq, t.stopId);
    if (rt?.cancelled || rtMap.get(t.tripId)?.cancelled) continue;
    const expSec = t.schedSec + (rt?.delay || 0);
    if (expSec < nowSec - graceSec) continue;
    rows.push({
      ...t,
      route: t.routeShort || route?.short || t.routeId.split('-')[0],
      mode: route?.mode || MODES.BUS,
      color: route?.color || '',
      live: rt != null,
      delay: rt?.delay ?? 0,
      expSec,
      minsAway: Math.max(0, Math.round((expSec - nowSec) / 60)),
    });
  }
  return rows.sort((a, b) => a.expSec - b.expSec).slice(0, limit);
}

export function fmtDist(m) {
  return m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`;
}

export function fmtClock(sec) {
  const s = ((sec % 86400) + 86400) % 86400;
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

// ---------- how full ----------
// GTFS-RT OccupancyStatus: 0 EMPTY, 1 MANY_SEATS_AVAILABLE, 2 FEW_SEATS_AVAILABLE,
// 3 STANDING_ROOM_ONLY, 4 CRUSHED_STANDING_ROOM_ONLY, 5 FULL, 6 NOT_ACCEPTING_PASSENGERS
const OCC_NAMES = ['EMPTY', 'MANY_SEATS_AVAILABLE', 'FEW_SEATS_AVAILABLE', 'STANDING_ROOM_ONLY',
  'CRUSHED_STANDING_ROOM_ONLY', 'FULL', 'NOT_ACCEPTING_PASSENGERS'];

// trip_id -> occupancy code, from the vehicle locations feed
export function parseOccupancy(json) {
  const entities = json?.response?.entity || json?.entity || [];
  const out = new Map();
  for (const e of entities) {
    const v = e.vehicle;
    const id = v?.trip?.trip_id;
    let o = v?.occupancy_status;
    if (typeof o === 'string') o = OCC_NAMES.indexOf(o);
    if (id && Number.isInteger(o) && o >= 0) out.set(String(id), o);
  }
  return out;
}

// Only buses report how full they are (from tag-on counts). Trains and ferries don't.
export const hasOccupancy = mode => mode === MODES.BUS;

// level 1 = plenty of seats, 2 = few seats, 3 = standing, 4 = full
export function occupancyInfo(code) {
  if (code == null || code < 0) return null;
  if (code <= 1) return { level: 1, label: 'Seats' };
  if (code === 2) return { level: 2, label: 'Few seats' };
  if (code <= 4) return { level: 3, label: 'Standing' };
  return { level: 4, label: 'Full' };
}

// Most common destinations from a stop's departures, for the stop list ("to A, B, C")
export function topDestinations(trips, n = 3) {
  const count = new Map();
  for (const t of trips) if (t.headsign) count.set(t.headsign, (count.get(t.headsign) || 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, n).map(([h]) => h);
}
