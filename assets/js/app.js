/* ==========================================================================
   Spoj — odjezdy MHD v Praze s živou mapou
   --------------------------------------------------------------------------
   Bez API klíče se odjezdy i polohy vlaků počítají z orientačního modelu
   intervalů (špička / sedlo / večer / víkend) nad skutečnou geometrií tratí
   z OpenStreetMap. S klíčem Golemio se odjezdy načítají živě z PID.
   ========================================================================== */
(() => {
  'use strict';

  // Zvolené město (nastavuje zavaděč v index.html); metro má jen Praha
  const CITY = window.SPOJ_CITY || { id: 'praha', name: 'Praha', metro: true, source: 'PID' };
  const DATA = (CITY.metro && window.METRO_DATA) || { lines: {}, stations: {} };
  const LINE_IDS = DATA.lines.A ? ['A', 'B', 'C'] : [];
  const IS_PRAGUE = CITY.id === 'praha';

  /* ---------- Konfigurace ---------- */

  const PALETTE = {
    light: {
      A: '#00a562', B: '#f2b000', C: '#e2231a',
      node: '#ffffff', xfer: '#0f172a', label: '#0f172a', halo: 'rgba(255,255,255,0.96)',
      casing: '#ffffff', labelDim: 'rgba(15,23,42,0.35)', labelSub: '#4b5567',
    },
    dark: {
      A: '#1fc27a', B: '#ffc629', C: '#ff4d40',
      node: '#151a22', xfer: '#eef2f7', label: '#eef2f7', halo: 'rgba(11,14,19,0.94)',
      casing: '#0b0e13', labelDim: 'rgba(238,242,247,0.35)', labelSub: '#a4aebe',
    },
  };
  const MAP_STYLES = {
    light: 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json',
    dark: 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json',
  };
  const FONT_BOLD = ['Montserrat SemiBold', 'Open Sans Bold', 'Noto Sans Regular', 'Noto Sans CJK JP Regular'];
  const FONT_MED = ['Montserrat Medium', 'Open Sans Regular', 'Noto Sans Regular', 'Noto Sans CJK JP Regular'];

  // Jízdní doba konečná–konečná (min), pobyt ve stanici (s)
  const RUN_MINUTES = { A: 30, B: 41, C: 36 };
  const DWELL = 25;
  const DWELL_XFER = 35;
  const ACCEL_OVERHEAD = 28;
  const SERVICE_START = 4 * 3600 + 40 * 60;  // první odjezdy z konečných
  const LAST_ORIGIN = 23 * 3600 + 56 * 60;   // poslední odjezdy z konečných
  const LINE_PHASE = { A: 0, B: 70, C: 130 };
  const DIR_PHASE = 95;

  // Intervaly v minutách od daného času (min od půlnoci)
  const HEADWAYS = {
    weekday: [
      [4 * 60 + 40, { A: 7, B: 7, C: 6 }],
      [5 * 60 + 30, { A: 4, B: 4, C: 3.5 }],
      [6 * 60 + 15, { A: 2.5, B: 2.75, C: 2.25 }],
      [8 * 60 + 45, { A: 4, B: 4.5, C: 3.5 }],
      [14 * 60, { A: 3.5, B: 3.5, C: 3 }],
      [15 * 60, { A: 2.75, B: 3, C: 2.5 }],
      [18 * 60 + 30, { A: 4, B: 4.5, C: 4 }],
      [20 * 60, { A: 6, B: 7, C: 6 }],
      [22 * 60 + 30, { A: 8, B: 8, C: 8 }],
      [23 * 60 + 15, { A: 10, B: 10, C: 10 }],
    ],
    weekend: [
      [4 * 60 + 40, { A: 10, B: 10, C: 10 }],
      [7 * 60, { A: 8, B: 8, C: 7 }],
      [9 * 60, { A: 6, B: 7, C: 6 }],
      [20 * 60, { A: 8, B: 8, C: 7.5 }],
      [23 * 60, { A: 10, B: 10, C: 10 }],
    ],
  };

  const VIEW3D_PITCH = 52;
  const POPULAR = ['Můstek', 'Muzeum', 'Florenc', 'Anděl', 'Dejvická', 'Hlavní nádraží', 'Náměstí Republiky', 'I. P. Pavlova'];
  const LIVE_URL = 'https://api.golemio.cz/v2/pid/departureboards';
  const LIVE_POLL_MS = 20000;

  const ICON = {
    chevR: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>',
    chevD: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>',
    chevU: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 15l6-6 6 6"/></svg>',
    chevL: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>',
    star: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.6l2.6 5.2 5.8.9-4.2 4.1 1 5.7L12 16.8l-5.2 2.7 1-5.7-4.2-4.1 5.8-.9z"/></svg>',
    transfer: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4 3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7"/></svg>',
    flag: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 21V4h11l-2 4 2 4H5"/></svg>',
    walk: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="13" cy="4.5" r="1.8"/><path d="M9 21l2.5-6.5L14 17v4M7.5 12l2.5-4 4 1 2 3M11.5 14.5l1-5.5"/></svg>',
    route: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="6" r="2.5"/><path d="M8.5 18H15a3.5 3.5 0 0 0 0-7H9a3.5 3.5 0 0 1 0-7h6.5"/></svg>',
    tram: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 2.5h6M12 2.5v3.5"/><rect x="5.5" y="6" width="13" height="12.5" rx="3"/><path d="M5.5 12h13M8.5 21.5l1.2-3M15.5 21.5l-1.2-3"/><path d="M9 15.3h.01M15 15.3h.01" stroke-width="2.6"/></svg>',
    bus: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4.5" y="3.5" width="15" height="15" rx="3"/><path d="M4.5 11h15M8 21.5v-3M16 21.5v-3"/><path d="M8.3 15h.01M15.7 15h.01" stroke-width="2.6"/></svg>',
    trolley: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 7 13 1.5M11 7l5-5.5"/><rect x="4.5" y="7" width="15" height="12" rx="3"/><path d="M4.5 12.5h15M8 22v-3M16 22v-3"/></svg>',
  };

  /* ---------- Pomocné funkce ---------- */

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad = (n) => String(n).padStart(2, '0');
  const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const slugify = (s) => norm(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const badge = (id, size) => `<span class="lb${size ? ' lb-' + size : ''}" data-line="${id}">${id}</span>`;
  const plural = (n, one, few, many) => (n === 1 ? one : n >= 2 && n <= 4 ? few : many);
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

  function setHTML(el, html) {
    if (el && el.__h !== html) { el.innerHTML = html; el.__h = html; }
  }
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* ignore */ } },
  };

  function fmtTime(t) {
    let s = Math.floor(t + 1e-6);
    s = ((s % 86400) + 86400) % 86400;
    return `${Math.floor(s / 3600)}:${pad(Math.floor(s / 60) % 60)}`;
  }
  function fmtIn(sec) {
    if (sec < 60) return '<1 min';
    const m = Math.floor(sec / 60);
    if (m < 60) return `${m} min`;
    const h = Math.floor(m / 60);
    return `${h} h ${m % 60 ? (m % 60) + ' min' : ''}`.trim();
  }
  function fmtHeadway(h) {
    const r = Math.round(h * 2) / 2;
    return String(r).replace('.', ',');
  }
  function fmtDist(m) {
    return m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1).replace('.', ',')} km`;
  }

  /* ---------- Geometrie ---------- */

  const KX = 6371000 * Math.cos((50.08 * Math.PI) / 180) * (Math.PI / 180);
  const KY = 6371000 * (Math.PI / 180);
  const toXY = (ll) => [ll[0] * KX, ll[1] * KY];
  const toLL = (x, y) => [x / KX, y / KY];
  const distM = (a, b) => Math.hypot((a[0] - b[0]) * KX, (a[1] - b[1]) * KY);

  function projectOnto(line, p) {
    const { xy, cum } = line;
    let best = Infinity;
    let bestD = 0;
    for (let i = 0; i < xy.length - 1; i++) {
      const ax = xy[i][0], ay = xy[i][1];
      const dx = xy[i + 1][0] - ax, dy = xy[i + 1][1] - ay;
      const L2 = dx * dx + dy * dy;
      const t = L2 ? Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - ay) * dy) / L2)) : 0;
      const qx = ax + t * dx, qy = ay + t * dy;
      const d = (qx - p[0]) ** 2 + (qy - p[1]) ** 2;
      if (d < best) { best = d; bestD = cum[i] + t * Math.sqrt(L2); }
    }
    return bestD;
  }

  function pointAt(line, d) {
    const { xy, cum } = line;
    d = Math.max(0, Math.min(line.length, d));
    let lo = 0, hi = cum.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] <= d) lo = mid; else hi = mid;
    }
    const seg = cum[hi] - cum[lo] || 1;
    const f = (d - cum[lo]) / seg;
    const x = xy[lo][0] + (xy[hi][0] - xy[lo][0]) * f;
    const y = xy[lo][1] + (xy[hi][1] - xy[lo][1]) * f;
    const bearing = (Math.atan2(xy[hi][0] - xy[lo][0], xy[hi][1] - xy[lo][1]) * 180) / Math.PI;
    return { ll: toLL(x, y), bearing };
  }

  /* ---------- Model sítě ---------- */

  const LINES = {};
  const STATIONS = {};
  const BY_SLUG = {};

  function makeDir(line, order) {
    const arr = [], dep = [];
    let t = 0;
    order.forEach((si, k) => {
      if (k > 0) t += line.run[Math.min(si, order[k - 1])];
      arr.push(t);
      if (k > 0 && k < order.length - 1) t += line.dwell[si];
      dep.push(t);
    });
    const posOf = [];
    order.forEach((si, k) => { posOf[si] = k; });
    return {
      order, arr, dep, posOf, total: t,
      origin: line.names[order[0]],
      dest: line.names[order[order.length - 1]],
    };
  }

  for (const id of LINE_IDS) {
    const src = DATA.lines[id];
    const xy = src.coords.map(toXY);
    const cum = [0];
    for (let i = 1; i < xy.length; i++) cum.push(cum[i - 1] + Math.hypot(xy[i][0] - xy[i - 1][0], xy[i][1] - xy[i - 1][1]));
    const line = { id, names: src.stations, coords: src.coords, xy, cum, length: cum[cum.length - 1] };
    line.stDist = line.names.map((n) => projectOnto(line, toXY(DATA.stations[n].pos[id])));
    line.stLL = line.stDist.map((d) => pointAt(line, d).ll);

    const n = line.names.length;
    line.dwell = line.names.map((nm, i) => (i === 0 || i === n - 1 ? 0 : DATA.stations[nm].lines.length > 1 ? DWELL_XFER : DWELL));
    const seg = [];
    for (let i = 0; i < n - 1; i++) seg.push(line.stDist[i + 1] - line.stDist[i]);
    const totalLen = seg.reduce((a, b) => a + b, 0);
    const dwellSum = line.dwell.reduce((a, b) => a + b, 0);
    const v = totalLen / (RUN_MINUTES[id] * 60 - dwellSum - ACCEL_OVERHEAD * (n - 1));
    line.run = seg.map((d) => ACCEL_OVERHEAD + d / v);
    line.routeKm = totalLen / 1000;
    const idx = [...Array(n).keys()];
    line.dirs = [makeDir(line, idx), makeDir(line, idx.slice().reverse())];
    LINES[id] = line;

    line.names.forEach((name, i) => {
      const st = (STATIONS[name] ||= { name, slug: slugify(name), lines: [], idx: {}, pos: {}, key: norm(name) });
      st.lines.push(id);
      st.idx[id] = i;
      st.pos[id] = line.stLL[i];
    });
  }
  for (const st of Object.values(STATIONS)) {
    const ps = Object.values(st.pos);
    st.center = [ps.reduce((a, p) => a + p[0], 0) / ps.length, ps.reduce((a, p) => a + p[1], 0) / ps.length];
    st.xfer = st.lines.length > 1;
    st.terminusOf = st.lines.filter((l) => st.idx[l] === 0 || st.idx[l] === LINES[l].names.length - 1);
    BY_SLUG[st.slug] = st;
  }
  const STATION_LIST = Object.values(STATIONS).sort((a, b) => a.name.localeCompare(b.name, 'cs'));

  /* ---------- Místa: stanice metra + zastávky tramvají, autobusů a trolejbusů ---------- */

  const SF = window.Surface || null;
  const PLACES = {};
  for (const st of STATION_LIST) {
    PLACES[st.name] = { name: st.name, slug: st.slug, key: st.key, metro: st, node: null, center: st.center };
  }
  if (SF) {
    for (const nd of SF.nodes) {
      const p = PLACES[nd.name];
      if (p) p.node = nd;
      else PLACES[nd.name] = { name: nd.name, slug: slugify(nd.name), key: norm(nd.name), metro: null, node: nd, center: nd.ll };
    }
  }
  for (const p of Object.values(PLACES)) {
    p.modes = p.node ? p.node.modes : 0;   // 1 = tramvaj, 2 = autobus, 4 = trolejbus
    BY_SLUG[p.slug] = p;
  }
  const PLACE_LIST = Object.values(PLACES).sort((a, b) => a.name.localeCompare(b.name, 'cs'));
  const SF_MODES = ['tram', 'bus', 'trolley'];
  const MODE_BIT = { tram: 1, bus: 2, trolley: 4 };
  const MODE = {
    tram: { label: 'Tramvaje', short: 'Tram', color: '#7a0603', map: { light: '#a31d17', dark: '#e2554d' }, body: '#c8102e' },
    bus: { label: 'Autobusy', short: 'Bus', color: '#007da8', map: { light: '#0a86b5', dark: '#41b3e0' }, body: '#0b7fb0' },
    trolley: { label: 'Trolejbusy', short: 'Trolejbus', color: '#80166f', map: { light: '#8f2a80', dark: '#d070c2' }, body: '#8a1d79' },
  };
  const routeBadge = (r, size) => `<span class="rb${size ? ' rb-' + size : ''}${r.night ? ' night' : ''}" data-mode="${r.mode}">${esc(r.name)}</span>`;
  const modeIcon = (m) => `<span class="mi" data-mode="${m}">${ICON[m]}</span>`;
  const placeModes = (p) => SF_MODES.filter((m) => p.modes & MODE_BIT[m]);
  // Filtr zobrazení: metro / tramvaje / autobusy (trolejbusy patří k autobusům)
  const modeKey = (m) => m;
  const FILTER_LABEL = { metro: 'metro', tram: 'tramvaje', bus: 'autobusy', trolley: 'trolejbusy' };
  const placeKeys = (p) => [...(p.metro ? ['metro'] : []), ...new Set(placeModes(p).map(modeKey))];
  const POPULAR_BY = IS_PRAGUE ? {
    metro: POPULAR,
    tram: ['Národní třída', 'Václavské náměstí', 'Karlovo náměstí', 'Anděl', 'Malostranské náměstí', 'Lazarská', 'Palmovka', 'Hlavní nádraží'],
    bus: ['Anděl', 'Dejvická', 'Smíchovské nádraží', 'Florenc', 'Kobylisy', 'Nádraží Holešovice', 'Černý Most', 'Letňany'],
  } : { metro: [], tram: SF ? SF.popular('tram') : [], bus: SF ? SF.popular('bus') : [] };
  POPULAR_BY.trolley = SF ? SF.popular('trolley') : [];
  // Druhy dopravy, které ve městě jezdí
  const AVAILABLE_MODES = [
    ...(LINE_IDS.length ? ['metro'] : []),
    ...(SF && SF.routes.some((r) => r.mode === 'tram') ? ['tram'] : []),
    ...(SF && SF.routes.some((r) => r.mode === 'trolley') ? ['trolley'] : []),
    ...(SF && SF.routes.some((r) => r.mode === 'bus') ? ['bus'] : []),
  ];
  const FAV_KEY = IS_PRAGUE ? 'metropy.favs' : `metropy.favs.${CITY.id}`;

  /* ---------- Čas (Europe/Prague) ---------- */

  const WD = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const WD_CS = ['pondělí', 'úterý', 'středa', 'čtvrtek', 'pátek', 'sobota', 'neděle'];
  const MONTH_CS = ['ledna', 'února', 'března', 'dubna', 'května', 'června', 'července', 'srpna', 'září', 'října', 'listopadu', 'prosince'];
  const partsFmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Prague', year: 'numeric', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: 'numeric', second: 'numeric', weekday: 'short', hourCycle: 'h23',
  });
  let clockCache = null;

  /** Servisní čas: sekundy od půlnoci provozního dne (po půlnoci > 86400). */
  function now(ms = Date.now()) {
    const s = Math.floor(ms / 1000);
    if (!clockCache || clockCache.s !== s) {
      const p = {};
      for (const x of partsFmt.formatToParts(new Date(s * 1000))) p[x.type] = x.value;
      const h = +p.hour % 24, mi = +p.minute, sec = +p.second;
      const realWd = WD.indexOf(p.weekday);
      let sod = h * 3600 + mi * 60 + sec;
      let wd = realWd;
      if (h < 3) { sod += 86400; wd = (wd + 6) % 7; }
      clockCache = { s, sod, wd, realWd, h, mi, sec, day: +p.day, month: +p.month };
    }
    const c = clockCache;
    return { t: c.sod + (ms - c.s * 1000) / 1000, wd: c.wd, dayType: c.wd >= 5 ? 'weekend' : 'weekday', c, ms };
  }

  /* ---------- Jízdní řád (model) ---------- */

  function headwayAt(id, minuteOfDay, dayType) {
    let h = 10;
    for (const [m, v] of HEADWAYS[dayType]) {
      if (minuteOfDay >= m) h = v[id]; else break;
    }
    return h;
  }

  const originCache = new Map();
  function origins(id, dir, dayType) {
    const key = id + dir + dayType;
    let o = originCache.get(key);
    if (!o) {
      o = [];
      let t = SERVICE_START + LINE_PHASE[id] + (dir ? DIR_PHASE : 0);
      while (t <= LAST_ORIGIN) {
        o.push(t);
        t += Math.round(headwayAt(id, t / 60, dayType) * 60);
      }
      originCache.set(key, o);
    }
    return o;
  }

  function profile(f) {
    const a = 0.22, vmax = 1 / (1 - a);
    if (f <= 0) return 0;
    if (f >= 1) return 1;
    if (f < a) return (0.5 * vmax * f * f) / a;
    if (f > 1 - a) { const g = 1 - f; return 1 - (0.5 * vmax * g * g) / a; }
    return 0.5 * vmax * a + vmax * (f - a);
  }

  /** Stav vlaku `e` sekund po odjezdu z výchozí konečné. k = pořadí stanice ve směru jízdy. */
  function trainState(line, dir, e) {
    const D = line.dirs[dir];
    const last = D.order.length - 1;
    let k = 0;
    while (k < last && D.arr[k + 1] <= e) k++;
    if (k === last || e < D.dep[k]) {
      return { k, f: 0, dwell: true, dist: line.stDist[D.order[k]] };
    }
    const f = profile((e - D.dep[k]) / (D.arr[k + 1] - D.dep[k]));
    const d0 = line.stDist[D.order[k]], d1 = line.stDist[D.order[k + 1]];
    return { k, f, dwell: false, dist: d0 + (d1 - d0) * f };
  }

  function activeTrains(line, dir, n) {
    const O = origins(line.id, dir, n.dayType);
    const total = line.dirs[dir].total;
    const out = [];
    for (const T of O) {
      if (T > n.t) break;
      if (n.t - T <= total) out.push({ T, ...trainState(line, dir, n.t - T) });
    }
    return out;
  }

  function modelDepartures(line, dir, si, n, max = 6) {
    const D = line.dirs[dir];
    const k = D.posOf[si];
    if (k === D.order.length - 1) return [];
    const off = D.dep[k], offA = D.arr[k];
    const O = origins(line.id, dir, n.dayType);
    const target = n.t - 1 - off;
    let lo = 0, hi = O.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (O[mid] < target) lo = mid + 1; else hi = mid; }
    const out = [];
    for (let i = lo; i < O.length && out.length < max; i++) {
      out.push({ T: O[i], dep: O[i] + off, arr: O[i] + offA, last: i === O.length - 1 });
    }
    if (out.length < max && n.t > 12 * 3600) {
      const nextType = (n.wd + 1) % 7 >= 5 ? 'weekend' : 'weekday';
      const O2 = origins(line.id, dir, nextType);
      for (let i = 0; i < O2.length && out.length < max; i++) {
        const T = O2[i] + 86400;
        out.push({ T, dep: T + off, arr: T + offA, nextDay: true });
      }
    }
    if (out.length && out[0].dep - n.t > 40 * 60) out.forEach((d) => { d.night = true; });
    return out;
  }

  /* ---------- Stav aplikace ---------- */

  const prefersDark = matchMedia('(prefers-color-scheme: dark)');
  const state = {
    station: null,
    tab: 'station',
    line: 'A',
    focusLine: null,
    theme: store.get('metropy.theme', null) || (prefersDark.matches ? 'dark' : 'light'),
    themeExplicit: !!store.get('metropy.theme', null),
    favs: store.get(FAV_KEY, []).filter((n) => PLACES[n]),
    me: null,
    view3d: store.get('metropy.view3d', true) !== false,
    mode: 'metro',
    show: { metro: true, tram: false, bus: false, trolley: false },
    lineMode: 'metro',
    sfRoute: null,
    sfMore: false,
    token: store.get('metropy.golemioToken', '') || '',
    live: { data: null, error: null, loading: false, timer: null },
  };
  document.documentElement.dataset.theme = state.theme;
  {
    const saved = store.get('metropy.mode', 'metro');
    state.mode = AVAILABLE_MODES.includes(saved) ? saved : AVAILABLE_MODES[0] || 'metro';
    state.show = { metro: state.mode === 'metro', tram: state.mode === 'tram', bus: state.mode === 'bus', trolley: state.mode === 'trolley' };
    state.lineMode = state.mode;
  }

  /* ---------- Mapa ---------- */

  const panel = $('#panel');
  let map = null;
  let mapReady = false;
  let selMarker = null;
  let meMarker = null;
  let tip = null;

  const ALL_BOUNDS = !LINE_IDS.length && SF && SF.city ? SF.city.bounds : (() => {
    let w = 180, s = 90, e = -180, n = -90;
    for (const id of LINE_IDS) for (const [x, y] of DATA.lines[id].coords) { w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y); }
    return [[w, s], [e, n]];
  })();
  function lineBounds(id) {
    let w = 180, s = 90, e = -180, n = -90;
    for (const [x, y] of DATA.lines[id].coords) { w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y); }
    return [[w, s], [e, n]];
  }

  const FC = (features) => ({ type: 'FeatureCollection', features });
  const GEO = {
    lines: FC(LINE_IDS.map((id) => ({ type: 'Feature', properties: { line: id }, geometry: { type: 'LineString', coordinates: DATA.lines[id].coords } }))),
    stations: FC(STATION_LIST.flatMap((st) => st.lines.map((id) => ({
      type: 'Feature',
      properties: { name: st.name, line: id, xfer: st.xfer, lines: st.lines.join(',') },
      geometry: { type: 'Point', coordinates: st.pos[id] },
    })))),
    xfers: FC(STATION_LIST.filter((st) => st.xfer).map((st) => ({
      type: 'Feature',
      properties: { name: st.name, lines: st.lines.join(',') },
      geometry: { type: 'LineString', coordinates: st.lines.map((id) => st.pos[id]) },
    }))),
    labels: FC(STATION_LIST.map((st) => ({
      type: 'Feature',
      properties: { name: st.name, rank: st.xfer || st.terminusOf.length ? 2 : 1, lines: st.lines.join(',') },
      geometry: { type: 'Point', coordinates: st.center },
    }))),
  };

  function chevronImage(color) {
    const s = 48;
    const c = document.createElement('canvas');
    c.width = c.height = s;
    const g = c.getContext('2d');
    g.strokeStyle = color;
    g.lineWidth = 7;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.beginPath();
    g.moveTo(14, 29);
    g.lineTo(24, 18);
    g.lineTo(34, 29);
    g.stroke();
    return g.getImageData(0, 0, s, s);
  }

  const Z = (stops) => ['interpolate', ['exponential', 1.4], ['zoom'], ...stops];
  const lineColor = (P) => ['match', ['get', 'line'], 'A', P.A, 'B', P.B, P.C];

  /** Podkladová mapa CARTO má anglické popisky – přepneme na místní (české) názvy. */
  function localizeBaseLabels() {
    for (const l of map.getStyle().layers) {
      const tf = l.type === 'symbol' && l.layout && l.layout['text-field'];
      if (!tf) continue;
      const s = JSON.stringify(tf);
      if (s.includes('"name:en"')) {
        try { map.setLayoutProperty(l.id, 'text-field', JSON.parse(s.split('["get","name:en"]').join('["get","name"]'))); } catch (e) { /* ignore */ }
      }
    }
  }

  function addMetroLayers() {
    const P = PALETTE[state.theme];
    localizeBaseLabels();
    if (!map.hasImage('chev-w')) map.addImage('chev-w', chevronImage('#ffffff'), { pixelRatio: 2 });
    if (!map.hasImage('chev-d')) map.addImage('chev-d', chevronImage('#2b1d00'), { pixelRatio: 2 });

    for (const [k, v] of Object.entries(GEO)) if (!map.getSource(k)) map.addSource(k, { type: 'geojson', data: v });
    if (!map.getSource('trains')) map.addSource('trains', { type: 'geojson', data: FC([]) });

    const R = [10, 2.2, 12, 4, 14, 6.5, 16.5, 9];        // poloměr stanice
    const SW = [10, 1.4, 12, 2, 14, 2.6, 16.5, 3.2];     // obrys stanice
    const sum = (a, b, mul) => a.map((v, i) => (i % 2 ? (v + b[i]) * mul : v));
    if (SF) addSurfaceBaseLayers(P);

    map.addLayer({
      id: 'lines-casing', type: 'line', source: 'lines',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': P.casing, 'line-width': Z([10, 5, 12, 7.5, 14, 11, 16.5, 16]), 'line-opacity': 0.9 },
    });
    map.addLayer({
      id: 'lines', type: 'line', source: 'lines',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': lineColor(P), 'line-width': Z([10, 2.6, 12, 4.2, 14, 7, 16.5, 11]) },
    });
    map.addLayer({
      id: 'xfer-casing', type: 'line', source: 'xfers',
      layout: { 'line-cap': 'round' },
      paint: { 'line-color': P.xfer, 'line-width': Z(sum(R, SW, 2)) },
    });
    map.addLayer({
      id: 'xfer-fill', type: 'line', source: 'xfers',
      layout: { 'line-cap': 'round' },
      paint: { 'line-color': P.node, 'line-width': Z(R.map((v, i) => (i % 2 ? v * 2 : v))) },
    });
    map.addLayer({
      id: 'stations', type: 'circle', source: 'stations',
      paint: {
        'circle-radius': Z(R),
        'circle-color': P.node,
        'circle-stroke-color': ['case', ['get', 'xfer'], P.xfer, lineColor(P)],
        'circle-stroke-width': Z(SW),
      },
    });
    if (SF) addSurfaceStopLayers(P);
    map.addLayer({
      id: 'trains-halo', type: 'circle', source: 'trains',
      paint: {
        'circle-radius': Z([10, 8, 12, 11.5, 14, 15, 16.5, 20]),
        'circle-color': lineColor(P),
        'circle-opacity': 0.24,
        'circle-blur': 0.45,
      },
    });
    map.addLayer({
      id: 'trains', type: 'circle', source: 'trains',
      paint: {
        'circle-radius': Z([10, 4.4, 12, 6.4, 14, 8.6, 16.5, 11.5]),
        'circle-color': lineColor(P),
        'circle-stroke-color': P.casing,
        'circle-stroke-width': Z([10, 1.4, 14, 2.4]),
      },
    });
    map.addLayer({
      id: 'trains-dir', type: 'symbol', source: 'trains',
      layout: {
        'icon-image': ['get', 'chev'],
        'icon-rotate': ['get', 'bearing'],
        'icon-rotation-alignment': 'map',
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
        'icon-size': Z([10, 0.2, 12, 0.3, 14, 0.4, 16.5, 0.54]),
      },
    });
    const labelLayout = (size) => ({
      'text-field': ['get', 'name'],
      'text-font': FONT_BOLD,
      'text-size': Z(size),
      'text-variable-anchor': ['left', 'right', 'top', 'bottom', 'top-left', 'bottom-right', 'top-right', 'bottom-left'],
      'text-radial-offset': 0.95,
      'text-justify': 'auto',
      'text-max-width': 9,
      'text-padding': 3,
      'symbol-sort-key': ['-', 0, ['get', 'rank']],
    });
    const labelPaint = { 'text-color': P.label, 'text-halo-color': P.halo, 'text-halo-width': 1.7, 'text-halo-blur': 0.4 };
    map.addLayer({
      id: 'labels-minor', type: 'symbol', source: 'labels', minzoom: 11.9,
      filter: ['==', ['get', 'rank'], 1],
      layout: { ...labelLayout([12, 10.5, 14, 12.5, 16, 14]), 'text-font': FONT_MED },
      paint: labelPaint,
    });
    map.addLayer({
      id: 'labels-major', type: 'symbol', source: 'labels', minzoom: 10.2,
      filter: ['==', ['get', 'rank'], 2],
      layout: labelLayout([10, 10.5, 13, 12.5, 16, 14.5]),
      paint: labelPaint,
    });
    map.addLayer({
      id: 'label-selected', type: 'symbol', source: 'labels',
      filter: ['==', ['get', 'name'], ''],
      layout: {
        ...labelLayout([10, 12.5, 13, 14.5, 16, 17]),
        'text-allow-overlap': true,
        'text-radial-offset': 1.4,
        'text-variable-anchor': ['left', 'right', 'top', 'bottom'],
      },
      paint: { ...labelPaint, 'text-halo-width': 2.2 },
    });

    if (SF) addSurfaceVehicleLayers(P);

    if (HAS_3D) {
      try {
        trainLayer = createTrainLayer();
        map.addLayer(trainLayer, 'labels-minor');
      } catch (e) {
        trainLayer = null;
        console.warn('3D vlaky nejsou k dispozici:', e);
      }
    }

    mapReady = true;
    applySelectedLabel();
    applyFocus();
    applySurfaceVisibility();
    applyMetroVisibility();
    renderTrains(true);
  }

  /* ---------- 3D modely souprav (three.js ve vlastní vrstvě MapLibre) ---------- */

  const HAS_3D = typeof window.THREE !== 'undefined';
  let trainLayer = null;

  // Rozměry stylizovaného vozu (v metrech modelu); y = podél trati, z = nahoru
  const CAR = { W: 2.8, L: 6.4, PITCH: 6.8 };
  const MAX_TRAINS = 180;
  const MAX_CARS = MAX_TRAINS * 3;
  // Šířka soupravy na obrazovce (px) podle zoomu — modely se chovají jako ikony
  const TRAIN_WIDTH_PX = [[10, 8], [12, 10], [14, 13], [16, 17], [18, 22]];
  // Tramvaje a autobusy: od jakého zoomu je kreslit a jak velké
  const SF_MINZOOM = { tram: 12, bus: 12.5, trolley: 12 };
  const SF_WIDTH_PX = [[12, 6], [14, 8.5], [16, 12], [18, 17]];

  /** Vozidla MHD (tramvaje, autobusy, trolejbusy) v aktuálním výřezu mapy. */
  function surfaceInView(ms, z) {
    if (!SF || !map) return [];
    if (!state.show.tram && !state.show.bus && !state.show.trolley) return [];
    if (z < Math.min(SF_MINZOOM.tram, SF_MINZOOM.trolley)) return [];
    const b = map.getBounds();
    const w = b.getWest(), e = b.getEast(), so = b.getSouth(), no = b.getNorth();
    const px = (e - w) * 0.1, py = (no - so) * 0.1;
    const out = [];
    for (const v of SF.active(ms)) {
      const mode = v.route.mode;
      if (!state.show[mode] || z < SF_MINZOOM[mode]) continue;
      const st = SF.vehicleAt(v, ms);
      const p = SF.patPoint(st.pat, st.d);
      const x = p.ll[0], y = p.ll[1];
      if (x < w - px || x > e + px || y < so - py || y > no + py) continue;
      out.push({ v, st, p, mode });
    }
    return out;
  }

  function lerpStops(stops, z) {
    if (z <= stops[0][0]) return stops[0][1];
    for (let i = 1; i < stops.length; i++) {
      const [z1, v1] = stops[i], [z0, v0] = stops[i - 1];
      if (z <= z1) return v0 + ((v1 - v0) * (z - z0)) / (z1 - z0);
    }
    return stops[stops.length - 1][1];
  }

  function createTrainLayer() {
    const T = window.THREE;
    let renderer, scene, camera;
    const meshes = {};
    const mats = [];
    const geos = [];
    const tmpM = new T.Matrix4();
    const tmpT = new T.Matrix4();
    const col = new T.Color();
    const grey = new T.Color();

    const box = (w, l, h, x, y, z) => new T.BoxGeometry(w, l, h).translate(x, y, z);
    function merge(list) {
      const parts = list.map((g) => (g.index ? g.toNonIndexed() : g));
      let n = 0;
      for (const g of parts) n += g.attributes.position.count;
      const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3);
      let o = 0;
      for (const g of parts) {
        pos.set(g.attributes.position.array, o * 3);
        nor.set(g.attributes.normal.array, o * 3);
        o += g.attributes.position.count;
      }
      const out = new T.BufferGeometry();
      out.setAttribute('position', new T.BufferAttribute(pos, 3));
      out.setAttribute('normal', new T.BufferAttribute(nor, 3));
      return out;
    }

    function buildGeometry() {
      const { W, L } = CAR;
      const half = W / 2;
      const g = {};
      // Karoserie: spodek, horní pás, sloupky mezi okny
      g.body = merge([
        box(W, L, 1.05, 0, 0, 0.925),
        box(W, L, 0.55, 0, 0, 2.675),
        box(W, 0.3, 0.8, 0, 0, 2.0),
        box(W, 0.3, 0.8, 0, -2.85, 2.0),
        box(W, 0.3, 0.8, 0, 2.85, 2.0),
      ]);
      g.trim = box(W + 0.03, L - 0.02, 0.15, 0, 0, 1.525);
      g.glass = merge([
        box(W - 0.06, L - 0.2, 0.8, 0, 0, 2.0),
        // okna ve dveřích
        box(0.08, 0.62, 0.72, -half, -1.55, 1.95), box(0.08, 0.62, 0.72, -half, 1.55, 1.95),
        box(0.08, 0.62, 0.72, half, -1.55, 1.95), box(0.08, 0.62, 0.72, half, 1.55, 1.95),
      ]);
      g.doors = merge([
        box(0.06, 1.1, 1.95, -half, -1.55, 1.4), box(0.06, 1.1, 1.95, -half, 1.55, 1.4),
        box(0.06, 1.1, 1.95, half, -1.55, 1.4), box(0.06, 1.1, 1.95, half, 1.55, 1.4),
      ]);
      g.roof = merge([
        box(W - 0.45, L - 0.4, 0.25, 0, 0, 3.075),
        box(1.3, 1.1, 0.2, 0, -1.7, 3.3),
        box(1.3, 1.1, 0.2, 0, 1.7, 3.3),
      ]);
      g.skirt = merge([
        box(W - 0.5, L - 0.9, 0.4, 0, 0, 0.2),
        box(W - 0.2, 1.3, 0.32, 0, -2.2, 0.16),
        box(W - 0.2, 1.3, 0.32, 0, 2.2, 0.16),
      ]);
      g.shadow = new T.PlaneGeometry(W + 1.1, L + 1.6).translate(0, 0, 0.04);

      // Čelo soupravy: profil (y ven, z nahoru) vytažený přes šířku vozu
      const bt = 0.12;
      const shape = new T.Shape();
      shape.moveTo(0, 0.3);
      shape.lineTo(1.3, 0.3);
      shape.lineTo(1.7, 0.75);
      shape.lineTo(1.7, 1.5);
      shape.lineTo(0.55, 2.95);
      shape.lineTo(0, 2.95);
      shape.lineTo(0, 0.3);
      const nose = new T.ExtrudeGeometry(shape, {
        depth: W - 2 * bt, bevelEnabled: true, bevelThickness: bt, bevelSize: 0.1, bevelSegments: 2, curveSegments: 1,
      });
      nose.applyMatrix4(new T.Matrix4().set(0, 0, 1, -(W - 2 * bt) / 2, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1));
      g.nose = nose;
      // Čelní sklo na šikmé ploše čela (sklon ~38°)
      g.windshield = new T.BoxGeometry(W - 0.55, 0.05, 1.25).rotateX(0.67).translate(0, 1.17, 2.38);
      g.lights = merge([box(0.42, 0.06, 0.2, -0.85, 1.83, 1.05), box(0.42, 0.06, 0.2, 0.85, 1.83, 1.05)]);
      Object.values(g).forEach((x) => geos.push(x));
      return g;
    }

    /** Model tramvaje / autobusu podle parametrů (jeden článek + čelo). */
    function buildKit(sp) {
      const { W, L } = sp;
      const [l0, l1] = sp.low, [g0, g1] = sp.glass, [u0, u1] = sp.up;
      const g = {};
      g.lower = box(W, L, l1 - l0, 0, 0, (l0 + l1) / 2);
      g.upper = merge([
        box(W, L, u1 - u0, 0, 0, (u0 + u1) / 2),
        ...sp.pillars.map((y) => box(W, 0.28, g1 - g0, 0, y, (g0 + g1) / 2)),
      ]);
      g.glass = box(W - 0.06, L - 0.2, g1 - g0, 0, 0, (g0 + g1) / 2);
      g.roof = merge([
        box(W - 0.4, L - 0.4, 0.2, 0, 0, u1 + 0.1),
        ...sp.roofBits.map(([w, l, h, y]) => box(w, l, h, 0, y, u1 + 0.2 + h / 2)),
      ]);
      g.skirt = merge([
        box(W - 0.4, L - 0.8, l0, 0, 0, l0 / 2),
        ...sp.wheels.map((y) => box(W + 0.04, 0.85, 0.62, 0, y, 0.31)),
      ]);
      g.shadow = new T.PlaneGeometry(W + 0.9, L + 1.2).translate(0, 0, 0.04);
      const bt = 0.1;
      const shape = new T.Shape();
      sp.nose.forEach(([y, z], i) => (i ? shape.lineTo(y, z) : shape.moveTo(y, z)));
      const nose = new T.ExtrudeGeometry(shape, {
        depth: W - 2 * bt, bevelEnabled: true, bevelThickness: bt, bevelSize: 0.08, bevelSegments: 2, curveSegments: 1,
      });
      nose.applyMatrix4(new T.Matrix4().set(0, 0, 1, -(W - 2 * bt) / 2, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1));
      g.nose = nose;
      const ws = sp.ws;
      g.windshield = new T.BoxGeometry(W - ws.inset, 0.05, ws.h).rotateX(ws.a).translate(0, ws.y, ws.z);
      g.lights = merge([
        box(0.38, 0.06, 0.18, -sp.light[0], sp.light[1], sp.light[2]),
        box(0.38, 0.06, 0.18, sp.light[0], sp.light[1], sp.light[2]),
      ]);
      Object.values(g).forEach((x) => geos.push(x));
      return g;
    }

    const KIT_SPECS = {
      tram: {
        W: 2.5, L: 7.0, PITCH: 7.25, sections: 3, maxV: 800,
        low: [0.35, 1.25], glass: [1.25, 2.45], up: [2.45, 3.0],
        pillars: [-2.3, 0, 2.3], roofBits: [[0.9, 1.3, 0.16, 0], [1.4, 0.12, 0.34, 0]], wheels: [-2.2, 2.2],
        nose: [[0, 0.3], [1.1, 0.3], [1.45, 0.7], [1.5, 1.35], [0.75, 2.95], [0, 3.0], [0, 0.3]],
        ws: { inset: 0.45, h: 1.15, a: 0.44, y: 1.21, z: 2.29 }, light: [0.75, 1.6, 0.95],
        upperColor: '#f3eee2', roofColor: '#d6dae0',
      },
      bus: {
        W: 2.55, L: 8.6, PITCH: 8.6, sections: 1, maxV: 1400,
        low: [0.35, 1.15], glass: [1.15, 2.45], up: [2.45, 2.95],
        pillars: [-2.6, -0.4, 1.8], roofBits: [[1.5, 2.4, 0.24, -1.4]], wheels: [-2.9, 2.6],
        nose: [[0, 0.3], [0.35, 0.3], [0.5, 0.65], [0.5, 2.55], [0.3, 2.95], [0, 2.95], [0, 0.3]],
        ws: { inset: 0.35, h: 1.45, a: 0.1, y: 0.61, z: 1.85 }, light: [0.85, 0.6, 0.75],
        upperColor: '#f5f7f9', roofColor: '#dfe3e8',
      },
    };
    const kits = {};
    const sfCol = {};

    function makeKit(name) {
      const sp = KIT_SPECS[name];
      const g = buildKit(sp);
      const maxS = sp.maxV * sp.sections;
      const shadowMat = basic({ color: 0x000000, transparent: true, opacity: 0.18, depthWrite: false });
      kits[name] = {
        sp, maxS, maxV: sp.maxV,
        lower: inst(g.lower, lambert('#ffffff'), maxS, true),
        upper: inst(g.upper, lambert('#ffffff'), maxS, true),
        glass: inst(g.glass, lambert('#1a2230'), maxS),
        roof: inst(g.roof, lambert(sp.roofColor), maxS),
        skirt: inst(g.skirt, lambert('#262a31'), maxS),
        shadow: inst(g.shadow, shadowMat, maxS),
        nose: inst(g.nose, lambert('#ffffff'), sp.maxV * 2, true),
        windshield: inst(g.windshield, lambert('#121923'), sp.maxV * 2),
        head: inst(g.lights, basic({ color: 0xfff3c4 }), sp.maxV),
        tail: inst(g.lights, basic({ color: 0xff3b30 }), sp.maxV),
      };
    }

    function updateSurface(c, z, mpp, ms) {
      for (const k of Object.values(kits)) { k.si = 0; k.vi = 0; }
      const list = surfaceInView(ms, z);
      if (list.length) {
        const s = (lerpStops(SF_WIDTH_PX, z) * mpp) / 2.5;
        const greyC = new T.Color(state.theme === 'dark' ? '#3a414d' : '#c9ced6');
        const focus = state.tab === 'lines' && state.lineMode !== 'metro' ? state.sfRoute : null;
        const dimAll = !!state.focusLine;
        for (const m of SF_MODES) {
          const body = new T.Color(MODE[m].body);
          const upper = new T.Color(m === 'tram' ? KIT_SPECS.tram.upperColor : KIT_SPECS.bus.upperColor);
          sfCol[m] = { body, upper, bodyDim: body.clone().lerp(greyC, 0.82), upperDim: upper.clone().lerp(greyC, 0.6) };
        }
        for (const it of list) {
          const kit = kits[it.mode === 'tram' ? 'tram' : 'bus'];
          const sp = kit.sp;
          const nsec = it.mode === 'tram' && z >= 13.6 ? sp.sections : 1;
          if (kit.vi >= kit.maxV || kit.si + nsec > kit.maxS) continue;
          const dim = dimAll || (focus != null && it.v.route.i !== focus);
          const cs = sfCol[it.mode];
          const bodyC = dim ? cs.bodyDim : cs.body;
          const upperC = dim ? cs.upperDim : cs.upper;
          const pat = it.st.pat;
          const half = (sp.L / 2) * s;
          let front = null, frontB = 0, back = null, backB = 0;
          for (let k = 0; k < nsec; k++) {
            const cd = it.st.d + (k - (nsec - 1) / 2) * sp.PITCH * s;
            const pf = SF.patPoint(pat, cd + half).ll;
            const pb = SF.patPoint(pat, cd - half).ll;
            const dx = (pf[0] - pb[0]) * KX, dy = (pf[1] - pb[1]) * KY;
            let mid, bear;
            if (Math.hypot(dx, dy) > half * 0.6) {
              mid = [(pf[0] + pb[0]) / 2, (pf[1] + pb[1]) / 2];
              bear = (Math.atan2(dx, dy) * 180) / Math.PI;
            } else {
              mid = it.p.ll;
              bear = it.p.bearing;
            }
            const m = xform(mid, bear, s, c);
            for (const key of ['lower', 'upper', 'glass', 'roof', 'skirt', 'shadow']) kit[key].setMatrixAt(kit.si, m);
            kit.lower.setColorAt(kit.si, bodyC);
            kit.upper.setColorAt(kit.si, upperC);
            kit.si++;
            if (k === nsec - 1) { front = pf; frontB = bear; }
            if (k === 0) { back = pb; backB = bear; }
          }
          let m = xform(front, frontB, s, c);
          kit.nose.setMatrixAt(kit.vi * 2, m);
          kit.windshield.setMatrixAt(kit.vi * 2, m);
          kit.head.setMatrixAt(kit.vi, m);
          kit.nose.setColorAt(kit.vi * 2, bodyC);
          m = xform(back, backB + 180, s, c);
          kit.nose.setMatrixAt(kit.vi * 2 + 1, m);
          kit.windshield.setMatrixAt(kit.vi * 2 + 1, m);
          kit.tail.setMatrixAt(kit.vi, m);
          kit.nose.setColorAt(kit.vi * 2 + 1, bodyC);
          kit.vi++;
        }
      }
      for (const kit of Object.values(kits)) {
        for (const key of ['lower', 'upper', 'glass', 'roof', 'skirt', 'shadow']) { kit[key].count = kit.si; kit[key].instanceMatrix.needsUpdate = true; }
        for (const key of ['nose', 'windshield']) { kit[key].count = kit.vi * 2; kit[key].instanceMatrix.needsUpdate = true; }
        for (const key of ['head', 'tail']) { kit[key].count = kit.vi; kit[key].instanceMatrix.needsUpdate = true; }
        for (const key of ['lower', 'upper', 'nose']) kit[key].instanceColor.needsUpdate = true;
      }
    }

    function inst(geo, mat, count, colored) {
      const m = new T.InstancedMesh(geo, mat, count);
      m.instanceMatrix.setUsage(T.DynamicDrawUsage);
      m.frustumCulled = false;
      if (colored) {
        for (let i = 0; i < count; i++) m.setColorAt(i, col.set('#ffffff'));
        m.instanceColor.setUsage(T.DynamicDrawUsage);
      }
      m.count = 0;
      scene.add(m);
      return m;
    }
    const lambert = (c) => { const m = new T.MeshLambertMaterial({ color: c }); mats.push(m); return m; };
    const basic = (o) => { const m = new T.MeshBasicMaterial(o); mats.push(m); return m; };

    /** Matice: posun (relativně ke středu mapy) · měřítko do Mercatoru · otočení podle azimutu. */
    function xform(ll, bearingDeg, s, c) {
      const mc = maplibregl.MercatorCoordinate.fromLngLat(ll, 0);
      const u = mc.meterInMercatorCoordinateUnits() * s;
      const a = (-bearingDeg * Math.PI) / 180;
      const cs = Math.cos(a), sn = Math.sin(a);
      return tmpM.set(
        u * cs, -u * sn, 0, mc.x - c.x,
        -u * sn, -u * cs, 0, mc.y - c.y,
        0, 0, u, 0,
        0, 0, 0, 1,
      );
    }

    function update() {
      const n = now();
      const z = map.getZoom();
      const center = map.getCenter();
      const c = maplibregl.MercatorCoordinate.fromLngLat(center, 0);
      const mpp = (40075016.686 * Math.cos((center.lat * Math.PI) / 180)) / (512 * 2 ** z);
      const s = (lerpStops(TRAIN_WIDTH_PX, z) * mpp) / CAR.W;
      const ncar = z < 12.4 ? 1 : z < 14.2 ? 2 : 3;
      const P = PALETTE[state.theme];
      grey.set(state.theme === 'dark' ? '#3a414d' : '#c9ced6');
      const L = state.focusLine;
      const carMeshes = [meshes.body, meshes.trim, meshes.glass, meshes.doors, meshes.roof, meshes.skirt, meshes.shadow];
      let ci = 0, ti = 0;

      for (const id of state.show.metro ? LINE_IDS : []) {
        const line = LINES[id];
        const dimmed = !!L && L !== id;
        const base = new T.Color(P[id]);
        if (dimmed) base.lerp(grey, 0.86);
        const roofC = dimmed ? base.clone() : base.clone().lerp(new T.Color('#ffffff'), 0.22);
        const doorC = base.clone().multiplyScalar(0.78);
        for (const dir of [0, 1]) {
          const sign = dir ? -1 : 1;
          for (const tr of activeTrains(line, dir, n)) {
            if (ti >= MAX_TRAINS) break;
            let front = null, frontB = 0, back = null, backB = 0;
            const half = (CAR.L / 2) * s;
            for (let k = 0; k < ncar; k++) {
              const cd = tr.dist + sign * (k - (ncar - 1) / 2) * CAR.PITCH * s;
              const pf = pointAt(line, cd + sign * half).ll;
              const pb = pointAt(line, cd - sign * half).ll;
              const dx = (pf[0] - pb[0]) * KX, dy = (pf[1] - pb[1]) * KY;
              let mid, bear;
              if (Math.hypot(dx, dy) > half * 0.6) {
                mid = [(pf[0] + pb[0]) / 2, (pf[1] + pb[1]) / 2];
                bear = (Math.atan2(dx, dy) * 180) / Math.PI;
              } else {
                const p = pointAt(line, cd);
                mid = p.ll;
                bear = p.bearing + (dir ? 180 : 0);
              }
              const m = xform(mid, bear, s, c);
              for (const mesh of carMeshes) mesh.setMatrixAt(ci, m);
              meshes.body.setColorAt(ci, base);
              meshes.roof.setColorAt(ci, roofC);
              meshes.doors.setColorAt(ci, doorC);
              ci++;
              if (k === ncar - 1) { front = pf; frontB = bear; }
              if (k === 0) { back = pb; backB = bear; }
            }
            let m = xform(front, frontB, s, c);
            meshes.nose.setMatrixAt(ti * 2, m);
            meshes.windshield.setMatrixAt(ti * 2, m);
            meshes.head.setMatrixAt(ti, m);
            meshes.nose.setColorAt(ti * 2, base);
            m = xform(back, backB + 180, s, c);
            meshes.nose.setMatrixAt(ti * 2 + 1, m);
            meshes.windshield.setMatrixAt(ti * 2 + 1, m);
            meshes.tail.setMatrixAt(ti, m);
            meshes.nose.setColorAt(ti * 2 + 1, base);
            ti++;
          }
        }
      }
      for (const mesh of carMeshes) { mesh.count = ci; mesh.instanceMatrix.needsUpdate = true; }
      for (const mesh of [meshes.nose, meshes.windshield]) { mesh.count = ti * 2; mesh.instanceMatrix.needsUpdate = true; }
      for (const mesh of [meshes.head, meshes.tail]) { mesh.count = ti; mesh.instanceMatrix.needsUpdate = true; }
      for (const mesh of [meshes.body, meshes.roof, meshes.doors, meshes.nose]) mesh.instanceColor.needsUpdate = true;
      if (SF) updateSurface(c, z, mpp, Date.now());
      return c;
    }

    return {
      id: 'trains-3d',
      type: 'custom',
      renderingMode: '3d',
      onAdd(m, gl) {
        camera = new T.Camera();
        scene = new T.Scene();
        scene.add(new T.AmbientLight(0xffffff, 0.62));
        const sun = new T.DirectionalLight(0xffffff, 0.62);
        sun.position.set(-0.45, 0.75, 1.0);
        scene.add(sun);
        const fill = new T.DirectionalLight(0xdfe8ff, 0.22);
        fill.position.set(0.6, -0.5, 0.4);
        scene.add(fill);

        const g = buildGeometry();
        const white = lambert('#ffffff');
        meshes.body = inst(g.body, white, MAX_CARS, true);
        meshes.roof = inst(g.roof, lambert('#ffffff'), MAX_CARS, true);
        meshes.doors = inst(g.doors, lambert('#ffffff'), MAX_CARS, true);
        meshes.trim = inst(g.trim, lambert('#f1f3f6'), MAX_CARS);
        meshes.glass = inst(g.glass, lambert('#1a2230'), MAX_CARS);
        meshes.skirt = inst(g.skirt, lambert('#2a2f37'), MAX_CARS);
        meshes.shadow = inst(g.shadow, basic({ color: 0x000000, transparent: true, opacity: 0.2, depthWrite: false }), MAX_CARS);
        meshes.nose = inst(g.nose, lambert('#ffffff'), MAX_TRAINS * 2, true);
        meshes.windshield = inst(g.windshield, lambert('#121923'), MAX_TRAINS * 2);
        meshes.head = inst(g.lights, basic({ color: 0xfff3c4 }), MAX_TRAINS);
        meshes.tail = inst(g.lights, basic({ color: 0xff3b30 }), MAX_TRAINS);
        if (SF) { makeKit('tram'); makeKit('bus'); }

        renderer = new T.WebGLRenderer({ canvas: m.getCanvas(), context: gl, antialias: true });
        renderer.autoClear = false;
      },
      render(gl, matrix) {
        const c = update();
        camera.projectionMatrix.fromArray(matrix).multiply(tmpT.makeTranslation(c.x, c.y, 0));
        renderer.resetState();
        renderer.render(scene, camera);
      },
      onRemove() {
        geos.forEach((g) => g.dispose());
        mats.forEach((m) => m.dispose());
        if (renderer) renderer.dispose();
        if (trainLayer === this) trainLayer = null;
      },
    };
  }

  /* ---------- Vrstvy tramvají a autobusů ---------- */

  const SF_GEO = SF ? { net: SF.networkGeoJSON(), stops: SF.stopsGeoJSON(), nodes: SF.nodesGeoJSON() } : null;
  /** Barva zastávek = barva zobrazeného druhu dopravy. */
  const stopColor = () => MODE[MODE[state.mode] ? state.mode : 'bus'].map[state.theme];
  /** Filtr zastávek/popisků podle zobrazeného druhu dopravy (t = tramvaj, b = autobus/trolejbus). */
  const stopFilter = () => (state.show.tram ? ['==', ['get', 't'], true]
    : state.show.bus ? ['==', ['get', 'b'], true]
      : state.show.trolley ? ['==', ['get', 'y'], true]
        : ['==', ['get', 'name'], '\u0000']);
  let sfRouteGeo = FC([]);
  const modeColor = () => ['match', ['get', 'mode'], 'tram', MODE.tram.map[state.theme], 'trolley', MODE.trolley.map[state.theme], MODE.bus.map[state.theme]];

  const BUS_LINE_OPACITY = ['interpolate', ['linear'], ['zoom'], 10, 0.38, 13, 0.6];

  function addSurfaceBaseLayers(P) {
    if (!map.getSource('sf-net')) map.addSource('sf-net', { type: 'geojson', data: SF_GEO.net });
    if (!map.getSource('sf-route')) map.addSource('sf-route', { type: 'geojson', data: sfRouteGeo });
    const lay = { 'line-cap': 'round', 'line-join': 'round' };
    map.addLayer({
      id: 'sf-bus-lines', type: 'line', source: 'sf-net', minzoom: 9.5,
      filter: ['==', ['get', 'b'], true], layout: lay,
      paint: {
        'line-color': MODE.bus.map[state.theme],
        'line-width': Z([10, 0.6, 12, 1.1, 14, 2, 16.5, 3.4]),
        'line-opacity': BUS_LINE_OPACITY,
      },
    });
    map.addLayer({
      id: 'sf-trolley-lines', type: 'line', source: 'sf-net', minzoom: 9.5,
      filter: ['==', ['get', 'y'], true], layout: lay,
      paint: { 'line-color': MODE.trolley.map[state.theme], 'line-width': Z([10, 0.9, 12, 1.6, 14, 2.8, 16.5, 4.6]), 'line-opacity': 0.8 },
    });
    map.addLayer({
      id: 'sf-tram-lines', type: 'line', source: 'sf-net', minzoom: 10,
      filter: ['==', ['get', 't'], true], layout: lay,
      paint: { 'line-color': MODE.tram.map[state.theme], 'line-width': Z([10, 1.1, 12, 1.9, 14, 3.2, 16.5, 5.5]), 'line-opacity': 0.85 },
    });
    map.addLayer({
      id: 'sf-route-casing', type: 'line', source: 'sf-route', layout: lay,
      paint: { 'line-color': P.casing, 'line-width': Z([10, 4, 13, 6.5, 16.5, 12]) },
    });
    map.addLayer({
      id: 'sf-route-line', type: 'line', source: 'sf-route', layout: lay,
      paint: { 'line-color': modeColor(), 'line-width': Z([10, 2.2, 13, 3.8, 16.5, 8]) },
    });
  }

  function addSurfaceStopLayers(P) {
    if (!map.getSource('sf-stops')) map.addSource('sf-stops', { type: 'geojson', data: SF_GEO.stops });
    if (!map.getSource('sf-nodes')) map.addSource('sf-nodes', { type: 'geojson', data: SF_GEO.nodes });
    const fade = (z0) => ['interpolate', ['linear'], ['zoom'], z0, 0, z0 + 0.4, 1];
    map.addLayer({
      id: 'sf-stops', type: 'circle', source: 'sf-stops', minzoom: 13.6, filter: stopFilter(),
      paint: {
        'circle-radius': Z([13.6, 2.2, 15, 3.6, 17, 6]),
        'circle-color': P.node,
        'circle-stroke-color': stopColor(),
        'circle-stroke-width': Z([13.6, 1.2, 16, 2.4]),
        'circle-opacity': fade(13.6),
        'circle-stroke-opacity': fade(13.6),
      },
    });
    map.addLayer({
      id: 'sf-stop-labels', type: 'symbol', source: 'sf-nodes', minzoom: 15.2, filter: stopFilter(),
      layout: {
        'text-field': ['get', 'name'], 'text-font': FONT_MED, 'text-size': Z([15.2, 10.5, 17, 12.5]),
        'text-variable-anchor': ['top', 'bottom', 'left', 'right'], 'text-radial-offset': 0.8,
        'text-max-width': 8, 'text-padding': 2,
      },
      paint: { 'text-color': P.labelSub, 'text-halo-color': P.halo, 'text-halo-width': 1.5 },
    });
  }

  function addSurfaceVehicleLayers(P) {
    if (!map.getSource('sf-veh')) map.addSource('sf-veh', { type: 'geojson', data: FC([]) });
    map.addLayer({
      id: 'sf-veh', type: 'circle', source: 'sf-veh', minzoom: SF_MINZOOM.tram,
      paint: {
        'circle-radius': Z([12, 3.5, 14, 5.5, 16.5, 8.5]),
        'circle-color': modeColor(),
        'circle-stroke-color': P.casing,
        'circle-stroke-width': 1.5,
      },
    });
    map.addLayer({
      id: 'sf-veh-labels', type: 'symbol', source: 'sf-veh', minzoom: 14.3,
      layout: {
        'text-field': ['get', 'r'], 'text-font': FONT_BOLD, 'text-size': Z([14.3, 10, 17, 12.5]),
        'text-anchor': 'bottom', 'text-offset': [0, -0.9], 'text-padding': 1,
      },
      paint: { 'text-color': '#ffffff', 'text-halo-color': modeColor(), 'text-halo-width': 2.6 },
    });
    map.addLayer({
      id: 'sf-label-selected', type: 'symbol', source: 'sf-nodes', minzoom: 12.5,
      filter: ['==', ['get', 'name'], ''],
      layout: {
        'text-field': ['get', 'name'], 'text-font': FONT_BOLD, 'text-size': Z([12.5, 12, 16, 15]),
        'text-variable-anchor': ['left', 'right', 'top', 'bottom'], 'text-radial-offset': 1.3, 'text-allow-overlap': true,
      },
      paint: { 'text-color': P.label, 'text-halo-color': P.halo, 'text-halo-width': 2 },
    });
  }

  const METRO_LAYERS = ['lines-casing', 'lines', 'xfer-casing', 'xfer-fill', 'stations', 'trains-halo', 'trains', 'trains-dir', 'labels-minor', 'labels-major', 'label-selected'];
  /** Zapnutí / vypnutí vrstev metra podle filtru. */
  function applyMetroVisibility() {
    if (!mapReady) return;
    const v = state.show.metro ? 'visible' : 'none';
    for (const id of METRO_LAYERS) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', v);
    renderTrains(true);
    if (trainLayer) map.triggerRepaint();
  }

  /** Zapnutí / vypnutí vrstev podle přepínačů tramvají a autobusů. */
  function applySurfaceVisibility() {
    if (!mapReady || !SF) return;
    const vis = (on) => (on ? 'visible' : 'none');
    map.setLayoutProperty('sf-tram-lines', 'visibility', vis(state.show.tram));
    map.setLayoutProperty('sf-bus-lines', 'visibility', vis(state.show.bus));
    map.setLayoutProperty('sf-trolley-lines', 'visibility', vis(state.show.trolley));
    for (const id of ['sf-stops', 'sf-stop-labels']) map.setFilter(id, stopFilter());
    map.setPaintProperty('sf-stops', 'circle-stroke-color', stopColor());
    const routeOn = state.tab === 'lines' && state.lineMode !== 'metro' && state.sfRoute != null;
    map.setPaintProperty('sf-tram-lines', 'line-opacity', routeOn ? 0.18 : 0.85);
    map.setPaintProperty('sf-bus-lines', 'line-opacity', routeOn ? 0.12 : BUS_LINE_OPACITY);
    map.setPaintProperty('sf-trolley-lines', 'line-opacity', routeOn ? 0.15 : 0.8);
    renderSurfaceVehicles(true);
    if (trainLayer) map.triggerRepaint();
  }

  let lastSfFrame = 0;
  let sfVehIndex = new Map();
  function renderSurfaceVehicles(force) {
    if (!mapReady || !SF) return;
    const ts = performance.now();
    if (!force && ts - lastSfFrame < 400) return;
    lastSfFrame = ts;
    const list = surfaceInView(Date.now(), map.getZoom());
    sfVehIndex = new Map();
    const feats = list.map((it) => {
      sfVehIndex.set(it.v.id, it.v);
      return { type: 'Feature', properties: { id: it.v.id, r: it.v.route.name, mode: it.mode }, geometry: { type: 'Point', coordinates: it.p.ll } };
    });
    const src = map.getSource('sf-veh');
    if (src) src.setData(FC(feats));
  }

  function setSfRouteHighlight(route) {
    sfRouteGeo = route ? SF.routeGeoJSON(route) : FC([]);
    if (mapReady) {
      const src = map.getSource('sf-route');
      if (src) src.setData(sfRouteGeo);
    }
  }

  function applySelectedLabel() {
    if (!mapReady) return;
    const name = state.station || '';
    map.setFilter('label-selected', ['==', ['get', 'name'], name]);
    map.setFilter('labels-minor', ['all', ['==', ['get', 'rank'], 1], ['!=', ['get', 'name'], name]]);
    map.setFilter('labels-major', ['all', ['==', ['get', 'rank'], 2], ['!=', ['get', 'name'], name]]);
    if (SF) {
      const place = PLACES[name];
      map.setFilter('sf-label-selected', ['==', ['get', 'name'], place && !place.metro ? name : '']);
    }
  }

  function applyFocus() {
    if (!mapReady) return;
    const L = state.focusLine;
    const byLine = (hi, lo) => (L ? ['case', ['==', ['get', 'line'], L], hi, lo] : hi);
    const byLines = (hi, lo) => (L ? ['case', ['in', L, ['get', 'lines']], hi, lo] : hi);
    const P = PALETTE[state.theme];
    map.setPaintProperty('lines', 'line-opacity', byLine(1, 0.16));
    map.setPaintProperty('lines-casing', 'line-opacity', byLine(0.9, 0.25));
    map.setPaintProperty('stations', 'circle-opacity', byLine(1, 0.3));
    map.setPaintProperty('stations', 'circle-stroke-opacity', byLine(1, 0.2));
    map.setPaintProperty('xfer-casing', 'line-opacity', byLines(1, 0.2));
    map.setPaintProperty('xfer-fill', 'line-opacity', byLines(1, 0.3));
    // S 3D modely zůstává 2D vrstva vlaků neviditelná – slouží jen pro najetí myší a kliknutí
    const t3 = !!trainLayer;
    map.setPaintProperty('trains', 'circle-opacity', t3 ? 0 : byLine(1, 0.12));
    map.setPaintProperty('trains', 'circle-stroke-opacity', t3 ? 0 : byLine(1, 0.12));
    map.setPaintProperty('trains-halo', 'circle-opacity', t3 ? 0 : byLine(0.2, 0));
    map.setPaintProperty('trains-dir', 'icon-opacity', t3 ? 0 : byLine(1, 0.1));
    if (SF) {
      map.setPaintProperty('sf-veh', 'circle-opacity', t3 ? 0 : L ? 0.25 : 1);
      map.setPaintProperty('sf-veh', 'circle-stroke-opacity', t3 ? 0 : L ? 0.25 : 1);
    }
    if (t3) map.triggerRepaint();
    for (const id of ['labels-minor', 'labels-major']) {
      map.setPaintProperty(id, 'text-color', L ? ['case', ['in', L, ['get', 'lines']], P.label, P.labelDim] : P.label);
    }
  }

  let lastTrainFrame = 0;
  function renderTrains(force) {
    if (!mapReady) return;
    const ts = performance.now();
    if (!force && ts - lastTrainFrame < 45) return;
    lastTrainFrame = ts;
    const n = now();
    const feats = [];
    for (const id of state.show.metro ? LINE_IDS : []) {
      const line = LINES[id];
      for (const dir of [0, 1]) {
        for (const tr of activeTrains(line, dir, n)) {
          const p = pointAt(line, tr.dist);
          feats.push({
            type: 'Feature',
            properties: { line: id, dir, T: tr.T, bearing: dir ? p.bearing + 180 : p.bearing, chev: id === 'B' ? 'chev-d' : 'chev-w' },
            geometry: { type: 'Point', coordinates: p.ll },
          });
        }
      }
    }
    const src = map.getSource('trains');
    if (src) src.setData(FC(feats));
  }

  function mapPadding() {
    const r = panel.getBoundingClientRect();
    if (isMobile()) return { top: 70, bottom: Math.round(innerHeight - r.top) + 8, left: 16, right: 16 };
    return { top: 84, bottom: 36, left: Math.round(r.right) + 24, right: 76 };
  }
  const isMobile = () => matchMedia('(max-width: 760px)').matches;

  /** setPadding přerušuje běžící animaci kamery, proto ho voláme jen při skutečné změně. */
  function syncPadding() {
    if (!map) return;
    const p = mapPadding();
    const c = map.getPadding();
    if (p.top !== c.top || p.bottom !== c.bottom || p.left !== c.left || p.right !== c.right) map.setPadding(p);
  }

  function setRotateEnabled(on) {
    if (!map) return;
    if (on) {
      map.dragRotate.enable();
      map.touchZoomRotate.enableRotation();
      map.touchPitch.enable();
      map.keyboard.enableRotation();
    } else {
      map.dragRotate.disable();
      map.touchZoomRotate.disableRotation();
      map.touchPitch.disable();
      map.keyboard.disableRotation();
    }
  }

  /** Přepíná náklon mapy – v 3D pohledu jsou modely souprav vidět z boku. */
  function setView3d(on, animate = true) {
    state.view3d = on;
    store.set('metropy.view3d', on);
    const btn = $('#tiltBtn');
    btn.setAttribute('aria-pressed', String(on));
    btn.title = on ? 'Přepnout na pohled shora' : 'Přepnout na 3D pohled';
    if (!map) return;
    setRotateEnabled(on);
    map.easeTo({
      pitch: on ? VIEW3D_PITCH : 0,
      bearing: on ? map.getBearing() : 0,
      duration: animate && !reducedMotion ? 900 : 0,
    });
  }

  function fitAll(animate = true) {
    if (!map) return;
    syncPadding();
    map.fitBounds(ALL_BOUNDS, { padding: 24, duration: animate && !reducedMotion ? 900 : 0 });
  }

  function flyToStation(name, zoom) {
    if (!map) return;
    const st = PLACES[name];
    syncPadding();
    const minZ = st.metro ? 13.4 : 15;
    const z = Math.max(zoom || 0, Math.min(Math.max(map.getZoom(), minZ), 16));
    if (reducedMotion) map.jumpTo({ center: st.center, zoom: z });
    else map.flyTo({ center: st.center, zoom: z, speed: 1.4, curve: 1.3, essential: true });
  }

  function initMap() {
    if (!window.maplibregl) {
      $('#map').innerHTML = '<div style="display:grid;place-items:center;height:100%;color:var(--text-3);font-weight:600">Mapu se nepodařilo načíst (offline?)</div>';
      return;
    }
    map = new maplibregl.Map({
      container: 'map',
      style: MAP_STYLES[state.theme],
      bounds: ALL_BOUNDS,
      fitBoundsOptions: { padding: { top: 84, bottom: 36, left: isMobile() ? 16 : 460, right: 76 } },
      minZoom: 9.5,
      maxZoom: 17.5,
      maxBounds: [[ALL_BOUNDS[0][0] - 0.6, ALL_BOUNDS[0][1] - 0.4], [ALL_BOUNDS[1][0] + 0.6, ALL_BOUNDS[1][1] + 0.4]],
      attributionControl: false,
      pitch: state.view3d ? VIEW3D_PITCH : 0,
      maxPitch: 70,
      fadeDuration: 150,
    });
    setRotateEnabled(state.view3d);
    map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right');
    map.on('style.load', addMetroLayers);

    selMarker = new maplibregl.Marker({ element: makeEl('div', 'sel-marker', '<span class="ring"></span><span class="ring"></span><span class="core"></span>') });

    tip = new maplibregl.Popup({ closeButton: false, closeOnClick: false, className: 'tip', offset: 14, maxWidth: '330px' });

    const hoverLayers = () => ['stations', 'xfer-fill', 'trains', 'sf-veh', 'sf-stops'].filter((id) => map.getLayer(id));
    let hoverKey = null;
    map.on('mousemove', (e) => {
      if (!mapReady) return;
      const hits = map.queryRenderedFeatures(e.point, { layers: hoverLayers() });
      const f = hits.find((h) => h.layer.id === 'sf-stops') || hits[0];
      map.getCanvas().style.cursor = f ? 'pointer' : '';
      if (!f) { if (hoverKey) { tip.remove(); hoverKey = null; } return; }
      if (f.layer.id === 'trains') {
        const { line, dir, T } = f.properties;
        hoverKey = `t${line}${dir}${T}`;
        tip.setLngLat(f.geometry.coordinates).setHTML(trainTipHTML(line, +dir, +T)).addTo(map);
      } else if (f.layer.id === 'sf-veh') {
        const v = sfVehIndex.get(f.properties.id);
        if (!v) return;
        hoverKey = `v${v.id}`;
        tip.setLngLat(f.geometry.coordinates).setHTML(sfVehTipHTML(v)).addTo(map);
      } else if (f.layer.id === 'sf-stops') {
        const pi = +f.properties.pi;
        const key = `p${pi}`;
        if (hoverKey !== key) tip.setLngLat(f.geometry.coordinates);
        tip.setHTML(sfPlatTipHTML(pi)).addTo(map);
        hoverKey = key;
      } else {
        const name = f.properties.name;
        const key = `s${name}`;
        const html = stationTipHTML(name);
        if (hoverKey !== key) tip.setLngLat(PLACES[name].center);
        tip.setHTML(html).addTo(map);
        hoverKey = key;
      }
    });
    map.on('mouseout', () => { tip.remove(); hoverKey = null; });
    map.on('click', (e) => {
      if (!mapReady) return;
      const hits = map.queryRenderedFeatures(e.point, { layers: hoverLayers() });
      const f = hits.find((h) => h.layer.id === 'sf-stops') || hits[0];
      if (!f) return;
      if (f.layer.id === 'sf-veh') {
        const v = sfVehIndex.get(f.properties.id);
        if (v) {
          const st = SF.vehicleAt(v, Date.now());
          const k = Math.min(st.k + 1, st.pat.plats.length - 1);
          selectStation(SF.nodes[SF.plats[st.pat.plats[k]].node].name);
        }
      } else if (f.layer.id === 'trains') {
        const { line, dir, T } = f.properties;
        const L = LINES[line], D = L.dirs[+dir];
        const s = trainState(L, +dir, now().t - +T);
        const k = s.dwell ? s.k : Math.min(s.k + 1, D.order.length - 1);
        selectStation(L.names[D.order[k]]);
      } else {
        selectStation(f.properties.name);
      }
      tip.remove();
      hoverKey = null;
    });
    const hadHash = location.hash.length > 2;
    map.on('load', () => {
      fitAll(false);
      if (hadHash && state.station) flyToStation(state.station, 13.8);
    });
  }

  const sfStopName = (pat, k) => SF.nodes[SF.plats[pat.plats[k]].node].name;

  function sfVehTipHTML(v) {
    const st = SF.vehicleAt(v, Date.now());
    const pat = st.pat;
    const k = st.k;
    const cur = sfStopName(pat, k);
    const next = sfStopName(pat, k + 1);
    const arr = v.start + v.tim.offs[k + 1] - v.shift;
    const where = st.atStop ? `Stojí v zastávce <b>${esc(next)}</b>` : `${esc(cur)} → <b>${esc(next)}</b>`;
    const sub = st.atStop ? `Odjezd ${fmtTime(arr)}` : `Příjezd ${fmtTime(arr)}`;
    return `<div class="tip-head">${routeBadge(v.route, 'sm')}<span>${esc(pat.head)}</span></div>
      <div class="tip-row"><span class="grow">${where}</span></div>
      <div class="tip-sub num">${sub} · ${esc(MODE[v.route.mode].short.toLowerCase())}</div>`;
  }

  /** Odjezdy z jednoho nástupiště (sloupku) – právě to, co je vidět na zastávce. */
  function sfPlatTipHTML(pi) {
    const pl = SF.plats[pi];
    const node = SF.nodes[pl.node];
    const nowMs = Date.now();
    const want = state.mode === 'metro' ? null : state.mode;
    let deps;
    const live = liveValid() && state.live.data.sf && state.station === node.name && pl.code;
    if (live) {
      deps = state.live.data.sf
        .filter((d) => !d.canceled && d.plat === pl.code)
        .map((d) => ({ route: d.route, head: d.head, inSec: (d.ms - nowMs) / 1000, delay: d.delay }))
        .filter((d) => d.inSec > -20)
        .sort((a, b) => a.inSec - b.inSec);
    } else {
      deps = SF.departures({ plats: [pi] }, nowMs, 5400).map((d) => ({ route: d.route, head: d.head, inSec: d.inSec }));
    }
    if (want) deps = deps.filter((d) => modeKey(d.route.mode) === want);
    const groups = new Map();
    for (const d of deps) {
      const key = `${d.route.mode}${d.route.name}|${d.head}`;
      let g = groups.get(key);
      if (!g) groups.set(key, (g = { route: d.route, head: d.head, items: [] }));
      if (g.items.length < 2) g.items.push(d);
    }
    const list = [...groups.values()].slice(0, 6);
    const rows = list.map((g) => {
      const [a, b] = g.items;
      const first = a.inSec < 30 ? 'teď' : fmtIn(a.inSec);
      const next = b && b.inSec < 3600 ? `<span class="tip-next">${Math.floor(b.inSec / 60)}′</span>` : '';
      return `<div class="tip-row">${routeBadge(g.route, 'xs')}<span class="grow">${esc(g.head)}</span><b>${esc(first)}</b>${next}</div>`;
    }).join('');
    const more = groups.size > list.length ? `<div class="tip-sub">a další ${groups.size - list.length} ${plural(groups.size - list.length, 'směr', 'směry', 'směrů')}</div>` : '';
    return `<div class="tip-head"><span>${esc(node.name)}</span>${pl.code ? `<span class="tip-plat">nást. ${esc(pl.code)}</span>` : ''}${live ? '<span class="tip-live">živě</span>' : ''}</div>
      ${rows || '<div class="tip-sub">Žádné odjezdy v příští hodině a půl</div>'}${more}
      <div class="tip-hint">Kliknutím zobrazíte celou zastávku</div>`;
  }

  function sfStopTipHTML(name) {
    const place = PLACES[name];
    const groups = sfGroups(place, now()).slice(0, 5);
    const rows = groups.map((g) => `<div class="tip-row">${routeBadge(g.route, 'xs')}<span class="grow">${esc(g.head)}</span><b>${esc(fmtIn(g.items[0].inSec))}</b></div>`).join('');
    return `<div class="tip-head">${esc(name)}</div>${rows || '<div class="tip-sub">Žádné odjezdy v příští hodině</div>'}`;
  }

  function stationTipHTML(name) {
    const st = STATIONS[name];
    const n = now();
    let rows = '';
    for (const id of st.lines) {
      const line = LINES[id];
      for (const dir of [0, 1]) {
        const list = modelDepartures(line, dir, st.idx[id], n, 1);
        if (!list.length) continue;
        const d = list[0];
        const when = d.night ? fmtTime(d.dep) : d.arr <= n.t ? 've stanici' : fmtIn(d.dep - n.t);
        rows += `<div class="tip-row">${badge(id, 'xs')}<span class="grow">${esc(line.dirs[dir].dest)}</span><b>${esc(when)}</b></div>`;
      }
    }
    return `<div class="tip-head">${esc(name)}</div>${rows}`;
  }

  function trainTipHTML(id, dir, T) {
    const line = LINES[id], D = line.dirs[dir];
    const n = now();
    const s = trainState(line, dir, n.t - T);
    const cur = line.names[D.order[s.k]];
    const nextK = Math.min(s.k + 1, D.order.length - 1);
    const next = line.names[D.order[nextK]];
    const where = s.dwell
      ? `Stojí ve stanici <b>${esc(cur)}</b>`
      : `${esc(cur)} → <b>${esc(next)}</b>`;
    const arrNext = s.dwell ? T + D.dep[s.k] : T + D.arr[nextK];
    const sub = s.dwell
      ? (s.k === D.order.length - 1 ? 'Konečná stanice' : `Odjezd ${fmtTime(arrNext)}`)
      : `Příjezd ${fmtTime(arrNext)} · konečná ${fmtTime(T + D.total)}`;
    return `<div class="tip-head">${badge(id, 'sm')}<span>směr ${esc(D.dest)}</span></div>
      <div class="tip-row"><span class="grow">${where}</span></div>
      <div class="tip-sub num">${sub}</div>`;
  }

  function makeEl(tag, cls, html) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (html) el.innerHTML = html;
    return el;
  }

  function placeSelMarker() {
    if (!map || !selMarker || !state.station) return;
    const place = PLACES[state.station];
    const st = place.metro;
    const sfMode = MODE[state.mode] && placeKeys(place).includes(state.mode) ? state.mode : placeModes(place)[0] || 'bus';
    const mc = st && state.mode === 'metro' ? (st.xfer ? 'var(--text)' : `var(--${st.lines[0]})`) : st && !SF ? 'var(--text)' : MODE[sfMode].color;
    selMarker.getElement().style.setProperty('--mc', mc);
    selMarker.setLngLat(place.center).addTo(map);
  }

  /* ---------- Hodiny ---------- */

  let lastClockSec = -1;
  function renderClock(n) {
    if (n.c.s === lastClockSec) return;
    lastClockSec = n.c.s;
    $('#clockHM').textContent = `${n.c.h}:${pad(n.c.mi)}`;
    $('#clockS').textContent = `:${pad(n.c.sec)}`;
    $('#clockDate').textContent = `${WD_CS[n.c.realWd]} ${n.c.day}. ${MONTH_CS[n.c.month - 1]}`;
  }

  /* ---------- Výběr stanice ---------- */

  function selectStation(name, opts = {}) {
    if (!PLACES[name]) return;
    const changed = state.station !== name;
    state.station = name;
    if (changed) {
      state.live.data = null;
      state.live.error = null;
    }
    if (changed) state.sfMore = false;
    const keys = placeKeys(PLACES[name]);
    if (keys.length && !keys.includes(state.mode)) {
      setMode(keys[0], { quiet: true, skipStation: true });
      if (!opts.silentSwitch) toast(`Přepnuto na: ${MODE_INFO[keys[0]].label} – ${name}`);
    }
    const slug = PLACES[name].slug;
    if (location.hash !== `#/${slug}`) history.replaceState(null, '', `#/${slug}`);
    document.title = `${name} · Spoj`;
    if (state.tab !== 'station') switchTab('station', { fly: false });
    renderStation();
    updateStation(now());
    renderQuick();
    placeSelMarker();
    applySelectedLabel();
    if (opts.fly !== false) flyToStation(name);
    if (changed && !opts.keepScroll) $('#panelBody').scrollTop = 0;
    if (changed) fetchLive();
    if (state.tab === 'lines') updateLines(now(), true);
  }

  /* ---------- Odjezdy: vykreslení ---------- */

  let cards = [];

  function nodeRoutes(node) {
    if (!node._routes) {
      const m = new Map();
      for (const pi of node.plats) for (const [ti] of SF.plats[pi].deps) { const r = SF.tims[ti].pat.route; m.set(r.i, r); }
      node._routes = [...m.values()].sort((a, b) => a.night - b.night || a.num - b.num || a.name.localeCompare(b.name));
    }
    return node._routes;
  }

  function renderStation() {
    const place = PLACES[state.station];
    const st = place.metro;
    const nd = SF ? place.node : null;
    const modes = nd ? placeModes(place) : [];
    const view = $('#viewStation');
    const fav = state.favs.includes(place.name);
    const pills = [];
    if (st) {
      if (st.xfer) pills.push(`<span class="meta-pill">${ICON.transfer}Přestup ${st.lines.join(' ↔ ')}</span>`);
      for (const id of st.terminusOf) pills.push(`<span class="meta-pill">${ICON.flag}Konečná linky ${id}</span>`);
      if (!st.xfer && !st.terminusOf.length && !modes.length) {
        const id = st.lines[0];
        pills.push(`<span class="meta-pill">${ICON.route}${st.idx[id] + 1}. ze ${LINES[id].names.length} stanic</span>`);
      }
    }
    if (st && modes.length) pills.push(`<span class="meta-pill">${ICON.transfer}Přestup na ${modes.map((m) => MODE[m].label.toLowerCase()).join(' a ')}</span>`);
    if (!st && nd) pills.push(`<span class="meta-pill">${ICON.route}${nd.plats.length} ${plural(nd.plats.length, 'nástupiště', 'nástupiště', 'nástupišť')}</span>`);
    if (state.me) {
      const d = distM(state.me, place.center);
      if (d < 20000) pills.push(`<span class="meta-pill">${ICON.walk}${fmtDist(d)} · ${Math.max(1, Math.round((d * 1.3) / 80))} min pěšky</span>`);
    }

    let html = `
      <div class="hero">
        <div class="hero-top">
          <div class="hero-badges">${st ? st.lines.map((id) => badge(id, 'lg')).join('') : ''}${modes.map((m) => `<span class="mode-badge" data-mode="${m}" title="${MODE[m].label}">${ICON[m]}</span>`).join('')}</div>
          <button class="fav-btn" id="favBtn" aria-pressed="${fav}" title="${fav ? 'Odebrat z oblíbených' : 'Přidat do oblíbených'}" aria-label="Oblíbená zastávka">${ICON.star}</button>
        </div>
        <h1 class="hero-name">${esc(place.name)}</h1>
        <div class="hero-meta">${pills.join('')}</div>
      </div>`;

    const shownModes = modes.filter((m) => state.show[modeKey(m)]);
    const hiddenKeys = [...new Set([...(st && !state.show.metro ? ['metro'] : []), ...modes.filter((m) => !state.show[modeKey(m)]).map(modeKey)])];
    if (hiddenKeys.length) {
      const nothing = !(st && state.show.metro) && !shownModes.length;
      html += `<div class="mode-hint${nothing ? ' all' : ''}">
        <span>${nothing ? 'Zde nejezdí zvolený druh dopravy. Přepnout na:' : 'Jezdí tu také:'}</span>
        ${hiddenKeys.map((k) => `<button class="mode-hint-btn" data-enable="${k}" data-mode="${k}"><span class="mp-tile mp-tile-sm">${MODE_INFO[k].icon}</span>${MODE_INFO[k].label}</button>`).join('')}
      </div>`;
    }

    cards = [];
    if (st && state.show.metro) {
      for (const id of st.lines) {
        const line = LINES[id];
        const si = st.idx[id];
        html += `<div class="section-label">Metro · linka ${id}</div>`;
        for (const dir of [0, 1]) {
          const D = line.dirs[dir];
          const k = D.posOf[si];
          if (k === D.order.length - 1) continue;
          const key = id + dir;
          cards.push({ id, dir, si, k, key });
          html += cardSkeleton(line, dir, k, key);
        }
      }
    }

    for (const m of shownModes) {
      const routes = nodeRoutes(nd).filter((r) => r.mode === m);
      const day = routes.filter((r) => !r.night);
      const night = routes.filter((r) => r.night);
      const btn = (r) => `<button class="rb-btn" data-route="${r.i}" title="Linka ${esc(r.name)}">${routeBadge(r, 'xs')}</button>`;
      html += `
        <div class="section-label">${MODE[m].label}</div>
        <div class="sf-block" data-mode="${m}">
          <div class="sf-routes">${day.map(btn).join('')}${night.length ? `<span class="sf-night-label">noční</span>${night.map(btn).join('')}` : ''}</div>
          <div class="sf-list" data-sf="${m}"></div>
        </div>`;
    }

    html += `
      <div class="section-label">Odjezdová tabule</div>
      <div class="board">
        <div class="board-head"><span>Čas · linka · směr</span><span class="live-dot" id="boardMode">Jízdní řád</span></div>
        <div id="boardRows"></div>
      </div>
      <p class="footnote" id="footnote"></p>`;

    view.innerHTML = html;
    for (const c of cards) {
      c.el = view.querySelector(`[data-card="${c.key}"]`);
      c.refs = {};
      for (const r of $$('[data-ref]', c.el)) c.refs[r.dataset.ref] = r;
      c.lastX = null;
    }
    $('#favBtn').addEventListener('click', toggleFav);
  }

  function cardSkeleton(line, dir, k, key) {
    const D = line.dirs[dir];
    let approach = '';
    if (k === 0) {
      approach = `<div class="dep-terminus">Výchozí stanice · vlaky vyjíždějí odsud</div>`;
    } else {
      const m = Math.min(3, k);
      const names = [];
      for (let j = k - m; j <= k; j++) names.push(line.names[D.order[j]]);
      const ticks = names.map((_, j) => `<span class="track-tick${j === m ? ' here' : ''}" style="left:${(j / m) * 100}%"></span>`).join('');
      const labels = names.map((nm, j) => `<span style="left:${(j / m) * 100}%">${esc(j === m ? 'Zde' : nm)}</span>`).join('');
      approach = `
        <div class="approach" data-ref="approach">
          <div class="track">
            <div class="track-line"></div>
            <div class="track-fill" data-ref="fill"></div>
            ${ticks}
            <div class="track-train" data-ref="train">${ICON.chevR}</div>
          </div>
          <div class="track-labels" style="--lw:${[0, 46, 31, 21.5][m]}%">${labels}</div>
          <div class="approach-text" data-ref="atext"></div>
        </div>`;
    }
    return `
      <article class="dep-card" data-line="${line.id}" data-card="${key}">
        <div class="dep-top">
          ${badge(line.id, 'lg')}
          <div class="dep-dir">
            <span class="dep-dir-label">směr</span>
            <span class="dep-dir-name" data-ref="dest">${esc(D.dest)}</span>
          </div>
          <div class="cd" data-ref="cd"></div>
        </div>
        ${approach}
        <div class="dep-next" data-ref="next"></div>
      </article>`;
  }

  function liveValid() {
    const L = state.live.data;
    return !!(state.token && L && L.station === state.station && Date.now() - L.at < 150000);
  }

  function departuresFor(c, n, max = 6) {
    const line = LINES[c.id];
    if (liveValid()) {
      const nowMs = Date.now();
      return state.live.data.deps
        .filter((d) => d.line === c.id && d.dir === c.dir && !d.canceled)
        .map((d) => {
          const dep = n.t + (d.ms - nowMs) / 1000;
          return { dep, arr: dep - DWELL, live: true, headsign: d.headsign, delay: d.delay };
        })
        .filter((d) => d.dep >= n.t - 15)
        .sort((a, b) => a.dep - b.dep)
        .slice(0, max);
    }
    return modelDepartures(line, c.dir, c.si, n, max);
  }

  function countdownHTML(d, n) {
    if (d.night) {
      return `<span class="cd-sub" style="margin:0 0 5px">první vlak</span><span class="cd-night">${fmtTime(d.dep)}</span>`;
    }
    const sub = `${fmtTime(d.dep)}${d.last ? '<span class="dep-last">poslední</span>' : ''}${d.delay ? `<span class="dep-last">+${d.delay} min</span>` : ''}`;
    if (d.arr <= n.t) return `<span class="cd-now">Odjíždí</span><span class="cd-sub">${sub}</span>`;
    if (d.arr - n.t <= 40) return `<span class="cd-now">Přijíždí</span><span class="cd-sub">${sub}</span>`;
    const m = Math.floor((d.dep - n.t) / 60);
    if (m >= 60) return `<span class="cd-main"><span class="cd-num">${fmtTime(d.dep)}</span></span><span class="cd-sub">za ${fmtIn(d.dep - n.t)}</span>`;
    return `<span class="cd-main"><span class="cd-num">${m < 1 ? '&lt;1' : m}</span><span class="cd-unit">min</span></span><span class="cd-sub">${sub}</span>`;
  }

  function updateCard(c, n) {
    const line = LINES[c.id];
    const D = line.dirs[c.dir];
    const list = departuresFor(c, n);
    c.list = list;
    const { cd, next, approach, train, fill, atext, dest } = c.refs;

    if (dest) {
      const h = list[0] && list[0].headsign && list[0].headsign !== D.dest ? `${list[0].headsign}` : D.dest;
      setHTML(dest, esc(h));
    }

    if (!list.length) {
      setHTML(cd, `<span class="cd-sub">${liveValid() ? 'žádné odjezdy' : 'dnes již nejede'}</span>`);
      setHTML(next, '');
      if (approach) approach.hidden = true;
      return;
    }
    const first = list[0];
    setHTML(cd, countdownHTML(first, n));

    // Další odjezdy
    const more = list.slice(1, 4);
    setHTML(next, more.length
      ? `<span class="dep-next-label">Další</span>${more.map((d) => `<span class="tchip">${fmtTime(d.dep)}${d.night ? '' : `<small>${fmtIn(d.dep - n.t)}</small>`}</span>`).join('')}`
      : `<span class="dep-next-label">Poslední spoj dne</span>`);

    // Přibližování vlaku
    if (!approach) return;
    if (first.live) { approach.hidden = true; return; }
    approach.hidden = false;
    const m = Math.min(3, c.k);
    let x = 0, far = false, text = '';
    const e = n.t - first.T;
    if (first.night || e < 0) {
      far = true;
      text = first.night
        ? `Metro nyní nejede. První vlak vyjede z konečné <b>${esc(D.origin)}</b> v ${fmtTime(first.T)}.`
        : `Vlak vyjede z konečné <b>${esc(D.origin)}</b> v ${fmtTime(first.T)}`;
    } else {
      const s = trainState(line, c.dir, e);
      const pos = s.k + (s.dwell ? 0 : s.f);
      const away = c.k - pos;
      if (away > m) { far = true; x = 0; } else { x = (m - away) / m; }
      const cur = line.names[D.order[s.k]];
      const nxt = line.names[D.order[Math.min(s.k + 1, D.order.length - 1)]];
      if (s.k === c.k) text = 'Vlak stojí ve stanici';
      else if (s.dwell) text = `Vlak stojí ve stanici <b>${esc(cur)}</b>`;
      else text = `Vlak jede: <b>${esc(cur)}</b> → <b>${esc(nxt)}</b>`;
      if (away > m) {
        const st = Math.ceil(away - 1e-6);
        text += ` · ${st} ${plural(st, 'stanice', 'stanice', 'stanic')} odsud`;
      }
    }
    const jump = c.lastX != null && Math.abs(x - c.lastX) > 0.5;
    if (jump) { train.style.transition = 'none'; fill.style.transition = 'none'; void train.offsetWidth; }
    train.style.left = `${x * 100}%`;
    fill.style.width = `${x * 100}%`;
    if (jump) requestAnimationFrame(() => { train.style.transition = ''; fill.style.transition = ''; });
    c.lastX = x;
    train.classList.toggle('far', far);
    setHTML(atext, text);
  }

  /** Odjezdy tramvají/autobusů ze zastávky seskupené podle linky a směru. */
  function sfGroups(place, n) {
    if (!SF || !place || !place.node) return [];
    let deps;
    if (liveValid() && state.live.data.sf && place.name === state.station) {
      const nowMs = Date.now();
      deps = state.live.data.sf
        .filter((d) => !d.canceled)
        .map((d) => ({ route: d.route, head: d.head, inSec: (d.ms - nowMs) / 1000, code: d.plat, delay: d.delay }))
        .filter((d) => d.inSec > -20)
        .sort((a, b) => a.inSec - b.inSec);
    } else {
      deps = SF.departures(place.node, n.ms, 5400).map((d) => ({ route: d.route, head: d.head, inSec: d.inSec, code: d.plat.code }));
    }
    const groups = new Map();
    for (const d of deps) {
      const key = `${d.route.mode}${d.route.name}|${d.head}`;
      let g = groups.get(key);
      if (!g) groups.set(key, (g = { route: d.route, head: d.head, code: d.code, items: [] }));
      if (g.items.length < 4) g.items.push(d);
    }
    return [...groups.values()];
  }

  function sfRowHTML(g, n) {
    const [first, ...rest] = g.items;
    const isNow = first.inSec < 30;
    const firstTxt = isNow ? 'teď' : fmtIn(first.inSec);
    const more = rest.slice(0, 2);
    const allMin = more.every((d) => d.inSec < 3600);
    const next = more.map((d) => (d.inSec < 3600 ? `${Math.floor(d.inSec / 60)}${allMin ? '' : ' min'}` : fmtTime(n.t + d.inSec))).join(' · ');
    const unit = more.length && allMin ? ' min' : '';
    return `<div class="sf-row"${g.route.i >= 0 ? ` data-route="${g.route.i}"` : ''}>
      ${routeBadge(g.route)}
      <div class="sf-dest"><span class="sf-head">${esc(g.head)}</span><span class="sf-sub">${g.code ? `nástupiště ${esc(g.code)}` : MODE[g.route.mode].short}</span></div>
      <div class="sf-times"><span class="sf-first${isNow ? ' now' : ''}">${esc(firstTxt)}${first.delay ? `<em>+${first.delay}′</em>` : ''}</span>${next ? `<span class="sf-next">${esc(next + unit)}</span>` : ''}</div>
    </div>`;
  }

  function updateStation(n) {
    if (!state.station) return;
    const place = PLACES[state.station];
    for (const c of cards) updateCard(c, n);

    const rows = [];
    for (const c of cards) {
      const D = LINES[c.id].dirs[c.dir];
      for (const d of (c.list || []).slice(0, 6)) {
        rows.push({ inSec: d.dep - n.t, now: d.arr <= n.t, time: fmtTime(d.dep), badge: badge(c.id), dest: d.headsign || D.dest, delay: d.delay });
      }
    }

    if (SF && place.node) {
      const groups = sfGroups(place, n);
      for (const m of placeModes(place)) {
        const el = $(`[data-sf="${m}"]`);
        if (!el) continue;
        const gs = groups.filter((g) => g.route.mode === m);
        const limit = m === 'tram' || state.sfMore ? 99 : 8;
        setHTML(el, gs.length
          ? gs.slice(0, limit).map((g) => sfRowHTML(g, n)).join('') + (gs.length > limit ? `<button class="sf-more" data-more>Zobrazit další směry (${gs.length - limit})</button>` : '')
          : '<div class="sf-empty">Žádné odjezdy v příští hodině a půl</div>');
      }
      for (const g of groups) {
        if (!state.show[modeKey(g.route.mode)]) continue;
        for (const d of g.items.slice(0, 3)) {
          rows.push({ inSec: d.inSec, now: d.inSec < 30, time: fmtTime(n.t + d.inSec), badge: routeBadge(g.route, 'sm'), dest: g.head, delay: d.delay });
        }
      }
    }

    rows.sort((a, b) => a.inSec - b.inSec);
    const top = rows.slice(0, 10);
    const boardRows = $('#boardRows');
    if (!top.length) {
      setHTML(boardRows, '<div class="board-empty">Žádné další odjezdy.</div>');
    } else {
      setHTML(boardRows, top.map((r) => `<div class="board-row">
          <span class="board-time">${r.time}</span>
          ${r.badge}
          <span class="board-dest">${esc(r.dest)}${r.delay ? `<span class="board-delay">+${r.delay}′</span>` : ''}</span>
          <span class="board-in${r.now ? ' now' : ''}">${r.now ? 'teď' : r.inSec >= 3600 ? '' : fmtIn(r.inSec)}</span>
        </div>`).join(''));
    }
    const live = liveValid();
    setHTML($('#boardMode'), live ? 'Živě' : 'Jízdní řád');
    const parts = [];
    if (live) {
      parts.push('Odjezdy: živá data PID z Golemio API. Polohy vozidel na mapě vychází z jízdního řádu.');
    } else {
      if (place.metro) parts.push('Metro: orientační model intervalů (špička, sedlo, večer, víkend), ne oficiální jízdní řád.');
      if (place.node && SF) parts.push(`${IS_PRAGUE ? 'Tramvaje a autobusy' : 'Spoje'}: jízdní řády ${CITY.source} z otevřených dat (GTFS).`);
      if (IS_PRAGUE) parts.push('Pro živé odjezdy přidejte klíč Golemio v nastavení „Živá data“.');
      else {
        const geo = SF && SF.city ? SF.city.geometry || (SF.city.shapes ? 'gtfs' : 'straight') : 'gtfs';
        parts.push(`Polohy vozidel vychází z jízdního řádu${geo === 'osm' ? '; trasy linek jsou dopočítané podle mapy OpenStreetMap' : geo === 'straight' ? '; trasy mezi zastávkami jsou zjednodušené (přímé spojnice)' : ''}.`);
      }
    }
    setHTML($('#footnote'), parts.join(' '));
  }

  /* ---------- Linky ---------- */

  let lineRefs = null;
  const ROW_H = 46;

  function renderMetroLines(head) {
    const id = state.line;
    const line = LINES[id];
    const n = line.names.length;
    const view = $('#viewLines');
    let html = head + `<div class="line-switch">${LINE_IDS.map((l) => `
      <button class="line-btn" data-line="${l}" data-pick="${l}" aria-pressed="${l === id}">
        ${badge(l, 'lg')}
        <span class="line-btn-txt"><b>Linka ${l}</b><small data-sub="${l}">&nbsp;</small></span>
      </button>`).join('')}</div>`;
    html += `
      <div class="line-summary">
        <div><b id="lsTrains">–</b><span>vlaků v provozu</span></div>
        <div><b id="lsHw">–</b><span>aktuální interval</span></div>
        <div><b>${line.routeKm.toFixed(1).replace('.', ',')} km</b><span>${n} stanic · ${RUN_MINUTES[id]} min</span></div>
      </div>
      <div class="strip-legend" data-line="${id}">
        <span><i>${ICON.chevD}</i>směr ${esc(line.names[n - 1])}</span>
        <span>směr ${esc(line.names[0])}<i>${ICON.chevU}</i></span>
      </div>
      <div class="strip" data-line="${id}" style="--row:${ROW_H}px">
        <div class="strip-rail" style="top:${ROW_H / 2}px;height:${(n - 1) * ROW_H}px"></div>
        ${line.names.map((nm, i) => {
          const st = STATIONS[nm];
          const others = st.lines.filter((l) => l !== id);
          const cls = ['strip-row', st.xfer ? 'xfer' : '', i === 0 || i === n - 1 ? 'end' : '', nm === state.station ? 'sel' : ''].join(' ');
          return `<div class="${cls}" data-station="${esc(nm)}" role="button" tabindex="0">
            <span class="strip-node"></span>
            <span class="strip-name">${esc(nm)}</span>
            <span class="strip-xfers">${others.map((l) => badge(l, 'xs')).join('')}</span>
            <span class="strip-times" data-times="${i}"></span>
          </div>`;
        }).join('')}
        <div id="stripTrains"></div>
      </div>`;
    view.innerHTML = html;
    lineRefs = { id, trains: new Map(), box: $('#stripTrains'), times: $$('[data-times]', view), lastTimes: 0 };
    updateLines(now(), true);
  }

  function updateMetroLines(n, forceTimes) {
    const line = LINES[lineRefs.id];
    const nn = line.names.length;
    const seen = new Set();
    let count = 0;
    for (const dir of [0, 1]) {
      for (const tr of activeTrains(line, dir, n)) {
        count++;
        const key = `${dir}-${tr.T}`;
        seen.add(key);
        let el = lineRefs.trains.get(key);
        const k = tr.k + (tr.dwell ? 0 : tr.f);
        const idx = dir === 0 ? k : nn - 1 - k;
        if (!el) {
          el = makeEl('div', `strip-train d${dir}`, dir === 0 ? ICON.chevD : ICON.chevU);
          el.style.transition = 'none';
          el.style.top = `${idx * ROW_H + ROW_H / 2}px`;
          lineRefs.box.appendChild(el);
          lineRefs.trains.set(key, el);
          requestAnimationFrame(() => { el.style.transition = ''; });
        } else {
          el.style.top = `${idx * ROW_H + ROW_H / 2}px`;
        }
      }
    }
    for (const [key, el] of lineRefs.trains) {
      if (!seen.has(key)) { el.remove(); lineRefs.trains.delete(key); }
    }
    $('#lsTrains').textContent = count;
    const hw = headwayAt(line.id, n.t / 60, n.dayType);
    $('#lsHw').textContent = count ? `${fmtHeadway(hw)} min` : 'nejede';

    for (const l of LINE_IDS) {
      const sub = $(`[data-sub="${l}"]`);
      if (!sub) continue;
      const c = activeTrains(LINES[l], 0, n).length + activeTrains(LINES[l], 1, n).length;
      sub.textContent = c ? `à ${fmtHeadway(headwayAt(l, n.t / 60, n.dayType))} min` : 'nejede';
    }

    if (forceTimes || n.ms - lineRefs.lastTimes > 1000) {
      lineRefs.lastTimes = n.ms;
      lineRefs.times.forEach((el, i) => {
        const parts = [];
        for (const dir of [0, 1]) {
          const d = modelDepartures(line, dir, i, n, 1)[0];
          if (!d) continue;
          const txt = d.night ? fmtTime(d.dep) : d.arr <= n.t ? 'teď' : d.dep - n.t < 60 ? '<1′' : `${Math.floor((d.dep - n.t) / 60)}′`;
          parts.push(`<em>${dir === 0 ? ICON.chevD : ICON.chevU}${esc(txt)}</em>`);
        }
        setHTML(el, parts.join(''));
      });
    }
  }


  /* ---------- Linky tramvají a autobusů ---------- */

  const LINE_MODES = [
    { id: 'metro', label: 'Metro', icon: '<span class="mm">M</span>' },
    { id: 'tram', label: 'Tramvaje', icon: ICON.tram },
    { id: 'bus', label: 'Autobusy', icon: ICON.bus },
  ];

  function modeSwitchHTML() {
    return '';
    return `<div class="mode-switch" role="group" aria-label="Druh dopravy">${LINE_MODES.map((m) => `
      <button class="mode-btn" data-lmode="${m.id}" data-mode="${m.id}" aria-pressed="${state.lineMode === m.id}">${m.icon}<span>${m.label}</span></button>`).join('')}</div>`;
  }

  const routesOfMode = (mode) => SF.routes.filter((r) => r.mode === mode);
  const IN_SERVICE = { tram: 'tramvají v provozu', bus: 'autobusů v provozu', trolley: 'trolejbusů v provozu' };

  function renderLines() {
    state.lineMode = state.mode;
    if (state.lineMode === 'metro' || !SF) {
      renderMetroLines(modeSwitchHTML());
      return;
    }
    lineRefs = null;
    const view = $('#viewLines');
    const route = state.sfRoute != null ? SF.routes[state.sfRoute] : null;
    if (!route || route.mode !== state.lineMode) {
      state.sfRoute = null;
      const all = routesOfMode(state.lineMode);
      const groups = [['Denní linky', all.filter((r) => !r.night)], ['Noční linky', all.filter((r) => r.night)]];
      view.innerHTML = modeSwitchHTML() + `
        <div class="line-summary sf-sum">
          <div><b id="smVeh">–</b><span>${IN_SERVICE[state.lineMode] || 'vozidel v provozu'}</span></div>
          <div><b>${all.length}</b><span>linek</span></div>
          <div><b id="smRoutes">–</b><span>linek právě jede</span></div>
        </div>
        ${groups.filter(([, l]) => l.length).map(([title, list]) => `
          <div class="section-label">${title}</div>
          <div class="route-grid">${list.map((r) => `<button class="route-cell" data-route="${r.i}" title="${esc(r.long)}">${routeBadge(r, 'lg')}</button>`).join('')}</div>`).join('')}
        <p class="footnote">Vyberte linku – zobrazí se její trasa na mapě a vozidla na trase.</p>`;
      lineRefs = { sfList: true };
      updateLines(now(), true);
      return;
    }

    const pat = SF.mainPattern(route, 0);
    const back = SF.mainPattern(route, 1);
    const stops = [];
    for (const pi of pat.plats) {
      const nd = SF.nodes[SF.plats[pi].node];
      if (!stops.length || stops[stops.length - 1] !== nd) stops.push(nd);
    }
    const idx = new Map();
    stops.forEach((nd, i) => { if (!idx.has(nd.i)) idx.set(nd.i, i); });
    const n = stops.length;
    view.innerHTML = modeSwitchHTML() + `
      <button class="back-btn" data-back>${ICON.chevL}Všechny linky</button>
      <div class="route-hero" data-mode="${route.mode}">
        ${routeBadge(route, 'xl')}
        <div><b>${route.night ? 'Noční linka' : MODE[route.mode].short === 'Tram' ? 'Tramvaj' : MODE[route.mode].short} ${esc(route.name)}</b><small>${esc(route.long)}</small></div>
      </div>
      <div class="line-summary">
        <div><b id="srVeh">–</b><span>vozidel v provozu</span></div>
        <div><b id="srHw">–</b><span>interval</span></div>
        <div><b>${(pat.len / 1000).toFixed(1).replace('.', ',')} km</b><span>${n} zastávek</span></div>
      </div>
      <div class="strip-legend" data-mode="${route.mode}">
        <span><i>${ICON.chevD}</i>${esc(pat.head)}</span>
        <span>${esc(back && back !== pat ? back.head : '')}<i>${ICON.chevU}</i></span>
      </div>
      <div class="strip" data-mode="${route.mode}" style="--row:${ROW_H}px">
        <div class="strip-rail" style="top:${ROW_H / 2}px;height:${(n - 1) * ROW_H}px"></div>
        ${stops.map((nd, i) => {
          const place = PLACES[nd.name];
          const metro = place && place.metro;
          const cls = ['strip-row', metro ? 'xfer' : '', i === 0 || i === n - 1 ? 'end' : '', nd.name === state.station ? 'sel' : ''].join(' ');
          return `<div class="${cls}" data-station="${esc(nd.name)}" role="button" tabindex="0">
            <span class="strip-node"></span>
            <span class="strip-name">${esc(nd.name)}</span>
            <span class="strip-xfers">${metro ? metro.lines.map((l) => badge(l, 'xs')).join('') : ''}</span>
            <span class="strip-times" data-times="${i}"></span>
          </div>`;
        }).join('')}
        <div id="stripTrains"></div>
      </div>`;
    lineRefs = { route, pat, stops, idx, trains: new Map(), box: $('#stripTrains'), times: $$('[data-times]', view), lastTimes: 0 };
    updateLines(now(), true);
  }

  function updateLines(n, forceTimes) {
    if (state.tab !== 'lines' || !lineRefs) return;
    if (lineRefs.id) { updateMetroLines(n, forceTimes); return; }
    const active = SF.active(n.ms);
    if (lineRefs.sfList) {
      const mine = active.filter((v) => v.route.mode === state.lineMode);
      const el = $('#smVeh');
      if (el) el.textContent = mine.length;
      const r = $('#smRoutes');
      if (r) r.textContent = new Set(mine.map((v) => v.route.i)).size;
      return;
    }
    const { route, idx } = lineRefs;
    const seen = new Set();
    let count = 0;
    for (const v of active) {
      if (v.route !== route) continue;
      count++;
      const st = SF.vehicleAt(v, n.ms);
      const ia = idx.get(SF.plats[st.pat.plats[st.k]].node);
      const ib = idx.get(SF.plats[st.pat.plats[st.k + 1]].node);
      if (ia == null || ib == null) continue;
      const pos = ia + (ib - ia) * st.f;
      const down = ib >= ia;
      seen.add(v.id);
      let el = lineRefs.trains.get(v.id);
      const top = `${pos * ROW_H + ROW_H / 2}px`;
      if (!el) {
        el = makeEl('div', `strip-train d${down ? 0 : 1}`, down ? ICON.chevD : ICON.chevU);
        el.style.transition = 'none';
        el.style.top = top;
        lineRefs.box.appendChild(el);
        lineRefs.trains.set(v.id, el);
        requestAnimationFrame(() => { el.style.transition = ''; });
      } else {
        el.style.top = top;
      }
    }
    for (const [key, el] of lineRefs.trains) {
      if (!seen.has(key)) { el.remove(); lineRefs.trains.delete(key); }
    }
    const vEl = $('#srVeh');
    if (vEl) vEl.textContent = count;

    if (forceTimes || n.ms - lineRefs.lastTimes > 2000) {
      lineRefs.lastTimes = n.ms;
      let hw = null;
      lineRefs.times.forEach((el, i) => {
        const deps = SF.departures(lineRefs.stops[i], n.ms, 3600).filter((d) => d.route === route);
        const parts = [];
        for (const dir of [0, 1]) {
          const d = deps.find((x) => x.tim.pat.dir === dir);
          if (!d) continue;
          const txt = d.inSec < 30 ? 'teď' : `${Math.floor(d.inSec / 60)}′`;
          parts.push(`<em>${dir === 0 ? ICON.chevD : ICON.chevU}${esc(txt)}</em>`);
        }
        if (i === 0) {
          const d0 = deps.filter((x) => x.tim.pat.dir === 0);
          if (d0.length >= 2) hw = (d0[d0.length - 1].inSec - d0[0].inSec) / 60 / (d0.length - 1);
        }
        setHTML(el, parts.join(''));
      });
      const hEl = $('#srHw');
      if (hEl) hEl.textContent = hw ? `${Math.max(1, Math.round(hw))} min` : count ? '—' : 'nejede';
    }
  }

  function openSfRoute(i) {
    const route = SF.routes[i];
    if (!route) return;
    state.lineMode = route.mode;
    state.sfRoute = i;
    const key = route.mode;
    setMode(key, { quiet: true, keepRoute: true });
    if (state.tab !== 'lines') switchTab('lines');
    else { renderLines(); applyLinesMap(); }
  }

  /** Mapa pro záložku Linky: zvýraznění linky metra nebo trasy tramvaje/autobusu. */
  function applyLinesMap() {
    const metro = state.lineMode === 'metro' || !SF;
    state.focusLine = state.tab === 'lines' && metro ? state.line : null;
    const route = state.tab === 'lines' && !metro && state.sfRoute != null ? SF.routes[state.sfRoute] : null;
    if (SF) setSfRouteHighlight(route);
    applyFocus();
    applySurfaceVisibility();
    if (!map || state.tab !== 'lines') return;
    syncPadding();
    const dur = reducedMotion ? 0 : 900;
    if (metro) {
      map.fitBounds(lineBounds(state.line), { padding: 30, duration: dur });
    } else if (route) {
      const b = new maplibregl.LngLatBounds();
      for (const f of sfRouteGeo.features) for (const c of f.geometry.coordinates) b.extend(c);
      if (!b.isEmpty()) map.fitBounds(b, { padding: 40, duration: dur, maxZoom: 15 });
    }
  }

  /* ---------- Přehled sítě (vpravo nahoře) ---------- */

  function renderNetwork() {
    const metroCards = LINE_IDS.map((id) => `
      <button class="net-card" data-line="${id}" data-net="${id}" aria-pressed="false" title="Linka ${id}">
        ${badge(id)}
        <span class="net-txt"><b data-nc="${id}">–</b><span data-nh="${id}">&nbsp;</span></span>
      </button>`).join('');
    const sfCards = SF ? ['tram', 'trolley', 'bus'].filter((m) => AVAILABLE_MODES.includes(m)).map((m) => `
      <button class="net-card" data-mode="${m}" data-netmode="${m}" aria-pressed="false" title="${MODE[m].label}">
        <span class="mode-badge" data-mode="${m}">${ICON[m]}</span>
        <span class="net-txt"><b data-ncm="${m}">–</b><span>${IN_SERVICE[m]}</span></span>
      </button>`).join('') : '';
    $('#network').innerHTML = metroCards + sfCards;
    $$('[data-net]').forEach((b) => b.addEventListener('click', () => {
      const id = b.dataset.net;
      if (state.tab === 'lines' && state.lineMode === 'metro' && state.line === id) {
        switchTab('station');
      } else {
        state.line = id;
        state.lineMode = 'metro';
        setMode('metro', { quiet: true });
        if (state.tab === 'lines') { renderLines(); applyLinesMap(); } else switchTab('lines');
      }
    }));
    $$('[data-netmode]').forEach((b) => b.addEventListener('click', () => {
      const m = b.dataset.netmode;
      if (state.tab === 'lines' && state.lineMode === m && state.sfRoute == null) {
        switchTab('station');
      } else {
        state.lineMode = m;
        state.sfRoute = null;
        setMode(m, { quiet: true });
        if (state.tab === 'lines') { renderLines(); applyLinesMap(); } else switchTab('lines');
      }
    }));
  }

  function updateNetwork(n) {
    for (const id of LINE_IDS) {
      const c = activeTrains(LINES[id], 0, n).length + activeTrains(LINES[id], 1, n).length;
      const b = $(`[data-nc="${id}"]`);
      const h = $(`[data-nh="${id}"]`);
      if (c) {
        b.textContent = `${c} ${plural(c, 'vlak', 'vlaky', 'vlaků')}`;
        h.textContent = `interval ${fmtHeadway(headwayAt(id, n.t / 60, n.dayType))} min`;
      } else {
        b.textContent = 'Nejede';
        h.textContent = `od ${fmtTime(origins(id, 0, n.dayType)[0])}`;
      }
    }
    if (SF) {
      const cnt = { tram: 0, bus: 0, trolley: 0 };
      for (const v of SF.active(n.ms)) cnt[v.route.mode]++;
      for (const m of SF_MODES) {
        const el = $(`[data-ncm="${m}"]`);
        if (el) el.textContent = cnt[m];
      }
    }
    const lines = state.tab === 'lines';
    const focus = lines ? (state.lineMode === 'metro' ? state.line : state.lineMode) : null;
    $('#network').classList.toggle('has-focus', !!focus);
    $$('[data-net]').forEach((b) => b.setAttribute('aria-pressed', String(lines && state.lineMode === 'metro' && b.dataset.net === state.line)));
    $$('[data-netmode]').forEach((b) => b.setAttribute('aria-pressed', String(lines && state.lineMode === b.dataset.netmode)));
    $$('[data-net]').forEach((b) => { b.hidden = !state.show.metro; });
    $$('[data-netmode]').forEach((b) => { b.hidden = !state.show[b.dataset.netmode]; });
  }

  /* ---------- Taby ---------- */

  function switchTab(tab, opts = {}) {
    state.tab = tab;
    const tabs = $('#tabs');
    tabs.dataset.active = tab;
    $$('.tab', tabs).forEach((t) => t.setAttribute('aria-selected', String(t.dataset.tab === tab)));
    $('#viewStation').hidden = tab !== 'station';
    $('#viewLines').hidden = tab !== 'lines';
    $('#panelBody').scrollTop = 0;
    if (tab === 'lines') {
      renderLines();
      applyLinesMap();
    } else {
      state.focusLine = null;
      if (SF) setSfRouteHighlight(null);
      applyFocus();
      applySurfaceVisibility();
      if (opts.fly !== false && state.station) flyToStation(state.station);
    }
    updateNetwork(now());
  }

  /* ---------- Vyhledávání ---------- */

  const searchInput = $('#search');
  const results = $('#searchResults');
  let resultItems = [];
  let activeIdx = -1;

  function runSearch() {
    const q = norm(searchInput.value.trim());
    if (!q) { closeResults(); return; }
    resultItems = PLACE_LIST
      .map((st) => {
        const i = st.key.indexOf(q);
        if (i < 0) return null;
        const wordStart = i === 0 || /[\s.\-]/.test(st.key[i - 1]);
        return { st, i, score: (i === 0 ? 0 : wordStart ? 1 : 2) + (placeKeys(st).includes(state.mode) ? 0 : 0.9) + i / 100 };
      })
      .filter(Boolean)
      .sort((a, b) => a.score - b.score || a.st.name.localeCompare(b.st.name, 'cs'))
      .slice(0, 10);
    activeIdx = resultItems.length ? 0 : -1;
    if (!resultItems.length) {
      results.innerHTML = '<li class="empty">Žádná stanice ani zastávka neodpovídá</li>';
    } else {
      results.innerHTML = resultItems.map((r, idx) => {
        const nm = r.st.name;
        const hl = `${esc(nm.slice(0, r.i))}<mark>${esc(nm.slice(r.i, r.i + q.length))}</mark>${esc(nm.slice(r.i + q.length))}`;
        const metro = r.st.metro;
        const modes = placeModes(r.st);
        const meta = metro ? (metro.xfer ? 'přestup' : 'metro') : modes.map((m) => MODE[m].short.toLowerCase()).join(' · ');
        return `<li role="option" id="res-${idx}" data-idx="${idx}" aria-selected="${idx === activeIdx}">
          <span class="res-badges">${metro ? metro.lines.map((l) => badge(l, 'sm')).join('') : ''}${modes.map((m) => `<span class="mode-dot" data-mode="${m}">${ICON[m]}</span>`).join('')}</span>
          <span class="res-name">${hl}</span><span class="res-meta">${meta}</span></li>`;
      }).join('');
    }
    results.hidden = false;
    searchInput.setAttribute('aria-expanded', 'true');
  }

  function closeResults() {
    results.hidden = true;
    searchInput.setAttribute('aria-expanded', 'false');
    activeIdx = -1;
  }

  function setActive(i) {
    if (!resultItems.length) return;
    activeIdx = (i + resultItems.length) % resultItems.length;
    $$('li', results).forEach((li, idx) => li.setAttribute('aria-selected', String(idx === activeIdx)));
    const li = $(`#res-${activeIdx}`);
    if (li) li.scrollIntoView({ block: 'nearest' });
  }

  function pickResult(i) {
    const r = resultItems[i];
    if (!r) return;
    searchInput.value = '';
    closeResults();
    searchInput.blur();
    selectStation(r.st.name);
    if (isMobile()) panel.classList.remove('expanded');
  }

  searchInput.addEventListener('input', runSearch);
  searchInput.addEventListener('focus', () => { if (searchInput.value) runSearch(); });
  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(activeIdx + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(activeIdx - 1); }
    else if (e.key === 'Enter') { e.preventDefault(); pickResult(Math.max(0, activeIdx)); }
    else if (e.key === 'Escape') { searchInput.value = ''; closeResults(); searchInput.blur(); }
  });
  results.addEventListener('mousedown', (e) => {
    const li = e.target.closest('li[data-idx]');
    if (li) { e.preventDefault(); pickResult(+li.dataset.idx); }
  });
  searchInput.addEventListener('blur', () => setTimeout(closeResults, 120));
  document.addEventListener('keydown', (e) => {
    const typing = /^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName);
    if (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey) { e.preventDefault(); searchInput.focus(); }
  });

  /* ---------- Rychlá volba & oblíbené ---------- */

  function renderQuick() {
    const myFavs = state.favs.filter((nm) => PLACES[nm] && placeKeys(PLACES[nm]).includes(state.mode));
    const favs = myFavs.length ? myFavs : (POPULAR_BY[state.mode] || POPULAR).filter((nm) => PLACES[nm]);
    const label = myFavs.length ? 'Oblíbené' : 'Časté';
    $('#quick').innerHTML = `<span class="quick-label">${label}</span>` + favs.map((nm) => {
      const st = PLACES[nm];
      if (!st) return '';
      const dots = [...(st.metro ? st.metro.lines.map((l) => `<i data-line="${l}"></i>`) : []), ...placeModes(st).map((m) => `<i data-mode="${m}"></i>`)];
      return `<button class="qchip${nm === state.station ? ' active' : ''}" data-q="${esc(nm)}">
        <span class="qdots">${dots.slice(0, 4).join('')}</span>${esc(nm)}</button>`;
    }).join('');
  }
  $('#quick').addEventListener('click', (e) => {
    const b = e.target.closest('[data-q]');
    if (b) selectStation(b.dataset.q);
  });

  function toggleFav() {
    const nm = state.station;
    const i = state.favs.indexOf(nm);
    if (i >= 0) state.favs.splice(i, 1); else state.favs.unshift(nm);
    store.set(FAV_KEY, state.favs);
    const on = i < 0;
    const b = $('#favBtn');
    b.setAttribute('aria-pressed', String(on));
    b.title = on ? 'Odebrat z oblíbených' : 'Přidat do oblíbených';
    renderQuick();
    toast(on ? `${nm} přidána do oblíbených` : `${nm} odebrána z oblíbených`);
  }

  /* ---------- Nejbližší stanice ---------- */

  $('#nearestBtn').addEventListener('click', () => {
    const btn = $('#nearestBtn');
    if (!navigator.geolocation) { toast('Prohlížeč nepodporuje určení polohy'); return; }
    btn.classList.add('busy');
    navigator.geolocation.getCurrentPosition((pos) => {
      btn.classList.remove('busy');
      const me = [pos.coords.longitude, pos.coords.latitude];
      state.me = me;
      let best = null, bestD = Infinity;
      const visible = (p) => (p.metro && state.show.metro) || placeModes(p).some((m) => state.show[modeKey(m)]);
      for (const st of PLACE_LIST) {
        if (!visible(st)) continue;
        const d = distM(me, st.center);
        if (d < bestD) { bestD = d; best = st; }
      }
      if (map) {
        if (!meMarker) meMarker = new maplibregl.Marker({ element: makeEl('div', 'me-marker') });
        meMarker.setLngLat(me).addTo(map);
      }
      selectStation(best.name, { fly: false });
      if (map) {
        syncPadding();
        if (bestD < 15000) {
          const b = new maplibregl.LngLatBounds(me, me).extend(best.center);
          map.fitBounds(b, { padding: 70, maxZoom: 15.5, duration: reducedMotion ? 0 : 900 });
        } else {
          flyToStation(best.name);
        }
      }
      toast(bestD < 15000
        ? `Nejbližší zastávka: ${best.name} · ${fmtDist(bestD)}`
        : `Jste mimo Prahu — nejbližší zastávka je ${best.name} (${fmtDist(bestD)})`);
    }, () => {
      btn.classList.remove('busy');
      toast('Polohu se nepodařilo zjistit');
    }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 });
  });

  /* ---------- Živá data (Golemio) ---------- */

  function parseLive(d, stationName) {
    const id = d.route && d.route.short_name;
    if (!LINES[id]) return null;
    const st = STATIONS[stationName];
    if (!st) return null;
    const si = st.idx[id];
    if (si == null) return null;
    const ts = d.departure_timestamp || {};
    const ms = Date.parse(ts.predicted || ts.scheduled);
    if (!Number.isFinite(ms)) return null;
    const line = LINES[id];
    const head = String((d.trip && d.trip.headsign) || '').trim();
    let dir;
    const hi = line.names.findIndex((nm) => norm(nm) === norm(head));
    if (hi >= 0 && hi !== si) dir = hi > si ? 0 : 1;
    else if (norm(head).includes(norm(line.names[0]))) dir = 1;
    else dir = 0;
    const delay = d.delay && d.delay.is_available && d.delay.minutes > 0 ? d.delay.minutes : null;
    return { line: id, dir, ms, headsign: head || line.dirs[dir].dest, delay, canceled: !!(d.trip && d.trip.is_canceled) };
  }

  const SF_ROUTE_BY = SF ? new Map(SF.routes.map((r) => [`${r.mode}|${r.name}`, r])) : new Map();
  const LIVE_TYPE = { 0: 'tram', 3: 'bus', 11: 'trolley' };

  /** Živý odjezd tramvaje / autobusu / trolejbusu z Golemio. */
  function parseLiveSurface(d) {
    const mode = LIVE_TYPE[d.route && d.route.type];
    if (!mode) return null;
    const name = String(d.route.short_name || '');
    const ts = d.departure_timestamp || {};
    const ms = Date.parse(ts.predicted || ts.scheduled);
    if (!name || !Number.isFinite(ms)) return null;
    const route = SF_ROUTE_BY.get(`${mode}|${name}`) || { i: -1, name, mode, night: !!d.route.is_night };
    return {
      route, ms,
      head: String((d.trip && d.trip.headsign) || '').trim(),
      plat: (d.stop && d.stop.platform_code) || '',
      delay: d.delay && d.delay.is_available && d.delay.minutes > 0 ? d.delay.minutes : null,
      canceled: !!(d.trip && d.trip.is_canceled),
    };
  }

  async function fetchLive() {
    clearTimeout(state.live.timer);
    if (!IS_PRAGUE) return;
    if (!state.token || !state.station) { updateSource(); return; }
    const station = state.station;
    state.live.loading = true;
    updateSource();
    try {
      const url = `${LIVE_URL}?names=${encodeURIComponent(station)}&minutesAfter=90&limit=60&mode=departures`;
      const res = await fetch(url, { headers: { 'X-Access-Token': state.token, Accept: 'application/json' } });
      if (!res.ok) throw new Error(res.status === 401 || res.status === 403 ? 'neplatný API klíč' : `chyba serveru (${res.status})`);
      const json = await res.json();
      if (station !== state.station) return;
      const all = json.departures || [];
      const deps = all
        .filter((d) => d.route && LINES[d.route.short_name])
        .map((d) => parseLive(d, station))
        .filter(Boolean);
      const sf = SF ? all.map(parseLiveSurface).filter(Boolean) : [];
      state.live.data = { station, at: Date.now(), deps, sf };
      state.live.error = null;
    } catch (err) {
      if (station !== state.station) return;
      state.live.data = null;
      state.live.error = err && err.message && !/fetch/i.test(err.message) ? err.message : 'síť nedostupná';
    } finally {
      state.live.loading = false;
      updateSource();
      updateStation(now());
      if (state.token) state.live.timer = setTimeout(fetchLive, LIVE_POLL_MS);
    }
    return state.live.error;
  }

  function updateSource() {
    const chip = $('#sourceChip');
    const txt = $('#sourceText');
    if (!IS_PRAGUE) {
      chip.dataset.state = 'model';
      txt.textContent = `Jízdní řád · ${CITY.source}`;
      return;
    }
    if (!state.token) {
      chip.dataset.state = 'model';
      txt.textContent = 'Jízdní řád · orientační model';
    } else if (state.live.error) {
      chip.dataset.state = 'error';
      txt.textContent = `Živá data: ${state.live.error}`;
    } else if (liveValid()) {
      chip.dataset.state = 'live';
      const age = Math.round((Date.now() - state.live.data.at) / 1000);
      txt.textContent = `Živě · Golemio · před ${age} s`;
    } else {
      chip.dataset.state = 'model';
      txt.textContent = state.live.loading ? 'Načítám živá data…' : 'Jízdní řád · orientační model';
    }
  }

  const dlg = $('#settings');
  function openSettings() {
    if (!IS_PRAGUE) return;
    $('#tokenInput').value = state.token;
    const s = $('#tokenStatus');
    s.className = 'dialog-status';
    s.textContent = state.token ? (state.live.error ? `Chyba: ${state.live.error}` : 'Klíč je uložen.') : '';
    if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', '');
  }
  $('#settingsBtn').addEventListener('click', openSettings);
  $('#sourceChip').addEventListener('click', openSettings);
  $('#settingsForm').addEventListener('submit', async (e) => {
    const submitter = e.submitter;
    if (submitter && submitter.value === 'cancel') return;
    e.preventDefault();
    const v = $('#tokenInput').value.trim();
    const s = $('#tokenStatus');
    state.token = v;
    store.set('metropy.golemioToken', v || null);
    if (!v) { dlg.close(); updateSource(); updateStation(now()); return; }
    s.className = 'dialog-status';
    s.textContent = 'Ověřuji klíč…';
    const err = await fetchLive();
    if (err) {
      s.className = 'dialog-status err';
      s.textContent = `Nepodařilo se načíst živá data: ${err}. Zobrazuji model.`;
    } else {
      s.className = 'dialog-status ok';
      s.textContent = 'Připojeno — odjezdy jsou živé.';
      setTimeout(() => dlg.close(), 900);
    }
  });
  $('#tokenClear').addEventListener('click', () => {
    state.token = '';
    store.set('metropy.golemioToken', null);
    clearTimeout(state.live.timer);
    state.live.data = null;
    state.live.error = null;
    $('#tokenInput').value = '';
    $('#tokenStatus').textContent = 'Klíč odebrán.';
    updateSource();
    updateStation(now());
  });

  /* ---------- Toast ---------- */

  let toastTimer = null;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2800);
  }

  /* ---------- Motiv ---------- */

  function setTheme(theme, persist) {
    if (theme === state.theme) return;
    state.theme = theme;
    document.documentElement.dataset.theme = theme;
    if (persist) { state.themeExplicit = true; store.set('metropy.theme', theme); }
    if (map) {
      mapReady = false;
      map.setStyle(MAP_STYLES[theme], { diff: false });
    }
  }
  $('#themeBtn').addEventListener('click', () => setTheme(state.theme === 'dark' ? 'light' : 'dark', true));
  $('#tiltBtn').addEventListener('click', () => setView3d(!state.view3d));

  const MODE_INFO = {
    metro: { label: 'Metro', icon: '<span class="mp-metro">M</span>', meta: `3 linky · ${STATION_LIST.length} stanic` },
    tram: { label: 'Tramvaje', icon: ICON.tram, meta: SF ? `${SF.routes.filter((r) => r.mode === 'tram').length} linek · ${SF.nodes.filter((n) => n.modes & 1).length} zastávek` : '' },
    trolley: { label: 'Trolejbusy', icon: ICON.trolley, meta: SF ? `${SF.routes.filter((r) => r.mode === 'trolley').length} linek · ${SF.nodes.filter((n) => n.modes & 4).length} zastávek` : '' },
    bus: { label: 'Autobusy', icon: ICON.bus, meta: SF ? `${SF.routes.filter((r) => r.mode === 'bus').length} linek · ${SF.nodes.filter((n) => n.modes & 2).length} zastávek` : '' },
  };
  const PICK_MODES = AVAILABLE_MODES.length ? AVAILABLE_MODES : ['metro'];
  const modeBtn = $('#modeBtn');
  const modeMenu = $('#modeMenu');

  function renderModeMenu() {
    modeMenu.innerHTML = PICK_MODES.map((m) => `
      <button type="button" role="menuitemradio" class="mm-item" data-pick-mode="${m}" data-mode="${m}" aria-checked="${state.mode === m}">
        <span class="mp-tile">${MODE_INFO[m].icon}</span>
        <span class="mm-txt"><b>${MODE_INFO[m].label}</b><small>${MODE_INFO[m].meta}</small></span>
        <svg class="mm-check" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>
      </button>`).join('');
  }

  function syncModeUI() {
    const info = MODE_INFO[state.mode];
    modeBtn.dataset.mode = state.mode;
    $('#modeTile').innerHTML = info.icon;
    modeBtn.title = `Zobrazeno: ${info.label} (změnit)`;
    modeBtn.setAttribute('aria-label', `Zobrazená doprava: ${info.label}. Změnit`);
    $$('[data-pick-mode]', modeMenu).forEach((b) => b.setAttribute('aria-checked', String(b.dataset.pickMode === state.mode)));
  }

  function openModeMenu(focusItem) {
    modeMenu.hidden = false;
    modeBtn.setAttribute('aria-expanded', 'true');
    if (focusItem) (modeMenu.querySelector('[aria-checked="true"]') || modeMenu.firstElementChild).focus();
  }
  function closeModeMenu(refocus) {
    if (modeMenu.hidden) return;
    modeMenu.hidden = true;
    modeBtn.setAttribute('aria-expanded', 'false');
    if (refocus) modeBtn.focus();
  }

  modeBtn.addEventListener('click', () => (modeMenu.hidden ? openModeMenu(false) : closeModeMenu(false)));
  modeBtn.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); openModeMenu(true); }
  });
  modeMenu.addEventListener('click', (e) => {
    const b = e.target.closest('[data-pick-mode]');
    if (!b) return;
    closeModeMenu(true);
    setMode(b.dataset.pickMode);
  });
  modeMenu.addEventListener('keydown', (e) => {
    const items = $$('[data-pick-mode]', modeMenu);
    const i = items.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length].focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
    else if (e.key === 'Escape') { e.preventDefault(); closeModeMenu(true); }
    else if (e.key === 'Tab') closeModeMenu(false);
  });
  document.addEventListener('mousedown', (e) => {
    if (!modeMenu.hidden && !e.target.closest('#modePick')) closeModeMenu(false);
  });

  /** Přepne zobrazený druh dopravy – vždy je vidět jen jeden (metro, tramvaje, nebo autobusy). */
  function setMode(m, opts = {}) {
    if (!PICK_MODES.includes(m)) m = 'metro';
    if (state.mode === m && !opts.force) return;
    state.mode = m;
    state.show = { metro: m === 'metro', tram: m === 'tram', bus: m === 'bus', trolley: m === 'trolley' };
    store.set('metropy.mode', m);
    if (state.lineMode !== m) {
      state.lineMode = m;
      if (!opts.keepRoute) state.sfRoute = null;
    }
    syncModeUI();
    renderQuick();
    placeSelMarker();
    applyMetroVisibility();
    applySurfaceVisibility();
    if (state.tab === 'lines') { renderLines(); applyLinesMap(); }
    let moved = false;
    if (state.station && !opts.skipStation) {
      const here = PLACES[state.station];
      // Zvolená zastávka daný druh dopravy nemá → přeskočit na nejbližší, která ho má
      if (!placeKeys(here).includes(m)) {
        const near = nearestPlace(here.center, m, 2000);
        if (near) {
          selectStation(near.p.name, { silentSwitch: true });
          if (!opts.quiet) toast(`${MODE_INFO[m].label}: nejbližší zastávka ${near.p.name} · ${fmtDist(near.d)}`);
          moved = true;
        }
      }
      if (!moved) { renderStation(); updateStation(now()); }
    }
    updateNetwork(now());
    if (!opts.quiet && !moved && m !== 'metro' && map && map.getZoom() < SF_MINZOOM[m]) {
      toast(`${MODE_INFO[m].label}: vozidla se ukážou po přiblížení mapy`);
    }
  }

  /** Nejbližší zastávka s daným druhem dopravy (do maxD metrů); přednost má ta, odkud teď něco jede. */
  function nearestPlace(ll, m, maxD) {
    const cands = [];
    for (const p of PLACE_LIST) {
      if (!placeKeys(p).includes(m)) continue;
      const d = distM(ll, p.center);
      if (d <= maxD) cands.push({ p, d });
    }
    cands.sort((a, b) => a.d - b.d);
    if (m === 'metro' || !SF) return cands[0] || null;
    const ms = Date.now();
    const runs = (c) => SF.departures(c.p.node, ms, 3600).some((x) => modeKey(x.route.mode) === m);
    return cands.slice(0, 25).find(runs) || cands[0] || null;
  }

  renderModeMenu();
  syncModeUI();

  /* ---------- Výběr města ---------- */

  const CITY_LIST = (window.SPOJ_CITIES && window.SPOJ_CITIES.list) || [CITY];
  const cityBtn = $('#cityBtn');
  const cityMenu = $('#cityMenu');

  function cityMeta(c) {
    const r = c.routes || {};
    const parts = [];
    if (c.metro) parts.push('metro');
    if (r.tram) parts.push(`${r.tram} ${plural(r.tram, 'tramvajová', 'tramvajové', 'tramvajových')}`);
    if (r.trolley) parts.push(`${r.trolley} ${plural(r.trolley, 'trolejbusová', 'trolejbusové', 'trolejbusových')}`);
    if (r.bus) parts.push(`${r.bus} ${plural(r.bus, 'autobusová', 'autobusové', 'autobusových')}`);
    return parts.join(' · ');
  }
  function cityIcons(c) {
    const r = c.routes || {};
    return [
      c.metro ? '<span class="ci ci-metro">M</span>' : '',
      r.tram ? `<span class="ci" data-mode="tram">${ICON.tram}</span>` : '',
      r.trolley ? `<span class="ci" data-mode="trolley">${ICON.trolley}</span>` : '',
      r.bus ? `<span class="ci" data-mode="bus">${ICON.bus}</span>` : '',
    ].join('');
  }

  cityMenu.innerHTML = `<div class="cm-head">Město</div>` + CITY_LIST.map((c) => `
    <button type="button" role="menuitemradio" class="cm-item" data-city="${esc(c.id)}" aria-checked="${c.id === CITY.id}">
      <span class="cm-txt"><b>${esc(c.name)}</b><small>${esc(cityMeta(c))} linek</small></span>
      <span class="cm-icons">${cityIcons(c)}</span>
      <svg class="mm-check" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>
    </button>`).join('') + `<div class="cm-foot">Jízdní řády z otevřených dat dopravců a CIS JŘ</div>`;
  $('#cityName').textContent = CITY.name;
  cityBtn.title = `Město: ${CITY.name} (změnit)`;

  function openCityMenu(focusItem) {
    closeModeMenu(false);
    cityMenu.hidden = false;
    cityBtn.setAttribute('aria-expanded', 'true');
    if (focusItem) (cityMenu.querySelector('[aria-checked="true"]') || cityMenu.querySelector('.cm-item')).focus();
  }
  function closeCityMenu(refocus) {
    if (cityMenu.hidden) return;
    cityMenu.hidden = true;
    cityBtn.setAttribute('aria-expanded', 'false');
    if (refocus) cityBtn.focus();
  }
  cityBtn.addEventListener('click', () => (cityMenu.hidden ? openCityMenu(false) : closeCityMenu(false)));
  cityBtn.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); openCityMenu(true); }
  });
  cityMenu.addEventListener('keydown', (e) => {
    const items = $$('.cm-item', cityMenu);
    const i = items.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length].focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
    else if (e.key === 'Escape') { e.preventDefault(); closeCityMenu(true); }
    else if (e.key === 'Tab') closeCityMenu(false);
  });
  cityMenu.addEventListener('click', (e) => {
    const b = e.target.closest('[data-city]');
    if (!b) return;
    const id = b.dataset.city;
    if (id === CITY.id) { closeCityMenu(true); return; }
    store.set('metropy.city', id);
    // Každé město má vlastní data – stránku načteme znovu pro nové město
    location.href = `${location.pathname}?city=${encodeURIComponent(id)}`;
  });
  document.addEventListener('mousedown', (e) => {
    if (!cityMenu.hidden && !e.target.closest('.brand')) closeCityMenu(false);
  });

  // Zapamatovat město a promítnout ho do adresy (sdílitelný odkaz)
  store.set('metropy.city', CITY.id);
  {
    const u = new URL(location.href);
    if (u.searchParams.get('city') !== CITY.id) {
      u.searchParams.set('city', CITY.id);
      history.replaceState(null, '', u.pathname + u.search + u.hash);
    }
  }
  document.title = `Spoj · ${CITY.name}`;
  if (!IS_PRAGUE) $('#settingsBtn').hidden = true;
  $('#tiltBtn').setAttribute('aria-pressed', String(state.view3d));
  prefersDark.addEventListener('change', (e) => { if (!state.themeExplicit) setTheme(e.matches ? 'dark' : 'light', false); });

  /* ---------- Ovládání mapy & panel ---------- */

  $('#zoomIn').addEventListener('click', () => map && map.zoomIn());
  $('#zoomOut').addEventListener('click', () => map && map.zoomOut());
  $('#resetView').addEventListener('click', () => {
    if (state.tab === 'lines' && map) { syncPadding(); map.fitBounds(lineBounds(state.line), { padding: 30 }); }
    else fitAll();
  });

  $$('.tab').forEach((t) => t.addEventListener('click', () => { if (t.dataset.tab !== state.tab) switchTab(t.dataset.tab); }));
  $('#tabs').addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      const next = state.tab === 'station' ? 'lines' : 'station';
      switchTab(next);
      $(`.tab[data-tab="${next}"]`).focus();
    }
  });

  $('#viewLines').addEventListener('click', (e) => {
    const lm = e.target.closest('[data-lmode]');
    if (lm) {
      if (lm.dataset.lmode !== state.lineMode) {
        state.lineMode = lm.dataset.lmode;
        state.sfRoute = null;
        setMode(modeKey(state.lineMode), { quiet: true });
        renderLines();
        applyLinesMap();
        updateNetwork(now());
      }
      return;
    }
    const rt = e.target.closest('[data-route]');
    if (rt) { openSfRoute(+rt.dataset.route); updateNetwork(now()); return; }
    if (e.target.closest('[data-back]')) {
      state.sfRoute = null;
      renderLines();
      applyLinesMap();
      $('#panelBody').scrollTop = 0;
      return;
    }
    const pick = e.target.closest('[data-pick]');
    if (pick) {
      state.line = pick.dataset.pick;
      setMode('metro', { quiet: true });
      renderLines();
      applyLinesMap();
      updateNetwork(now());
      return;
    }
    const row = e.target.closest('[data-station]');
    if (row) selectStation(row.dataset.station);
  });
  $('#viewStation').addEventListener('click', (e) => {
    const en = e.target.closest('[data-enable]');
    if (en) { setMode(en.dataset.enable); return; }
    if (e.target.closest('[data-more]')) { state.sfMore = true; updateStation(now()); return; }
    const rt = e.target.closest('[data-route]');
    if (rt && SF) openSfRoute(+rt.dataset.route);
  });
  $('#viewLines').addEventListener('keydown', (e) => {
    const row = e.target.closest('[data-station]');
    if (row && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); selectStation(row.dataset.station); }
  });

  $('#sheetHandle').addEventListener('click', () => {
    panel.classList.toggle('expanded');
    $('#sheetHandle').setAttribute('aria-label', panel.classList.contains('expanded') ? 'Sbalit panel' : 'Rozbalit panel');
    setTimeout(syncPadding, 420);
  });
  addEventListener('resize', () => syncPadding());

  addEventListener('hashchange', () => {
    const m = location.hash.match(/^#\/(.+)$/);
    const st = m && BY_SLUG[decodeURIComponent(m[1])];
    if (st && st.name !== state.station) selectStation(st.name);
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && state.token) fetchLive();
  });

  /* ---------- Smyčky ---------- */

  let lastSecond = -1;
  let lastLines = 0;
  function tick() {
    const n = now();
    renderClock(n);
    if (n.c.s !== lastSecond) {
      lastSecond = n.c.s;
      updateStation(n);
      updateNetwork(n);
      if (state.token) updateSource();
    }
    if (n.ms - lastLines > 500) { lastLines = n.ms; updateLines(n); }
  }

  let last3dFrame = 0;
  function frame(ts) {
    requestAnimationFrame(frame);
    if (document.hidden) return;
    renderTrains(false);
    renderSurfaceVehicles(false);
    // 3D modely se přepočítávají při každém vykreslení mapy – vyžádáme ho ~30× za sekundu
    if (trainLayer && map && ts - last3dFrame > 33) { last3dFrame = ts; map.triggerRepaint(); }
  }

  /* ---------- Start ---------- */

  function init() {
    const m = location.hash.match(/^#\/(.+)$/);
    const fromHash = m && BY_SLUG[decodeURIComponent(m[1])];
    const fallback = state.favs.find((nm) => PLACES[nm] && placeKeys(PLACES[nm]).includes(state.mode)) || (POPULAR_BY[state.mode] || POPULAR)[0] || (PLACE_LIST[0] && PLACE_LIST[0].name);
    renderNetwork();
    initMap();
    selectStation(fromHash ? fromHash.name : fallback, { fly: false });
    $('#tabs').dataset.active = 'station';
    updateSource();
    tick();
    setInterval(tick, 250);
    requestAnimationFrame(frame);
  }

  init();
  // Přístup pro ladění z konzole prohlížeče
  window.__spoj = { get map() { return map; }, state };
})();
