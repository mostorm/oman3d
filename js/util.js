import { EMF_STOPS, LIMIT_STRICT } from './config.js';

export const $ = (sel, el = document) => el.querySelector(sel);
export const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];

export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

export const fmt = (n, d = 0) => Number(n).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
export const rgb = (c, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
export const hex2rgb = (h) => { const n = parseInt(h.replace('#', ''), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/** Only allow http(s) links from data files; anything else becomes '#'. */
export const safeUrl = (u) => (/^https?:\/\//i.test(String(u ?? '')) ? esc(u) : '#');

/** Percent of the strict ICNIRP E-field reference level. */
export const pctOfLimit = (e) => (e / LIMIT_STRICT) * 100;

/** Colour for an exposure value (V/m) on the log ramp. */
export function emfColor(e) {
  const p = pctOfLimit(Math.max(e, 0.01));
  const lp = Math.log10(p);
  const s = EMF_STOPS;
  if (p <= s[0][0]) return s[0][1];
  for (let i = 1; i < s.length; i++) {
    if (p <= s[i][0]) {
      const t = (lp - Math.log10(s[i - 1][0])) / (Math.log10(s[i][0]) - Math.log10(s[i - 1][0]));
      return s[i - 1][1].map((v, k) => Math.round(lerp(v, s[i][1][k], t)));
    }
  }
  return s[s.length - 1][1];
}

/** Position on a log meter between 0.1% and 100% → 0..1 */
export const meterPos = (pct) => clamp((Math.log10(Math.max(pct, 0.1)) + 1) / 3, 0, 1);

/** Metres per screen pixel at a latitude for MapLibre's 512px tiles. */
export const metersPerPixel = (zoom, lat) => (40075016.686 * Math.cos((lat * Math.PI) / 180)) / (512 * 2 ** zoom);

/** Planar distance in metres between [lon,lat] pairs (fine at Oman's scale). */
export function distM(a, b) {
  const k = Math.cos(((a[1] + b[1]) / 2) * Math.PI / 180);
  const dx = (a[0] - b[0]) * 111320 * k;
  const dy = (a[1] - b[1]) * 110574;
  return Math.hypot(dx, dy);
}

/** Offset a lon/lat by metres. */
export function offsetM([lon, lat], dxM, dyM) {
  return [lon + dxM / (111320 * Math.cos((lat * Math.PI) / 180)), lat + dyM / 110574];
}

/** Same curve as deck.gl ArcLayer's paraboloid, so packets ride the drawn arc. */
export function arcPath(src, dst, heightRatio = 0.35, n = 48) {
  const d = distM(src, dst);
  const z0 = src[2] || 0, z1 = dst[2] || 0;
  const dz = z1 - z0;
  const dh = d * heightRatio;
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const r = i / n;
    let z;
    if (dh === 0) z = z0 + dz * r;
    else {
      const unitZ = dz / dh;
      const p2 = unitZ * unitZ + 1;
      const dir = dz <= 0 ? 1 : 0;
      const zz = dir ? z0 : z1;
      const rr = dir ? 1 - r : r;
      z = Math.sqrt(Math.max(0, rr * (p2 - rr))) * dh + zz;
    }
    pts.push([lerp(src[0], dst[0], r), lerp(src[1], dst[1], r), z]);
  }
  return pts;
}

/** Cumulative distance (km) along a path → TripsLayer timestamps. */
export function pathTimestamps(path) {
  const ts = [0];
  for (let i = 1; i < path.length; i++) ts.push(ts[i - 1] + distM(path[i - 1], path[i]) / 1000);
  return ts;
}

/** Ray-cast point in polygon for GeoJSON Polygon/MultiPolygon. */
export function pointInGeom([x, y], geom) {
  const polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
  const inRing = (ring) => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };
  return polys.some((p) => inRing(p[0]) && !p.slice(1).some(inRing));
}

export function ringArea(ring) {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += (ring[j][0] - ring[i][0]) * (ring[j][1] + ring[i][1]);
  return a / 2; // >0 clockwise in lon/lat space
}

export function downloadText(filename, text, type = 'text/csv') {
  const blob = new Blob([text], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Day-of-year → ISO date string. */
export function doyToDate(year, doy) {
  const d = new Date(Date.UTC(year, 0, 1));
  d.setUTCDate(doy);
  return d.toISOString().slice(0, 10);
}
