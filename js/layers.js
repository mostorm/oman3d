// deck.gl layer factory. Rebuilt every animation frame; heavy attributes only
// recompute when their updateTriggers change.
import { TECHS } from './config.js';
import { metersPerPixel, lerp, smooth, clamp, offsetM, arcPath, esc } from './util.js';
import { techColor } from './data.js';
import { meshes, STRUCTS, MOUNTS } from './models.js';
import { footprint } from './lod.js';
import { lookMesh, hasLook } from './dclooks.js';

const {
  ColumnLayer, ScatterplotLayer, PathLayer, TripsLayer, TextLayer, LineLayer,
  SolidPolygonLayer, HexagonLayer, PathStyleExtension, SimpleMeshLayer,
} = deck;

const BEFORE = 'waterway_label';

// additive "light" blending (luma.gl v9 parameter names)
const ADDITIVE = {
  blend: true,
  blendColorOperation: 'add', blendColorSrcFactor: 'src-alpha', blendColorDstFactor: 'one',
  blendAlphaOperation: 'add', blendAlphaSrcFactor: 'one', blendAlphaDstFactor: 'one-minus-src-alpha',
  depthWriteEnabled: false,
};
const dashExt = new PathStyleExtension({ dash: true });
const ON_TOP = { depthCompare: 'always', depthWriteEnabled: false };
const MAT = { ambient: 0.5, diffuse: 0.62, shininess: 40, specularColor: [70, 80, 96] };
const MAT_DC = { ambient: 0.55, diffuse: 0.55, shininess: 24, specularColor: [60, 66, 80] };

/** Elevation actually used for drawing: refined from the rendered terrain when available. */
export const zOf = (o) => o.zt ?? o.z;

// --- screen-space label declutter (CollisionFilterExtension doesn't draw in interleaved mode)
const labelCache = new Map();
function declutter(key, items, state, { pos, text, priority, size, liftPx = () => 0 }) {
  if (!state.project) return items;
  const W = window.innerWidth, H = window.innerHeight;
  const boxes = [], out = [];
  for (const it of [...items].sort((a, b) => priority(b) - priority(a))) {
    const p = state.project(pos(it));
    const y = p.y - liftPx(it);
    const w = text(it).length * size * 0.6 + 14, h = size + 10;
    const b = [p.x - w / 2, y - h, p.x + w / 2, y + 4];
    if (b[2] < 0 || b[0] > W || b[3] < 0 || b[1] > H) continue;
    if (boxes.some((o) => !(b[2] < o[0] || b[0] > o[2] || b[3] < o[1] || b[1] > o[3]))) continue;
    boxes.push(b);
    out.push(it);
  }
  // keep the same array while the visible set is unchanged, so deck.gl doesn't rebuild the text
  const ids = out.map((o) => o.id ?? o.name).join('|');
  const prev = labelCache.get(key);
  if (prev && prev.ids === ids) return prev.data;
  labelCache.set(key, { ids, data: out });
  return out;
}
let CHARSET = null;
function charset(D) {
  if (!CHARSET) {
    const all = [...D.dcs.map((d) => d.short), ...D.landingPoints.map((l) => l.short), ' · 0123456789cables±kmR'].join('');
    CHARSET = [...new Set(all)].join('');
  }
  return CHARSET;
}

// tiny memo for derived arrays, so deck.gl sees the same data object between frames
const memo = new Map();
function cached(key, deps, fn) {
  const m = memo.get(key);
  if (m && m.deps.length === deps.length && m.deps.every((d, i) => d === deps[i])) return m.v;
  const v = fn();
  memo.set(key, { deps, v });
  return v;
}

export const K_REAL = 2.2; // close-up model scale (towers drawn 2.2× real size)

/** Zoom-dependent scales shared by layers and the UI (beams, labels, models). */
export function scales(state) {
  const mpp = metersPerPixel(state.zoom, state.lat);
  const real = smooth(12.0, 14.8, state.zoom); // spikes: 0 = data spikes, 1 = realistic towers
  const targetPx = lerp(44, 80, smooth(6, 11.5, state.zoom));
  // models: sized in pixels when zoomed out, real (×K_REAL) up close. Quantised so the
  // per-part translations only recompute every 0.02 zoom levels.
  const kz = Math.round(state.zoom * 50) / 50;
  const mppK = metersPerPixel(kz, 22.5);
  const mr = smooth(11.5, 15, kz);
  const k = lerp(Math.max((lerp(20, 46, smooth(6, 13, kz)) * mppK) / 40, K_REAL), K_REAL, mr);
  const kdc = lerp(Math.max((lerp(15, 30, smooth(6, 12, kz)) * mppK) / 64, 1.6), 1.6, mr);
  const kls = lerp(Math.max((lerp(9, 18, smooth(6, 12, kz)) * mppK) / 22, 1.6), 1.6, mr);
  // facility-specific models: true size up close, at least ~15–30 px across when zoomed out
  const fitPx = lerp(15, 30, smooth(6, 12, kz));
  const kfit = (span) => lerp(Math.max((fitPx * mppK) / span, 1), 1, mr);
  return {
    mpp, real, mr, k, kdc, kls, kz, kfit,
    mrq: Math.round(mr * 20) / 20,
    spike: targetPx * mpp,
    colRadius: lerp(Math.max(1.7 * mpp, 30), 7, real),
    dcBeam: lerp(160 * mpp, 320, real),
    zq: Math.round(state.zoom * 10) / 10,
  };
}

export function siteNorm(s, state) {
  if (state.color === 'emf') return clamp(s.emf[state.yi] / 5.5, 0.05, 1);
  return clamp(Math.sqrt(s.cells / 36), 0.09, 1);
}
export function siteHeight(s, state, sc) {
  return lerp(siteNorm(s, state) * sc.spike, s.height * 2.4, sc.real);
}
export function siteColor(s, state) {
  if (state.color === 'tech') return techColor(s.techMask[state.yi]);
  if (state.color === 'emf') return s.emfColors[state.yi];
  return s.opColor;
}
/** Height (deck z) of a site's antennas / top, for selection effects and labels. */
export function siteTopZ(s, state, sc) {
  if (state.view === 'models') return zOf(s) + sc.k * MOUNTS[s.struct].panelZ(s.height);
  return s.z + siteHeight(s, state, sc);
}
export const dcRoofZ = (d, sc) => {
  const L = lookMesh(d.id);
  if (L) return zOf(d) + L.h * sc.kfit(Math.max(L.size[0], L.size[1])) * lerp(2.4, 1, sc.mr);
  return zOf(d) + (d.status === 'operational' ? 12.4 : d.status === 'under_construction' ? 8 : 12.4) * sc.kdc * lerp(2.4, 1, sc.mr);
};
export const statusColor = (d) => (d.status === 'operational' ? [251, 191, 36] : d.status === 'under_construction' ? [253, 164, 175] : [167, 139, 250]);

function pulsePhase(t, speed, offset = 0) {
  return ((t * speed + offset) % 1 + 1) % 1;
}
const darken = (c, f = 0.3) => [c[0] * f, c[1] * f, c[2] * f];
const lighten = (c, f) => [lerp(c[0], 255, f), lerp(c[1], 255, f), lerp(c[2], 255, f)];
function circle(center, r, n = 72) {
  const pts = [];
  for (let i = 0; i <= n; i++) { const a = (i / n) * Math.PI * 2; pts.push(offsetM(center, Math.sin(a) * r, Math.cos(a) * r)); }
  return pts;
}

export function buildLayers(D, state, t) {
  const sc = scales(state);
  const L = [];
  const yi = state.yi;
  const sel = state.selected;
  const selSite = sel?.kind === 'site' ? D.sites[sel.i] : null;
  const selDC = sel?.kind === 'dc' ? sel.i : -1;
  const F = state.focus;
  const fv = F ? F.ver : 0;
  const outside = (s) => F && !F.sites.has(s.i);
  const zTrig = [state.exag, state.layers.terrain, state.zVer];
  const colorTrig = [state.color, yi, sel?.kind, sel?.i, fv];
  const show = (key) => state.layers[key] && (!state.solo || state.solo === key);
  const siteClick = (info) => { const o = info.object; state.onSelect?.({ kind: 'site', i: (o.s || o).i }); };

  // ---------------------------------------------------------------- towers: 3D models
  if (show('towers') && state.view === 'models' && state.mdl) {
    const M = meshes();
    const mdl = state.mdl;
    const k = sc.k;
    const glowA = lerp(44, 14, sc.mr);
    L.push(new ScatterplotLayer({
      id: 'tower-glow', data: state.visible, beforeId: BEFORE,
      getPosition: (s) => [s.lon, s.lat, zOf(s) + 2],
      getRadius: 1, radiusScale: lerp(Math.max(4 * sc.mpp, 70), 26, sc.mr), radiusMinPixels: 1.8, radiusMaxPixels: 46,
      getFillColor: (s) => [...siteColor(s, state), outside(s) ? 6 : glowA],
      updateTriggers: { getPosition: zTrig, getFillColor: [...colorTrig, sc.mrq] },
      parameters: ADDITIVE, pickable: false,
    }));
    const tint = (s) => {
      const c = lighten(siteColor(s, state), 0.84 * sc.mr);
      return outside(s) ? darken(c, 0.28) : c;
    };
    const common = {
      beforeId: BEFORE, sizeScale: k, material: MAT, pickable: true, onClick: siteClick,
      autoHighlight: true, highlightColor: [255, 255, 255, 110],
    };
    const fRoof = footprint(2, k);
    const fxy = (si) => (si === 2 ? fRoof : 1);
    const tr = (p) => { const f = fxy(p.s.struct); return [p.ox * k * f, p.oy * k * f, p.oz * k]; };
    STRUCTS.forEach((st, si) => {
      const zs = (s) => [fxy(si), fxy(si), s.height / st.refH];
      if (mdl.far[si].length) {
        L.push(new SimpleMeshLayer({
          ...common, id: `mdl-far-${si}`, data: mdl.far[si], mesh: M.far[si],
          getPosition: (s) => [s.lon, s.lat, zOf(s)], getOrientation: (s) => [0, -s.az0, 0], getScale: zs,
          getColor: tint, updateTriggers: { getPosition: zTrig, getScale: [sc.kz], getColor: [...colorTrig, sc.mrq] },
        }));
      }
      if (mdl.near[si].length) {
        L.push(new SimpleMeshLayer({
          ...common, id: `mdl-${si}`, data: mdl.near[si], mesh: M.near[si],
          getPosition: (s) => [s.lon, s.lat, zOf(s)], getOrientation: (s) => [0, -s.az0, 0], getScale: zs,
          getColor: tint, updateTriggers: { getPosition: zTrig, getScale: [sc.kz], getColor: [...colorTrig, sc.mrq] },
        }));
      }
      if (mdl.panels[si].length) {
        L.push(new SimpleMeshLayer({
          ...common, id: `mdl-pan-${si}`, data: mdl.panels[si], mesh: M.panel[si], autoHighlight: false,
          getPosition: (p) => [p.s.lon, p.s.lat, zOf(p.s)], getOrientation: (p) => [0, p.yaw, 0],
          getTranslation: tr,
          getColor: (p) => {
            const c = lighten(state.color === 'operator' && p.op ? p.op.color : siteColor(p.s, state), 0.12);
            return outside(p.s) ? darken(c) : c;
          },
          updateTriggers: { getPosition: zTrig, getTranslation: [sc.kz], getColor: colorTrig },
        }));
      }
    });
    const aau = cached('aau', [mdl, state.year], () => mdl.aau.filter((p) => p.nr <= state.year));
    if (aau.length) {
      L.push(new SimpleMeshLayer({
        ...common, id: 'mdl-aau', data: aau, mesh: M.aau, autoHighlight: false,
        getPosition: (p) => [p.s.lon, p.s.lat, zOf(p.s)], getOrientation: (p) => [0, p.yaw, 0],
        getTranslation: tr,
        getColor: (p) => (outside(p.s) ? darken(TECHS[3].color) : lighten(TECHS[3].color, 0.1)),
        updateTriggers: { getPosition: zTrig, getTranslation: [sc.kz], getColor: [fv] },
      }));
    }
    if (mdl.dishes.length) {
      L.push(new SimpleMeshLayer({
        ...common, id: 'mdl-dish', data: mdl.dishes, mesh: M.dish, autoHighlight: false,
        getPosition: (p) => [p.s.lon, p.s.lat, zOf(p.s)], getOrientation: (p) => [0, p.yaw, p.roll],
        getScale: (p) => [p.sc, p.sc, p.sc], getTranslation: tr,
        getColor: (p) => (outside(p.s) ? [70, 74, 80] : [236, 240, 247]),
        updateTriggers: { getPosition: zTrig, getTranslation: [sc.kz], getColor: [fv] },
      }));
    }
    if (mdl.cabinets.length) {
      L.push(new SimpleMeshLayer({
        ...common, id: 'mdl-cab', data: mdl.cabinets, mesh: M.cabinet, autoHighlight: false,
        getPosition: (p) => [p.s.lon, p.s.lat, zOf(p.s)], getOrientation: (p) => [0, p.yaw, 0],
        getTranslation: tr,
        getColor: (p) => { const c = lighten(p.op.color, 0.3); return outside(p.s) ? darken(c) : c; },
        updateTriggers: { getPosition: zTrig, getTranslation: [sc.kz], getColor: [fv] },
      }));
    }
    if (mdl.guys.length) {
      L.push(new LineLayer({
        id: 'mdl-guys', data: mdl.guys, beforeId: BEFORE,
        getSourcePosition: (g) => { const p = offsetM([g.s.lon, g.s.lat], g.dx * k, g.dy * k); return [p[0], p[1], zOf(g.s) + 0.5 * k]; },
        getTargetPosition: (g) => [g.s.lon, g.s.lat, zOf(g.s) + g.f * g.s.height * k],
        getColor: (g) => (outside(g.s) ? [90, 96, 110, 60] : [214, 222, 236, 150]), getWidth: 1, widthUnits: 'pixels',
        updateTriggers: { getSourcePosition: [sc.kz, ...zTrig], getTargetPosition: [sc.kz, ...zTrig], getColor: [fv] },
      }));
    }
    // aviation obstruction lights on structures ≥ 45 m (blinking, phase per site)
    if (mdl.beacons.length && state.zoom > 7.2) {
      const fade = smooth(7.2, 9, state.zoom);
      const top = (s) => [s.lon, s.lat, zOf(s) + k * MOUNTS[s.struct].beacon(s.height)];
      const blink = (s) => { const p = pulsePhase(t, 0.62, s.i * 0.37); return p < 0.22 ? 1 : 0.12; };
      L.push(new ScatterplotLayer({
        id: 'mdl-beacon-halo', data: mdl.beacons, beforeId: BEFORE, getPosition: top,
        billboard: true, radiusUnits: 'pixels', getRadius: lerp(4, 9, sc.mr),
        getFillColor: (s) => [255, 60, 50, (outside(s) ? 20 : 95) * blink(s) * fade],
        updateTriggers: { getPosition: [sc.kz, ...zTrig], getFillColor: [t, fv], getRadius: [sc.mrq] }, parameters: ADDITIVE,
      }));
      L.push(new ScatterplotLayer({
        id: 'mdl-beacons', data: mdl.beacons, beforeId: BEFORE, getPosition: top,
        billboard: true, radiusUnits: 'pixels', getRadius: lerp(1.3, 2.4, sc.mr),
        getFillColor: (s) => [255, 92, 80, (outside(s) ? 50 : 255) * blink(s) * fade],
        updateTriggers: { getPosition: [sc.kz, ...zTrig], getFillColor: [t, fv], getRadius: [sc.mrq] }, parameters: ADDITIVE,
      }));
    }
    // radio "ripples" around nearby towers
    if (mdl.ripple.length && state.zoom > 11.6) {
      const fade = smooth(11.6, 12.6, state.zoom);
      L.push(new ScatterplotLayer({
        id: 'mdl-ripples', data: mdl.ripple, beforeId: BEFORE,
        getPosition: (s) => [s.lon, s.lat, zOf(s) + 1.5], stroked: true, filled: false,
        getRadius: (s) => (5 + 58 * pulsePhase(t, 0.3, s.i * 0.618)) * sc.mpp,
        getLineColor: (s) => [...siteColor(s, state), (outside(s) ? 0 : 80) * (1 - pulsePhase(t, 0.3, s.i * 0.618)) * fade],
        lineWidthUnits: 'pixels', getLineWidth: 1.2,
        updateTriggers: { getRadius: [t, sc.zq], getLineColor: [t, ...colorTrig], getPosition: zTrig },
        parameters: ADDITIVE,
      }));
    }
  }

  // ---------------------------------------------------------------- towers: data spikes
  if (show('towers') && state.view === 'spikes') {
    const data = state.visible;
    const alphaOf = (s, on, off) => (outside(s) ? off * 0.4 : selSite && s !== selSite ? off : on);
    L.push(new ScatterplotLayer({
      id: 'tower-glow', data, beforeId: BEFORE,
      getPosition: (s) => [s.lon, s.lat, s.z + 2],
      getRadius: 1, radiusScale: sc.colRadius * 2.4, radiusMinPixels: 1.6, radiusMaxPixels: 40,
      getFillColor: (s) => [...siteColor(s, state), alphaOf(s, 44, 14)],
      updateTriggers: { getPosition: zTrig, getFillColor: colorTrig },
      parameters: ADDITIVE, pickable: false,
    }));
    L.push(new ColumnLayer({
      id: 'towers', data, beforeId: BEFORE,
      diskResolution: 6, radius: sc.colRadius, extruded: true, coverage: 1,
      getPosition: (s) => [s.lon, s.lat, s.z],
      getElevation: (s) => siteHeight(s, state, sc),
      getFillColor: (s) => [...siteColor(s, state), alphaOf(s, 235, 90)],
      material: { ambient: 0.55, diffuse: 0.65, shininess: 48, specularColor: [90, 110, 140] },
      pickable: true, autoHighlight: true, highlightColor: [255, 255, 255, 150],
      updateTriggers: { getPosition: zTrig, getElevation: [state.color, yi, sc.zq], getFillColor: colorTrig },
      onClick: siteClick,
    }));
    L.push(new ScatterplotLayer({
      id: 'tower-caps', data, beforeId: BEFORE,
      billboard: true, radiusUnits: 'pixels',
      getPosition: (s) => [s.lon, s.lat, s.z + siteHeight(s, state, sc)],
      getRadius: (s) => (s.nrYear && s.nrYear <= state.year ? 2.3 : 1.5),
      getFillColor: (s) => [...lighten(siteColor(s, state), 0.55), alphaOf(s, 230, 60)],
      updateTriggers: { getPosition: [...zTrig, state.color, yi, sc.zq], getRadius: [state.year], getFillColor: colorTrig },
      parameters: ADDITIVE, pickable: false,
    }));
  }

  // ---------------------------------------------------------------- density hexes
  if (show('towers') && state.view === 'hex') {
    const emf = state.color === 'emf';
    const hexR = clamp(Math.round((sc.mpp * 24) / 250) * 250, 300, 9000);
    L.push(new HexagonLayer({
      id: 'hex', data: state.visible, beforeId: BEFORE,
      gpuAggregation: false, radius: hexR, coverage: 0.86, extruded: true,
      getPosition: (s) => [s.lon, s.lat],
      // sqrt keeps the Muscat bins from flattening everything else (CPU aggregation)
      getElevationValue: (pts) => Math.sqrt(pts.reduce((a, s) => a + s.cells, 0)),
      getColorValue: emf
        ? (pts) => pts.reduce((a, s) => a + s.emf[yi], 0) / pts.length
        : (pts) => Math.sqrt(pts.reduce((a, s) => a + s.cells, 0)),
      // deck 9.4's hex cells take height from elevationRange only (elevationScale is unused);
      // note upperPercentile *hides* bins above it, so it stays at the default 100.
      elevationRange: [0, Math.round(sc.spike * 1.7)],
      colorRange: emf
        ? [[34, 197, 94], [132, 204, 22], [234, 179, 8], [249, 115, 22], [239, 68, 68], [190, 18, 60]]
        : [[14, 116, 144], [8, 145, 178], [56, 189, 248], [129, 140, 248], [167, 139, 250], [232, 121, 249]],
      material: { ambient: 0.6, diffuse: 0.6, shininess: 32, specularColor: [60, 70, 90] },
      opacity: 0.92, pickable: true, autoHighlight: true, highlightColor: [255, 255, 255, 90],
      onClick: (info) => {
        const o = info.object;
        if (o?.points?.length) state.onSelect?.({ kind: 'hex', points: o.points, position: o.position, radius: hexR });
      },
      updateTriggers: { getColorValue: [state.color, yi], getElevationValue: [state.ops.size, state.techs.size, fv] },
    }));
  }

  // ---------------------------------------------------------------- subsea cables + landing stations
  if (show('cables')) {
    const selCable = sel?.kind === 'cable' ? sel.id : null;
    const selLP = sel?.kind === 'lp' ? D.landingPoints.find((l) => l.id === sel.id) : null;
    const hot = (p) => p.cable.id === selCable || (selLP && selLP.cables.includes(p.cable.name));
    const anyHot = !!(selCable || selLP);
    L.push(new PathLayer({
      id: 'cable-glow', data: D.cablePaths, beforeId: BEFORE,
      getPath: (p) => p.path, getColor: (p) => [...p.color, hot(p) ? 120 : anyHot ? 14 : 34],
      getWidth: (p) => (hot(p) ? 16 : 7), widthUnits: 'pixels', capRounded: true, jointRounded: true,
      parameters: ADDITIVE, updateTriggers: { getColor: [selCable, selLP?.id], getWidth: [selCable, selLP?.id] },
    }));
    L.push(new PathLayer({
      id: 'cables', data: D.cablePaths, beforeId: BEFORE,
      getPath: (p) => p.path,
      getColor: (p) => [...p.color, anyHot && !hot(p) ? 70 : 220],
      getWidth: (p) => (hot(p) ? 3.2 : 1.6), widthUnits: 'pixels', widthMinPixels: 1,
      getDashArray: (p) => (p.cable.planned ? [5, 4] : [0, 0]), dashJustified: true,
      extensions: [dashExt], pickable: true, autoHighlight: true, highlightColor: [255, 255, 255, 200],
      onClick: (info) => state.onSelect?.({ kind: 'cable', id: info.object.cable.id }),
      updateTriggers: { getColor: [selCable, selLP?.id], getWidth: [selCable, selLP?.id] },
    }));
    L.push(new TripsLayer({
      id: 'cable-pulses', data: D.cablePulses, beforeId: BEFORE,
      getPath: (p) => p.path, getTimestamps: (p) => p.ts,
      getColor: (p) => lighten(p.color, 0.6),
      widthMinPixels: 2.6, getWidth: 3, widthUnits: 'pixels', capRounded: true, jointRounded: true,
      trailLength: 520, fadeTrail: true, currentTime: (t * 650) % D.cableCycle,
      parameters: ADDITIVE,
    }));
    const omanLP = D.landingPointsOman;
    if (omanLP.length) {
      const M = meshes();
      L.push(new SimpleMeshLayer({
        id: 'ls-body', data: omanLP, mesh: M.ls, beforeId: BEFORE, sizeScale: sc.kls, material: MAT_DC,
        getPosition: (l) => [l.coord[0], l.coord[1], zOf(l)], getOrientation: (l) => [0, l.rot, 0],
        getScale: [1, 1, lerp(2.2, 1, sc.mr)],
        getColor: (l) => (l.id === selLP?.id ? [200, 240, 255] : lighten([56, 189, 248], 0.35 + 0.45 * sc.mr)),
        pickable: true, autoHighlight: true, highlightColor: [255, 255, 255, 110],
        onClick: (info) => state.onSelect?.({ kind: 'lp', id: info.object.id }),
        updateTriggers: { getPosition: zTrig, getColor: [selLP?.id, sc.mrq] },
      }));
    }
    L.push(new ScatterplotLayer({
      id: 'landing-points', data: D.landingPoints, beforeId: BEFORE,
      getPosition: (l) => [l.coord[0], l.coord[1], (l.oman ? zOf(l) : l.z || 0) + 4], parameters: ON_TOP, updateTriggers: { getPosition: zTrig },
      radiusUnits: 'pixels', getRadius: (l) => (l.oman ? lerp(5.5, 3.5, sc.mr) : 2.4), stroked: true,
      getFillColor: (l) => (l.oman ? [235, 248, 255, lerp(255, 150, sc.mr)] : [148, 163, 184, 150]),
      getLineColor: (l) => (l.oman ? [56, 189, 248, 255] : [0, 0, 0, 0]), lineWidthUnits: 'pixels', getLineWidth: 2,
      pickable: true, billboard: true,
      onClick: (info) => state.onSelect?.({ kind: 'lp', id: info.object.id }),
    }));
    if (state.zoom > 6.2) {
      const lpText = (l) => `${l.short} · ${l.cables.length} cable${l.cables.length > 1 ? 's' : ''}`;
      const lpData = declutter('lp', omanLP, state, {
        pos: (l) => l.coord, text: lpText, priority: (l) => l.cables.length + (l.id === selLP?.id ? 100 : 0), size: 11.5, liftPx: () => -22,
      });
      L.push(new TextLayer({
        id: 'landing-labels', data: lpData, beforeId: BEFORE,
        getPosition: (l) => [l.coord[0], l.coord[1], zOf(l) + 4], getText: lpText, parameters: ON_TOP,
        getSize: 11.5, sizeUnits: 'pixels', getColor: [186, 230, 253, 235], getPixelOffset: [0, 16],
        fontFamily: 'Inter, sans-serif', fontWeight: 600, fontSettings: { sdf: true, fontSize: 48, buffer: 8 },
        outlineWidth: 3, outlineColor: [4, 8, 18, 230], billboard: true, characterSet: charset(D),
        updateTriggers: { getPosition: zTrig },
      }));
    }
  }

  // ---------------------------------------------------------------- backbone (illustrative)
  if (show('backbone') && D.links.length) {
    const hotLink = (l) => selDC >= 0 && (l.a === selDC || l.b === selDC);
    const anyHot = selDC >= 0;
    L.push(new PathLayer({
      id: 'links', data: D.links, beforeId: BEFORE,
      getPath: (l) => l.path, getColor: (l) => [...l.color.slice(0, 3), hotLink(l) ? 230 : anyHot ? 40 : l.color[3]],
      getWidth: (l) => (hotLink(l) ? 3 : 1.6), widthUnits: 'pixels',
      parameters: ADDITIVE, updateTriggers: { getPath: [D.linkVer], getColor: [selDC], getWidth: [selDC] },
    }));
    L.push(new TripsLayer({
      id: 'link-packets', data: D.links, beforeId: BEFORE,
      getPath: (l) => l.path, getTimestamps: (l) => l.ts, getColor: [255, 240, 200],
      widthMinPixels: 3, getWidth: 3, widthUnits: 'pixels', capRounded: true,
      trailLength: 0.22, fadeTrail: true, currentTime: (t * 0.32) % 1.25,
      parameters: ADDITIVE, updateTriggers: { getPath: [D.linkVer] },
    }));
  }

  // ---------------------------------------------------------------- data centres
  if (show('datacenters')) {
    const M = meshes();
    const dcs = D.dcs;
    const fz = lerp(2.4, 1, sc.mr);
    const dimDC = (d) => F && F.dcs && !F.dcs.has(d.i);
    const groups = cached('dc-groups', [dcs], () => ({
      op: dcs.filter((d) => d.status === 'operational' && !hasLook(d.id)),
      uc: dcs.filter((d) => d.status === 'under_construction' && !hasLook(d.id)),
      pl: dcs.filter((d) => (d.status === 'planned' || d.status === 'announced') && !hasLook(d.id)),
      looks: dcs.filter((d) => hasLook(d.id)),
    }));
    // facilities modelled on their real look: one layer each (each has its own mesh), true colours
    for (const d of groups.looks) {
      const M = lookMesh(d.id);
      const live = d.status === 'operational';
      const look = {
        beforeId: BEFORE, data: [d], sizeScale: sc.kfit(Math.max(M.size[0], M.size[1])), material: MAT_DC,
        getPosition: (x) => [x.lon, x.lat, zOf(x)], getOrientation: (x) => [0, x.rot, 0], getScale: [1, 1, fz],
        updateTriggers: { getPosition: zTrig, getColor: [selDC, fv] },
      };
      L.push(new SimpleMeshLayer({
        ...look, id: `dc-look-${d.id}`, mesh: M.mesh, pickable: true, autoHighlight: true, highlightColor: [255, 255, 255, 70],
        getColor: (x) => (dimDC(x) ? [70, 72, 84] : x.i === selDC ? [255, 252, 240] : [236, 238, 244]),
        opacity: live ? 1 : d.status === 'under_construction' ? 0.8 : 0.4,
        parameters: live ? undefined : { depthWriteEnabled: false },
        onClick: (info) => state.onSelect?.({ kind: 'dc', i: info.object.i }),
      }));
      if (M.glow && live) {
        L.push(new SimpleMeshLayer({
          ...look, id: `dc-look-glow-${d.id}`, mesh: M.glow, pickable: false,
          getColor: (x) => (dimDC(x) ? [40, 40, 40] : [255, 255, 255]), parameters: ADDITIVE,
        }));
      }
    }
    const dcCommon = {
      beforeId: BEFORE, sizeScale: sc.kdc, material: MAT_DC, pickable: true,
      autoHighlight: true, highlightColor: [255, 255, 255, 90],
      getPosition: (d) => [d.lon, d.lat, zOf(d)], getOrientation: (d) => [0, d.rot, 0], getScale: (d) => [d.f, d.f, fz],
      onClick: (info) => state.onSelect?.({ kind: 'dc', i: info.object.i }),
    };
    const dcTint = (d) => {
      const c = lighten(statusColor(d), 0.4 + 0.5 * sc.mr);
      return dimDC(d) ? darken(c, 0.35) : d.i === selDC ? lighten(c, 0.3) : c;
    };
    if (groups.op.length) {
      L.push(new SimpleMeshLayer({ ...dcCommon, id: 'dc-body', data: groups.op, mesh: M.dc, getColor: dcTint, updateTriggers: { getPosition: zTrig, getScale: [sc.mrq], getColor: [sc.mrq, selDC, fv] } }));
      L.push(new SimpleMeshLayer({
        ...dcCommon, id: 'dc-strip', data: groups.op, mesh: M.dcStrip, pickable: false, autoHighlight: false,
        getColor: (d) => (dimDC(d) ? [60, 50, 20] : lighten(statusColor(d), 0.25)),
        parameters: ADDITIVE, updateTriggers: { getPosition: zTrig, getScale: [sc.mrq], getColor: [fv] },
      }));
    }
    if (groups.uc.length) {
      L.push(new SimpleMeshLayer({ ...dcCommon, id: 'dc-frame', data: groups.uc, mesh: M.dcFrame, getColor: dcTint, updateTriggers: { getPosition: zTrig, getScale: [sc.mrq], getColor: [sc.mrq, selDC, fv] } }));
    }
    if (groups.pl.length) {
      L.push(new SimpleMeshLayer({
        ...dcCommon, id: 'dc-ghost', data: groups.pl, mesh: M.dcGhost, opacity: 0.32,
        getColor: (d) => (dimDC(d) ? [50, 44, 80] : d.i === selDC ? [216, 200, 255] : [167, 139, 250]),
        parameters: { depthWriteEnabled: false }, updateTriggers: { getPosition: zTrig, getScale: [sc.mrq], getColor: [selDC, fv] },
      }));
    }
    const top = (d) => dcRoofZ(d, sc) + sc.dcBeam * (d.status === 'operational' ? 1 : 0.7) * (d.i === selDC ? 1.25 : 1);
    const beamTrig = [sc.zq, sc.kz, selDC, ...zTrig];
    L.push(new LineLayer({
      id: 'dc-beam-glow', data: dcs, beforeId: BEFORE,
      getSourcePosition: (d) => [d.lon, d.lat, dcRoofZ(d, sc)], getTargetPosition: (d) => [d.lon, d.lat, top(d)],
      getColor: (d) => [...statusColor(d), dimDC(d) ? 12 : d.i === selDC ? 110 : 55], getWidth: (d) => (d.i === selDC ? 18 : 11), widthUnits: 'pixels',
      parameters: ADDITIVE, updateTriggers: { getTargetPosition: beamTrig, getSourcePosition: beamTrig, getColor: [selDC, fv], getWidth: [selDC] },
    }));
    L.push(new LineLayer({
      id: 'dc-beams', data: dcs, beforeId: BEFORE,
      getSourcePosition: (d) => [d.lon, d.lat, dcRoofZ(d, sc)], getTargetPosition: (d) => [d.lon, d.lat, top(d)],
      getColor: (d) => [...statusColor(d), dimDC(d) ? 50 : 255], getWidth: 2.4, widthUnits: 'pixels', pickable: true,
      onClick: (info) => state.onSelect?.({ kind: 'dc', i: info.object.i }),
      parameters: ADDITIVE, updateTriggers: { getTargetPosition: beamTrig, getSourcePosition: beamTrig, getColor: [fv] },
    }));
    const rings = cached('dc-rings', [dcs], () => dcs.flatMap((d) => [0, 1, 2].map((k) => ({ d, k }))));
    L.push(new ScatterplotLayer({
      id: 'dc-rings', data: rings, beforeId: BEFORE,
      getPosition: (r) => [r.d.lon, r.d.lat, zOf(r.d) + 3], stroked: true, filled: false,
      getRadius: (r) => (0.15 + pulsePhase(t, 0.45, r.k / 3 + r.d.i * 0.13)) * sc.mpp * (r.d.i === selDC ? 70 : 34),
      getLineColor: (r) => [...statusColor(r.d), (dimDC(r.d) ? 40 : 230) * (1 - pulsePhase(t, 0.45, r.k / 3 + r.d.i * 0.13))],
      lineWidthUnits: 'pixels', getLineWidth: 1.6,
      updateTriggers: { getRadius: [t, sc.zq, selDC], getLineColor: [t, fv], getPosition: zTrig },
      parameters: ADDITIVE,
    }));
    L.push(new ScatterplotLayer({
      id: 'dc-cores', data: dcs, beforeId: BEFORE,
      getPosition: (d) => [d.lon, d.lat, top(d)], billboard: true, radiusUnits: 'pixels',
      getRadius: (d) => (d.i === selDC ? 7 : 4.5), getFillColor: (d) => [...lighten(statusColor(d), 0.5), dimDC(d) ? 70 : 255],
      stroked: true, getLineColor: (d) => [...statusColor(d), 180], lineWidthUnits: 'pixels', getLineWidth: 3,
      pickable: true, onClick: (info) => state.onSelect?.({ kind: 'dc', i: info.object.i }),
      updateTriggers: { getPosition: beamTrig, getRadius: [selDC], getFillColor: [fv] },
      parameters: ADDITIVE,
    }));
    const pitchK = Math.sin((state.pitch * Math.PI) / 180);
    const dcLabelData = declutter('dc', dcs.filter((d) => !dimDC(d)), state, {
      pos: (d) => [d.lon, d.lat], text: (d) => d.short, size: 12.5,
      priority: (d) => d.priority + (d.i === selDC ? 100 : 0),
      liftPx: (d) => ((top(d) - zOf(d)) / sc.mpp) * pitchK + 16,
    });
    L.push(new TextLayer({
      id: 'dc-labels', data: dcLabelData, beforeId: BEFORE,
      getPosition: (d) => [d.lon, d.lat, top(d)], getText: (d) => d.short,
      getSize: (d) => (d.status === 'operational' ? 12.5 : 11), sizeUnits: 'pixels',
      getColor: (d) => (d.status === 'operational' ? [254, 243, 199, 250] : [221, 214, 254, 220]),
      getPixelOffset: [0, -16], fontFamily: 'Inter, sans-serif', fontWeight: 700,
      fontSettings: { sdf: true, fontSize: 48, buffer: 8 }, outlineWidth: 3.2, outlineColor: [6, 8, 18, 235],
      billboard: true, characterSet: charset(D), parameters: ON_TOP,
      updateTriggers: { getPosition: beamTrig },
    }));
    // selected DC: ±1 km position uncertainty + 25 km catchment
    if (selDC >= 0) {
      const d = dcs[selDC];
      const ringData = cached('dc-sel-rings', [d], () => [
        { path: circle([d.lon, d.lat], 1000), r: 1000, label: '±1 km', dash: [0, 0] },
        { path: circle([d.lon, d.lat], 25000, 120), r: 25000, label: '25 km', dash: [6, 5] },
      ]);
      L.push(new SolidPolygonLayer({
        id: 'dc-sel-disc', data: [ringData[0]], beforeId: BEFORE, getPolygon: (r) => r.path,
        getFillColor: [...statusColor(d), 26], parameters: { ...ADDITIVE, cullMode: 'none' },
      }));
      L.push(new PathLayer({
        id: 'dc-sel-rings', data: ringData, beforeId: BEFORE, getPath: (r) => r.path,
        getColor: [...statusColor(d), 210], getWidth: 1.6, widthUnits: 'pixels',
        getDashArray: (r) => r.dash, dashJustified: true, extensions: [dashExt], parameters: ADDITIVE,
      }));
      L.push(new TextLayer({
        id: 'dc-sel-ring-labels', data: ringData.filter((r) => r.r / sc.mpp > 40), beforeId: BEFORE,
        getPosition: (r) => [...offsetM([d.lon, d.lat], 0, -r.r), zOf(d) + 2], getText: (r) => r.label,
        getSize: 11, sizeUnits: 'pixels', getColor: [254, 243, 199, 230], getPixelOffset: [0, 10],
        fontFamily: 'Inter, sans-serif', fontWeight: 600, fontSettings: { sdf: true, fontSize: 48, buffer: 8 },
        outlineWidth: 3, outlineColor: [6, 8, 18, 235], billboard: true, characterSet: charset(D), parameters: ON_TOP,
      }));
    }
  }

  // ---------------------------------------------------------------- selection fx
  if (selSite) {
    const s = selSite;
    const c = siteColor(s, state);
    const h = siteTopZ(s, state, sc) - zOf(s);
    const base = state.view === 'models' ? zOf(s) : s.z;
    const apex = [s.lon, s.lat, base + h * (state.view === 'models' ? 1 : 0.92)];
    const reach = Math.max(Math.min(s.range, 2200), 45 * sc.mpp);
    const wedges = [];
    for (let k = 0; k < s.sectors; k++) {
      const az = s.az0 + (k * 360) / s.sectors;
      const poly = [apex];
      for (let a = -32; a <= 32; a += 8) {
        const rad = ((az + a) * Math.PI) / 180;
        const p = offsetM([s.lon, s.lat], Math.sin(rad) * reach, Math.cos(rad) * reach);
        poly.push([p[0], p[1], base + 1]);
      }
      const op = s.ops[k % s.ops.length]?.op;
      wedges.push({ poly, k, color: state.color === 'operator' && op ? op.color : c });
    }
    const flick = 0.75 + 0.25 * Math.sin(t * 3);
    L.push(new SolidPolygonLayer({
      id: 'sel-beams', data: wedges, beforeId: BEFORE,
      getPolygon: (w) => w.poly, getFillColor: (w) => [...w.color, 46 * flick], extruded: false,
      parameters: { ...ADDITIVE, cullMode: 'none' }, updateTriggers: { getFillColor: [t] },
    }));
    const rings = [0, 1, 2].map((k) => ({ k }));
    L.push(new ScatterplotLayer({
      id: 'sel-rings', data: rings, beforeId: BEFORE,
      getPosition: [s.lon, s.lat, base + 3], stroked: true, filled: false,
      getRadius: (r) => (0.1 + pulsePhase(t, 0.6, r.k / 3)) * Math.max(reach * 0.9, sc.mpp * 40),
      getLineColor: (r) => [...c, 255 * (1 - pulsePhase(t, 0.6, r.k / 3))],
      lineWidthUnits: 'pixels', getLineWidth: 2,
      updateTriggers: { getRadius: [t, sc.zq], getLineColor: [t] }, parameters: ADDITIVE,
    }));
    // illustrative backhaul to the nearest operational data centre
    const dc = D.dcs[s.nearestDC];
    if (dc && show('datacenters')) {
      const path = arcPath([s.lon, s.lat, base + h], [dc.lon, dc.lat, dcRoofZ(dc, sc) + sc.dcBeam * 0.5], 0.28, 64);
      const ts = path.map((_, i) => i / (path.length - 1));
      L.push(new PathLayer({
        id: 'sel-link', data: [{ path }], beforeId: BEFORE, getPath: (d) => d.path,
        getColor: [255, 214, 140, 150], getWidth: 2, widthUnits: 'pixels', parameters: ADDITIVE,
      }));
      L.push(new TripsLayer({
        id: 'sel-packets', data: [0, 1, 2].map((k) => ({ path, ts: ts.map((v) => v + k / 3) })), beforeId: BEFORE,
        getPath: (d) => d.path, getTimestamps: (d) => d.ts, getColor: [255, 250, 230],
        widthMinPixels: 4, getWidth: 4, widthUnits: 'pixels', trailLength: 0.16, fadeTrail: true,
        currentTime: 0.15 + ((t * 0.5) % 1), parameters: ADDITIVE,
      }));
    }
    // where this year's (simulated) EMF audit was taken: recorded distance along the main sector
    const audit = s.emfRaw[yi];
    if (audit) {
      const rad = (s.az0 * Math.PI) / 180;
      const p = offsetM([s.lon, s.lat], Math.sin(rad) * audit[3], Math.cos(rad) * audit[3]);
      const probe = { pos: [p[0], p[1], base + 2], text: `${state.year} audit · ${(audit[0] / 100).toFixed(2)} V/m · ${audit[3]} m`, color: s.emfColors[yi] };
      L.push(new ScatterplotLayer({
        id: 'sel-probe', data: [probe], beforeId: BEFORE, getPosition: (d) => d.pos,
        radiusUnits: 'pixels', getRadius: 5 + 1.5 * Math.sin(t * 4), stroked: true, filled: true,
        getFillColor: (d) => [...d.color, 255], getLineColor: [255, 255, 255, 230], lineWidthUnits: 'pixels', getLineWidth: 1.5,
        billboard: true, updateTriggers: { getRadius: [t] },
      }));
      if (sc.real > 0.15) {
        L.push(new TextLayer({
          id: 'sel-probe-label', data: [probe], beforeId: BEFORE, getPosition: (d) => d.pos, getText: (d) => d.text,
          getSize: 11.5, sizeUnits: 'pixels', getColor: [255, 255, 255, 235], getPixelOffset: [0, 16],
          fontFamily: 'JetBrains Mono, monospace', fontWeight: 600, fontSettings: { sdf: true, fontSize: 48, buffer: 8 },
          outlineWidth: 3, outlineColor: [4, 8, 18, 235], billboard: true, characterSet: 'auto', parameters: ON_TOP,
        }));
      }
    }
    // nearby buildings: rings at 100 / 250 / 500 m on the ground (the buildings are tinted to match)
    if (state.layers.buildings && state.zoom >= 13) {
      const near = cached('sel-near-rings', [s], () => [
        { path: circle([s.lon, s.lat], 100, 64), r: 100, label: '100 m', color: [244, 63, 94] },
        { path: circle([s.lon, s.lat], 250, 96), r: 250, label: '250 m', color: [214, 170, 44] },
        { path: circle([s.lon, s.lat], 500, 128), r: 500, label: '500 m', color: [72, 116, 196] },
      ]);
      const zr = zOf(s) + 1.2;
      L.push(new PathLayer({
        id: 'sel-near-rings', data: near, beforeId: BEFORE, getPath: (r) => r.path.map(([x, y]) => [x, y, zr]),
        getColor: (r) => [...r.color, 190], getWidth: 1.4, widthUnits: 'pixels', getDashArray: [4, 3], dashJustified: true,
        extensions: [dashExt], parameters: ADDITIVE, updateTriggers: { getPath: zTrig },
      }));
      L.push(new TextLayer({
        id: 'sel-near-labels', data: near.filter((r) => r.r / sc.mpp > 36), beforeId: BEFORE,
        getPosition: (r) => [...offsetM([s.lon, s.lat], 0, -r.r), zr], getText: (r) => r.label,
        getSize: 11, sizeUnits: 'pixels', getColor: (r) => [...lighten(r.color, 0.45), 235], getPixelOffset: [0, 10],
        fontFamily: 'Inter, sans-serif', fontWeight: 600, fontSettings: { sdf: true, fontSize: 48, buffer: 8 },
        outlineWidth: 3, outlineColor: [6, 8, 18, 235], billboard: true, characterSet: charset(D), parameters: ON_TOP,
        updateTriggers: { getPosition: zTrig },
      }));
    }
    const labelZ = state.view === 'models' ? zOf(s) + sc.k * MOUNTS[s.struct].beacon(s.height) : base + h;
    L.push(new TextLayer({
      id: 'sel-label', data: [s], beforeId: BEFORE,
      getPosition: [s.lon, s.lat, labelZ], getText: (d) => d.id, getSize: 15, sizeUnits: 'pixels',
      getColor: [255, 255, 255, 255], getPixelOffset: [0, -18], fontFamily: 'JetBrains Mono, monospace', fontWeight: 600,
      fontSettings: { sdf: true, fontSize: 48, buffer: 8 }, outlineWidth: 3.5, outlineColor: [4, 8, 18, 240], billboard: true,
      parameters: ON_TOP, updateTriggers: { getPosition: [sc.zq, sc.kz, s.i, state.zVer] },
    }));
  }

  // ---------------------------------------------------------------- selected building
  const selB = sel?.kind === 'bld' ? sel : null;
  if (selB) {
    const z0 = selB.zt ?? selB.z ?? 0;
    const roof = z0 + selB.hInfo.h;
    const glow = 0.7 + 0.3 * Math.sin(t * 3);
    if (selB.ring) {
      const rings = cached('bld-sel-rings', [selB, z0], () => [
        { path: selB.ring.map(([x, y]) => [x, y, roof + 0.5]), w: 2.6 },
        { path: selB.ring.map(([x, y]) => [x, y, z0 + 0.4]), w: 1.6 },
      ]);
      L.push(new PathLayer({
        id: 'bld-sel-outline', data: rings, beforeId: BEFORE, getPath: (r) => r.path,
        getColor: [253, 230, 138, 235 * glow], getWidth: (r) => r.w, widthUnits: 'pixels', jointRounded: true,
        parameters: ADDITIVE, updateTriggers: { getColor: [t] },
      }));
    }
    // links to the closest site of each operator: radio from the antennas down to the roof
    if (show('towers') && selB.serving?.best?.length) {
      const links = cached('bld-links', [selB, sc.kz, state.zVer, state.view, z0], () => selB.serving.best.map((x) => {
        const top = [x.s.lon, x.s.lat, siteTopZ(x.s, state, sc)];
        const path = arcPath(top, [selB.lon, selB.lat, roof + 1], 0.18, 40);
        return { x, top, path, ts: path.map((_, i) => i / (path.length - 1)) };
      }));
      L.push(new PathLayer({
        id: 'bld-links', data: links, beforeId: BEFORE, getPath: (l) => l.path,
        getColor: (l) => [...l.x.op.color, 170], getWidth: 2, widthUnits: 'pixels', parameters: ADDITIVE,
      }));
      L.push(new TripsLayer({
        id: 'bld-packets', data: links.flatMap((l) => [0, 1, 2].map((k) => ({ l, ts: l.ts.map((v) => v + k / 3) }))), beforeId: BEFORE,
        getPath: (d) => d.l.path, getTimestamps: (d) => d.ts, getColor: (d) => lighten(d.l.x.op.color, 0.55),
        widthMinPixels: 4, getWidth: 4, widthUnits: 'pixels', trailLength: 0.16, fadeTrail: true,
        currentTime: 0.15 + ((t * 0.45) % 1), parameters: ADDITIVE,
      }));
      L.push(new TextLayer({
        id: 'bld-link-labels', data: links, beforeId: BEFORE, getPosition: (l) => l.top,
        getText: (l) => `${l.x.s.id} · ${l.x.op.short} · ${l.x.m < 1000 ? Math.round(l.x.m) + ' m' : (l.x.m / 1000).toFixed(1) + ' km'}`,
        getSize: 12, sizeUnits: 'pixels', getColor: (l) => [...lighten(l.x.op.color, 0.5), 250], getPixelOffset: [0, -16],
        fontFamily: 'JetBrains Mono, monospace', fontWeight: 600, fontSettings: { sdf: true, fontSize: 48, buffer: 8 },
        outlineWidth: 3.2, outlineColor: [4, 8, 18, 240], billboard: true, characterSet: 'auto', parameters: ON_TOP,
      }));
    }
  }

  return L;
}

/** Hover tooltip HTML for deck objects. */
export function tooltip(info, D, state) {
  let o = info.object;
  if (!o) return null;
  const html = (h) => ({ html: `<div class="tt">${h}</div>`, style: { background: 'none', padding: 0, border: 0, boxShadow: 'none' } });
  const id = info.layer?.id || '';
  if (id === 'towers' || id.startsWith('mdl-')) {
    o = o.s || o;
    const tm = o.techMask[state.yi];
    const techs = TECHS.filter((_, k) => tm & (1 << k)).map((tt) => `<span class="tech" style="--c:rgb(${tt.color})">${tt.key}</span>`).join('');
    const part = id.startsWith('mdl-pan') ? `Sector antenna ${(info.object.k ?? 0) + 1}/${o.sectors}`
      : id === 'mdl-cab' ? `${esc(info.object.op.name)} equipment cabinet`
        : id === 'mdl-dish' ? (o.backhaul === 2 ? 'VSAT satellite dish' : 'Microwave backhaul dish')
          : id === 'mdl-aau' ? '5G massive-MIMO unit (sim.)' : `${esc(o.structName)} · ${o.height} m (sim.)`;
    return html(`<div class="h">${esc(o.id)}</div><div class="s">${o.placeName ? `near ${esc(o.placeName)} · ` : ''}${esc(o.wilName)}</div>
      <div class="s" style="color:var(--text)">${part}</div>
      <div class="r">${o.ops.map((x) => `<span style="color:rgb(${x.op.color})">●</span> ${x.op.name}`).join(' &nbsp;')}</div>
      <div class="r">${techs}<span class="k">· ${o.emf[state.yi].toFixed(2)} V/m (${state.year}, sim.)</span></div>`);
  }
  if (id.startsWith('dc-')) {
    return html(`<div class="h" style="font-family:var(--font)">${esc(o.name)}</div><div class="s">${esc(o.operator)} · ${esc(o.town)}</div>
      <div class="r"><span class="k">${esc(o.statusLabel)}${o.capShort ? ' · ' + esc(o.capShort) : ''}${o.year ? ' · ' + esc(o.year) : ''}</span></div>`);
  }
  if (id === 'cables') {
    const c = o.cable;
    return html(`<div class="h" style="font-family:var(--font)">${esc(c.name)}</div><div class="s">${c.planned ? 'Planned · RFS ' + esc(c.rfsYear ?? '?') : 'In service since ' + esc(c.rfsYear ?? '?')}${c.length ? ' · ' + esc(c.length) : ''}</div>`);
  }
  if (id === 'landing-points' || id === 'ls-body') {
    return html(`<div class="h" style="font-family:var(--font)">${esc(o.name)}</div><div class="s">${o.oman ? 'Cable landing station · ' : ''}${o.cables.length} cable system${o.cables.length > 1 ? 's' : ''}</div>`);
  }
  if (id === 'hex') {
    const pts = o.points || [];
    const n = o.count ?? pts.length;
    const cells = pts.reduce((a, s) => a + s.cells, 0);
    const mean = pts.length ? pts.reduce((a, s) => a + s.emf[state.yi], 0) / pts.length : null;
    return html(`<div class="h" style="font-family:var(--font)">${n} tower site${n === 1 ? '' : 's'}</div>
      <div class="s">${cells} cells observed${mean != null ? ` · mean EMF ${mean.toFixed(2)} V/m (${state.year}, sim.)` : ''}</div>
      <div class="s" style="color:var(--accent)">Click to list everything inside</div>`);
  }
  return null;
}
