// AWS Lambda (Node.js 20+) behind a Function URL.
// Env: AT_API_KEY (required), ALLOW_ORIGIN (e.g. https://transit.example.com)
// The app calls  <function-url>/gtfs/v3/stops  etc. Set the app's Settings > proxy URL to the function URL.
import { forward } from './core.mjs';

export const handler = async event => {
  const origin = process.env.ALLOW_ORIGIN || '*';
  const cors = { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET,OPTIONS', Vary: 'Origin' };
  const method = event.requestContext?.http?.method || 'GET';
  if (method === 'OPTIONS') return { statusCode: 204, headers: cors };
  if (method !== 'GET') return { statusCode: 405, headers: cors };

  const path = event.rawPath || '/';
  const search = event.rawQueryString ? '?' + event.rawQueryString : '';
  try {
    const r = await forward(path, search, process.env.AT_API_KEY);
    return { statusCode: r.status, headers: { ...cors, ...r.headers }, body: r.body };
  } catch (e) {
    return { statusCode: 502, headers: cors, body: JSON.stringify({ error: 'Upstream failed' }) };
  }
};
