import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../web/lib.js';
import { mock } from './mock.mjs';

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
