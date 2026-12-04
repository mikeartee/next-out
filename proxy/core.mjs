// Shared proxy logic: keeps the AT subscription key server-side and only
// forwards the read-only paths the app needs.
const AT_BASE = 'https://api.at.govt.nz';
const ALLOW = [
  /^\/gtfs\/v3\/stops$/,
  /^\/gtfs\/v3\/routes$/,
  /^\/gtfs\/v3\/stops\/[\w.:-]+\/stoptrips$/,
  /^\/realtime\/legacy\/tripupdates$/,
];

// Cache static data hard, realtime barely
const cacheFor = path =>
  path.startsWith('/realtime') ? 'public, max-age=15'
  : path.includes('/stoptrips') ? 'public, max-age=60'
  : 'public, max-age=21600';

export async function forward(path, search, key) {
  if (!ALLOW.some(rx => rx.test(path))) return { status: 404, body: JSON.stringify({ error: 'Not allowed' }), headers: {} };
  if (!key) return { status: 500, body: JSON.stringify({ error: 'AT_API_KEY not set' }), headers: {} };
  const res = await fetch(AT_BASE + path + (search || ''), {
    headers: { 'Ocp-Apim-Subscription-Key': key, Accept: 'application/json' },
  });
  return {
    status: res.status,
    body: await res.text(),
    headers: { 'Content-Type': 'application/json', 'Cache-Control': res.ok ? cacheFor(path) : 'no-store' },
  };
}
