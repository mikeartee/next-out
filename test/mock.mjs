// Invented test data shaped like the AT GTFS v3 + realtime responses.
// Stop names, codes, routes and times are all made up. Coordinates sit
// around central Auckland so "Nearby" has something to show.
const STOPS = [
  ['ST-NTH', '', 'Harbourside Train Station', -36.8443, 174.7680, 1, ''],
  ['ST-NTH-1', '', 'Harbourside Train Station Platform 1', -36.8444, 174.7681, 0, 'ST-NTH', '1'],
  ['ST-NTH-2', '', 'Harbourside Train Station Platform 2', -36.8442, 174.7679, 0, 'ST-NTH', '2'],
  ['ST-KWT', '', 'Kowhai Junction Train Station', -36.8700, 174.7780, 1, ''],
  ['ST-KWT-1', '', 'Kowhai Junction Train Station Platform 1', -36.8701, 174.7781, 0, 'ST-KWT', '1'],
  ['9001', '9001', 'Queen Street Stop A', -36.8485, 174.7650, 0, ''],
  ['9002', '9002', 'Queen Street Stop B', -36.8490, 174.7655, 0, ''],
  ['9003', '9003', 'Victoria Park North', -36.8470, 174.7560, 0, ''],
  ['9004', '9004', 'Symonds Rise', -36.8580, 174.7660, 0, ''],
  ['9005', '9005', 'Ash Corner', -36.8680, 174.7750, 0, ''],
  ['9006', '9006', 'Mt Rata Road', -36.8660, 174.7790, 0, ''],
  ['FT-1', '', 'Harbour Ferry Terminal Pier 1', -36.8430, 174.7690, 0, ''],
];
const ROUTES = [
  ['RED-1', 'RED', 'Red Line', 2, 'E2373F'],
  ['GRN-1', 'GRN', 'Green Line', 2, '5DA246'],
  ['IN-1', 'IN', 'Inner Loop', 3, ''],
  ['22K-1', '22K', 'Kowhai via Ash', 3, ''],
  ['85-1', '85', 'Symonds Express', 3, ''],
  ['DEV-1', 'DEV', 'Point Ferry', 4, ''],
];
const SERVES = {
  'ST-NTH-1': ['RED-1'], 'ST-NTH-2': ['GRN-1'], 'ST-KWT-1': ['GRN-1'],
  9001: ['IN-1', '85-1'], 9002: ['22K-1'], 9003: ['IN-1'], 9004: ['85-1'],
  9005: ['22K-1'], 9006: ['22K-1'], 'FT-1': ['DEV-1'],
};
const HEADSIGN = { 'RED-1': 'Southbank', 'GRN-1': 'Westfield Hills', 'IN-1': 'Inner Loop', '22K-1': 'Kowhai', '85-1': 'University', 'DEV-1': 'Point' };

const pad = n => String(n).padStart(2, '0');
const hms = s => `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:00`;

export function mock(path, search) {
  const q = new URLSearchParams(search);
  if (path === '/gtfs/v3/stops') {
    return { data: STOPS.map(([id, code, name, lat, lon, type, parent, plat]) => ({
      type: 'stop', id, attributes: { stop_id: id, stop_code: code || undefined, stop_name: name, stop_lat: lat, stop_lon: lon,
        location_type: type, parent_station: parent || undefined, platform_code: plat } })) };
  }
  if (path === '/gtfs/v3/routes') {
    return { data: ROUTES.map(([id, s, l, t, c]) => ({ type: 'route', id,
      attributes: { route_id: id, route_short_name: s, route_long_name: l, route_type: t, route_color: c || undefined } })) };
  }
  const m = path.match(/^\/gtfs\/v3\/stops\/([^/]+)\/stoptrips$/);
  if (m) {
    const stopId = decodeURIComponent(m[1]);
    const hour = Number(q.get('filter[start_hour]') || 0);
    const data = [];
    (SERVES[stopId] || []).forEach((rid, ri) => {
      const every = rid.endsWith('K-1') ? 15 : rid === 'DEV-1' ? 30 : 10;
      for (let min = (ri * 4 + 3) % every; min < 60; min += every) {
        const sec = hour * 3600 + min * 60;
        const tripId = `${rid}-${hour}-${min}`;
        data.push({ type: 'stoptrip', id: tripId + stopId, attributes: {
          trip_id: tripId, route_id: rid, trip_headsign: HEADSIGN[rid], stop_id: stopId, stop_sequence: 5,
          departure_time: hms(sec), arrival_time: hms(sec) } });
      }
    });
    return { data };
  }
  if (path === '/realtime/legacy/tripupdates') {
    const ids = (q.get('tripid') || '').split(',').filter(Boolean);
    return { status: 'OK', response: { entity: ids.filter((_, i) => i % 3 !== 2).map((id, i) => ({
      id, trip_update: { trip: { trip_id: id, schedule_relationship: i === 7 ? 3 : 0 },
        stop_time_update: { stop_sequence: 4, departure: { delay: [0, 120, -60, 300, 45][i % 5] } }, delay: [0, 120, -60, 300, 45][i % 5] } })) } };
  }
  if (path === '/realtime/legacy/vehiclelocations') {
    const ids = (q.get('tripid') || '').split(',').filter(Boolean);
    return { status: 'OK', response: { entity: ids.map((id, i) => ({ id: 'v' + i,
      vehicle: { trip: { trip_id: id }, position: {}, occupancy_status: [1, 2, 3, 5][i % 4] } })) } };
  }
  return null;
}
