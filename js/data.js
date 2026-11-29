import { OPERATORS, TECHS, YEARS, SHARED_COLOR } from './config.js';
import { emfColor, distM, pointInGeom } from './util.js';

const getJSON = async (url) => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.json();
};

/** Load every dataset the app needs. `step(label, progress)` drives the loader UI. */
export async function loadData(step) {
  step('Loading tower sites (OpenCelliD · UN Geoportal)…', 0.2);
  const [sitesRaw, wilayats, oman, govs, cables, dcs, places] = await Promise.all([
    getJSON('data/sites.json'),
    getJSON('data/wilayats.geojson'),
    getJSON('data/oman.geojson'),
    getJSON('data/governorates.json'),
    getJSON('data/cables.json'),
    getJSON('data/datacenters.json'),
    getJSON('data/places.json'),
  ]);
  step('Decoding 7,700+ sites…', 0.45);
  const meta = sitesRaw.meta;
  const F = Object.fromEntries(meta.fields.map((f, i) => [f, i]));
  const sites = sitesRaw.sites.map((r, i) => decodeSite(r, F, i, meta));

  const STATUS = { operational: 'Operational', under_construction: 'Under construction', planned: 'Planned', announced: 'Announced' };
  const dcList = dcs.datacenters.map((d, i) => {
    const mw = capacityMW(d);
    return {
      ...d, i, kind: 'dc',
      short: d.short || d.name,
      statusLabel: STATUS[d.status] || d.status,
      priority: d.priority ?? (d.status === 'operational' ? 10 : 3),
      nearestLabel: d.short || d.name,
      mw,
      // illustrative 3D model: footprint scaled by published size, rotation from the id
      f: mw ? Math.min(2.6, Math.max(0.75, Math.sqrt(mw / 3))) : 1,
      rot: (hash(d.id) % 100) - 50,
    };
  });
  // nearest operational telco/colocation hub for every site – used for the illustrative backhaul arc
  const live = dcList.filter((d) => d.hub && d.status === 'operational');
  for (const s of sites) {
    let best = null, bd = Infinity;
    for (const d of live) {
      const dd = distM([s.lon, s.lat], [d.lon, d.lat]);
      if (dd < bd) { bd = dd; best = d; }
    }
    s.nearestDC = best ? best.i : -1;
    s.nearestDCkm = bd / 1000;
    if (best) s.hubBearing = bearing([s.lon, s.lat], [best.lon, best.lat]);
  }

  // wilayat bounding boxes for fast point-in-area lookups
  for (const f of wilayats.features) f.bbox = geomBBox(f.geometry);
  for (const d of dcList) d.wil = wilayatAt(wilayats, d.lon, d.lat);

  const national = nationalStats(sites);
  return {
    meta, sites, wilayats, oman, govs, cables, dcs: dcList, dcMeta: dcs, places, national,
    dcPipeline: dcs.pipelineNoSite || [],
    lsOperators: dcs.landingStationOperators || {},
  };
}

const hash = (str) => { let h = 2166136261; for (const ch of String(str)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0; return h; };

/** Compass bearing (degrees clockwise from north) from a to b. */
export function bearing(a, b) {
  const k = Math.cos(((a[1] + b[1]) / 2) * Math.PI / 180);
  return ((Math.atan2((b[0] - a[0]) * k, b[1] - a[1]) * 180) / Math.PI + 360) % 360;
}

/**
 * Rough size of a facility in MW, from whatever the sources publish (MW, racks or floor area).
 * Only drives the footprint of the illustrative 3D model.
 */
export function capacityMW(d) {
  const txt = `${d.capShort || ''} ${d.capacity || ''}`.replace(/,/g, '');
  const mw = txt.match(/(\d+(?:\.\d+)?)\s*MW/i);
  if (mw) return +mw[1];
  const racks = txt.match(/(\d+)\+?\s*(?:-rack|racks|cabinets)/i);
  if (racks) return +racks[1] * 0.007;
  const m2 = txt.match(/(\d+)\s*m²/);
  if (m2) return +m2[1] * 0.0012;
  const ft2 = txt.match(/(\d+)\s*ft²/);
  if (ft2) return +ft2[1] * 0.00011;
  return null;
}

export function geomBBox(g) {
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of polys) for (const [x, y] of p[0]) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
  return [x0, y0, x1, y1];
}

/** Wilayat index (feature property `wi`) containing a point, or -1. */
export function wilayatAt(wilayats, lon, lat) {
  for (const f of wilayats.features) {
    const b = f.bbox;
    if (lon < b[0] || lon > b[2] || lat < b[1] || lat > b[3]) continue;
    if (pointInGeom([lon, lat], f.geometry)) return f.properties.wi;
  }
  return -1;
}

function decodeSite(r, F, i, meta) {
  const s = {
    i,
    kind: 'site',
    id: r[F.id], lon: r[F.lon], lat: r[F.lat], ele: r[F.ele],
    gov: r[F.gov], wil: r[F.wil], place: r[F.place], placeKm: r[F.placeKm], cls: r[F.cls],
    cells: r[F.cells], counts: r[F.counts], first: r[F.first], last: r[F.last], lteFirst: r[F.lteFirst],
    samples: r[F.samples], range: r[F.range],
    struct: r[F.struct], height: r[F.height], sectors: r[F.sectors], az0: r[F.az0],
    backhaul: r[F.backhaul], nrYear: r[F.nrYear], lteStart: r[F.lteStart],
    emfRaw: r[F.emf], shares: r[F.shares],
  };
  s.govName = meta.govs[s.gov].name;
  s.govCode = meta.govs[s.gov].code;
  s.wilName = meta.wilayats[s.wil].name;
  s.placeName = s.place >= 0 ? meta.places[s.place] : '';
  s.structName = meta.structures[s.struct];
  s.className = meta.classes[s.cls];
  s.backhaulName = meta.backhaul[s.backhaul];

  // operators present + per-operator radio counts
  s.ops = [];
  OPERATORS.forEach((op, k) => {
    const c = s.counts.slice(k * 3, k * 3 + 3);
    if (c[0] + c[1] + c[2] > 0) s.ops.push({ op, k, c });
  });
  s.opMask = s.ops.reduce((m, o) => m | (1 << o.k), 0);
  s.radio = [0, 1, 2].map((ri) => s.ops.some((o) => o.c[ri] > 0));
  s.opColor = s.ops.length > 1 ? SHARED_COLOR : (s.ops[0]?.op.color ?? [200, 200, 200]);

  // EMF per year: avg V/m (filled across missing audits for rendering), plus raw for tables
  s.emf = new Float32Array(YEARS.length);
  let last = null;
  s.emfRaw.forEach((m, yi) => { if (m) last = m[0] / 100; s.emf[yi] = last ?? NaN; });
  let next = null;
  for (let yi = YEARS.length - 1; yi >= 0; yi--) { if (!Number.isNaN(s.emf[yi])) next = s.emf[yi]; else s.emf[yi] = next ?? 0; }
  s.emfColors = Array.from(s.emf, (e) => emfColor(e));
  // technology mask per year (bit 0..3 = 2G..5G)
  s.techMask = YEARS.map((y) => techMaskAt(s, y));
  return s;
}

export function techMaskAt(s, y) {
  let m = 0;
  if (s.radio[0]) m |= 1;
  if (s.radio[1]) m |= 2;
  if (s.radio[2] && (!s.lteStart || y >= s.lteStart)) m |= 4;
  if (s.nrYear && y >= s.nrYear) m |= 8;
  return m;
}

export const topTech = (mask) => (mask & 8 ? 3 : mask & 4 ? 2 : mask & 2 ? 1 : 0);
export const techColor = (mask) => TECHS[topTech(mask)].color;

function nationalStats(sites) {
  return YEARS.map((y, yi) => {
    const vals = [];
    let nr = 0, lte = 0;
    for (const s of sites) {
      const m = s.emfRaw[yi];
      if (m) vals.push(m[0] / 100);
      const tm = s.techMask[yi];
      if (tm & 8) nr++;
      if (tm & 4) lte++;
    }
    vals.sort((a, b) => a - b);
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    return {
      year: y, mean, median: vals[vals.length >> 1], p95: vals[Math.floor(vals.length * 0.95)],
      max: vals[vals.length - 1], audits: vals.length, nr, lte,
    };
  });
}
