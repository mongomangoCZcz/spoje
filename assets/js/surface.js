/* ==========================================================================
   Spoj — tramvaje, autobusy a trolejbusy
   --------------------------------------------------------------------------
   Pracuje se skutečnými jízdními řády PID (GTFS, zpracováno do data-surface.js).
   Vystavuje window.Surface: odjezdy ze zastávky, vozidla v provozu a jejich
   polohu na trase.
   ========================================================================== */
(() => {
  'use strict';

  const D = window.SURFACE_DATA;
  if (!D) { window.Surface = null; return; }

  const U = D.unit;
  const MODE_OF = { 0: 'tram', 3: 'bus', 11: 'trolley' };
  const MODE_BIT = { tram: 1, bus: 2, trolley: 4 };
  const KX = 6371000 * Math.cos((50.08 * Math.PI) / 180) * (Math.PI / 180);
  const KY = 6371000 * (Math.PI / 180);

  const lowerBound = (arr, v) => {
    let lo = 0, hi = arr.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] < v) lo = m + 1; else hi = m; }
    return lo;
  };
  const upperBound = (arr, v) => {
    let lo = 0, hi = arr.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] <= v) lo = m + 1; else hi = m; }
    return lo;
  };

  /* ---------- Dekódování dat ---------- */

  const routes = D.routes.map(([name, type, night, long], i) => ({
    i, name, mode: MODE_OF[type], night: !!night, long, pats: [], num: parseInt(name, 10) || 0,
  }));

  const nodes = D.nodes.map(([name, x, y, modes], i) => ({ i, name, ll: [x / 1e5, y / 1e5], modes, plats: [] }));
  const nodeByName = new Map(nodes.map((n) => [n.name, n]));

  const plats = D.plats.map(([node, x, y, code], i) => {
    nodes[node].plats.push(i);
    return { i, node, ll: [x / 1e5, y / 1e5], code, deps: [], modes: 0 };
  });

  const segs = D.segs.map((enc) => {
    const coords = [];
    let x = 0, y = 0;
    for (let j = 0; j < enc.length; j += 2) {
      x += enc[j]; y += enc[j + 1];
      coords.push([x / 1e5, y / 1e5]);
    }
    const xy = coords.map(([lon, lat]) => [lon * KX, lat * KY]);
    const cum = [0];
    for (let j = 1; j < xy.length; j++) cum.push(cum[j - 1] + Math.hypot(xy[j][0] - xy[j - 1][0], xy[j][1] - xy[j - 1][1]));
    return { coords, xy, cum, len: cum[cum.length - 1] || 0.001, modes: 0 };
  });

  const pats = D.pats.map(([r, dir, head, pl, sg], i) => {
    const route = routes[r];
    const cum = [0];
    for (const s of sg) {
      cum.push(cum[cum.length - 1] + segs[s].len);
      segs[s].modes |= MODE_BIT[route.mode];
    }
    const p = { i, route, dir, head, plats: pl, segs: sg, cum, len: cum[cum.length - 1] };
    route.pats.push(p);
    for (const x of pl) plats[x].modes |= MODE_BIT[route.mode];
    return p;
  });

  const tims = D.tims.map(([pi, deltas], i) => {
    const offs = new Int32Array(deltas.length);
    let acc = 0;
    deltas.forEach((v, j) => { acc += v; offs[j] = acc * U; });
    return { i, pat: pats[pi], offs, dur: offs[offs.length - 1] };
  });
  for (const t of tims) {
    const pl = t.pat.plats;
    for (let k = 0; k < pl.length - 1; k++) plats[pl[k]].deps.push([t.i, k]);
  }

  const days = {};
  for (const dt of ['wd', 'sa', 'su']) {
    const byTim = new Map();
    const pairs = [];
    let maxDur = 0;
    for (const [ti, deltas] of D.trips[dt] || []) {
      const arr = new Int32Array(deltas.length);
      let acc = 0;
      deltas.forEach((v, j) => { acc += v; arr[j] = acc * U; pairs.push([arr[j], ti]); });
      byTim.set(ti, arr);
      tims[ti].pat.trips = (tims[ti].pat.trips || 0) + arr.length;
      maxDur = Math.max(maxDur, tims[ti].dur);
    }
    pairs.sort((a, b) => a[0] - b[0]);
    days[dt] = {
      byTim, maxDur,
      starts: Int32Array.from(pairs, (p) => p[0]),
      timOf: Int32Array.from(pairs, (p) => p[1]),
    };
  }

  /* ---------- Čas (Europe/Prague) a typ dne ---------- */

  const WD = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Prague', year: 'numeric', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: 'numeric', second: 'numeric', weekday: 'short', hourCycle: 'h23',
  });

  function easter(y) {
    const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
    const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
    const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
    const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
    const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
    return Date.UTC(y, month - 1, day);
  }
  const FIXED_HOLIDAYS = ['1-1', '5-1', '5-8', '7-5', '7-6', '9-28', '10-28', '11-17', '12-24', '12-25', '12-26'];
  function isHoliday(y, m, d) {
    if (FIXED_HOLIDAYS.includes(`${m}-${d}`)) return true;
    const t = Date.UTC(y, m - 1, d), e = easter(y);
    return t === e - 2 * 864e5 || t === e + 864e5;
  }
  function dayType(y, m, d, wd) {
    if (isHoliday(y, m, d)) return 'su';
    return wd === 5 ? 'sa' : wd === 6 ? 'su' : 'wd';
  }

  let cc = null;
  /** t = sekundy od půlnoci (Praha); today/yesterday = typ dne pro dnešní a včerejší jízdy. */
  function clock(ms) {
    const s = Math.floor(ms / 1000);
    if (!cc || cc.s !== s) {
      const p = {};
      for (const x of fmt.formatToParts(new Date(s * 1000))) p[x.type] = x.value;
      const y = +p.year, mo = +p.month, d = +p.day, wd = WD.indexOf(p.weekday);
      const yd = new Date(Date.UTC(y, mo - 1, d) - 864e5);
      cc = {
        s,
        sod: (+p.hour % 24) * 3600 + +p.minute * 60 + +p.second,
        today: dayType(y, mo, d, wd),
        yesterday: dayType(yd.getUTCFullYear(), yd.getUTCMonth() + 1, yd.getUTCDate(), (wd + 6) % 7),
      };
    }
    return { t: cc.sod + (ms - cc.s * 1000) / 1000, today: cc.today, yesterday: cc.yesterday };
  }
  const frames = (c) => [[days[c.today], c.t, 0], [days[c.yesterday], c.t + 86400, 86400]];

  /* ---------- Odjezdy ---------- */

  /** Odjezdy ze všech nástupišť uzlu v příštích `horizon` sekundách. */
  function departures(node, ms, horizon = 5400) {
    const c = clock(ms);
    const out = [];
    for (const pi of node.plats) {
      for (const [ti, k] of plats[pi].deps) {
        const tim = tims[ti];
        const off = tim.offs[k];
        for (const [day, t, shift] of frames(c)) {
          const arr = day && day.byTim.get(ti);
          if (!arr) continue;
          for (let j = lowerBound(arr, t - off - 20); j < arr.length; j++) {
            const dep = arr[j] + off;
            if (dep > t + horizon) break;
            out.push({ tim, k, plat: plats[pi], route: tim.pat.route, head: tim.pat.head, inSec: dep - t, start: arr[j], shift });
          }
        }
      }
    }
    out.sort((a, b) => a.inSec - b.inSec);
    return out;
  }

  /* ---------- Vozidla ---------- */

  let activeCache = { s: -1, list: [] };
  /** Spoje, které právě jedou (přepočítává se jednou za sekundu). */
  function active(ms) {
    const s = Math.floor(ms / 1000);
    if (activeCache.s !== s) {
      const c = clock(ms);
      const list = [];
      for (const [day, t, shift] of frames(c)) {
        if (!day) continue;
        for (let i = lowerBound(day.starts, t - day.maxDur); i < day.starts.length && day.starts[i] <= t; i++) {
          const tim = tims[day.timOf[i]];
          const start = day.starts[i];
          if (start + tim.dur >= t) list.push({ tim, start, shift, route: tim.pat.route, id: `${tim.i}-${start}-${shift}` });
        }
      }
      activeCache = { s, list };
    }
    return activeCache.list;
  }

  function profile(f) {
    const a = 0.25, vmax = 1 / (1 - a);
    if (f <= 0) return 0;
    if (f >= 1) return 1;
    if (f < a) return (0.5 * vmax * f * f) / a;
    if (f > 1 - a) { const g = 1 - f; return 1 - (0.5 * vmax * g * g) / a; }
    return 0.5 * vmax * a + vmax * (f - a);
  }

  /** Stav vozidla: k = úsek (ze zastávky k do k+1), d = vzdálenost po trase v metrech. */
  function vehicleAt(v, ms) {
    const c = clock(ms);
    const e = c.t + v.shift - v.start;
    const offs = v.tim.offs;
    const last = offs.length - 1;
    let k = Math.min(Math.max(upperBound(offs, e) - 1, 0), last - 1);
    const span = offs[k + 1] - offs[k];
    const dwell = Math.min(20, span * 0.25);
    let f = span - dwell > 0 ? (e - offs[k]) / (span - dwell) : 1;
    f = Math.max(0, Math.min(1, f));
    const atStop = f >= 1;
    const pf = profile(f);
    const pat = v.tim.pat;
    return { k, f: pf, atStop, d: pat.cum[k] + pf * segs[pat.segs[k]].len, pat, e };
  }

  function segPoint(seg, d) {
    const { xy, cum } = seg;
    d = Math.max(0, Math.min(seg.len, d));
    let lo = 0, hi = cum.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= d) lo = m; else hi = m; }
    const L = cum[hi] - cum[lo] || 1;
    const f = (d - cum[lo]) / L;
    const x = xy[lo][0] + (xy[hi][0] - xy[lo][0]) * f;
    const y = xy[lo][1] + (xy[hi][1] - xy[lo][1]) * f;
    return { ll: [x / KX, y / KY], bearing: (Math.atan2(xy[hi][0] - xy[lo][0], xy[hi][1] - xy[lo][1]) * 180) / Math.PI };
  }

  /** Bod na trase vzoru ve vzdálenosti d (m) od výchozí zastávky. */
  function patPoint(pat, d) {
    d = Math.max(0, Math.min(pat.len, d));
    let k = Math.min(Math.max(upperBound(pat.cum, d) - 1, 0), pat.segs.length - 1);
    return segPoint(segs[pat.segs[k]], d - pat.cum[k]);
  }

  /* ---------- GeoJSON ---------- */

  const modeName = (bits) => (bits & 1 ? 'tram' : bits & 4 ? 'trolley' : 'bus');

  function networkGeoJSON() {
    return {
      type: 'FeatureCollection',
      features: segs.filter((s) => s.modes && s.coords.length > 1).map((s) => ({
        type: 'Feature',
        properties: { mode: modeName(s.modes), t: !!(s.modes & 1), b: !!(s.modes & 2), y: !!(s.modes & 4) },
        geometry: { type: 'LineString', coordinates: s.coords },
      })),
    };
  }

  /** Jednotlivá nástupiště (sloupky zastávek) – t/b = staví tu tramvaj / autobus či trolejbus. */
  function stopsGeoJSON() {
    return {
      type: 'FeatureCollection',
      features: plats.filter((p) => p.modes).map((p) => ({
        type: 'Feature',
        properties: { name: nodes[p.node].name, pi: p.i, code: p.code, t: !!(p.modes & 1), b: !!(p.modes & 2), y: !!(p.modes & 4) },
        geometry: { type: 'Point', coordinates: p.ll },
      })),
    };
  }

  /** Zastávky jako celek (pro popisky). */
  function nodesGeoJSON() {
    return {
      type: 'FeatureCollection',
      features: nodes.map((n) => ({
        type: 'Feature', properties: { name: n.name, t: !!(n.modes & 1), b: !!(n.modes & 2), y: !!(n.modes & 4) }, geometry: { type: 'Point', coordinates: n.ll },
      })),
    };
  }

  function routeGeoJSON(route) {
    const seen = new Set();
    const features = [];
    for (const p of route.pats) {
      for (const s of p.segs) {
        if (seen.has(s)) continue;
        seen.add(s);
        features.push({ type: 'Feature', properties: { mode: route.mode }, geometry: { type: 'LineString', coordinates: segs[s].coords } });
      }
    }
    return { type: 'FeatureCollection', features };
  }

  /** Nejvytíženější zastávky daného druhu dopravy (podle počtu odjezdů v pracovní den). */
  const popularCache = {};
  function popular(mode, n = 8) {
    if (!popularCache[mode]) {
      const count = new Map();
      const day = days.wd || days.sa || days.su;
      for (const [ti, arr] of day.byTim) {
        const t = tims[ti];
        if (t.pat.route.mode !== mode) continue;
        for (let k = 0; k < t.pat.plats.length - 1; k++) {
          const node = plats[t.pat.plats[k]].node;
          count.set(node, (count.get(node) || 0) + arr.length);
        }
      }
      popularCache[mode] = [...count.entries()].sort((a, b) => b[1] - a[1]).map(([i]) => nodes[i].name);
    }
    return popularCache[mode].slice(0, n);
  }

  /** Hlavní vzor linky v daném směru (nejvíc spojů) – pro schéma linky. */
  function mainPattern(route, dir = 0) {
    const cands = route.pats.filter((p) => p.dir === dir);
    const list = cands.length ? cands : route.pats;
    const score = (p) => (p.trips || 0) * 1000 + p.plats.length;
    return list.reduce((a, b) => (score(b) > score(a) ? b : a), list[0]);
  }

  window.Surface = {
    feed: D.feed, city: D.city || null, routes, nodes, plats, segs, pats, tims, nodeByName,
    clock, departures, active, vehicleAt, patPoint, mainPattern, popular,
    networkGeoJSON, stopsGeoJSON, nodesGeoJSON, routeGeoJSON,
  };
})();
