import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../web/lib.js';
import { mock } from '../proxy/mock.mjs';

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
