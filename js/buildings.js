// Every building in Oman in 3D: the Overture Maps buildings theme (OpenStreetMap plus
// Microsoft / Google / Esri footprints) streamed as PMTiles. Falls back to the OpenStreetMap
// buildings in the basemap tiles if Overture can't be reached.
//
// Most Omani footprints come without a height. Those get an estimate from the building class
// (when OpenStreetMap has one) plus a stable per-building variation, and the panels say so.
import { OVERTURE_STAC, BUILDINGS_PMTILES, BUILDINGS_MINZOOM, BLD_SOURCES, BLD_RAMP } from './config.js';

export const BLD_LAYERS = ['bld-3d', 'bld-parts'];
const FLOOR_M = 3.3;
const ATTR = '<a href="https://docs.overturemaps.org/attribution" target="_blank" rel="noopener">Buildings © Overture Maps Foundation</a> (OpenStreetMap, Microsoft, Esri)';

/** Buildings PMTiles of the current Overture release, looked up in Overture's STAC catalog. */
export async function resolveBuildings() {
  if (!window.pmtiles) return null;
  const pinned = { url: BUILDINGS_PMTILES, release: BUILDINGS_PMTILES.match(/\/(\d{4}-\d{2}-\d{2}[^/]*)\//)?.[1] || '', pinned: true };
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 6000);
  try {
    const get = async (u) => {
      const r = await fetch(u, { signal: ctl.signal });
      if (!r.ok) throw new Error(`${u} → ${r.status}`);
      return r.json();
    };
    const root = await get(OVERTURE_STAC);
    const rel = String(root.latest || '');
    const relHref = root.links?.find((l) => l.rel === 'child' && l.href?.includes(`/${rel}/`))?.href || new URL(`${rel}/catalog.json`, OVERTURE_STAC).href;
    const theme = await get(new URL('buildings/catalog.json', relHref).href);
    const href = theme.links?.find((l) => l.rel === 'pmtiles')?.href;
    if (rel && href && /^https:\/\//.test(href)) return { url: href, release: rel };
  } catch (err) {
    console.warn('Overture catalog unavailable, using the pinned buildings release', err);
  } finally {
    clearTimeout(timer);
  }
  return pinned;
}

/* ------------------------------------------------------------------ heights */
// Stable 0..6 variation from the tile feature id. The style and heightOf() compute the same value.
const VAR = ['%', ['to-number', ['id'], 0], 7];
const varOf = (fid) => Number(fid ?? 0) % 7;
// floors by kind: [style expression, JS equivalent]
const KIND = {
  tower: [['+', 4, ['%', VAR, 4]], (v) => 4 + (v % 4)],
  mid: [['+', 2, ['%', VAR, 2]], (v) => 2 + (v % 2)],
  house: [['+', 1, ['%', VAR, 2]], (v) => 1 + (v % 2)],
  small: [0.9, () => 0.9],
  hall: [2.6, () => 2.6],
  worship: [2.8, () => 2.8],
  any: [['match', VAR, [0, 1, 6], 1, [2, 3, 4], 2, 3], (v) => ([0, 1, 6].includes(v) ? 1 : [2, 3, 4].includes(v) ? 2 : 3)],
};
const CLASS_KIND = {
  apartments: 'tower', hotel: 'tower', office: 'tower', dormitory: 'tower',
  commercial: 'mid', retail: 'mid', government: 'mid', civic: 'mid', public: 'mid', hospital: 'mid', clinic: 'mid',
  school: 'mid', college: 'mid', university: 'mid', kindergarten: 'house',
  house: 'house', detached: 'house', semidetached_house: 'house', terrace: 'house', residential: 'house', bungalow: 'house', villa: 'house', farm: 'house',
  garage: 'small', garages: 'small', shed: 'small', roof: 'small', hut: 'small', carport: 'small', kiosk: 'small', cabin: 'small',
  container: 'small', toilets: 'small', service: 'small', transformer_tower: 'small', farm_auxiliary: 'small', stable: 'small', barn: 'small',
  warehouse: 'hall', industrial: 'hall', hangar: 'hall', factory: 'hall', manufacture: 'hall', sports_hall: 'hall', train_station: 'hall',
  mosque: 'worship', church: 'worship', temple: 'worship', religious: 'worship', shrine: 'worship',
};
const SUBTYPE_KIND = {
  outbuilding: 'small', industrial: 'hall', agricultural: 'hall', transportation: 'hall',
  commercial: 'mid', civic: 'mid', medical: 'mid', education: 'mid', entertainment: 'mid', military: 'mid', service: 'small',
  religious: 'worship', residential: 'house',
};
const matchKinds = (prop, table, fallback) => {
  const groups = {};
  for (const [label, kind] of Object.entries(table)) (groups[kind] ||= []).push(label);
  return ['match', ['get', prop], ...Object.entries(groups).flatMap(([kind, labels]) => [labels, KIND[kind][0]]), fallback];
};
const EST_FLOORS = matchKinds('class', CLASS_KIND, matchKinds('subtype', SUBTYPE_KIND, KIND.any[0]));

const HEIGHT = ['case',
  ['has', 'height'], ['to-number', ['get', 'height'], 0],
  ['has', 'num_floors'], ['+', ['*', ['to-number', ['get', 'num_floors'], 1], FLOOR_M], 1],
  ['+', ['*', EST_FLOORS, FLOOR_M], 1]];
const BASE = ['case',
  ['has', 'min_height'], ['to-number', ['get', 'min_height'], 0],
  ['has', 'min_floor'], ['*', ['to-number', ['get', 'min_floor'], 0], FLOOR_M],
  0];

/** Same height the map draws, plus where it came from. */
export function heightOf(p, fid) {
  if (p.height != null && Number.isFinite(+p.height)) {
    return { h: +p.height, known: true, floors: p.num_floors != null ? +p.num_floors : null, floorsKnown: p.num_floors != null, src: p['@height_source'] || null };
  }
  if (p.num_floors != null && Number.isFinite(+p.num_floors)) {
    return { h: +p.num_floors * FLOOR_M + 1, known: false, floors: +p.num_floors, floorsKnown: true, src: null };
  }
  const v = varOf(fid);
  const kind = CLASS_KIND[p.class] || SUBTYPE_KIND[p.subtype] || 'any';
  const floors = KIND[kind][1](v);
  return { h: floors * FLOOR_M + 1, known: false, floors, floorsKnown: false, src: null };
}

/* ------------------------------------------------------------------ colours */
const RAMP = ['interpolate', ['linear'], HEIGHT, ...BLD_RAMP.flat()];
// (no source property = the basemap's OpenStreetMap fallback, so default to the OSM colour)
const BY_SOURCE = ['match', ['get', '@geometry_source'], ...BLD_SOURCES.flatMap(([k, , c]) => [k, c]), BLD_SOURCES[0][2]];
export const NEAR_STOPS = [[0, '#f43f5e'], [100, '#f0874a'], [250, '#d6aa2c'], [500, '#4874c4']];

/**
 * Colour expression. `near` = [lon, lat] of a selected tower: buildings are tinted by their
 * distance from it. No feature-state in that case: MapLibre re-evaluates state-dependent paint
 * without the tile id, and `distance` needs it.
 */
export function colorExpr(mode, near) {
  const base = mode === 'source' ? BY_SOURCE : RAMP;
  if (near) {
    return ['interpolate', ['linear'], ['distance', { type: 'Point', coordinates: near }], ...NEAR_STOPS.flat(), 900, base];
  }
  return ['case',
    ['boolean', ['feature-state', 'sel'], false], '#fde68a',
    ['boolean', ['feature-state', 'hover'], false], '#c7dcff',
    base];
}

/* ------------------------------------------------------------------ layers */
/**
 * Add the building source + layers. `bld` = resolveBuildings() result, or null for the
 * OpenStreetMap buildings already in the basemap tiles ('protomaps' / 'buildings').
 */
export function addBuildingLayers(map, { bld, visible, mode, beforeId, clear = null }) {
  const overture = !!bld?.url;
  // `clear`: footprints of the modelled data centres; real buildings under them are left out
  const keep = clear ? ['>', ['distance', clear], 1] : true;
  if (overture && !map.getSource('ovt')) map.addSource('ovt', { type: 'vector', url: `pmtiles://${bld.url}`, attribution: ATTR });
  const src = overture ? 'ovt' : 'protomaps';
  const paint = {
    'fill-extrusion-color': colorExpr(mode, null),
    'fill-extrusion-height': HEIGHT,
    'fill-extrusion-base': BASE,
    'fill-extrusion-opacity': ['interpolate', ['linear'], ['zoom'], BUILDINGS_MINZOOM, 0, BUILDINGS_MINZOOM + 1.1, 0.9],
    'fill-extrusion-vertical-gradient': true,
  };
  const layout = { visibility: visible ? 'visible' : 'none' };
  const notUnder = ['!=', ['get', 'is_underground'], true];
  map.addLayer({ id: 'bld-3d', type: 'fill-extrusion', source: src, 'source-layer': overture ? 'building' : 'buildings', minzoom: BUILDINGS_MINZOOM,
    filter: overture ? ['all', notUnder, ['!=', ['get', 'has_parts'], true], keep] : ['all', keep], layout, paint }, beforeId);
  if (overture) {
    map.addLayer({ id: 'bld-parts', type: 'fill-extrusion', source: src, 'source-layer': 'building_part', minzoom: BUILDINGS_MINZOOM,
      filter: ['all', notUnder, keep], layout, paint }, beforeId);
  }
  return overture;
}

export function removeBuildingLayers(map) {
  for (const id of BLD_LAYERS) if (map.getLayer(id)) map.removeLayer(id);
  if (map.getSource('ovt')) map.removeSource('ovt');
}

/* ------------------------------------------------------------------ a clicked building */
const M_PER_DEG_LAT = 110574;
/** Selection object for a clicked building feature (centroid, footprint, height, sources). */
export function buildingFromFeature(f, clickLngLat) {
  const p = { ...(f.properties || {}) };
  const g = f.geometry;
  const polys = g?.type === 'Polygon' ? [g.coordinates] : g?.type === 'MultiPolygon' ? g.coordinates : [];
  let A = 0, cx = 0, cy = 0, ring = null, best = 0;
  const lat0 = clickLngLat?.lat ?? polys[0]?.[0]?.[0]?.[1] ?? 23;
  const kx = 111320 * Math.cos((lat0 * Math.PI) / 180);
  for (const poly of polys) {
    const r = poly[0];
    let a = 0, x = 0, y = 0;
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const cr = r[j][0] * r[i][1] - r[i][0] * r[j][1];
      a += cr; x += (r[j][0] + r[i][0]) * cr; y += (r[j][1] + r[i][1]) * cr;
    }
    a /= 2;
    if (Math.abs(a) > Math.abs(best)) { best = a; ring = r; }
    if (a) { A += a; cx += x / 6; cy += y / 6; }
    // holes don't change the centroid much at building scale; subtract their area
    for (const hole of poly.slice(1)) {
      let ha = 0;
      for (let i = 0, j = hole.length - 1; i < hole.length; j = i++) ha += hole[j][0] * hole[i][1] - hole[i][0] * hole[j][1];
      A -= Math.sign(a || 1) * Math.abs(ha / 2);
    }
  }
  const lon = A ? cx / A : clickLngLat?.lng;
  const lat = A ? cy / A : clickLngLat?.lat;
  const areaM2 = Math.abs(A) * kx * M_PER_DEG_LAT;
  let names = null;
  try { names = p.names ? JSON.parse(p.names) : null; } catch { /* plain string */ }
  const name = p['@name'] || names?.primary || (typeof p.names === 'string' && !p.names.startsWith('{') ? p.names : '') || '';
  let osm = null;
  try {
    const srcs = p.sources ? JSON.parse(p.sources) : [];
    const rec = srcs.find?.((s) => /openstreetmap/i.test(s.dataset || '') && s.record_id);
    const m = rec && String(rec.record_id).match(/^([nwr])(\d+)/);
    if (m) osm = `https://www.openstreetmap.org/${{ n: 'node', w: 'way', r: 'relation' }[m[1]]}/${m[2]}`;
  } catch { /* not JSON */ }
  return {
    kind: 'bld', fid: f.id, source: f.source, sourceLayer: f.sourceLayer, part: f.sourceLayer === 'building_part',
    lon, lat, ring, areaM2, props: p, name, osm,
    cls: p.class || null, subtype: p.subtype || null, gsrc: p['@geometry_source'] || (f.source === 'protomaps' ? 'OpenStreetMap' : null),
    hInfo: heightOf(p, f.id),
  };
}

/* ------------------------------------------------------------------ counting buildings around a point */
// Reads the z14 Overture tiles straight from the PMTiles archive (the same one the map streams),
// so counts don't depend on which tiles happen to be on screen.
let archive = null;
export function setBuildingArchive(p) { archive = p; }

function varint(b, s) {
  let v = 0, sh = 0, x;
  do { x = b[s.i++]; v += (x & 0x7f) * 2 ** sh; sh += 7; } while (x & 0x80);
  return v;
}
function skipField(b, s, wt) {
  if (wt === 0) varint(b, s);
  else if (wt === 1) s.i += 8;
  else if (wt === 2) { const n = varint(b, s); s.i += n; } // (not `s.i += varint()`: that reads s.i first)
  else if (wt === 5) s.i += 4;
  else throw new Error('bad wire type');
}
const zz = (n) => (n % 2 ? -(n + 1) / 2 : n / 2);
/** Calls fn(id, x, y, extent) with the mean vertex of each feature's first ring in a vector-tile layer. */
function eachFeature(bytes, layerName, fn) {
  const s = { i: 0 };
  while (s.i < bytes.length) {
    const tag = varint(bytes, s);
    if (tag >> 3 !== 3 || (tag & 7) !== 2) { skipField(bytes, s, tag & 7); continue; }
    const end = varint(bytes, s) + s.i;
    let name = '', extent = 4096;
    const feats = [];
    while (s.i < end) {
      const t = varint(bytes, s);
      const f = t >> 3, wt = t & 7;
      if (f === 1 && wt === 2) { const n = varint(bytes, s); name = new TextDecoder().decode(bytes.subarray(s.i, s.i + n)); s.i += n; }
      else if (f === 2 && wt === 2) { const n = varint(bytes, s); feats.push([s.i, s.i + n]); s.i += n; }
      else if (f === 5 && wt === 0) extent = varint(bytes, s);
      else skipField(bytes, s, wt);
    }
    s.i = end;
    if (name !== layerName) continue;
    for (const [a, b] of feats) {
      const r = { i: a };
      let id = null, x = 0, y = 0, sx = 0, sy = 0, n = 0;
      while (r.i < b) {
        const t = varint(bytes, r);
        const f = t >> 3, wt = t & 7;
        if (f === 1 && wt === 0) id = varint(bytes, r);
        else if (f === 4 && wt === 2) {
          const gEnd = varint(bytes, r) + r.i;
          let done = false;
          while (r.i < gEnd) {
            const ci = varint(bytes, r);
            const cmd = ci & 7, count = ci >> 3;
            if (cmd === 7) { if (n) done = true; continue; }
            for (let k = 0; k < count; k++) {
              x += zz(varint(bytes, r)); y += zz(varint(bytes, r));
              if (!done) { sx += x; sy += y; n++; }
            }
          }
          r.i = gEnd;
        } else skipField(bytes, r, wt);
      }
      if (n) fn(id, sx / n, sy / n, extent);
    }
  }
}

/** Buildings whose footprint centre is within each radius (m) of [lon, lat]. null if unavailable. */
export async function countBuildings(lon, lat, radii = [100, 250, 500]) {
  if (!archive) return null;
  const z = 14, n = 2 ** z;
  const lr = (lat * Math.PI) / 180;
  const X = ((lon + 180) / 360) * n;
  const Y = ((1 - Math.log(Math.tan(lr) + 1 / Math.cos(lr)) / Math.PI) / 2) * n;
  const tileM = (40075016.686 * Math.cos(lr)) / n; // ground metres per tile width here
  const maxR = Math.max(...radii);
  const R = maxR / tileM;
  const jobs = [];
  for (let tx = Math.floor(X - R); tx <= Math.floor(X + R); tx++) {
    for (let ty = Math.floor(Y - R); ty <= Math.floor(Y + R); ty++) jobs.push([tx, ty]);
  }
  const best = new Map();
  await Promise.all(jobs.map(async ([tx, ty]) => {
    const t = await archive.getZxy(z, tx, ty);
    if (!t?.data) return;
    eachFeature(new Uint8Array(t.data), 'building', (id, x, y, ext) => {
      const m = Math.hypot(tx + x / ext - X, ty + y / ext - Y) * tileM;
      if (m > maxR) return;
      const key = id ?? `${tx}/${ty}/${x}/${y}`;
      best.set(key, Math.min(best.get(key) ?? Infinity, m));
    });
  }));
  const d = [...best.values()];
  return radii.map((r) => d.filter((m) => m <= r).length);
}

/** Feature-state highlight of the selected building (no-op for features without ids). */
let lit = null;
export function highlightBuilding(map, b) {
  if (lit) { try { map.setFeatureState(lit, { sel: false }); } catch { /* source gone */ } lit = null; }
  if (b && b.fid != null && map.getSource(b.source)) {
    lit = { source: b.source, sourceLayer: b.sourceLayer, id: b.fid };
    map.setFeatureState(lit, { sel: true });
  }
}
