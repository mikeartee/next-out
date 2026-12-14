import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../web/lib.js';
import { mock, ALERTS, ALERTS_NOW } from './mock.mjs';
import { demoApi, DEMO_POS } from '../web/demo.js';

const stops = mock('/gtfs/v3/stops').data.map(L.normaliseStop);
const routes = new Map(mock('/gtfs/v3/routes').data.map(L.normaliseRoute).map(r => [r.id, r]));
const places = L.buildPlaces(stops);

test('platforms collapse into their station', () => {
  const st = places.find(p => p.key === 'ST-NTH');
  assert.deepEqual(st.stopIds.sort(), ['ST-NTH-1', 'ST-NTH-2']);
  assert.equal(st.mode, 'train');
  assert.ok(!places.some(p => p.key === 'ST-NTH-1'));
});

test('nearest sorts by distance and filters by mode', () => {
  const n = L.nearest(places, -36.8486, 174.7651, { mode: 'all' });
  assert.equal(n[0].name, 'Queen Street Stop A');
  assert.ok(n.every((p, i) => i === 0 || p.dist >= n[i - 1].dist));
  assert.ok(L.nearest(places, -36.8486, 174.7651, { mode: 'train' }).every(p => p.mode === 'train'));
  assert.equal(L.nearest(places, -36.8486, 174.7651, { mode: 'ferry' })[0].name, 'Harbour Ferry Terminal Pier 1');
});

test('search by name and stop code', () => {
  assert.equal(L.searchPlaces(places, '9004')[0].name, 'Symonds Rise');
  assert.ok(L.searchPlaces(places, 'queen').length === 2);
});

test('gtfs times past midnight', () => {
  assert.equal(L.gtfsTimeToSec('25:10:00'), 25 * 3600 + 600);
  assert.equal(L.fmtClock(25 * 3600 + 600), '01:10');
});

test('board merges realtime, drops past, flags cancelled', () => {
  const trips = mock('/gtfs/v3/stops/9001/stoptrips', '?filter[start_hour]=8').data.map(r => L.normaliseStopTrip(r, '9001'));
  const ids = trips.map(t => t.tripId);
  const rt = L.parseTripUpdates(mock('/realtime/legacy/tripupdates', '?tripid=' + ids.join(',')));
  const now = 8 * 3600 + 20 * 60;
  const board = L.buildBoard(trips, rt, routes, now, { limit: 50 });
  assert.ok(board.length > 0);
  assert.ok(board.every(r => r.expSec >= now - 60));
  assert.ok(board.every((r, i) => i === 0 || r.expSec >= board[i - 1].expSec));
  assert.ok(board.some(r => r.live) && board.some(r => !r.live));
  assert.ok(board.some(r => r.delay === 120));
  assert.equal(board.find(r => r.route === 'IN').mode, 'bus');
  const cancelledId = [...rt].find(([, v]) => v.cancelled)?.[0];
  assert.ok(cancelledId, 'mock has a cancelled trip');
  assert.ok(!board.some(r => r.tripId === cancelledId), 'cancelled trips are hidden');
  assert.equal(L.buildBoard(trips, rt, routes, now).length, 3, 'default shows the next three');
});

test('realtime parser accepts array stop_time_update and bare entity', () => {
  const m = L.parseTripUpdates({ entity: [{ trip_update: { trip: { trip_id: 'x' }, stop_time_update: [
    { stop_sequence: 2, departure: { delay: 60 } }, { stop_sequence: 6, arrival: { delay: 240 } }] } }] });
  assert.equal(L.delayFor(m.get('x'), 6).delay, 240);
  assert.equal(L.delayFor(m.get('x'), 4).delay, 60);
});

test('aucklandNow returns NZ local date', () => {
  const n = L.aucklandNow(new Date('2026-12-04T01:50:00Z'));
  assert.equal(n.date, '2026-12-04'); assert.equal(n.hour, 14);
});

// Shapes captured from the live AT API (Dec 2026)
test('live shapes: vehicle_type, interchange grouping, child search', () => {
  const raw = [
    { type: 'stop', id: '11814-x', attributes: { location_type: 1, stop_code: '11814', stop_id: '11814-x', stop_lat: -36.84393, stop_lon: 174.76853, stop_name: 'Britomart', vehicle_type: 3 } },
    { type: 'stop', id: '1338-x', attributes: { location_type: 0, parent_station: '11814-x', platform_code: 'A', stop_code: '1338', stop_id: '1338-x', stop_lat: -36.84393, stop_lon: 174.76853, stop_name: 'Commerce Street/Quay Street', vehicle_type: 3 } },
    { type: 'stop', id: '100-x', attributes: { location_type: 1, stop_code: '100', stop_id: '100-x', stop_lat: -36.97766, stop_lon: 174.84925, stop_name: 'Papatoetoe Train Station', vehicle_type: 2 } },
    { type: 'stop', id: '101-x', attributes: { location_type: 0, parent_station: '100-x', platform_code: '1', stop_code: '101', stop_id: '101-x', stop_lat: -36.9776, stop_lon: 174.8492, stop_name: 'Papatoetoe Train Station 1', vehicle_type: 2 } },
  ];
  const pl = L.buildPlaces(raw.map(L.normaliseStop));
  assert.equal(pl.length, 2);
  const brit = pl.find(p => p.key === '11814-x');
  assert.equal(brit.mode, 'bus'); assert.equal(brit.code, '11814');
  assert.equal(pl.find(p => p.key === '100-x').mode, 'train');
  assert.equal(L.searchPlaces(pl, '1338')[0].key, '11814-x');
  assert.equal(L.searchPlaces(pl, 'commerce')[0].key, '11814-x');
});

test('live shapes: headsign and realtime delay', () => {
  const st = L.normaliseStopTrip({ attributes: { arrival_time: '19:01:40', departure_time: '19:01:40', route_id: '923-202', stop_headsign: 'NORTHCOTE', stop_id: '7036-x', stop_sequence: 5, trip_headsign: 'Britomart (Lower Albert St) To Albany Station', trip_id: 't2' } });
  assert.equal(st.headsign, 'Albany Station');
  assert.equal(L.cleanHeadsign(undefined, 'ALBANY STN'), 'Albany Stn');
  const rt = L.parseTripUpdates({ status: 'OK', response: { entity: [{ id: 't2', trip_update: { trip: { trip_id: 't2', schedule_relationship: 0 }, stop_time_update: { stop_sequence: 4, departure: { delay: 86 }, stop_id: 'other', schedule_relationship: 0 }, delay: 154 } }] } });
  assert.equal(L.delayFor(rt.get('t2'), 5, '7036-x').delay, 86);
});

test('train headsigns lose platform codes, bus vias stay', () => {
  assert.equal(L.cleanHeadsign('Pukekohe 3 Via NKT 4, PPK 1'), 'Pukekohe');
  assert.equal(L.cleanHeadsign('Manukau 1 Via Waitemata 1'), 'Manukau');
  assert.equal(L.cleanHeadsign('Beach Haven Wharf Via Customs St'), 'Beach Haven Wharf Via Customs St');
});

test('trips that skip this stop or are cancelled never show', () => {
  const trips = [
    { tripId: 'ok', routeId: '', stopId: 's', stopSeq: 5, schedSec: 1000, routeShort: '1' },
    { tripId: 'skip', routeId: '', stopId: 's', stopSeq: 5, schedSec: 1100, routeShort: '2' },
    { tripId: 'cx', routeId: '', stopId: 's', stopSeq: 5, schedSec: 1200, routeShort: '3' },
  ];
  const rt = L.parseTripUpdates({ response: { entity: [
    { trip_update: { trip: { trip_id: 'skip' }, stop_time_update: { stop_sequence: 5, stop_id: 's', schedule_relationship: 1 } } },
    { trip_update: { trip: { trip_id: 'cx', schedule_relationship: 3 } } },
  ] } });
  assert.deepEqual(L.buildBoard(trips, rt, new Map(), 900).map(r => r.tripId), ['ok']);
});

test('occupancy from vehicle locations (live AT shape)', () => {
  const occ = L.parseOccupancy({ status: 'OK', response: { entity: [
    { id: '1', vehicle: { trip: { trip_id: 'a' }, occupancy_status: 2 } },
    { id: '2', vehicle: { trip: { trip_id: 'b' } } },
    { id: '3', vehicle: { trip: { trip_id: 'c' }, occupancy_status: 'FULL' } },
    { id: '4', vehicle: { position: {} } },
  ] } });
  assert.equal(occ.get('a'), 2); assert.ok(!occ.has('b')); assert.equal(occ.get('c'), 5);
  assert.deepEqual([0, 1, 2, 3, 5, undefined].map(c => L.occupancyInfo(c)?.label), ['Seats', 'Seats', 'Few seats', 'Standing', 'Full', undefined]);
});

test('small-hours queries use the previous service day', () => {
  assert.equal(L.addDays('2026-03-01', -1), '2026-02-28');
  assert.deepEqual(L.tripWindows({ date: '2026-12-12', hour: 10 }), [{ date: '2026-12-12', hour: 10, shiftSec: 0 }]);
  assert.deepEqual(L.tripWindows({ date: '2026-12-12', hour: 0 }), [{ date: '2026-12-11', hour: 24, shiftSec: -86400 }]); // start_hour=0 is a 400
  assert.deepEqual(L.tripWindows({ date: '2026-12-12', hour: 2 }).map(w => [w.date, w.hour]), [['2026-12-12', 2], ['2026-12-11', 26]]);
});

test('only buses show occupancy', () => {
  assert.equal(L.hasOccupancy('bus'), true);
  assert.equal(L.hasOccupancy('train'), false);
  assert.equal(L.hasOccupancy('ferry'), false);
});

test('top destinations by frequency', () => {
  const t = ['Henderson', 'Manukau', 'Henderson', 'Pukekohe', 'Henderson', 'Manukau', ''].map(h => ({ headsign: h }));
  assert.deepEqual(L.topDestinations(t), ['Henderson', 'Manukau', 'Pukekohe']);
  assert.deepEqual(L.topDestinations([]), []);
});

// ---------- event alerts ----------
const tr = text => ({ translation: [{ text }] });
const ent = (id, cause, header, desc, start, end) => ({ id, alert: { cause, effect: 'NO_SERVICE', header_text: tr(header),
  ...(desc ? { description_text: tr(desc) } : {}), active_period: [{ start, end }] } });
const feed = (...entity) => ({ status: 'OK', response: { entity } });
const NOW = ALERTS_NOW, HOUR = 3600, DAY_S = 86400;

test('isEventAlert accepts event wording and rejects roadworks, inspections, closures, cancellations, ferries', () => {
  const byId = new Map(ALERTS.response.entity.map(e => [e.id, e.alert]));
  for (const id of ['ev-fc', 'ev-spark', 'ev-park', 'ev-parade', 'ev-eden', 'ev-mara']) assert.equal(L.isEventAlert(byId.get(id)), true, id);
  for (const id of ['no-roadworks', 'no-inspect', 'no-closure', 'no-trip', 'no-ferry']) assert.equal(L.isEventAlert(byId.get(id)), false, id);
  // roadworks that mention an event in passing are not events
  assert.equal(L.isEventAlert({ cause: 'CONSTRUCTION', header_text: tr('Stops skipped'), description_text: tr('There are roadworks near the event centre.') }), false);
  // a stop list naming a ferry terminal must not hide a parade
  assert.equal(L.isEventAlert({ cause: 'OTHER_CAUSE', header_text: tr('Detour - Mokoia Road'), description_text: tr('The Birkenhead Santa Parade is taking place on Sunday.\nBuses will not stop at:\n• Stop 9660 - Birkenhead Ferry Terminal') }), true);
  // wrong cause, or junk
  assert.equal(L.isEventAlert({ cause: 'WEATHER', header_text: tr('x'), description_text: tr('There is an event taking place') }), false);
  assert.equal(L.isEventAlert(null), false);
  assert.equal(L.isEventAlert({}), false);
  assert.equal(L.isEventAlert({ cause: 'OTHER_CAUSE' }), false);
});

test('normaliseEventAlerts extracts title, venue and times from the live AT shape', () => {
  const ev = L.normaliseEventAlerts(ALERTS, NOW);
  assert.deepEqual(ev.map(e => e.id), ['ev-fc', 'ev-park', 'ev-spark', 'ev-parade', 'ev-eden']); // soonest first; Maraetai and 20 Dec are out of range
  assert.deepEqual(ev[0], { id: 'ev-fc', title: 'Auckland FC vs Sydney FC match', venue: 'Go Media Stadium, Penrose', start: 1797042600, end: 1797058800, openEnded: false });
  assert.equal(ev[1].title, 'Christmas in the Park');
  assert.equal(ev[2].title, 'Event at Spark Arena');
  assert.equal(ev[3].title, 'Howick Christmas Parade');
  assert.equal(ev[4].venue, 'Eden Park');
});

test('normaliseEventAlerts keeps the 7 day window edge, drops ended, keeps active now', () => {
  const E = 'There is an event taking place at Test Park on Monday.';
  const mk = (id, start, end) => ent(id, 'OTHER_CAUSE', 'Detour: Route 1 - Test Park', E, start, end);
  const ids = at => L.normaliseEventAlerts(feed(
    mk('in', NOW + 6 * DAY_S + 23 * HOUR, NOW + 7 * DAY_S),
    mk('out', NOW + 7 * DAY_S + HOUR, NOW + 8 * DAY_S),
    mk('past', NOW - 5 * HOUR, NOW - HOUR),
    mk('active', NOW - HOUR, NOW + HOUR),
    mk('open', NOW - 2 * HOUR, 0),
  ), at).map(e => e.id);
  assert.deepEqual(ids(NOW), ['open', 'active', 'in']);
  assert.deepEqual(ids(NOW + 2 * HOUR), ['open', 'in', 'out']); // 'active' has ended; the window has moved on so 'out' is now inside it
});

test('normaliseEventAlerts de-duplicates, picks the next period, and survives bad input', () => {
  const E = 'The Test Cup match is taking place on Monday.';
  const dup = L.normaliseEventAlerts(feed(
    ent('a', 'OTHER_CAUSE', 'Detour: Route 1 - Test Park', E, NOW + HOUR, NOW + 2 * HOUR),
    ent('b', 'OTHER_CAUSE', 'Stop skipped: Route 2 - Test Park', E, NOW + HOUR, NOW + 2 * HOUR),
  ), NOW);
  assert.equal(dup.length, 1);
  const multi = { id: 'm', alert: { ...ent('m', 'OTHER_CAUSE', 'Detour: Route 1 - Test Park', E).alert,
    active_period: [{ start: NOW - 3 * DAY_S, end: NOW - 3 * DAY_S + HOUR }, { start: NOW + DAY_S, end: NOW + DAY_S + HOUR }, { start: NOW + 3 * DAY_S, end: NOW + 3 * DAY_S + HOUR }] } };
  assert.equal(L.normaliseEventAlerts(feed(multi), NOW)[0].start, NOW + DAY_S);
  // null end is open ended
  assert.equal(L.normaliseEventAlerts(feed(ent('n', 'OTHER_CAUSE', 'Detour - Test Park', E, NOW - HOUR, null)), NOW)[0].openEnded, true);
  // missing description or translation, junk entities, junk response
  const noDesc = ent('x', 'OTHER_CAUSE', 'There is an event - Test Park', null, NOW, NOW + HOUR);
  for (const bad of [null, undefined, {}, { response: {} }, { response: { entity: 'no' } }, feed(null, {}, { alert: {} }, { alert: { cause: 'OTHER_CAUSE', header_text: {} } }, noDesc,
    { alert: { cause: 'OTHER_CAUSE', header_text: tr('An event - Venue'), active_period: 'x' } })]) assert.doesNotThrow(() => L.normaliseEventAlerts(bad, NOW));
  assert.deepEqual(L.normaliseEventAlerts(null, NOW), []);
  assert.equal(L.normaliseEventAlerts(feed(noDesc), NOW)[0].title, 'Event at Test Park');
});

test('formatEventWhen uses Auckland time with Today, Tomorrow and dates', () => {
  const at = (iso) => Date.parse(iso) / 1000;
  const now = at('2026-12-12T01:26:00Z'); // Sat 12 Dec 2:26pm NZDT
  assert.equal(L.formatEventWhen(at('2026-12-12T02:30:00Z'), at('2026-12-12T07:00:00Z'), now), 'Today 3:30pm to 8pm');
  assert.equal(L.formatEventWhen(at('2026-12-12T20:00:00Z'), at('2026-12-13T02:30:00Z'), now), 'Tomorrow 9am to 3:30pm');
  assert.equal(L.formatEventWhen(at('2026-12-17T03:00:00Z'), at('2026-12-17T10:59:00Z'), now), 'Thu 17 Dec 4pm to 11:59pm');
  assert.equal(L.formatEventWhen(at('2026-12-31T09:00:00Z'), at('2026-12-31T13:00:00Z'), now), 'Thu 31 Dec 10pm to Fri 1 Jan 2am');
  assert.equal(L.formatEventWhen(at('2026-12-12T09:00:00Z'), 0, now), 'Today from 10pm'); // unknown end
  assert.equal(L.formatEventWhen(at('2026-12-12T09:00:00Z'), at('2026-12-12T11:00:00Z'), now), 'Today 10pm to Tomorrow 12am');
  // NZST (winter): 12:30pm local is 00:30Z
  assert.equal(L.formatEventWhen(at('2026-07-01T00:30:00Z'), at('2026-07-01T05:00:00Z'), at('2026-06-30T20:00:00Z')), 'Today 12:30pm to 5pm');
});

test('currentEvents drops ended, far future and stale open-ended events', () => {
  const ev = [
    { id: 'ended', start: NOW - 3 * HOUR, end: NOW - HOUR },
    { id: 'now', start: NOW - HOUR, end: NOW + HOUR },
    { id: 'far', start: NOW + 8 * DAY_S, end: NOW + 9 * DAY_S },
    { id: 'open', start: NOW - HOUR, end: 0 },
    { id: 'stale', start: NOW - 13 * HOUR, end: 0 },
  ];
  assert.deepEqual(L.currentEvents(ev, NOW).map(e => e.id), ['now', 'open']);
  assert.deepEqual(L.currentEvents(null, NOW), []);
});

test('eventsCollapsed holds only while every current event was seen at collapse time', () => {
  assert.equal(L.eventsCollapsed([{ id: 'a' }, { id: 'b' }], ['a', 'b', 'old']), true);
  assert.equal(L.eventsCollapsed([{ id: 'a' }, { id: 'new' }], ['a']), false);
  assert.equal(L.eventsCollapsed([], ['a']), false);
  assert.equal(L.eventsCollapsed([{ id: 'a' }], null), false);
});

// ---------- demo mode ----------
// Wednesday 14:07:30 NZ time, so the next three hours stay on the same day
const DEMO_NOW = Date.parse('2026-12-09T14:07:30+13:00');
const demoStops = () => demoApi('/gtfs/v3/stops', DEMO_NOW).data.map(L.normaliseStop);
const demoRoutes = () => new Map(demoApi('/gtfs/v3/routes', DEMO_NOW).data.map(L.normaliseRoute).map(r => [r.id, r]));

test('demo stops and routes parse, cover every mode, group platforms and sit near the demo position', () => {
  const dplaces = L.buildPlaces(demoStops());
  for (const mode of ['train', 'bus', 'ferry']) assert.ok(L.nearest(dplaces, DEMO_POS.lat, DEMO_POS.lon, { mode }).length > 0, mode);
  const brit = dplaces.find(p => p.name === 'Britomart Train Station');
  assert.equal(brit.stopIds.length, 3);
  assert.equal(brit.mode, 'train');
  assert.ok(dplaces.every(p => p.key.startsWith('demo-')));
  assert.deepEqual([...demoRoutes().values()].map(r => r.mode).filter((m, i, a) => a.indexOf(m) === i).sort(), ['bus', 'ferry', 'train']);
});

test('demo departures are relative to now, with live, timetable, delayed and cancelled trips', () => {
  const nowSec = L.aucklandNow(new Date(DEMO_NOW)).secOfDay;
  const routes = demoRoutes();
  let live = 0, timetable = 0, late = 0, cancelledTrips = 0, hidden = 0;
  for (const stop of demoStops().filter(s => s.type === 0)) {
    const trips = demoApi(`/gtfs/v3/stops/${stop.id}/stoptrips?filter[date]=2026-12-09&filter[start_hour]=14`, DEMO_NOW).data.map(r => L.normaliseStopTrip(r, stop.id));
    assert.ok(trips.length > 0, stop.id);
    assert.ok(trips.every(t => t.schedSec >= nowSec - 120 && t.schedSec <= nowSec + 181 * 60));
    const ids = trips.map(t => t.tripId);
    const rt = L.parseTripUpdates(demoApi('/realtime/legacy/tripupdates?tripid=' + ids.join(','), DEMO_NOW));
    cancelledTrips += [...rt.values()].filter(r => r.cancelled).length;
    const board = L.buildBoard(trips, rt, routes, nowSec, { limit: 100 });
    hidden += trips.length - board.length > 0 ? 1 : 0;
    assert.ok(board.every(r => r.minsAway >= 0 && !rt.get(r.tripId)?.cancelled));
    assert.ok(board[0].minsAway <= 20, `${stop.id} next departure ${board[0].minsAway} min`);
    live += board.filter(r => r.live).length; timetable += board.filter(r => !r.live).length; late += board.filter(r => r.delay > 0).length;
  }
  assert.ok(live > 0 && timetable > 0 && late > 0 && cancelledTrips > 0 && hidden > 0);
});

test('demo departures move with the clock and keep their trip ids', () => {
  const ids = t => demoApi('/gtfs/v3/stops/demo-7002/stoptrips?filter[start_hour]=14', t).data.map(r => r.attributes.trip_id);
  const a = ids(DEMO_NOW), b = ids(DEMO_NOW + 5 * 60e3);
  assert.ok(a.filter(id => b.includes(id)).length > a.length / 2);
  assert.deepEqual(demoApi('/gtfs/v3/stops/demo-7002/stoptrips?filter[start_hour]=13', DEMO_NOW).data, []); // not the current hour
});

test('demo stoptrips just after midnight use the previous-day window', () => {
  const night = Date.parse('2026-12-09T00:10:00+13:00');
  const w = L.tripWindows(L.aucklandNow(new Date(night)));
  const trips = demoApi(`/gtfs/v3/stops/demo-7002/stoptrips?filter[start_hour]=${w[0].hour}`, night).data.map(r => L.normaliseStopTrip(r, 'demo-7002'));
  assert.ok(trips.length > 0);
  const shifted = trips.map(t => t.schedSec + w[0].shiftSec);
  assert.ok(shifted.every(s => s >= 9 * 60 && s < 4 * 3600));
});

test('demo bus occupancy parses with several levels; only tracked trips get it', () => {
  const ids = [];
  for (const id of ['demo-7001', 'demo-7002', 'demo-7003', 'demo-7004', 'demo-7005', 'demo-7006'])
    ids.push(...demoApi(`/gtfs/v3/stops/${id}/stoptrips?filter[start_hour]=14`, DEMO_NOW).data.map(r => r.attributes.trip_id));
  const occ = L.parseOccupancy(demoApi('/realtime/legacy/vehiclelocations?tripid=' + ids.join(','), DEMO_NOW));
  assert.ok(occ.size > 0 && occ.size < ids.length);
  assert.ok(new Set([...occ.values()].map(c => L.occupancyInfo(c).level)).size >= 3);
});

test('demo events are accepted by the event parser, sample-labelled and inside the 7 day window', () => {
  const nowSec = Math.floor(DEMO_NOW / 1000);
  const evs = L.normaliseEventAlerts(demoApi('/realtime/legacy/servicealerts', DEMO_NOW), nowSec);
  assert.equal(evs.length, 3);
  assert.ok(evs.every(e => /^Sample /.test(e.title) && e.venue && e.start >= nowSec && e.start <= nowSec + 7 * 86400 && e.end > e.start));
  assert.deepEqual(evs.map(e => e.start), [...evs.map(e => e.start)].sort((a, b) => a - b));
  // a day later the first one is still current or gone, and the rest move with the clock
  const later = L.normaliseEventAlerts(demoApi('/realtime/legacy/servicealerts', DEMO_NOW + 86400e3), nowSec + 86400);
  assert.equal(later.length, 3);
  assert.notEqual(later[0].start, evs[0].start);
});

test('demo api rejects unknown paths', () => {
  assert.throws(() => demoApi('/nope', DEMO_NOW), { status: 404 });
});
