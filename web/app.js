import {
  buildPlaces, nearest, searchPlaces, normaliseStop, normaliseRoute, normaliseStopTrip,
  parseTripUpdates, buildBoard, tripWindows, parseOccupancy, occupancyInfo, hasOccupancy, topDestinations, aucklandNow, fmtDist, fmtClock,
  normaliseEventAlerts, currentEvents, eventsCollapsed, formatEventWhen,
} from './lib.js';
import { demoApi, DEMO_POS } from './demo.js';

{
  const $ = s => document.querySelector(s);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* quota or private mode */ } },
  };

  const DAY = 864e5;
  const EMPTY_TTL = 30 * 60e3; // stops with no departures right now: look again in 30 min
  const RETRY_MS = 5 * 60e3; // after a failed lookup
  const state = {
    key: store.get('at.key', ''), // AT subscription key, kept only on this device
    places: [],
    placeByKey: new Map(),
    routes: new Map(),
    demo: store.get('at.demo', false) === true, // demo mode: built-in sample data, no key, no AT calls
    favs: store.get(store.get('at.demo', false) === true ? 'at.demofavs' : 'at.favs', []), // array of place keys
    view: location.hash.slice(1) || 'nearby',
    mode: store.get('at.mode', 'all'),
    pos: null,
    open: new Set(),
    boards: new Map(), // key -> { rows, at, error }
    dests: store.get('at.dests', {}), // place key -> { at, list }: where its services go, cached a day
    destsLoading: new Set(),
    destsRetryAt: new Map(), // place key -> time before which we won't retry a failed lookup
    memo: new Map(), // in-memory copy of the static cache, used if localStorage is full
    alerts: store.get('at.demo', false) === true ? { t: 0, events: [] } : store.get('at.alerts', { t: 0, events: [] }), // { t: fetch time ms, events: normalised event alerts }
    alertsRetryAt: 0,
    alertsLoading: false,
    evOpen: false,
  };
  let evCollapsed = [];
  try { evCollapsed = JSON.parse(localStorage.getItem('at.evcollapsed') || '[]'); } catch { /* storage unavailable */ }

  const AT_API = 'https://api.at.govt.nz';
  const ALERTS_TTL = 15 * 60e3; // service alerts: at most one fetch per 15 min

  const active = () => !!(state.key || state.demo); // have something to show: a key, or the demo
  const favsKey = () => state.demo ? 'at.demofavs' : 'at.favs'; // sample favourites never mix with real ones

  async function api(path) {
    if (state.demo) return demoApi(path); // sample data: never touches the network
    const used = state.key;
    const res = await fetch(AT_API + path, { headers: { Accept: 'application/json', 'Ocp-Apim-Subscription-Key': used } });
    // Ignore a rejection for a key that has since been replaced
    if ((res.status === 401 || res.status === 403) && used === state.key) { askForKey('AT didn\'t accept that key. Paste a current one from your AT developer profile.'); throw new Error('Key not accepted'); }
    if (!res.ok) throw Object.assign(new Error(`${res.status} ${res.statusText} on ${path.split('?')[0]}`), { status: res.status });
    return res.json();
  }

  async function cached(key, path, map) {
    if (state.demo) return ((await api(path)).data || []).map(map); // sample data stays out of the real cache
    const hit = state.memo.get(key) || store.get(key);
    if (hit && Date.now() - hit.at < DAY) return hit.data;
    const json = await api(path);
    const entry = { at: Date.now(), data: (json.data || []).map(map) };
    state.memo.set(key, entry); // survives a full localStorage for this session
    store.set(key, entry);
    return entry.data;
  }

  function status(msg, kind = '') {
    const el = $('#status');
    el.textContent = msg || '';
    el.dataset.kind = kind;
  }

  async function loadStatic() {
    status('Loading stops and routes…');
    const [stops, routes] = await Promise.all([
      cached('at.stops', '/gtfs/v3/stops', normaliseStop),
      cached('at.routes', '/gtfs/v3/routes', normaliseRoute),
    ]);
    state.places = buildPlaces(stops);
    state.placeByKey = new Map(state.places.map(p => [p.key, p]));
    state.routes = new Map(routes.map(r => [r.id, r]));
    state.platformOf = new Map(stops.map(s => [s.id, s.platform]));
    if (state.pos) showFix(); else status('');
  }

  // Departures for a place's stops. Fails only if every stop's request failed,
  // so a total outage shows an error instead of "no departures".
  async function stopTrips(place, maxStops) {
    const windows = tripWindows(aucklandNow());
    const calls = place.stopIds.slice(0, maxStops).flatMap(id => windows.map(w =>
      api(`/gtfs/v3/stops/${encodeURIComponent(id)}/stoptrips?filter[date]=${w.date}&filter[start_hour]=${w.hour}`)
        .catch(e => { if (e.status === 404) return { data: [] }; throw e; }) // 404 = no trips in that window
        .then(j => (j.data || []).map(r => normaliseStopTrip(r, id)).map(t => ({ ...t, schedSec: t.schedSec + w.shiftSec, platform: t.platform || state.platformOf?.get(id) || '' })))
    ));
    const results = await Promise.allSettled(calls);
    const ok = results.filter(r => r.status === 'fulfilled');
    if (!ok.length) throw results[0]?.reason || new Error('No stops to query');
    return ok.flatMap(r => r.value);
  }

  async function fetchBoard(place) {
    // One call per stop: AT returns roughly three hours of trips from start_hour onward
    const trips = await stopTrips(place, 6);
    saveDests(place.key, topDestinations(trips));
    let rtMap = new Map();
    const tripIds = [...new Set(trips.map(t => t.tripId))].slice(0, 60);
    if (tripIds.length) {
      try { rtMap = parseTripUpdates(await api(`/realtime/legacy/tripupdates?tripid=${tripIds.map(encodeURIComponent).join(',')}`)); }
      catch { /* fall back to timetable */ }
    }
    const rows = buildBoard(trips, rtMap, state.routes, aucklandNow().secOfDay);
    // How full: buses only (trains and ferries have no tag-on counts). One call for the buses on screen; skip quietly if unavailable
    const buses = rows.filter(r => hasOccupancy(r.mode));
    if (buses.length) {
      try {
        const occ = parseOccupancy(await api(`/realtime/legacy/vehiclelocations?tripid=${buses.map(r => encodeURIComponent(r.tripId)).join(',')}`));
        buses.forEach(r => { r.occ = occupancyInfo(occ.get(r.tripId)); });
      } catch { /* no fullness data this time */ }
    }
    return rows;
  }

  async function refreshBoard(key) {
    const place = state.placeByKey.get(key);
    if (!place) return;
    try {
      state.boards.set(key, { rows: await fetchBoard(place), at: Date.now() });
    } catch (e) {
      state.boards.set(key, { rows: [], at: Date.now(), error: e.message });
    }
    renderBoard(key);
  }

  // ---------- rendering ----------
  const modeIcon = (m) => `<svg class="ico" aria-hidden="true" focusable="false"><use href="#i-${m === 'train' || m === 'ferry' ? m : 'bus'}"/></svg>`;
  const MODE_LABEL = { train: 'Train', bus: 'Bus', ferry: 'Ferry' };

  function boardHTML(key) {
    const b = state.boards.get(key);
    if (!b) return '<p class="muted">Loading departures…</p>';
    if (b.error) return `<p class="err">Couldn't load departures (${esc(b.error)}).</p>`;
    if (!b.rows.length) return '<p class="muted">No departures in the next few hours.</p>';
    return `<ol class="board">${b.rows.map(r => `
      <li>
        <span class="bullet m-${esc(r.mode)}" ${r.color ? `style="--rc:${esc(r.color)}"` : ''}>${esc(r.route)}</span>
        <span class="dest">${r.headsign ? 'to ' + esc(r.headsign) : 'Service'}${r.platform ? ` <small>Plat ${esc(r.platform)}</small>` : ''}${r.occ ? `
          <span class="occ o${r.occ.level}"><i></i><i></i><i></i>${esc(r.occ.label)}</span>` : ''}</span>
        <span class="when">
          <b>${r.minsAway === 0 ? 'Due' : r.minsAway + ' min'}</b>
          <small>${r.live ? '<i class="live" aria-label="Live"></i>live' : 'timetable'} · ${fmtClock(r.expSec)}</small>
        </span>
      </li>`).join('')}</ol>
      <p class="stamp">Updated ${new Date(b.at).toLocaleTimeString('en-NZ', { hour: '2-digit', minute: '2-digit' })}</p>`;
  }

  // ---------- destinations shown on the stop list ----------
  function destsText(key) {
    const d = state.dests[key];
    return d && d.list.length ? 'to ' + esc(d.list.join(', ')) : '';
  }
  function saveDests(key, list) {
    state.dests[key] = { at: Date.now(), list };
    const keys = Object.keys(state.dests);
    if (keys.length > 300) keys.sort((a, b) => state.dests[a].at - state.dests[b].at).slice(0, keys.length - 300).forEach(k => delete state.dests[k]);
    if (!state.demo) store.set('at.dests', state.dests);
    const el = document.querySelector(`.place[data-key="${CSS.escape(key)}"] .to`);
    if (el) el.innerHTML = destsText(key);
  }
  const destsFresh = d => d && Date.now() - d.at < (d.list.length ? DAY : EMPTY_TTL);
  // Look up destinations for listed stops we haven't seen recently (one call per stop, max 8 at a time).
  // Empty results are cached briefly and failures back off, so re-renders don't re-query the same stops.
  async function loadDests(places) {
    const todo = places.filter(p => !state.destsLoading.has(p.key) && !destsFresh(state.dests[p.key]) && Date.now() >= (state.destsRetryAt.get(p.key) || 0)).slice(0, 8);
    await Promise.all(todo.map(async p => {
      state.destsLoading.add(p.key);
      try {
        saveDests(p.key, topDestinations(await stopTrips(p, 4)));
      } catch {
        state.destsRetryAt.set(p.key, Date.now() + RETRY_MS);
      } finally { state.destsLoading.delete(p.key); }
    }));
  }

  function placeHTML(p) {
    const fav = state.favs.includes(p.key);
    const isOpen = state.open.has(p.key);
    return `<article class="place" data-key="${esc(p.key)}">
      <header>
        <button class="row" data-act="toggle" aria-expanded="${isOpen}">
          <span class="glyph m-${esc(p.mode)}" aria-hidden="true">${modeIcon(p.mode)}</span>
          <span class="nm"><strong>${esc(p.name)}</strong>
            <small>${esc(MODE_LABEL[p.mode])}${p.code ? ' · Stop ' + esc(p.code) : ''}${p.dist != null ? ' · ' + fmtDist(p.dist) : ''}</small>
            <small class="to">${destsText(p.key)}</small></span>
        </button>
        <button class="star" data-act="fav" aria-pressed="${fav}" aria-label="${fav ? 'Remove from' : 'Add to'} favourites">${fav ? '★' : '☆'}</button>
      </header>
      <div class="dep" ${isOpen ? '' : 'hidden'}>${isOpen ? boardHTML(p.key) : ''}
        <a class="map" href="https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lon}&travelmode=walking">Walk there</a>
      </div>
    </article>`;
  }

  function renderBoard(key) {
    const el = document.querySelector(`.place[data-key="${CSS.escape(key)}"] .dep`);
    if (el && state.open.has(key)) el.innerHTML = boardHTML(key) + el.querySelector('.map').outerHTML;
  }

  function list() {
    if (state.view === 'favs') return state.favs.map(k => state.placeByKey.get(k)).filter(Boolean)
      .map(p => state.pos ? { ...p, dist: dist(p) } : p);
    if (state.view === 'search') return searchPlaces(state.places, $('#q').value).map(p => state.pos ? { ...p, dist: dist(p) } : p);
    if (!state.pos) return [];
    return nearest(state.places, state.pos.lat, state.pos.lon, { mode: state.mode });
  }
  const dist = p => nearest([p], state.pos.lat, state.pos.lon, { maxM: Infinity })[0].dist;

  function render() {
    if (!active()) return;
    document.querySelectorAll('nav [data-view]').forEach(b => b.setAttribute('aria-current', b.dataset.view === state.view));
    $('#modes').hidden = state.view !== 'nearby';
    $('#searchbar').hidden = state.view !== 'search';
    document.querySelectorAll('#modes button').forEach(b => b.setAttribute('aria-pressed', b.dataset.mode === state.mode));
    const items = list();
    let empty = '', scan = '';
    if (!items.length) {
      if (state.view === 'favs') empty = 'No favourites yet. Tap the star on any stop to keep it here.';
      else if (state.view === 'search') empty = $('#q').value ? 'No stops match.' : 'Search by stop name or the 4 to 5 digit stop number on the sign.';
      else if (state.locError) empty = state.locError;
      else if (!state.pos) scan = 'Finding you…';
      else if (!state.places.length) scan = 'Loading stops near you…';
      else empty = 'No stops within 1.5 km.';
    }
    $('#list').innerHTML = scan ? scannerHTML(scan)
      : empty ? `<p class="empty">${esc(empty)}</p>` : items.map(placeHTML).join('');
    if (items.length && !document.hidden) loadDests(items);
  }

  // Radar sweep shown in the list while waiting for a GPS fix or the stops list
  function scannerHTML(label) {
    return `<div class="scan" role="status">
      <div class="radar" aria-hidden="true"><i></i><i></i><i></i><b></b><span></span></div>
      <p>${esc(label)}</p></div>`;
  }

  // ---------- event banner ----------
  // Events come from AT service alerts (no event field exists; see normaliseEventAlerts). Only normalised events are stored.
  async function loadAlerts() {
    if (!active() || document.hidden || state.alertsLoading) return;
    const now = Date.now();
    if (now - (state.alerts.t || 0) < ALERTS_TTL || now < state.alertsRetryAt) return;
    state.alertsLoading = true;
    try {
      const json = await api('/realtime/legacy/servicealerts');
      state.alerts = { t: Date.now(), events: normaliseEventAlerts(json, Math.floor(Date.now() / 1000)) };
      if (!state.demo) store.set('at.alerts', state.alerts);
    } catch {
      state.alertsRetryAt = Date.now() + RETRY_MS; // keep showing the last good copy, quietly
    } finally { state.alertsLoading = false; }
    renderEvents();
  }

  function renderEvents() {
    const box = $('#events');
    const nowSec = Math.floor(Date.now() / 1000);
    const evs = currentEvents(state.alerts.events, nowSec);
    if (!active() || !evs.length) { box.hidden = true; document.documentElement.style.removeProperty('--ev-h'); return; }
    const when = e => formatEventWhen(e.start, e.end, nowSec);
    const [first] = evs;
    $('#evtoggle').innerHTML = `<span class="evtag">EVENT</span><span class="evtxt"><strong>${esc(first.title)}</strong>
      <small>${[first.venue, when(first)].filter(Boolean).map(esc).join(' · ')}</small>${evs.length > 1 ? `<small class="evmore">${evs.length} events this week</small>` : ''}</span><span class="evchev" aria-hidden="true"></span>`;
    $('#evlist').innerHTML = evs.map(e => `<li><strong>${esc(e.title)}</strong><small>${esc(e.venue)}</small><small>${esc(when(e))}</small></li>`).join('');
    const collapsed = eventsCollapsed(evs, evCollapsed);
    $('#evtoggle').setAttribute('aria-expanded', state.evOpen);
    $('#evlist').hidden = !state.evOpen;
    $('#evwrap').hidden = collapsed;
    const chip = $('#evchip');
    chip.hidden = !collapsed;
    chip.setAttribute('aria-label', `Show ${evs.length} ${evs.length === 1 ? 'event' : 'events'}`);
    $('#evchipn').textContent = `Events (${evs.length})`;
    box.classList.toggle('collapsed', collapsed);
    box.hidden = false;
    measureBars();
  }
  // Keep the banner flush above the nav, and the page padded so neither hides the last card
  function measureBars() {
    const root = document.documentElement.style;
    const nav = $('nav');
    if (!nav.hidden) root.setProperty('--nav-h', nav.offsetHeight + 'px');
    const box = $('#events');
    if (box.hidden) root.removeProperty('--ev-h'); else root.setProperty('--ev-h', box.offsetHeight + 'px');
  }
  if (window.ResizeObserver) { const ro = new ResizeObserver(measureBars); ro.observe($('nav')); ro.observe($('#events')); }
  window.addEventListener('resize', measureBars);
  $('#evtoggle').addEventListener('click', () => { state.evOpen = !state.evOpen; renderEvents(); });
  function setCollapsed(on) {
    const ids = currentEvents(state.alerts.events, Date.now() / 1000).map(e => e.id);
    evCollapsed = on ? [...new Set([...evCollapsed, ...ids])] : evCollapsed.filter(id => !ids.includes(id));
    try { localStorage.setItem('at.evcollapsed', JSON.stringify(evCollapsed.slice(-50))); } catch { /* ignore */ }
    state.evOpen = false;
    renderEvents();
  }
  $('#evclose').addEventListener('click', () => { setCollapsed(true); $('#evchip').focus(); });
  $('#evchip').addEventListener('click', () => { setCollapsed(false); $('#evtoggle').focus(); });

  // ---------- location ----------
  // Fresh fix on start, on return to the app, and on the "update location" button.
  // Android often pauses watchPosition in the background and never resumes it, so we restart it.
  let watchId = null;
  function onFix(p) {
    const first = !state.pos;
    state.locError = '';
    state.pos = { lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy, at: Date.now() };
    $('#relocate').classList.remove('busy');
    showFix();
    if (first || state.view === 'nearby') render();
  }
  function onFixError(e) {
    $('#relocate').classList.remove('busy');
    if (state.pos) { showFix(); return; } // keep the last good fix
    state.locError = e.code === 1 ? 'Location is blocked. Allow it for this site in your browser settings, or use Search.' : 'Couldn\'t get a GPS fix. Try again outside, or use Search.';
    status('');
    render();
  }
  function locate() {
    if (state.demo) { demoFix(); return; } // fixed sample position: no permission prompt
    if (!('geolocation' in navigator)) { status('This browser has no location access. Use Search instead.', 'warn'); return; }
    const opts = { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 };
    $('#relocate').classList.add('busy');
    if (state.pos) status('Updating your location…');
    if (watchId != null) navigator.geolocation.clearWatch(watchId);
    navigator.geolocation.getCurrentPosition(onFix, onFixError, opts);
    watchId = navigator.geolocation.watchPosition(onFix, onFixError, { ...opts, maximumAge: 5000 });
  }
  function demoFix() {
    if (watchId != null) { navigator.geolocation?.clearWatch(watchId); watchId = null; }
    const first = !state.pos;
    state.locError = '';
    state.pos = { lat: DEMO_POS.lat, lon: DEMO_POS.lon, acc: 0, at: Date.now() };
    $('#relocate').classList.remove('busy');
    showFix();
    if (first || state.view === 'nearby') render();
  }
  function showFix() {
    if (!state.pos) return;
    if (state.demo) { status('Demo location: central Auckland'); return; }
    const secs = Math.round((Date.now() - state.pos.at) / 1000);
    const age = secs < 20 ? 'just now' : secs < 90 ? `${secs} s ago` : `${Math.round(secs / 60)} min ago`;
    status(`Your location: within ${Math.round(state.pos.acc)} m, ${age}`, secs > 120 ? 'warn' : '');
  }
  setInterval(() => { if (!document.hidden) showFix(); }, 15000);

  // ---------- events ----------
  document.addEventListener('click', e => {
    const btn = e.target.closest('button');
    if (!btn) return;
    if (btn.dataset.view) { location.hash = btn.dataset.view; return; }
    if (btn.dataset.mode) { state.mode = btn.dataset.mode; store.set('at.mode', state.mode); render(); return; }
    const key = btn.closest('.place')?.dataset.key;
    if (btn.dataset.act === 'toggle' && key) {
      state.open.has(key) ? state.open.delete(key) : state.open.add(key);
      render();
      if (state.open.has(key)) refreshBoard(key);
    }
    if (btn.dataset.act === 'fav' && key) {
      state.favs = state.favs.includes(key) ? state.favs.filter(k => k !== key) : [...state.favs, key];
      store.set(favsKey(), state.favs);
      render();
    }
  });
  // Logo works as a home button: back to Nearby, scrolled to the top
  $('#home').addEventListener('click', e => {
    e.preventDefault();
    if (location.hash !== '#nearby') location.hash = 'nearby';
    else { state.view = 'nearby'; render(); }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
  $('#relocate').addEventListener('click', () => { locate(); });
  window.addEventListener('hashchange', () => { state.view = location.hash.slice(1) || 'nearby'; render(); });
  $('#q').addEventListener('input', render);
  // Filter pills: drop the icons (never clip a pill) when the labels need the room, e.g. narrow screen or enlarged text
  const modesEl = $('#modes');
  const fitModes = () => {
    if (modesEl.hidden) return;
    modesEl.classList.remove('noico');
    const tight = () => [...modesEl.children].some(b => b.scrollWidth > b.clientWidth) || modesEl.scrollWidth > modesEl.clientWidth;
    if (tight()) modesEl.classList.add('noico');
  };
  if (window.ResizeObserver) new ResizeObserver(fitModes).observe(modesEl);
  window.addEventListener('resize', fitModes);
  document.fonts?.ready.then(fitModes);
  // ---------- key ----------
  function askForKey(msg) {
    $('#keymsg').textContent = msg || '';
    $('#keygate').hidden = false;
    $('#app').hidden = true;
    $('#modes').hidden = $('#searchbar').hidden = true;
    $('nav').hidden = true;
    $('#events').hidden = true;
    setDemoUI();
  }
  // Marker and relocate button reflect demo mode
  function setDemoUI() {
    $('#demobar').hidden = !state.demo;
    $('#relocate').disabled = state.demo;
    $('#relocate').setAttribute('aria-label', state.demo ? 'Location is fixed in demo mode' : 'Update my location');
  }
  // Start the demo: sample data only. The saved key (if any) is left alone.
  function enterDemo() {
    state.demo = true;
    store.set('at.demo', true);
    resetData();
    state.favs = store.get('at.demofavs', []);
    state.alerts = { t: 0, events: [] };
    $('#keygate').hidden = true;
    $('#app').hidden = false;
    $('nav').hidden = false;
    setDemoUI();
    locate();
    render();
    renderEvents();
    boot();
  }
  // Leave the demo and go back to the key screen
  function exitDemo(msg) {
    state.demo = false;
    try { localStorage.removeItem('at.demo'); } catch {}
    resetData();
    state.favs = store.get('at.favs', []);
    state.alerts = store.get('at.alerts', { t: 0, events: [] });
    for (const k of Object.keys(state.dests)) if (k.startsWith('demo-')) delete state.dests[k];
    $('#relocate').classList.remove('busy');
    askForKey(msg);
  }
  // Forget everything loaded for the previous data source
  function resetData() {
    state.places = []; state.placeByKey = new Map(); state.routes = new Map(); state.pos = null; state.locError = '';
    state.open = new Set(); state.boards = new Map(); state.destsLoading = new Set(); state.destsRetryAt = new Map();
    state.evOpen = false; state.alertsRetryAt = 0;
    if (watchId != null) { navigator.geolocation?.clearWatch(watchId); watchId = null; }
    status('');
  }
  async function saveKey(value) {
    state.key = value.trim();
    store.set('at.key', state.key);
    try { localStorage.removeItem('at.demo'); } catch {} // a real key switches the demo off
    state.demo = false;
    $('#keygate').hidden = true;
    $('#app').hidden = false;
    $('nav').hidden = false;
    render();
    renderEvents();
    await boot();
  }
  $('#keyform').addEventListener('submit', e => {
    e.preventDefault();
    const v = $('#keyin').value.trim();
    if (!/^[0-9a-f]{32}$/i.test(v)) { $('#keymsg').textContent = 'That doesn\'t look like an AT key: it should be 32 letters and numbers.'; return; }
    $('#keyin').value = '';
    saveKey(v);
  });
  $('#forget').addEventListener('click', () => {
    try { localStorage.removeItem('at.key'); localStorage.removeItem('at.apiBase'); } catch {}
    state.key = '';
    $('#cfg').open = false;
    if (state.demo) exitDemo('Left the demo. Paste a key to use real departures.');
    else askForKey('Key removed from this device.');
  });
  $('#trydemo').addEventListener('click', enterDemo);
  $('#exitdemo').addEventListener('click', () => exitDemo());

  // live refresh every 30 s while visible
  // Only calls the API while the app is on screen. Locked phone, other app or
  // background tab = no calls. Coming back refreshes at once if the data is stale.
  setInterval(() => { if (!document.hidden) state.open.forEach(refreshBoard); }, 30000);
  // Alerts: the 15 min cache decides whether this actually calls AT; re-render so ended events drop off
  setInterval(() => { if (!document.hidden) { loadAlerts(); renderEvents(); } }, 60000);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    if (active()) { locate(); loadAlerts(); renderEvents(); }
    state.open.forEach(k => { if (Date.now() - (state.boards.get(k)?.at || 0) > 30000) refreshBoard(k); });
  });

  async function boot() {
    loadAlerts();
    try { await loadStatic(); render(); }
    catch (e) { if (active() && !state.demo) status(`Can't reach Auckland Transport right now (${e.message}).`, 'err'); }
  }

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  try { localStorage.removeItem('at.apiBase'); } catch {}
  setDemoUI();
  locate();
  if (active()) { render(); renderEvents(); boot(); } else askForKey();
}
