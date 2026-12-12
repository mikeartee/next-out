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

// ---------- event alerts (AT service alerts) ----------
// AT has no event field. Events show up as bus stop closure or detour alerts
// (cause OTHER_CAUSE, sometimes CONSTRUCTION) whose wording names the event.
const EVENT_WORDS = /\b(event|match|concert|festival|parade|taking place|takes place)\b/i;
const NOT_EVENT = /roadworks?|road inspections?|\bworks\b|upgrade project|permanent|service cancellation|trip cancel|ferry|ferries/i;
const EVENT_WINDOW_SEC = 7 * 86400;

const altText = t => {
  const tr = t?.translation;
  const first = Array.isArray(tr) ? tr.find(x => x && typeof x.text === 'string' && x.text.trim()) : null;
  return first ? first.text.trim() : '';
};

export function isEventAlert(alert) {
  if (!alert || typeof alert !== 'object') return false;
  if (alert.cause !== 'OTHER_CAUSE' && alert.cause !== 'CONSTRUCTION') return false;
  // Header and first paragraph only: the stop lists further down name places ("Ferry Terminal", "Event Cinemas")
  const text = `${altText(alert.header_text)}\n${altText(alert.description_text).split(/\n/)[0]}`;
  return EVENT_WORDS.test(text) && !NOT_EVENT.test(text);
}

function eventVenue(header) {
  const i = header.lastIndexOf(' - ');
  return (i >= 0 ? header.slice(i + 3) : '').trim();
}

function eventTitle(desc, venue, header) {
  const first = desc.split(/\n/)[0].replace(/\s+/g, ' ').trim();
  const m = first.match(/^(?:The )?(.+?) (?:is|are) taking place\b/i) || first.match(/^(?:The )?(.+?) takes place\b/i);
  if (m && !/^there$/i.test(m[1]) && !/^an? event$/i.test(m[1])) return m[1].trim();
  return venue ? `Event at ${venue}` : (header || 'Event');
}

// The period that is running now, else the next one to start. Open end (0) counts as running once started.
function pickPeriod(periods, nowSec) {
  const ps = (Array.isArray(periods) ? periods : [])
    .map(p => ({ start: Number(p?.start) || 0, end: Number(p?.end) || 0 }))
    .filter(p => p.start > 0 && (p.end === 0 || p.end > nowSec))
    .sort((a, b) => a.start - b.start);
  return ps[0] || null;
}

// AT service alerts response -> events that are on now or start within 7 days, soonest first.
export function normaliseEventAlerts(json, nowSec) {
  const entities = json?.response?.entity;
  if (!Array.isArray(entities)) return [];
  const out = [], seen = new Set();
  for (const e of entities) {
    try {
      const a = e?.alert;
      if (!isEventAlert(a)) continue;
      const p = pickPeriod(a.active_period, nowSec);
      if (!p || p.start > nowSec + EVENT_WINDOW_SEC) continue;
      const header = altText(a.header_text);
      const venue = eventVenue(header);
      const title = eventTitle(altText(a.description_text), venue, header);
      const k = `${title}|${p.start}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ id: String(e.id ?? k), title, venue, start: p.start, end: p.end, openEnded: p.end === 0 });
    } catch { /* skip a malformed alert */ }
  }
  return out.sort((x, y) => x.start - y.start || x.title.localeCompare(y.title));
}

const NZ_PARTS = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Pacific/Auckland', year: 'numeric', month: 'short', day: 'numeric', weekday: 'short',
  hour: 'numeric', minute: '2-digit', hourCycle: 'h23',
});
function nzParts(sec) {
  const p = Object.fromEntries(NZ_PARTS.formatToParts(new Date(sec * 1000)).map(x => [x.type, x.value]));
  return { day: Number(p.day), year: Number(p.year), mon: p.month, wd: p.weekday, h: Number(p.hour) % 24, m: Number(p.minute),
    ord: Date.UTC(Number(p.year), ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'].indexOf(p.month), Number(p.day)) / 86400000 };
}
const clock = p => `${p.h % 12 || 12}${p.m ? ':' + String(p.m).padStart(2, '0') : ''}${p.h < 12 ? 'am' : 'pm'}`;
function dayLabel(p, now) {
  return p.ord === now.ord ? 'Today' : p.ord === now.ord + 1 ? 'Tomorrow' : `${p.wd} ${p.day} ${p.mon}`;
}

// "Today 3:30pm to 8pm", "Tomorrow 4pm to 11:59pm", "Thu 17 Dec 4pm to 11:59pm", "Thu 31 Dec 10pm to Fri 1 Jan 2am", all NZ time.
export function formatEventWhen(startSec, endSec, nowSec) {
  const s = nzParts(startSec), n = nzParts(nowSec);
  const head = `${dayLabel(s, n)} ${clock(s)}`;
  if (!endSec || endSec <= startSec) return `${dayLabel(s, n)} from ${clock(s)}`;
  const e = nzParts(endSec);
  return e.ord === s.ord ? `${head} to ${clock(e)}` : `${head} to ${dayLabel(e, n)} ${clock(e)}`;
}

// Stored events, trimmed to what is still relevant at nowSec: not ended, starting within 7 days.
// Open-ended alerts (no end time) are dropped 12 hours after they start.
export function currentEvents(events, nowSec) {
  if (!Array.isArray(events)) return [];
  return events.filter(e => e && e.start <= nowSec + EVENT_WINDOW_SEC && (e.end ? e.end > nowSec : e.start + 12 * 3600 > nowSec));
}

// A collapsed banner stays collapsed only while every current event was already seen at collapse time
export function eventsCollapsed(events, collapsedIds) {
  return Array.isArray(events) && events.length > 0 && Array.isArray(collapsedIds) && events.every(e => collapsedIds.includes(e.id));
}
